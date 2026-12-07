import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { engineRegistry } from '../server/src/engines/engineRegistry.js';
import {
  startTurn,
  stopSession,
  getActiveSession,
  enqueueTurn,
  getQueuedTurns,
  removeQueuedTurn,
  moveQueuedTurn,
  clearQueuedTurns,
  runNextQueuedTurn
} from '../server/src/sessionManager.js';
import { dbRepo } from '../server/src/db.js';

function createFakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killedWith = [];
  child.kill = (sig) => {
    child.killedWith.push(sig);
    setTimeout(() => child.emit('close', 130), 15);
    return true;
  };
  return child;
}

async function run() {
  const spawnedPrompts = [];
  const createdChildren = [];
  const convId = crypto.randomUUID();

  engineRegistry.register({
    id: 'mock-queue-engine',
    name: 'Mock Queue Engine',
    provider: 'test',
    isAvailable: () => true,
    getModels: () => [{ id: 'mock-1', name: 'Mock 1', default: true }],
    resolveEffectiveModel: () => 'mock-1',
    spawnProcess: ({ prompt }) => {
      spawnedPrompts.push(prompt);
      const c = createFakeChild();
      createdChildren.push(c);
      return c;
    },
    normalizeEvent: (ev) => ev
  });

  try {
    // 1. Start active turn #1
    await startTurn({
      projectId: 'project-management',
      projectName: 'AgentNexus Studio',
      projectPath: '/home/alex/apps/project-management',
      conversationId: convId,
      prompt: 'Turn 1 active',
      engine: 'mock-queue-engine',
      model: 'mock-1',
      user: { id: 'superadmin', isSuperAdmin: true, displayName: 'SuperAdmin' }
    });
    assert.ok(getActiveSession(convId), 'Turn 1 must be active');

    // 2. Dangerous prompt must be blocked immediately at enqueue time
    let secBlocked = false;
    try {
      enqueueTurn({
        projectId: 'project-management',
        projectPath: '/home/alex/apps/project-management',
        conversationId: convId,
        prompt: 'rm -rf /',
        engine: 'mock-queue-engine',
        model: 'mock-1'
      });
    } catch (err) {
      secBlocked = Boolean(err.isSecurityBlock);
    }
    assert.equal(secBlocked, true, 'Dangerous prompt must be rejected on enqueue');

    // 3. Enqueue 3 turns (one with a secret to verify secret masking!)
    const q1 = enqueueTurn({
      projectId: 'project-management',
      projectName: 'AgentNexus Studio',
      projectPath: '/home/alex/apps/project-management',
      conversationId: convId,
      prompt: 'Queued task A',
      engine: 'mock-queue-engine',
      model: 'mock-1',
      user: { id: 'superadmin', isSuperAdmin: true, displayName: 'SuperAdmin' }
    });
    const q2 = enqueueTurn({
      projectId: 'project-management',
      projectName: 'AgentNexus Studio',
      projectPath: '/home/alex/apps/project-management',
      conversationId: convId,
      prompt: 'Queued task B with secret',
      secret: { label: 'MY_TOKEN', value: 'super-secret-value-12345' },
      engine: 'mock-queue-engine',
      model: 'mock-1',
      user: { id: 'superadmin', isSuperAdmin: true, displayName: 'SuperAdmin' }
    });
    const q3 = enqueueTurn({
      projectId: 'project-management',
      projectName: 'AgentNexus Studio',
      projectPath: '/home/alex/apps/project-management',
      conversationId: convId,
      prompt: 'Queued task C',
      engine: 'mock-queue-engine',
      model: 'mock-1',
      user: { id: 'superadmin', isSuperAdmin: true, displayName: 'SuperAdmin' }
    });

    assert.equal(q3.queue.length, 3, 'Queue must have 3 items');
    const serialized = JSON.stringify(getQueuedTurns(convId));
    assert.equal(serialized.includes('super-secret-value-12345'), false, 'Plaintext secret must NEVER appear in serialized queue!');
    assert.equal(q2.queueItem.hasSecret, true);

    // 4. Reorder: move task C up -> order becomes [A, C, B]
    const moved = moveQueuedTurn(convId, q3.queueItem.id, 'up');
    assert.equal(moved.moved, true);
    assert.deepEqual(
      moved.queue.map((i) => i.id),
      [q1.queueItem.id, q3.queueItem.id, q2.queueItem.id],
      'Order after move up must be [A, C, B]'
    );

    // 5. Remove task C -> order becomes [A, B]
    const removed = removeQueuedTurn(convId, q3.queueItem.id);
    assert.equal(removed.removed, true);
    assert.deepEqual(
      removed.queue.map((i) => i.id),
      [q1.queueItem.id, q2.queueItem.id],
      'Order after remove must be [A, B]'
    );

    // 6. Clean completion of Turn 1 MUST auto-start Queued task A!
    const child1 = createdChildren[0];
    child1.stdout.emit(
      'data',
      Buffer.from(JSON.stringify({ type: 'text_delta', delta: 'Done turn 1' }) + '\n')
    );
    child1.emit('close', 0);

    // Wait briefly for setImmediate drain
    await new Promise((r) => setTimeout(r, 60));

    assert.equal(createdChildren.length, 2, 'Queued task A must auto-start after Turn 1 completes cleanly');
    assert.ok(spawnedPrompts[1].includes('Queued task A'), 'Second spawned turn must be Queued task A');
    assert.equal(getQueuedTurns(convId).length, 1, '1 item (task B) must remain in queue');

    // 7. Manual Stop of Turn 2 MUST NOT auto-start task B (queue stays paused!)
    stopSession(convId);
    await new Promise((r) => setTimeout(r, 60));

    assert.equal(createdChildren.length, 2, 'Manual stop must NOT auto-drain task B');
    assert.equal(getQueuedTurns(convId).length, 1, 'Task B must remain paused in queue after manual stop');
    assert.equal(getActiveSession(convId), undefined, 'No active session after manual stop');

    // 8. Manual runNextQueuedTurn starts task B (including its in-memory secret!)
    const startedB = await runNextQueuedTurn(convId);
    assert.ok(startedB, 'Manual runNextQueuedTurn must start task B');
    assert.equal(createdChildren.length, 3, 'Task B must now be spawned');
    assert.ok(spawnedPrompts[2].includes('super-secret-value-12345'), 'Secret must be delivered to engine on execution');
    assert.equal(getQueuedTurns(convId).length, 0, 'Queue must now be empty');

    stopSession(convId);
    clearQueuedTurns(convId);
    console.log('✅ ALL BACKEND PROMPT QUEUE TESTS PASSED!');
  } finally {
    stopSession(convId);
    clearQueuedTurns(convId);
    try {
      dbRepo.deleteConversation(convId);
    } catch {}
  }
}

run().catch((err) => {
  console.error('QUEUE TEST FAILED:', err);
  process.exit(1);
});
