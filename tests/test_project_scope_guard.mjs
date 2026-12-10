import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { scanProjects } from '../server/src/projectManager.js';
import {
  detectProjectMismatch,
  inspectCrossProjectBoundary,
  buildProjectScopeDirective,
  invalidateProjectProfileCache
} from '../server/src/projectScopeGuard.js';
import { engineRegistry } from '../server/src/engines/engineRegistry.js';
import { startTurn, stopSession, getActiveSession } from '../server/src/sessionManager.js';
import { dbRepo } from '../server/src/db.js';

function createFakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killedWith = [];
  child.kill = (sig) => {
    child.killedWith.push(sig);
    setTimeout(() => child.emit('close', 130), 20);
    return true;
  };
  return child;
}

async function run() {
  invalidateProjectProfileCache();
  const projects = scanProjects();
  const vpnProject = projects.find((p) => p.id === 'vpn');
  const nexusProject = projects.find((p) => p.id === 'project-management');
  assert.ok(vpnProject, 'vpn project must exist in projects.json');
  assert.ok(nexusProject, 'project-management project must exist in projects.json');

  // -------------------------------------------------------------------------
  // 1. Level 1: Pre-execution prompt mismatch detection
  // -------------------------------------------------------------------------

  // 1a. Mentioning "agentnexus" inside VPN project -> MUST block and suggest AgentNexus
  const m1 = detectProjectMismatch({
    prompt: 'Добавь в панель agentnexus проверку перед отправкой промпта',
    currentProject: vpnProject,
    allProjects: projects
  });
  assert.equal(m1.mismatch, true, 'Must detect agentnexus mismatch in vpn project');
  assert.equal(m1.suggestedProject.id, 'project-management');
  assert.equal(m1.currentProject.id, 'vpn');
  assert.ok(m1.matchedSignals.length >= 1, 'Should report matched signals');

  // 1b. Mentioning Cyrillic transliteration "агентнексус" inside VPN project -> MUST block
  const m2 = detectProjectMismatch({
    prompt: 'В панели агентнексус нужно поправить шапку',
    currentProject: vpnProject,
    allProjects: projects
  });
  assert.equal(m2.mismatch, true, 'Must detect Cyrillic agentnexus transliteration');
  assert.equal(m2.suggestedProject.id, 'project-management');

  // 1c. Mentioning spaced CamelCase "Agent Nexus" inside VPN project -> MUST block
  const m3 = detectProjectMismatch({
    prompt: 'Обнови стили сайдбара в Agent Nexus',
    currentProject: vpnProject,
    allProjects: projects
  });
  assert.equal(m3.mismatch, true, 'Must detect spaced Agent Nexus');
  assert.equal(m3.suggestedProject.id, 'project-management');

  // 1d. Mentioning absolute path of another project -> MUST block with high confidence
  const m4 = detectProjectMismatch({
    prompt: `Проверь код в ${nexusProject.path}/server/src/index.js`,
    currentProject: vpnProject,
    allProjects: projects
  });
  assert.equal(m4.mismatch, true, 'Must detect absolute path of another project');
  assert.equal(m4.suggestedProject.id, 'project-management');
  assert.equal(m4.confidence, 'high');

  // 1e. Mentioning 2 unique filenames from AgentNexus inside VPN -> MUST block
  const m5 = detectProjectMismatch({
    prompt: 'Поправь логику в guardrails.js и PromptInput.tsx',
    currentProject: vpnProject,
    allProjects: projects
  });
  assert.equal(m5.mismatch, true, 'Must detect unique source filenames of another project');
  assert.equal(m5.suggestedProject.id, 'project-management');

  // 1f. Mentioning VPN infrastructure inside AgentNexus -> MUST suggest VPN
  const m6 = detectProjectMismatch({
    prompt: 'Настрой конфиг 3x-ui и проверь порт xray на сервере',
    currentProject: nexusProject,
    allProjects: projects
  });
  assert.equal(m6.mismatch, true, 'Must detect 3x-ui / xray mismatch inside AgentNexus');
  assert.equal(m6.suggestedProject.id, 'vpn');

  // 1g. Valid prompt for current project -> MUST ALLOW
  const ok1 = detectProjectMismatch({
    prompt: 'Проверь конфиг xray и перезапусти 3x-ui сервис',
    currentProject: vpnProject,
    allProjects: projects
  });
  assert.equal(ok1.mismatch, false, 'Valid VPN prompt in VPN project must pass');

  // 1h. Cross-project integration prompt mentioning BOTH current and other equally -> MUST ALLOW
  const ok2 = detectProjectMismatch({
    prompt: 'Сделай интеграцию VPN Service с AgentNexus для отображения статуса',
    currentProject: vpnProject,
    allProjects: projects
  });
  assert.equal(ok2.mismatch, false, 'Cross-project prompt referencing both projects must pass');

  // 1i. Short confirmation -> MUST ALLOW
  const ok3 = detectProjectMismatch({
    prompt: 'Делай',
    currentProject: vpnProject,
    allProjects: projects
  });
  assert.equal(ok3.mismatch, false, 'Short prompt must pass');

  // 1j. AI Chat mode -> MUST ALLOW
  const ok4 = detectProjectMismatch({
    prompt: 'Расскажи про архитектуру AgentNexus и 3x-ui',
    currentProject: { id: 'chat-general', name: 'AI Чат', path: '/tmp', isSystemChat: true },
    allProjects: projects
  });
  assert.equal(ok4.mismatch, false, 'AI Chat mode must never block');

  // -------------------------------------------------------------------------
  // 2. Level 2: Runtime Cross-Project Boundary Guard & Directive
  // -------------------------------------------------------------------------
  const directive = buildProjectScopeDirective({
    currentProject: vpnProject,
    otherProjects: projects,
    forceCurrentProject: false
  });
  assert.ok(directive.includes('SYSTEM PROJECT SCOPE GUARD'), 'Directive must contain header');
  assert.ok(directive.includes(vpnProject.path), 'Directive must contain current project path');
  assert.ok(directive.includes('[[SWITCH_PROJECT:'), 'Directive must instruct SWITCH_PROJECT marker');

  // Direct unit check on inspectCrossProjectBoundary
  const b1 = inspectCrossProjectBoundary({
    toolName: 'edit_file',
    toolParams: { Path: `${nexusProject.path}/server/src/guardrails.js` },
    currentProjectId: vpnProject.id,
    currentProjectName: vpnProject.name,
    currentProjectPath: vpnProject.path,
    allProjects: projects
  });
  assert.equal(b1.safe, false, 'edit_file in another project must be blocked');
  assert.equal(b1.category, 'cross_project_boundary');
  assert.equal(b1.suggestedProject.id, 'project-management');

  const b2 = inspectCrossProjectBoundary({
    toolName: 'run_command',
    toolParams: { CommandLine: `cd ${nexusProject.path} && npm run build` },
    currentProjectId: vpnProject.id,
    currentProjectName: vpnProject.name,
    currentProjectPath: vpnProject.path,
    allProjects: projects
  });
  assert.equal(b2.safe, false, 'mutating shell command in another project must be blocked');
  assert.equal(b2.suggestedProject.id, 'project-management');

  const b3 = inspectCrossProjectBoundary({
    toolName: 'edit_file',
    toolParams: { Path: `${vpnProject.path}/README.md` },
    currentProjectId: vpnProject.id,
    currentProjectName: vpnProject.name,
    currentProjectPath: vpnProject.path,
    allProjects: projects
  });
  assert.equal(b3.safe, true, 'edit_file inside current project must pass');

  // Session artifact/scratch exemption inside isolated account profile under project-management
  const sessionArtifactDir = `${nexusProject.path}/server/data/accounts/gemini/gemini-9abeeb5d/.gemini/antigravity-cli/brain/2d30e783-fcd2-41f2-a4f1-32708cb62cc1`;
  const otherSessionArtifactDir = `${nexusProject.path}/server/data/accounts/gemini/gemini-9abeeb5d/.gemini/antigravity-cli/brain/other-session-id`;

  const b4 = inspectCrossProjectBoundary({
    toolName: 'write_file',
    toolParams: { Path: `${sessionArtifactDir}/scratch/verify_transition.mjs` },
    currentProjectId: vpnProject.id,
    currentProjectName: vpnProject.name,
    currentProjectPath: vpnProject.path,
    allProjects: projects,
    allowedArtifactDirs: [sessionArtifactDir]
  });
  assert.equal(b4.safe, true, 'write_file inside current session brain/scratch dir must be allowed');

  const b5 = inspectCrossProjectBoundary({
    toolName: 'run_command',
    toolParams: {
      CommandLine: `cd ${vpnProject.path} && node ${sessionArtifactDir}/scratch/verify_transition.mjs > ${sessionArtifactDir}/scratch/out.log`
    },
    currentProjectId: vpnProject.id,
    currentProjectName: vpnProject.name,
    currentProjectPath: vpnProject.path,
    allProjects: projects,
    allowedArtifactDirs: [sessionArtifactDir]
  });
  assert.equal(b5.safe, true, 'shell command using current session artifact/scratch path must be allowed');

  const b6 = inspectCrossProjectBoundary({
    toolName: 'write_file',
    toolParams: { Path: `${otherSessionArtifactDir}/scratch/verify.mjs` },
    currentProjectId: vpnProject.id,
    currentProjectName: vpnProject.name,
    currentProjectPath: vpnProject.path,
    allProjects: projects,
    allowedArtifactDirs: [sessionArtifactDir]
  });
  assert.equal(b6.safe, false, 'write_file to a DIFFERENT session brain dir must still be blocked');

  const b7 = inspectCrossProjectBoundary({
    toolName: 'edit_file',
    toolParams: { Path: `${nexusProject.path}/server/data/accounts/gemini/gemini-9abeeb5d/.gemini/antigravity-cli/settings.json` },
    currentProjectId: vpnProject.id,
    currentProjectName: vpnProject.name,
    currentProjectPath: vpnProject.path,
    allProjects: projects,
    allowedArtifactDirs: [sessionArtifactDir]
  });
  assert.equal(b7.safe, false, 'edit_file to account settings.json outside brain/<id> must still be blocked');

  const b8 = inspectCrossProjectBoundary({
    toolName: 'run_command',
    toolParams: {
      CommandLine: `rm ${sessionArtifactDir}/../../../../../../../server/src/index.js`
    },
    currentProjectId: vpnProject.id,
    currentProjectName: vpnProject.name,
    currentProjectPath: vpnProject.path,
    allProjects: projects,
    allowedArtifactDirs: [sessionArtifactDir]
  });
  assert.equal(b8.safe, false, 'shell path traversal out of artifact dir must still be blocked');

  const b9 = inspectCrossProjectBoundary({
    toolName: 'run_command',
    toolParams: {
      CommandLine: `cp ${sessionArtifactDir}/scratch/a.js ${nexusProject.path}/server/src/a.js`
    },
    currentProjectId: vpnProject.id,
    currentProjectName: vpnProject.name,
    currentProjectPath: vpnProject.path,
    allProjects: projects,
    allowedArtifactDirs: [sessionArtifactDir]
  });
  assert.equal(b9.safe, false, 'copying from artifact dir into another project source file must still be blocked');

  // Integration check with startTurn + mock engine emitting cross-project edit_file
  let capturedPrompt = '';
  const createdChildren = [];
  const createdConvIds = [];

  engineRegistry.register({
    id: 'mock-scope-guard',
    name: 'Mock Scope Guard',
    provider: 'test',
    isAvailable: () => true,
    getModels: () => [{ id: 'mock-1', name: 'Mock 1', default: true }],
    resolveEffectiveModel: () => 'mock-1',
    spawnProcess: ({ prompt }) => {
      capturedPrompt = prompt;
      const c = createFakeChild();
      createdChildren.push(c);
      return c;
    },
    normalizeEvent: (ev) => ev
  });

  try {
    const convId = crypto.randomUUID();
    createdConvIds.push(convId);

    const turnRes = await startTurn({
      projectId: vpnProject.id,
      projectName: vpnProject.name,
      projectDescription: vpnProject.description,
      projectPath: vpnProject.path,
      allProjects: projects,
      forceCurrentProject: false,
      conversationId: convId,
      prompt: 'Обнови заголовок в шапке сайдбара',
      engine: 'mock-scope-guard',
      model: 'mock-1',
      user: { id: 'superadmin', isSuperAdmin: true, displayName: 'SuperAdmin' }
    });

    assert.ok(capturedPrompt.includes('SYSTEM PROJECT SCOPE GUARD'), 'Prompt sent to engine must contain scope guard directive');
    assert.ok(getActiveSession(convId), 'Session must be active before violation');

    // Simulate engine emitting TWO violating cross-project events in one chunk (must kill once, no duplicate alert)
    const child = createdChildren[0];
    const violatingEvent = JSON.stringify({
      type: 'tool_update',
      stepIndex: 1,
      toolName: 'edit_file',
      toolParams: { Path: `${nexusProject.path}/client/src/App.tsx` },
      status: 'active'
    });
    child.stdout.emit('data', Buffer.from(`${violatingEvent}\n${violatingEvent}\n`));

    assert.equal(getActiveSession(convId), undefined, 'Session must be terminated immediately on cross-project write');
    assert.ok(child.killedWith.length > 0, 'Child process must receive kill signal');

    const msgs = dbRepo.getMessagesByConversation(convId);
    const asstMsg = msgs.find((m) => m.id === turnRes.assistantMessageId);
    assert.ok(asstMsg, 'Assistant message must be persisted');
    assert.equal(asstMsg.status, 'stopped', 'Assistant message must be marked stopped');
    assert.ok(
      asstMsg.content.includes(`[[SWITCH_PROJECT:${nexusProject.id}|${nexusProject.name}]]`),
      'Assistant message must include SWITCH_PROJECT marker for UI button'
    );
    const alertOccurrences = (asstMsg.content.match(/ЗАЩИТА ГРАНИЦ ПРОЕКТА/g) || []).length;
    assert.equal(alertOccurrences, 1, 'Security boundary warning must not be duplicated when multiple events arrive');
  } finally {
    for (const cid of createdConvIds) {
      stopSession(cid);
      try {
        dbRepo.deleteConversation(cid);
      } catch {
        // ignore cleanup
      }
    }
  }

  console.log('ALL PROJECT SCOPE GUARD TESTS PASSED!');
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
