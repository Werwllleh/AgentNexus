import './envLoader.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, dbRepo } from './db.js';
import { hydrateUser, normalizeTelegramUsername, serializeUserForClient } from './rbac.js';
import { logSecurityIncident } from './guardrails.js';
import { telegramBot } from './telegramBot.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const AUTH_FILE = path.resolve(__dirname, '../data/auth.json');
const ENV_FILE = path.resolve(__dirname, '../../.env');

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days sliding session
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const OTP_COOLDOWN_MS = 45 * 1000; // 45 sec between code sends
const OTP_MAX_ATTEMPTS = 5;

// In-memory brute force tracker: ip -> { count, lockedUntil }
const loginAttempts = new Map();

// Initialize sessions table in SQLite
db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    ip TEXT,
    user_agent TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
`);

try {
  db.exec('ALTER TABLE sessions ADD COLUMN last_active_at INTEGER');
} catch {}

// Clean expired sessions & OTPs
export function cleanExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  dbRepo.cleanExpiredOtps();
}
cleanExpiredSessions();

// Hash password with scrypt
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return { salt, hash };
}

// Constant-time verify password
export function verifyPassword(password, salt, storedHash) {
  try {
    const computedHash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
    const computedBuf = Buffer.from(computedHash, 'hex');
    const storedBuf = Buffer.from(storedHash, 'hex');
    if (computedBuf.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(computedBuf, storedBuf);
  } catch {
    return false;
  }
}

// Hash OTP code with SHA-256 + salt
function hashOtpCode(code, salt) {
  return crypto.createHmac('sha256', salt).update(String(code)).digest('hex');
}

function verifyOtpHash(code, salt, storedHash) {
  try {
    const computed = hashOtpCode(code, salt);
    const a = Buffer.from(computed, 'hex');
    const b = Buffer.from(storedHash, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

// Read credentials from .env
function loadEnvCredentials() {
  if (!fs.existsSync(ENV_FILE)) return null;
  try {
    const lines = fs.readFileSync(ENV_FILE, 'utf-8').split('\n');
    const creds = {};
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx !== -1) {
        const k = trimmed.slice(0, eqIdx).trim();
        const v = trimmed.slice(eqIdx + 1).trim();
        creds[k] = v;
      }
    }
    const login = creds.USER_LOGIN || creds.APP_LOGIN;
    const password = creds.USER_PASSWORD || creds.APP_PASSWORD;
    if (login && password) {
      return { login, password };
    }
  } catch (err) {
    console.error('Failed to read .env credentials:', err.message);
  }
  return null;
}

// Initialize master credentials & ensure superadmin user row exists in SQLite
export function initAuth() {
  const envCreds = loadEnvCredentials();
  dbRepo.upsertSuperAdmin({
    displayName: 'Суперадмин',
    loginName: envCreds?.login || 'admin'
  });

  // Migrate any legacy sessions whose user_id matched env login instead of 'superadmin'
  if (envCreds?.login && envCreds.login !== 'superadmin') {
    try {
      db.prepare("UPDATE sessions SET user_id = 'superadmin' WHERE user_id = ?").run(envCreds.login);
    } catch {}
  }

  if (envCreds) {
    return;
  }

  if (fs.existsSync(AUTH_FILE)) {
    try {
      const data = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf-8'));
      if (data.hash && data.salt) {
        return;
      }
    } catch { /* proceed to re-init */ }
  }

  const defaultPassword = crypto.randomBytes(9).toString('base64url');
  setPassword(defaultPassword);
  console.log(' [SECURITY] Master Credentials initialized');
}

export function setPassword(newPassword) {
  if (!newPassword || newPassword.length < 6) {
    throw new Error('Password must be at least 6 characters long');
  }
  const { salt, hash } = hashPassword(newPassword);
  const data = {
    salt,
    hash,
    updatedAt: Date.now()
  };
  fs.writeFileSync(AUTH_FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
}

export function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || req.ip || 'unknown';
}

function checkIpLockout(ip, identifier = 'anonymous') {
  const now = Date.now();
  const attemptInfo = loginAttempts.get(ip) || { count: 0, lockedUntil: 0 };
  if (attemptInfo.lockedUntil > now) {
    const minutesLeft = Math.ceil((attemptInfo.lockedUntil - now) / 60000);
    logSecurityIncident({
      ip,
      userId: identifier,
      prompt: 'Blocked login attempt during active lockout',
      category: 'brute_force_lockout',
      reason: `Превышено количество попыток входа. Блокировка еще ${minutesLeft} мин.`
    });
    return {
      locked: true,
      error: `Слишком много неверных попыток. Доступ заблокирован на ${minutesLeft} мин.`
    };
  }
  return { locked: false, attemptInfo };
}

function recordFailedIpAttempt(ip, identifier = 'anonymous') {
  const now = Date.now();
  const attemptInfo = loginAttempts.get(ip) || { count: 0, lockedUntil: 0 };
  attemptInfo.count += 1;
  if (attemptInfo.count >= MAX_FAILED_ATTEMPTS) {
    attemptInfo.lockedUntil = now + LOCKOUT_DURATION_MS;
    logSecurityIncident({
      ip,
      userId: identifier,
      prompt: `Failed login attempt #${attemptInfo.count}`,
      category: 'brute_force_detected',
      reason: 'Превышен лимит 5 неверных попыток. IP заблокирован на 15 минут'
    });
    telegramBot.sendSuperAdminAlert(
      'Обнаружен брутфорс входа',
      `IP <code>${ip}</code> заблокирован на 15 мин. после ${attemptInfo.count} неудачных попыток (аккаунт: <code>${identifier}</code>).`
    ).catch(() => {});
    loginAttempts.set(ip, attemptInfo);
    return {
      locked: true,
      attemptsRemaining: 0
    };
  }
  loginAttempts.set(ip, attemptInfo);
  return {
    locked: false,
    attemptsRemaining: MAX_FAILED_ATTEMPTS - attemptInfo.count
  };
}

const MAX_SESSIONS_PER_USER = 15;

function createSessionForUser(userId, ip, userAgent) {
  const now = Date.now();
  const cleanIp = ip || '';
  const cleanUa = userAgent || '';

  // Deduplicate previous sessions from the exact same device (user + ip + user_agent)
  try {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND ip = ? AND user_agent = ?')
      .run(userId, cleanIp, cleanUa);
  } catch {}

  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = now + SESSION_TTL_MS;

  db.prepare(`
    INSERT INTO sessions (token, user_id, created_at, expires_at, ip, user_agent, last_active_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(token, userId, now, expiresAt, cleanIp, cleanUa, now);

  // Cap active sessions per user (prune oldest excess sessions)
  try {
    db.prepare(`
      DELETE FROM sessions
      WHERE user_id = ? AND token NOT IN (
        SELECT token FROM sessions
        WHERE user_id = ?
        ORDER BY COALESCE(last_active_at, created_at) DESC
        LIMIT ?
      )
    `).run(userId, userId, MAX_SESSIONS_PER_USER);
  } catch {}

  dbRepo.updateUser(userId, { last_login_at: now });

  return { token, expiresAt };
}

// SuperAdmin Password Login
export function attemptLogin(loginInput, passwordInput, ip, userAgent) {
  cleanExpiredSessions();

  const loginStr = (loginInput || '').trim();
  const passStr = passwordInput || '';

  const lock = checkIpLockout(ip, loginStr || 'anonymous');
  if (lock.locked) {
    return { success: false, locked: true, error: lock.error };
  }

  const envCreds = loadEnvCredentials();
  let isValid = false;

  if (envCreds) {
    const loginMatches = loginStr === envCreds.login;
    const passBuf = Buffer.from(passStr);
    const expBuf = Buffer.from(envCreds.password);
    const passMatches = passBuf.length === expBuf.length && crypto.timingSafeEqual(passBuf, expBuf);
    isValid = loginMatches && passMatches;
  } else if (fs.existsSync(AUTH_FILE)) {
    const authData = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf-8'));
    isValid = (loginStr === 'admin') && verifyPassword(passStr, authData.salt, authData.hash);
  }

  if (!isValid) {
    const fail = recordFailedIpAttempt(ip, loginStr || 'anonymous');
    return {
      success: false,
      locked: fail.locked,
      attemptsRemaining: fail.attemptsRemaining,
      error: fail.locked
        ? 'Неверный логин или пароль. Доступ заблокирован на 15 минут.'
        : `Неверный логин или пароль. Осталось попыток: ${fail.attemptsRemaining}`
    };
  }

  loginAttempts.delete(ip);

  const superAdminRow = dbRepo.upsertSuperAdmin({ displayName: 'Суперадмин', loginName: loginStr });
  const hydrated = hydrateUser(superAdminRow);
  const { token, expiresAt } = createSessionForUser(hydrated.id, ip, userAgent);

  return {
    success: true,
    token,
    expiresAt,
    user: serializeUserForClient(hydrated)
  };
}

// Telegram OTP Step 1: Request Code
export async function requestTelegramOtp(usernameInput, ip, userAgent) {
  cleanExpiredSessions();

  const cleanUsername = normalizeTelegramUsername(usernameInput);
  if (!cleanUsername || !/^[a-z0-9_]{3,32}$/.test(cleanUsername)) {
    return { success: false, statusCode: 400, error: 'Введите корректный Telegram @username' };
  }

  const lock = checkIpLockout(ip, `@${cleanUsername}`);
  if (lock.locked) {
    return { success: false, statusCode: 429, locked: true, error: lock.error };
  }

  if (!telegramBot.isConfigured()) {
    return { success: false, statusCode: 503, error: 'Telegram-бот не настроен на сервере' };
  }

  const row = dbRepo.getUserByTelegramUsername(cleanUsername);
  if (!row) {
    recordFailedIpAttempt(ip, `@${cleanUsername}`);
    return {
      success: false,
      statusCode: 404,
      error: 'Пользователь с таким @username не приглашён. Обратитесь к администратору.'
    };
  }

  const user = hydrateUser(row);
  if (user.status === 'blocked') {
    return { success: false, statusCode: 403, error: 'Ваша учётная запись заблокирована администратором.' };
  }
  if (user.status === 'expired') {
    return { success: false, statusCode: 403, error: 'Срок действия вашего доступа истёк. Обратитесь к администратору.' };
  }

  const botInfo = telegramBot.getBotInfo();
  if (user.status === 'invited' || !user.telegramChatId) {
    return {
      success: false,
      statusCode: 409,
      needsBotStart: true,
      botUsername: botInfo.username,
      error: botInfo.username
        ? `Сначала откройте бота @${botInfo.username} и нажмите Start, чтобы активировать приглашение.`
        : 'Сначала активируйте приглашение в Telegram-боте (нажмите Start).'
    };
  }

  // Cooldown check
  const lastCreated = dbRepo.getLastOtpCreatedAt(user.id);
  const elapsed = Date.now() - lastCreated;
  if (lastCreated && elapsed < OTP_COOLDOWN_MS) {
    const waitSec = Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000);
    return {
      success: false,
      statusCode: 429,
      retryAfterSec: waitSec,
      error: `Код уже отправлен. Повторная отправка доступна через ${waitSec} сек.`
    };
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString('hex');
  const codeHash = hashOtpCode(code, salt);
  const otpId = crypto.randomUUID();
  const expiresAt = Date.now() + OTP_TTL_MS;

  dbRepo.createOtpCode({
    id: otpId,
    userId: user.id,
    codeHash,
    salt,
    ip,
    userAgent,
    expiresAt
  });

  try {
    await telegramBot.sendOtpCode(user, code, { ip, userAgent, otpId });
  } catch (err) {
    dbRepo.consumeOtp(otpId);
    return {
      success: false,
      statusCode: 502,
      error: err.message || 'Не удалось отправить код в Telegram'
    };
  }

  return {
    success: true,
    expiresInSec: Math.round(OTP_TTL_MS / 1000),
    cooldownSec: Math.round(OTP_COOLDOWN_MS / 1000),
    botUsername: botInfo.username,
    message: `Код подтверждения отправлен в Telegram (@${botInfo.username || 'бот'})`
  };
}

// Telegram OTP Step 2: Verify Code
export function verifyTelegramOtp(usernameInput, codeInput, ip, userAgent) {
  cleanExpiredSessions();

  const cleanUsername = normalizeTelegramUsername(usernameInput);
  const cleanCode = String(codeInput || '').replace(/\s+/g, '').trim();

  if (!cleanUsername || !/^\d{6}$/.test(cleanCode)) {
    return { success: false, statusCode: 400, error: 'Введите @username и 6-значный код из Telegram' };
  }

  const lock = checkIpLockout(ip, `@${cleanUsername}`);
  if (lock.locked) {
    return { success: false, statusCode: 429, locked: true, error: lock.error };
  }

  const row = dbRepo.getUserByTelegramUsername(cleanUsername);
  if (!row) {
    recordFailedIpAttempt(ip, `@${cleanUsername}`);
    return { success: false, statusCode: 401, error: 'Неверный код или пользователь не найден' };
  }

  const user = hydrateUser(row);
  if (user.status !== 'active') {
    return { success: false, statusCode: 403, error: 'Доступ пользователя неактивен или истёк' };
  }

  const otp = dbRepo.getLatestActiveOtp(user.id);
  if (!otp) {
    recordFailedIpAttempt(ip, user.id);
    return { success: false, statusCode: 401, error: 'Код истёк или не запрашивался. Запросите новый код.' };
  }

  if (otp.attempts >= OTP_MAX_ATTEMPTS) {
    dbRepo.consumeOtp(otp.id);
    recordFailedIpAttempt(ip, user.id);
    return { success: false, statusCode: 429, error: 'Превышено число попыток ввода кода. Запросите новый.' };
  }

  const matched = verifyOtpHash(cleanCode, otp.salt, otp.code_hash);
  if (!matched) {
    dbRepo.incrementOtpAttempts(otp.id);
    const fail = recordFailedIpAttempt(ip, user.id);
    const left = Math.max(0, OTP_MAX_ATTEMPTS - (otp.attempts + 1));
    if (left === 0) {
      dbRepo.consumeOtp(otp.id);
    }
    return {
      success: false,
      statusCode: fail.locked ? 429 : 401,
      locked: fail.locked,
      error: fail.locked
        ? 'Слишком много неверных попыток. Доступ заблокирован на 15 минут.'
        : `Неверный код подтверждения. Осталось попыток: ${left}`
    };
  }

  // Valid OTP!
  dbRepo.consumeOtp(otp.id);
  loginAttempts.delete(ip);

  const { token, expiresAt } = createSessionForUser(user.id, ip, userAgent);

  return {
    success: true,
    token,
    expiresAt,
    user: serializeUserForClient(user)
  };
}

export function validateSession(token, autoExtend = true) {
  if (!token || typeof token !== 'string') return null;
  const session = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!session) return null;

  const now = Date.now();
  if (session.expires_at < now) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  // Resolve user from users table (with legacy fallback for old admin login sessions)
  let userRow = dbRepo.getUserById(session.user_id);
  if (!userRow) {
    const envCreds = loadEnvCredentials();
    if (session.user_id === 'admin' || (envCreds && session.user_id === envCreds.login)) {
      userRow = dbRepo.getSuperAdmin();
      if (userRow) {
        try {
          db.prepare('UPDATE sessions SET user_id = ? WHERE token = ?').run(userRow.id, token);
          session.user_id = userRow.id;
        } catch {}
      }
    }
  }

  if (!userRow) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  const hydrated = hydrateUser(userRow);
  if (!hydrated || hydrated.status !== 'active') {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  // Sliding session renewal & last_active_at heartbeat (throttled to every 60s)
  let wasRefreshed = false;
  if (autoExtend && session.expires_at - now < 28 * 24 * 60 * 60 * 1000) {
    const newExpires = now + SESSION_TTL_MS;
    try {
      db.prepare('UPDATE sessions SET expires_at = ?, last_active_at = ? WHERE token = ?').run(newExpires, now, token);
      session.expires_at = newExpires;
      wasRefreshed = true;
    } catch (e) {
      console.warn('Failed to update session expiration:', e.message);
    }
  } else if (!session.last_active_at || now - session.last_active_at > 60_000) {
    try {
      db.prepare('UPDATE sessions SET last_active_at = ? WHERE token = ?').run(now, token);
    } catch {}
  }

  return {
    ...hydrated,
    userId: hydrated.id,
    token: session.token,
    expiresAt: session.expires_at,
    wasRefreshed
  };
}

export function refreshSession(token) {
  const valid = validateSession(token, false);
  if (!valid) return null;

  const now = Date.now();
  const newExpires = now + SESSION_TTL_MS;
  db.prepare('UPDATE sessions SET expires_at = ?, last_active_at = ? WHERE token = ?').run(newExpires, now, token);

  return {
    success: true,
    userId: valid.userId,
    token: valid.token,
    expiresAt: newExpires
  };
}

export function revokeSession(token) {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

export function revokeUserSessions(userId) {
  if (!userId) return 0;
  const res = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  return res.changes || 0;
}

export function revokeOtherUserSessions(userId, keepToken) {
  if (!userId || !keepToken) return 0;
  const res = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(userId, keepToken);
  return res.changes || 0;
}

export function revokeSessionByPrefix(tokenPrefix, restrictToUserId = null) {
  if (!tokenPrefix || tokenPrefix.length < 8) return false;
  const rows = restrictToUserId
    ? db.prepare('SELECT token FROM sessions WHERE user_id = ?').all(restrictToUserId)
    : db.prepare('SELECT token FROM sessions').all();
  const match = rows.find((r) => r.token.startsWith(tokenPrefix));
  if (!match) return false;
  db.prepare('DELETE FROM sessions WHERE token = ?').run(match.token);
  return true;
}

export function listActiveSessions({ userId = null, currentToken = null } = {}) {
  cleanExpiredSessions();
  const rows = userId
    ? db.prepare(`
        SELECT s.*, u.display_name, u.telegram_username, u.role
        FROM sessions s
        LEFT JOIN users u ON u.id = s.user_id
        WHERE s.user_id = ?
        ORDER BY COALESCE(s.last_active_at, s.created_at) DESC
      `).all(userId)
    : db.prepare(`
        SELECT s.*, u.display_name, u.telegram_username, u.role
        FROM sessions s
        LEFT JOIN users u ON u.id = s.user_id
        ORDER BY COALESCE(s.last_active_at, s.created_at) DESC
      `).all();

  return rows.map((r) => ({
    sessionId: r.token.slice(0, 12),
    userId: r.user_id,
    displayName: r.display_name || r.user_id,
    telegramUsername: r.telegram_username || null,
    role: r.role || 'member',
    ip: r.ip || 'unknown',
    userAgent: r.user_agent || '',
    createdAt: r.created_at,
    lastActiveAt: r.last_active_at || r.created_at,
    expiresAt: r.expires_at,
    isCurrent: currentToken ? r.token === currentToken : false
  }));
}

export function extractTokenFromRequest(req) {
  let token = null;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  }

  if (!token && req.headers.cookie) {
    const cookies = Object.fromEntries(
      req.headers.cookie.split(';').map((c) => {
        const [k, ...v] = c.trim().split('=');
        return [k, decodeURIComponent(v.join('='))];
      })
    );
    token = cookies['pm_session'];
  }

  if (!token && req.query?.token) {
    token = String(req.query.token);
  }

  return token;
}

// Express Auth Middleware
export function requireAuth(req, res, next) {
  if (req.method === 'OPTIONS') return next();

  const token = extractTokenFromRequest(req);
  const session = validateSession(token, true);
  if (!session) {
    return res.status(401).json({
      error: 'Требуется авторизация',
      code: 'UNAUTHORIZED'
    });
  }

  if (session.wasRefreshed) {
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie('pm_session', session.token, {
      httpOnly: true,
      secure: isHttps,
      sameSite: 'lax',
      maxAge: SESSION_TTL_MS
    });
  }

  req.user = session;
  next();
}
