#!/usr/bin/env node
/**
 * Anxdevkit Local Stdio MCP Bridge (runs on Server A alongside agy).
 * Exposes remote filesystem, search, git, and command tools over MCP JSON-RPC 2.0 (stdio)
 * and forwards every call over Server A's local 0600 Unix IPC socket with the active turn token.
 */

import fs from 'node:fs';
import net from 'node:net';
import readline from 'node:readline';

const IPC_SOCKET_PATH = process.env.ANX_IPC_SOCKET || '';
const TURN_FILE_PATH = process.env.ANX_TURN_FILE || '';

const TOOLS = [
  {
    name: 'anxdevkit_list_dir',
    description: 'List files and subdirectories inside the remote project directory on the remote server.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute remote path or path relative to project root (defaults to project root).' }
      }
    }
  },
  {
    name: 'anxdevkit_read_file',
    description: 'Read a text file from the remote project on the remote server. Supports optional line ranges.',
    inputSchema: {
      type: 'object',
      required: ['path'],
      properties: {
        path: { type: 'string', description: 'Remote file path (absolute or relative to project root).' },
        start_line: { type: 'integer', description: 'Optional 1-based inclusive start line.' },
        end_line: { type: 'integer', description: 'Optional 1-based inclusive end line.' }
      }
    }
  },
  {
    name: 'anxdevkit_write_file',
    description: 'Create or overwrite a text file inside the remote project directory on the remote server.',
    inputSchema: {
      type: 'object',
      required: ['path', 'content'],
      properties: {
        path: { type: 'string', description: 'Remote file path (absolute or relative to project root).' },
        content: { type: 'string', description: 'Full UTF-8 file content to write.' }
      }
    }
  },
  {
    name: 'anxdevkit_edit_file',
    description: 'Apply exact target/replacement text edits to an existing file on the remote server.',
    inputSchema: {
      type: 'object',
      required: ['path'],
      properties: {
        path: { type: 'string', description: 'Remote file path.' },
        target: { type: 'string', description: 'Exact text snippet to replace.' },
        replacement: { type: 'string', description: 'Replacement text.' },
        edits: {
          type: 'array',
          description: 'Optional list of {target, replacement} pairs to apply in one call.',
          items: {
            type: 'object',
            required: ['target', 'replacement'],
            properties: {
              target: { type: 'string' },
              replacement: { type: 'string' }
            }
          }
        }
      }
    }
  },
  {
    name: 'anxdevkit_delete_file',
    description: 'Delete a file or subdirectory inside the remote project directory.',
    inputSchema: {
      type: 'object',
      required: ['path'],
      properties: {
        path: { type: 'string', description: 'Remote file or directory path to delete.' }
      }
    }
  },
  {
    name: 'anxdevkit_find_files',
    description: 'Search files and folders by filename/path substring inside the remote project.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Case-insensitive filename/path substring.' },
        path: { type: 'string', description: 'Optional subdirectory inside the remote project.' },
        max_results: { type: 'integer', description: 'Maximum results (default 60).' }
      }
    }
  },
  {
    name: 'anxdevkit_grep',
    description: 'Search text or regex patterns across source files inside the remote project.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Text or regex pattern to search.' },
        path: { type: 'string', description: 'Optional subdirectory to search.' },
        is_regex: { type: 'boolean', description: 'Treat query as regex (default false).' },
        ignore_case: { type: 'boolean', description: 'Case-insensitive search (default true).' }
      }
    }
  },
  {
    name: 'anxdevkit_run_command',
    description: 'Execute a shell command inside the remote project on the remote server (outbound traffic is automatically routed through Server A proxy).',
    inputSchema: {
      type: 'object',
      required: ['command'],
      properties: {
        command: { type: 'string', description: 'Shell command to execute on the remote server.' },
        cwd: { type: 'string', description: 'Optional working directory inside the remote project.' },
        timeout_ms: { type: 'integer', description: 'Timeout in milliseconds (default 60000, max 300000).' }
      }
    }
  },
  {
    name: 'anxdevkit_git_status',
    description: 'Get Git branch and working tree status for the remote project.',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'anxdevkit_git_diff',
    description: 'Get Git diff for the remote project or a specific file.',
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'Optional file path relative to repo root.' }
      }
    }
  }
];

function readActiveTurnToken() {
  if (!TURN_FILE_PATH || !fs.existsSync(TURN_FILE_PATH)) {
    throw new Error('Нет активного контекста хода Anxdevkit (сессия не активна или была остановлена).');
  }
  const parsed = JSON.parse(fs.readFileSync(TURN_FILE_PATH, 'utf8'));
  if (!parsed?.ipcToken) {
    throw new Error('Токен IPC для текущего хода отсутствует.');
  }
  return parsed.ipcToken;
}

function callIpcHub(toolName, args) {
  return new Promise((resolve, reject) => {
    if (!IPC_SOCKET_PATH) {
      return reject(new Error('ANX_IPC_SOCKET не задан'));
    }
    let ipcToken;
    try {
      ipcToken = readActiveTurnToken();
    } catch (err) {
      return reject(err);
    }

    const sock = net.connect(IPC_SOCKET_PATH);
    let buf = '';
    let settled = false;

    const finish = (err, data) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch {}
      if (err) reject(err);
      else resolve(data);
    };

    sock.setTimeout(310_000, () => finish(new Error('Таймаут вызова удалённого инструмента Anxdevkit')));
    sock.once('error', (err) => finish(new Error(`IPC ошибка Anxdevkit: ${err.message}`)));
    sock.once('connect', () => {
      sock.write(JSON.stringify({ ipcToken, toolName, args: args || {} }) + '\n');
    });

    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const idx = buf.indexOf('\n');
      if (idx === -1) return;
      const line = buf.slice(0, idx).trim();
      try {
        const resp = JSON.parse(line);
        if (resp.ok) finish(null, resp.result);
        else finish(new Error(resp.error || 'Ошибка выполнения удалённого инструмента'));
      } catch (err) {
        finish(new Error(`Некорректный ответ IPC: ${err.message}`));
      }
    });

    sock.once('close', () => {
      if (!settled) finish(new Error('IPC-соединение закрыто до получения ответа'));
    });
  });
}

function formatToolResultText(toolName, result) {
  if (typeof result === 'string') return result;
  if (toolName === 'anxdevkit_read_file' && result && typeof result.content === 'string') {
    const meta = `File: ${result.path} (lines ${result.startLine || 1}-${result.endLine || result.totalLines || '?'} of ${result.totalLines || '?'}${result.truncated ? ', TRUNCATED' : ''})`;
    return `${meta}\n\n${result.content}`;
  }
  if (toolName === 'anxdevkit_run_command' && result) {
    const parts = [`Exit code: ${result.exitCode}${result.timedOut ? ' (TIMED OUT)' : ''} (${result.durationMs}ms)`];
    if (result.stdout) parts.push(`STDOUT:\n${result.stdout}`);
    if (result.stderr) parts.push(`STDERR:\n${result.stderr}`);
    return parts.join('\n\n');
  }
  return JSON.stringify(result, null, 2);
}

function sendJsonRpc(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = req;

  if (method === 'initialize') {
    sendJsonRpc({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'anxdevkit', version: '1.0.0' }
      }
    });
    return;
  }

  if (method === 'notifications/initialized' || method === 'ping') {
    if (id !== undefined) {
      sendJsonRpc({ jsonrpc: '2.0', id, result: {} });
    }
    return;
  }

  if (method === 'tools/list') {
    sendJsonRpc({
      jsonrpc: '2.0',
      id,
      result: { tools: TOOLS }
    });
    return;
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const args = params?.arguments || {};
    try {
      const result = await callIpcHub(toolName, args);
      sendJsonRpc({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: formatToolResultText(toolName, result) }]
        }
      });
    } catch (err) {
      sendJsonRpc({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: `Error: ${err.message}` }]
        }
      });
    }
    return;
  }

  if (id !== undefined) {
    sendJsonRpc({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    });
  }
});
