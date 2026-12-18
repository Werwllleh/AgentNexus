import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dbPath = path.resolve(__dirname, '../data/pm.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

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

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL DEFAULT 'member',
    display_name TEXT NOT NULL,
    telegram_username TEXT UNIQUE,
    telegram_id TEXT UNIQUE,
    telegram_chat_id TEXT,
    status TEXT NOT NULL DEFAULT 'invited',
    invite_token TEXT UNIQUE,
    invite_expires_at INTEGER,
    access_scope TEXT NOT NULL DEFAULT 'chat_only',
    allowed_projects TEXT NOT NULL DEFAULT '[]',
    project_role TEXT NOT NULL DEFAULT 'developer',
    can_use_chat INTEGER NOT NULL DEFAULT 1,
    can_use_terminal INTEGER NOT NULL DEFAULT 0,
    can_use_git_write INTEGER NOT NULL DEFAULT 0,
    can_manage_projects INTEGER NOT NULL DEFAULT 0,
    can_view_server_metrics INTEGER NOT NULL DEFAULT 0,
    can_import_cli_sessions INTEGER NOT NULL DEFAULT 0,
    can_use_preview_proxy INTEGER NOT NULL DEFAULT 0,
    model_policy TEXT NOT NULL DEFAULT '{}',
    daily_request_limit INTEGER,
    weekly_request_limit INTEGER,
    max_concurrent_sessions INTEGER NOT NULL DEFAULT 2,
    expires_at INTEGER,
    telegram_notifications INTEGER NOT NULL DEFAULT 1,
    role_preset TEXT DEFAULT 'guest_chat',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_login_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS otp_codes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    ip TEXT,
    user_agent TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    consumed INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS usage_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    conversation_id TEXT,
    engine TEXT NOT NULL,
    model TEXT NOT NULL,
    mode TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chat_uploads (
    filename TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL,
    project_id TEXT,
    conversation_id TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS status_jokes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL UNIQUE,
    source TEXT NOT NULL DEFAULT 'seed',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS engine_accounts (
    id TEXT PRIMARY KEY,
    engine TEXT NOT NULL,
    label TEXT NOT NULL,
    email TEXT,
    account_type TEXT NOT NULL DEFAULT 'profile',
    profile_dir TEXT,
    secret_enc TEXT,
    is_active INTEGER NOT NULL DEFAULT 0,
    last_quota_json TEXT,
    last_quota_at INTEGER,
    last_status TEXT DEFAULT 'unknown',
    last_error TEXT,
    subscription_tier TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS token_usage_turns (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL DEFAULT 'live',
    agy_id TEXT,
    conversation_id TEXT,
    message_id TEXT,
    project_id TEXT,
    user_id TEXT DEFAULT 'superadmin',
    engine TEXT NOT NULL DEFAULT 'gemini',
    mode_key TEXT NOT NULL,
    is_orchestrator INTEGER NOT NULL DEFAULT 0,
    primary_model TEXT,
    models_json TEXT,
    steps_count INTEGER NOT NULL DEFAULT 0,
    tool_calls_count INTEGER NOT NULL DEFAULT 0,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    cache_create_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ux_telemetry_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL,
    event_type TEXT NOT NULL,
    project_id TEXT,
    conversation_id TEXT,
    message_id TEXT,
    user_id TEXT,
    source_branch TEXT,
    details_json TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS session_drafts (
    user_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    quotes_json TEXT NOT NULL DEFAULT '[]',
    attachments_json TEXT NOT NULL DEFAULT '[]',
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, conversation_id)
  );

  CREATE TABLE IF NOT EXISTS saved_prompts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    slash_command TEXT,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS api_gateway_keys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    project_id TEXT,
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    is_active INTEGER NOT NULL DEFAULT 1,
    allowed_models TEXT NOT NULL DEFAULT '[]',
    default_model TEXT,
    rate_limit_rpm INTEGER NOT NULL DEFAULT 30,
    daily_request_limit INTEGER,
    doc_updated_at INTEGER,
    total_requests INTEGER NOT NULL DEFAULT 0,
    total_prompt_tokens INTEGER NOT NULL DEFAULT 0,
    total_completion_tokens INTEGER NOT NULL DEFAULT 0,
    last_used_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS api_gateway_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key_id TEXT NOT NULL,
    model TEXT NOT NULL,
    status_code INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS remote_servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    host TEXT NOT NULL,
    port INTEGER NOT NULL DEFAULT 22,
    username TEXT NOT NULL,
    auth_type TEXT NOT NULL DEFAULT 'key',
    key_fingerprint TEXT,
    has_passphrase INTEGER NOT NULL DEFAULT 0,
    bootstrap_password_purged INTEGER NOT NULL DEFAULT 0,
    host_key_fingerprint TEXT NOT NULL,
    host_public_key TEXT NOT NULL,
    control_public_key TEXT,
    devkit_status TEXT NOT NULL DEFAULT 'pending',
    devkit_version TEXT,
    devkit_hash TEXT,
    devkit_install_dir TEXT NOT NULL DEFAULT '~/.anx-devkit',
    remote_apps_dir TEXT,
    proxy_mode TEXT NOT NULL DEFAULT 'direct',
    proxy_policy TEXT NOT NULL DEFAULT 'ai_plus_dev',
    allowed_domains_json TEXT NOT NULL DEFAULT '[]',
    allow_http_port80 INTEGER NOT NULL DEFAULT 0,
    allow_pty INTEGER NOT NULL DEFAULT 1,
    is_revoked INTEGER NOT NULL DEFAULT 0,
    last_seen_at INTEGER,
    last_latency_ms INTEGER,
    last_error TEXT,
    os_info_json TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS remote_server_secrets (
    server_id TEXT NOT NULL,
    secret_type TEXT NOT NULL,
    key_version INTEGER NOT NULL DEFAULT 1,
    salt_hex TEXT NOT NULL,
    iv_hex TEXT NOT NULL,
    tag_hex TEXT NOT NULL,
    ciphertext_hex TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (server_id, secret_type)
  );

  CREATE TABLE IF NOT EXISTS remote_projects (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'remote',
    git_branch TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS remote_proxy_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    server_id TEXT NOT NULL,
    conversation_id TEXT,
    turn_id TEXT,
    protocol TEXT NOT NULL DEFAULT 'CONNECT',
    target_host TEXT NOT NULL,
    target_port INTEGER NOT NULL,
    resolved_ip TEXT,
    action TEXT NOT NULL,
    reason TEXT,
    bytes_in INTEGER NOT NULL DEFAULT 0,
    bytes_out INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_saved_prompts_user ON saved_prompts(user_id);
  CREATE INDEX IF NOT EXISTS idx_api_gateway_keys_hash ON api_gateway_keys(key_hash);
  CREATE INDEX IF NOT EXISTS idx_api_gateway_logs_key_ts ON api_gateway_logs(key_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_api_gateway_logs_ts ON api_gateway_logs(created_at);
  CREATE INDEX IF NOT EXISTS idx_remote_projects_server ON remote_projects(server_id);
  CREATE INDEX IF NOT EXISTS idx_remote_proxy_audit_server_ts ON remote_proxy_audit(server_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_remote_proxy_audit_ts ON remote_proxy_audit(created_at);

  CREATE INDEX IF NOT EXISTS idx_conversations_proj ON conversations(project_id);
  CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id);
  CREATE INDEX IF NOT EXISTS idx_steps_msg ON steps(message_id);
  CREATE INDEX IF NOT EXISTS idx_users_tg_username ON users(telegram_username);
  CREATE INDEX IF NOT EXISTS idx_users_tg_id ON users(telegram_id);
  CREATE INDEX IF NOT EXISTS idx_users_invite_token ON users(invite_token);
  CREATE INDEX IF NOT EXISTS idx_otp_user ON otp_codes(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_usage_user_ts ON usage_events(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_usage_ts ON usage_events(created_at);
  CREATE INDEX IF NOT EXISTS idx_chat_uploads_owner ON chat_uploads(owner_user_id);
  CREATE INDEX IF NOT EXISTS idx_engine_accounts_engine ON engine_accounts(engine);
  CREATE INDEX IF NOT EXISTS idx_token_turns_ts ON token_usage_turns(created_at);
  CREATE INDEX IF NOT EXISTS idx_token_turns_conv ON token_usage_turns(conversation_id);
  CREATE INDEX IF NOT EXISTS idx_token_turns_msg ON token_usage_turns(message_id);
  CREATE INDEX IF NOT EXISTS idx_ux_telemetry_cat_ts ON ux_telemetry_events(category, created_at);
  CREATE INDEX IF NOT EXISTS idx_ux_telemetry_conv ON ux_telemetry_events(conversation_id);
  CREATE INDEX IF NOT EXISTS idx_token_turns_agy ON token_usage_turns(agy_id);
`);

// SQLite FTS5 (BM25) full-text search index for messages with automatic trigger sync
try {
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
      content,
      content='messages',
      content_rowid='rowid',
      tokenize='unicode61'
    );

    CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
      INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
    END;

    CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
      INSERT INTO messages_fts(messages_fts, rowid, content) VALUES('delete', old.rowid, old.content);
    END;

    CREATE TRIGGER IF NOT EXISTS messages_fts_au AFTER UPDATE OF content ON messages BEGIN
      INSERT INTO messages_fts(messages_fts, rowid, content) VALUES('delete', old.rowid, old.content);
      INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
    END;
  `);

  // One-time backfill if messages exist but FTS index hasn't been built yet
  const ftsMeta = db.prepare("SELECT value FROM admin_settings WHERE key = 'messages_fts_ready_v1'").get();
  if (!ftsMeta) {
    db.exec("INSERT INTO messages_fts(messages_fts) VALUES('rebuild')");
    db.prepare(
      "INSERT OR REPLACE INTO admin_settings (key, value, updated_at) VALUES ('messages_fts_ready_v1', '1', ?)"
    ).run(Date.now());
  }
} catch (err) {
  console.warn('[DB] FTS5 initialization warning (falling back to LIKE):', err.message);
}

// Safe migration for agy_id and worktree columns
try {
  db.exec("ALTER TABLE session_drafts ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'");
} catch { /* column already exists */ }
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
try {
  db.exec('ALTER TABLE conversations ADD COLUMN engine TEXT');
} catch {}
try {
  db.exec('ALTER TABLE conversations ADD COLUMN model TEXT');
} catch {}
try {
  db.exec('ALTER TABLE conversations ADD COLUMN mode TEXT');
} catch {}
try {
  db.exec('ALTER TABLE conversations ADD COLUMN effort TEXT');
} catch {}
try {
  db.exec('ALTER TABLE conversations ADD COLUMN planner_model TEXT');
} catch {}
try {
  db.exec('ALTER TABLE conversations ADD COLUMN executor_model TEXT');
} catch {}
try {
  db.exec('ALTER TABLE messages ADD COLUMN engine TEXT');
} catch {}
try {
  db.exec('ALTER TABLE messages ADD COLUMN model TEXT');
} catch {}
try {
  db.exec("ALTER TABLE conversations ADD COLUMN owner_user_id TEXT DEFAULT 'superadmin'");
} catch {}
try {
  db.exec("UPDATE conversations SET owner_user_id = 'superadmin' WHERE owner_user_id IS NULL OR owner_user_id = ''");
} catch {}
try {
  db.exec('CREATE INDEX IF NOT EXISTS idx_conversations_owner ON conversations(owner_user_id)');
} catch {}
try {
  db.exec('ALTER TABLE conversations ADD COLUMN context_tokens INTEGER');
} catch {}
try {
  db.exec('ALTER TABLE conversations ADD COLUMN account_id TEXT');
} catch {}
try {
  db.exec('ALTER TABLE conversations ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0');
} catch {}
try {
  db.exec('ALTER TABLE conversations ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0');
} catch {}
try {
  db.exec('ALTER TABLE conversations ADD COLUMN reviewed_at INTEGER');
} catch {}
try {
  db.exec('ALTER TABLE messages ADD COLUMN token_usage TEXT');
} catch {}
try {
  db.exec("ALTER TABLE projects ADD COLUMN server_id TEXT NOT NULL DEFAULT 'local'");
} catch {}
try {
  db.exec("ALTER TABLE conversations ADD COLUMN server_id TEXT NOT NULL DEFAULT 'local'");
} catch {}
try {
  db.exec('ALTER TABLE remote_servers ADD COLUMN authorized_keys_baseline_json TEXT');
} catch {}
try {
  db.exec('ALTER TABLE remote_servers ADD COLUMN last_security_audit_json TEXT');
} catch {}
try {
  db.exec('ALTER TABLE remote_servers ADD COLUMN last_security_audit_at INTEGER');
} catch {}
try {
  db.exec("ALTER TABLE remote_servers ADD COLUMN security_risk_level TEXT DEFAULT 'unknown'");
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
  upsertProject(id, name, projPath, serverId = 'local') {
    const existing = db.prepare('SELECT id FROM projects WHERE id = ?').get(id);
    const now = Date.now();
    const effectiveServerId = serverId || 'local';
    if (!existing) {
      db.prepare(
        'INSERT INTO projects (id, name, path, server_id, created_at, last_activity) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(id, name, projPath, effectiveServerId, now, now);
    } else {
      db.prepare(
        'UPDATE projects SET name = ?, path = ?, server_id = ?, last_activity = ? WHERE id = ?'
      ).run(name, projPath, effectiveServerId, now, id);
    }
  },

  getAllProjects() {
    return db.prepare('SELECT * FROM projects ORDER BY last_activity DESC').all();
  },

  // Conversations
  getConversationsByProject(projectId) {
    return db.prepare(`
      SELECT c.*,
        (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_content,
        (SELECT m.role FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_role,
        (SELECT m.status FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_status
      FROM conversations c
      WHERE c.project_id = ?
      ORDER BY COALESCE(c.is_pinned, 0) DESC, c.updated_at DESC
    `).all(projectId);
  },

  getAllConversationsWithMeta(limit = 150) {
    return db.prepare(`
      SELECT c.*,
        (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_content,
        (SELECT m.role FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_role,
        (SELECT m.status FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_status
      FROM conversations c
      ORDER BY COALESCE(c.is_pinned, 0) DESC, c.updated_at DESC
      LIMIT ?
    `).all(limit);
  },

  getConversation(id) {
    return db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
  },

  getConversationByAgyId(agyId) {
    if (!agyId) return null;
    return db.prepare('SELECT * FROM conversations WHERE agy_id = ? ORDER BY updated_at DESC LIMIT 1').get(agyId);
  },

  getConversationByIdOrAgyId(idOrAgyId) {
    if (!idOrAgyId) return null;
    const clean = String(idOrAgyId).trim();
    if (!clean) return null;
    const exact = this.getConversation(clean) || this.getConversationByAgyId(clean);
    if (exact) return exact;
    if (clean.length >= 6) {
      return (
        db
          .prepare(
            'SELECT * FROM conversations WHERE agy_id LIKE ? OR id LIKE ? ORDER BY updated_at DESC LIMIT 1'
          )
          .get(`${clean}%`, `${clean}%`) || null
      );
    }
    return null;
  },

  getAdminConversations({ q = '', filter = 'all', limit = 100 } = {}) {
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 300);
    const clauses = [];
    const params = [];

    const cleanQ = String(q || '').trim().toLowerCase();
    if (cleanQ) {
      const like = `%${cleanQ}%`;
      clauses.push(
        '(LOWER(COALESCE(c.agy_id, \'\')) LIKE ? OR LOWER(c.id) LIKE ? OR LOWER(COALESCE(c.title, \'\')) LIKE ? OR LOWER(COALESCE(c.project_id, \'\')) LIKE ? OR LOWER(COALESCE(c.last_error, \'\')) LIKE ? OR LOWER(COALESCE(u.display_name, \'\')) LIKE ? OR LOWER(COALESCE(u.telegram_username, \'\')) LIKE ?)'
      );
      params.push(like, like, like, like, like, like, like);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `SELECT c.*,
          u.display_name AS owner_display_name,
          u.telegram_username AS owner_telegram_username,
          (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_content,
          (SELECT m.role FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_role,
          (SELECT m.status FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_status
        FROM conversations c
        LEFT JOIN users u ON u.id = c.owner_user_id
        ${whereSql}
        ORDER BY c.updated_at DESC
        LIMIT ?`
      )
      .all(...params, safeLimit * 2);

    if (filter === 'problematic') {
      return rows
        .filter((r) => {
          const hasErr = Boolean(r.last_error && String(r.last_error).trim());
          const msgErr = r.last_message_status === 'error' || r.last_message_status === 'stopped';
          const contentWarn =
            typeof r.last_message_content === 'string' &&
            (r.last_message_content.includes('ЗАЩИТА ГРАНИЦ ПРОЕКТА') ||
              r.last_message_content.includes('СИСТЕМА БЕЗОПАСНОСТИ'));
          return hasErr || r.status === 'error' || msgErr || contentWarn;
        })
        .slice(0, safeLimit);
    }

    return rows.slice(0, safeLimit);
  },

  getAllImportedAgyMap() {
    const rows = db.prepare("SELECT id, project_id, agy_id, title FROM conversations WHERE agy_id IS NOT NULL AND agy_id != ''").all();
    const map = new Map();
    for (const row of rows) {
      if (!map.has(row.agy_id)) {
        map.set(row.agy_id, row);
      }
    }
    return map;
  },

  createConversation(
    id,
    projectId,
    title = 'Новый диалог',
    { worktreePath = null, worktreeBranch = null, engine = null, model = null, mode = null, effort = null, plannerModel = null, executorModel = null, ownerUserId = 'superadmin', accountId = null } = {}
  ) {
    const now = Date.now();
    db.prepare(`
      INSERT INTO conversations (id, project_id, title, created_at, updated_at, status, worktree_path, worktree_branch, engine, model, mode, effort, planner_model, executor_model, owner_user_id, account_id)
      VALUES (?, ?, ?, ?, ?, 'idle', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, projectId, title, now, now, worktreePath, worktreeBranch, engine, model, mode, effort, plannerModel, executorModel, ownerUserId || 'superadmin', accountId || null);
    db.prepare('UPDATE projects SET last_activity = ? WHERE id = ?').run(now, projectId);
    return this.getConversation(id);
  },

  deleteConversation(id) {
    db.prepare('DELETE FROM steps WHERE message_id IN (SELECT id FROM messages WHERE conversation_id = ?)').run(id);
    db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
    const res = db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
    return res.changes > 0;
  },

  updateConversation(id, { title, status, lastError, agyId, worktreePath, worktreeBranch, engine, model, mode, effort, plannerModel, executorModel, contextTokens, accountId, isPinned, isArchived, reviewedAt }) {
    const now = Date.now();
    if (title !== undefined) {
      db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(title, id);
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
    if (engine !== undefined) {
      db.prepare('UPDATE conversations SET engine = ?, updated_at = ? WHERE id = ?').run(engine, now, id);
    }
    if (model !== undefined) {
      db.prepare('UPDATE conversations SET model = ?, updated_at = ? WHERE id = ?').run(model, now, id);
    }
    if (mode !== undefined) {
      db.prepare('UPDATE conversations SET mode = ?, updated_at = ? WHERE id = ?').run(mode, now, id);
    }
    if (effort !== undefined) {
      db.prepare('UPDATE conversations SET effort = ?, updated_at = ? WHERE id = ?').run(effort, now, id);
    }
    if (plannerModel !== undefined) {
      db.prepare('UPDATE conversations SET planner_model = ?, updated_at = ? WHERE id = ?').run(plannerModel, now, id);
    }
    if (executorModel !== undefined) {
      db.prepare('UPDATE conversations SET executor_model = ?, updated_at = ? WHERE id = ?').run(executorModel, now, id);
    }
    if (contextTokens !== undefined) {
      const normalized = Number.isFinite(Number(contextTokens)) ? Math.max(0, Math.round(Number(contextTokens))) : null;
      db.prepare('UPDATE conversations SET context_tokens = ? WHERE id = ?').run(normalized, id);
    }
    if (accountId !== undefined) {
      db.prepare('UPDATE conversations SET account_id = ?, updated_at = ? WHERE id = ?').run(accountId, now, id);
    }
    if (isPinned !== undefined) {
      db.prepare('UPDATE conversations SET is_pinned = ? WHERE id = ?').run(isPinned ? 1 : 0, id);
    }
    if (isArchived !== undefined) {
      db.prepare('UPDATE conversations SET is_archived = ? WHERE id = ?').run(isArchived ? 1 : 0, id);
    }
    if (reviewedAt !== undefined) {
      db.prepare('UPDATE conversations SET reviewed_at = ? WHERE id = ?').run(reviewedAt ?? null, id);
    }
  },

  // Messages
  createMessage(id, conversationId, role, content, status = 'done', { engine = null, model = null, createdAt = null } = {}) {
    const ts = typeof createdAt === 'number' && !Number.isNaN(createdAt) ? createdAt : Date.now();
    db.prepare(`
      INSERT INTO messages (id, conversation_id, role, content, created_at, status, engine, model)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, conversationId, role, content, ts, status, engine, model);
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(Date.now(), conversationId);
  },

  updateMessage(id, { content, status, conversationId, role = 'assistant', engine, model, tokenUsage }) {
    let res;
    if (content !== undefined && status !== undefined) {
      res = db.prepare('UPDATE messages SET content = ?, status = ? WHERE id = ?').run(content, status, id);
    } else if (content !== undefined) {
      res = db.prepare('UPDATE messages SET content = ? WHERE id = ?').run(content, id);
    } else if (status !== undefined) {
      res = db.prepare('UPDATE messages SET status = ? WHERE id = ?').run(status, id);
    }
    if (engine !== undefined || model !== undefined) {
      db.prepare('UPDATE messages SET engine = COALESCE(?, engine), model = COALESCE(?, model) WHERE id = ?').run(
        engine ?? null,
        model ?? null,
        id
      );
    }
    if (tokenUsage !== undefined) {
      const serialized = tokenUsage ? (typeof tokenUsage === 'string' ? tokenUsage : JSON.stringify(tokenUsage)) : null;
      db.prepare('UPDATE messages SET token_usage = ? WHERE id = ?').run(serialized, id);
    }
    // If the message row was missing for any reason, safely insert it
    if (res && res.changes === 0 && conversationId) {
      const now = Date.now();
      const serialized = tokenUsage ? (typeof tokenUsage === 'string' ? tokenUsage : JSON.stringify(tokenUsage)) : null;
      db.prepare(`
        INSERT OR IGNORE INTO messages (id, conversation_id, role, content, created_at, status, engine, model, token_usage)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, conversationId, role, content || '', now, status || 'done', engine ?? null, model ?? null, serialized);
    }
  },

  getMessage(id) {
    return db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  },

  getMessagesByConversation(conversationId) {
    const messages = db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC').all(conversationId);
    for (const msg of messages) {
      if (msg.token_usage) {
        try {
          msg.tokenUsage = JSON.parse(msg.token_usage);
        } catch {
          msg.tokenUsage = null;
        }
      } else {
        msg.tokenUsage = null;
      }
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
  },

  // ==================== Users & RBAC ====================
  getUserById(id) {
    if (!id) return null;
    return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  },

  getUserByTelegramUsername(username) {
    if (!username) return null;
    const clean = String(username).trim().replace(/^@+/, '').toLowerCase();
    if (!clean) return null;
    return db.prepare('SELECT * FROM users WHERE lower(telegram_username) = ?').get(clean);
  },

  getUserByTelegramId(telegramId) {
    if (!telegramId) return null;
    return db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(String(telegramId));
  },

  getUserByInviteToken(token) {
    if (!token) return null;
    return db.prepare('SELECT * FROM users WHERE invite_token = ?').get(String(token));
  },

  getAllUsers() {
    return db.prepare(`
      SELECT * FROM users
      ORDER BY CASE WHEN role = 'superadmin' THEN 0 ELSE 1 END, created_at DESC
    `).all();
  },

  getSuperAdmin() {
    return db.prepare("SELECT * FROM users WHERE role = 'superadmin' ORDER BY created_at ASC LIMIT 1").get();
  },

  upsertSuperAdmin({ displayName = 'SuperAdmin', loginName = 'admin' } = {}) {
    const existing = this.getUserById('superadmin');
    const now = Date.now();
    if (!existing) {
      db.prepare(`
        INSERT INTO users (
          id, role, display_name, status, access_scope, allowed_projects, project_role,
          can_use_chat, can_use_terminal, can_use_git_write, can_manage_projects,
          can_view_server_metrics, can_import_cli_sessions, can_use_preview_proxy,
          model_policy, max_concurrent_sessions, telegram_notifications, role_preset,
          created_at, updated_at
        ) VALUES (
          'superadmin', 'superadmin', ?, 'active', 'all_projects', '[]', 'developer',
          1, 1, 1, 1, 1, 1, 1,
          '{"chatMode":"all","projectMode":"all"}', 20, 1, 'superadmin',
          ?, ?
        )
      `).run(displayName || loginName || 'SuperAdmin', now, now);
    }
    return this.getUserById('superadmin');
  },

  createUser(userData) {
    const now = Date.now();
    db.prepare(`
      INSERT INTO users (
        id, role, display_name, telegram_username, telegram_id, telegram_chat_id,
        status, invite_token, invite_expires_at,
        access_scope, allowed_projects, project_role,
        can_use_chat, can_use_terminal, can_use_git_write, can_manage_projects,
        can_view_server_metrics, can_import_cli_sessions, can_use_preview_proxy,
        model_policy, daily_request_limit, weekly_request_limit,
        max_concurrent_sessions, expires_at, telegram_notifications, role_preset,
        created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?
      )
    `).run(
      userData.id,
      userData.role || 'member',
      userData.display_name,
      userData.telegram_username || null,
      userData.telegram_id || null,
      userData.telegram_chat_id || null,
      userData.status || 'invited',
      userData.invite_token || null,
      userData.invite_expires_at || null,
      userData.access_scope || 'chat_only',
      typeof userData.allowed_projects === 'string' ? userData.allowed_projects : JSON.stringify(userData.allowed_projects || []),
      userData.project_role || 'developer',
      userData.can_use_chat ? 1 : 0,
      userData.can_use_terminal ? 1 : 0,
      userData.can_use_git_write ? 1 : 0,
      userData.can_manage_projects ? 1 : 0,
      userData.can_view_server_metrics ? 1 : 0,
      userData.can_import_cli_sessions ? 1 : 0,
      userData.can_use_preview_proxy ? 1 : 0,
      typeof userData.model_policy === 'string' ? userData.model_policy : JSON.stringify(userData.model_policy || {}),
      userData.daily_request_limit ?? null,
      userData.weekly_request_limit ?? null,
      userData.max_concurrent_sessions ?? 2,
      userData.expires_at ?? null,
      userData.telegram_notifications === false ? 0 : 1,
      userData.role_preset || 'guest_chat',
      now,
      now
    );
    return this.getUserById(userData.id);
  },

  updateUser(id, fields) {
    const allowedColumns = [
      'display_name',
      'telegram_username',
      'telegram_id',
      'telegram_chat_id',
      'status',
      'invite_token',
      'invite_expires_at',
      'access_scope',
      'allowed_projects',
      'project_role',
      'can_use_chat',
      'can_use_terminal',
      'can_use_git_write',
      'can_manage_projects',
      'can_view_server_metrics',
      'can_import_cli_sessions',
      'can_use_preview_proxy',
      'model_policy',
      'daily_request_limit',
      'weekly_request_limit',
      'max_concurrent_sessions',
      'expires_at',
      'telegram_notifications',
      'role_preset',
      'last_login_at'
    ];
    const sets = [];
    const values = [];
    for (const col of allowedColumns) {
      if (Object.prototype.hasOwnProperty.call(fields, col)) {
        let val = fields[col];
        if ((col === 'allowed_projects' || col === 'model_policy') && typeof val !== 'string' && val !== null) {
          val = JSON.stringify(val);
        } else if (
          col.startsWith('can_') ||
          col === 'telegram_notifications'
        ) {
          val = val ? 1 : 0;
        }
        sets.push(`${col} = ?`);
        values.push(val);
      }
    }
    if (sets.length === 0) return this.getUserById(id);
    sets.push('updated_at = ?');
    values.push(Date.now());
    values.push(id);
    db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.getUserById(id);
  },

  deleteUser(id) {
    if (!id || id === 'superadmin') return false;
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    db.prepare('DELETE FROM otp_codes WHERE user_id = ?').run(id);
    const res = db.prepare('DELETE FROM users WHERE id = ?').run(id);
    return res.changes > 0;
  },

  // ==================== OTP Codes ====================
  createOtpCode({ id, userId, codeHash, salt, ip, userAgent, expiresAt }) {
    // Invalidate older unconsumed codes for this user
    db.prepare('UPDATE otp_codes SET consumed = 1 WHERE user_id = ? AND consumed = 0').run(userId);
    db.prepare(`
      INSERT INTO otp_codes (id, user_id, code_hash, salt, attempts, ip, user_agent, created_at, expires_at, consumed)
      VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, 0)
    `).run(id, userId, codeHash, salt, ip || '', userAgent || '', Date.now(), expiresAt);
  },

  getLatestActiveOtp(userId) {
    return db.prepare(`
      SELECT * FROM otp_codes
      WHERE user_id = ? AND consumed = 0 AND expires_at > ?
      ORDER BY created_at DESC LIMIT 1
    `).get(userId, Date.now());
  },

  getLastOtpCreatedAt(userId) {
    const row = db.prepare('SELECT created_at FROM otp_codes WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').get(userId);
    return row ? row.created_at : 0;
  },

  getOtpById(otpId) {
    return db.prepare('SELECT * FROM otp_codes WHERE id = ?').get(otpId);
  },

  incrementOtpAttempts(otpId) {
    db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').run(otpId);
  },

  consumeOtp(otpId) {
    db.prepare('UPDATE otp_codes SET consumed = 1 WHERE id = ?').run(otpId);
  },

  cleanExpiredOtps() {
    db.prepare('DELETE FROM otp_codes WHERE expires_at < ? OR consumed = 1').run(Date.now() - 24 * 60 * 60 * 1000);
  },

  // ==================== Usage Events & Stats ====================
  recordUsageEvent({ id, userId, projectId, conversationId, engine, model, mode }) {
    db.prepare(`
      INSERT INTO usage_events (id, user_id, project_id, conversation_id, engine, model, mode, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, userId || 'superadmin', projectId, conversationId || null, engine || 'gemini', model || 'auto', mode || null, Date.now());
  },

  getUserUsageCounts(userId) {
    const now = Date.now();
    const dayAgo = now - 24 * 60 * 60 * 1000;
    const weekAgo = now - 7 * 24 * 60 * 60 * 1000;
    const monthAgo = now - 30 * 24 * 60 * 60 * 1000;
    const daily = db.prepare('SELECT COUNT(*) AS cnt FROM usage_events WHERE user_id = ? AND created_at >= ?').get(userId, dayAgo)?.cnt || 0;
    const weekly = db.prepare('SELECT COUNT(*) AS cnt FROM usage_events WHERE user_id = ? AND created_at >= ?').get(userId, weekAgo)?.cnt || 0;
    const monthly = db.prepare('SELECT COUNT(*) AS cnt FROM usage_events WHERE user_id = ? AND created_at >= ?').get(userId, monthAgo)?.cnt || 0;
    const total = db.prepare('SELECT COUNT(*) AS cnt FROM usage_events WHERE user_id = ?').get(userId)?.cnt || 0;
    return { daily, weekly, monthly, total };
  },

  getUsageStats(sinceTimestamp) {
    const byUser = db.prepare(`
      SELECT ue.user_id, u.display_name, u.telegram_username, u.role,
             COUNT(*) AS requests,
             MAX(ue.created_at) AS last_request_at
      FROM usage_events ue
      LEFT JOIN users u ON u.id = ue.user_id
      WHERE ue.created_at >= ?
      GROUP BY ue.user_id
      ORDER BY requests DESC
    `).all(sinceTimestamp);

    const byModel = db.prepare(`
      SELECT engine, model, COUNT(*) AS requests
      FROM usage_events
      WHERE created_at >= ?
      GROUP BY engine, model
      ORDER BY requests DESC
    `).all(sinceTimestamp);

    const byProject = db.prepare(`
      SELECT project_id, COUNT(*) AS requests
      FROM usage_events
      WHERE created_at >= ?
      GROUP BY project_id
      ORDER BY requests DESC
    `).all(sinceTimestamp);

    const total = db.prepare('SELECT COUNT(*) AS cnt FROM usage_events WHERE created_at >= ?').get(sinceTimestamp)?.cnt || 0;
    return { total, byUser, byModel, byProject };
  },

  // ==================== Token Usage Analytics ====================
  upsertTokenUsageTurn({
    id,
    source = 'live',
    agyId = null,
    conversationId = null,
    messageId = null,
    projectId = null,
    userId = 'superadmin',
    engine = 'gemini',
    modeKey,
    isOrchestrator = false,
    primaryModel = null,
    models = null,
    stepsCount = 0,
    toolCallsCount = 0,
    inputTokens = 0,
    cacheReadTokens = 0,
    cacheCreateTokens = 0,
    outputTokens = 0,
    createdAt = Date.now()
  }) {
    const modelsJson = models ? (typeof models === 'string' ? models : JSON.stringify(models)) : null;
    db.prepare(`
      INSERT INTO token_usage_turns (
        id, source, agy_id, conversation_id, message_id, project_id, user_id,
        engine, mode_key, is_orchestrator, primary_model, models_json,
        steps_count, tool_calls_count, input_tokens, cache_read_tokens, cache_create_tokens, output_tokens, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        conversation_id = COALESCE(excluded.conversation_id, token_usage_turns.conversation_id),
        message_id = COALESCE(excluded.message_id, token_usage_turns.message_id),
        project_id = COALESCE(excluded.project_id, token_usage_turns.project_id),
        user_id = COALESCE(excluded.user_id, token_usage_turns.user_id),
        mode_key = excluded.mode_key,
        is_orchestrator = excluded.is_orchestrator,
        primary_model = excluded.primary_model,
        models_json = excluded.models_json,
        steps_count = excluded.steps_count,
        tool_calls_count = excluded.tool_calls_count,
        input_tokens = excluded.input_tokens,
        cache_read_tokens = excluded.cache_read_tokens,
        cache_create_tokens = excluded.cache_create_tokens,
        output_tokens = excluded.output_tokens,
        created_at = CASE WHEN excluded.created_at > 0 THEN excluded.created_at ELSE token_usage_turns.created_at END
    `).run(
      id,
      source,
      agyId,
      conversationId,
      messageId,
      projectId,
      userId || 'superadmin',
      engine || 'gemini',
      modeKey || primaryModel || 'unknown',
      isOrchestrator ? 1 : 0,
      primaryModel,
      modelsJson,
      Math.max(0, Math.round(Number(stepsCount) || 0)),
      Math.max(0, Math.round(Number(toolCallsCount) || 0)),
      Math.max(0, Math.round(Number(inputTokens) || 0)),
      Math.max(0, Math.round(Number(cacheReadTokens) || 0)),
      Math.max(0, Math.round(Number(cacheCreateTokens) || 0)),
      Math.max(0, Math.round(Number(outputTokens) || 0)),
      typeof createdAt === 'number' && !Number.isNaN(createdAt) ? createdAt : Date.now()
    );
  },

  getTokenUsageTurns(sinceTimestamp = 0) {
    return db.prepare(`
      SELECT *
      FROM token_usage_turns
      WHERE created_at >= ?
      ORDER BY created_at DESC
    `).all(sinceTimestamp || 0);
  },

  getConversationsAgyMap() {
    return db.prepare(`
      SELECT id, agy_id, project_id, owner_user_id, engine, model, planner_model, executor_model
      FROM conversations
      WHERE agy_id IS NOT NULL AND agy_id != ''
    `).all();
  },

  getAssistantMessagesForConversation(conversationId) {
    return db.prepare(`
      SELECT id, created_at, status, token_usage
      FROM messages
      WHERE conversation_id = ? AND role = 'assistant'
      ORDER BY created_at ASC
    `).all(conversationId);
  },

  setMessageTokenUsage(messageId, tokenUsage) {
    if (!messageId || !tokenUsage) return;
    const serialized = typeof tokenUsage === 'string' ? tokenUsage : JSON.stringify(tokenUsage);
    db.prepare('UPDATE messages SET token_usage = ? WHERE id = ?').run(serialized, messageId);
  },

  // ==================== Chat Uploads Ownership ====================
  recordChatUpload({ filename, ownerUserId, projectId = 'chat-general', conversationId = null }) {
    db.prepare(`
      INSERT OR REPLACE INTO chat_uploads (filename, owner_user_id, project_id, conversation_id, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(filename, ownerUserId || 'superadmin', projectId, conversationId, Date.now());
  },

  getChatUpload(filename) {
    return db.prepare('SELECT * FROM chat_uploads WHERE filename = ?').get(filename);
  },

  // ==================== Admin Settings ====================
  getAdminSetting(key, fallback = null) {
    const row = db.prepare('SELECT value FROM admin_settings WHERE key = ?').get(key);
    if (!row) return fallback;
    try {
      return JSON.parse(row.value);
    } catch {
      return row.value;
    }
  },

  getAllAdminSettings() {
    const rows = db.prepare('SELECT key, value, updated_at FROM admin_settings').all();
    const out = {};
    for (const r of rows) {
      try {
        out[r.key] = JSON.parse(r.value);
      } catch {
        out[r.key] = r.value;
      }
    }
    return out;
  },

  setAdminSetting(key, value) {
    const str = typeof value === 'string' ? JSON.stringify(value) : JSON.stringify(value);
    db.prepare(`
      INSERT INTO admin_settings (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(key, str, Date.now());
  },

  // ==================== Security Audit Query ====================
  getSecurityAuditLogs({ limit = 100, userId = null, category = null } = {}) {
    const clauses = [];
    const params = [];
    if (userId) {
      clauses.push('user_id = ?');
      params.push(userId);
    }
    if (category) {
      clauses.push('risk_category = ?');
      params.push(category);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(Math.min(Math.max(limit, 1), 500));
    return db.prepare(`SELECT * FROM security_audit ${where} ORDER BY timestamp DESC LIMIT ?`).all(...params);
  },

  getSecurityIncidentCountSince(sinceMs) {
    return db.prepare('SELECT COUNT(*) AS cnt FROM security_audit WHERE timestamp >= ?').get(sinceMs)?.cnt || 0;
  },

  // ==================== Status Jokes Collection ====================
  getStatusJokes() {
    return db.prepare('SELECT text, source, created_at FROM status_jokes ORDER BY id ASC').all();
  },

  addStatusJokes(jokes = [], source = 'seed') {
    if (!Array.isArray(jokes) || jokes.length === 0) return 0;
    const stmt = db.prepare(
      'INSERT OR IGNORE INTO status_jokes (text, source, created_at) VALUES (?, ?, ?)'
    );
    const now = Date.now();
    let added = 0;
    for (const raw of jokes) {
      const clean = String(raw || '').replace(/\s+/g, ' ').trim();
      if (clean.length < 8 || clean.length > 72) continue;
      const res = stmt.run(clean, source, now);
      if (res.changes > 0) added += 1;
    }
    return added;
  },

  getLastGeneratedJokeTime() {
    const row = db
      .prepare("SELECT MAX(created_at) AS ts FROM status_jokes WHERE source = 'auto'")
      .get();
    return row?.ts || 0;
  },

  // ==================== Engine Subscription Accounts ====================
  listEngineAccounts(engine = null) {
    if (engine) {
      return db
        .prepare('SELECT * FROM engine_accounts WHERE engine = ? ORDER BY is_active DESC, created_at ASC')
        .all(engine);
    }
    return db
      .prepare('SELECT * FROM engine_accounts ORDER BY engine ASC, is_active DESC, created_at ASC')
      .all();
  },

  getEngineAccount(id) {
    if (!id) return null;
    return db.prepare('SELECT * FROM engine_accounts WHERE id = ?').get(id);
  },

  getActiveEngineAccount(engine) {
    if (!engine) return null;
    return (
      db.prepare('SELECT * FROM engine_accounts WHERE engine = ? AND is_active = 1 LIMIT 1').get(engine) ||
      db.prepare('SELECT * FROM engine_accounts WHERE engine = ? ORDER BY created_at ASC LIMIT 1').get(engine) ||
      null
    );
  },

  createEngineAccount({
    id,
    engine,
    label,
    email = null,
    accountType = 'profile',
    profileDir = null,
    secretEnc = null,
    isActive = false,
    lastStatus = 'unknown',
    subscriptionTier = null
  }) {
    const now = Date.now();
    db.prepare(`
      INSERT INTO engine_accounts (
        id, engine, label, email, account_type, profile_dir, secret_enc,
        is_active, last_status, subscription_tier, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      engine,
      label,
      email,
      accountType,
      profileDir,
      secretEnc,
      isActive ? 1 : 0,
      lastStatus,
      subscriptionTier,
      now,
      now
    );
    return this.getEngineAccount(id);
  },

  updateEngineAccount(id, patch = {}) {
    const allowed = new Set([
      'label',
      'email',
      'profile_dir',
      'secret_enc',
      'is_active',
      'last_quota_json',
      'last_quota_at',
      'last_status',
      'last_error',
      'subscription_tier'
    ]);
    const sets = [];
    const params = [];
    for (const [k, v] of Object.entries(patch)) {
      if (!allowed.has(k)) continue;
      sets.push(`${k} = ?`);
      if (k === 'is_active') {
        params.push(v ? 1 : 0);
      } else {
        params.push(v ?? null);
      }
    }
    if (sets.length === 0) return this.getEngineAccount(id);
    sets.push('updated_at = ?');
    params.push(Date.now());
    params.push(id);
    db.prepare(`UPDATE engine_accounts SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return this.getEngineAccount(id);
  },

  setActiveEngineAccount(engine, id) {
    const now = Date.now();
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE engine_accounts SET is_active = 0, updated_at = ? WHERE engine = ?').run(now, engine);
      db.prepare('UPDATE engine_accounts SET is_active = 1, updated_at = ? WHERE id = ? AND engine = ?').run(now, id, engine);
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {}
      throw err;
    }
    return this.getEngineAccount(id);
  },

  deleteEngineAccount(id) {
    const res = db.prepare('DELETE FROM engine_accounts WHERE id = ?').run(id);
    return res.changes > 0;
  },

  // ==================== UX & Guard Telemetry ====================
  recordUxTelemetryEvent({
    category,
    eventType,
    projectId = null,
    conversationId = null,
    messageId = null,
    userId = null,
    sourceBranch = null,
    details = null
  }) {
    const cleanCat = String(category || '').trim().slice(0, 40);
    const cleanType = String(eventType || '').trim().slice(0, 60);
    if (!cleanCat || !cleanType) return null;

    let detailsJson = null;
    if (details && typeof details === 'object') {
      try {
        const serialized = JSON.stringify(details);
        detailsJson = serialized.length > 4000 ? serialized.slice(0, 4000) : serialized;
      } catch {
        detailsJson = null;
      }
    }

    const now = Date.now();
    const res = db
      .prepare(
        `INSERT INTO ux_telemetry_events
          (category, event_type, project_id, conversation_id, message_id, user_id, source_branch, details_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        cleanCat,
        cleanType,
        projectId ? String(projectId).slice(0, 80) : null,
        conversationId ? String(conversationId).slice(0, 80) : null,
        messageId ? String(messageId).slice(0, 80) : null,
        userId ? String(userId).slice(0, 80) : null,
        sourceBranch ? String(sourceBranch).slice(0, 60) : null,
        detailsJson,
        now
      );
    return { id: res.lastInsertRowid, createdAt: now };
  },

  getUxTelemetrySummary({ days = 30, category = null, limit = 50 } = {}) {
    const safeDays = Math.min(Math.max(Number(days) || 30, 1), 365);
    const sinceMs = Date.now() - safeDays * 24 * 60 * 60 * 1000;
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);

    const whereClauses = ['created_at >= ?'];
    const params = [sinceMs];
    if (category) {
      whereClauses.push('category = ?');
      params.push(String(category));
    }
    const whereSql = `WHERE ${whereClauses.join(' AND ')}`;

    const countsRows = db
      .prepare(
        `SELECT category, event_type, COALESCE(source_branch, 'unknown') AS source_branch, COUNT(*) AS cnt
         FROM ux_telemetry_events
         ${whereSql}
         GROUP BY category, event_type, source_branch
         ORDER BY category ASC, cnt DESC`
      )
      .all(...params);

    const recentRows = db
      .prepare(
        `SELECT id, category, event_type, project_id, conversation_id, message_id, user_id, source_branch, details_json, created_at
         FROM ux_telemetry_events
         ${whereSql}
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(...params, safeLimit)
      .map((r) => {
        let details = null;
        if (r.details_json) {
          try {
            details = JSON.parse(r.details_json);
          } catch {
            details = r.details_json;
          }
        }
        return {
          id: r.id,
          category: r.category,
          eventType: r.event_type,
          projectId: r.project_id,
          conversationId: r.conversation_id,
          messageId: r.message_id,
          userId: r.user_id,
          sourceBranch: r.source_branch,
          details,
          createdAt: r.created_at
        };
      });

    // Aggregate high-level metrics
    const countBy = (cat, ev) =>
      countsRows
        .filter((r) => r.category === cat && r.event_type === ev)
        .reduce((sum, r) => sum + (r.cnt || 0), 0);

    const qShown = countBy('question_card', 'shown');
    const qSubmitOption = countBy('question_card', 'submit_option');
    const qSubmitCustom = countBy('question_card', 'submit_custom');
    const qNoneFit = countBy('question_card', 'submit_none_fit');
    const qCollapsed = countBy('question_card', 'collapsed');
    const qTotalSubmits = qSubmitOption + qSubmitCustom + qNoneFit;

    const gPreflightMismatch = countBy('project_guard', 'preflight_mismatch');
    const gPreflightSwitch = countBy('project_guard', 'preflight_switch');
    const gPreflightForce = countBy('project_guard', 'preflight_force');
    const gPreflightCancel = countBy('project_guard', 'preflight_cancel');
    const gRuntimeBlock = countBy('project_guard', 'runtime_block');
    const gRuntimeSwitch = countBy('project_guard', 'runtime_switch');
    const gRuntimeContinue = countBy('project_guard', 'runtime_continue');
    const gResolved = gPreflightSwitch + gPreflightForce + gRuntimeSwitch + gRuntimeContinue;
    const gFalsePositives = gPreflightForce + gRuntimeContinue;

    return {
      periodDays: safeDays,
      sinceMs,
      questionCard: {
        shown: qShown,
        submitOption: qSubmitOption,
        submitCustom: qSubmitCustom,
        submitNoneFit: qNoneFit,
        collapsed: qCollapsed,
        optionFitRate: qTotalSubmits > 0 ? Number((qSubmitOption / qTotalSubmits).toFixed(3)) : null,
        noneFitRate: qTotalSubmits > 0 ? Number((qNoneFit / qTotalSubmits).toFixed(3)) : null,
        customFallbackRate: qTotalSubmits > 0 ? Number((qSubmitCustom / qTotalSubmits).toFixed(3)) : null
      },
      projectGuard: {
        preflightMismatch: gPreflightMismatch,
        preflightSwitch: gPreflightSwitch,
        preflightForce: gPreflightForce,
        preflightCancel: gPreflightCancel,
        runtimeBlock: gRuntimeBlock,
        runtimeSwitch: gRuntimeSwitch,
        runtimeContinue: gRuntimeContinue,
        falsePositiveRate: gResolved > 0 ? Number((gFalsePositives / gResolved).toFixed(3)) : null
      },
      breakdown: countsRows,
      recentEvents: recentRows
    };
  },

  // --- Cross-Device Session Drafts (Telegram-style real-time sync) ---
  getSessionDraft(userId, conversationId) {
    if (!userId || !conversationId) return null;
    const row = db
      .prepare('SELECT conversation_id, text, quotes_json, attachments_json, updated_at FROM session_drafts WHERE user_id = ? AND conversation_id = ?')
      .get(String(userId), String(conversationId));
    if (!row) return null;
    let quotes = [];
    try {
      const parsed = JSON.parse(row.quotes_json || '[]');
      if (Array.isArray(parsed)) quotes = parsed;
    } catch {
      quotes = [];
    }
    let attachments = [];
    try {
      const parsedAtt = JSON.parse(row.attachments_json || '[]');
      if (Array.isArray(parsedAtt)) attachments = parsedAtt;
    } catch {
      attachments = [];
    }
    return {
      conversationId: row.conversation_id,
      text: row.text || '',
      quotes,
      attachments,
      updatedAt: row.updated_at,
    };
  },

  upsertSessionDraft(userId, conversationId, text = '', quotes = [], attachments = []) {
    if (!userId || !conversationId) return null;
    const uid = String(userId);
    const cid = String(conversationId);
    const safeText = String(text ?? '').slice(0, 60000);
    const safeQuotes = Array.isArray(quotes) ? quotes.slice(0, 20) : [];
    const safeAttachments = Array.isArray(attachments)
      ? attachments
          .filter((a) => a && typeof a === 'object' && typeof a.name === 'string')
          .slice(0, 20)
          .map((a) => ({
            id: String(a.id || '').slice(0, 80),
            name: String(a.name || '').slice(0, 200),
            size: Number(a.size || 0),
            isImage: Boolean(a.isImage),
            isText: Boolean(a.isText),
            uploadedUrl: typeof a.uploadedUrl === 'string' ? a.uploadedUrl.slice(0, 500) : '',
            serverPath: typeof a.serverPath === 'string' ? a.serverPath.slice(0, 500) : '',
            preview: typeof a.preview === 'string' ? a.preview.slice(0, 2000) : null,
            mimeType: typeof a.mimeType === 'string' ? a.mimeType.slice(0, 120) : '',
          }))
      : [];
    const now = Date.now();

    if (!safeText.trim() && safeQuotes.length === 0 && safeAttachments.length === 0) {
      db.prepare('DELETE FROM session_drafts WHERE user_id = ? AND conversation_id = ?').run(uid, cid);
      return { conversationId: cid, text: '', quotes: [], attachments: [], updatedAt: now };
    }

    db.prepare(`
      INSERT INTO session_drafts (user_id, conversation_id, text, quotes_json, attachments_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, conversation_id) DO UPDATE SET
        text = excluded.text,
        quotes_json = excluded.quotes_json,
        attachments_json = excluded.attachments_json,
        updated_at = excluded.updated_at
    `).run(uid, cid, safeText, JSON.stringify(safeQuotes), JSON.stringify(safeAttachments), now);

    return { conversationId: cid, text: safeText, quotes: safeQuotes, attachments: safeAttachments, updatedAt: now };
  },

  deleteSessionDraft(userId, conversationId) {
    if (!userId || !conversationId) return;
    db.prepare('DELETE FROM session_drafts WHERE user_id = ? AND conversation_id = ?').run(
      String(userId),
      String(conversationId)
    );
  },

  // --- Saved User Prompt Templates / Slash Commands ---
  listSavedPrompts(userId) {
    if (!userId) return [];
    return db
      .prepare('SELECT id, title, slash_command AS slashCommand, content, created_at AS createdAt, updated_at AS updatedAt FROM saved_prompts WHERE user_id = ? ORDER BY updated_at DESC')
      .all(String(userId));
  },

  upsertSavedPrompt(userId, { id, title, slashCommand = '', content }) {
    if (!userId || !title || !content) throw new Error('Название и текст шаблона обязательны');
    const uid = String(userId);
    const now = Date.now();
    const promptId = id ? String(id) : `prm-${now}-${Math.random().toString(36).slice(2, 7)}`;
    const safeTitle = String(title).trim().slice(0, 80);
    const safeSlash = String(slashCommand || '')
      .trim()
      .replace(/^\/+/, '')
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .toLowerCase()
      .slice(0, 32);
    const safeContent = String(content).trim().slice(0, 10000);

    db.prepare(`
      INSERT INTO saved_prompts (id, user_id, title, slash_command, content, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        slash_command = excluded.slash_command,
        content = excluded.content,
        updated_at = excluded.updated_at
      WHERE saved_prompts.user_id = excluded.user_id
    `).run(promptId, uid, safeTitle, safeSlash, safeContent, now, now);

    return { id: promptId, title: safeTitle, slashCommand: safeSlash, content: safeContent, updatedAt: now };
  },

  deleteSavedPrompt(userId, id) {
    if (!userId || !id) return false;
    const info = db
      .prepare('DELETE FROM saved_prompts WHERE id = ? AND user_id = ?')
      .run(String(id), String(userId));
    return info.changes > 0;
  },

  // --- Full-text Message Search (FTS5 BM25 + LIKE fallback, RBAC-scoped) ---
  searchMessages({ query, allowedProjectIds = null, userId = null, isSuperAdmin = false, limit = 30 }) {
    const q = String(query || '').trim();
    if (q.length < 2) return [];
    const maxLimit = Math.min(60, Math.max(5, Number(limit) || 30));

    const buildRbacClause = () => {
      const clauses = [];
      const params = [];
      if (!isSuperAdmin) {
        if (Array.isArray(allowedProjectIds) && allowedProjectIds.length > 0) {
          const placeholders = allowedProjectIds.map(() => '?').join(',');
          clauses.push(`(c.project_id IN (${placeholders}) OR c.owner_user_id = ?)`);
          params.push(...allowedProjectIds, String(userId || ''));
        } else {
          clauses.push('c.owner_user_id = ?');
          params.push(String(userId || ''));
        }
      }
      return { clauses, params };
    };

    const rawTokens = q
      .split(/[\s,.;:!?()[\]{}"'`/\\]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2)
      .slice(0, 6);

    let rows = [];

    // 1. Primary path: SQLite FTS5 BM25 full-text ranking (multi-word & prefix aware)
    if (rawTokens.length > 0) {
      try {
        const ftsExpr = rawTokens.map((t) => `"${t.replace(/"/g, '""')}"*`).join(' AND ');
        const rbac = buildRbacClause();
        const whereSql = ['messages_fts MATCH ?', ...rbac.clauses].join(' AND ');
        rows = db
          .prepare(`
            SELECT
              m.id AS messageId,
              m.conversation_id AS conversationId,
              m.role AS role,
              m.content AS content,
              m.created_at AS createdAt,
              c.title AS conversationTitle,
              c.project_id AS projectId,
              c.agy_id AS agyId,
              bm25(messages_fts) AS rankScore
            FROM messages_fts
            INNER JOIN messages m ON m.rowid = messages_fts.rowid
            INNER JOIN conversations c ON c.id = m.conversation_id
            WHERE ${whereSql}
            ORDER BY rankScore ASC, m.created_at DESC
            LIMIT ?
          `)
          .all(ftsExpr, ...rbac.params, maxLimit);
      } catch {
        rows = [];
      }
    }

    // 2. Fallback / supplement: LIKE match (handles paths/punctuation & conversation titles)
    if (rows.length < maxLimit) {
      const pattern = `%${q}%`;
      const rbac = buildRbacClause();
      const whereSql = ['(m.content LIKE ? OR c.title LIKE ?)', ...rbac.clauses].join(' AND ');
      const likeRows = db
        .prepare(`
          SELECT
            m.id AS messageId,
            m.conversation_id AS conversationId,
            m.role AS role,
            m.content AS content,
            m.created_at AS createdAt,
            c.title AS conversationTitle,
            c.project_id AS projectId,
            c.agy_id AS agyId
          FROM messages m
          INNER JOIN conversations c ON c.id = m.conversation_id
          WHERE ${whereSql}
          ORDER BY m.created_at DESC
          LIMIT ?
        `)
        .all(pattern, pattern, ...rbac.params, maxLimit);

      const seen = new Set(rows.map((r) => r.messageId));
      for (const lr of likeRows) {
        if (!seen.has(lr.messageId) && rows.length < maxLimit) {
          seen.add(lr.messageId);
          rows.push(lr);
        }
      }
    }

    const qLower = q.toLowerCase();
    const firstTokLower = (rawTokens[0] || q).toLowerCase();
    return rows.map((r) => {
      const text = String(r.content || '').replace(/\s+/g, ' ').trim();
      let idx = text.toLowerCase().indexOf(qLower);
      if (idx < 0 && firstTokLower) idx = text.toLowerCase().indexOf(firstTokLower);
      let snippet = text.slice(0, 140);
      if (idx >= 0) {
        const start = Math.max(0, idx - 45);
        const end = Math.min(text.length, idx + Math.max(q.length, firstTokLower.length) + 85);
        snippet = (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
      }
      return {
        messageId: r.messageId,
        conversationId: r.conversationId,
        agyId: r.agyId || null,
        projectId: r.projectId,
        conversationTitle: r.conversationTitle || 'Без названия',
        role: r.role,
        snippet,
        createdAt: r.createdAt
      };
    });
  },

  // --- AI Gateway API Keys & Logs ---
  listGatewayKeys() {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const dayStartMs = startOfDay.getTime();

    const rows = db
      .prepare(`
        SELECT k.*,
          (
            SELECT COUNT(*) FROM api_gateway_logs l
            WHERE l.key_id = k.id AND l.created_at >= ?
          ) AS daily_requests
        FROM api_gateway_keys k
        ORDER BY k.created_at DESC
      `)
      .all(dayStartMs);

    return rows;
  },

  getGatewayKeyById(id) {
    if (!id) return null;
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const dayStartMs = startOfDay.getTime();
    return (
      db
        .prepare(`
          SELECT k.*,
            (
              SELECT COUNT(*) FROM api_gateway_logs l
              WHERE l.key_id = k.id AND l.created_at >= ?
            ) AS daily_requests
          FROM api_gateway_keys k
          WHERE k.id = ?
        `)
        .get(dayStartMs, String(id)) || null
    );
  },

  getGatewayKeyByHash(keyHash) {
    if (!keyHash) return null;
    return db.prepare('SELECT * FROM api_gateway_keys WHERE key_hash = ?').get(String(keyHash)) || null;
  },

  getGatewayDailyRequestCount(keyId) {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const row = db
      .prepare('SELECT COUNT(*) AS cnt FROM api_gateway_logs WHERE key_id = ? AND created_at >= ?')
      .get(String(keyId), startOfDay.getTime());
    return Number(row?.cnt || 0);
  },

  createGatewayKey({
    id,
    name,
    projectId = null,
    keyPrefix,
    keyHash,
    allowedModels = [],
    defaultModel = null,
    rateLimitRpm = 30,
    dailyRequestLimit = null,
    docUpdatedAt = null
  }) {
    const now = Date.now();
    db.prepare(`
      INSERT INTO api_gateway_keys (
        id, name, project_id, key_prefix, key_hash, is_active,
        allowed_models, default_model, rate_limit_rpm, daily_request_limit,
        doc_updated_at, total_requests, total_prompt_tokens, total_completion_tokens,
        last_used_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 0, 0, 0, NULL, ?, ?)
    `).run(
      String(id),
      String(name).trim(),
      projectId ? String(projectId).trim() : null,
      String(keyPrefix),
      String(keyHash),
      JSON.stringify(Array.isArray(allowedModels) ? allowedModels : []),
      defaultModel ? String(defaultModel).trim() : null,
      Math.max(1, Math.min(600, Number(rateLimitRpm) || 30)),
      dailyRequestLimit !== null && dailyRequestLimit !== undefined && Number(dailyRequestLimit) > 0
        ? Math.floor(Number(dailyRequestLimit))
        : null,
      docUpdatedAt || now,
      now,
      now
    );
    return this.getGatewayKeyById(id);
  },

  updateGatewayKey(id, patch = {}) {
    const existing = this.getGatewayKeyById(id);
    if (!existing) return null;

    const now = Date.now();
    const sets = ['updated_at = ?'];
    const params = [now];

    if (typeof patch.name === 'string' && patch.name.trim()) {
      sets.push('name = ?');
      params.push(patch.name.trim().slice(0, 120));
    }
    if (patch.projectId !== undefined) {
      sets.push('project_id = ?');
      params.push(patch.projectId ? String(patch.projectId).trim() : null);
    }
    if (typeof patch.isActive === 'boolean') {
      sets.push('is_active = ?');
      params.push(patch.isActive ? 1 : 0);
    }
    if (Array.isArray(patch.allowedModels)) {
      sets.push('allowed_models = ?');
      params.push(JSON.stringify(patch.allowedModels));
    }
    if (patch.defaultModel !== undefined) {
      sets.push('default_model = ?');
      params.push(patch.defaultModel ? String(patch.defaultModel).trim() : null);
    }
    if (patch.rateLimitRpm !== undefined) {
      sets.push('rate_limit_rpm = ?');
      params.push(Math.max(1, Math.min(600, Number(patch.rateLimitRpm) || 30)));
    }
    if (patch.dailyRequestLimit !== undefined) {
      const lim =
        patch.dailyRequestLimit !== null && patch.dailyRequestLimit !== '' && Number(patch.dailyRequestLimit) > 0
          ? Math.floor(Number(patch.dailyRequestLimit))
          : null;
      sets.push('daily_request_limit = ?');
      params.push(lim);
    }
    if (patch.keyPrefix && patch.keyHash) {
      sets.push('key_prefix = ?', 'key_hash = ?');
      params.push(String(patch.keyPrefix), String(patch.keyHash));
    }
    if (patch.docUpdatedAt !== undefined) {
      sets.push('doc_updated_at = ?');
      params.push(Number(patch.docUpdatedAt) || now);
    }

    params.push(String(id));
    db.prepare(`UPDATE api_gateway_keys SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return this.getGatewayKeyById(id);
  },

  deleteGatewayKey(id) {
    if (!id) return false;
    db.prepare('DELETE FROM api_gateway_logs WHERE key_id = ?').run(String(id));
    const info = db.prepare('DELETE FROM api_gateway_keys WHERE id = ?').run(String(id));
    return info.changes > 0;
  },

  recordGatewayLog({
    keyId,
    model,
    statusCode,
    durationMs = 0,
    promptTokens = 0,
    completionTokens = 0,
    errorMessage = null
  }) {
    const now = Date.now();
    const pTok = Math.max(0, Math.round(Number(promptTokens) || 0));
    const cTok = Math.max(0, Math.round(Number(completionTokens) || 0));
    const dur = Math.max(0, Math.round(Number(durationMs) || 0));

    db.prepare(`
      INSERT INTO api_gateway_logs (
        key_id, model, status_code, duration_ms, prompt_tokens, completion_tokens, error_message, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(keyId),
      String(model || 'unknown'),
      Number(statusCode) || 200,
      dur,
      pTok,
      cTok,
      errorMessage ? String(errorMessage).slice(0, 500) : null,
      now
    );

    db.prepare(`
      UPDATE api_gateway_keys
      SET total_requests = total_requests + 1,
          total_prompt_tokens = total_prompt_tokens + ?,
          total_completion_tokens = total_completion_tokens + ?,
          last_used_at = ?
      WHERE id = ?
    `).run(pTok, cTok, now, String(keyId));

    // Trim logs older than 30 days occasionally
    if (Math.random() < 0.05) {
      const cutoff = now - 30 * 24 * 60 * 60 * 1000;
      db.prepare('DELETE FROM api_gateway_logs WHERE created_at < ?').run(cutoff);
    }
  },

  listGatewayLogs(keyId, limit = 50) {
    const maxLimit = Math.min(200, Math.max(1, Number(limit) || 50));
    return db
      .prepare(`
        SELECT id, key_id AS keyId, model, status_code AS statusCode,
               duration_ms AS durationMs, prompt_tokens AS promptTokens,
               completion_tokens AS completionTokens, error_message AS errorMessage,
               created_at AS createdAt
        FROM api_gateway_logs
        WHERE key_id = ?
        ORDER BY created_at DESC
        LIMIT ?
      `)
      .all(String(keyId), maxLimit);
  },

  // =====================================================================
  // Remote Servers & Anxdevkit
  // =====================================================================

  listRemoteServers() {
    return db
      .prepare(`
        SELECT id, name, host, port, username, auth_type, key_fingerprint,
               has_passphrase, bootstrap_password_purged, host_key_fingerprint,
               host_public_key, control_public_key, devkit_status, devkit_version,
               devkit_hash, devkit_install_dir, remote_apps_dir, proxy_mode,
               proxy_policy, allowed_domains_json, allow_http_port80, allow_pty,
               is_revoked, last_seen_at, last_latency_ms, last_error, os_info_json,
               authorized_keys_baseline_json, last_security_audit_json,
               last_security_audit_at, security_risk_level,
               created_at, updated_at
        FROM remote_servers
        ORDER BY created_at DESC
      `)
      .all();
  },

  getRemoteServerById(id) {
    if (!id) return null;
    return (
      db
        .prepare(`
          SELECT id, name, host, port, username, auth_type, key_fingerprint,
                 has_passphrase, bootstrap_password_purged, host_key_fingerprint,
                 host_public_key, control_public_key, devkit_status, devkit_version,
                 devkit_hash, devkit_install_dir, remote_apps_dir, proxy_mode,
                 proxy_policy, allowed_domains_json, allow_http_port80, allow_pty,
                 is_revoked, last_seen_at, last_latency_ms, last_error, os_info_json,
                 authorized_keys_baseline_json, last_security_audit_json,
                 last_security_audit_at, security_risk_level,
                 created_at, updated_at
          FROM remote_servers
          WHERE id = ?
        `)
        .get(String(id)) || null
    );
  },

  createRemoteServer(data) {
    const now = Date.now();
    db.prepare(`
      INSERT INTO remote_servers (
        id, name, host, port, username, auth_type, key_fingerprint,
        has_passphrase, bootstrap_password_purged, host_key_fingerprint,
        host_public_key, control_public_key, devkit_status, devkit_version,
        devkit_hash, devkit_install_dir, remote_apps_dir, proxy_mode,
        proxy_policy, allowed_domains_json, allow_http_port80, allow_pty,
        is_revoked, last_seen_at, last_latency_ms, last_error, os_info_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(data.id),
      String(data.name).trim().slice(0, 120),
      String(data.host).trim().slice(0, 255),
      Math.max(1, Math.min(65535, Number(data.port) || 22)),
      String(data.username).trim().slice(0, 120),
      String(data.authType || 'key'),
      data.keyFingerprint || null,
      data.hasPassphrase ? 1 : 0,
      data.bootstrapPasswordPurged ? 1 : 0,
      String(data.hostKeyFingerprint),
      String(data.hostPublicKey),
      data.controlPublicKey || null,
      String(data.devkitStatus || 'pending'),
      data.devkitVersion || null,
      data.devkitHash || null,
      String(data.devkitInstallDir || '~/.anx-devkit'),
      data.remoteAppsDir || null,
      String(data.proxyMode || 'direct'),
      String(data.proxyPolicy || 'ai_plus_dev'),
      JSON.stringify(Array.isArray(data.allowedDomains) ? data.allowedDomains : []),
      data.allowHttpPort80 ? 1 : 0,
      data.allowPty === false ? 0 : 1,
      0,
      data.lastSeenAt || null,
      data.lastLatencyMs || null,
      data.lastError || null,
      data.osInfo ? JSON.stringify(data.osInfo) : null,
      now,
      now
    );
    return this.getRemoteServerById(data.id);
  },

  updateRemoteServer(id, patch = {}) {
    const existing = this.getRemoteServerById(id);
    if (!existing) return null;

    const fieldMap = {
      name: 'name',
      host: 'host',
      port: 'port',
      username: 'username',
      authType: 'auth_type',
      keyFingerprint: 'key_fingerprint',
      hasPassphrase: 'has_passphrase',
      bootstrapPasswordPurged: 'bootstrap_password_purged',
      hostKeyFingerprint: 'host_key_fingerprint',
      hostPublicKey: 'host_public_key',
      controlPublicKey: 'control_public_key',
      devkitStatus: 'devkit_status',
      devkitVersion: 'devkit_version',
      devkitHash: 'devkit_hash',
      devkitInstallDir: 'devkit_install_dir',
      remoteAppsDir: 'remote_apps_dir',
      proxyMode: 'proxy_mode',
      proxyPolicy: 'proxy_policy',
      allowedDomainsJson: 'allowed_domains_json',
      allowHttpPort80: 'allow_http_port80',
      allowPty: 'allow_pty',
      isRevoked: 'is_revoked',
      lastSeenAt: 'last_seen_at',
      lastLatencyMs: 'last_latency_ms',
      lastError: 'last_error',
      osInfoJson: 'os_info_json',
      authorizedKeysBaselineJson: 'authorized_keys_baseline_json',
      lastSecurityAuditJson: 'last_security_audit_json',
      lastSecurityAuditAt: 'last_security_audit_at',
      securityRiskLevel: 'security_risk_level'
    };

    const sets = ['updated_at = ?'];
    const params = [Date.now()];

    for (const [k, col] of Object.entries(fieldMap)) {
      if (patch[k] !== undefined) {
        let val = patch[k];
        if (['hasPassphrase', 'bootstrapPasswordPurged', 'allowHttpPort80', 'allowPty', 'isRevoked'].includes(k)) {
          val = val ? 1 : 0;
        }
        sets.push(`${col} = ?`);
        params.push(val);
      }
    }
    if (Array.isArray(patch.allowedDomains)) {
      sets.push('allowed_domains_json = ?');
      params.push(JSON.stringify(patch.allowedDomains));
    }
    if (patch.osInfo && typeof patch.osInfo === 'object') {
      sets.push('os_info_json = ?');
      params.push(JSON.stringify(patch.osInfo));
    }

    params.push(String(id));
    db.prepare(`UPDATE remote_servers SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return this.getRemoteServerById(id);
  },

  deleteRemoteServer(id) {
    if (!id) return false;
    const sid = String(id);
    db.prepare('DELETE FROM remote_server_secrets WHERE server_id = ?').run(sid);
    db.prepare('DELETE FROM remote_projects WHERE server_id = ?').run(sid);
    db.prepare('DELETE FROM projects WHERE server_id = ?').run(sid);
    db.prepare('DELETE FROM remote_proxy_audit WHERE server_id = ?').run(sid);
    const info = db.prepare('DELETE FROM remote_servers WHERE id = ?').run(sid);
    return info.changes > 0;
  },

  upsertRemoteServerSecret(serverId, secretType, encryptedRecord) {
    const now = Date.now();
    db.prepare(`
      INSERT OR REPLACE INTO remote_server_secrets (
        server_id, secret_type, key_version, salt_hex, iv_hex, tag_hex, ciphertext_hex, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(serverId),
      String(secretType),
      Number(encryptedRecord.keyVersion) || 1,
      String(encryptedRecord.saltHex),
      String(encryptedRecord.ivHex),
      String(encryptedRecord.tagHex),
      String(encryptedRecord.ciphertextHex),
      now
    );
  },

  getRemoteServerSecret(serverId, secretType) {
    if (!serverId || !secretType) return null;
    return (
      db
        .prepare(`
          SELECT server_id, secret_type, key_version, salt_hex, iv_hex, tag_hex, ciphertext_hex, updated_at
          FROM remote_server_secrets
          WHERE server_id = ? AND secret_type = ?
        `)
        .get(String(serverId), String(secretType)) || null
    );
  },

  listRemoteServerSecretTypes(serverId) {
    if (!serverId) return [];
    return db
      .prepare('SELECT secret_type FROM remote_server_secrets WHERE server_id = ?')
      .all(String(serverId))
      .map((r) => r.secret_type);
  },

  deleteRemoteServerSecret(serverId, secretType) {
    if (!serverId || !secretType) return false;
    const info = db
      .prepare('DELETE FROM remote_server_secrets WHERE server_id = ? AND secret_type = ?')
      .run(String(serverId), String(secretType));
    return info.changes > 0;
  },

  deleteAllRemoteServerSecrets(serverId) {
    if (!serverId) return 0;
    const info = db
      .prepare('DELETE FROM remote_server_secrets WHERE server_id = ?')
      .run(String(serverId));
    return info.changes;
  },

  // Remote Projects
  listRemoteProjects(serverId = null) {
    if (serverId) {
      return db
        .prepare('SELECT * FROM remote_projects WHERE server_id = ? ORDER BY updated_at DESC')
        .all(String(serverId));
    }
    return db.prepare('SELECT * FROM remote_projects ORDER BY updated_at DESC').all();
  },

  getRemoteProjectById(id) {
    if (!id) return null;
    return db.prepare('SELECT * FROM remote_projects WHERE id = ?').get(String(id)) || null;
  },

  upsertRemoteProject({ id, serverId, name, path: remotePath, description = '', category = 'remote', gitBranch = null }) {
    const now = Date.now();
    const existing = this.getRemoteProjectById(id);
    if (!existing) {
      db.prepare(`
        INSERT INTO remote_projects (id, server_id, name, path, description, category, git_branch, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(String(id), String(serverId), String(name), String(remotePath), String(description || ''), String(category || 'remote'), gitBranch, now, now);
    } else {
      db.prepare(`
        UPDATE remote_projects
        SET name = ?, path = ?, description = ?, category = ?, git_branch = ?, updated_at = ?
        WHERE id = ?
      `).run(String(name), String(remotePath), String(description || ''), String(category || 'remote'), gitBranch, now, String(id));
    }
    this.upsertProject(id, name, remotePath, serverId);
    return this.getRemoteProjectById(id);
  },

  deleteRemoteProject(id) {
    if (!id) return false;
    const info = db.prepare('DELETE FROM remote_projects WHERE id = ?').run(String(id));
    db.prepare('DELETE FROM projects WHERE id = ?').run(String(id));
    return info.changes > 0;
  },

  // Remote Proxy Audit
  recordRemoteProxyAudit({
    serverId,
    conversationId = null,
    turnId = null,
    protocol = 'CONNECT',
    targetHost,
    targetPort,
    resolvedIp = null,
    action,
    reason = null,
    bytesIn = 0,
    bytesOut = 0
  }) {
    const now = Date.now();
    try {
      db.prepare(`
        INSERT INTO remote_proxy_audit (
          server_id, conversation_id, turn_id, protocol, target_host, target_port,
          resolved_ip, action, reason, bytes_in, bytes_out, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        String(serverId),
        conversationId ? String(conversationId) : null,
        turnId ? String(turnId) : null,
        String(protocol || 'CONNECT'),
        String(targetHost || '').slice(0, 255),
        Number(targetPort) || 0,
        resolvedIp ? String(resolvedIp).slice(0, 64) : null,
        String(action || 'deny'),
        reason ? String(reason).slice(0, 300) : null,
        Math.max(0, Math.round(Number(bytesIn) || 0)),
        Math.max(0, Math.round(Number(bytesOut) || 0)),
        now
      );
      if (Math.random() < 0.03) {
        const cutoff = now - 30 * 24 * 60 * 60 * 1000;
        db.prepare('DELETE FROM remote_proxy_audit WHERE created_at < ?').run(cutoff);
      }
    } catch (err) {
      console.warn('[DB] Failed to record remote_proxy_audit:', err.message);
    }
  },

  listRemoteProxyAudit(serverId = null, limit = 100) {
    const maxLimit = Math.min(300, Math.max(1, Number(limit) || 100));
    if (serverId) {
      return db
        .prepare(`
          SELECT id, server_id AS serverId, conversation_id AS conversationId, turn_id AS turnId,
                 protocol, target_host AS targetHost, target_port AS targetPort,
                 resolved_ip AS resolvedIp, action, reason,
                 bytes_in AS bytesIn, bytes_out AS bytesOut, created_at AS createdAt
          FROM remote_proxy_audit
          WHERE server_id = ?
          ORDER BY created_at DESC
          LIMIT ?
        `)
        .all(String(serverId), maxLimit);
    }
    return db
      .prepare(`
        SELECT id, server_id AS serverId, conversation_id AS conversationId, turn_id AS turnId,
               protocol, target_host AS targetHost, target_port AS targetPort,
               resolved_ip AS resolvedIp, action, reason,
               bytes_in AS bytesIn, bytes_out AS bytesOut, created_at AS createdAt
        FROM remote_proxy_audit
        ORDER BY created_at DESC
        LIMIT ?
      `)
      .all(maxLimit);
  }
};
