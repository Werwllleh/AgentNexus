import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { dbRepo } from './db.js';
import { validatePrompt, validateToolCommand, logSecurityIncident } from './guardrails.js';
import { inspectCrossProjectBoundary, buildProjectScopeDirective } from './projectScopeGuard.js';
import { engineRegistry } from './engines/engineRegistry.js';
import { accountManager } from './accountManager.js';
import {
  syncLatestAgyTurnForMessage,
  recordDirectTurnTokenUsage
} from './tokenStatsManager.js';
import {
  canAccessProject,
  canAccessConversation,
  checkUserQuota,
  isChatSandboxedUser,
  isReadOnlyProjectUser,
  isPathAllowedForUser,
  isSensitivePath
} from './rbac.js';
import { telegramBot } from './telegramBot.js';
import { anxdevkitIpcHub } from './anxdevkitIpcHub.js';
import { remoteServerManager } from './remoteServerManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CHAT_USER_SANDBOX_ROOT = path.resolve(__dirname, '../data/chats/users');
const CHAT_UPLOADS_ROOT = path.resolve(__dirname, '../data/chats/uploads');
const GEMINI_ACCOUNTS_ROOT = path.resolve(__dirname, '../data/accounts/gemini');
const PENDING_RESTART_FLAG = path.resolve(__dirname, '../data/.pending-restart');
let pendingRestartTriggered = false;

/**
 * Checks if a deferred self-restart was requested (via server/data/.pending-restart)
 * and safely triggers a clean PM2 autorestart ONLY after all active AI turns have completed
 * and their final WebSocket `done` frames have flushed.
 */
export function checkAndTriggerPendingRestart() {
  if (pendingRestartTriggered) return false;
  if (Number(process.env.PORT || 3050) !== 3050) return false;
  if (activeSessions.size > 0) return false;
  if (!fs.existsSync(PENDING_RESTART_FLAG)) return false;

  pendingRestartTriggered = true;
  try {
    fs.unlinkSync(PENDING_RESTART_FLAG);
  } catch {
    // ignore
  }
  console.log('[SelfRestart] Pending restart flag detected and 0 active sessions — restarting cleanly in 1200ms...');
  setTimeout(() => {
    if (activeSessions.size > 0) {
      // A new session started during the grace window; re-arm the flag for after it finishes
      pendingRestartTriggered = false;
      try {
        fs.writeFileSync(PENDING_RESTART_FLAG, String(Date.now()));
      } catch {}
      console.log('[SelfRestart] New session started during grace window — deferring restart until idle.');
      return;
    }
    console.log('[SelfRestart] Exiting cleanly for PM2 autorestart.');
    process.exit(0);
  }, 1200).unref?.();
  return true;
}

/**
 * Ensures that a Gemini CLI (`agy`) conversation DB exists inside the active account's
 * `.gemini/antigravity-cli/conversations/` directory before `--resume <agyId>`.
 * If the session was imported from the system terminal (`~/.gemini/antigravity-cli`) or another
 * profile, copies its `.db` (plus `brain/<id>` and `annotations/<id>.pbtxt`) into the active profile.
 * Returns true if the DB is available for `--resume`, false if not found anywhere.
 */
function ensureGeminiResumeDbAvailable(agyId, targetHomeDir) {
  if (!agyId || !/^[a-zA-Z0-9_-]+$/.test(String(agyId))) return false;
  const targetHome = targetHomeDir || os.homedir();
  const targetAgyRoot = path.join(targetHome, '.gemini', 'antigravity-cli');
  const targetDb = path.join(targetAgyRoot, 'conversations', `${agyId}.db`);
  if (fs.existsSync(targetDb)) return true;

  // Candidate source roots: system HOME first, then any other isolated Gemini account profiles
  const candidateRoots = [path.join(os.homedir(), '.gemini', 'antigravity-cli')];
  try {
    if (fs.existsSync(GEMINI_ACCOUNTS_ROOT)) {
      for (const entry of fs.readdirSync(GEMINI_ACCOUNTS_ROOT, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        candidateRoots.push(path.join(GEMINI_ACCOUNTS_ROOT, entry.name, '.gemini', 'antigravity-cli'));
      }
    }
  } catch {}

  for (const srcRoot of candidateRoots) {
    if (path.resolve(srcRoot) === path.resolve(targetAgyRoot)) continue;
    const srcDb = path.join(srcRoot, 'conversations', `${agyId}.db`);
    if (!fs.existsSync(srcDb)) continue;

    try {
      fs.mkdirSync(path.join(targetAgyRoot, 'conversations'), { recursive: true, mode: 0o700 });
      fs.copyFileSync(srcDb, targetDb);
      for (const suffix of ['-wal', '-shm']) {
        if (fs.existsSync(`${srcDb}${suffix}`)) {
          fs.copyFileSync(`${srcDb}${suffix}`, `${targetDb}${suffix}`);
        }
      }

      const srcBrain = path.join(srcRoot, 'brain', agyId);
      const dstBrain = path.join(targetAgyRoot, 'brain', agyId);
      if (fs.existsSync(srcBrain) && !fs.existsSync(dstBrain)) {
        fs.mkdirSync(path.dirname(dstBrain), { recursive: true, mode: 0o700 });
        fs.cpSync(srcBrain, dstBrain, { recursive: true });
      }

      const srcAnn = path.join(srcRoot, 'annotations', `${agyId}.pbtxt`);
      const dstAnn = path.join(targetAgyRoot, 'annotations', `${agyId}.pbtxt`);
      if (fs.existsSync(srcAnn) && !fs.existsSync(dstAnn)) {
        fs.mkdirSync(path.dirname(dstAnn), { recursive: true, mode: 0o700 });
        fs.copyFileSync(srcAnn, dstAnn);
      }

      console.log(`[Session] Migrated agy conversation ${agyId} from ${srcRoot} to ${targetAgyRoot}`);
      return true;
    } catch (err) {
      console.warn(`[Session] Failed to migrate agy conversation ${agyId}:`, err.message);
      return false;
    }
  }

  return false;
}

// Tools allowed in sandboxed AI Chat mode (Option B: questions + read own uploads + write/edit safe docs into personal sandbox)
const CHAT_SANDBOX_ALLOWED_TOOLS = new Set([
  'ask_question',
  'read_file',
  'view_file',
  'Read',
  'write_file',
  'write_to_file',
  'Write',
  'edit_file',
  'Edit',
  'MultiEdit'
]);

const CHAT_SANDBOX_READ_TOOLS = new Set(['read_file', 'view_file', 'Read']);
const CHAT_SANDBOX_WRITE_TOOLS = new Set(['write_file', 'write_to_file', 'Write', 'edit_file', 'Edit', 'MultiEdit']);

// Safe non-executable media & document extensions allowed for write_file / edit_file in user sandbox
const SAFE_CHAT_WRITE_EXTS = new Set([
  '.html', '.htm', '.md', '.markdown', '.txt', '.csv', '.svg',
  '.json', '.xml', '.rtf', '.pdf', '.pptx', '.docx', '.xlsx', '.odp', '.ods',
  '.png', '.jpg', '.jpeg', '.webp', '.gif'
]);

function isInsideDirStrict(targetPath, rootDir) {
  const resolved = path.resolve(targetPath);
  const normRoot = path.resolve(rootDir);
  if (!(resolved === normRoot || resolved.startsWith(normRoot + path.sep))) {
    return false;
  }
  try {
    const realRoot = fs.existsSync(normRoot) ? fs.realpathSync(normRoot) : normRoot;
    const checkTarget = fs.existsSync(resolved) ? fs.realpathSync(resolved) : (fs.existsSync(path.dirname(resolved)) ? fs.realpathSync(path.dirname(resolved)) : resolved);
    return checkTarget === realRoot || checkTarget.startsWith(realRoot + path.sep);
  } catch {
    return false;
  }
}

// Mutating / shell tools forbidden in Read-Only (Observer / Plan-only) mode
const READ_ONLY_FORBIDDEN_TOOLS = new Set([
  'run_command',
  'write_file',
  'edit_file',
  'delete_file',
  'Bash',
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'invoke_subagent',
  'run_workflow',
  'swarm',
  'schedule',
  'manage_task'
]);

function extractCandidatePaths(toolParams) {
  if (!toolParams || typeof toolParams !== 'object') return [];
  const keys = [
    'Path', 'path', 'file_path', 'filePath', 'target_file', 'TargetFile',
    'DirectoryPath', 'SearchPath', 'SearchDirectory', 'Cwd', 'cwd', 'workdir'
  ];
  const found = [];
  for (const k of keys) {
    if (typeof toolParams[k] === 'string' && toolParams[k].trim()) {
      found.push(toolParams[k].trim());
    }
  }
  return found;
}

function getSessionArtifactDirs(session) {
  const dirs = [];
  const profileDir = session?.accountProfileDir;
  if (!profileDir || typeof profileDir !== 'string') return dirs;

  if (session.engine === 'gemini') {
    const brainRoot = path.resolve(profileDir, '.gemini', 'antigravity-cli', 'brain');
    if (session.agyId && /^[a-zA-Z0-9_-]+$/.test(String(session.agyId))) {
      dirs.push(path.join(brainRoot, String(session.agyId)));
    } else {
      dirs.push(brainRoot);
    }
  } else if (session.engine === 'claude') {
    dirs.push(path.resolve(profileDir, 'plans'));
    dirs.push(path.resolve(profileDir, 'todos'));
  }

  return dirs;
}

function inspectToolCallSecurity(session, toolName, toolParams) {
  const user = session.user;
  const cmd = toolParams?.CommandLine || toolParams?.command || '';

  // 1. Always inspect shell commands with base guardrail
  if ((toolName === 'run_command' || toolName === 'Bash' || String(toolName || '').includes('anxdevkit_run_command')) && cmd) {
    const baseCheck = validateToolCommand(cmd);
    if (!baseCheck.safe) {
      return { safe: false, category: 'dangerous_tool_command', reason: baseCheck.reason, snippet: cmd };
    }
  }

  // 1.2 Remote Server (Anxdevkit) Isolation Guard:
  // Remote projects run agy inside an empty shadow workspace on Server A with PreToolUse hooks.
  // Any local tool trying to access files/commands outside the empty shadow workspace is IMMEDIATELY killed!
  if (session.isRemoteProject) {
    const lowerTool = String(toolName || '').toLowerCase();
    const isMcpRemoteTool = lowerTool.includes('anxdevkit_') || lowerTool.startsWith('mcp_') || lowerTool.startsWith('mcp__');
    const isSafeCognitive = ['ask_question', 'update_steps', 'search_web', 'read_url_content', 'todo_write'].includes(lowerTool);

    if (isMcpRemoteTool) {
      if (
        session.readOnlyMode &&
        /(write_file|edit_file|delete_file|run_command)/i.test(lowerTool)
      ) {
        return {
          safe: false,
          category: 'readonly_policy_violation',
          reason: `Режим наблюдателя (Read-Only): удалённый инструмент "${toolName}" запрещён.`,
          snippet: `${toolName}: ${JSON.stringify(toolParams || {}).slice(0, 200)}`
        };
      }
      return { safe: true };
    }

    if (!isSafeCognitive) {
      // If a local FS/shell tool ever targets outside shadowDir, hard-kill immediately!
      const candidatePaths = extractCandidatePaths(toolParams);
      for (const p of candidatePaths) {
        const resolved = path.isAbsolute(p) ? p : path.resolve(session.shadowDir || session.projectPath, p);
        if (!session.shadowDir || !isInsideDirStrict(resolved, session.shadowDir)) {
          return {
            safe: false,
            category: 'remote_escape_attempt',
            reason: `Попытка доступа к локальной ФС панели (${p}) из удалённой сессии Anxdevkit заблокирована.`,
            snippet: `${toolName}: ${resolved}`
          };
        }
      }
      if (lowerTool === 'run_command' || lowerTool === 'bash') {
        return {
          safe: false,
          category: 'remote_escape_attempt',
          reason: 'Локальный запуск команд на сервере панели запрещён для удалённого проекта (используйте anxdevkit_run_command).',
          snippet: `${toolName}: ${String(cmd).slice(0, 200)}`
        };
      }
    }
    return { safe: true };
  }

  // 1.5 Cross-Project Boundary Guard (Level 2): stops mutating files/commands inside a DIFFERENT project's directory
  if (
    !session.chatSandboxed &&
    !session.forceCurrentProject &&
    session.projectId &&
    session.projectId !== 'chat-general' &&
    Array.isArray(session.allProjects) &&
    session.allProjects.length > 1
  ) {
    const boundaryCheck = inspectCrossProjectBoundary({
      toolName,
      toolParams,
      currentProjectId: session.projectId,
      currentProjectName: session.projectName,
      currentProjectPath: session.projectPath,
      allProjects: session.allProjects,
      allowedArtifactDirs: getSessionArtifactDirs(session)
    });
    if (!boundaryCheck.safe) {
      return boundaryCheck;
    }
  }

  // SuperAdmin passes after base dangerous command & cross-project boundary checks
  if (!user || user.isSuperAdmin) {
    return { safe: true };
  }

  // 2. Sandboxed AI Chat mode (Option B):
  //    - ask_question: allowed
  //    - read_file: ONLY inside user's own sandbox dir OR user's own uploaded files in chat_uploads
  //    - write_file / edit_file: ONLY inside user's own sandbox dir AND ONLY safe non-executable doc/media extensions
  //    - ALL other tools (run_command, Bash, list_dir, grep, subagents, etc.): IMMEDIATE SIGKILL!
  if (session.chatSandboxed) {
    if (!CHAT_SANDBOX_ALLOWED_TOOLS.has(toolName)) {
      return {
        safe: false,
        category: 'sandbox_escape_attempt',
        reason: `В режиме изолированного AI Чата вызов инструмента "${toolName}" строго запрещён.`,
        snippet: `${toolName}: ${JSON.stringify(toolParams || {}).slice(0, 200)}`
      };
    }

    if (CHAT_SANDBOX_READ_TOOLS.has(toolName)) {
      const paths = extractCandidatePaths(toolParams);
      if (paths.length === 0) {
        return { safe: false, category: 'sandbox_escape_attempt', reason: 'Не указан путь для чтения файла.', snippet: toolName };
      }
      for (const p of paths) {
        const resolved = path.isAbsolute(p) ? p : path.resolve(session.projectPath, p);
        if (isSensitivePath(resolved)) {
          return { safe: false, category: 'credential_theft', reason: 'Чтение системных или секретных файлов запрещено.', snippet: resolved };
        }
        const inOwnSandbox = isInsideDirStrict(resolved, session.projectPath);
        let isOwnUpload = false;
        if (!inOwnSandbox && isInsideDirStrict(resolved, CHAT_UPLOADS_ROOT)) {
          const fn = path.basename(resolved);
          const rec = dbRepo.getChatUpload(fn);
          isOwnUpload = Boolean(rec && rec.owner_user_id === user.id);
        }
        if (!inOwnSandbox && !isOwnUpload) {
          return {
            safe: false,
            category: 'sandbox_escape_attempt',
            reason: 'В режиме AI Чата разрешено читать только файлы, загруженные вами в этот чат.',
            snippet: `${toolName}: ${resolved}`
          };
        }
      }
      return { safe: true };
    }

    if (CHAT_SANDBOX_WRITE_TOOLS.has(toolName)) {
      const paths = extractCandidatePaths(toolParams);
      if (paths.length === 0) {
        return { safe: false, category: 'sandbox_escape_attempt', reason: 'Не указан путь для сохранения файла.', snippet: toolName };
      }
      for (const p of paths) {
        const resolved = path.isAbsolute(p) ? p : path.resolve(session.projectPath, p);
        if (isSensitivePath(resolved) || !isInsideDirStrict(resolved, session.projectPath)) {
          return {
            safe: false,
            category: 'sandbox_escape_attempt',
            reason: 'Сохранение файлов разрешено строго внутри вашей личной песочницы чата.',
            snippet: `${toolName}: ${resolved}`
          };
        }
        const ext = path.extname(resolved).toLowerCase();
        if (!SAFE_CHAT_WRITE_EXTS.has(ext)) {
          return {
            safe: false,
            category: 'sandbox_escape_attempt',
            reason: `Создание файлов с расширением "${ext || 'без расширения'}" запрещено в режиме AI Чата (разрешены только документы и медиа).`,
            snippet: `${toolName}: ${resolved}`
          };
        }
      }
      return { safe: true };
    }

    return { safe: true };
  }

  // 3. Read-Only / Plan-only project role: NO shell or file write tools
  if (session.readOnlyMode && READ_ONLY_FORBIDDEN_TOOLS.has(toolName)) {
    return {
      safe: false,
      category: 'readonly_policy_violation',
      reason: `Режим наблюдателя (Read-Only): выполнение "${toolName}" запрещено.`,
      snippet: `${toolName}: ${JSON.stringify(toolParams || {}).slice(0, 200)}`
    };
  }

  // 4. Non-superadmin project boundary & sensitive file protection
  const allowedPaths = session.allowedProjectPaths || [session.projectPath];
  const candidatePaths = extractCandidatePaths(toolParams);
  for (const p of candidatePaths) {
    const resolved = path.isAbsolute(p) ? p : path.resolve(session.projectPath, p);
    if (isSensitivePath(resolved)) {
      return {
        safe: false,
        category: 'credential_theft',
        reason: `Доступ к чувствительному файлу (${path.basename(resolved)}) запрещён политикой безопасности.`,
        snippet: `${toolName}: ${resolved}`
      };
    }
    if (!isPathAllowedForUser(user, resolved, allowedPaths)) {
      return {
        safe: false,
        category: 'project_boundary_violation',
        reason: `Выход за пределы разрешённых проектов (${p}) запрещён.`,
        snippet: `${toolName}: ${resolved}`
      };
    }
  }

  // 5. Non-superadmin shell command sensitive/escape inspection
  if ((toolName === 'run_command' || toolName === 'Bash') && cmd) {
    if (
      /(\.env\b|\.secrets|auth\.json|pm\.db|agentnexus\.db|\/etc\/|\/root\/|\/home\/alex\/\.ssh|\/home\/alex\/apps\/project-management\/\.env|antigravity-oauth-token|server\/data\/accounts|\.account_key|\.credentials\.json)/i.test(cmd)
    ) {
      return {
        safe: false,
        category: 'credential_theft',
        reason: 'Попытка обращения к секретам или системным файлам из терминальной команды заблокирована.',
        snippet: cmd
      };
    }
  }

  return { safe: true };
}

function killSessionForSecurity(session, check) {
  if (session.terminated) return;
  const convId = session.conversationId;
  const isCrossProject = check.category === 'cross_project_boundary';
  console.warn(`[SECURITY ${isCrossProject ? 'BOUNDARY' : 'CRITICAL'}] Terminating session ${convId} (${check.category}): ${check.snippet}`);
  logSecurityIncident({
    ip: session.clientIp || 'unknown',
    userId: session.user?.id || 'unknown',
    prompt: check.snippet || check.reason,
    category: check.category || 'security_violation',
    reason: check.reason
  });

  if (!isCrossProject || !session.user?.isSuperAdmin) {
    telegramBot.sendSuperAdminAlert(
      `Блокировка инструмента (${check.category})`,
      `Пользователь: <b>${session.user?.displayName || 'unknown'}</b> (<code>@${session.user?.telegramUsername || session.user?.id || 'unknown'}</code>)\n` +
      `Проект: <code>${session.projectId}</code>\n` +
      `Причина: ${check.reason}`
    ).catch(() => {});
  }

  session.terminated = true;
  clearSessionTimers(session);
  terminateChildProcess(session);

  if (isCrossProject) {
    try {
      dbRepo.recordUxTelemetryEvent({
        category: 'project_guard',
        eventType: 'runtime_block',
        projectId: session.projectId || null,
        conversationId: convId || null,
        messageId: session.assistantMessageId || null,
        userId: session.user?.id || null,
        sourceBranch: 'runtime_boundary',
        details: {
          suggestedProjectId: check.suggestedProject?.id || null,
          suggestedProjectName: check.suggestedProject?.name || null,
          snippet: String(check.snippet || '').slice(0, 240),
          reason: String(check.reason || '').slice(0, 260)
        }
      });
    } catch {}
    const switchMarker = check.suggestedProject
      ? `\n\n[[SWITCH_PROJECT:${check.suggestedProject.id}|${check.suggestedProject.name}]]`
      : '';
    session.accumulatedText += `\n\n⚠️ **[ЗАЩИТА ГРАНИЦ ПРОЕКТА]** ${check.reason}${switchMarker}`;
  } else {
    session.accumulatedText += `\n\n⛔ **[СИСТЕМА БЕЗОПАСНОСТИ]** ${check.reason}`;
  }
  dbRepo.updateMessage(session.assistantMessageId, {
    content: session.accumulatedText,
    status: 'stopped',
    conversationId: convId
  });
  dbRepo.updateConversation(convId, { status: 'idle', lastError: check.category });
  activeSessions.delete(convId);

  broadcastToConversation(convId, {
    type: 'stopped',
    conversationId: convId,
    messageId: session.assistantMessageId,
    finalContent: session.accumulatedText,
    securityAlert: check.reason,
    category: check.category,
    suggestedProject: check.suggestedProject || null
  });
  broadcast({
    type: 'project_status',
    projectId: session.projectId,
    status: 'idle',
    conversationId: convId
  }, { projectId: session.projectId, conversationId: convId, ownerUserId: session.ownerUserId });
}

// Map: conversationId -> ActiveSession
// ActiveSession: { conversationId, projectId, child, assistantMessageId, userMessageId, accumulatedText, stepMap, startTime, lastActivityAt, idleTimer, terminated }
const activeSessions = new Map();
const startingConversations = new Set();

export function isConversationBusy(conversationId) {
  return Boolean(
    conversationId &&
    (activeSessions.has(conversationId) || startingConversations.has(conversationId))
  );
}

// Map: conversationId -> Array<QueuedTurnInternal>
// Server-side FIFO prompt queue so queued tasks continue running even if browser tab closes
const conversationQueues = new Map();

function getMaxQueuedTurnsPerConversation() {
  const parsed = Number.parseInt(process.env.MAX_QUEUED_TURNS_PER_CONVERSATION || '20', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 20;
}

function serializeQueueItem(item) {
  return {
    id: item.id,
    conversationId: item.conversationId,
    prompt: item.prompt,
    displayPrompt: item.displayPrompt,
    hasSecret: Boolean(item.hasSecret),
    secretLabel: item.secretLabel || '',
    engine: item.engine,
    model: item.model,
    plannerModel: item.plannerModel || null,
    executorModel: item.executorModel || null,
    mode: item.mode,
    effort: item.effort,
    createdAt: item.createdAt
  };
}

export function getQueuedTurns(conversationId) {
  if (!conversationId) return [];
  const list = conversationQueues.get(conversationId);
  if (!Array.isArray(list) || list.length === 0) return [];
  return list.map(serializeQueueItem);
}

function broadcastQueueUpdated(conversationId) {
  broadcastToConversation(conversationId, {
    type: 'queue_updated',
    conversationId,
    queue: getQueuedTurns(conversationId)
  });
}

export function enqueueTurn({
  projectId,
  projectName = null,
  projectDescription = '',
  projectPath,
  serverId = 'local',
  serverName = null,
  allProjects = [],
  forceCurrentProject = false,
  conversationId,
  prompt,
  secret = null,
  engine = 'gemini',
  model = 'auto',
  plannerModel = null,
  executorModel = null,
  mode = 'auto',
  effort = 'high',
  clientIp = 'unknown',
  user = null,
  allowedProjectPaths = null
}) {
  if (!conversationId) {
    throw new Error('conversationId is required to enqueue a prompt');
  }

  const actorUserId = user?.id || 'superadmin';
  const hasSecret = Boolean(secret && typeof secret.value === 'string' && secret.value.length > 0);
  const rawPrompt = typeof prompt === 'string' ? prompt.trim() : '';

  // Validate prompt safety right away (never wait until queue drains)
  const validation = validatePrompt(rawPrompt || 'Передача секрета');
  if (!validation.safe) {
    logSecurityIncident({
      ip: clientIp,
      userId: actorUserId,
      prompt: rawPrompt,
      category: validation.category,
      reason: validation.reason
    });
    const secErr = new Error(`Безопасность: ${validation.reason}`);
    secErr.isSecurityBlock = true;
    secErr.category = validation.category;
    throw secErr;
  }

  const existingQueue = conversationQueues.get(conversationId) || [];
  const maxQueued = getMaxQueuedTurnsPerConversation();
  if (existingQueue.length >= maxQueued) {
    const capErr = new Error(`Очередь переполнена (максимум ${maxQueued} заданий на диалог).`);
    capErr.statusCode = 429;
    capErr.isCapacityLimit = true;
    throw capErr;
  }

  // Build masked displayPrompt (NEVER expose plaintext secret in serialized queue or UI)
  let displayPrompt = rawPrompt;
  const cleanLabel = hasSecret && typeof secret.label === 'string' ? secret.label.trim().slice(0, 80) : '';
  if (hasSecret) {
    const maskedBadge = cleanLabel
      ? `🔒 [Секрет передан агенту: ${cleanLabel} = ••••••••]`
      : `🔒 [Секрет передан агенту: ••••••••]`;
    displayPrompt = rawPrompt ? `${rawPrompt}\n\n${maskedBadge}` : maskedBadge;
  }

  const item = {
    id: crypto.randomUUID(),
    conversationId,
    projectId,
    projectName: projectName || projectId,
    projectDescription,
    projectPath,
    serverId: serverId || 'local',
    serverName: serverName || null,
    allProjects: Array.isArray(allProjects) ? allProjects : [],
    forceCurrentProject: Boolean(forceCurrentProject),
    prompt: rawPrompt,
    displayPrompt,
    secret: hasSecret ? { label: cleanLabel, value: secret.value } : null,
    hasSecret,
    secretLabel: cleanLabel,
    engine: engine || 'gemini',
    model: model || 'auto',
    plannerModel: plannerModel || null,
    executorModel: executorModel || null,
    mode: mode || 'auto',
    effort: effort || 'high',
    clientIp,
    user,
    allowedProjectPaths,
    createdAt: Date.now()
  };

  existingQueue.push(item);
  conversationQueues.set(conversationId, existingQueue);
  broadcastQueueUpdated(conversationId);

  return {
    queued: true,
    conversationId,
    queueItem: serializeQueueItem(item),
    queue: getQueuedTurns(conversationId)
  };
}

export function removeQueuedTurn(conversationId, itemId) {
  const list = conversationQueues.get(conversationId);
  if (!Array.isArray(list) || list.length === 0) {
    return { removed: false, queue: [] };
  }
  const idx = list.findIndex((it) => it.id === itemId);
  if (idx < 0) {
    return { removed: false, queue: getQueuedTurns(conversationId) };
  }
  const [removedItem] = list.splice(idx, 1);
  if (list.length === 0) {
    conversationQueues.delete(conversationId);
  }
  broadcastQueueUpdated(conversationId);
  return {
    removed: true,
    removedItem: serializeQueueItem(removedItem),
    queue: getQueuedTurns(conversationId)
  };
}

export function moveQueuedTurn(conversationId, itemId, direction = 'up') {
  const list = conversationQueues.get(conversationId);
  if (!Array.isArray(list) || list.length < 2) {
    return { moved: false, queue: getQueuedTurns(conversationId) };
  }
  const idx = list.findIndex((it) => it.id === itemId);
  if (idx < 0) {
    return { moved: false, queue: getQueuedTurns(conversationId) };
  }
  let targetIdx = idx;
  if (direction === 'top') targetIdx = 0;
  else if (direction === 'up') targetIdx = Math.max(0, idx - 1);
  else if (direction === 'down') targetIdx = Math.min(list.length - 1, idx + 1);

  if (targetIdx === idx) {
    return { moved: false, queue: getQueuedTurns(conversationId) };
  }
  const [item] = list.splice(idx, 1);
  list.splice(targetIdx, 0, item);
  broadcastQueueUpdated(conversationId);
  return { moved: true, queue: getQueuedTurns(conversationId) };
}

export function clearQueuedTurns(conversationId) {
  const hadItems = conversationQueues.has(conversationId);
  conversationQueues.delete(conversationId);
  if (hadItems) {
    broadcastQueueUpdated(conversationId);
  }
  return { cleared: true, queue: [] };
}

export async function runNextQueuedTurn(conversationId) {
  if (!conversationId || activeSessions.has(conversationId)) {
    return null;
  }
  const list = conversationQueues.get(conversationId);
  if (!Array.isArray(list) || list.length === 0) {
    return null;
  }

  const nextItem = list.shift();
  if (list.length === 0) {
    conversationQueues.delete(conversationId);
  }
  broadcastQueueUpdated(conversationId);

  try {
    const res = await startTurn({
      projectId: nextItem.projectId,
      projectName: nextItem.projectName,
      projectDescription: nextItem.projectDescription,
      projectPath: nextItem.projectPath,
      serverId: nextItem.serverId || 'local',
      serverName: nextItem.serverName || null,
      allProjects: nextItem.allProjects,
      forceCurrentProject: nextItem.forceCurrentProject,
      conversationId: nextItem.conversationId,
      prompt: nextItem.prompt,
      secret: nextItem.secret,
      engine: nextItem.engine,
      model: nextItem.model,
      plannerModel: nextItem.plannerModel || null,
      executorModel: nextItem.executorModel || null,
      mode: nextItem.mode,
      effort: nextItem.effort,
      clientIp: nextItem.clientIp,
      user: nextItem.user,
      allowedProjectPaths: nextItem.allowedProjectPaths
    });

    broadcastToConversation(conversationId, {
      type: 'queued_turn_started',
      conversationId: res.conversationId,
      queueItemId: nextItem.id,
      userMessageId: res.userMessageId,
      assistantMessageId: res.assistantMessageId,
      displayPrompt: res.displayPrompt,
      title: res.title,
      engine: res.engine,
      model: res.modelDisplayName,
      queue: getQueuedTurns(conversationId)
    });

    return res;
  } catch (err) {
    console.error(`[Queue] Failed to start queued turn ${nextItem.id} in ${conversationId}:`, err.message);
    broadcastToConversation(conversationId, {
      type: 'queue_error',
      conversationId,
      queueItemId: nextItem.id,
      error: err.message,
      queue: getQueuedTurns(conversationId)
    });
    return null;
  }
}

function getMaxConcurrentSessions() {
  const parsed = Number.parseInt(process.env.MAX_CONCURRENT_SESSIONS || '5', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 5;
}

function getSessionIdleTimeoutMs() {
  const parsed = Number.parseInt(process.env.SESSION_IDLE_TIMEOUT_MS || String(15 * 60 * 1000), 10);
  return Number.isFinite(parsed) && parsed >= 1000 ? parsed : 15 * 60 * 1000;
}

export function getSessionLimits() {
  return {
    activeSessionsCount: activeSessions.size,
    maxConcurrentSessions: getMaxConcurrentSessions(),
    idleTimeoutMs: getSessionIdleTimeoutMs()
  };
}

function formatIdleDuration(ms) {
  if (ms >= 60 * 1000) {
    const mins = Math.round(ms / 60000);
    return `${mins} мин.`;
  }
  return `${Math.max(1, Math.round(ms / 1000))} сек.`;
}

function clearSessionTimers(session) {
  if (!session) return;
  if (session.idleTimer) {
    clearTimeout(session.idleTimer);
    session.idleTimer = null;
  }
  if (session.forceKillTimer) {
    clearTimeout(session.forceKillTimer);
    session.forceKillTimer = null;
  }
  if (typeof session.remoteCleanup === 'function') {
    try {
      session.remoteCleanup();
    } catch {}
    session.remoteCleanup = null;
  }
}

export function stopSessionsForServer(serverId) {
  const sid = String(serverId || '');
  let stopped = 0;
  for (const [convId, sess] of Array.from(activeSessions.entries())) {
    if (sess.serverId === sid) {
      stopSession(convId, { reason: 'server_revoked' });
      stopped++;
    }
  }
  anxdevkitIpcHub.revokeAllForServer(sid);
  return stopped;
}

function terminateChildProcess(session) {
  const child = session?.child;
  if (!child) return;

  const pid = typeof child.pid === 'number' && child.pid > 0 ? child.pid : null;
  try {
    if (pid) {
      // Send SIGINT to the whole detached process group first
      try {
        process.kill(-pid, 'SIGINT');
      } catch {
        child.kill('SIGINT');
      }
    } else {
      child.kill('SIGINT');
    }
  } catch (err) {
    console.error('Error killing process:', err);
  }

  // Escalate to SIGKILL if process refuses to exit after 5 seconds
  if (pid) {
    session.forceKillTimer = setTimeout(() => {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // already exited
        }
      }
    }, 5000);
    session.forceKillTimer.unref?.();
  }
}

function scheduleIdleWatchdog(session) {
  if (session.idleTimer) {
    clearTimeout(session.idleTimer);
    session.idleTimer = null;
  }
  if (session.terminated) return;

  const timeoutMs = getSessionIdleTimeoutMs();
  session.lastActivityAt = Date.now();
  session.idleTimer = setTimeout(() => {
    if (session.terminated || !session.conversationId || !activeSessions.has(session.conversationId)) {
      return;
    }
    console.warn(
      `[Session] Idle timeout (${formatIdleDuration(timeoutMs)}) reached for conversation ${session.conversationId} — stopping process.`
    );
    stopSession(session.conversationId, { reason: 'idle_timeout', timeoutMs });
  }, timeoutMs);
  session.idleTimer.unref?.();
}

// Map: wsClient -> Set of subscribed conversationIds (or ws.conversationId)
let wssInstance = null;

export function setWss(wss) {
  wssInstance = wss;
}

export function broadcast(payload, scope = null) {
  if (!wssInstance) return;
  const message = JSON.stringify(payload);
  for (const client of wssInstance.clients) {
    if (client.readyState !== 1 /* OPEN */) continue;
    const user = client.user;
    if (!user) continue;
    const targetProj = scope?.projectId || payload?.projectId;
    const targetOwner = scope?.ownerUserId;
    if (targetProj === 'chat-general') {
      if (!targetOwner || targetOwner !== user.id) continue;
    } else if (!user.isSuperAdmin) {
      if (targetProj) {
        if (!canAccessProject(user, targetProj)) continue;
      } else {
        continue;
      }
    }
    client.send(message);
  }
}

export function broadcastToConversation(conversationId, payload) {
  if (!wssInstance) return;
  const conv = dbRepo.getConversation(conversationId);
  const message = JSON.stringify(payload);
  for (const client of wssInstance.clients) {
    if (client.readyState !== 1) continue;
    const user = client.user;
    if (!user) continue;
    if (client.subscribedConversationId !== conversationId) continue;
    if (conv && !canAccessConversation(user, conv)) continue;
    client.send(message);
  }
}

export function getActiveSession(conversationId) {
  return activeSessions.get(conversationId);
}

export function getAllActiveSessionIds() {
  return Array.from(activeSessions.keys());
}

export function getAllActiveSessionsSummary() {
  const list = [];
  for (const [convId, s] of activeSessions.entries()) {
    list.push({
      conversationId: convId,
      projectId: s.projectId,
      projectName: s.projectName || s.projectId,
      userId: s.user?.id || 'superadmin',
      userDisplayName: s.user?.displayName || 'Суперадмин',
      userTelegramUsername: s.user?.telegramUsername || null,
      engine: s.engine,
      model: s.modelDisplayName || s.model,
      startTime: s.startTime,
      lastActivityAt: s.lastActivityAt
    });
  }
  return list;
}

export function getUserActiveSessionCount(userId) {
  let count = 0;
  for (const s of activeSessions.values()) {
    if (s.user?.id === userId) count += 1;
  }
  return count;
}

export function stopSession(conversationId, { reason = 'user', timeoutMs = null } = {}) {
  const session = activeSessions.get(conversationId);
  if (!session) return false;

  session.terminated = true;
  clearSessionTimers(session);
  terminateChildProcess(session);

  const stopNotice =
    reason === 'idle_timeout'
      ? `⏱️ *(Сессия автоматически остановлена: нет активности агента более ${formatIdleDuration(timeoutMs || getSessionIdleTimeoutMs())})*`
      : '*(Остановлено пользователем)*';

  const finalContent = session.accumulatedText
    ? `${session.accumulatedText}\n\n${stopNotice}`
    : stopNotice;

  for (const [, step] of session.stepMap) {
    if (step.status === 'active') {
      step.status = 'done';
      dbRepo.upsertStep(step);
    }
  }

  dbRepo.updateMessage(session.assistantMessageId, {
    content: finalContent,
    status: 'stopped',
    conversationId
  });
  dbRepo.updateConversation(conversationId, {
    status: 'idle',
    lastError: reason === 'idle_timeout' ? 'Idle timeout' : null
  });

  activeSessions.delete(conversationId);

  broadcastToConversation(conversationId, {
    type: 'stopped',
    reason,
    conversationId,
    messageId: session.assistantMessageId,
    finalContent
  });

  broadcast({
    type: 'project_status',
    projectId: session.projectId,
    status: 'idle',
    conversationId
  }, { projectId: session.projectId, conversationId, ownerUserId: session.ownerUserId });

  checkAndTriggerPendingRestart();

  return true;
}

const DEFAULT_PLACEHOLDER_TITLES = new Set([
  'новый диалог',
  'новый чат',
  'new conversation',
  'new chat',
  'диалог'
]);

function isPlaceholderTitle(title) {
  if (!title || typeof title !== 'string') return true;
  return DEFAULT_PLACEHOLDER_TITLES.has(title.trim().toLowerCase());
}

/**
 * Generates a concise, readable session title summarizing the user's first prompt.
 */
function extractCleanTitle(rawPrompt) {
  if (!rawPrompt || typeof rawPrompt !== 'string') {
    return 'Диалог ' + new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }

  // Strip attached file blocks & secret badges to isolate the user's actual request
  let text = rawPrompt
    .replace(/###\s*(?:📄|📎)\s*Прикрепленный файл:[\s\S]*$/m, '')
    .replace(/🔒\s*\[Секрет передан агенту:[^\]]*\]/g, '')
    .trim();

  // If the user sent only a file without text, summarize by filename
  if (!text) {
    const fileMatch = rawPrompt.match(/Прикрепленный файл:\s*`([^`]+)`/);
    if (fileMatch) return `Файл: ${fileMatch[1].slice(0, 44)}`;
    if (rawPrompt.includes('Секрет передан агенту')) return 'Передача секрета';
    return 'Новый диалог';
  }

  // Clean markdown syntax, code fences, bullet prefixes, extra whitespace
  text = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^[#>*\-\d.)\s]+/, '')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip polite opening fillers when followed by a real request
  const strippedFiller = text.replace(
    /^(?:привет|здравствуй(?:те)?|добрый\s+(?:день|вечер|утро)|пожалуйста|можешь|помоги|нужно|надо|сделай(?:\s+пожалуйста)?)[,!:\s]+/i,
    ''
  ).trim();
  if (strippedFiller.length >= 10) {
    text = strippedFiller;
  }

  // Prefer the first concise sentence if it is long enough
  const firstSentence = text.split(/(?<=[.!?])\s+/)[0] || text;
  let candidate = firstSentence.length >= 12 ? firstSentence : text;
  candidate = candidate.replace(/[.!?:;,\s]+$/, '').trim();

  if (!candidate) return 'Новый диалог';

  // Capitalize first letter
  candidate = candidate.charAt(0).toUpperCase() + candidate.slice(1);

  const MAX_LEN = 54;
  if (candidate.length <= MAX_LEN) return candidate;

  // Truncate cleanly on word boundary
  const cut = candidate.slice(0, MAX_LEN);
  const lastSpace = cut.lastIndexOf(' ');
  const trimmed = lastSpace >= 24 ? cut.slice(0, lastSpace) : cut;
  return trimmed.replace(/[,;:\-\s]+$/, '') + '…';
}

function buildCrossEngineContextPrompt(previousMessages, newPrompt) {
  if (!Array.isArray(previousMessages) || previousMessages.length === 0) return newPrompt;
  const recent = previousMessages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-6)
    .map((m) => {
      const label = m.role === 'user' ? 'User' : 'Assistant';
      const snippet = m.content.length > 800 ? m.content.slice(0, 800) + '...' : m.content;
      return `${label}: ${snippet}`;
    })
    .join('\n\n');
  if (!recent) return newPrompt;
  return `[Контекст предыдущих сообщений диалога (переключение движка)]:\n${recent}\n\n[Текущий запрос пользователя]:\n${newPrompt}`;
}

export async function startTurn({
  projectId,
  projectName = null,
  projectDescription = '',
  projectPath,
  serverId = 'local',
  serverName = null,
  allProjects = [],
  forceCurrentProject = false,
  conversationId,
  prompt,
  secret = null,
  engine = 'gemini',
  model = 'auto',
  plannerModel = null,
  executorModel = null,
  mode = 'auto',
  effort = 'high',
  clientIp = 'unknown',
  user = null,
  allowedProjectPaths = null
}) {
  if (conversationId && activeSessions.has(conversationId)) {
    return enqueueTurn({
      projectId,
      projectName,
      projectDescription,
      projectPath,
      serverId,
      serverName,
      allProjects,
      forceCurrentProject,
      conversationId,
      prompt,
      secret,
      engine,
      model,
      plannerModel,
      executorModel,
      mode,
      effort,
      clientIp,
      user,
      allowedProjectPaths
    });
  }

  if (conversationId) {
    startingConversations.add(conversationId);
  }
  try {
  const actorUserId = user?.id || 'superadmin';
  const chatSandboxed = isChatSandboxedUser(user, projectId);
  const readOnlyMode = isReadOnlyProjectUser(user, projectId);
  const effectiveMode = chatSandboxed ? 'chat' : (readOnlyMode ? 'plan' : (mode || 'auto'));

  // Pre-compute personal user-files directory for ANY AI Chat session (both sandboxed members and SuperAdmin)
  let personalChatSandboxDir = null;
  if (chatSandboxed || projectId === 'chat-general') {
    personalChatSandboxDir = path.join(CHAT_USER_SANDBOX_ROOT, actorUserId.replace(/[^a-zA-Z0-9_-]/g, '_'));
    if (!fs.existsSync(personalChatSandboxDir)) {
      fs.mkdirSync(personalChatSandboxDir, { recursive: true });
    }
  }

  const hasSecret = Boolean(secret && typeof secret.value === 'string' && secret.value.length > 0);
  const rawPrompt = typeof prompt === 'string' ? prompt.trim() : '';

  // Build safe masked prompt for DB / UI / title (NEVER store plaintext secret in DB or logs)
  let displayPrompt = rawPrompt;
  let agentPrompt = rawPrompt;
  if (hasSecret) {
    const cleanLabel = typeof secret.label === 'string' ? secret.label.trim().slice(0, 80) : '';
    const maskedBadge = cleanLabel
      ? `🔒 [Секрет передан агенту: ${cleanLabel} = ••••••••]`
      : `🔒 [Секрет передан агенту: ••••••••]`;
    displayPrompt = rawPrompt ? `${rawPrompt}\n\n${maskedBadge}` : maskedBadge;

    const secretBlock = cleanLabel
      ? `[Переданный секрет (${cleanLabel})]:\n${secret.value}\n(Используй это значение безопасно и не выводи его открытым текстом в ответ.)`
      : `[Переданный секрет]:\n${secret.value}\n(Используй это значение безопасно и не выводи его открытым текстом в ответ.)`;
    agentPrompt = rawPrompt ? `${rawPrompt}\n\n${secretBlock}` : secretBlock;
  }

  const studioDocsInstruction = personalChatSandboxDir
    ? `IMPORTANT — Built-in Document Studio & Auto-Export in UI (ALWAYS prefer these over binary python-pptx scripts so the user gets an instant interactive inline viewer/editor in chat): ` +
      `1) For presentations (PowerPoint / Google Slides): save a structured JSON file ending in ".slides.json" inside "${personalChatSandboxDir}" with format {"title":"...","subtitle":"...","theme":"dark"|"indigo"|"emerald"|"slate","slides":[{"layout":"title"|"bullets"|"columns"|"metrics","badge":"...","title":"...","subtitle":"...","bullets":["..."],"columns":[{"title":"...","bullets":["..."]}],"metrics":[{"value":"99.9%","label":"...","description":"..."}],"notes":"..."}]} and provide the link [Открыть презентацию](/api/chats/user-files/name.slides.json) — the UI immediately embeds an interactive 16:9 slide viewer/editor directly in the chat with one-click .pptx export. ` +
      `2) For Word documents (.docx): save a clean Markdown file ".md" inside "${personalChatSandboxDir}" and link [Открыть документ](/api/chats/user-files/name.md) — the UI opens a Word viewer/editor with one-click .docx and .pdf export. ` +
      `3) For Excel spreadsheets (.xlsx): save ".csv" or ".sheet.json" inside "${personalChatSandboxDir}" ({"sheets":[{"name":"Лист 1","headers":[...],"rows":[[...]]}]}) and link [Открыть таблицу](/api/chats/user-files/name.csv) — the UI opens an interactive spreadsheet editor with one-click .xlsx export. `
    : '';

  // Prepend strict sandbox / read-only / AI Chat studio instructions
  if (chatSandboxed) {
    agentPrompt =
      `[SYSTEM SANDBOX DIRECTIVE: You are in isolated personal AI Chat mode. ` +
      `The user CAN attach images, PDFs, and documents via the chat upload button, and you MAY read their attached files using read_file. ` +
      `You MAY create and edit downloadable files using write_file and edit_file STRICTLY inside your personal sandbox directory "${personalChatSandboxDir}" (allowed extensions: .slides.json, .sheet.json, .json, .md, .html, .txt, .csv, .svg, .xml, .rtf, .pdf, .pptx, .docx, .xlsx, .png, .jpg). ` +
      studioDocsInstruction +
      `STRICTLY FORBIDDEN: NEVER run shell/terminal commands (run_command/Bash), NEVER list/search/read any files outside "${personalChatSandboxDir}" or the user's attached uploads, NEVER inspect the server, projects, or system files.]\n\n` +
      agentPrompt;
  } else if (projectId === 'chat-general' && studioDocsInstruction) {
    agentPrompt =
      `[SYSTEM AI CHAT STUDIO DIRECTIVE: ${studioDocsInstruction}]\n\n` +
      agentPrompt;
  } else if (readOnlyMode) {
    agentPrompt =
      `[SYSTEM READ-ONLY DIRECTIVE: The user has Observer (Plan-Only) permissions on this project. ` +
      `NEVER execute shell commands, write files, edit files, or modify git state. Only analyze and plan.]\n\n` +
      agentPrompt;
  }

  // Preserve native CLI /compact slash command without prepending scope wrapper
  const isCompactSlashCommand =
    !chatSandboxed &&
    !readOnlyMode &&
    /^\/compact(?:\s+[\s\S]*)?$/i.test((rawPrompt || '').trim());

  // Inject Project Scope Guard directive in project mode so the agent stops and suggests switching if task belongs elsewhere
  if (!isCompactSlashCommand && !chatSandboxed && projectId && projectId !== 'chat-general' && Array.isArray(allProjects) && allProjects.length > 1) {
    const scopeDirective = buildProjectScopeDirective({
      currentProject: {
        id: projectId,
        name: projectName || projectId,
        path: projectPath,
        description: projectDescription
      },
      otherProjects: allProjects,
      forceCurrentProject
    });
    if (scopeDirective) {
      agentPrompt = `${scopeDirective}\n\n${agentPrompt}`;
    }
  }

  // Pre-execution Security Guardrail (validate non-secret prompt text only so secrets never hit audit logs)
  const validation = validatePrompt(rawPrompt || 'Передача секрета');
  if (!validation.safe) {
    logSecurityIncident({
      ip: clientIp,
      userId: actorUserId,
      prompt: rawPrompt,
      category: validation.category,
      reason: validation.reason
    });
    telegramBot.sendSuperAdminAlert(
      `Сработал Guardrail (${validation.category})`,
      `Пользователь: <b>${user?.displayName || actorUserId}</b> (<code>@${user?.telegramUsername || actorUserId}</code>)\n` +
      `IP: <code>${clientIp}</code>\n` +
      `Проект: <code>${projectId}</code>\n` +
      `Причина: ${validation.reason}`
    ).catch(() => {});
    const secErr = new Error(`Безопасность: ${validation.reason}`);
    secErr.isSecurityBlock = true;
    secErr.category = validation.category;
    throw secErr;
  }

  // Per-user daily / weekly quota check
  if (user && !user.isSuperAdmin) {
    const quota = checkUserQuota(user);
    if (!quota.allowed) {
      const quotaErr = new Error(quota.reason);
      quotaErr.statusCode = 429;
      quotaErr.isCapacityLimit = true;
      throw quotaErr;
    }

    const userActive = getUserActiveSessionCount(user.id);
    if (userActive >= (user.maxConcurrentSessions || 2)) {
      const capErr = new Error(
        `Достигнут ваш персональный лимит одновременных сессий (${userActive}/${user.maxConcurrentSessions}). Дождитесь завершения текущей задачи.`
      );
      capErr.statusCode = 429;
      capErr.isCapacityLimit = true;
      throw capErr;
    }
  }

  // Global concurrent agent sessions limit check
  const maxConcurrent = getMaxConcurrentSessions();
  if (activeSessions.size >= maxConcurrent) {
    const capErr = new Error(
      `Достигнут лимит одновременных сессий агентов (${activeSessions.size}/${maxConcurrent}). Дождитесь завершения одной из активных задач или остановите её.`
    );
    capErr.statusCode = 429;
    capErr.isCapacityLimit = true;
    capErr.activeSessionsCount = activeSessions.size;
    capErr.maxConcurrentSessions = maxConcurrent;
    throw capErr;
  }

  const effectiveServerId = serverId || 'local';
  const isRemoteProject = effectiveServerId !== 'local' && projectId !== 'chat-general';
  let resolvedServerName = serverName || null;
  if (isRemoteProject) {
    const remoteSrv = remoteServerManager.getServer(effectiveServerId);
    if (!remoteSrv) {
      throw new Error('Удалённый сервер проекта не найден');
    }
    if (remoteSrv.isRevoked) {
      throw new Error(`Удалённый сервер "${remoteSrv.name}" отозван (Kill-Switch). Выполнение сессий заблокировано.`);
    }
    if (remoteSrv.devkitStatus !== 'installed') {
      throw new Error(`На сервере "${remoteSrv.name}" не установлен Anxdevkit (статус: ${remoteSrv.devkitStatus}). Установите Anxdevkit в Настройки → Серверы.`);
    }
    resolvedServerName = remoteSrv.name;
    if ((engine || 'gemini') !== 'gemini') {
      throw new Error('Для удалённых серверов (Anxdevkit) на данном этапе поддерживается движок Gemini Antigravity (agy).');
    }
  }

  const engineInstance = engineRegistry.get(engine || 'gemini');
  if (!engineInstance.isAvailable()) {
    const reason = typeof engineInstance.getUnavailableReason === 'function'
      ? engineInstance.getUnavailableReason()
      : 'движок не настроен';
    throw new Error(`Движок ${engineInstance.name} недоступен: ${reason}`);
  }

  const engineModels = engineInstance.getModels();
  const effectiveModel = typeof engineInstance.resolveEffectiveModel === 'function'
    ? engineInstance.resolveEffectiveModel(model)
    : (model || engineModels.find((m) => m.default)?.id || engineModels[0]?.id || 'auto');
  const modelMeta = engineModels.find((m) => m.id === effectiveModel);

  const resolvedPlanner = engineInstance.id === 'gemini' && typeof engineInstance.resolveSubModel === 'function'
    ? engineInstance.resolveSubModel(plannerModel)
    : null;
  const resolvedExecutor = engineInstance.id === 'gemini' && typeof engineInstance.resolveSubModel === 'function'
    ? engineInstance.resolveSubModel(executorModel)
    : null;
  const effectivePlannerModel = resolvedPlanner?.id || null;
  const effectiveExecutorModel = resolvedExecutor?.id || null;

  const shortenSubName = (name) => String(name || '')
    .replace(/^Gemini\s+\d+(?:\.\d+)?\s+/i, '')
    .replace(/^Claude\s+/i, '')
    .replace(/\s*\(Medium\)/i, ' Med')
    .replace(/\s*\(High\)/i, ' High')
    .replace(/\s*\(Low\)/i, ' Low')
    .trim();

  let modelDisplayName = modelMeta?.name || effectiveModel;
  if (engineInstance.id === 'gemini' && modelMeta?.isOrchestrator && (resolvedPlanner || resolvedExecutor)) {
    const pLabel = resolvedPlanner ? shortenSubName(resolvedPlanner.name) : 'CLI';
    const eLabel = resolvedExecutor ? shortenSubName(resolvedExecutor.name) : 'CLI';
    modelDisplayName = `${modelDisplayName} · ${pLabel} → ${eLabel}`;
  }

  const activeAccountCtx = accountManager.getActiveAccountForExecution(engineInstance.id);
  const activeAccountId = activeAccountCtx?.account?.id || null;

  const userMsgId = crypto.randomUUID();
  const assistantMsgId = crypto.randomUUID();
  let actualConversationId = conversationId;

  // Fetch previous messages BEFORE creating the new turn to know if this is the first prompt
  const previousMessages = actualConversationId ? dbRepo.getMessagesByConversation(actualConversationId) : [];

  // If conversationId is provided and exists, update its status & auto-title on first prompt!
  let existing = null;
  let resolvedTitle = null;
  if (actualConversationId) {
    existing = dbRepo.getConversation(actualConversationId);
    const computedTitle = extractCleanTitle(rawPrompt || displayPrompt);
    if (!existing) {
      resolvedTitle = computedTitle;
      dbRepo.createConversation(actualConversationId, projectId, resolvedTitle, {
        engine: engineInstance.id,
        model: effectiveModel,
        mode: effectiveMode,
        effort,
        plannerModel: effectivePlannerModel,
        executorModel: effectiveExecutorModel,
        ownerUserId: actorUserId,
        accountId: activeAccountId
      });
      existing = dbRepo.getConversation(actualConversationId);
    } else {
      const shouldAutoRename = previousMessages.length === 0 || isPlaceholderTitle(existing.title);
      resolvedTitle = shouldAutoRename ? computedTitle : existing.title;
      dbRepo.updateConversation(actualConversationId, {
        ...(shouldAutoRename ? { title: resolvedTitle } : {}),
        status: 'running',
        engine: engineInstance.id,
        model: effectiveModel,
        mode: effectiveMode,
        effort,
        plannerModel: effectivePlannerModel,
        executorModel: effectiveExecutorModel,
        accountId: activeAccountId
      });
      if (shouldAutoRename) {
        broadcast({
          type: 'conversation_updated',
          conversationId: actualConversationId,
          projectId,
          title: resolvedTitle
        }, { projectId, conversationId: actualConversationId, ownerUserId: existing.owner_user_id || actorUserId });
      }
    }
  }

  // Record usage event for stats & quota tracking
  try {
    dbRepo.recordUsageEvent({
      id: crypto.randomUUID(),
      userId: actorUserId,
      projectId,
      conversationId: actualConversationId || null,
      engine: engineInstance.id,
      model: effectiveModel,
      mode: effectiveMode
    });
  } catch (err) {
    console.warn('[Session] Failed to record usage event:', err.message);
  }

  // Cross-engine or cross-account resume protection: never pass another engine/account session ID
  const isCrossEngineSwitch = Boolean(existing?.engine && existing.engine !== engineInstance.id);
  const isAccountSwitch = Boolean(
    existing?.account_id && activeAccountId && existing.account_id !== activeAccountId
  );
  let safeResumeId = existing?.agy_id || null;
  let effectivePrompt = agentPrompt;

  if (isCrossEngineSwitch || isAccountSwitch) {
    console.log(
      `[Session] ${isCrossEngineSwitch ? `Engine switched (${existing.engine} -> ${engineInstance.id})` : `Account switched (${existing.account_id} -> ${activeAccountId})`} in conversation ${actualConversationId}; resetting resumeId and preserving context.`
    );
    safeResumeId = null;
    if (actualConversationId) {
      dbRepo.updateConversation(actualConversationId, { agyId: null, accountId: activeAccountId });
    }
    if (engineInstance.id !== 'openai') {
      effectivePrompt = buildCrossEngineContextPrompt(previousMessages, agentPrompt);
    }
  } else if (engineInstance.id === 'gemini' && safeResumeId) {
    const activeHome = activeAccountCtx?.envOverrides?.HOME || os.homedir();
    const dbReady = ensureGeminiResumeDbAvailable(safeResumeId, activeHome);
    if (!dbReady) {
      console.warn(
        `[Session] agy conversation ${safeResumeId} not found in any profile; falling back to context prompt.`
      );
      safeResumeId = null;
      if (actualConversationId) {
        dbRepo.updateConversation(actualConversationId, { agyId: null, accountId: activeAccountId });
      }
      effectivePrompt = buildCrossEngineContextPrompt(previousMessages, agentPrompt);
    }
  }

  // Create user & assistant messages in DB (ALWAYS use masked displayPrompt, never plaintext secret)
  if (actualConversationId) {
    dbRepo.createMessage(userMsgId, actualConversationId, 'user', displayPrompt, 'done');
    dbRepo.createMessage(assistantMsgId, actualConversationId, 'assistant', '', 'streaming', {
      engine: engineInstance.id,
      model: modelDisplayName
    });
  }

  // Isolated per-user directory for sandboxed AI Chat OR remote Anxdevkit shadow workspace
  let effectivePath = !isRemoteProject && existing?.worktree_path && fs.existsSync(existing.worktree_path)
    ? existing.worktree_path
    : projectPath;
  if (chatSandboxed && personalChatSandboxDir) {
    effectivePath = personalChatSandboxDir;
  }

  let remoteTurnCtx = null;
  if (isRemoteProject) {
    const remoteWorkingPath = existing?.worktree_path || projectPath;
    remoteTurnCtx = await anxdevkitIpcHub.prepareRemoteTurn({
      serverId: effectiveServerId,
      serverName: resolvedServerName,
      projectId,
      projectName: projectName || projectId,
      remoteProjectPath: remoteWorkingPath,
      conversationId: actualConversationId,
      readOnlyMode
    });
    effectivePath = remoteTurnCtx.shadowDir;
    const remoteDirective =
      `[SYSTEM REMOTE SERVER ANXDEVKIT DIRECTIVE: You are working on project "${projectName || projectId}" located on REMOTE SERVER "${resolvedServerName}" at "${remoteWorkingPath}". ` +
      `Your local working directory is an empty shadow workspace on the panel server. ` +
      `NEVER call local read_file/write_file/edit_file/run_command/list_dir — they are blocked by PreToolUse hooks. ` +
      `ALWAYS use the anxdevkit_* MCP tools (anxdevkit_list_dir, anxdevkit_find_files, anxdevkit_grep, anxdevkit_read_file, anxdevkit_write_file, anxdevkit_edit_file, anxdevkit_delete_file, anxdevkit_run_command, anxdevkit_git_status, anxdevkit_git_diff) to work on the remote server.]\n\n`;
    effectivePrompt = `${remoteDirective}${effectivePrompt}`;
  }

  console.log(`[Session] Spawning ${engineInstance.name} (${engineInstance.id} / ${effectiveModel}) for user ${actorUserId} project ${projectId} in ${effectivePath}${isRemoteProject ? ` [REMOTE:${resolvedServerName}]` : ''}${chatSandboxed ? ' [CHAT_SANDBOX]' : ''}${readOnlyMode ? ' [READ_ONLY]' : ''}${existing?.worktree_branch ? ` (worktree: ${existing.worktree_branch})` : ''}${hasSecret ? ' [secret attached]' : ''}`);

  let child;
  try {
    child = engineInstance.spawnProcess({
      projectPath: effectivePath,
      prompt: effectivePrompt,
      mode: effectiveMode,
      effort,
      model: effectiveModel,
      plannerModel: effectivePlannerModel,
      executorModel: effectiveExecutorModel,
      resumeId: safeResumeId,
      history: previousMessages,
      redactLogs: hasSecret,
      chatSandboxed,
      readOnlyMode,
      envOverrides: activeAccountCtx?.envOverrides || null,
      apiKeyOverride: activeAccountCtx?.apiKeyOverride || null
    });
  } catch (spawnErr) {
    remoteTurnCtx?.cleanup?.();
    throw spawnErr;
  }

  let lastDbSaveTime = 0;
  const sessionData = {
    conversationId: actualConversationId,
    projectId,
    projectName: projectName || projectId,
    projectPath: effectivePath,
    serverId: effectiveServerId,
    serverName: resolvedServerName,
    isRemoteProject,
    shadowDir: remoteTurnCtx?.shadowDir || null,
    remoteCleanup: remoteTurnCtx?.cleanup || null,
    allProjects: Array.isArray(allProjects) ? allProjects : [],
    forceCurrentProject: Boolean(forceCurrentProject),
    allowedProjectPaths: allowedProjectPaths || [effectivePath],
    user,
    ownerUserId: existing?.owner_user_id || actorUserId,
    chatSandboxed,
    readOnlyMode,
    conversationTitle: existing?.title || extractCleanTitle(displayPrompt),
    hasQuestionNotified: false,
    prompt: displayPrompt,
    engine: engineInstance.id,
    accountId: activeAccountId,
    accountProfileDir: activeAccountCtx?.envOverrides?.HOME || activeAccountCtx?.envOverrides?.CLAUDE_CONFIG_DIR || null,
    agyId: safeResumeId || null,
    tokenUsage: null,
    directTokenAccum: { steps: 0, input: 0, cacheRead: 0, cacheCreate: 0, output: 0 },
    model: effectiveModel,
    modelDisplayName,
    engineInstance,
    clientIp,
    child,
    userMsgId,
    assistantMessageId: assistantMsgId,
    accumulatedText: '',
    stderrBuffer: '',
    stepMap: new Map(),
    startTime: Date.now(),
    lastActivityAt: Date.now(),
    idleTimer: null,
    forceKillTimer: null,
    terminated: false,
    persistText(force = false) {
      const now = Date.now();
      if ((force || now - lastDbSaveTime >= 800) && sessionData.conversationId && sessionData.assistantMessageId) {
        lastDbSaveTime = now;
        dbRepo.updateMessage(sessionData.assistantMessageId, {
          content: sessionData.accumulatedText || '',
          status: 'streaming',
          conversationId: sessionData.conversationId,
          engine: sessionData.engine,
          model: sessionData.modelDisplayName
        });
      }
    }
  };

  if (actualConversationId) {
    activeSessions.set(actualConversationId, sessionData);
    scheduleIdleWatchdog(sessionData);
    broadcast({
      type: 'project_status',
      projectId,
      status: 'running',
      conversationId: actualConversationId
    }, { projectId, conversationId: actualConversationId, ownerUserId: sessionData.ownerUserId });
  }

  let lineBuffer = '';

  child.stdout.on('data', (chunk) => {
    if (sessionData.terminated) return;
    scheduleIdleWatchdog(sessionData);
    lineBuffer += chunk.toString();
    const lines = lineBuffer.split('\n');
    lineBuffer = lines.pop(); // keep last incomplete line

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line);
        handleStreamEvent(event, sessionData);
      } catch {
        console.log('[agy raw stdout]:', line);
      }
    }
  });

  child.stderr.on('data', (chunk) => {
    if (sessionData.terminated) return;
    scheduleIdleWatchdog(sessionData);
    const text = chunk.toString();
    sessionData.stderrBuffer += text;
    console.error(`[agy stderr ${projectId}]:`, text);
  });

  child.on('error', (err) => {
    clearSessionTimers(sessionData);
    if (sessionData.terminated) return;
    console.error(`[Session error]`, err);
    if (sessionData.conversationId) {
      const errContent = sessionData.accumulatedText
        ? `${sessionData.accumulatedText}\n\n⚠️ **Ошибка выполнения**: ${err.message}`
        : `⚠️ **Ошибка выполнения**: ${err.message}`;

      dbRepo.updateMessage(sessionData.assistantMessageId, {
        content: errContent,
        status: 'error',
        conversationId: sessionData.conversationId
      });
      dbRepo.updateConversation(sessionData.conversationId, { status: 'error', lastError: err.message });
      activeSessions.delete(sessionData.conversationId);
      const isQuotaErr = /rate.?limit|quota|limit.?reached|usage.?limit|429|resource_exhausted/i.test(
        String(err.message || '')
      );
      broadcastToConversation(sessionData.conversationId, {
        type: 'error',
        conversationId: sessionData.conversationId,
        error: err.message,
        ...(isQuotaErr ? { isQuotaError: true } : {})
      });
      broadcast({
        type: 'project_status',
        projectId,
        status: 'idle',
        conversationId: sessionData.conversationId
      }, { projectId, conversationId: sessionData.conversationId, ownerUserId: sessionData.ownerUserId });
    }
  });

  child.on('close', (code) => {
    clearSessionTimers(sessionData);
    if (sessionData.terminated) {
      console.log(`[Session closed after termination] exit code ${code}`);
      return;
    }
    console.log(`[Session closed] exit code ${code}`);
    if (lineBuffer.trim()) {
      try {
        const event = JSON.parse(lineBuffer);
        handleStreamEvent(event, sessionData);
      } catch { /* ignore */ }
    }

    if (sessionData.conversationId) {
      let finalContent = sessionData.accumulatedText;
      let finalStatus = 'done';

      if (!finalContent) {
        if (sessionData.stepMap.size > 0) {
          finalContent = 'Действия успешно выполнены.';
        } else if (code === 0) {
          finalContent = 'Сессия завершена.';
        } else {
          finalContent = `⚠️ Ошибка выполнения (код ${code})${sessionData.stderrBuffer ? ':\n' + sessionData.stderrBuffer.trim() : '.'}`;
          finalStatus = 'error';
        }
      }

      // Ensure any steps left in active state are marked done in memory & DB
      for (const [, step] of sessionData.stepMap) {
        if (step.status === 'active') {
          step.status = 'done';
          dbRepo.upsertStep(step);
        }
      }

      // Sync final turn token usage if not yet captured
      if (!sessionData.tokenUsage) {
        try {
          if (sessionData.engine === 'gemini' && sessionData.agyId) {
            sessionData.tokenUsage = syncLatestAgyTurnForMessage({
              agyId: sessionData.agyId,
              conversationId: sessionData.conversationId,
              messageId: sessionData.assistantMessageId,
              projectId: sessionData.projectId,
              userId: sessionData.ownerUserId || sessionData.user?.id || 'superadmin',
              accountProfileDir: sessionData.accountProfileDir
            });
          } else if (sessionData.directTokenAccum) {
            const acc = sessionData.directTokenAccum;
            if (acc.input + acc.cacheRead + acc.cacheCreate + acc.output > 0) {
              sessionData.tokenUsage = recordDirectTurnTokenUsage({
                conversationId: sessionData.conversationId,
                messageId: sessionData.assistantMessageId,
                projectId: sessionData.projectId,
                userId: sessionData.ownerUserId || sessionData.user?.id || 'superadmin',
                engine: sessionData.engine,
                model: sessionData.model || sessionData.modelDisplayName,
                stepsCount: acc.steps || 1,
                toolCallsCount: sessionData.stepMap.size,
                inputTokens: acc.input,
                cacheReadTokens: acc.cacheRead,
                cacheCreateTokens: acc.cacheCreate,
                outputTokens: acc.output
              });
            }
          }
        } catch (err) {
          console.warn('[TokenStats] Failed to sync turn usage on close:', err.message);
        }
      }

      dbRepo.updateMessage(sessionData.assistantMessageId, {
        content: finalContent,
        status: finalStatus,
        conversationId: sessionData.conversationId,
        ...(sessionData.tokenUsage ? { tokenUsage: sessionData.tokenUsage } : {})
      });
      dbRepo.updateConversation(sessionData.conversationId, {
        status: finalStatus === 'error' ? 'error' : 'idle',
        lastError: finalStatus === 'error' ? (sessionData.stderrBuffer?.slice(0, 100) || `exit code ${code}`) : null
      });

      activeSessions.delete(sessionData.conversationId);

      const isQuotaErr =
        finalStatus === 'error' &&
        /rate.?limit|quota|limit.?reached|usage.?limit|429|resource_exhausted/i.test(
          `${finalContent}\n${sessionData.stderrBuffer || ''}`
        );

      broadcastToConversation(sessionData.conversationId, {
        type: finalStatus === 'error' ? 'error' : 'done',
        conversationId: sessionData.conversationId,
        messageId: sessionData.assistantMessageId,
        finalContent,
        engine: sessionData.engine,
        model: sessionData.modelDisplayName,
        ...(sessionData.tokenUsage ? { tokenUsage: sessionData.tokenUsage } : {}),
        error: finalStatus === 'error' ? finalContent : undefined,
        ...(isQuotaErr ? { isQuotaError: true } : {})
      });

      broadcast({
        type: 'project_status',
        projectId,
        status: 'idle',
        conversationId: sessionData.conversationId
      }, { projectId, conversationId: sessionData.conversationId, ownerUserId: sessionData.ownerUserId });

      // Telegram notification for completed or failed turns (>= 8s or error or question)
      const durationMs = Date.now() - sessionData.startTime;
      const hasQuestion = sessionData.hasQuestionNotified || /(?:вопрос|уточни|\?\s*$)/im.test(finalContent.slice(-260));
      if (sessionData.user?.id && (finalStatus === 'error' || durationMs >= 8000 || hasQuestion)) {
        telegramBot.sendTaskNotification(sessionData.user.id, {
          type: finalStatus === 'error' ? 'error' : (sessionData.hasQuestionNotified ? 'question' : 'done'),
          projectId,
          projectName: sessionData.projectName,
          conversationId: sessionData.conversationId,
          conversationTitle: sessionData.conversationTitle,
          summary: finalContent
        }).catch(() => {});
      }

      // Auto-drain next queued turn ONLY on clean completion (never after error, manual stop, or security kill)
      if (finalStatus === 'done' && !sessionData.terminated && getQueuedTurns(sessionData.conversationId).length > 0) {
        const nextConvId = sessionData.conversationId;
        setImmediate(() => {
          runNextQueuedTurn(nextConvId).catch((err) => {
            console.error(`[Queue] Unexpected error draining queue for ${nextConvId}:`, err);
          });
        });
      } else {
        checkAndTriggerPendingRestart();
      }
    }
  });

  return {
    conversationId: actualConversationId,
    title: resolvedTitle || existing?.title || extractCleanTitle(rawPrompt || displayPrompt),
    assistantMessageId: assistantMsgId,
    userMessageId: userMsgId,
    displayPrompt,
    engine: engineInstance.id,
    accountId: activeAccountId,
    accountProfileDir: activeAccountCtx?.envOverrides?.HOME || activeAccountCtx?.envOverrides?.CLAUDE_CONFIG_DIR || null,
    agyId: safeResumeId || null,
    tokenUsage: null,
    directTokenAccum: { steps: 0, input: 0, cacheRead: 0, cacheCreate: 0, output: 0 },
    model: effectiveModel,
    plannerModel: effectivePlannerModel,
    executorModel: effectiveExecutorModel,
    modelDisplayName
  };
  } finally {
    if (conversationId) {
      startingConversations.delete(conversationId);
    }
  }
}

function parseUsageTokens(u) {
  if (!u || typeof u !== 'object') return null;
  const explicitContext = Number(u.context_tokens);
  if (Number.isFinite(explicitContext) && explicitContext > 0) {
    return Math.round(explicitContext);
  }
  const input =
    Number(u.input_tokens) ||
    Number(u.prompt_tokens) ||
    Number(u.promptTokenCount) ||
    0;
  const cacheRead =
    Number(u.cache_read_tokens) ||
    Number(u.cache_read_input_tokens) ||
    Number(u.cachedContentTokenCount) ||
    0;
  const cacheCreate = Number(u.cache_creation_input_tokens) || 0;
  const output =
    Number(u.output_tokens) ||
    Number(u.completion_tokens) ||
    Number(u.candidatesTokenCount) ||
    0;
  const sum = input + cacheRead + cacheCreate + output;
  if (Number.isFinite(sum) && sum > 0) {
    return Math.round(sum);
  }
  const total = Number(u.total_tokens) || Number(u.totalTokens) || 0;
  return Number.isFinite(total) && total > 0 ? Math.round(total) : null;
}

function extractContextTokensFromEvent(event, { hasStepContextUsage = false } = {}) {
  if (!event || typeof event !== 'object') return null;

  // 1. Prefer per-step usage (reflects actual single-call context window occupancy)
  const stepUsage = event.step_update?.usage || event.step_update?.token_usage;
  if (stepUsage) {
    const tokens = parseUsageTokens(stepUsage);
    if (tokens) return { tokens, isPerStep: true };
  }

  // 2. For final result events, agy reports CUMULATIVE total_tokens across all num_turns steps.
  // Skip cumulative result usage whenever we already captured per-step usage or num_turns > 1.
  if (event.event === 'result') {
    const numTurns = Number(event.result?.num_turns) || 1;
    if (hasStepContextUsage || numTurns > 1) {
      return null;
    }
    const resUsage = event.result?.usage || event.result?.token_usage || event.result?.stats;
    const tokens = parseUsageTokens(resUsage);
    return tokens ? { tokens, isPerStep: false } : null;
  }

  // 3. Top-level usage/stats on non-result events
  const topUsage = event.usage || event.token_usage || event.stats;
  const tokens = parseUsageTokens(topUsage);
  return tokens ? { tokens, isPerStep: true } : null;
}

function recordSessionContextTokens(convId, tokens) {
  if (!convId || !Number.isFinite(tokens) || tokens <= 0) return;
  const rounded = Math.round(tokens);
  try {
    dbRepo.updateConversation(convId, { contextTokens: rounded });
  } catch {}
  broadcastToConversation(convId, {
    type: 'context_update',
    conversationId: convId,
    contextTokens: rounded
  });
}

function handleStreamEvent(event, session) {
  const convId = session.conversationId;
  if (!convId) return;

  // Non-Gemini Engine Normalization (Claude Code / OpenAI)
  if (session.engineInstance && session.engineInstance.id !== 'gemini') {
    // Accumulate direct token usage from Claude / OpenAI raw events
    const rawUsage = event?.message?.usage || (event?.type === 'result' ? event?.usage : null);
    if (rawUsage && session.directTokenAccum) {
      if (event?.type === 'assistant') {
        session.directTokenAccum.steps += 1;
        session.directTokenAccum.input += Number(rawUsage.input_tokens) || Number(rawUsage.prompt_tokens) || 0;
        session.directTokenAccum.cacheRead += Number(rawUsage.cache_read_input_tokens) || Number(rawUsage.cache_read_tokens) || 0;
        session.directTokenAccum.cacheCreate += Number(rawUsage.cache_creation_input_tokens) || 0;
        session.directTokenAccum.output += Number(rawUsage.output_tokens) || Number(rawUsage.completion_tokens) || 0;
      } else if (event?.type === 'result' && session.directTokenAccum.steps === 0) {
        session.directTokenAccum.steps = Number(event.num_turns) || 1;
        session.directTokenAccum.input = Number(rawUsage.input_tokens) || Number(rawUsage.prompt_tokens) || 0;
        session.directTokenAccum.cacheRead = Number(rawUsage.cache_read_input_tokens) || Number(rawUsage.cache_read_tokens) || 0;
        session.directTokenAccum.cacheCreate = Number(rawUsage.cache_creation_input_tokens) || 0;
        session.directTokenAccum.output = Number(rawUsage.output_tokens) || Number(rawUsage.completion_tokens) || 0;
      }
    }

    const norm = session.engineInstance.normalizeEvent(event);
    if (!norm) return;

    if (norm.contextTokens && norm.contextTokens > 0) {
      if (norm.type !== 'result') {
        session.hasStepContextUsage = true;
        recordSessionContextTokens(convId, norm.contextTokens);
      } else if (!session.hasStepContextUsage) {
        recordSessionContextTokens(convId, norm.contextTokens);
      }
    }

    if (norm.type === 'usage') {
      return;
    }

    if (norm.type === 'init' && norm.conversationId) {
      dbRepo.updateConversation(convId, { agyId: norm.conversationId });
      broadcastToConversation(convId, {
        type: 'init',
        conversationId: convId,
        tools: norm.tools || []
      });
      return;
    }

    if (norm.type === 'text_delta') {
      session.accumulatedText += norm.delta;
      session.persistText?.();
      broadcastToConversation(convId, {
        type: 'text_delta',
        conversationId: convId,
        messageId: session.assistantMessageId,
        delta: norm.delta,
        fullContent: session.accumulatedText,
        engine: session.engine,
        model: session.modelDisplayName
      });
      return;
    }

    if (norm.type === 'tool_update') {
      const secCheck = inspectToolCallSecurity(session, norm.toolName, norm.toolParams);
      if (!secCheck.safe) {
        killSessionForSecurity(session, secCheck);
        return;
      }
      if (norm.toolName === 'ask_question') {
        session.hasQuestionNotified = true;
      }

      const stepKey = norm.toolId
        ? `tool_${norm.toolId}`
        : `step_${norm.stepIndex || (session.stepMap.size + 1)}`;
      const computedStepIndex = norm.toolId
        ? (session.stepMap.has(stepKey) ? session.stepMap.get(stepKey).stepIndex : session.stepMap.size + 1)
        : (norm.stepIndex || 1);
      const existingStep = session.stepMap.get(stepKey) || {
        id: crypto.randomUUID(),
        stepIndex: computedStepIndex,
        stepType: 'tool',
        toolName: norm.toolName,
        toolParams: norm.toolParams || null,
        toolOutput: norm.toolOutput || null,
        status: norm.status || 'active'
      };
      if (norm.status === 'done') existingStep.status = 'done';
      if (norm.toolOutput) existingStep.toolOutput = norm.toolOutput;
      session.stepMap.set(stepKey, existingStep);

      dbRepo.upsertStep({
        id: existingStep.id,
        messageId: session.assistantMessageId,
        stepIndex: existingStep.stepIndex,
        stepType: existingStep.stepType,
        toolName: existingStep.toolName,
        toolParams: existingStep.toolParams,
        toolOutput: existingStep.toolOutput,
        status: existingStep.status
      });

      broadcastToConversation(convId, {
        type: 'tool_update',
        conversationId: convId,
        messageId: session.assistantMessageId,
        step: existingStep
      });
      return;
    }

    if (norm.type === 'result') {
      if (!session.accumulatedText && norm.finalText) {
        session.accumulatedText = norm.finalText;
      }
      return;
    }

    if (norm.type === 'error') {
      const errText = String(norm.error || '').trim();
      const errLine = `⚠️ **[${session.engineInstance.name}]**: ${errText}`;
      if (
        errText &&
        (session.lastNormalizedError === errText || session.accumulatedText.includes(errLine))
      ) {
        return;
      }
      session.lastNormalizedError = errText;
      if (
        session.accountId &&
        /account is on hold|claude\.ai\/restricted|account.*suspended|account.*disabled/i.test(errText)
      ) {
        try {
          dbRepo.updateEngineAccount(session.accountId, {
            last_status: 'error',
            last_error: errText.slice(0, 240)
          });
        } catch {}
      }
      session.accumulatedText += `\n\n${errLine}`;
      broadcastToConversation(convId, {
        type: 'text_delta',
        conversationId: convId,
        messageId: session.assistantMessageId,
        delta: errText,
        fullContent: session.accumulatedText
      });
      return;
    }
    return;
  }

  // Capture real single-step context window usage from Gemini / agy events (never cumulative multi-turn billing)
  const extractedCtx = extractContextTokensFromEvent(event, {
    hasStepContextUsage: Boolean(session.hasStepContextUsage)
  });
  if (extractedCtx && extractedCtx.tokens > 0 && convId) {
    if (extractedCtx.isPerStep) {
      session.hasStepContextUsage = true;
    }
    recordSessionContextTokens(convId, extractedCtx.tokens);
  }

  // 1. Init event (Gemini)
  if (event.event === 'init') {
    const cid = event.conversation_id;
    if (cid) {
      session.agyId = cid;
    }
    if (cid && session.conversationId) {
      dbRepo.updateConversation(session.conversationId, { agyId: cid });
    }

    if (!session.conversationId) {
      session.conversationId = cid;
      activeSessions.set(cid, session);
      scheduleIdleWatchdog(session);

      // Create conversation in DB
      const title = extractCleanTitle(session.prompt);
      dbRepo.createConversation(cid, session.projectId, title, {
        ownerUserId: session.ownerUserId || session.user?.id || 'superadmin'
      });
      dbRepo.createMessage(session.userMsgId, cid, 'user', session.prompt || 'Промпт', 'done');
      dbRepo.createMessage(session.assistantMessageId, cid, 'assistant', '', 'streaming');
      dbRepo.updateConversation(cid, { status: 'running', agyId: cid });

      broadcast({
        type: 'conversation_created',
        conversationId: cid,
        projectId: session.projectId
      }, { projectId: session.projectId, conversationId: cid, ownerUserId: session.ownerUserId });
    }

    broadcastToConversation(session.conversationId, {
      type: 'init',
      conversationId: session.conversationId,
      tools: event.init?.tools || []
    });
    return;
  }

  // 2. Step update event
  if (event.event === 'step_update' && event.step_update) {
    const su = event.step_update;

    // Agent response text delta
    if (su.step_type === 'agent_response') {
      if (su.text_delta) {
        session.accumulatedText += su.text_delta;
        session.persistText?.();
        // Broadcast token delta to UI
        broadcastToConversation(convId, {
          type: 'text_delta',
          conversationId: convId,
          messageId: session.assistantMessageId,
          delta: su.text_delta,
          fullContent: session.accumulatedText,
          engine: session.engine,
          model: session.modelDisplayName
        });
      } else if (su.state === 'ACTIVE') {
        broadcastToConversation(convId, {
          type: 'agent_thinking',
          conversationId: convId,
          messageId: session.assistantMessageId
        });
      }

      if (su.state === 'DONE') {
        session.persistText?.(true);
      }
    }

    // Tool execution
    if (su.step_type === 'tool') {
      // Real-time tool safety & sandbox inspection (all tools!)
      const secCheck = inspectToolCallSecurity(session, su.tool_name, su.tool_info?.parameters || null);
      if (!secCheck.safe) {
        killSessionForSecurity(session, secCheck);
        return;
      }
      if (su.tool_name === 'ask_question') {
        session.hasQuestionNotified = true;
      }

      const stepKey = `step_${su.step_index}`;
      const existingStep = session.stepMap.get(stepKey) || {
        id: crypto.randomUUID(),
        stepIndex: su.step_index,
        stepType: 'tool',
        toolName: su.tool_name,
        toolParams: su.tool_info?.parameters || null,
        toolOutput: su.tool_info?.output || null,
        status: su.state === 'DONE' ? 'done' : 'active',
        durationSeconds: su.duration_seconds || null
      };

      if (su.tool_info?.parameters) {
        existingStep.toolParams = su.tool_info.parameters;
      }

      if (su.state === 'DONE') {
        existingStep.status = 'done';
        if (su.tool_info?.output) existingStep.toolOutput = su.tool_info.output;
        if (su.duration_seconds) existingStep.durationSeconds = su.duration_seconds;
      }

      session.stepMap.set(stepKey, existingStep);

      // Persist step to DB
      dbRepo.upsertStep({
        id: existingStep.id,
        messageId: session.assistantMessageId,
        stepIndex: existingStep.stepIndex,
        stepType: existingStep.stepType,
        toolName: existingStep.toolName,
        toolParams: existingStep.toolParams,
        toolOutput: existingStep.toolOutput,
        status: existingStep.status,
        durationSeconds: existingStep.durationSeconds
      });

      // Broadcast tool update to UI
      broadcastToConversation(convId, {
        type: 'tool_update',
        conversationId: convId,
        messageId: session.assistantMessageId,
        step: existingStep
      });
    }
    return;
  }

  // 3. Result event
  if (event.event === 'result') {
    const res = event.result;
    if (res?.response && !session.accumulatedText) {
      session.accumulatedText = res.response;
    }

    const finalContent = session.accumulatedText || (session.stepMap.size > 0 ? 'Действия успешно выполнены.' : 'Сессия завершена.');
    // Ensure all steps are marked done
    for (const [, step] of session.stepMap) {
      if (step.status === 'active') {
        step.status = 'done';
        dbRepo.upsertStep(step);
      }
    }

    // Sync exact per-turn token usage from agy transcript right on completion
    if (session.agyId) {
      try {
        session.tokenUsage = syncLatestAgyTurnForMessage({
          agyId: session.agyId,
          conversationId: convId,
          messageId: session.assistantMessageId,
          projectId: session.projectId,
          userId: session.ownerUserId || session.user?.id || 'superadmin',
          accountProfileDir: session.accountProfileDir
        });
      } catch (err) {
        console.warn('[TokenStats] Failed to sync turn usage on result:', err.message);
      }
    }

    dbRepo.updateMessage(session.assistantMessageId, {
      content: finalContent,
      status: 'done',
      conversationId: convId,
      ...(session.tokenUsage ? { tokenUsage: session.tokenUsage } : {})
    });
    dbRepo.updateConversation(convId, { status: 'idle' });

    broadcastToConversation(convId, {
      type: 'done',
      conversationId: convId,
      messageId: session.assistantMessageId,
      finalContent,
      engine: session.engine,
      model: session.modelDisplayName,
      ...(session.tokenUsage ? { tokenUsage: session.tokenUsage } : {})
    });

    broadcast({
      type: 'project_status',
      projectId: session.projectId,
      status: 'idle',
      conversationId: convId
    }, { projectId: session.projectId, conversationId: convId, ownerUserId: session.ownerUserId });

    broadcastToConversation(convId, {
      type: 'result',
      conversationId: convId,
      messageId: session.assistantMessageId,
      result: res
    });
  }
}
