import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateToolCommand } from './guardrails.js';
import { remoteServerManager } from './remoteServerManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REMOTE_WORKSPACES_ROOT = path.resolve(__dirname, '../data/remote_workspaces');
const MCP_BRIDGE_SCRIPT = path.resolve(__dirname, 'anxdevkitMcpBridge.js');
const DENY_LOCAL_HOOK_SCRIPT = path.resolve(__dirname, 'devkit/denyLocalToolHook.mjs');

const MUTATING_MCP_TOOLS = new Set([
  'anxdevkit_write_file',
  'anxdevkit_edit_file',
  'anxdevkit_delete_file',
  'anxdevkit_run_command'
]);

const LOCAL_TOOLS_MATCHER = [
  'run_command',
  'read_file',
  'view_file',
  'write_file',
  'write_to_file',
  'edit_file',
  'delete_file',
  'list_dir',
  'find_by_name',
  'grep_search',
  'replace_file_content',
  'multi_replace_file_content',
  'Bash',
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'Glob',
  'Grep'
].join('|');

function sanitizeSegment(str) {
  return String(str || 'unknown').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
}

class AnxdevkitIpcHub {
  constructor() {
    this.server = null;
    this.socketPath = null;
    this.turns = new Map(); // ipcToken -> TurnContext
    this.startPromise = null;
  }

  async ensureStarted() {
    if (this.server && this.socketPath) return this.socketPath;
    if (this.startPromise) return this.startPromise;

    this.startPromise = new Promise((resolve, reject) => {
      fs.mkdirSync(REMOTE_WORKSPACES_ROOT, { recursive: true, mode: 0o700 });
      const sockPath = path.join(REMOTE_WORKSPACES_ROOT, `.ipc-${process.pid}.sock`);
      try {
        if (fs.existsSync(sockPath)) fs.unlinkSync(sockPath);
      } catch {}

      const srv = net.createServer((socket) => {
        let buf = '';
        socket.on('data', (chunk) => {
          buf += chunk.toString('utf8');
          const nlIdx = buf.indexOf('\n');
          if (nlIdx === -1) {
            if (buf.length > 16 * 1024 * 1024) {
              socket.end(JSON.stringify({ ok: false, error: 'Payload too large' }) + '\n');
            }
            return;
          }
          const line = buf.slice(0, nlIdx).trim();
          this.handleIpcRequest(line)
            .then((result) => {
              socket.end(JSON.stringify({ ok: true, result }) + '\n');
            })
            .catch((err) => {
              socket.end(JSON.stringify({ ok: false, error: err?.message || 'IPC call failed' }) + '\n');
            });
        });
      });

      srv.on('error', reject);
      srv.listen(sockPath, () => {
        try {
          fs.chmodSync(sockPath, 0o600);
        } catch {}
        this.server = srv;
        this.socketPath = sockPath;
        console.log(`[AnxdevkitIpcHub] Listening on local Unix socket ${sockPath}`);
        resolve(sockPath);
      });
    });

    try {
      return await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  async handleIpcRequest(rawLine) {
    let req;
    try {
      req = JSON.parse(rawLine);
    } catch {
      throw new Error('Malformed IPC JSON');
    }

    const { ipcToken, toolName, args } = req || {};
    if (!ipcToken || !toolName) {
      throw new Error('Missing ipcToken or toolName');
    }

    const ctx = this.turns.get(String(ipcToken));
    if (!ctx || ctx.revoked) {
      throw new Error('Сессия завершена или токен IPC отозван');
    }

    if (ctx.readOnlyMode && MUTATING_MCP_TOOLS.has(toolName)) {
      throw new Error(`Инструмент "${toolName}" запрещён в режиме Наблюдателя (Read-Only / Plan).`);
    }

    const p = args && typeof args === 'object' ? args : {};
    const rootDir = ctx.remoteProjectPath;

    switch (toolName) {
      case 'anxdevkit_list_dir':
        return await remoteServerManager.callRpc(ctx.serverId, 'fs.browse', {
          path: p.path ? (path.isAbsolute(p.path) ? p.path : path.join(rootDir, p.path)) : rootDir
        });

      case 'anxdevkit_read_file':
        return await remoteServerManager.callRpc(ctx.serverId, 'fs.read', {
          path: p.path,
          rootDir,
          startLine: p.start_line ?? p.startLine,
          endLine: p.end_line ?? p.endLine
        });

      case 'anxdevkit_write_file':
        return await remoteServerManager.callRpc(ctx.serverId, 'fs.write', {
          path: p.path,
          rootDir,
          content: p.content ?? ''
        });

      case 'anxdevkit_edit_file':
        return await remoteServerManager.callRpc(ctx.serverId, 'fs.edit', {
          path: p.path,
          rootDir,
          target: p.target,
          replacement: p.replacement,
          edits: p.edits
        });

      case 'anxdevkit_delete_file':
        return await remoteServerManager.callRpc(ctx.serverId, 'fs.delete', {
          path: p.path,
          rootDir
        });

      case 'anxdevkit_find_files':
        return await remoteServerManager.callRpc(ctx.serverId, 'fs.search', {
          rootDir: p.path ? (path.isAbsolute(p.path) ? p.path : path.join(rootDir, p.path)) : rootDir,
          query: p.query || '',
          maxResults: p.max_results ?? p.maxResults ?? 60
        });

      case 'anxdevkit_grep':
        return await remoteServerManager.callRpc(ctx.serverId, 'fs.grep', {
          rootDir: p.path ? (path.isAbsolute(p.path) ? p.path : path.join(rootDir, p.path)) : rootDir,
          query: p.query || '',
          isRegex: Boolean(p.is_regex ?? p.isRegex),
          ignoreCase: p.ignore_case !== false
        });

      case 'anxdevkit_run_command': {
        const cmd = String(p.command || '').trim();
        const check = validateToolCommand(cmd);
        if (!check.safe) {
          throw new Error(check.reason || 'Команда заблокирована правилами безопасности');
        }
        return await remoteServerManager.callRpc(
          ctx.serverId,
          'exec.run',
          {
            command: cmd,
            cwd: p.cwd || rootDir,
            rootDir,
            timeoutMs: p.timeout_ms ?? p.timeoutMs ?? 60_000,
            proxyUrl: ctx.proxyGrant?.proxyUrl || null
          },
          { timeoutMs: Math.min(310_000, (Number(p.timeout_ms ?? p.timeoutMs) || 60_000) + 15_000) }
        );
      }

      case 'anxdevkit_git_status':
        return await remoteServerManager.callRpc(ctx.serverId, 'git.status', {
          path: rootDir
        });

      case 'anxdevkit_git_diff':
        return await remoteServerManager.callRpc(ctx.serverId, 'git.diff', {
          path: rootDir,
          file: p.file || ''
        });

      default:
        throw new Error(`Неизвестный инструмент Anxdevkit: ${toolName}`);
    }
  }

  /**
   * Prepares an empty isolated shadow workspace on Server A with a native agy plugin:
   * - mcp_config.json (anxdevkit stdio MCP bridge)
   * - hooks.json (PreToolUse hard-deny for ALL local fs/shell tools)
   * - rules/AGENTS.md (explicit remote server instructions)
   * Also issues an ephemeral Per-Turn Proxy Grant + IPC token.
   */
  async prepareRemoteTurn({
    serverId,
    serverName,
    projectId,
    projectName,
    remoteProjectPath,
    conversationId,
    readOnlyMode = false
  }) {
    const socketPath = await this.ensureStarted();
    const proxyGrant = await remoteServerManager.issueTurnProxyGrant(serverId, {
      conversationId,
      turnId: `turn-${crypto.randomBytes(6).toString('hex')}`
    });

    const shadowDir = path.join(
      REMOTE_WORKSPACES_ROOT,
      sanitizeSegment(serverId),
      sanitizeSegment(projectId)
    );
    const pluginDir = path.join(shadowDir, '.agents', 'plugins', 'anxdevkit');
    const rulesDir = path.join(pluginDir, 'rules');
    const turnFilePath = path.join(shadowDir, '.anx-turn.json');

    fs.mkdirSync(rulesDir, { recursive: true, mode: 0o700 });

    const nodeBin = process.execPath;
    fs.writeFileSync(
      path.join(pluginDir, 'plugin.json'),
      JSON.stringify({ name: 'anxdevkit' }, null, 2),
      { mode: 0o600 }
    );

    fs.writeFileSync(
      path.join(pluginDir, 'mcp_config.json'),
      JSON.stringify(
        {
          mcpServers: {
            anxdevkit: {
              command: nodeBin,
              args: [MCP_BRIDGE_SCRIPT],
              env: {
                ANX_IPC_SOCKET: socketPath,
                ANX_TURN_FILE: turnFilePath
              }
            }
          }
        },
        null,
        2
      ),
      { mode: 0o600 }
    );

    fs.writeFileSync(
      path.join(pluginDir, 'hooks.json'),
      JSON.stringify(
        {
          'anxdevkit-deny-local-tools': {
            PreToolUse: [
              {
                matcher: LOCAL_TOOLS_MATCHER,
                hooks: [
                  {
                    type: 'command',
                    command: `"${nodeBin}" "${DENY_LOCAL_HOOK_SCRIPT}"`,
                    timeout: 10
                  }
                ]
              }
            ]
          }
        },
        null,
        2
      ),
      { mode: 0o600 }
    );

    const agentsRule = [
      `# Remote Server Project: ${projectName || projectId}`,
      '',
      `You are working on a **REMOTE SERVER** ("${serverName || serverId}") via **Anxdevkit**.`,
      `- Remote Project Root Path: \`${remoteProjectPath}\``,
      `- Read-Only Mode: ${readOnlyMode ? 'YES (analysis & planning only — mutating tools are disabled)' : 'NO (full development allowed)'}`,
      '',
      '## MANDATORY RULES',
      '1. The local directory on this machine is an empty shadow workspace. NEVER call local `read_file`, `write_file`, `edit_file`, `run_command`, `list_dir`, or `grep_search` — they are blocked by PreToolUse security hooks.',
      '2. ALWAYS use the `anxdevkit_*` MCP tools to inspect, edit, search, and run commands on the remote server:',
      '   - `anxdevkit_list_dir`, `anxdevkit_find_files`, `anxdevkit_grep`, `anxdevkit_read_file`',
      '   - `anxdevkit_write_file`, `anxdevkit_edit_file`, `anxdevkit_delete_file`',
      '   - `anxdevkit_run_command` (all outbound network traffic is routed via Server A proxy)',
      '   - `anxdevkit_git_status`, `anxdevkit_git_diff`',
      '3. Stay strictly inside the remote project directory `' + remoteProjectPath + '`.'
    ].join('\n');

    fs.writeFileSync(path.join(rulesDir, 'AGENTS.md'), agentsRule, { mode: 0o600 });

    const ipcToken = crypto.randomBytes(32).toString('hex');
    const ctx = {
      ipcToken,
      serverId: String(serverId),
      projectId: String(projectId),
      remoteProjectPath: String(remoteProjectPath),
      conversationId: conversationId ? String(conversationId) : null,
      readOnlyMode: Boolean(readOnlyMode),
      proxyGrant,
      turnFilePath,
      revoked: false
    };

    this.turns.set(ipcToken, ctx);
    fs.writeFileSync(turnFilePath, JSON.stringify({ ipcToken, createdAt: Date.now() }), { mode: 0o600 });

    const cleanup = () => {
      if (ctx.revoked) return;
      ctx.revoked = true;
      this.turns.delete(ipcToken);
      try { proxyGrant.revoke(); } catch {}
      try {
        if (fs.existsSync(turnFilePath)) fs.unlinkSync(turnFilePath);
      } catch {}
    };

    return {
      shadowDir,
      ipcToken,
      proxyGrant,
      cleanup
    };
  }

  /**
   * Direct test registration (without SSH) or programmatic cleanup.
   */
  revokeAllForServer(serverId) {
    const sid = String(serverId);
    for (const ctx of Array.from(this.turns.values())) {
      if (ctx.serverId === sid) {
        ctx.revoked = true;
        this.turns.delete(ctx.ipcToken);
        try { ctx.proxyGrant?.revoke(); } catch {}
        try {
          if (ctx.turnFilePath && fs.existsSync(ctx.turnFilePath)) fs.unlinkSync(ctx.turnFilePath);
        } catch {}
      }
    }
  }

  async shutdown() {
    for (const ctx of Array.from(this.turns.values())) {
      ctx.revoked = true;
      try { ctx.proxyGrant?.revoke(); } catch {}
    }
    this.turns.clear();
    if (this.server) {
      await new Promise((resolve) => this.server.close(() => resolve()));
      this.server = null;
    }
    if (this.socketPath && fs.existsSync(this.socketPath)) {
      try { fs.unlinkSync(this.socketPath); } catch {}
      this.socketPath = null;
    }
  }
}

export const anxdevkitIpcHub = new AnxdevkitIpcHub();
