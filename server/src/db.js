import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dbPath = path.resolve(__dirname, '../data/pm.db');

export const db = new DatabaseSync(dbPath);

// Initialize tables
db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_activity INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'idle',
    last_error TEXT
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'done'
  );

  CREATE TABLE IF NOT EXISTS steps (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL,
    step_index INTEGER NOT NULL,
    step_type TEXT NOT NULL,
    tool_name TEXT,
    tool_params TEXT,
    tool_output TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    created_at INTEGER NOT NULL,
    duration_seconds REAL
  );

  CREATE INDEX IF NOT EXISTS idx_conversations_proj ON conversations(project_id);
  CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id);
  CREATE INDEX IF NOT EXISTS idx_steps_msg ON steps(message_id);
`);

// Safe migration for agy_id and worktree columns
try {
  db.exec('ALTER TABLE conversations ADD COLUMN agy_id TEXT');
} catch {
  // column already exists
}
try {
  db.exec('ALTER TABLE conversations ADD COLUMN worktree_path TEXT');
} catch {}
try {
  db.exec('ALTER TABLE conversations ADD COLUMN worktree_branch TEXT');
} catch {}

// Repository helpers
export const dbRepo = {
  // Graceful cleanup of stale active sessions on server start (NEVER delete user messages!)
  cleanupOrphanedSessions() {
    try {
      db.exec(`
        UPDATE messages
        SET status = 'stopped',
            content = CASE
              WHEN content IS NULL OR content = '' THEN 'Сессия была завершена или прервана.'
              ELSE content
            END
        WHERE status = 'streaming';
        UPDATE conversations SET status = 'idle' WHERE status = 'running';
      `);

      // Reconcile any orphaned steps in DB whose message_id does not exist in messages table
      const orphanedStepMessageIds = db.prepare(`
        SELECT DISTINCT message_id
        FROM steps
        WHERE message_id NOT IN (SELECT id FROM messages)
      `).all();

      for (const orphan of orphanedStepMessageIds) {
        const conv = db.prepare(`SELECT id FROM conversations ORDER BY updated_at DESC LIMIT 1`).get();
        if (conv) {
          db.prepare(`
            INSERT OR IGNORE INTO messages (id, conversation_id, role, content, created_at, status)
            VALUES (?, ?, 'assistant', 'Действия сессии выполнены.', ?, 'done')
          `).run(orphan.message_id, conv.id, Date.now());
        }
      }
    } catch (err) {
      console.error('Error cleaning orphaned sessions in DB:', err);
    }
  },
  // Projects
  upsertProject(id, name, projPath) {
    const existing = db.prepare('SELECT id FROM projects WHERE id = ?').get(id);
    const now = Date.now();
    if (!existing) {
      db.prepare('INSERT INTO projects (id, name, path, created_at, last_activity) VALUES (?, ?, ?, ?, ?)').run(id, name, projPath, now, now);
    } else {
      db.prepare('UPDATE projects SET name = ?, path = ?, last_activity = ? WHERE id = ?').run(name, projPath, now, id);
    }
  },

  getAllProjects() {
    return db.prepare('SELECT * FROM projects ORDER BY last_activity DESC').all();
  },

  // Conversations
  getConversationsByProject(projectId) {
    return db.prepare('SELECT * FROM conversations WHERE project_id = ? ORDER BY updated_at DESC').all(projectId);
  },

  getConversation(id) {
    return db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
  },

  createConversation(id, projectId, title = 'Новый диалог', { worktreePath = null, worktreeBranch = null } = {}) {
    const now = Date.now();
    db.prepare(`
      INSERT INTO conversations (id, project_id, title, created_at, updated_at, status, worktree_path, worktree_branch)
      VALUES (?, ?, ?, ?, ?, 'idle', ?, ?)
    `).run(id, projectId, title, now, now, worktreePath, worktreeBranch);
    db.prepare('UPDATE projects SET last_activity = ? WHERE id = ?').run(now, projectId);
    return this.getConversation(id);
  },

  deleteConversation(id) {
    db.prepare('DELETE FROM steps WHERE message_id IN (SELECT id FROM messages WHERE conversation_id = ?)').run(id);
    db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
    const res = db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
    return res.changes > 0;
  },

  updateConversation(id, { title, status, lastError, agyId, worktreePath, worktreeBranch }) {
    const now = Date.now();
    if (title !== undefined) {
      db.prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?').run(title, now, id);
    }
    if (status !== undefined) {
      db.prepare('UPDATE conversations SET status = ?, updated_at = ? WHERE id = ?').run(status, now, id);
    }
    if (lastError !== undefined) {
      db.prepare('UPDATE conversations SET last_error = ?, updated_at = ? WHERE id = ?').run(lastError, now, id);
    }
    if (agyId !== undefined) {
      db.prepare('UPDATE conversations SET agy_id = ?, updated_at = ? WHERE id = ?').run(agyId, now, id);
    }
    if (worktreePath !== undefined) {
      db.prepare('UPDATE conversations SET worktree_path = ?, updated_at = ? WHERE id = ?').run(worktreePath, now, id);
    }
    if (worktreeBranch !== undefined) {
      db.prepare('UPDATE conversations SET worktree_branch = ?, updated_at = ? WHERE id = ?').run(worktreeBranch, now, id);
    }
  },

  // Messages
  createMessage(id, conversationId, role, content, status = 'done') {
    const now = Date.now();
    db.prepare(`
      INSERT INTO messages (id, conversation_id, role, content, created_at, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, conversationId, role, content, now, status);
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, conversationId);
  },

  updateMessage(id, { content, status, conversationId, role = 'assistant' }) {
    let res;
    if (content !== undefined && status !== undefined) {
      res = db.prepare('UPDATE messages SET content = ?, status = ? WHERE id = ?').run(content, status, id);
    } else if (content !== undefined) {
      res = db.prepare('UPDATE messages SET content = ? WHERE id = ?').run(content, id);
    } else if (status !== undefined) {
      res = db.prepare('UPDATE messages SET status = ? WHERE id = ?').run(status, id);
    }
    // If the message row was missing for any reason, safely insert it
    if (res && res.changes === 0 && conversationId) {
      const now = Date.now();
      db.prepare(`
        INSERT OR IGNORE INTO messages (id, conversation_id, role, content, created_at, status)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, conversationId, role, content || '', now, status || 'done');
    }
  },

  getMessage(id) {
    return db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  },

  getMessagesByConversation(conversationId) {
    const messages = db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC').all(conversationId);
    for (const msg of messages) {
      const rawSteps = db.prepare('SELECT * FROM steps WHERE message_id = ? ORDER BY step_index ASC').all(msg.id);
      msg.steps = rawSteps.map((step) => {
        let parsedParams = null;
        if (step.tool_params) {
          try {
            parsedParams = JSON.parse(step.tool_params);
          } catch {
            parsedParams = step.tool_params;
          }
        }
        return {
          id: step.id,
          stepIndex: step.step_index,
          stepType: step.step_type,
          toolName: step.tool_name,
          toolParams: parsedParams,
          toolOutput: step.tool_output,
          status: step.status,
          durationSeconds: step.duration_seconds,
          // Backward compatibility aliases:
          step_index: step.step_index,
          step_type: step.step_type,
          tool_name: step.tool_name,
          tool_params: parsedParams,
          tool_output: step.tool_output,
          duration_seconds: step.duration_seconds
        };
      });
    }
    return messages;
  },

  // Steps
  upsertStep({ id, messageId, stepIndex, stepType, toolName, toolParams, toolOutput, status, durationSeconds }) {
    const existing = db.prepare('SELECT id FROM steps WHERE id = ?').get(id);
    const now = Date.now();
    const paramsStr = toolParams ? (typeof toolParams === 'string' ? toolParams : JSON.stringify(toolParams)) : null;

    if (!existing) {
      db.prepare(`
        INSERT INTO steps (id, message_id, step_index, step_type, tool_name, tool_params, tool_output, status, created_at, duration_seconds)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, messageId, stepIndex, stepType, toolName || null, paramsStr, toolOutput || null, status || 'active', now, durationSeconds || null);
    } else {
      db.prepare(`
        UPDATE steps
        SET status = ?,
            tool_params = COALESCE(?, tool_params),
            tool_output = COALESCE(?, tool_output),
            duration_seconds = COALESCE(?, duration_seconds)
        WHERE id = ?
      `).run(status || 'done', paramsStr || null, toolOutput || null, durationSeconds || null, id);
    }
  }
};
