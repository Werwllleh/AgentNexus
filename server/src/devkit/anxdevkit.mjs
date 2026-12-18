#!/usr/bin/env node
/**
 * Anxdevkit — Thin Cryptographically Signed Remote Executor for AgentNexus.
 *
 * SECURITY INVARIANTS:
 * 1. Contains ZERO AI engines, ZERO OAuth tokens, ZERO API keys, ZERO secrets.
 * 2. Refuses interactive manual terminal execution (isTTY / missing SSH context).
 * 3. Every RPC request MUST carry a valid Ed25519 signature from Server A's Control Plane,
 *    with strict expiration (<= 120s) and single-use anti-replay nonce.
 * 4. All executed commands and git operations receive mandatory proxy environment variables
 *    pointing to Server A's ephemeral SSH reverse tunnel.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

export const ANXDEVKIT_VERSION = '1.1.0';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HOME_DIR = os.homedir();
const DEVKIT_DIR = process.env.ANXDEVKIT_DIR || path.resolve(__dirname);
const PUB_KEY_PATH = path.join(DEVKIT_DIR, 'control.pub');
const SERVER_ID_PATH = path.join(DEVKIT_DIR, 'server.id');
const PTY_BRIDGE_PATH = path.join(DEVKIT_DIR, 'pty_bridge.py');

const MAX_READ_BYTES = 1024 * 1024; // 1 MB max text read
const MAX_EXEC_OUTPUT_BYTES = 256 * 1024; // 256 KB stdout/stderr cap
const MAX_AUTH_FAILURES = 3;
const PM2_NAME_RE = /^[a-zA-Z0-9._-]+$/;

const DANGEROUS_CMD_PATTERNS = [
  /\brm\s+(-[a-zA-Z]*[rfRF][a-zA-Z]*\s+)?(\/|~|\$HOME|\/etc|\/var|\/usr|\/boot)(?:\s|$|;)/i,
  /\bmkfs(\.[a-z0-9]+)?\b/i,
  /\bdd\s+if=\/dev\/(zero|urandom)\s+of=\/dev\//i,
  /\b(shutdown|reboot|poweroff|halt|init\s+[06])\b/i,
  /:\(\)\s*\{\s*:\|:&\s*\}\s*;\s*:/
];

const IGNORED_PORTS = new Set([22, 25, 53, 80, 443, 5432, 5433, 27017, 6379]);

const SSH_KEY_TYPES = new Set([
  'ssh-ed25519',
  'ssh-rsa',
  'ssh-dss',
  'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521',
  'sk-ssh-ed25519@openssh.com',
  'sk-ecdsa-sha2-nistp256@openssh.com'
]);

function readAuthorizedKeysAudit() {
  const akPath = path.join(HOME_DIR, '.ssh', 'authorized_keys');
  let raw = '';
  try {
    if (fs.existsSync(akPath)) raw = fs.readFileSync(akPath, 'utf8');
  } catch {}

  const entries = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const tokens = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"' && line[i - 1] !== '\\') {
        inQuotes = !inQuotes;
        current += ch;
      } else if (!inQuotes && /\s/.test(ch)) {
        if (current) {
          tokens.push(current);
          current = '';
        }
      } else {
        current += ch;
      }
    }
    if (current) tokens.push(current);

    const keyTypeIdx = tokens.findIndex((t) => SSH_KEY_TYPES.has(t));
    if (keyTypeIdx === -1 || keyTypeIdx + 1 >= tokens.length) continue;

    const optionsStr = keyTypeIdx > 0 ? tokens.slice(0, keyTypeIdx).join(' ') : '';
    const type = tokens[keyTypeIdx];
    const keyB64 = tokens[keyTypeIdx + 1];
    const comment = tokens.slice(keyTypeIdx + 2).join(' ').slice(0, 120);

    let fingerprint = '';
    try {
      const buf = Buffer.from(keyB64, 'base64');
      if (buf.length < 16) continue;
      fingerprint = `SHA256:${crypto.createHash('sha256').update(buf).digest('base64').replace(/=+$/, '')}`;
    } catch {
      continue;
    }

    entries.push({
      fingerprint,
      type,
      comment: comment || '(без комментария)',
      isRestricted: /\b(restrict|command=|from=)/i.test(optionsStr),
      isAnxdevkit: /anxdevkit:/i.test(comment) || /anx-gateway/i.test(optionsStr)
    });
  }

  const canonical = entries
    .map((e) => `${e.fingerprint}|${e.type}|${e.isRestricted ? 'R' : 'U'}`)
    .sort()
    .join('\n');
  const hash = crypto.createHash('sha256').update(canonical).digest('hex');

  return { hash, count: entries.length, entries };
}

function readSshdConfigSummary() {
  const settings = {
    port: null,
    permitRootLogin: null,
    passwordAuthentication: null,
    pubkeyAuthentication: null,
    authorizedKeysFile: null
  };
  let raw = '';
  try {
    if (fs.existsSync('/etc/ssh/sshd_config.d')) {
      for (const f of fs.readdirSync('/etc/ssh/sshd_config.d').sort()) {
        if (!f.endsWith('.conf')) continue;
        try {
          raw += fs.readFileSync(path.join('/etc/ssh/sshd_config.d', f), 'utf8') + '\n';
        } catch {}
      }
    }
    if (fs.existsSync('/etc/ssh/sshd_config')) {
      raw += fs.readFileSync('/etc/ssh/sshd_config', 'utf8') + '\n';
    }
  } catch {}

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z]+)\s+(.+)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'port' && settings.port === null) settings.port = val;
    else if (key === 'permitrootlogin' && settings.permitRootLogin === null) settings.permitRootLogin = val.toLowerCase();
    else if (key === 'passwordauthentication' && settings.passwordAuthentication === null) settings.passwordAuthentication = val.toLowerCase();
    else if (key === 'pubkeyauthentication' && settings.pubkeyAuthentication === null) settings.pubkeyAuthentication = val.toLowerCase();
    else if (key === 'authorizedkeysfile' && settings.authorizedKeysFile === null) settings.authorizedKeysFile = val;
  }

  return {
    port: settings.port || '22',
    permitRootLogin: settings.permitRootLogin || 'unknown',
    passwordAuthentication: settings.passwordAuthentication || (raw.length > 0 ? 'yes' : 'unknown'),
    pubkeyAuthentication: settings.pubkeyAuthentication || 'unknown',
    authorizedKeysFile: settings.authorizedKeysFile || '.ssh/authorized_keys'
  };
}

// ---------------------------------------------------------------------------
// Deterministic Canonical JSON + Ed25519 Verification
// ---------------------------------------------------------------------------
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys
    .filter((k) => value[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
    .join(',')}}`;
}

function verifySignature(payload, sigBase64, publicKeyPem) {
  try {
    const data = canonicalJson(payload);
    const sig = Buffer.from(String(sigBase64 || ''), 'base64');
    return crypto.verify(null, Buffer.from(data, 'utf8'), publicKeyPem, sig);
  } catch {
    return false;
  }
}

function computeSelfHash() {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex');
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// Path Safety & Helpers
// ---------------------------------------------------------------------------
function expandHome(p) {
  const s = String(p || '').trim();
  if (!s || s === '~') return HOME_DIR;
  if (s.startsWith('~/')) return path.join(HOME_DIR, s.slice(2));
  return s;
}

function isInsideRoot(targetPath, rootDir) {
  const resolved = path.resolve(targetPath);
  const normRoot = path.resolve(rootDir);
  if (!(resolved === normRoot || resolved.startsWith(normRoot + path.sep))) {
    return false;
  }
  try {
    const realRoot = fs.existsSync(normRoot) ? fs.realpathSync(normRoot) : normRoot;
    if (fs.existsSync(resolved)) {
      const realTarget = fs.realpathSync(resolved);
      return realTarget === realRoot || realTarget.startsWith(realRoot + path.sep);
    }
    let parent = path.dirname(resolved);
    while (parent && parent !== path.dirname(parent) && !fs.existsSync(parent)) {
      parent = path.dirname(parent);
    }
    if (fs.existsSync(parent)) {
      const realParent = fs.realpathSync(parent);
      return realParent === realRoot || realParent.startsWith(realRoot + path.sep);
    }
    return true;
  } catch {
    return false;
  }
}

function resolveSafeTarget(targetPath, rootDir = null) {
  const raw = expandHome(targetPath);
  if (!raw) throw new Error('Путь не указан');
  const resolved = rootDir
    ? path.isAbsolute(raw)
      ? path.resolve(raw)
      : path.resolve(expandHome(rootDir), raw)
    : path.resolve(raw);

  // Prevent tampering with Anxdevkit's own directory via regular project/fs RPCs
  if (isInsideRoot(resolved, DEVKIT_DIR)) {
    throw new Error('Доступ к служебной директории Anxdevkit запрещён');
  }

  if (rootDir) {
    const allowedRoot = path.resolve(expandHome(rootDir));
    if (!isInsideRoot(resolved, allowedRoot)) {
      throw new Error(`Выход за пределы разрешённой директории проекта (${allowedRoot})`);
    }
  }
  return resolved;
}

function execFileAsync(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 4 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        return reject(err);
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function buildProxiedEnv(proxyUrl, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  // Strip any inherited proxy vars first so stale credentials can never leak
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) {
    delete env[k];
  }
  if (proxyUrl && typeof proxyUrl === 'string') {
    env.HTTP_PROXY = proxyUrl;
    env.HTTPS_PROXY = proxyUrl;
    env.ALL_PROXY = proxyUrl;
    env.http_proxy = proxyUrl;
    env.https_proxy = proxyUrl;
    env.all_proxy = proxyUrl;
    env.NO_PROXY = '127.0.0.1,localhost';
    env.no_proxy = '127.0.0.1,localhost';
    env.npm_config_proxy = proxyUrl;
    env.npm_config_https_proxy = proxyUrl;
  }
  return env;
}

function redactProxySecrets(text, proxyUrl) {
  if (!text) return '';
  let out = String(text);
  if (proxyUrl) {
    out = out.split(proxyUrl).join('[ANX_PROXY]');
    try {
      const u = new URL(proxyUrl);
      if (u.password) out = out.split(decodeURIComponent(u.password)).join('***');
      if (u.username) out = out.split(decodeURIComponent(u.username)).join('anx_***');
    } catch {}
  }
  return out;
}

// Active child processes for cancellation via exec.kill
const activeExecChildren = new Map();

// ---------------------------------------------------------------------------
// Action Handlers
// ---------------------------------------------------------------------------
const handlers = {
  async ping() {
    let osPretty = `${os.type()} ${os.release()}`;
    try {
      if (fs.existsSync('/etc/os-release')) {
        const raw = fs.readFileSync('/etc/os-release', 'utf8');
        const m = raw.match(/^PRETTY_NAME="?(.*?)"?$/m);
        if (m && m[1]) osPretty = m[1];
      }
    } catch {}
    const akAudit = readAuthorizedKeysAudit();
    return {
      version: ANXDEVKIT_VERSION,
      selfHash: computeSelfHash(),
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      hostname: os.hostname(),
      homeDir: HOME_DIR,
      username: os.userInfo().username,
      osPretty,
      uptimeSec: Math.round(os.uptime()),
      pid: process.pid,
      authorizedKeysHash: akAudit.hash,
      authorizedKeysCount: akAudit.count
    };
  },

  async 'ops.securityAudit'() {
    const execSafe = async (cmd, args) => {
      try {
        const res = await execFileAsync(cmd, args, { timeout: 3000 });
        return { ok: true, stdout: res.stdout.trim() };
      } catch (err) {
        return { ok: false, stdout: String(err?.stdout || '').trim() };
      }
    };

    const [activeRes, enabledRes, whichRes, psRes] = await Promise.all([
      execSafe('systemctl', ['is-active', 'qemu-guest-agent']),
      execSafe('systemctl', ['is-enabled', 'qemu-guest-agent']),
      execSafe('which', ['qemu-ga']),
      execSafe('ps', ['-eo', 'args'])
    ]);

    const qgaProcLine =
      psRes.stdout.split('\n').find((l) => /(?:^|\/)qemu-ga(?:\s|$)/.test(l.trim())) || '';

    let configText = '';
    for (const cfgPath of ['/etc/qemu/qemu-ga.conf', '/etc/default/qemu-guest-agent']) {
      try {
        if (fs.existsSync(cfgPath)) configText += '\n' + fs.readFileSync(cfgPath, 'utf8');
      } catch {}
    }

    return {
      hostname: os.hostname(),
      username: os.userInfo().username,
      qga: {
        active: activeRes.stdout === 'active',
        enabledState: enabledRes.stdout || 'not-found',
        installed: Boolean(whichRes.ok && whichRes.stdout) || fs.existsSync('/usr/sbin/qemu-ga'),
        processRunning: Boolean(qgaProcLine),
        cmdline: qgaProcLine,
        configText,
        virtioPortPresent: fs.existsSync('/dev/virtio-ports/org.qemu.guest_agent.0')
      },
      authorizedKeys: readAuthorizedKeysAudit(),
      sshd: readSshdConfigSummary()
    };
  },

  async 'fs.browse'(params = {}) {
    const requested = params.path ? expandHome(params.path) : HOME_DIR;
    let target = path.resolve(requested);
    if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
      target = HOME_DIR;
    }

    const parent = path.dirname(target);
    const parentPath = parent !== target ? parent : null;
    const entries = fs.readdirSync(target, { withFileTypes: true });
    const items = [];
    let isGitRepo = false;
    let pkgName = null;
    let pkgDesc = null;

    for (const entry of entries) {
      if (entry.name === '.git') {
        isGitRepo = true;
        continue;
      }
      const itemPath = path.join(target, entry.name);
      if (isInsideRoot(itemPath, DEVKIT_DIR)) continue;
      try {
        const isDir = entry.isDirectory();
        if (!isDir && entry.name === 'package.json') {
          try {
            const pkg = JSON.parse(fs.readFileSync(itemPath, 'utf8'));
            pkgName = pkg.name || null;
            pkgDesc = pkg.description || null;
          } catch {}
        }
        items.push({
          name: entry.name,
          path: itemPath,
          isDirectory: isDir,
          isProjectFolder:
            isDir &&
            (fs.existsSync(path.join(itemPath, '.git')) ||
              fs.existsSync(path.join(itemPath, 'package.json')) ||
              fs.existsSync(path.join(itemPath, 'requirements.txt')) ||
              fs.existsSync(path.join(itemPath, 'Cargo.toml')) ||
              fs.existsSync(path.join(itemPath, 'go.mod')) ||
              fs.existsSync(path.join(itemPath, 'composer.json')))
        });
      } catch {}
    }

    items.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    const detectedProject =
      isGitRepo || pkgName
        ? {
            name: pkgName || path.basename(target),
            description: pkgDesc || '',
            isGitRepo
          }
        : null;

    return {
      currentPath: target,
      parentPath,
      homeDir: HOME_DIR,
      isGitRepo,
      detectedProject,
      items
    };
  },

  async 'fs.read'(params = {}) {
    const filePath = resolveSafeTarget(params.path, params.rootDir);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Файл не найден: ${filePath}`);
    }
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      throw new Error(`Указанный путь не является файлом: ${filePath}`);
    }
    if (params.encoding === 'base64') {
      if (stat.size > 10 * 1024 * 1024) {
        throw new Error('Файл превышает лимит 10 МБ для чтения');
      }
      const buf = fs.readFileSync(filePath);
      return {
        path: filePath,
        size: stat.size,
        encoding: 'base64',
        content: buf.toString('base64')
      };
    }

    const buf = fs.readFileSync(filePath);
    // Binary heuristic: NUL byte in first 8KB
    const sample = buf.subarray(0, Math.min(buf.length, 8192));
    const isBinary = sample.includes(0);
    if (isBinary) {
      return {
        path: filePath,
        size: stat.size,
        isBinary: true,
        content: null
      };
    }

    const truncated = buf.length > MAX_READ_BYTES;
    const text = (truncated ? buf.subarray(0, MAX_READ_BYTES) : buf).toString('utf8');

    if (params.startLine || params.endLine) {
      const lines = text.split('\n');
      const start = Math.max(1, Number(params.startLine) || 1);
      const end = Math.min(lines.length, Number(params.endLine) || lines.length);
      return {
        path: filePath,
        size: stat.size,
        totalLines: lines.length,
        startLine: start,
        endLine: end,
        truncated,
        isBinary: false,
        content: lines.slice(start - 1, end).join('\n')
      };
    }

    return {
      path: filePath,
      size: stat.size,
      totalLines: text.split('\n').length,
      truncated,
      isBinary: false,
      content: text
    };
  },

  async 'fs.write'(params = {}) {
    const filePath = resolveSafeTarget(params.path, params.rootDir);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    if (params.encoding === 'base64') {
      const buf = Buffer.from(String(params.content || ''), 'base64');
      fs.writeFileSync(filePath, buf);
      return { path: filePath, bytes: buf.length };
    }
    const text = String(params.content ?? '');
    fs.writeFileSync(filePath, text, 'utf8');
    return { path: filePath, bytes: Buffer.byteLength(text, 'utf8') };
  },

  async 'fs.edit'(params = {}) {
    const filePath = resolveSafeTarget(params.path, params.rootDir);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Файл не найден: ${filePath}`);
    }
    let content = fs.readFileSync(filePath, 'utf8');
    const edits = Array.isArray(params.edits)
      ? params.edits
      : [{ target: params.target, replacement: params.replacement }];

    if (edits.length === 0) throw new Error('Не переданы правки');

    for (const e of edits) {
      if (typeof e.target !== 'string' || !e.target.length) {
        throw new Error('Поле target обязательно');
      }
      if (!content.includes(e.target)) {
        throw new Error(`Фрагмент target не найден в файле ${path.basename(filePath)}`);
      }
    }

    let replacedCount = 0;
    for (const e of edits) {
      const before = content;
      content = content.split(e.target).join(String(e.replacement ?? ''));
      if (content !== before) replacedCount++;
    }

    fs.writeFileSync(filePath, content, 'utf8');
    return { path: filePath, replacedCount, bytes: Buffer.byteLength(content, 'utf8') };
  },

  async 'fs.create'(params = {}) {
    const targetPath = resolveSafeTarget(params.path, params.rootDir);
    if (fs.existsSync(targetPath)) {
      throw new Error('Файл или директория уже существует');
    }
    if (params.type === 'directory' || params.isDirectory) {
      fs.mkdirSync(targetPath, { recursive: true });
    } else {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, String(params.content ?? ''), 'utf8');
    }
    return { path: targetPath };
  },

  async 'fs.rename'(params = {}) {
    const oldPath = resolveSafeTarget(params.oldPath || params.path, params.rootDir);
    const newPath = resolveSafeTarget(params.newPath, params.rootDir);
    if (!fs.existsSync(oldPath)) throw new Error('Исходный путь не найден');
    if (fs.existsSync(newPath)) throw new Error('Целевой путь уже существует');
    fs.mkdirSync(path.dirname(newPath), { recursive: true });
    fs.renameSync(oldPath, newPath);
    return { oldPath, newPath };
  },

  async 'fs.delete'(params = {}) {
    const targetPath = resolveSafeTarget(params.path, params.rootDir);
    if (params.rootDir && path.resolve(targetPath) === path.resolve(expandHome(params.rootDir))) {
      throw new Error('Запрещено удалять корневую папку проекта');
    }
    if (!fs.existsSync(targetPath)) throw new Error('Путь не найден');
    fs.rmSync(targetPath, { recursive: true, force: false });
    return { deleted: targetPath };
  },

  async 'fs.search'(params = {}) {
    const root = resolveSafeTarget(params.rootDir || params.path || HOME_DIR);
    const query = String(params.query || '').trim().toLowerCase();
    const maxResults = Math.min(200, Math.max(1, Number(params.maxResults) || 60));
    const results = [];
    const skipDirs = new Set(['.git', 'node_modules', '.next', 'dist', 'build', '.venv', 'venv', '__pycache__', '.cache']);

    const walk = (dir, depth = 0) => {
      if (depth > 8 || results.length >= maxResults) return;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (results.length >= maxResults) return;
        if (skipDirs.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (isInsideRoot(full, DEVKIT_DIR)) continue;
        const rel = path.relative(root, full);
        if (!query || rel.toLowerCase().includes(query) || entry.name.toLowerCase().includes(query)) {
          results.push({
            name: entry.name,
            path: full,
            relativePath: rel,
            isDirectory: entry.isDirectory()
          });
        }
        if (entry.isDirectory()) {
          walk(full, depth + 1);
        }
      }
    };

    walk(root);
    return { root, results };
  },

  async 'fs.grep'(params = {}) {
    const root = resolveSafeTarget(params.rootDir || params.path || HOME_DIR);
    const query = String(params.query || '').trim();
    if (!query) throw new Error('Поисковый запрос не может быть пустым');
    const maxMatches = Math.min(200, Math.max(1, Number(params.maxMatches) || 80));

    // Try ripgrep first, then grep -rn
    try {
      const rgArgs = [
        '--line-number',
        '--no-heading',
        '--color', 'never',
        '--max-count', '20',
        '--glob', '!.git',
        '--glob', '!node_modules',
        '--glob', '!dist',
        '--glob', '!*.min.js'
      ];
      if (!params.isRegex) rgArgs.push('--fixed-strings');
      if (params.ignoreCase !== false) rgArgs.push('--ignore-case');
      rgArgs.push('--', query, root);

      const { stdout } = await execFileAsync('rg', rgArgs, { timeout: 10000 });
      const matches = [];
      for (const line of stdout.split('\n')) {
        if (!line) continue;
        const m = line.match(/^([^:]+):(\d+):(.*)$/);
        if (!m) continue;
        matches.push({
          file: m[1],
          path: m[1],
          name: path.basename(m[1]),
          relativePath: path.relative(root, m[1]),
          line: Number(m[2]),
          text: m[3].slice(0, 400),
          preview: m[3].slice(0, 400)
        });
        if (matches.length >= maxMatches) break;
      }
      return { root, matches };
    } catch (err) {
      if (err.code === 1) {
        return { root, matches: [] };
      }
    }

    // Fallback to GNU grep
    try {
      const grepArgs = [
        '-rn',
        '--exclude-dir=.git',
        '--exclude-dir=node_modules',
        '--exclude-dir=dist',
        '--binary-files=without-match'
      ];
      if (!params.isRegex) grepArgs.push('-F');
      if (params.ignoreCase !== false) grepArgs.push('-i');
      grepArgs.push('--', query, root);

      const { stdout } = await execFileAsync('grep', grepArgs, { timeout: 10000 });
      const matches = [];
      for (const line of stdout.split('\n')) {
        if (!line) continue;
        const m = line.match(/^([^:]+):(\d+):(.*)$/);
        if (!m) continue;
        matches.push({
          file: m[1],
          path: m[1],
          name: path.basename(m[1]),
          relativePath: path.relative(root, m[1]),
          line: Number(m[2]),
          text: m[3].slice(0, 400),
          preview: m[3].slice(0, 400)
        });
        if (matches.length >= maxMatches) break;
      }
      return { root, matches };
    } catch (err) {
      if (err.code === 1) return { root, matches: [] };
      throw new Error(`Ошибка поиска: ${err.message}`);
    }
  },

  async 'exec.run'(params = {}) {
    const command = String(params.command || '').trim();
    if (!command) throw new Error('Команда не указана');

    for (const pat of DANGEROUS_CMD_PATTERNS) {
      if (pat.test(command)) {
        throw new Error('Выполнение потенциально деструктивной системной команды заблокировано Anxdevkit');
      }
    }

    const cwd = params.cwd
      ? resolveSafeTarget(params.cwd, params.rootDir)
      : params.rootDir
      ? resolveSafeTarget(params.rootDir)
      : HOME_DIR;

    const timeoutMs = Math.min(300_000, Math.max(1000, Number(params.timeoutMs) || 60_000));
    const execId = params.execId || crypto.randomUUID();
    const proxyUrl = params.proxyUrl || null;
    const env = buildProxiedEnv(proxyUrl, {
      TERM: 'dumb',
      CI: '1'
    });

    const shell = fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
    const startTs = Date.now();

    return await new Promise((resolve) => {
      const child = spawn(shell, ['-lc', command], {
        cwd,
        env,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });

      activeExecChildren.set(execId, child);

      let stdout = '';
      let stderr = '';
      let truncated = false;
      let timedOut = false;

      const appendChunk = (target, chunk) => {
        const str = chunk.toString('utf8');
        if (target.length + str.length > MAX_EXEC_OUTPUT_BYTES) {
          truncated = true;
          return target + str.slice(0, Math.max(0, MAX_EXEC_OUTPUT_BYTES - target.length));
        }
        return target + str;
      };

      child.stdout.on('data', (c) => {
        stdout = appendChunk(stdout, c);
      });
      child.stderr.on('data', (c) => {
        stderr = appendChunk(stderr, c);
      });

      const timer = setTimeout(() => {
        timedOut = true;
        try {
          process.kill(-child.pid, 'SIGTERM');
          setTimeout(() => {
            try { process.kill(-child.pid, 'SIGKILL'); } catch {}
          }, 2000).unref?.();
        } catch {
          try { child.kill('SIGKILL'); } catch {}
        }
      }, timeoutMs);

      child.on('error', (err) => {
        clearTimeout(timer);
        activeExecChildren.delete(execId);
        resolve({
          execId,
          exitCode: 1,
          stdout: redactProxySecrets(stdout, proxyUrl),
          stderr: redactProxySecrets(`${stderr}\n${err.message}`, proxyUrl),
          timedOut,
          truncated,
          durationMs: Date.now() - startTs
        });
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        activeExecChildren.delete(execId);
        resolve({
          execId,
          exitCode: code ?? 0,
          stdout: redactProxySecrets(stdout, proxyUrl),
          stderr: redactProxySecrets(stderr, proxyUrl),
          timedOut,
          truncated,
          durationMs: Date.now() - startTs
        });
      });
    });
  },

  async 'exec.kill'(params = {}) {
    const execId = String(params.execId || '');
    const child = activeExecChildren.get(execId);
    if (!child) return { killed: false };
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      try { child.kill('SIGKILL'); } catch {}
    }
    activeExecChildren.delete(execId);
    return { killed: true };
  },

  async 'git.info'(params = {}) {
    const cwd = resolveSafeTarget(params.path);
    try {
      const { stdout } = await execFileAsync('git', ['rev-parse', '--is-inside-work-tree'], { cwd, timeout: 5000 });
      if (stdout.trim() !== 'true') {
        return { isGit: false, currentBranch: null, isClean: true, worktrees: [] };
      }
    } catch {
      return { isGit: false, currentBranch: null, isClean: true, worktrees: [] };
    }

    const [branchRes, statusRes, wtRes] = await Promise.all([
      execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, timeout: 5000 }).catch(() => ({ stdout: '' })),
      execFileAsync('git', ['status', '--porcelain'], { cwd, timeout: 5000 }).catch(() => ({ stdout: '' })),
      execFileAsync('git', ['worktree', 'list', '--porcelain'], { cwd, timeout: 5000 }).catch(() => ({ stdout: '' }))
    ]);

    const worktrees = [];
    let current = {};
    for (const line of wtRes.stdout.split('\n')) {
      if (line.startsWith('worktree ')) {
        if (current.path) worktrees.push(current);
        current = { path: line.slice(9).trim(), head: '', branch: '' };
      } else if (line.startsWith('HEAD ')) {
        current.head = line.slice(5).trim();
      } else if (line.startsWith('branch ')) {
        current.branch = line.slice(7).trim().replace(/^refs\/heads\//, '');
      }
    }
    if (current.path) worktrees.push(current);

    return {
      isGit: true,
      currentBranch: branchRes.stdout.trim() || 'main',
      isClean: statusRes.stdout.trim().length === 0,
      worktrees
    };
  },

  async 'git.status'(params = {}) {
    const cwd = resolveSafeTarget(params.path);
    const { stdout } = await execFileAsync('git', ['status', '--porcelain=v1', '-b'], { cwd, timeout: 5000 });
    const lines = stdout.split('\n').filter(Boolean);
    let branch = '';
    let ahead = 0;
    let behind = 0;
    const files = [];

    for (const line of lines) {
      if (line.startsWith('## ')) {
        const header = line.slice(3);
        branch = header.split('...')[0].trim();
        const aMatch = header.match(/ahead (\d+)/);
        const bMatch = header.match(/behind (\d+)/);
        if (aMatch) ahead = Number(aMatch[1]);
        if (bMatch) behind = Number(bMatch[1]);
        continue;
      }
      const x = line[0];
      const y = line[1];
      const filePath = line.slice(3).trim();
      files.push({
        path: filePath,
        indexStatus: x,
        worktreeStatus: y,
        status: `${x}${y}`.trim() || 'M'
      });
    }

    return { branch, ahead, behind, files, isClean: files.length === 0 };
  },

  async 'git.diff'(params = {}) {
    const cwd = resolveSafeTarget(params.path);
    const file = String(params.file || '').trim();
    const args = ['diff', '--'];
    if (file) args.push(file);
    const { stdout } = await execFileAsync('git', args, { cwd, timeout: 8000 });
    return { diff: stdout.slice(0, 512 * 1024) };
  },

  async 'git.checkoutFile'(params = {}) {
    const cwd = resolveSafeTarget(params.path);
    const file = String(params.file || '').trim();
    if (!file) throw new Error('Файл не указан');
    await execFileAsync('git', ['checkout', '--', file], { cwd, timeout: 8000 });
    return { ok: true, file };
  },

  async 'git.commit'(params = {}) {
    const cwd = resolveSafeTarget(params.path);
    const message = String(params.message || '').trim();
    if (!message) throw new Error('Сообщение коммита обязательно');
    await execFileAsync('git', ['add', '-A'], { cwd, timeout: 10000 });
    const { stdout } = await execFileAsync('git', ['commit', '-m', message], { cwd, timeout: 15000 });
    return { ok: true, output: stdout };
  },

  async 'git.push'(params = {}) {
    const cwd = resolveSafeTarget(params.path);
    const proxyUrl = params.proxyUrl || null;
    const env = buildProxiedEnv(proxyUrl);
    const args = proxyUrl ? ['-c', `http.proxy=${proxyUrl}`, 'push'] : ['push'];
    if (params.remote) args.push(String(params.remote));
    if (params.branch) args.push(String(params.branch));
    const { stdout, stderr } = await execFileAsync('git', args, { cwd, env, timeout: 30000 });
    return {
      ok: true,
      output: redactProxySecrets(`${stdout}\n${stderr}`.trim(), proxyUrl)
    };
  },

  async 'git.discard'(params = {}) {
    const cwd = resolveSafeTarget(params.path);
    await execFileAsync('git', ['checkout', '--', '.'], { cwd, timeout: 10000 });
    await execFileAsync('git', ['clean', '-fd'], { cwd, timeout: 10000 });
    return { ok: true };
  },

  async 'git.worktreeCreate'(params = {}) {
    const cwd = resolveSafeTarget(params.path);
    const branchName = String(params.branchName || '').trim().replace(/[^a-zA-Z0-9._/-]/g, '-');
    if (!branchName) throw new Error('Имя ветки обязательно');
    const wtRoot = path.join(cwd, '.worktrees');
    fs.mkdirSync(wtRoot, { recursive: true });
    const safeDirName = branchName.replace(/\//g, '-');
    const wtPath = path.join(wtRoot, safeDirName);
    await execFileAsync('git', ['worktree', 'add', '-b', branchName, wtPath], { cwd, timeout: 15000 });
    return { worktreePath: wtPath, branchName };
  },

  async 'git.worktreeMerge'(params = {}) {
    const cwd = resolveSafeTarget(params.path);
    const branchName = String(params.branchName || '').trim();
    const worktreePath = params.worktreePath ? resolveSafeTarget(params.worktreePath, cwd) : null;
    if (!branchName) throw new Error('Имя ветки обязательно');
    const { stdout } = await execFileAsync('git', ['merge', '--no-ff', branchName], { cwd, timeout: 20000 });
    if (worktreePath && fs.existsSync(worktreePath)) {
      await execFileAsync('git', ['worktree', 'remove', '--force', worktreePath], { cwd, timeout: 10000 }).catch(() => {});
    }
    await execFileAsync('git', ['branch', '-d', branchName], { cwd, timeout: 10000 }).catch(() => {});
    return { ok: true, output: stdout };
  },

  async 'git.worktreeDiscard'(params = {}) {
    const cwd = resolveSafeTarget(params.path);
    const branchName = String(params.branchName || '').trim();
    const worktreePath = params.worktreePath ? resolveSafeTarget(params.worktreePath, cwd) : null;
    if (worktreePath && fs.existsSync(worktreePath)) {
      await execFileAsync('git', ['worktree', 'remove', '--force', worktreePath], { cwd, timeout: 10000 });
    }
    if (branchName) {
      await execFileAsync('git', ['branch', '-D', branchName], { cwd, timeout: 10000 }).catch(() => {});
    }
    return { ok: true };
  },

  async 'pm2.list'(params = {}) {
    let pm2Bin = 'pm2';
    try {
      const { stdout } = await execFileAsync('which', ['pm2'], { timeout: 3000 });
      if (stdout.trim()) pm2Bin = stdout.trim();
    } catch {
      return { available: false, processes: [], reason: 'PM2 не установлен на удалённом сервере' };
    }

    const normProjPath = params.projectPath ? String(params.projectPath).replace(/\/+$/, '') : null;
    const { stdout } = await execFileAsync(pm2Bin, ['jlist'], { timeout: 8000 });
    const raw = JSON.parse(stdout || '[]');
    const now = Date.now();
    const processes = Array.isArray(raw)
      ? raw.map((p) => {
          const cwd = p.pm2_env?.pm_cwd || '';
          const normCwd = cwd.replace(/\/+$/, '');
          const belongsToProject = Boolean(
            normProjPath && (normCwd === normProjPath || normCwd.startsWith(normProjPath + '/'))
          );
          const pmUptime = p.pm2_env?.pm_uptime || 0;
          return {
            id: p.pm_id ?? 0,
            pm_id: p.pm_id ?? 0,
            name: p.name,
            pid: p.pid,
            status: p.pm2_env?.status || 'unknown',
            cpu: p.monit?.cpu ?? 0,
            memory: p.monit?.memory ?? 0,
            memoryBytes: p.monit?.memory ?? 0,
            restarts: p.pm2_env?.restart_time ?? 0,
            uptime: pmUptime || null,
            uptimeMs: pmUptime ? Math.max(0, now - pmUptime) : 0,
            cwd,
            script: p.pm2_env?.pm_exec_path || '',
            outLogPath: p.pm2_env?.pm_out_log_path || '',
            errLogPath: p.pm2_env?.pm_err_log_path || '',
            belongsToProject
          };
        })
      : [];
    return { available: true, processes };
  },

  async 'pm2.logs'(params = {}) {
    const name = String(params.name || '').trim();
    if (!PM2_NAME_RE.test(name)) throw new Error('Некорректное имя процесса PM2');
    const lines = Math.min(500, Math.max(10, Number(params.lines) || 120));
    const listRes = await handlers['pm2.list']();
    const proc = listRes.processes.find((p) => p.name === name);
    if (!proc) throw new Error(`Процесс PM2 "${name}" не найден`);

    const readTailLines = (filePath) => {
      if (!filePath || !fs.existsSync(filePath)) return [];
      const stat = fs.statSync(filePath);
      const maxBytes = 256 * 1024;
      const start = Math.max(0, stat.size - maxBytes);
      const fd = fs.openSync(filePath, 'r');
      try {
        const buf = Buffer.alloc(stat.size - start);
        fs.readSync(fd, buf, 0, buf.length, start);
        const allLines = buf.toString('utf8').split('\n');
        return allLines.slice(-lines);
      } finally {
        fs.closeSync(fd);
      }
    };

    const outLines = readTailLines(proc.outLogPath);
    const errLines = readTailLines(proc.errLogPath);
    return {
      name,
      status: proc.status || 'unknown',
      outLines,
      errLines,
      stdout: outLines.join('\n'),
      stderr: errLines.join('\n')
    };
  },

  async 'pm2.restart'(params = {}) {
    const name = String(params.name || '').trim();
    if (!PM2_NAME_RE.test(name)) throw new Error('Некорректное имя процесса PM2');
    const { stdout } = await execFileAsync('pm2', ['restart', name], { timeout: 15000 });
    return { ok: true, name, output: stdout };
  },

  async 'ops.metrics'() {
    const cpus = os.cpus() || [];
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const load = os.loadavg();

    let disk = null;
    try {
      const { stdout } = await execFileAsync('df', ['-kP', HOME_DIR], { timeout: 3000 });
      const lines = stdout.trim().split('\n');
      if (lines.length >= 2) {
        const cols = lines[1].trim().split(/\s+/);
        const totalKb = Number(cols[1]) || 0;
        const usedKb = Number(cols[2]) || 0;
        const availKb = Number(cols[3]) || 0;
        disk = {
          mount: cols[5] || '/',
          totalBytes: totalKb * 1024,
          usedBytes: usedKb * 1024,
          freeBytes: availKb * 1024,
          usedPercent: totalKb > 0 ? Math.round((usedKb / totalKb) * 100) : 0
        };
      }
    } catch {}

    return {
      hostname: os.hostname(),
      platform: process.platform,
      arch: process.arch,
      uptimeSec: Math.round(os.uptime()),
      cpuCores: cpus.length,
      cpuModel: cpus[0]?.model || '',
      loadAvg: load.map((n) => Number(n.toFixed(2))),
      memory: {
        totalBytes: totalMem,
        usedBytes: usedMem,
        freeBytes: freeMem,
        usedPercent: totalMem > 0 ? Math.round((usedMem / totalMem) * 100) : 0
      },
      disk
    };
  },

  async 'ops.listeningPorts'(params = {}) {
    const knownProjects = Array.isArray(params.projects) ? params.projects : [];
    const normalizedProjects = knownProjects
      .filter((p) => p && p.path)
      .map((p) => ({ ...p, normalizedPath: String(p.path).replace(/\/+$/, '') }))
      .sort((a, b) => b.normalizedPath.length - a.normalizedPath.length);

    let stdout = '';
    try {
      const res = await execFileAsync('ss', ['-tlpn'], { timeout: 3000 });
      stdout = res.stdout;
    } catch {
      try {
        const res = await execFileAsync('ss', ['-tln'], { timeout: 3000 });
        stdout = res.stdout;
      } catch {
        return { ports: [] };
      }
    }

    const ports = [];
    for (const line of stdout.split('\n')) {
      if (!line.includes('LISTEN')) continue;
      const parts = line.trim().split(/\s+/);
      if (parts.length < 4) continue;
      const localAddr = parts[3];
      const portMatch = localAddr.match(/:(\d+)$/);
      if (!portMatch) continue;
      const port = parseInt(portMatch[1], 10);
      if (port < 1000 || IGNORED_PORTS.has(port)) continue;
      if (ports.some((p) => p.port === port)) continue;

      let proc = 'unknown';
      const userMatch = line.match(/users:\(\("([^"]+)"/);
      if (userMatch) proc = userMatch[1].split(' ')[0].replace(/[^a-zA-Z0-9_-]/g, '');

      let cwd = null;
      const pidMatch = line.match(/pid=(\d+)/);
      if (pidMatch) {
        try {
          cwd = fs.readlinkSync(`/proc/${pidMatch[1]}/cwd`);
        } catch {}
      }

      const matched = cwd
        ? normalizedProjects.find(
            (pr) => cwd === pr.normalizedPath || cwd.startsWith(pr.normalizedPath + '/')
          )
        : null;

      ports.push({
        port,
        process: proc,
        address: localAddr,
        projectId: matched?.id || null,
        projectName: matched?.name || null,
        cwd
      });
    }

    ports.sort((a, b) => a.port - b.port);
    return { ports };
  },

  async 'admin.uninstall'(params = {}) {
    const serverId = String(params.serverId || '').trim();
    const authKeysPath = path.join(HOME_DIR, '.ssh', 'authorized_keys');
    if (serverId && fs.existsSync(authKeysPath)) {
      try {
        const raw = fs.readFileSync(authKeysPath, 'utf8');
        const marker = `anxdevkit:${serverId}`;
        const filtered = raw
          .split('\n')
          .filter((line) => !line.includes(marker))
          .join('\n');
        fs.writeFileSync(authKeysPath, filtered, { mode: 0o600 });
      } catch {}
    }
    // Schedule removal of DEVKIT_DIR right after response flushes
    setTimeout(() => {
      try {
        if (DEVKIT_DIR && path.basename(DEVKIT_DIR).startsWith('.anx-devkit')) {
          fs.rmSync(DEVKIT_DIR, { recursive: true, force: true });
        }
      } catch {}
      process.exit(0);
    }, 150);
    return { uninstalled: true, dir: DEVKIT_DIR };
  }
};

// ---------------------------------------------------------------------------
// PTY Auth Launch Mode (invoked ONLY by anx-gateway with signed SSH_ORIGINAL_COMMAND)
// ---------------------------------------------------------------------------
function runPtyMode(publicKeyPem, expectedServerId) {
  const tokenB64 = process.argv[3];
  if (!tokenB64) {
    process.stderr.write('Anxdevkit PTY: missing signed dispatch token.\n');
    process.exit(126);
  }
  let envelope;
  try {
    envelope = JSON.parse(Buffer.from(tokenB64, 'base64url').toString('utf8'));
  } catch {
    process.stderr.write('Anxdevkit PTY: malformed dispatch token.\n');
    process.exit(126);
  }
  const { payload, sig } = envelope || {};
  if (!payload || !sig || payload.action !== 'pty.open' || payload.serverId !== expectedServerId) {
    process.stderr.write('Anxdevkit PTY: unauthorized dispatch token.\n');
    process.exit(126);
  }
  const now = Date.now();
  if (typeof payload.exp !== 'number' || now > payload.exp || payload.exp > now + 120_000) {
    process.stderr.write('Anxdevkit PTY: expired dispatch token.\n');
    process.exit(126);
  }
  if (!verifySignature(payload, sig, publicKeyPem)) {
    process.stderr.write('Anxdevkit PTY: invalid Ed25519 signature.\n');
    process.exit(126);
  }

  const cwd = payload.cwd && fs.existsSync(expandHome(payload.cwd)) ? expandHome(payload.cwd) : HOME_DIR;
  const cols = String(Math.max(20, Math.min(400, Number(payload.cols) || 100)));
  const rows = String(Math.max(10, Math.min(200, Number(payload.rows) || 30)));
  const env = buildProxiedEnv(payload.proxyUrl || null, {
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor'
  });

  if (fs.existsSync(PTY_BRIDGE_PATH)) {
    const child = spawn('python3', [PTY_BRIDGE_PATH, cols, rows, cwd], {
      cwd,
      env,
      stdio: 'inherit'
    });
    child.on('exit', (code) => process.exit(code ?? 0));
    child.on('error', () => process.exit(1));
  } else {
    const shell = fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
    const child = spawn(shell, ['-i'], { cwd, env, stdio: 'inherit' });
    child.on('exit', (code) => process.exit(code ?? 0));
  }
}

// ---------------------------------------------------------------------------
// Main RPC Loop (NDJSON over stdin/stdout)
// ---------------------------------------------------------------------------
function main() {
  if (!fs.existsSync(PUB_KEY_PATH) || !fs.existsSync(SERVER_ID_PATH)) {
    process.stderr.write('Anxdevkit: missing control plane public key or server id.\n');
    process.exit(126);
  }
  const publicKeyPem = fs.readFileSync(PUB_KEY_PATH, 'utf8');
  const expectedServerId = fs.readFileSync(SERVER_ID_PATH, 'utf8').trim();

  // Signed PTY sub-mode
  if (process.argv[2] === '--pty-auth') {
    if (!process.env.SSH_CONNECTION && !process.env.SSH_CLIENT) {
      process.stderr.write('Anxdevkit: direct terminal launch is strictly forbidden.\n');
      process.exit(126);
    }
    return runPtyMode(publicKeyPem, expectedServerId);
  }

  // Anti-Manual-Execution Guard for RPC mode
  if (process.stdin.isTTY || process.stdout.isTTY) {
    process.stderr.write('Anxdevkit: manual interactive execution from terminal is forbidden.\n');
    process.exit(126);
  }
  if (!process.env.SSH_CONNECTION && !process.env.SSH_CLIENT) {
    process.stderr.write('Anxdevkit: must be invoked exclusively via authorized AgentNexus SSH channel.\n');
    process.exit(126);
  }

  const seenNonces = new Map(); // nonce -> exp
  let authFailures = 0;

  const pruneNonces = () => {
    const now = Date.now();
    for (const [n, exp] of seenNonces.entries()) {
      if (exp < now) seenNonces.delete(n);
    }
  };

  const emit = (obj) => {
    try {
      process.stdout.write(JSON.stringify(obj) + '\n');
    } catch {}
  };

  // Emit readiness banner (metadata only, no secrets)
  emit({
    type: 'ready',
    version: ANXDEVKIT_VERSION,
    selfHash: computeSelfHash(),
    nodeVersion: process.version
  });

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  rl.on('line', async (rawLine) => {
    const line = rawLine.trim();
    if (!line) return;

    let envelope;
    try {
      envelope = JSON.parse(line);
    } catch {
      authFailures++;
      emit({ id: null, ok: false, code: 'BAD_JSON', error: 'Invalid JSON frame' });
      if (authFailures >= MAX_AUTH_FAILURES) process.exit(126);
      return;
    }

    const { payload, sig } = envelope || {};
    const reqId = payload?.id || null;

    const failAuth = (reason) => {
      authFailures++;
      emit({ id: reqId, ok: false, code: 'UNAUTHORIZED', error: reason });
      if (authFailures >= MAX_AUTH_FAILURES) {
        process.exit(126);
      }
    };

    if (!payload || typeof payload !== 'object' || !sig) {
      return failAuth('Missing signed payload or signature');
    }
    if (payload.serverId !== expectedServerId) {
      return failAuth('Server ID mismatch');
    }
    const now = Date.now();
    if (typeof payload.exp !== 'number' || now > payload.exp || payload.exp > now + 120_000) {
      return failAuth('Envelope expired or invalid exp window');
    }
    if (!payload.nonce || typeof payload.nonce !== 'string' || payload.nonce.length < 8) {
      return failAuth('Missing nonce');
    }
    pruneNonces();
    if (seenNonces.has(payload.nonce)) {
      return failAuth('Replay detected (duplicate nonce)');
    }
    if (!verifySignature(payload, sig, publicKeyPem)) {
      return failAuth('Invalid Ed25519 signature');
    }

    seenNonces.set(payload.nonce, payload.exp);
    authFailures = 0;

    const handler = handlers[payload.action];
    if (!handler) {
      emit({ id: reqId, ok: false, code: 'UNKNOWN_ACTION', error: `Unknown action: ${payload.action}` });
      return;
    }

    try {
      const result = await handler(payload.params || {});
      emit({ id: reqId, ok: true, result });
    } catch (err) {
      emit({
        id: reqId,
        ok: false,
        code: 'ACTION_ERROR',
        error: redactProxySecrets(err?.message || 'Action failed', payload.params?.proxyUrl)
      });
    }
  });

  rl.on('close', () => {
    for (const child of activeExecChildren.values()) {
      try { process.kill(-child.pid, 'SIGTERM'); } catch {}
    }
    process.exit(0);
  });
}

// Run only when executed directly
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  main();
}
