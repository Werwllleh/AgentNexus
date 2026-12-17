import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, execFileSync, spawn } from 'node:child_process';
import util from 'node:util';
import { fileURLToPath } from 'node:url';
import { dbRepo } from './db.js';

const execFileAsync = util.promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../data');
const ACCOUNTS_ROOT = path.join(DATA_DIR, 'accounts');
const ACCOUNT_KEY_FILE = path.join(DATA_DIR, '.account_key');
const PTY_BRIDGE_PATH = path.resolve(__dirname, 'pty_bridge.py');

const SUPPORTED_ENGINES = new Set(['gemini', 'claude', 'openai']);
const AUTH_SESSION_TTL_MS = 10 * 60 * 1000;

function ensureDirSecure(dirPath, mode = 0o700) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true, mode });
  }
  try {
    fs.chmodSync(dirPath, mode);
  } catch {
    // ignore on non-POSIX
  }
}

function ensureSymlinkSafe(targetPath, linkPath) {
  try {
    if (!fs.existsSync(targetPath)) return;
    if (fs.existsSync(linkPath) || fs.lstatSync(linkPath)) return;
  } catch {
    // lstatSync throws when linkPath does not exist -> continue to create symlink
  }
  try {
    ensureDirSecure(path.dirname(linkPath), 0o700);
    fs.symlinkSync(targetPath, linkPath);
  } catch (err) {
    console.warn(`[AccountManager] Symlink failed (${linkPath} -> ${targetPath}):`, err.message);
  }
}

function resolveBinary(envVar, binaryName) {
  if (envVar && fs.existsSync(envVar)) return envVar;
  try {
    const found = execFileSync('which', [binaryName], {
      encoding: 'utf-8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    if (found && fs.existsSync(found)) return found;
  } catch {
    // ignore
  }
  return path.join(os.homedir(), '.local', 'bin', binaryName);
}

function stripAnsi(str) {
  return String(str || '')
    // OSC sequences terminated by BEL (\x07) or ST (\x1b\\)
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    // CSI sequences (including private modes like ?2026h, ?25l, colors, cursor moves)
    .replace(/\x1b\[[0-9;?<>!]*[ -/]*[@-~]/g, '')
    // Character set & keypad sequences (\x1b(B, \x1b=, \x1b>)
    .replace(/\x1b[()#][A-Za-z0-9]/g, '')
    .replace(/\x1b[=>]/g, '')
    .replace(/\r/g, '');
}

function extractFirstUrl(text) {
  const raw = String(text || '');
  // Join soft-wrapped URL lines (when a long OAuth URL breaks across terminal columns)
  const unwrapped = raw.replace(/(https:\/\/[^\s"'<>]+)\n([^\s"'<>]+)/gi, '$1$2');
  const matches = unwrapped.match(/https:\/\/[^\s"'<>|│┌┐└┘─]+/gi);
  if (!matches || matches.length === 0) return null;
  const cleaned = matches.map((u) => u.replace(/[),.;:\]]+$/, ''));
  // Prioritize real OAuth / login URLs over generic docs/homepage URLs
  const preferred = cleaned.find((u) =>
    /(?:accounts\.google\.com|oauth|claude\.ai|anthropic\.com|auth|login|signin)/i.test(u)
  );
  return preferred || cleaned[0];
}

function getMasterKeyBuffer() {
  const envSeed =
    process.env.ACCOUNT_ENCRYPTION_KEY ||
    process.env.JWT_SECRET ||
    process.env.AUTH_SECRET ||
    null;
  if (envSeed) {
    return crypto.scryptSync(String(envSeed), 'agentnexus-accounts-salt', 32);
  }

  ensureDirSecure(DATA_DIR, 0o755);
  let keyHex = '';
  if (fs.existsSync(ACCOUNT_KEY_FILE)) {
    keyHex = fs.readFileSync(ACCOUNT_KEY_FILE, 'utf-8').trim();
  }
  if (!keyHex || keyHex.length < 32) {
    keyHex = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(ACCOUNT_KEY_FILE, keyHex, { mode: 0o600 });
  }
  try {
    fs.chmodSync(ACCOUNT_KEY_FILE, 0o600);
  } catch {}
  return crypto.scryptSync(keyHex, 'agentnexus-accounts-salt', 32);
}

export function encryptSecret(plainText) {
  if (!plainText) return null;
  const key = getMasterKeyBuffer();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(payload) {
  if (!payload || typeof payload !== 'string') return null;
  const parts = payload.split(':');
  if (parts.length !== 3) return null;
  try {
    const [ivHex, tagHex, dataHex] = parts;
    const key = getMasterKeyBuffer();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final()
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function maskApiKey(key) {
  const clean = String(key || '').trim();
  if (!clean) return null;
  if (clean.length <= 10) return '••••••';
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}

export function parseAgyUsageOutput(stdout) {
  const parsed = JSON.parse(stdout);
  let formattedGroups = [];

  if (Array.isArray(parsed.command?.data?.groups) && parsed.command.data.groups.length > 0) {
    formattedGroups = parsed.command.data.groups.map((grp) => {
      const buckets = grp.buckets || [];
      const weeklyBucket =
        buckets.find((b) => b.window === 'weekly') ||
        buckets.find((b) => b.id?.includes('weekly')) ||
        buckets[0];
      const fiveHourBucket =
        buckets.find((b) => b.window === '5h') ||
        buckets.find((b) => b.id?.includes('5h')) ||
        buckets[1];

      const parseBucket = (b) => {
        if (!b) return null;
        let frac = typeof b.remaining_fraction === 'number' ? b.remaining_fraction : 1;
        frac = Math.max(0, Math.min(1, frac));
        const percent = Math.round(frac * 100);
        return {
          id: b.id,
          name: b.name,
          percent,
          fraction: frac,
          resetTime: b.reset_time,
          description: b.description
        };
      };

      return {
        name: grp.name,
        description: grp.description,
        weekly: parseBucket(weeklyBucket),
        fiveHour: parseBucket(fiveHourBucket)
      };
    });
  } else if (typeof parsed.response === 'string' && parsed.response.trim()) {
    const lines = parsed.response.split('\n');
    const groupMap = new Map();
    for (const line of lines) {
      const parts = line.split('\t').map((s) => s.trim());
      if (parts.length < 3) continue;
      const [groupName, bucketName, percentStr, resetTime] = parts;
      const num = parseInt(percentStr.replace('%', ''), 10);
      const percent = isNaN(num) ? 100 : Math.max(0, Math.min(100, num));
      if (!groupMap.has(groupName)) {
        groupMap.set(groupName, { name: groupName, weekly: null, fiveHour: null });
      }
      const g = groupMap.get(groupName);
      const isWeekly =
        bucketName.toLowerCase().includes('weekly') ||
        bucketName.toLowerCase().includes('недел');
      const bObj = {
        name: bucketName,
        percent,
        fraction: percent / 100,
        resetTime: resetTime || null
      };
      if (isWeekly) {
        g.weekly = bObj;
      } else {
        g.fiveHour = bObj;
      }
    }
    formattedGroups = Array.from(groupMap.values());
  }

  return {
    groups: formattedGroups,
    updatedAt: Date.now()
  };
}

class AccountManager {
  constructor() {
    this.authSessions = new Map();
    this.activationListeners = new Set();
  }

  onAccountActivated(listener) {
    this.activationListeners.add(listener);
    return () => this.activationListeners.delete(listener);
  }

  notifyAccountActivated(account) {
    for (const listener of this.activationListeners) {
      try {
        listener(account);
      } catch (err) {
        console.warn('[AccountManager] Activation listener error:', err.message);
      }
    }
  }

  ensureDefaultAccounts() {
    ensureDirSecure(ACCOUNTS_ROOT, 0o700);
    const all = dbRepo.listEngineAccounts();

    if (!all.some((a) => a.engine === 'gemini')) {
      const tokenPath = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
      const hasToken = fs.existsSync(tokenPath) && fs.statSync(tokenPath).size > 0;
      dbRepo.createEngineAccount({
        id: 'gemini-system',
        engine: 'gemini',
        label: 'Основной (Системный)',
        accountType: 'system',
        profileDir: null,
        isActive: true,
        lastStatus: hasToken ? 'authorized' : 'needs_auth'
      });
    }

    if (!all.some((a) => a.engine === 'claude')) {
      const credPath = path.join(os.homedir(), '.claude', '.credentials.json');
      const hasCreds = fs.existsSync(credPath) && fs.statSync(credPath).size > 0;
      dbRepo.createEngineAccount({
        id: 'claude-system',
        engine: 'claude',
        label: 'Основной (Системный)',
        accountType: 'system',
        profileDir: null,
        isActive: true,
        lastStatus: hasCreds ? 'authorized' : 'needs_auth'
      });
    }

    if (!all.some((a) => a.engine === 'openai') && process.env.OPENAI_API_KEY) {
      dbRepo.createEngineAccount({
        id: 'openai-system',
        engine: 'openai',
        label: 'Основной (.env)',
        accountType: 'system',
        profileDir: null,
        isActive: true,
        lastStatus: 'authorized'
      });
    }
  }

  prepareIsolatedProfile(engine, accountId) {
    const safeId = String(accountId).replace(/[^a-zA-Z0-9_-]/g, '_');
    const profileDir = path.join(ACCOUNTS_ROOT, engine, safeId);
    ensureDirSecure(profileDir, 0o700);
    const realHome = os.homedir();

    if (engine === 'gemini') {
      const agyDir = path.join(profileDir, '.gemini', 'antigravity-cli');
      ensureDirSecure(agyDir, 0o700);
      ensureSymlinkSafe(path.join(realHome, '.gemini', 'config'), path.join(profileDir, '.gemini', 'config'));
      ensureSymlinkSafe(
        path.join(realHome, '.gemini', 'antigravity-cli', 'settings.json'),
        path.join(agyDir, 'settings.json')
      );
      ensureSymlinkSafe(
        path.join(realHome, '.gemini', 'antigravity-cli', 'builtin'),
        path.join(agyDir, 'builtin')
      );
      ensureSymlinkSafe(path.join(realHome, '.local'), path.join(profileDir, '.local'));
      ensureSymlinkSafe(path.join(realHome, '.playwright-browsers'), path.join(profileDir, '.playwright-browsers'));
      ensureSymlinkSafe(path.join(realHome, '.gitconfig'), path.join(profileDir, '.gitconfig'));
      ensureSymlinkSafe(path.join(realHome, '.ssh'), path.join(profileDir, '.ssh'));
    } else if (engine === 'claude') {
      ensureSymlinkSafe(path.join(realHome, '.claude', 'CLAUDE.md'), path.join(profileDir, 'CLAUDE.md'));
    }

    return profileDir;
  }

  buildAccountEnv(account) {
    if (!account || account.account_type === 'system') {
      return { ...process.env };
    }
    if (account.engine === 'gemini' && account.profile_dir) {
      this.prepareIsolatedProfile('gemini', account.id);
      return { ...process.env, HOME: account.profile_dir };
    }
    if (account.engine === 'claude' && account.profile_dir) {
      this.prepareIsolatedProfile('claude', account.id);
      return { ...process.env, CLAUDE_CONFIG_DIR: account.profile_dir };
    }
    return { ...process.env };
  }

  getActiveAccount(engine) {
    this.ensureDefaultAccounts();
    return dbRepo.getActiveEngineAccount(engine);
  }

  getActiveAccountEnv(engine) {
    const account = this.getActiveAccount(engine);
    return this.buildAccountEnv(account);
  }

  getActiveOpenAIKey() {
    this.ensureDefaultAccounts();
    const account = dbRepo.getActiveEngineAccount('openai');
    if (account) {
      if (account.account_type === 'system') {
        return process.env.OPENAI_API_KEY || null;
      }
      const decrypted = decryptSecret(account.secret_enc);
      if (decrypted) return decrypted;
    }
    return process.env.OPENAI_API_KEY || null;
  }

  getActiveAccountForExecution(engine) {
    this.ensureDefaultAccounts();
    const account = dbRepo.getActiveEngineAccount(engine);
    if (!account) {
      return {
        account: null,
        envOverrides: { ...process.env },
        apiKeyOverride: engine === 'openai' ? process.env.OPENAI_API_KEY || null : null
      };
    }
    if (engine === 'openai') {
      const apiKeyOverride =
        account.account_type === 'system'
          ? process.env.OPENAI_API_KEY || null
          : decryptSecret(account.secret_enc);
      return { account, envOverrides: null, apiKeyOverride };
    }
    return {
      account,
      envOverrides: this.buildAccountEnv(account),
      apiKeyOverride: null
    };
  }

  hasAccountCredentials(account) {
    if (!account) return false;
    if (account.engine === 'gemini') {
      const baseHome =
        account.account_type === 'system' ? os.homedir() : account.profile_dir;
      if (!baseHome) return false;
      const tokenPath = path.join(baseHome, '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
      try {
        return fs.existsSync(tokenPath) && fs.statSync(tokenPath).size > 0;
      } catch {
        return false;
      }
    }
    if (account.engine === 'claude') {
      const dir =
        account.account_type === 'system'
          ? path.join(os.homedir(), '.claude')
          : account.profile_dir;
      if (!dir) return false;
      const credPath = path.join(dir, '.credentials.json');
      try {
        return fs.existsSync(credPath) && fs.statSync(credPath).size > 0;
      } catch {
        return false;
      }
    }
    if (account.engine === 'openai') {
      if (account.account_type === 'system') {
        return Boolean(process.env.OPENAI_API_KEY);
      }
      return Boolean(decryptSecret(account.secret_enc));
    }
    return false;
  }

  getManualAuthCommand(account) {
    if (!account || account.account_type === 'system') return null;
    if (account.engine === 'gemini' && account.profile_dir) {
      const agyBin = resolveBinary(process.env.AGY_BIN_PATH, 'agy');
      return `HOME="${account.profile_dir}" "${agyBin}" login`;
    }
    if (account.engine === 'claude' && account.profile_dir) {
      const claudeBin = resolveBinary(process.env.CLAUDE_BIN_PATH, 'claude');
      return `CLAUDE_CONFIG_DIR="${account.profile_dir}" "${claudeBin}" auth login`;
    }
    return null;
  }

  serializeAccount(row) {
    if (!row) return null;
    let lastQuota = null;
    if (row.last_quota_json) {
      try {
        lastQuota = JSON.parse(row.last_quota_json);
      } catch {}
    }

    let maskedKey = null;
    if (row.engine === 'openai') {
      const rawKey =
        row.account_type === 'system'
          ? process.env.OPENAI_API_KEY || ''
          : decryptSecret(row.secret_enc) || '';
      maskedKey = rawKey ? maskApiKey(rawKey) : null;
    }

    const activeFlow = this.authSessions.get(row.id);

    return {
      id: row.id,
      engine: row.engine,
      label: row.label,
      email: row.email || null,
      accountType: row.account_type,
      isActive: Boolean(row.is_active),
      status: row.last_status || 'unknown',
      subscriptionTier: row.subscription_tier || null,
      lastError: row.last_error || null,
      lastQuota,
      lastQuotaAt: row.last_quota_at || null,
      hasCredentials: this.hasAccountCredentials(row),
      maskedKey,
      manualAuthCommand: this.getManualAuthCommand(row),
      canDelete: row.account_type !== 'system',
      authFlowActive: Boolean(activeFlow && activeFlow.status === 'running'),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  listAccounts(engine = null) {
    this.ensureDefaultAccounts();
    return dbRepo.listEngineAccounts(engine).map((r) => this.serializeAccount(r));
  }

  createAccount({ engine, label, email = null, apiKey = null, oauthToken = null, makeActive = false }) {
    this.ensureDefaultAccounts();
    if (!SUPPORTED_ENGINES.has(engine)) {
      throw new Error(`Неподдерживаемый движок: ${engine}`);
    }
    const cleanLabel = String(label || '').trim().slice(0, 80);
    if (!cleanLabel) {
      throw new Error('Укажите название аккаунта');
    }

    const id = `${engine}-${crypto.randomUUID().slice(0, 8)}`;
    const existingForEngine = dbRepo.listEngineAccounts(engine);
    const shouldActivate = makeActive || existingForEngine.length === 0;

    let accountType = 'profile';
    let profileDir = null;
    let secretEnc = null;
    let lastStatus = 'needs_auth';

    if (engine === 'openai') {
      accountType = 'api_key';
      const cleanKey = String(apiKey || '').trim();
      if (!cleanKey) {
        throw new Error('Укажите API-ключ OpenAI');
      }
      secretEnc = encryptSecret(cleanKey);
      lastStatus = 'unknown';
    } else {
      profileDir = this.prepareIsolatedProfile(engine, id);
      if (engine === 'gemini' && oauthToken && String(oauthToken).trim()) {
        const tokenPath = path.join(profileDir, '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
        ensureDirSecure(path.dirname(tokenPath), 0o700);
        fs.writeFileSync(tokenPath, String(oauthToken).trim() + '\n', { mode: 0o600 });
        lastStatus = 'authorized';
      }
    }

    dbRepo.createEngineAccount({
      id,
      engine,
      label: cleanLabel,
      email: email ? String(email).trim().slice(0, 120) : null,
      accountType,
      profileDir,
      secretEnc,
      isActive: shouldActivate,
      lastStatus
    });

    if (shouldActivate) {
      const activated = dbRepo.setActiveEngineAccount(engine, id);
      this.notifyAccountActivated(activated);
    }

    return this.serializeAccount(dbRepo.getEngineAccount(id));
  }

  updateAccount(id, { label, email, apiKey, oauthToken }) {
    const existing = dbRepo.getEngineAccount(id);
    if (!existing) throw new Error('Аккаунт не найден');

    const patch = {};
    if (label !== undefined) {
      const cleanLabel = String(label || '').trim().slice(0, 80);
      if (!cleanLabel) throw new Error('Название аккаунта не может быть пустым');
      patch.label = cleanLabel;
    }
    if (email !== undefined) {
      patch.email = email ? String(email).trim().slice(0, 120) : null;
    }
    if (existing.engine === 'openai' && apiKey && String(apiKey).trim()) {
      if (existing.account_type === 'system') {
        throw new Error('Системный ключ OpenAI задаётся через .env');
      }
      patch.secret_enc = encryptSecret(String(apiKey).trim());
      patch.last_status = 'unknown';
      patch.last_error = null;
    }
    if (existing.engine === 'gemini' && oauthToken && String(oauthToken).trim()) {
      const profileDir =
        existing.account_type === 'system'
          ? os.homedir()
          : existing.profile_dir || this.prepareIsolatedProfile('gemini', existing.id);
      if (existing.account_type !== 'system' && !existing.profile_dir) {
        patch.profile_dir = profileDir;
      }
      const tokenPath = path.join(profileDir, '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
      ensureDirSecure(path.dirname(tokenPath), 0o700);
      fs.writeFileSync(tokenPath, String(oauthToken).trim() + '\n', { mode: 0o600 });
      patch.last_status = 'authorized';
      patch.last_error = null;
    }

    const updated = dbRepo.updateEngineAccount(id, patch);
    return this.serializeAccount(updated);
  }

  activateAccount(id) {
    const existing = dbRepo.getEngineAccount(id);
    if (!existing) throw new Error('Аккаунт не найден');
    const activated = dbRepo.setActiveEngineAccount(existing.engine, id);
    this.notifyAccountActivated(activated);
    return this.serializeAccount(activated);
  }

  deleteAccount(id) {
    const existing = dbRepo.getEngineAccount(id);
    if (!existing) throw new Error('Аккаунт не найден');
    if (existing.account_type === 'system') {
      throw new Error('Системный аккаунт нельзя удалить');
    }

    this.cancelAccountAuth(id);
    const wasActive = Boolean(existing.is_active);
    const engine = existing.engine;
    const profileDir = existing.profile_dir;

    dbRepo.deleteEngineAccount(id);

    if (profileDir && profileDir.startsWith(ACCOUNTS_ROOT) && fs.existsSync(profileDir)) {
      try {
        fs.rmSync(profileDir, { recursive: true, force: true });
      } catch (err) {
        console.warn(`[AccountManager] Failed to delete profile dir ${profileDir}:`, err.message);
      }
    }

    if (wasActive) {
      const fallback = dbRepo.listEngineAccounts(engine)[0];
      if (fallback) {
        const activated = dbRepo.setActiveEngineAccount(engine, fallback.id);
        this.notifyAccountActivated(activated);
      }
    }
    return true;
  }

  async checkAccountStatus(id, { force = true } = {}) {
    const account = dbRepo.getEngineAccount(id);
    if (!account) throw new Error('Аккаунт не найден');

    if (account.engine === 'gemini') {
      if (!this.hasAccountCredentials(account)) {
        const updated = dbRepo.updateEngineAccount(id, {
          last_status: 'needs_auth',
          last_error: null,
          last_quota_json: null
        });
        return this.serializeAccount(updated);
      }

      const env = { ...this.buildAccountEnv(account), TERM: 'dumb' };
      const geminiBin = resolveBinary(process.env.AGY_BIN_PATH, 'agy');
      let stdout = '';
      try {
        try {
          const res = await execFileAsync(geminiBin, ['usage', '--json'], { timeout: 15000, env });
          stdout = res.stdout;
        } catch {
          const res = await execFileAsync(geminiBin, ['-p', '/usage', '--output-format', 'json'], {
            timeout: 15000,
            env
          });
          stdout = res.stdout;
        }
        const quotaData = parseAgyUsageOutput(stdout);
        const updated = dbRepo.updateEngineAccount(id, {
          last_status: 'authorized',
          last_error: null,
          last_quota_json: JSON.stringify(quotaData),
          last_quota_at: quotaData.updatedAt
        });
        return this.serializeAccount(updated);
      } catch (err) {
        const updated = dbRepo.updateEngineAccount(id, {
          last_status: 'error',
          last_error: err.message || 'Не удалось получить квоту agy'
        });
        return this.serializeAccount(updated);
      }
    }

    if (account.engine === 'claude') {
      const env = { ...this.buildAccountEnv(account), TERM: 'dumb' };
      const claudeBin = resolveBinary(process.env.CLAUDE_BIN_PATH, 'claude');
      try {
        const { stdout } = await execFileAsync(claudeBin, ['auth', 'status'], { timeout: 10000, env });
        const parsed = JSON.parse(stdout);
        if (parsed?.loggedIn) {
          const updated = dbRepo.updateEngineAccount(id, {
            last_status: 'authorized',
            last_error: null,
            email: parsed.email || account.email || null,
            subscription_tier: parsed.subscriptionType || account.subscription_tier || null
          });
          return this.serializeAccount(updated);
        }
        const updated = dbRepo.updateEngineAccount(id, {
          last_status: 'needs_auth',
          last_error: null
        });
        return this.serializeAccount(updated);
      } catch (err) {
        const hasCreds = this.hasAccountCredentials(account);
        const updated = dbRepo.updateEngineAccount(id, {
          last_status: hasCreds ? 'error' : 'needs_auth',
          last_error: hasCreds ? err.message : null
        });
        return this.serializeAccount(updated);
      }
    }

    if (account.engine === 'openai') {
      const apiKey =
        account.account_type === 'system'
          ? process.env.OPENAI_API_KEY
          : decryptSecret(account.secret_enc);
      if (!apiKey) {
        const updated = dbRepo.updateEngineAccount(id, {
          last_status: 'needs_auth',
          last_error: 'API-ключ не задан'
        });
        return this.serializeAccount(updated);
      }
      if (!force) {
        return this.serializeAccount(account);
      }
      try {
        const res = await fetch('https://api.openai.com/v1/models', {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(8000)
        });
        if (res.ok) {
          const updated = dbRepo.updateEngineAccount(id, {
            last_status: 'authorized',
            last_error: null
          });
          return this.serializeAccount(updated);
        }
        const errBody = await res.text().catch(() => '');
        const updated = dbRepo.updateEngineAccount(id, {
          last_status: 'error',
          last_error: `HTTP ${res.status}: ${errBody.slice(0, 180)}`
        });
        return this.serializeAccount(updated);
      } catch (err) {
        const updated = dbRepo.updateEngineAccount(id, {
          last_status: 'error',
          last_error: err.message
        });
        return this.serializeAccount(updated);
      }
    }

    return this.serializeAccount(account);
  }

  async refreshAllAccountsQuotas({ engine = null, force = false } = {}) {
    this.ensureDefaultAccounts();
    const rows = dbRepo.listEngineAccounts(engine);
    const results = [];
    for (const row of rows) {
      if (!force && row.last_quota_at && Date.now() - row.last_quota_at < 60_000) {
        results.push(this.serializeAccount(row));
        continue;
      }
      if (row.engine === 'openai' && !force) {
        results.push(this.serializeAccount(row));
        continue;
      }
      try {
        results.push(await this.checkAccountStatus(row.id, { force }));
      } catch {
        results.push(this.serializeAccount(row));
      }
    }
    return results;
  }

  async getActiveGeminiUsage(force = false) {
    this.ensureDefaultAccounts();
    const active = dbRepo.getActiveEngineAccount('gemini');
    if (!active) {
      return { groups: [], updatedAt: Date.now(), cached: false, activeAccount: null, geminiAccounts: [] };
    }

    const isFresh =
      !force &&
      active.last_quota_json &&
      active.last_quota_at &&
      Date.now() - active.last_quota_at < 60_000;

    if (!isFresh) {
      await this.checkAccountStatus(active.id, { force: true });
    }

    const refreshedActive = dbRepo.getEngineAccount(active.id);
    let quota = { groups: [], updatedAt: Date.now() };
    if (refreshedActive?.last_quota_json) {
      try {
        quota = JSON.parse(refreshedActive.last_quota_json);
      } catch {}
    }

    const allGemini = dbRepo.listEngineAccounts('gemini').map((row) => {
      let parsed = null;
      if (row.last_quota_json) {
        try {
          parsed = JSON.parse(row.last_quota_json);
        } catch {}
      }
      const primary = parsed?.groups?.[0] || null;
      return {
        id: row.id,
        label: row.label,
        email: row.email || null,
        isActive: Boolean(row.is_active),
        status: row.last_status || 'unknown',
        fiveHourPercent: primary?.fiveHour ? Math.round(primary.fiveHour.percent) : null,
        weeklyPercent: primary?.weekly ? Math.round(primary.weekly.percent) : null
      };
    });

    return {
      ...quota,
      cached: Boolean(isFresh),
      activeAccount: {
        id: refreshedActive.id,
        label: refreshedActive.label,
        email: refreshedActive.email || null,
        status: refreshedActive.last_status || 'unknown'
      },
      geminiAccounts: allGemini
    };
  }

  // ==================== Interactive PTY Auth Flow ====================
  startAccountAuth(id) {
    const account = dbRepo.getEngineAccount(id);
    if (!account) throw new Error('Аккаунт не найден');
    if (account.engine === 'openai') {
      throw new Error('Для OpenAI используется API-ключ, интерактивный OAuth-вход не требуется');
    }
    if (account.account_type === 'system') {
      throw new Error('Системный аккаунт использует общую конфигурацию сервера');
    }

    this.cancelAccountAuth(id);

    const profileDir = account.profile_dir || this.prepareIsolatedProfile(account.engine, account.id);
    if (!account.profile_dir) {
      dbRepo.updateEngineAccount(id, { profile_dir: profileDir });
    }

    const baseEnv = this.buildAccountEnv(account);
    const agyBin = resolveBinary(process.env.AGY_BIN_PATH, 'agy');
    const claudeBin = resolveBinary(process.env.CLAUDE_BIN_PATH, 'claude');
    const binDirs = [path.dirname(agyBin), path.dirname(claudeBin), path.join(os.homedir(), '.local', 'bin')];
    const mergedPath = Array.from(new Set([...binDirs, ...(baseEnv.PATH || process.env.PATH || '').split(':')])).filter(Boolean).join(':');

    const env = {
      ...baseEnv,
      PATH: mergedPath,
      TERM: 'xterm-256color',
      BROWSER: 'echo',
      NO_COLOR: '1'
    };
    delete env.DISPLAY;

    // Wide PTY (240 cols) prevents long OAuth URLs from wrapping and truncating across lines
    const child = spawn('python3', [PTY_BRIDGE_PATH, '240', '32', profileDir], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: false
    });

    const session = {
      accountId: id,
      engine: account.engine,
      child,
      status: 'running', // 'running' | 'authorized' | 'exited' | 'cancelled'
      output: '',
      authUrl: null,
      startedAt: Date.now(),
      timer: null
    };

    session.timer = setTimeout(() => {
      this.cancelAccountAuth(id);
    }, AUTH_SESSION_TTL_MS);
    session.timer.unref?.();

    const handleChunk = (chunk) => {
      const cleaned = stripAnsi(chunk.toString('utf-8'));
      session.output = (session.output + cleaned).slice(-12000);
      const url = extractFirstUrl(session.output);
      if (url) {
        session.authUrl = url;
      }
      if (this.hasAccountCredentials(dbRepo.getEngineAccount(id))) {
        session.status = 'authorized';
      }
    };

    child.stdout.on('data', handleChunk);
    child.stderr.on('data', handleChunk);

    child.on('close', async () => {
      if (session.timer) {
        clearTimeout(session.timer);
        session.timer = null;
      }
      if (session.status !== 'cancelled') {
        if (this.hasAccountCredentials(dbRepo.getEngineAccount(id))) {
          session.status = 'authorized';
          await this.checkAccountStatus(id, { force: true }).catch(() => {});
        } else {
          session.status = 'exited';
        }
      }
    });

    this.authSessions.set(id, session);

    // Trigger explicit CLI login subcommand inside isolated PTY using absolute binary path
    const escapedBin = (account.engine === 'claude' ? claudeBin : agyBin).replace(/"/g, '\\"');
    const cmd =
      account.engine === 'claude'
        ? `"${escapedBin}" auth login\r`
        : `"${escapedBin}" login\r`;
    setTimeout(() => {
      if (session.status === 'running' && child.stdin.writable) {
        try {
          child.stdin.write(cmd);
        } catch {}
      }
    }, 450);

    return this.getAccountAuthStatus(id);
  }

  async getAccountAuthStatus(id) {
    const account = dbRepo.getEngineAccount(id);
    if (!account) throw new Error('Аккаунт не найден');
    const session = this.authSessions.get(id);
    const hasCreds = this.hasAccountCredentials(account);

    if (hasCreds && session && session.status === 'running') {
      session.status = 'authorized';
      await this.checkAccountStatus(id, { force: true }).catch(() => {});
    }

    return {
      accountId: id,
      active: Boolean(session && session.status === 'running'),
      status: hasCreds ? 'authorized' : session?.status || 'idle',
      authUrl: session?.authUrl || null,
      output: session?.output || '',
      manualCommand: this.getManualAuthCommand(account)
    };
  }

  sendAccountAuthInput(id, input) {
    const session = this.authSessions.get(id);
    if (!session || session.status !== 'running') {
      throw new Error('Активная сессия авторизации не найдена');
    }
    if (session.child?.stdin?.writable) {
      session.child.stdin.write(String(input ?? ''));
    }
    return { success: true };
  }

  cancelAccountAuth(id) {
    const session = this.authSessions.get(id);
    if (!session) return false;
    session.status = 'cancelled';
    if (session.timer) {
      clearTimeout(session.timer);
      session.timer = null;
    }
    try {
      session.child?.kill('SIGTERM');
    } catch {}
    this.authSessions.delete(id);
    return true;
  }
}

export const accountManager = new AccountManager();
