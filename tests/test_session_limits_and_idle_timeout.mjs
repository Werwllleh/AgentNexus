import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { engineRegistry } from '../server/src/engines/engineRegistry.js';
import {
  startTurn,
  stopSession,
  getSessionLimits,
  getActiveSession
} from '../server/src/sessionManager.js';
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
  const createdChildren = [];
  const createdConvIds = [];

  // Register a temporary test engine
  const mockEngine = {
    id: 'mock-test-limits',
    name: 'Mock Limits Engine',
    provider: 'test',
    isAvailable: () => true,
    getModels: () => [{ id: 'mock-1', name: 'Mock 1', default: true }],
    resolveEffectiveModel: () => 'mock-1',
    spawnProcess: () => {
      const c = createFakeChild();
      createdChildren.push(c);
      return c;
    },
    normalizeEvent: () => null
  };
  engineRegistry.register(mockEngine);

  try {
    // -----------------------------------------------------------------------
    // 1. Default limit check = 5 concurrent sessions; 6th must fail with 429
    // -----------------------------------------------------------------------
    delete process.env.MAX_CONCURRENT_SESSIONS;
    process.env.SESSION_IDLE_TIMEOUT_MS = '60000';

    const initialLimits = getSessionLimits();
    assert.equal(initialLimits.maxConcurrentSessions, 5, 'Default maxConcurrentSessions must be 5');

    for (let i = 0; i < 5; i++) {
      const convId = crypto.randomUUID();
      createdConvIds.push(convId);
      await startTurn({
        projectId: 'test-limits-proj',
        projectPath: '/tmp',
        conversationId: convId,
        prompt: `Test concurrent prompt #${i + 1}`,
        engine: 'mock-test-limits',
        model: 'mock-1'
      });
    }

    assert.equal(getSessionLimits().activeSessionsCount, 5, 'Should have 5 active sessions');

    let rejected = null;
    try {
      const extraConvId = crypto.randomUUID();
      createdConvIds.push(extraConvId);
      await startTurn({
        projectId: 'test-limits-proj',
        projectPath: '/tmp',
        conversationId: extraConvId,
        prompt: '6th concurrent prompt must be blocked',
        engine: 'mock-test-limits',
        model: 'mock-1'
      });
    } catch (err) {
      rejected = err;
    }

    assert.ok(rejected, '6th concurrent turn must throw an error');
    assert.equal(rejected.statusCode, 429, 'Error statusCode must be 429');
    assert.equal(rejected.isCapacityLimit, true, 'Error must have isCapacityLimit=true');
    console.log('✓ Concurrency limit verified: 5 allowed, 6th rejected with HTTP 429');

    // Stop all 5 sessions
    for (const id of createdConvIds) {
      stopSession(id);
    }
    assert.equal(getSessionLimits().activeSessionsCount, 0, 'All 5 sessions should be cleared');

    // -----------------------------------------------------------------------
    // 2. Idle timeout watchdog check (1.2s for fast deterministic verification)
    // -----------------------------------------------------------------------
    process.env.SESSION_IDLE_TIMEOUT_MS = '1200';
    const silentConvId = crypto.randomUUID();
    createdConvIds.push(silentConvId);

    const turnRes = await startTurn({
      projectId: 'test-limits-proj',
      projectPath: '/tmp',
      conversationId: silentConvId,
      prompt: 'Silent hung agent test',
      engine: 'mock-test-limits',
      model: 'mock-1'
    });
    const silentChild = createdChildren[createdChildren.length - 1];

    assert.ok(getActiveSession(silentConvId), 'Silent session should start active');
    await new Promise((r) => setTimeout(r, 1500));

    assert.equal(getActiveSession(silentConvId), undefined, 'Silent session must be auto-stopped after idle timeout');
    assert.ok(silentChild.killedWith.includes('SIGINT'), 'Watchdog must send SIGINT to idle child');
    const savedMsg = dbRepo.getMessage(turnRes.assistantMessageId);
    assert.equal(savedMsg.status, 'stopped', 'Message status must be stopped');
    assert.match(savedMsg.content, /автоматически остановлена/i, 'Message must note idle timeout');
    console.log('✓ Idle timeout watchdog verified: silent hung session auto-stopped & persisted');

    // -----------------------------------------------------------------------
    // 3. Activity resets watchdog (keeps active session alive past 1.2s)
    // -----------------------------------------------------------------------
    const activeConvId = crypto.randomUUID();
    createdConvIds.push(activeConvId);

    await startTurn({
      projectId: 'test-limits-proj',
      projectPath: '/tmp',
      conversationId: activeConvId,
      prompt: 'Active streaming agent test',
      engine: 'mock-test-limits',
      model: 'mock-1'
    });
    const activeChild = createdChildren[createdChildren.length - 1];

    // Emit heartbeat chunks at 600ms and 1200ms -> should still be alive at 1600ms
    await new Promise((r) => setTimeout(r, 600));
    activeChild.stdout.emit('data', Buffer.from('\n'));
    await new Promise((r) => setTimeout(r, 600));
    activeChild.stdout.emit('data', Buffer.from('\n'));
    await new Promise((r) => setTimeout(r, 400));

    assert.ok(getActiveSession(activeConvId), 'Active session emitting output must NOT be killed by watchdog');
    stopSession(activeConvId);
    console.log('✓ Activity heartbeat resets idle watchdog properly');

    console.log('✅ All session limit & idle timeout tests passed!');
  } finally {
    // Cleanup temporary test rows from DB
    for (const id of createdConvIds) {
      try {
        stopSession(id);
        dbRepo.deleteConversation(id);
      } catch {
        // ignore
      }
    }
    engineRegistry.engines.delete('mock-test-limits');
  }
}

run().catch((err) => {
  console.error('❌ Session limits test failed:', err);
  process.exit(1);
});
