import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { GeminiEngine } from '../server/src/engines/geminiEngine.js';
import { validateOrchestratorSubModels } from '../server/src/rbac.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.resolve(__dirname, '../.env');

function readEnvCreds() {
  const raw = fs.readFileSync(ENV_FILE, 'utf-8');
  const map = {};
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq > 0) map[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
  }
  return {
    login: map.USER_LOGIN || map.APP_LOGIN || 'admin',
    password: map.USER_PASSWORD || map.APP_PASSWORD || ''
  };
}

async function run() {
  const engine = new GeminiEngine();
  const sampleOut = `
Fetching available models...
gemini-4-neon-high\tGemini 4 Neon (High)
gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)
gemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)
gemini-pro-orchestrator-neon\tOrchestrator (Neon)
gemini-pro-orchestrator\tOrchestrator (Carbon)
`;

  const parsed = engine.parseModelsOutput(sampleOut);
  engine.cachedModels = [engine.buildAutoModelEntry(), ...parsed];
  engine.hasLiveModels = true;
  engine.lastFetchTime = Date.now();

  const orchNeon = parsed.find((m) => m.id === 'gemini-pro-orchestrator-neon');
  const hydroLow = parsed.find((m) => m.id === 'gemini-4-hydrogen-low');
  assert.equal(orchNeon?.isOrchestrator, true, 'Orchestrator model must have isOrchestrator=true');
  assert.equal(orchNeon?.badge, 'Оркестратор');
  assert.equal(hydroLow?.isOrchestrator, undefined, 'Regular model must not have isOrchestrator');

  // Build args with custom Planner + Executor on explicit orchestrator
  const spawnCustom = engine.buildSpawnArgs({
    prompt: 'hello',
    model: 'gemini-pro-orchestrator-neon',
    plannerModel: 'gemini-4-neon-high',
    executorModel: 'gemini-4-hydrogen-low'
  });
  const settingsIdx = spawnCustom.args.indexOf('--settings');
  assert.ok(settingsIdx >= 0, 'Must emit --settings for orchestrator with custom planner/executor');
  const settingsJson = JSON.parse(spawnCustom.args[settingsIdx + 1]);
  assert.deepEqual(settingsJson, {
    orchestrator: {
      planner: 'Gemini 4 Neon (High)',
      executor: 'Gemini 4 Hydrogen (Low)'
    }
  });

  // Omit --settings when both are 'auto'
  const spawnDefault = engine.buildSpawnArgs({
    prompt: 'hello',
    model: 'gemini-pro-orchestrator-neon',
    plannerModel: 'auto',
    executorModel: 'auto'
  });
  assert.equal(spawnDefault.args.includes('--settings'), false, 'Must omit --settings when planner/executor are auto');

  // Omit --settings for non-orchestrator model
  const spawnRegular = engine.buildSpawnArgs({
    prompt: 'hello',
    model: 'gemini-4-hydrogen-low',
    plannerModel: 'gemini-4-neon-high',
    executorModel: 'gemini-4-hydrogen-low'
  });
  assert.equal(spawnRegular.args.includes('--settings'), false, 'Must omit --settings for non-orchestrator model');

  // Regression: when model='auto' and CLI default is Orchestrator (or baked-effort model), MUST NOT pass --effort
  const origReadHint = engine.readDefaultCliModelHint.bind(engine);
  engine.readDefaultCliModelHint = () => 'Orchestrator (Neon)';
  const spawnAutoOrch = engine.buildSpawnArgs({
    prompt: 'hello',
    model: 'auto',
    effort: 'high'
  });
  assert.equal(spawnAutoOrch.args.includes('--effort'), false, 'Must omit --effort when auto resolves to Orchestrator');

  engine.readDefaultCliModelHint = () => 'Gemini 4 Neon (High)';
  const spawnAutoBaked = engine.buildSpawnArgs({
    prompt: 'hello',
    model: 'auto',
    effort: 'high'
  });
  assert.equal(spawnAutoBaked.args.includes('--effort'), false, 'Must omit --effort when auto resolves to baked-effort model');

  engine.readDefaultCliModelHint = () => null;
  const spawnAutoPlain = engine.buildSpawnArgs({
    prompt: 'hello',
    model: 'auto',
    effort: 'high'
  });
  assert.equal(spawnAutoPlain.args.includes('--effort'), true, 'Should pass --effort when CLI default has no baked effort');
  engine.readDefaultCliModelHint = origReadHint;

  // Reject orchestrator-as-executor
  assert.equal(engine.resolveSubModel('gemini-pro-orchestrator'), null, 'Must reject orchestrator as sub-model');

  // RBAC validation
  const allEngines = [{ id: 'gemini', models: engine.cachedModels }];
  const memberUser = {
    id: 'u1',
    isSuperAdmin: false,
    status: 'active',
    modelPolicy: {
      chatMode: 'hydrogen_default',
      projectMode: 'custom',
      projectModels: ['gemini-pro-orchestrator-neon', 'gemini-4-hydrogen-low'],
      allowedEngines: ['gemini']
    }
  };
  const okCheck = validateOrchestratorSubModels(
    memberUser,
    allEngines,
    'gemini',
    { plannerModel: 'gemini-4-hydrogen-low', executorModel: 'gemini-4-hydrogen-low' },
    'projects'
  );
  assert.equal(okCheck.allowed, true);

  const denyCheck = validateOrchestratorSubModels(
    memberUser,
    allEngines,
    'gemini',
    { plannerModel: 'gemini-4-neon-high', executorModel: 'gemini-4-hydrogen-low' },
    'projects'
  );
  assert.equal(denyCheck.allowed, false, 'RBAC must block disallowed planner model');

  // Live API check on :3050
  const creds = readEnvCreds();
  const loginRes = await fetch('http://127.0.0.1:3050/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: creds.login, password: creds.password })
  });
  const { token } = await loginRes.json();
  assert.ok(token, 'Must login on live :3050');

  const engRes = await fetch('http://127.0.0.1:3050/api/engines', {
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(engRes.status, 200);
  const engData = await engRes.json();
  const engList = Array.isArray(engData) ? engData : engData.engines;
  const liveGemini = engList?.find((e) => e.id === 'gemini');
  assert.ok(liveGemini, 'Live /api/engines must return gemini');
  assert.ok(liveGemini.orchestratorDefaults, 'Live gemini must include orchestratorDefaults');
  const liveOrchs = (liveGemini.models || []).filter((m) => m.isOrchestrator);
  assert.ok(liveOrchs.length >= 1, 'Live gemini must mark orchestrator models with isOrchestrator=true');

  console.log('✅ ALL ORCHESTRATOR UNIT & LIVE API TESTS PASSED!');
}

run().catch((err) => {
  console.error('ORCHESTRATOR TEST FAILED:', err);
  process.exit(1);
});
