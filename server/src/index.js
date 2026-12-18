import './envLoader.js';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import util from 'node:util';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { WebSocketServer } from 'ws';
import {
  scanProjects,
  getProjectById,
  addRemoteFolderAsProject,
  deleteRemoteProjectById,
  CHAT_PROJECT_ID
} from './projectManager.js';
import { remoteServerManager } from './remoteServerManager.js';
import { dbRepo } from './db.js';
import { getAllJokes, startJokesScheduler } from './jokesManager.js';
import { syncAgyTranscripts } from './tokenStatsManager.js';
import {
  initAuth,
  attemptLogin,
  requestTelegramOtp,
  verifyTelegramOtp,
  requireAuth,
  validateSession,
  refreshSession,
  revokeSession,
  extractTokenFromRequest,
  getClientIp
} from './auth.js';
import {
  canAccessProject,
  canAccessConversation,
  filterEnginesForUser,
  validateModelAccess,
  validateOrchestratorSubModels,
  isPathAllowedForUser,
  isReadOnlyProjectUser,
  requireSuperAdmin,
  serializeUserForClient
} from './rbac.js';
import { telegramBot } from './telegramBot.js';
import { createAdminRouter, createProfileRouter } from './adminRoutes.js';
import { createGatewayPublicRouter } from './apiGateway.js';
import {
  setWss,
  broadcast,
  getActiveSession,
  isConversationBusy,
  startTurn,
  stopSession,
  getAllActiveSessionIds,
  getSessionLimits,
  enqueueTurn,
  getQueuedTurns,
  removeQueuedTurn,
  moveQueuedTurn,
  clearQueuedTurns,
  runNextQueuedTurn
} from './sessionManager.js';
import { engineRegistry } from './engines/engineRegistry.js';
import { accountManager } from './accountManager.js';
import {
  browseDirectory,
  readFileContent,
  writeFileSafely,
  createEntrySafely,
  renameEntrySafely,
  searchProjectFiles,
  grepProjectCode,
  getGitFileDiff,
  gitCheckoutFile,
  getMimeType,
  isSafePath,
  uploadFileToDirectory,
  moveEntrySafely,
  deleteFileSafely,
  getGitStatus,
  addFolderAsProject,
  gitCommit,
  gitPush,
  gitDiscard
} from './fileExplorer.js';
import { listPm2Processes, getPm2Logs, restartPm2Process } from './pm2Manager.js';
import { transcribeVoiceAudio } from './voiceTranscriber.js';
import { versionManager } from './versionManager.js';
import { worktreeManager } from './worktreeManager.js';
import { terminalManager } from './terminalManager.js';
import { detectProjectMismatch } from './projectScopeGuard.js';
import { verifyQuestionCardRerank, rerankProjectMismatch } from './uxReranker.js';
import {
  getListeningDevPorts,
  handlePreviewProxy,
  getRemoteListeningDevPorts,
  handleRemotePreviewProxy
} from './devPreview.js';
import { getSystemMetrics, formatBytes, formatUptime } from './systemMetrics.js';
import { exportToPptx, exportToDocx, exportToXlsx } from './documentExporter.js';
import { listTerminalSessions, importTerminalSession } from './cliSessionImporter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize authentication on boot
initAuth();

// Clean up any stale active sessions on server start ONLY on the primary instance
// (prevents temporary test servers on non-default ports from marking live production sessions as stopped!)
const isPrimaryPort = Number(process.env.PORT || 3050) === 3050;
if (isPrimaryPort && process.env.SKIP_ORPHAN_CLEANUP !== '1') {
  dbRepo.cleanupOrphanedSessions();
}
accountManager.ensureDefaultAccounts();

// Start Telegram bot (non-blocking)
telegramBot.init().catch((err) => {
  console.warn('[TelegramBot] Boot warning:', err.message);
});

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

setWss(wss);

const PUBLIC_DIR = path.resolve(__dirname, '../public');
const PUBLIC_INDEX_PATH = path.join(PUBLIC_DIR, 'index.html');
const SERVER_BOOT_ID = crypto.randomUUID().slice(0, 12);

function computeClientBuildId() {
  try {
    if (!fs.existsSync(PUBLIC_INDEX_PATH)) return null;
    const html = fs.readFileSync(PUBLIC_INDEX_PATH);
    const stat = fs.statSync(PUBLIC_INDEX_PATH);
    const hash = crypto.createHash('sha256').update(html).digest('hex').slice(0, 16);
    return `${hash}-${Math.round(stat.mtimeMs)}`;
  } catch {
    return null;
  }
}

let currentClientBuildId = computeClientBuildId() || SERVER_BOOT_ID;

function broadcastClientBuildInfo(updatedAt = null) {
  const payload = JSON.stringify({
    type: 'client_build_info',
    buildId: currentClientBuildId,
    bootId: SERVER_BOOT_ID,
    ...(updatedAt ? { updatedAt } : {})
  });
  for (const client of wss.clients) {
    if (client.readyState === 1 && client.authenticated) {
      client.send(payload);
    }
  }
}

if (fs.existsSync(PUBLIC_DIR)) {
  let buildWatchTimer = null;
  try {
    const watcher = fs.watch(PUBLIC_DIR, (_eventType, filename) => {
      if (filename && filename !== 'index.html') return;
      if (buildWatchTimer) clearTimeout(buildWatchTimer);
      buildWatchTimer = setTimeout(() => {
        buildWatchTimer = null;
        const nextBuildId = computeClientBuildId();
        if (nextBuildId && nextBuildId !== currentClientBuildId) {
          currentClientBuildId = nextBuildId;
          console.log(`[BuildWatch] Client bundle updated (${currentClientBuildId}) — notifying connected tabs`);
          broadcastClientBuildInfo(Date.now());
        }
      }, 400);
      buildWatchTimer.unref?.();
    });
    watcher.unref?.();
  } catch (err) {
    console.warn('[BuildWatch] Failed to watch public dir:', err.message);
  }
}

// Security Headers Middleware
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!req.path.startsWith('/api/preview-proxy')) {
    res.setHeader('X-Frame-Options', 'DENY');
  }
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '50mb' }));

// Public Health & Auth Endpoints
app.get('/api/health', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    status: 'ok',
    app: 'AgentNexus',
    version: versionManager.getPackageVersion(),
    buildId: currentClientBuildId,
    bootId: SERVER_BOOT_ID,
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString()
  });
});

app.post('/api/auth/login', (req, res) => {
  const { login, password } = req.body || {};
  if (!login || !password) {
    return res.status(400).json({ error: 'Логин и пароль обязательны' });
  }

  const ip = getClientIp(req);
  const userAgent = req.headers['user-agent'] || '';

  const result = attemptLogin(login, password, ip, userAgent);
  if (!result.success) {
    const statusCode = result.locked ? 429 : 401;
    return res.status(statusCode).json({ error: result.error });
  }

  // Set secure cookie
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie('pm_session', result.token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax',
    maxAge: 30 * 24 * 60 * 60 * 1000
  });

  res.json({
    success: true,
    token: result.token,
    user: result.user
  });
});

// Public Telegram bot status for LoginView
app.get('/api/auth/telegram/bot-info', (req, res) => {
  const info = telegramBot.getBotInfo();
  res.json({
    configured: info.configured,
    username: info.username,
    firstName: info.firstName
  });
});

// Telegram OTP Step 1: Request 6-digit code via @agentnexus_helper_bot
app.post('/api/auth/telegram/request-code', async (req, res) => {
  const { username } = req.body || {};
  const ip = getClientIp(req);
  const userAgent = req.headers['user-agent'] || '';

  const result = await requestTelegramOtp(username, ip, userAgent);
  if (!result.success) {
    return res.status(result.statusCode || 400).json({
      error: result.error,
      needsBotStart: result.needsBotStart || false,
      botUsername: result.botUsername || null,
      retryAfterSec: result.retryAfterSec || null
    });
  }

  res.json(result);
});

// Telegram OTP Step 2: Verify 6-digit code and create session
app.post('/api/auth/telegram/verify-code', (req, res) => {
  const { username, code } = req.body || {};
  const ip = getClientIp(req);
  const userAgent = req.headers['user-agent'] || '';

  const result = verifyTelegramOtp(username, code, ip, userAgent);
  if (!result.success) {
    return res.status(result.statusCode || 401).json({ error: result.error });
  }

  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie('pm_session', result.token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax',
    maxAge: 30 * 24 * 60 * 60 * 1000
  });

  res.json({
    success: true,
    token: result.token,
    user: result.user
  });
});

app.get('/api/auth/me', (req, res) => {
  const token = extractTokenFromRequest(req);
  const session = validateSession(token);
  if (!session) {
    return res.json({ authenticated: false, botInfo: telegramBot.getBotInfo() });
  }

  res.json({
    authenticated: true,
    user: serializeUserForClient(session),
    usage: dbRepo.getUserUsageCounts(session.id),
    botInfo: telegramBot.getBotInfo()
  });
});

app.post('/api/auth/logout', (req, res) => {
  const token = extractTokenFromRequest(req);
  if (token) {
    revokeSession(token);
  }
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.clearCookie('pm_session', {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax',
    path: '/'
  });
  res.json({ success: true });
});

app.post('/api/auth/refresh', requireAuth, (req, res) => {
  const result = refreshSession(req.user.token);
  if (!result) {
    return res.status(401).json({ error: 'Сессия недействительна' });
  }

  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie('pm_session', result.token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax',
    maxAge: 30 * 24 * 60 * 60 * 1000 // 30 days
  });

  res.json({
    success: true,
    expiresAt: result.expiresAt
  });
});

// Chat Uploads Directory
const CHAT_UPLOADS_DIR = path.resolve(__dirname, '../data/chats/uploads');

// Public OpenAI-compatible AI Gateway (/api/v1/*) authenticated by per-project Bearer anx_... keys
app.use('/api/v1', createGatewayPublicRouter());

// All routes below require valid authentication
app.use('/api', requireAuth);

// Mount User Profile & SuperAdmin Panel APIs
app.use('/api/profile', createProfileRouter());
app.use('/api/admin', createAdminRouter());

// Authenticated & ownership-checked chat uploads serving (for <img> and <a> with HttpOnly cookie)
app.get('/api/chats/uploads/:filename', (req, res) => {
  try {
    const filename = path.basename(req.params.filename);
    const filePath = path.join(CHAT_UPLOADS_DIR, filename);

    if (!fs.existsSync(filePath)) {
      return res.status(404).send('Файл не найден');
    }

    // Ownership check for non-superadmin users
    if (!req.user.isSuperAdmin) {
      const record = dbRepo.getChatUpload(filename);
      if (!record || record.owner_user_id !== req.user.id) {
        return res.status(403).send('Доступ к файлу запрещён');
      }
    }

    if (req.query.download) {
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
    }

    const ext = path.extname(filename).toLowerCase();
    const mimeTypes = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.mp4': 'video/mp4',
      '.m4v': 'video/mp4',
      '.webm': 'video/webm',
      '.mov': 'video/quicktime',
      '.ogv': 'video/ogg',
      '.pdf': 'application/pdf',
      '.txt': 'text/plain; charset=utf-8',
      '.json': 'application/json',
      '.py': 'text/plain; charset=utf-8',
      '.js': 'text/javascript',
      '.ts': 'text/plain; charset=utf-8',
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css'
    };
    if (mimeTypes[ext]) {
      res.setHeader('Content-Type', mimeTypes[ext]);
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (ext === '.svg' || ext === '.html' || ext === '.htm' || ext === '.xml') {
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
    }

    res.sendFile(filePath);
  } catch (err) {
    console.error('Error serving chat upload:', err);
    res.status(500).send(err.message);
  }
});

// Personal sandbox files generated by AI in chat_only mode (strictly isolated per authenticated user!)
const CHAT_USER_FILES_ROOT = path.resolve(__dirname, '../data/chats/users');
app.get('/api/chats/user-files/:filename', (req, res) => {
  try {
    const filename = path.basename(req.params.filename);
    const safeUserId = String(req.user.id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!safeUserId) return res.status(403).send('Доступ запрещён');

    const userDir = path.join(CHAT_USER_FILES_ROOT, safeUserId);
    const filePath = path.join(userDir, filename);

    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return res.status(404).send('Файл не найден');
    }

    const ext = path.extname(filename).toLowerCase();
    // Always force attachment download for active web formats (.html/.htm/.svg) to prevent same-origin XSS!
    const forceAttachment = ['.html', '.htm', '.svg'].includes(ext) || Boolean(req.query.download);
    if (forceAttachment) {
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
    }

    const mimeTypes = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.mp4': 'video/mp4',
      '.m4v': 'video/mp4',
      '.webm': 'video/webm',
      '.mov': 'video/quicktime',
      '.ogv': 'video/ogg',
      '.pdf': 'application/pdf',
      '.txt': 'text/plain; charset=utf-8',
      '.md': 'text/markdown; charset=utf-8',
      '.csv': 'text/csv; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.html': 'text/html; charset=utf-8',
      '.htm': 'text/html; charset=utf-8',
      '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    };
    if (mimeTypes[ext]) {
      res.setHeader('Content-Type', mimeTypes[ext]);
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (ext === '.svg' || ext === '.html' || ext === '.htm' || ext === '.xml') {
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
    }

    res.sendFile(filePath);
  } catch (err) {
    console.error('Error serving user sandbox file:', err);
    res.status(500).send(err.message);
  }
});

// Save edits to a personal sandbox document from DocumentStudioModal (strictly isolated per user!)
const EDITABLE_SANDBOX_EXTS = new Set(['.json', '.md', '.markdown', '.txt', '.csv', '.html', '.htm', '.xml', '.svg']);
app.put('/api/chats/user-files/:filename', requireAuth, (req, res) => {
  try {
    const filename = path.basename(req.params.filename);
    const safeUserId = String(req.user.id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!safeUserId || !filename) return res.status(403).json({ error: 'Доступ запрещён' });

    const ext = path.extname(filename).toLowerCase();
    if (!EDITABLE_SANDBOX_EXTS.has(ext)) {
      return res.status(400).json({ error: `Редактирование формата ${ext} не поддерживается` });
    }

    const content = req.body?.content;
    if (typeof content !== 'string') {
      return res.status(400).json({ error: 'Поле content обязательно' });
    }
    if (Buffer.byteLength(content, 'utf-8') > 5 * 1024 * 1024) {
      return res.status(413).json({ error: 'Файл превышает лимит 5 МБ' });
    }

    const userDir = path.join(CHAT_USER_FILES_ROOT, safeUserId);
    fs.mkdirSync(userDir, { recursive: true });
    const filePath = path.join(userDir, filename);
    fs.writeFileSync(filePath, content, 'utf-8');
    res.json({ success: true, filename, size: Buffer.byteLength(content, 'utf-8') });
  } catch (err) {
    console.error('Error saving user sandbox file:', err);
    res.status(500).json({ error: err.message });
  }
});

// Export a personal sandbox file on the fly to real .pptx / .docx / .xlsx
app.get('/api/chats/user-files/:filename/export', requireAuth, async (req, res) => {
  try {
    const filename = path.basename(req.params.filename);
    const safeUserId = String(req.user.id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!safeUserId || !filename) return res.status(403).send('Доступ запрещён');

    const userDir = path.join(CHAT_USER_FILES_ROOT, safeUserId);
    const filePath = path.join(userDir, filename);
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return res.status(404).send('Файл не найден');
    }

    const format = String(req.query.format || '').toLowerCase();
    const rawContent = fs.readFileSync(filePath, 'utf-8');
    const stem = filename
      .replace(/\.(?:slides|deck|sheet|doc)\.json$/i, '')
      .replace(/\.[^.]+$/, '') || 'document';

    if (format === 'pptx') {
      const buf = await exportToPptx(rawContent, filename);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(`${stem}.pptx`)}"`);
      return res.send(buf);
    }
    if (format === 'docx') {
      const buf = await exportToDocx(rawContent, filename);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(`${stem}.docx`)}"`);
      return res.send(buf);
    }
    if (format === 'xlsx') {
      const buf = exportToXlsx(rawContent, filename);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(`${stem}.xlsx`)}"`);
      return res.send(buf);
    }

    return res.status(400).json({ error: 'Поддерживаемые форматы экспорта: pptx, docx, xlsx' });
  } catch (err) {
    console.error('Error exporting user sandbox file:', err);
    res.status(500).send(err.message);
  }
});

// Helper: returns allowed filesystem roots for the current user scoped to a serverId ('local' or remote UUID)
function getAllowedProjectPathsForUser(user, serverId = 'local') {
  if (!user) return [];
  const targetServer = serverId || 'local';
  const all = scanProjects().filter((p) => (p.serverId || 'local') === targetServer);
  if (user.isSuperAdmin || user.accessScope === 'all_projects') {
    return all.map((p) => p.path);
  }
  if (user.accessScope === 'selected_projects') {
    return all.filter((p) => user.allowedProjects.includes(p.id)).map((p) => p.path);
  }
  return [];
}

function isRemotePathWithinRoots(targetPath, allowedRoots) {
  if (!targetPath || !Array.isArray(allowedRoots) || allowedRoots.length === 0) return false;
  const normTarget = path.posix.resolve(String(targetPath));
  return allowedRoots.some((r) => {
    const normRoot = path.posix.resolve(String(r));
    return normTarget === normRoot || normTarget.startsWith(normRoot + '/');
  });
}

function resolveRequestedServerId(req) {
  const explicit = req.query?.serverId || req.body?.serverId;
  if (explicit && String(explicit).trim() && String(explicit).trim() !== 'local') {
    return String(explicit).trim();
  }
  const projectId = req.query?.projectId || req.body?.projectId;
  if (projectId) {
    const proj = getProjectById(String(projectId));
    if (proj?.serverId && proj.serverId !== 'local') return proj.serverId;
  }
  return 'local';
}

// Accessible servers summary for project picker / remote selectors
app.get('/api/servers/accessible', requireAuth, (req, res) => {
  try {
    if (!req.user.isSuperAdmin && !req.user.canManageProjects) {
      // Members only see servers that host projects they can access
      const allowedServerIds = new Set(
        scanProjects()
          .filter((p) => p.isRemote && canAccessProject(req.user, p.id))
          .map((p) => p.serverId)
      );
      const list = remoteServerManager
        .listServers()
        .filter((s) => allowedServerIds.has(s.id) && !s.isRevoked)
        .map((s) => ({
          id: s.id,
          name: s.name,
          host: s.host,
          devkitStatus: s.devkitStatus,
          remoteAppsDir: s.remoteAppsDir,
          allowPty: s.allowPty,
          isRevoked: s.isRevoked
        }));
      return res.json({ servers: list });
    }
    const list = remoteServerManager
      .listServers()
      .filter((s) => !s.isRevoked)
      .map((s) => ({
        id: s.id,
        name: s.name,
        host: s.host,
        devkitStatus: s.devkitStatus,
        remoteAppsDir: s.remoteAppsDir,
        allowPty: s.allowPty,
        isRevoked: s.isRevoked
      }));
    res.json({ servers: list });
  } catch (err) {
    res.status(500).json({ error: err.message, servers: [] });
  }
});

// Protected API Routes
app.get('/api/projects', (req, res) => {
  try {
    const projects = scanProjects().filter((p) => canAccessProject(req.user, p.id));
    res.json(projects);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id', (req, res) => {
  if (!canAccessProject(req.user, req.params.id)) {
    return res.status(403).json({ error: 'Нет доступа к этому проекту' });
  }
  const project = getProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found' });
  // AI Chat (chat-general) conversations are strictly private to each user (including SuperAdmin!)
  if (req.params.id === CHAT_PROJECT_ID && Array.isArray(project.conversations)) {
    project.conversations = project.conversations.filter((c) => c.owner_user_id === req.user.id);
    project.conversationCount = project.conversations.length;
  }
  res.json(project);
});

function buildMessagePreview(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/```[\s\S]*?```/g, '[код]')
    .replace(/[#*_`>~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

app.get('/api/conversations', requireAuth, (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(String(req.query.limit || '150'), 10) || 150, 1), 300);
    const rows = dbRepo.getAllConversationsWithMeta(limit).filter((c) => canAccessConversation(req.user, c));
    const activeIds = new Set(getAllActiveSessionIds());
    const projectsList = scanProjects();
    const projectMap = new Map(projectsList.map((p) => [p.id, p]));

    const enriched = rows.map((c) => {
      const proj = projectMap.get(c.project_id);
      const isChat = c.project_id === CHAT_PROJECT_ID;
      const isRunning = activeIds.has(c.id);
      return {
        ...c,
        isRunning,
        isPinned: Boolean(c.is_pinned),
        isArchived: Boolean(c.is_archived),
        reviewedAt: c.reviewed_at || null,
        status: isRunning ? 'running' : c.status,
        queuedCount: getQueuedTurns(c.id).length,
        projectName: isChat ? 'AI Чат' : (proj?.name || c.project_id),
        projectBranch: isChat ? null : (proj?.gitBranch || null),
        lastMessagePreview: buildMessagePreview(c.last_message_content),
        lastMessageRole: c.last_message_role || null,
        lastMessageStatus: c.last_message_status || null
      };
    });
    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/conversations', (req, res) => {
  try {
    if (!canAccessProject(req.user, req.params.id)) {
      return res.status(403).json({ error: 'Нет доступа к этому проекту' });
    }
    const conversations = dbRepo
      .getConversationsByProject(req.params.id)
      .filter((c) => canAccessConversation(req.user, c));
    const activeIds = new Set(getAllActiveSessionIds());
    const proj = getProjectById(req.params.id);
    const isChat = req.params.id === CHAT_PROJECT_ID;
    const enriched = conversations.map((c) => {
      const isRunning = activeIds.has(c.id);
      return {
        ...c,
        isRunning,
        isPinned: Boolean(c.is_pinned),
        isArchived: Boolean(c.is_archived),
        reviewedAt: c.reviewed_at || null,
        status: isRunning ? 'running' : c.status,
        queuedCount: getQueuedTurns(c.id).length,
        projectName: isChat ? 'AI Чат' : (proj?.name || c.project_id),
        projectBranch: isChat ? null : (proj?.gitBranch || null),
        lastMessagePreview: buildMessagePreview(c.last_message_content),
        lastMessageRole: c.last_message_role || null,
        lastMessageStatus: c.last_message_status || null
      };
    });
    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/git-info', requireAuth, async (req, res) => {
  try {
    if (!canAccessProject(req.user, req.params.id)) {
      return res.status(403).json({ error: 'Нет доступа к этому проекту' });
    }
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    if (project.isRemote && project.serverId) {
      const info = await remoteServerManager.callRpc(project.serverId, 'git.info', { path: project.path });
      return res.json(info);
    }
    const info = await worktreeManager.getGitInfo(project.path);
    res.json(info);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/conversations', requireAuth, async (req, res) => {
  try {
    if (!canAccessProject(req.user, req.params.id)) {
      return res.status(403).json({ error: 'Нет доступа к этому проекту' });
    }
    const project = getProjectById(req.params.id);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const { title, useWorktree, branchName } = req.body || {};
    if (useWorktree && (!req.user.canUseGitWrite || isReadOnlyProjectUser(req.user, req.params.id))) {
      return res.status(403).json({ error: 'Создание git worktree запрещено вашими правами доступа' });
    }

    const conversationId = crypto.randomUUID();
    let worktreePath = null;
    let worktreeBranch = null;

    if (useWorktree) {
      if (project.isRemote && project.serverId) {
        const wt = await remoteServerManager.callRpc(project.serverId, 'git.worktreeCreate', {
          path: project.path,
          branchName: branchName || `task-${conversationId.slice(0, 8)}`
        });
        worktreePath = wt.worktreePath;
        worktreeBranch = wt.branchName;
      } else {
        const wt = await worktreeManager.createWorktree(project.path, branchName || `task-${conversationId.slice(0, 8)}`);
        worktreePath = wt.worktreePath;
        worktreeBranch = wt.branchName;
      }
    }

    const defaultTitle = worktreeBranch ? `Ветка ${worktreeBranch}` : 'Новый диалог';
    const conv = dbRepo.createConversation(
      conversationId,
      req.params.id,
      title || defaultTitle,
      { worktreePath, worktreeBranch, ownerUserId: req.user.id }
    );
    res.json(conv);
  } catch (err) {
    console.error('Error creating conversation:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/conversations/:id/worktree/merge', requireAuth, async (req, res) => {
  try {
    const conv = dbRepo.getConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    if (!canAccessConversation(req.user, conv) || !req.user.canUseGitWrite || isReadOnlyProjectUser(req.user, conv.project_id)) {
      return res.status(403).json({ error: 'Недостаточно прав для слияния ветки' });
    }
    if (!conv.worktree_branch) {
      return res.status(400).json({ error: 'У этого диалога нет изолированного worktree' });
    }
    const project = getProjectById(conv.project_id);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    if (project.isRemote && project.serverId) {
      const result = await remoteServerManager.callRpc(project.serverId, 'git.worktreeMerge', {
        path: project.path,
        branchName: conv.worktree_branch,
        worktreePath: conv.worktree_path
      });
      return res.json({ success: true, ...result });
    }

    const result = await worktreeManager.mergeWorktree(project.path, conv.worktree_branch);
    res.json(result);
  } catch (err) {
    console.error('Error merging worktree:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/conversations/:id/worktree/discard', requireAuth, async (req, res) => {
  try {
    const conv = dbRepo.getConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    if (!canAccessConversation(req.user, conv) || !req.user.canUseGitWrite || isReadOnlyProjectUser(req.user, conv.project_id)) {
      return res.status(403).json({ error: 'Недостаточно прав для удаления ветки' });
    }
    if (!conv.worktree_path) {
      return res.status(400).json({ error: 'У этого диалога нет изолированного worktree' });
    }
    const project = getProjectById(conv.project_id);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    if (project.isRemote && project.serverId) {
      await remoteServerManager.callRpc(project.serverId, 'git.worktreeDiscard', {
        path: project.path,
        worktreePath: conv.worktree_path,
        branchName: conv.worktree_branch
      });
    } else {
      await worktreeManager.removeWorktree(project.path, conv.worktree_path, conv.worktree_branch, true);
    }
    dbRepo.updateConversation(conv.id, { worktreePath: null, worktreeBranch: null });
    res.json({ success: true, message: 'Изолированная ветка успешно удалена' });
  } catch (err) {
    console.error('Error discarding worktree:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/conversations/:id', (req, res) => {
  try {
    const conversation = dbRepo.getConversationByIdOrAgyId(req.params.id);
    if (!conversation) return res.status(404).json({ error: 'Conversation not found' });
    if (!canAccessConversation(req.user, conversation, { allowAdminInspect: true })) {
      return res.status(403).json({ error: 'Нет доступа к этому диалогу' });
    }

    const messages = dbRepo.getMessagesByConversation(conversation.id);
    const activeSession = getActiveSession(conversation.id);

    res.json({
      ...conversation,
      isPinned: Boolean(conversation.is_pinned),
      isArchived: Boolean(conversation.is_archived),
      reviewedAt: conversation.reviewed_at || null,
      isRunning: !!activeSession,
      activeAssistantMessageId: activeSession ? activeSession.assistantMessageId : null,
      queuedTurns: getQueuedTurns(conversation.id),
      messages
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/conversations/:id', requireAuth, (req, res) => {
  try {
    const { title, isPinned, isArchived, reviewed } = req.body || {};
    const patch = {};
    if (title !== undefined) {
      if (typeof title !== 'string' || !title.trim()) {
        return res.status(400).json({ error: 'Title must be a non-empty string' });
      }
      patch.title = title.trim().slice(0, 200);
    }
    if (isPinned !== undefined) {
      patch.isPinned = Boolean(isPinned);
    }
    if (isArchived !== undefined) {
      patch.isArchived = Boolean(isArchived);
      if (patch.isArchived) {
        patch.isPinned = false;
      }
    }
    if (reviewed !== undefined) {
      patch.reviewedAt = reviewed ? Date.now() : null;
    }
    if (Object.keys(patch).length === 0) {
      return res.status(400).json({ error: 'No valid fields to update' });
    }

    const conv = dbRepo.getConversationByIdOrAgyId(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    if (!canAccessConversation(req.user, conv, { allowAdminInspect: true })) {
      return res.status(403).json({ error: 'Нет доступа к этому диалогу' });
    }

    dbRepo.updateConversation(conv.id, patch);
    const updated = dbRepo.getConversation(conv.id);
    res.json({
      success: true,
      conversation: {
        ...updated,
        isPinned: Boolean(updated.is_pinned),
        isArchived: Boolean(updated.is_archived),
        reviewedAt: updated.reviewed_at || null
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/conversations/:id', requireAuth, async (req, res) => {
  try {
    const conv = dbRepo.getConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    if (!canAccessConversation(req.user, conv)) {
      return res.status(403).json({ error: 'Нет доступа к этому диалогу' });
    }
    if (!req.user.isSuperAdmin && conv.project_id !== CHAT_PROJECT_ID && conv.owner_user_id !== req.user.id && req.user.projectRole === 'viewer') {
      return res.status(403).json({ error: 'В режиме наблюдателя нельзя удалять чужие диалоги' });
    }

    if (getActiveSession(req.params.id)) {
      stopSession(req.params.id);
    }
    clearQueuedTurns(req.params.id);
    if (conv && conv.worktree_path) {
      const project = getProjectById(conv.project_id);
      if (project) {
        await worktreeManager.removeWorktree(project.path, conv.worktree_path, conv.worktree_branch, true);
      }
    }
    const success = dbRepo.deleteConversation(req.params.id);
    if (!success) {
      return res.status(404).json({ error: 'Conversation not found' });
    }
    res.json({ success: true, id: req.params.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Prompt Queue Management Endpoints (remove / reorder / clear / manual run-next)
app.delete('/api/conversations/:id/queue/:itemId', requireAuth, (req, res) => {
  try {
    const conv = dbRepo.getConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    if (!canAccessConversation(req.user, conv)) {
      return res.status(403).json({ error: 'Нет доступа к этому диалогу' });
    }
    const result = removeQueuedTurn(req.params.id, req.params.itemId);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/conversations/:id/queue/:itemId/move', requireAuth, (req, res) => {
  try {
    const conv = dbRepo.getConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    if (!canAccessConversation(req.user, conv)) {
      return res.status(403).json({ error: 'Нет доступа к этому диалогу' });
    }
    const direction = req.body?.direction || 'up';
    const result = moveQueuedTurn(req.params.id, req.params.itemId, direction);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/conversations/:id/queue', requireAuth, (req, res) => {
  try {
    const conv = dbRepo.getConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    if (!canAccessConversation(req.user, conv)) {
      return res.status(403).json({ error: 'Нет доступа к этому диалогу' });
    }
    const result = clearQueuedTurns(req.params.id);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/conversations/:id/queue/run-next', requireAuth, async (req, res) => {
  try {
    const conv = dbRepo.getConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    if (!canAccessConversation(req.user, conv)) {
      return res.status(403).json({ error: 'Нет доступа к этому диалогу' });
    }
    if (getActiveSession(req.params.id)) {
      return res.status(409).json({ error: 'Сессия уже выполняется; следующее задание запустится автоматически.' });
    }
    const started = await runNextQueuedTurn(req.params.id);
    if (!started) {
      return res.json({ success: true, started: false, queue: getQueuedTurns(req.params.id) });
    }
    res.json({ success: true, started: true, ...started, queue: getQueuedTurns(req.params.id) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Available AI Engines & Models (filtered by user's RBAC modelPolicy & context)
app.get('/api/engines', requireAuth, async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === 'true';
    const context = req.query.context === 'chat' ? 'chat' : 'projects';
    const list = await engineRegistry.getAllAsync(forceRefresh);
    const filtered = filterEnginesForUser(req.user, list, context);
    res.json(filtered);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// File System Explorer & Directory Picker (strictly scoped to user's allowed projects & serverId!)
app.get('/api/fs/browse', requireAuth, async (req, res) => {
  try {
    const serverId = resolveRequestedServerId(req);
    if (serverId !== 'local') {
      const requested = req.query.path ? String(req.query.path) : '';
      if (!req.user.isSuperAdmin && !req.user.canManageProjects) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!requested || !isRemotePathWithinRoots(requested, allowedRoots)) {
          return res.status(403).json({ error: 'Доступ к этой удалённой директории запрещён вашими правами' });
        }
      }
      const data = await remoteServerManager.callRpc(serverId, 'fs.browse', { path: requested || undefined });
      if (!req.user.isSuperAdmin && !req.user.canManageProjects && Array.isArray(data.items)) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        data.items = data.items.filter((item) => isRemotePathWithinRoots(item.path, allowedRoots));
        if (data.parentPath && !isRemotePathWithinRoots(data.parentPath, allowedRoots)) {
          data.parentPath = null;
        }
      }
      return res.json({ ...data, serverId });
    }

    if (!req.user.isSuperAdmin) {
      const requested = req.query.path ? String(req.query.path) : '';
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!requested || !isPathAllowedForUser(req.user, requested, allowedRoots)) {
        return res.status(403).json({ error: 'Доступ к этой директории запрещён вашими правами' });
      }
    }
    const data = browseDirectory(req.query.path);
    if (!req.user.isSuperAdmin && Array.isArray(data.items)) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      data.items = data.items.filter((item) => isPathAllowedForUser(req.user, item.path, allowedRoots));
      if (data.parentPath && !isPathAllowedForUser(req.user, data.parentPath, allowedRoots)) {
        data.parentPath = null;
      }
    }
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/fs/file', requireAuth, async (req, res) => {
  try {
    const serverId = resolveRequestedServerId(req);
    const requested = req.query.path ? String(req.query.path) : '';
    if (serverId !== 'local') {
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!requested || !isRemotePathWithinRoots(requested, allowedRoots)) {
          return res.status(403).json({ error: 'Доступ к этому удалённому файлу запрещён политикой безопасности' });
        }
      }
      const data = await remoteServerManager.callRpc(serverId, 'fs.read', { path: requested });
      return res.json(data);
    }

    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!requested || !isPathAllowedForUser(req.user, requested, allowedRoots)) {
        return res.status(403).json({ error: 'Доступ к этому файлу запрещён политикой безопасности' });
      }
    }
    const data = readFileContent(requested);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/fs/raw', requireAuth, async (req, res) => {
  try {
    const serverId = resolveRequestedServerId(req);
    const requested = req.query.path ? String(req.query.path) : '';
    if (serverId !== 'local') {
      if (!requested) return res.status(400).json({ error: 'Не указан путь' });
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!isRemotePathWithinRoots(requested, allowedRoots)) {
          return res.status(403).json({ error: 'Доступ к этому удалённому файлу запрещён политикой безопасности' });
        }
      }
      const data = await remoteServerManager.callRpc(serverId, 'fs.read', { path: requested, encoding: 'base64' });
      const buf = Buffer.from(data.content || '', 'base64');
      const mime = getMimeType(requested);
      res.setHeader('Content-Type', mime);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (/^(text\/html|image\/svg\+xml|application\/xhtml|text\/xml|application\/xml)/i.test(mime)) {
        res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
      }
      if (req.query.download === '1') {
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(path.posix.basename(requested))}`);
      }
      return res.send(buf);
    }

    const resolved = path.resolve(requested);
    if (!requested || !isSafePath(resolved)) {
      return res.status(403).json({ error: 'Доступ к этому файлу запрещён политикой безопасности' });
    }
    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!isPathAllowedForUser(req.user, resolved, allowedRoots)) {
        return res.status(403).json({ error: 'Доступ к этому файлу запрещён политикой безопасности' });
      }
    }
    if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      return res.status(404).json({ error: 'Файл не найден' });
    }
    const mime = getMimeType(resolved);
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (/^(text\/html|image\/svg\+xml|application\/xhtml|text\/xml|application\/xml)/i.test(mime)) {
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
    }
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(resolved))}`);
    }
    res.sendFile(resolved, { dotfiles: 'allow' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/fs/upload', requireAuth, async (req, res) => {
  try {
    if (isReadOnlyProjectUser(req.user)) {
      return res.status(403).json({ error: 'Ваша роль позволяет только просмотр файлов' });
    }
    const serverId = resolveRequestedServerId(req);
    const { dirPath, name, dataBase64 } = req.body || {};
    if (!dirPath || !name || typeof dataBase64 !== 'string') {
      return res.status(400).json({ error: 'Не указаны dirPath, name или dataBase64' });
    }
    if (serverId !== 'local') {
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!isRemotePathWithinRoots(String(dirPath), allowedRoots)) {
          return res.status(403).json({ error: 'Загрузка в эту удалённую директорию запрещена вашими правами' });
        }
      }
      const safeName = path.posix.basename(String(name));
      const targetPath = path.posix.join(String(dirPath), safeName);
      const uploaded = await remoteServerManager.callRpc(serverId, 'fs.write', {
        path: targetPath,
        content: dataBase64,
        encoding: 'base64'
      });
      return res.json({ success: true, file: { name: safeName, path: uploaded.path, size: uploaded.bytes } });
    }
    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!isPathAllowedForUser(req.user, String(dirPath), allowedRoots)) {
        return res.status(403).json({ error: 'Загрузка в эту директорию запрещена вашими правами' });
      }
    }
    const uploaded = uploadFileToDirectory(String(dirPath), { name, dataBase64 });
    res.json({ success: true, file: uploaded });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/fs/move', requireAuth, async (req, res) => {
  try {
    if (isReadOnlyProjectUser(req.user)) {
      return res.status(403).json({ error: 'Ваша роль позволяет только просмотр файлов' });
    }
    const serverId = resolveRequestedServerId(req);
    const { sourcePath, targetDirPath } = req.body || {};
    if (!sourcePath || !targetDirPath) {
      return res.status(400).json({ error: 'Не указаны sourcePath или targetDirPath' });
    }
    if (serverId !== 'local') {
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (
          !isRemotePathWithinRoots(String(sourcePath), allowedRoots) ||
          !isRemotePathWithinRoots(String(targetDirPath), allowedRoots)
        ) {
          return res.status(403).json({ error: 'Перемещение в эту удалённую директорию запрещено вашими правами' });
        }
      }
      const newPath = path.posix.join(String(targetDirPath), path.posix.basename(String(sourcePath)));
      const result = await remoteServerManager.callRpc(serverId, 'fs.rename', {
        oldPath: String(sourcePath),
        newPath
      });
      return res.json({ success: true, ...result });
    }
    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (
        !isPathAllowedForUser(req.user, String(sourcePath), allowedRoots) ||
        !isPathAllowedForUser(req.user, String(targetDirPath), allowedRoots)
      ) {
        return res.status(403).json({ error: 'Перемещение в эту директорию запрещено вашими правами' });
      }
    }
    const result = moveEntrySafely(String(sourcePath), String(targetDirPath));
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/fs/file', requireAuth, async (req, res) => {
  try {
    if (isReadOnlyProjectUser(req.user)) {
      return res.status(403).json({ error: 'Ваша роль позволяет только просмотр файлов' });
    }
    const serverId = resolveRequestedServerId(req);
    const requested = req.query.path ? String(req.query.path) : String(req.body?.path || '');
    if (!requested) {
      return res.status(400).json({ error: 'Не указан путь к файлу' });
    }
    if (serverId !== 'local') {
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!isRemotePathWithinRoots(requested, allowedRoots)) {
          return res.status(403).json({ error: 'Удаление этого удалённого файла запрещено вашими правами' });
        }
      }
      const result = await remoteServerManager.callRpc(serverId, 'fs.delete', { path: requested });
      return res.json({ success: true, ...result });
    }
    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!isPathAllowedForUser(req.user, requested, allowedRoots)) {
        return res.status(403).json({ error: 'Удаление этого файла запрещено вашими правами' });
      }
    }
    const result = deleteFileSafely(requested);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/fs/file', requireAuth, async (req, res) => {
  try {
    if (isReadOnlyProjectUser(req.user)) {
      return res.status(403).json({ error: 'Ваша роль позволяет только просмотр файлов' });
    }
    const serverId = resolveRequestedServerId(req);
    const { path: filePath, content } = req.body || {};
    if (!filePath || typeof content !== 'string') {
      return res.status(400).json({ error: 'Не указаны path или content' });
    }
    if (serverId !== 'local') {
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!isRemotePathWithinRoots(String(filePath), allowedRoots)) {
          return res.status(403).json({ error: 'Редактирование этого удалённого файла запрещено вашими правами' });
        }
      }
      const result = await remoteServerManager.callRpc(serverId, 'fs.write', {
        path: String(filePath),
        content
      });
      return res.json({ success: true, ...result });
    }
    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!isPathAllowedForUser(req.user, String(filePath), allowedRoots)) {
        return res.status(403).json({ error: 'Редактирование этого файла запрещено вашими правами' });
      }
    }
    const result = writeFileSafely(String(filePath), content);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/fs/create', requireAuth, async (req, res) => {
  try {
    if (isReadOnlyProjectUser(req.user)) {
      return res.status(403).json({ error: 'Ваша роль позволяет только просмотр файлов' });
    }
    const serverId = resolveRequestedServerId(req);
    const { dirPath, name, isDirectory = false } = req.body || {};
    if (!dirPath || !name) {
      return res.status(400).json({ error: 'Не указаны dirPath или name' });
    }
    if (serverId !== 'local') {
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!isRemotePathWithinRoots(String(dirPath), allowedRoots)) {
          return res.status(403).json({ error: 'Создание в этой удалённой директории запрещено вашими правами' });
        }
      }
      const targetPath = path.posix.join(String(dirPath), path.posix.basename(String(name)));
      const result = await remoteServerManager.callRpc(serverId, 'fs.create', {
        path: targetPath,
        isDirectory: Boolean(isDirectory)
      });
      return res.json({ success: true, ...result });
    }
    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!isPathAllowedForUser(req.user, String(dirPath), allowedRoots)) {
        return res.status(403).json({ error: 'Создание в этой директории запрещено вашими правами' });
      }
    }
    const result = createEntrySafely(String(dirPath), String(name), Boolean(isDirectory));
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/fs/rename', requireAuth, async (req, res) => {
  try {
    if (isReadOnlyProjectUser(req.user)) {
      return res.status(403).json({ error: 'Ваша роль позволяет только просмотр файлов' });
    }
    const serverId = resolveRequestedServerId(req);
    const { sourcePath, newName } = req.body || {};
    if (!sourcePath || !newName) {
      return res.status(400).json({ error: 'Не указаны sourcePath или newName' });
    }
    if (serverId !== 'local') {
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!isRemotePathWithinRoots(String(sourcePath), allowedRoots)) {
          return res.status(403).json({ error: 'Переименование запрещено вашими правами' });
        }
      }
      const newPath = path.posix.join(path.posix.dirname(String(sourcePath)), path.posix.basename(String(newName)));
      const result = await remoteServerManager.callRpc(serverId, 'fs.rename', {
        oldPath: String(sourcePath),
        newPath
      });
      return res.json({ success: true, ...result });
    }
    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!isPathAllowedForUser(req.user, String(sourcePath), allowedRoots)) {
        return res.status(403).json({ error: 'Переименование запрещено вашими правами' });
      }
    }
    const result = renameEntrySafely(String(sourcePath), String(newName));
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/fs/search', requireAuth, async (req, res) => {
  try {
    const serverId = resolveRequestedServerId(req);
    const projectPath = req.query.path ? String(req.query.path) : '';
    const q = req.query.q ? String(req.query.q) : '';
    const limit = req.query.limit ? Number(req.query.limit) : 40;
    if (!projectPath) return res.json({ items: [] });
    if (serverId !== 'local') {
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!isRemotePathWithinRoots(projectPath, allowedRoots)) {
          return res.status(403).json({ error: 'Доступ к этой удалённой директории запрещён', items: [] });
        }
      }
      const data = await remoteServerManager.callRpc(serverId, 'fs.search', {
        rootDir: projectPath,
        query: q,
        maxResults: limit
      });
      return res.json({ items: data?.results || [] });
    }
    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!isPathAllowedForUser(req.user, projectPath, allowedRoots)) {
        return res.status(403).json({ error: 'Доступ к этой директории запрещён', items: [] });
      }
    }
    const items = searchProjectFiles(projectPath, q, limit);
    res.json({ items });
  } catch (err) {
    res.status(400).json({ error: err.message, items: [] });
  }
});

app.get('/api/fs/grep', requireAuth, async (req, res) => {
  try {
    const serverId = resolveRequestedServerId(req);
    const projectPath = req.query.path ? String(req.query.path) : '';
    const q = req.query.q ? String(req.query.q) : '';
    const limit = req.query.limit ? Number(req.query.limit) : 60;
    if (!projectPath || q.trim().length < 2) return res.json({ matches: [] });
    if (serverId !== 'local') {
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!isRemotePathWithinRoots(projectPath, allowedRoots)) {
          return res.status(403).json({ error: 'Доступ к этой удалённой директории запрещён', matches: [] });
        }
      }
      const data = await remoteServerManager.callRpc(serverId, 'fs.grep', {
        rootDir: projectPath,
        query: q,
        maxMatches: limit
      });
      return res.json({ matches: data?.matches || [] });
    }
    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!isPathAllowedForUser(req.user, projectPath, allowedRoots)) {
        return res.status(403).json({ error: 'Доступ к этой директории запрещён', matches: [] });
      }
    }
    const matches = await grepProjectCode(projectPath, q, limit);
    res.json({ matches });
  } catch (err) {
    res.status(400).json({ error: err.message, matches: [] });
  }
});

app.get('/api/fs/git-diff-file', requireAuth, async (req, res) => {
  try {
    const serverId = resolveRequestedServerId(req);
    const projectPath = req.query.path ? String(req.query.path) : '';
    const file = req.query.file ? String(req.query.file) : '';
    if (!projectPath || !file) return res.status(400).json({ error: 'Не указаны path или file' });
    if (serverId !== 'local') {
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!isRemotePathWithinRoots(projectPath, allowedRoots)) {
          return res.status(403).json({ error: 'Нет доступа к Git-статусу этого пути' });
        }
      }
      const data = await remoteServerManager.callRpc(serverId, 'git.diff', { path: projectPath, file });
      return res.json(data);
    }
    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!isPathAllowedForUser(req.user, projectPath, allowedRoots)) {
        return res.status(403).json({ error: 'Нет доступа к Git-статусу этого пути' });
      }
    }
    const data = await getGitFileDiff(projectPath, file);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/git/checkout-file', requireAuth, async (req, res) => {
  try {
    if (isReadOnlyProjectUser(req.user)) {
      return res.status(403).json({ error: 'Ваша роль позволяет только просмотр' });
    }
    const serverId = resolveRequestedServerId(req);
    const { path: projectPath, file } = req.body || {};
    if (!projectPath || !file) return res.status(400).json({ error: 'Не указаны path или file' });
    if (serverId !== 'local') {
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!isRemotePathWithinRoots(String(projectPath), allowedRoots)) {
          return res.status(403).json({ error: 'Нет доступа к этому проекту' });
        }
      }
      const result = await remoteServerManager.callRpc(serverId, 'git.checkoutFile', {
        path: String(projectPath),
        file: String(file)
      });
      return res.json({ success: true, ...result });
    }
    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!isPathAllowedForUser(req.user, String(projectPath), allowedRoots)) {
        return res.status(403).json({ error: 'Нет доступа к этому проекту' });
      }
    }
    const result = await gitCheckoutFile(String(projectPath), String(file));
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// PM2 Process & Logs Panel Endpoints (local & remote Anxdevkit parity)
app.get('/api/pm2/processes', requireAuth, async (req, res) => {
  try {
    if (!req.user.isSuperAdmin && !req.user.canUseTerminal && !req.user.canViewServerMetrics) {
      return res.status(403).json({ error: 'Доступ к процессам PM2 запрещён', processes: [] });
    }
    const serverId = resolveRequestedServerId(req);
    const projectId = req.query.projectId ? String(req.query.projectId) : null;
    const project = projectId ? getProjectById(projectId) : null;
    const effectiveServerId = serverId !== 'local' ? serverId : (project?.serverId || 'local');
    if (effectiveServerId !== 'local') {
      const data = await remoteServerManager.callRpc(effectiveServerId, 'pm2.list', {
        projectPath: project?.path || null
      });
      return res.json({
        success: true,
        serverId: effectiveServerId,
        available: data.available,
        reason: data.reason,
        processes: data.processes || []
      });
    }
    const processes = await listPm2Processes(project?.path || null);
    res.json({ success: true, serverId: 'local', processes });
  } catch (err) {
    res.status(500).json({ error: err.message, processes: [] });
  }
});

app.get('/api/pm2/logs', requireAuth, async (req, res) => {
  try {
    if (!req.user.isSuperAdmin && !req.user.canUseTerminal && !req.user.canViewServerMetrics) {
      return res.status(403).json({ error: 'Доступ к логам PM2 запрещён' });
    }
    const serverId = resolveRequestedServerId(req);
    const name = req.query.name ? String(req.query.name) : '';
    const lines = req.query.lines ? Number(req.query.lines) : 120;
    if (!name) return res.status(400).json({ error: 'Не указано имя процесса' });
    if (serverId !== 'local') {
      const data = await remoteServerManager.callRpc(serverId, 'pm2.logs', { name, lines });
      return res.json({ success: true, serverId, ...data });
    }
    const data = await getPm2Logs(name, lines);
    res.json({ success: true, serverId: 'local', ...data });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/pm2/restart', requireAuth, async (req, res) => {
  try {
    if (!req.user.isSuperAdmin && !req.user.canUseTerminal) {
      return res.status(403).json({ error: 'Перезапуск процессов запрещён вашими правами' });
    }
    const serverId = resolveRequestedServerId(req);
    const { name } = req.body || {};
    if (!name) return res.status(400).json({ error: 'Не указано имя процесса' });
    if (serverId !== 'local') {
      const result = await remoteServerManager.callRpc(serverId, 'pm2.restart', { name: String(name) });
      return res.json({ success: true, serverId, ...result });
    }
    const result = await restartPm2Process(String(name));
    if (!result.success) {
      return res.status(400).json(result);
    }
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Saved Prompt Templates / Slash Commands
app.get('/api/prompts', requireAuth, (req, res) => {
  const uid = getWsUserId(req.user);
  res.json({ prompts: dbRepo.listSavedPrompts(uid) });
});

app.post('/api/prompts', requireAuth, (req, res) => {
  try {
    const uid = getWsUserId(req.user);
    const saved = dbRepo.upsertSavedPrompt(uid, req.body || {});
    res.json({ success: true, prompt: saved });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/prompts/:id', requireAuth, (req, res) => {
  const uid = getWsUserId(req.user);
  const deleted = dbRepo.deleteSavedPrompt(uid, req.params.id);
  res.json({ success: deleted });
});

// Full-Text Message Search (RBAC-scoped)
app.get('/api/search/messages', requireAuth, (req, res) => {
  try {
    const q = req.query.q ? String(req.query.q) : '';
    const limit = req.query.limit ? Number(req.query.limit) : 30;
    const accessibleProjects = scanProjects().filter((p) => canAccessProject(req.user, p.id));
    const allowedProjectIds = accessibleProjects.map((p) => p.id);
    if (req.user.canUseChat || req.user.isSuperAdmin) {
      allowedProjectIds.push(CHAT_PROJECT_ID);
    }
    const results = dbRepo.searchMessages({
      query: q,
      allowedProjectIds,
      userId: getWsUserId(req.user),
      isSuperAdmin: Boolean(req.user.isSuperAdmin),
      limit
    });
    res.json({ results });
  } catch (err) {
    res.status(400).json({ error: err.message, results: [] });
  }
});

// Voice Transcription via Gemini Hydrogen (Low)
app.post('/api/voice/transcribe', requireAuth, async (req, res) => {
  try {
    const { audioBase64, mimeType = 'audio/webm' } = req.body || {};
    if (!audioBase64 || typeof audioBase64 !== 'string') {
      return res.status(400).json({ error: 'Аудиоданные не переданы' });
    }
    const result = await transcribeVoiceAudio({ audioBase64, mimeType });
    res.json({ success: true, ...result });
  } catch (err) {
    console.error('[VoiceTranscribe] Error:', err.message);
    res.status(400).json({ error: err.message || 'Не удалось расшифровать аудио' });
  }
});

// Export Conversation to Markdown
app.get('/api/conversations/:id/export', requireAuth, (req, res) => {
  try {
    const conv = dbRepo.getConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Диалог не найден' });
    if (!canAccessConversation(req.user, conv, { allowAdminInspect: true })) {
      return res.status(403).json({ error: 'Нет доступа к этому диалогу' });
    }
    const messages = dbRepo.getMessagesByConversation(conv.id) || [];
    const lines = [
      `# ${conv.title || 'Диалог AgentNexus'}`,
      '',
      `- **Проект:** \`${conv.project_id}\``,
      `- **ID сессии:** \`${conv.agy_id || conv.id}\``,
      `- **Экспортировано:** ${new Date().toISOString()}`,
      '',
      '---',
      ''
    ];
    for (const m of messages) {
      const roleLabel = m.role === 'user' ? '## 👤 Пользователь' : `## 🤖 Агент${m.model ? ` (${m.model})` : ''}`;
      const ts = m.created_at ? new Date(m.created_at).toLocaleString('ru-RU') : '';
      lines.push(roleLabel + (ts ? ` — *${ts}*` : ''));
      lines.push('');
      lines.push(String(m.content || '').trim());
      lines.push('');
      lines.push('---');
      lines.push('');
    }
    const md = lines.join('\n');
    const safeFile = (conv.title || 'session').replace(/[^a-zA-Z0-9а-яА-ЯёЁ._-]+/g, '_').slice(0, 60) || 'session';
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(safeFile + '.md')}`);
    res.send(md);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/fs/git-status', requireAuth, async (req, res) => {
  try {
    const serverId = resolveRequestedServerId(req);
    const requested = req.query.path ? String(req.query.path) : '';
    if (serverId !== 'local') {
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!requested || !isRemotePathWithinRoots(requested, allowedRoots)) {
          return res.status(403).json({ error: 'Нет доступа к Git-статусу этого пути' });
        }
      }
      const data = await remoteServerManager.callRpc(serverId, 'git.status', { path: requested });
      return res.json(data);
    }
    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!requested || !isPathAllowedForUser(req.user, requested, allowedRoots)) {
        return res.status(403).json({ error: 'Нет доступа к Git-статусу этого пути' });
      }
    }
    const data = getGitStatus(requested);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// In-app Git Management Endpoints
app.post('/api/git/commit', requireAuth, async (req, res) => {
  try {
    const serverId = resolveRequestedServerId(req);
    const { path: projPath, message, stageAll } = req.body || {};
    if (!projPath || !message) {
      return res.status(400).json({ error: 'Путь к проекту и сообщение коммита обязательны' });
    }
    if (serverId !== 'local') {
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!req.user.canUseGitWrite || !isRemotePathWithinRoots(projPath, allowedRoots)) {
          return res.status(403).json({ error: 'У вас нет прав на запись в Git для этого проекта' });
        }
      }
      const result = await remoteServerManager.callRpc(serverId, 'git.commit', {
        path: String(projPath),
        message: String(message)
      });
      return res.json({ success: true, ...result });
    }
    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!req.user.canUseGitWrite || !isPathAllowedForUser(req.user, projPath, allowedRoots)) {
        return res.status(403).json({ error: 'У вас нет прав на запись в Git для этого проекта' });
      }
    }
    const result = await gitCommit({ projectPath: projPath, message, stageAll });
    res.json(result);
  } catch (err) {
    console.error('Git commit error:', err);
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/git/push', requireAuth, async (req, res) => {
  try {
    const serverId = resolveRequestedServerId(req);
    const { path: projPath, remote } = req.body || {};
    if (!projPath) {
      return res.status(400).json({ error: 'Путь к проекту обязателен' });
    }
    if (serverId !== 'local') {
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!req.user.canUseGitWrite || !isRemotePathWithinRoots(projPath, allowedRoots)) {
          return res.status(403).json({ error: 'У вас нет прав на git push для этого проекта' });
        }
      }
      // Mandatory Server A proxy for remote git push!
      const result = await remoteServerManager.callRpcWithProxy(serverId, 'git.push', {
        path: String(projPath),
        remote: remote || undefined
      });
      return res.json({ success: true, ...result });
    }
    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!req.user.canUseGitWrite || !isPathAllowedForUser(req.user, projPath, allowedRoots)) {
        return res.status(403).json({ error: 'У вас нет прав на git push для этого проекта' });
      }
    }
    const result = await gitPush({ projectPath: projPath, remote });
    res.json(result);
  } catch (err) {
    console.error('Git push error:', err);
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/git/discard', requireAuth, async (req, res) => {
  try {
    const serverId = resolveRequestedServerId(req);
    const { path: projPath } = req.body || {};
    if (!projPath) {
      return res.status(400).json({ error: 'Путь к проекту обязателен' });
    }
    if (serverId !== 'local') {
      if (!req.user.isSuperAdmin) {
        const allowedRoots = getAllowedProjectPathsForUser(req.user, serverId);
        if (!req.user.canUseGitWrite || !isRemotePathWithinRoots(projPath, allowedRoots)) {
          return res.status(403).json({ error: 'У вас нет прав на сброс изменений Git' });
        }
      }
      const result = await remoteServerManager.callRpc(serverId, 'git.discard', { path: String(projPath) });
      return res.json({ success: true, ...result });
    }
    if (!req.user.isSuperAdmin) {
      const allowedRoots = getAllowedProjectPathsForUser(req.user, 'local');
      if (!req.user.canUseGitWrite || !isPathAllowedForUser(req.user, projPath, allowedRoots)) {
        return res.status(403).json({ error: 'У вас нет прав на сброс изменений Git' });
      }
    }
    const result = await gitDiscard({ projectPath: projPath });
    res.json(result);
  } catch (err) {
    console.error('Git discard error:', err);
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/projects/add-folder', requireAuth, async (req, res) => {
  try {
    if (!req.user.isSuperAdmin && !req.user.canManageProjects) {
      return res.status(403).json({ error: 'Добавление новых проектов на сервер запрещено вашими правами' });
    }
    const { path: rawPath, folderPath: rawFolderPath, name, description, category, serverId } = req.body || {};
    const folderPath = rawFolderPath || rawPath;
    if (!folderPath) {
      return res.status(400).json({ error: 'path is required' });
    }
    if (serverId && serverId !== 'local') {
      const newProject = await addRemoteFolderAsProject({ serverId, folderPath, name, description, category });
      return res.json({ success: true, project: newProject });
    }
    const newProject = addFolderAsProject({ folderPath, name, description, category });
    res.json({ success: true, project: newProject });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/projects/:id', requireAuth, (req, res) => {
  try {
    if (!req.user.isSuperAdmin && !req.user.canManageProjects) {
      return res.status(403).json({ error: 'Удаление проектов запрещено вашими правами' });
    }
    const removed = deleteRemoteProjectById(req.params.id);
    if (!removed) {
      return res.status(404).json({ error: 'Удалённый проект не найден' });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Terminal CLI Session Discovery & Import (agy / claude -> Web)
app.get('/api/terminal-sessions', requireAuth, async (req, res) => {
  try {
    if (!req.user.isSuperAdmin && !req.user.canImportCliSessions) {
      return res.status(403).json({ error: 'Импорт локальных CLI-сессий запрещён вашими правами' });
    }
    const projectId = req.query.projectId ? String(req.query.projectId) : null;
    if (projectId && !canAccessProject(req.user, projectId)) {
      return res.status(403).json({ error: 'Нет доступа к этому проекту' });
    }
    const engine = req.query.engine ? String(req.query.engine) : 'all';
    const limit = Math.min(Math.max(parseInt(String(req.query.limit || '60'), 10) || 60, 1), 150);
    const project = projectId ? getProjectById(projectId) : null;
    const sessions = await listTerminalSessions({
      projectPath: project?.path || null,
      engine,
      limit
    });
    res.json({ sessions });
  } catch (err) {
    console.error('Error listing terminal sessions:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/terminal-sessions/import', requireAuth, (req, res) => {
  try {
    if (!req.user.isSuperAdmin && !req.user.canImportCliSessions) {
      return res.status(403).json({ error: 'Импорт локальных CLI-сессий запрещён вашими правами' });
    }
    const { projectId, sessionId, engine, title } = req.body || {};
    if (!projectId || !sessionId) {
      return res.status(400).json({ error: 'projectId и sessionId обязательны' });
    }
    if (!canAccessProject(req.user, projectId)) {
      return res.status(403).json({ error: 'Нет доступа к этому проекту' });
    }
    const project = getProjectById(projectId);
    if (!project) {
      return res.status(404).json({ error: 'Проект не найден' });
    }
    const result = importTerminalSession({
      projectId,
      sessionId,
      engine: engine || 'gemini',
      title: title || null
    });
    res.json({ success: true, ...result });
  } catch (err) {
    console.error('Error importing terminal session:', err);
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/sessions/limits', requireAuth, (req, res) => {
  res.json(getSessionLimits());
});

app.post('/api/prompt', async (req, res) => {
  try {
    const {
      projectId,
      conversationId,
      prompt,
      secret,
      engine,
      model,
      plannerModel,
      executorModel,
      mode,
      effort,
      forceCurrentProject
    } = req.body;
    const hasSecret = Boolean(secret && typeof secret.value === 'string' && secret.value.length > 0);
    if (!projectId || (!prompt && !hasSecret)) {
      return res.status(400).json({ error: 'projectId and prompt (or secret) are required' });
    }

    // Strict RBAC project access check
    if (!canAccessProject(req.user, projectId)) {
      return res.status(403).json({ error: 'У вас нет прав доступа к этому проекту или режиму' });
    }

    // Strict RBAC conversation ownership/access check
    if (conversationId) {
      const existingConv = dbRepo.getConversation(conversationId);
      if (existingConv && !canAccessConversation(req.user, existingConv, { allowAdminInspect: true })) {
        return res.status(403).json({ error: 'Нет доступа к этому диалогу' });
      }
    }

    const project = getProjectById(projectId);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    // Pre-execution Project Scope Guard (Level 1): stop and offer switching project if prompt targets another project
    const accessibleProjects = projectId !== CHAT_PROJECT_ID
      ? scanProjects().filter((p) => canAccessProject(req.user, p.id))
      : [];

    if (projectId !== CHAT_PROJECT_ID && !forceCurrentProject && prompt) {
      let mismatchCheck = detectProjectMismatch({
        prompt,
        currentProject: project,
        allProjects: accessibleProjects
      });
      // Stage-2 Re-ranking for borderline (confidence='medium') preflight warnings
      if (mismatchCheck.mismatch && mismatchCheck.confidence === 'medium' && mismatchCheck.suggestedProject) {
        const rerank = await rerankProjectMismatch({
          prompt,
          currentProject: project,
          suggestedProject: mismatchCheck.suggestedProject
        });
        if (!rerank.belongsToSuggested) {
          console.log(
            `[ProjectScopeGuard] Reranker dismissed borderline preflight mismatch (${projectId} -> ${mismatchCheck.suggestedProject.id})`
          );
          mismatchCheck = { mismatch: false };
        }
      }
      if (mismatchCheck.mismatch) {
        try {
          dbRepo.recordUxTelemetryEvent({
            category: 'project_guard',
            eventType: 'preflight_mismatch',
            projectId,
            conversationId: conversationId || null,
            userId: req.user?.id || null,
            sourceBranch: 'preflight',
            details: {
              suggestedProjectId: mismatchCheck.suggestedProject?.id || null,
              suggestedProjectName: mismatchCheck.suggestedProject?.name || null,
              matchedSignals: mismatchCheck.matchedSignals || [],
              confidence: mismatchCheck.confidence || null,
              promptSnippet: String(prompt || '').slice(0, 220)
            }
          });
        } catch {}
        return res.status(409).json({
          error: mismatchCheck.reason,
          code: 'PROJECT_MISMATCH',
          isProjectMismatch: true,
          currentProject: mismatchCheck.currentProject,
          suggestedProject: mismatchCheck.suggestedProject,
          matchedSignals: mismatchCheck.matchedSignals,
          confidence: mismatchCheck.confidence
        });
      }
    }

    // Strict RBAC engine & model policy validation
    const context = projectId === CHAT_PROJECT_ID ? 'chat' : 'projects';
    const allEngines = await engineRegistry.getAllAsync(false);
    const modelCheck = validateModelAccess(req.user, allEngines, engine || 'gemini', model || 'auto', context);
    if (!modelCheck.allowed) {
      return res.status(403).json({ error: modelCheck.reason });
    }

    const subModelCheck = validateOrchestratorSubModels(
      req.user,
      allEngines,
      modelCheck.effectiveEngine,
      { plannerModel, executorModel },
      context
    );
    if (!subModelCheck.allowed) {
      return res.status(403).json({ error: subModelCheck.reason });
    }

    const clientIp = getClientIp(req);
    const allowedProjectPaths = getAllowedProjectPathsForUser(req.user);

    // If this conversation is already running (or starting) a task, enqueue the prompt on the server so it runs next!
    const submitUid = getWsUserId(req.user);
    const clearSubmittedDraft = (targetConvId) => {
      if (!submitUid || !targetConvId) return;
      dbRepo.deleteSessionDraft(submitUid, targetConvId);
      broadcastDraftToUser(submitUid, {
        conversationId: targetConvId,
        text: '',
        quotes: [],
        attachments: [],
        clearedBySubmit: true,
        updatedAt: Date.now(),
        senderTabId: null,
      });
    };

    if (conversationId && isConversationBusy(conversationId)) {
      const queuedResult = enqueueTurn({
        projectId,
        projectName: project.name,
        projectDescription: project.description || '',
        projectPath: project.path,
        serverId: project.serverId || 'local',
        serverName: project.serverName || null,
        allProjects: accessibleProjects,
        forceCurrentProject: Boolean(forceCurrentProject),
        conversationId,
        prompt: prompt || '',
        secret: hasSecret ? { label: secret.label || '', value: secret.value } : null,
        engine: modelCheck.effectiveEngine,
        model: modelCheck.effectiveModel,
        plannerModel: subModelCheck.effectivePlannerModel,
        executorModel: subModelCheck.effectiveExecutorModel,
        mode: mode || 'auto',
        effort: effort || 'high',
        clientIp,
        user: req.user,
        allowedProjectPaths
      });
      clearSubmittedDraft(conversationId);
      return res.status(202).json({ success: true, ...queuedResult });
    }

    const result = await startTurn({
      projectId,
      projectName: project.name,
      projectDescription: project.description || '',
      projectPath: project.path,
      serverId: project.serverId || 'local',
      serverName: project.serverName || null,
      allProjects: accessibleProjects,
      forceCurrentProject: Boolean(forceCurrentProject),
      conversationId: conversationId || null,
      prompt: prompt || '',
      secret: hasSecret ? { label: secret.label || '', value: secret.value } : null,
      engine: modelCheck.effectiveEngine,
      model: modelCheck.effectiveModel,
      plannerModel: subModelCheck.effectivePlannerModel,
      executorModel: subModelCheck.effectiveExecutorModel,
      mode: mode || 'auto',
      effort: effort || 'high',
      clientIp,
      user: req.user,
      allowedProjectPaths
    });

    clearSubmittedDraft(result?.conversationId || conversationId);
    res.json({ success: true, ...result });
  } catch (err) {
    if (err.isSecurityBlock) {
      return res.status(400).json({
        error: err.message,
        isSecurityBlock: true,
        category: err.category
      });
    }
    if (err.isCapacityLimit) {
      return res.status(429).json({
        error: err.message,
        isCapacityLimit: true,
        activeSessionsCount: err.activeSessionsCount,
        maxConcurrentSessions: err.maxConcurrentSessions
      });
    }
    console.error('Error starting turn:', err);
    res.status(500).json({ error: err.message });
  }
});

// File Upload endpoint for AI Chat Mode (Drag-and-Drop, Paperclip, Clipboard Paste)
app.post('/api/chats/upload', requireAuth, (req, res) => {
  try {
    const { files } = req.body || {};
    if (!Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ error: 'Файлы не переданы' });
    }

    if (!fs.existsSync(CHAT_UPLOADS_DIR)) {
      fs.mkdirSync(CHAT_UPLOADS_DIR, { recursive: true });
    }

    const uploaded = [];
    for (const f of files) {
      if (!f.name || !f.data) continue;
      // Sanitize filename to prevent directory traversal
      const safeName = path.basename(f.name).replace(/[^a-zA-Z0-9._-]/g, '_');
      const fileId = crypto.randomUUID().slice(0, 8);
      const targetFilename = `${Date.now()}_${fileId}_${safeName}`;
      const targetPath = path.join(CHAT_UPLOADS_DIR, targetFilename);

      let buffer;
      if (typeof f.data === 'string' && f.data.startsWith('data:')) {
        const commaIdx = f.data.indexOf(',');
        const base64Data = commaIdx >= 0 ? f.data.slice(commaIdx + 1) : f.data;
        buffer = Buffer.from(base64Data, 'base64');
      } else if (typeof f.data === 'string') {
        buffer = Buffer.from(f.data, 'utf-8');
      } else {
        continue;
      }

      // Check max file size (25MB limit)
      if (buffer.length > 25 * 1024 * 1024) {
        return res.status(400).json({ error: `Файл ${f.name} превышает допустимый размер 25MB` });
      }

      fs.writeFileSync(targetPath, buffer);
      dbRepo.recordChatUpload({
        filename: targetFilename,
        ownerUserId: req.user.id
      });

      const ext = path.extname(safeName).toLowerCase();
      const isText = [
        '.txt', '.md', '.json', '.js', '.ts', '.tsx', '.jsx', '.py', '.html', '.css',
        '.yml', '.yaml', '.sh', '.bash', '.sql', '.log', '.csv', '.env', '.xml'
      ].includes(ext) || (typeof f.type === 'string' && f.type.startsWith('text/'));

      let preview = '';
      if (isText && buffer.length < 100 * 1024) {
        preview = buffer.toString('utf-8');
      }

      uploaded.push({
        id: fileId,
        name: f.name,
        size: buffer.length,
        type: f.type || 'application/octet-stream',
        path: targetPath,
        isText,
        preview
      });
    }

    res.json({ success: true, files: uploaded });
  } catch (err) {
    console.error('File upload error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/conversations/:id/stop', (req, res) => {
  try {
    const conv = dbRepo.getConversation(req.params.id);
    if (conv && !canAccessConversation(req.user, conv, { allowAdminInspect: true })) {
      return res.status(403).json({ error: 'Нет доступа к этому диалогу' });
    }
    const stopped = stopSession(req.params.id);
    res.json({ success: stopped });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Dynamic Quotas / Usage API from active Gemini account (agy)
let usageCache = null;
let usageCacheTime = 0;
const USAGE_CACHE_TTL_MS = 60 * 1000; // 60s cache

accountManager.onAccountActivated((account) => {
  if (account?.engine === 'gemini') {
    usageCache = null;
    usageCacheTime = 0;
    const gem = engineRegistry.get('gemini');
    if (gem && typeof gem.invalidateModelsCache === 'function') {
      gem.invalidateModelsCache();
    }
  }
});

async function getUsageData(force = false) {
  const now = Date.now();
  if (!force && usageCache && now - usageCacheTime < USAGE_CACHE_TTL_MS) {
    return { ...usageCache, cached: true };
  }

  const data = await accountManager.getActiveGeminiUsage(force);
  usageCache = {
    groups: data.groups || [],
    updatedAt: data.updatedAt || now,
    activeAccount: data.activeAccount || null,
    geminiAccounts: data.geminiAccounts || []
  };
  usageCacheTime = now;

  return { ...usageCache, cached: false };
}

// Pre-warm usage cache on boot
setTimeout(() => {
  getUsageData().then(() => console.log('[Usage] Pre-warmed usage quotas cache')).catch((e) => console.warn('[Usage] Pre-warm failed:', e.message));
}, 2500);

app.get('/api/jokes', requireAuth, (req, res) => {
  const jokes = getAllJokes();
  res.json({ jokes, total: jokes.length });
});

app.get('/api/system/usage', requireAuth, async (req, res) => {
  const isSuper = Boolean(req.user?.isSuperAdmin);
  const force = isSuper && req.query.force === 'true';

  const sanitizeForUser = (payload) => {
    if (isSuper) return payload;
    // Для обычных пользователей скрываем любые названия/email/ID аккаунтов
    const { activeAccount: _a, geminiAccounts: _g, accounts: _accs, ...rest } = payload || {};
    return {
      ...rest,
      groups: Array.isArray(rest.groups) ? rest.groups : [],
    };
  };

  try {
    const data = await getUsageData(force);
    res.json({ success: true, ...sanitizeForUser(data) });
  } catch (err) {
    console.error('Error fetching usage quotas:', err.message);
    if (usageCache) {
      return res.json({ success: true, ...sanitizeForUser(usageCache), stale: true });
    }
    res.status(500).json({ error: 'Не удалось получить квоты: ' + err.message, groups: [] });
  }
});

function getWsUserId(user) {
  return String(user?.id || user?.userId || (user?.isSuperAdmin ? 'superadmin' : '') || '');
}

function broadcastDraftToUser(userId, payload, excludeWs = null) {
  if (!userId) return;
  const serialized = JSON.stringify({
    type: 'draft_synced',
    ...payload,
  });
  for (const client of wss.clients) {
    if (
      client !== excludeWs &&
      client.readyState === 1 &&
      client.authenticated &&
      getWsUserId(client.user) === userId
    ) {
      client.send(serialized);
    }
  }
}

app.get('/api/conversations/:id/draft', requireAuth, (req, res) => {
  const convId = req.params.id;
  const conv = dbRepo.getConversation(convId);
  if (conv && !canAccessConversation(req.user, conv, { allowAdminInspect: true })) {
    return res.status(403).json({ error: 'Нет доступа к этому диалогу' });
  }
  const uid = getWsUserId(req.user);
  const draft = dbRepo.getSessionDraft(uid, convId);
  res.json(draft || { conversationId: convId, text: '', quotes: [], attachments: [], updatedAt: 0 });
});

app.put('/api/conversations/:id/draft', requireAuth, (req, res) => {
  const convId = req.params.id;
  const conv = dbRepo.getConversation(convId);
  if (conv && !canAccessConversation(req.user, conv, { allowAdminInspect: true })) {
    return res.status(403).json({ error: 'Нет доступа к этому диалогу' });
  }
  const uid = getWsUserId(req.user);
  const { text = '', quotes = [], attachments = [], senderTabId = null } = req.body || {};
  const saved = dbRepo.upsertSessionDraft(uid, convId, text, quotes, attachments);
  if (saved) {
    broadcastDraftToUser(uid, { ...saved, senderTabId });
  }
  res.json(saved || { conversationId: convId, text: '', quotes: [], attachments: [], updatedAt: Date.now() });
});

// Version & Update Center API
app.get('/api/system/version', requireAuth, async (req, res) => {
  try {
    const force = req.query.force === 'true';
    const versionInfo = await versionManager.checkForUpdates(force);
    res.json({ success: true, ...versionInfo });
  } catch (err) {
    console.error('[API] Error checking version:', err);
    res.status(500).json({ error: 'Ошибка проверки версии: ' + err.message });
  }
});

app.post('/api/system/update', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const { branch = 'master', force = false } = req.body || {};
    const result = await versionManager.performUpdate({ branch, force });
    res.json(result);
  } catch (err) {
    console.error('[API] Error performing update:', err);
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/system/update-status', requireAuth, requireSuperAdmin, (req, res) => {
  res.json(versionManager.getUpdateStatus());
});

// Web Dev Server Detection (local & remote Anxdevkit parity)
app.get('/api/system/dev-ports', requireAuth, async (req, res) => {
  try {
    if (!req.user.isSuperAdmin && !req.user.canUsePreviewProxy) {
      return res.status(403).json({ error: 'Доступ к портам превью запрещён', ports: [] });
    }
    const serverId = resolveRequestedServerId(req);
    const projectId = req.query.projectId ? String(req.query.projectId) : null;
    if (serverId !== 'local') {
      const ports = await getRemoteListeningDevPorts(serverId, projectId);
      return res.json({ success: true, serverId, ports });
    }
    const ports = await getListeningDevPorts(projectId);
    res.json({ success: true, serverId: 'local', ports });
  } catch (err) {
    res.status(500).json({ error: err.message, ports: [] });
  }
});

// System Metrics for Terminal Remote Monitoring (local & remote Anxdevkit parity)
app.get('/api/system/metrics', requireAuth, async (req, res) => {
  try {
    if (!req.user.isSuperAdmin && !req.user.canViewServerMetrics) {
      return res.status(403).json({ error: 'Доступ к метрикам сервера запрещён' });
    }
    const serverId = resolveRequestedServerId(req);
    if (serverId !== 'local') {
      const raw = await remoteServerManager.callRpc(serverId, 'ops.metrics', {});
      const srv = remoteServerManager.getServer(serverId);
      const cores = raw.cpuCores || 1;
      const load1 = raw.loadAvg?.[0] || 0;
      const cpuPct = Math.min(100, Math.round((load1 / cores) * 1000) / 10);
      const metrics = {
        os: {
          hostname: raw.hostname || srv?.host || 'remote',
          platform: raw.platform || 'linux',
          arch: raw.arch || 'x64',
          release: srv?.osInfo?.osPretty || 'Linux (Anxdevkit)',
          uptimeSeconds: raw.uptimeSec || 0,
          formattedUptime: formatUptime(raw.uptimeSec || 0)
        },
        cpu: {
          usagePercent: cpuPct,
          model: raw.cpuModel || 'Remote CPU',
          cores,
          loadAvg: raw.loadAvg || [0, 0, 0]
        },
        memory: {
          totalBytes: raw.memory?.totalBytes || 0,
          availableBytes: raw.memory?.freeBytes || 0,
          usedBytes: raw.memory?.usedBytes || 0,
          usagePercent: raw.memory?.usedPercent || 0,
          formattedUsed: formatBytes(raw.memory?.usedBytes || 0),
          formattedTotal: formatBytes(raw.memory?.totalBytes || 0),
          swapTotalBytes: 0,
          swapUsedBytes: 0,
          swapUsagePercent: 0
        },
        disk: raw.disk
          ? {
              mount: raw.disk.mount,
              totalBytes: raw.disk.totalBytes,
              usedBytes: raw.disk.usedBytes,
              availableBytes: raw.disk.freeBytes,
              usagePercent: raw.disk.usedPercent,
              formattedUsed: formatBytes(raw.disk.usedBytes),
              formattedTotal: formatBytes(raw.disk.totalBytes)
            }
          : null,
        network: null,
        topProcesses: [],
        timestamp: Date.now(),
        serverId,
        serverName: srv?.name || null
      };
      return res.json({ success: true, serverId, metrics });
    }
    const force = req.query.force === 'true';
    const metrics = getSystemMetrics(force);
    res.json({ success: true, serverId: 'local', metrics });
  } catch (err) {
    console.error('[API] Error getting system metrics:', err);
    res.status(500).json({ error: err.message });
  }
});

// UX & Project Guard Telemetry (question cards + project scope guard stats)
const ALLOWED_TELEMETRY_CATEGORIES = new Set(['question_card', 'project_guard']);
const ALLOWED_TELEMETRY_EVENTS = new Set([
  'shown',
  'submit_option',
  'submit_custom',
  'submit_none_fit',
  'collapsed',
  'preflight_switch',
  'preflight_force',
  'preflight_cancel',
  'runtime_switch',
  'runtime_continue'
]);

app.post('/api/telemetry/ux', requireAuth, (req, res) => {
  try {
    const { category, eventType, projectId, conversationId, messageId, sourceBranch, details } = req.body || {};
    if (!ALLOWED_TELEMETRY_CATEGORIES.has(category) || !ALLOWED_TELEMETRY_EVENTS.has(eventType)) {
      return res.status(400).json({ error: 'Invalid telemetry category or eventType' });
    }
    const saved = dbRepo.recordUxTelemetryEvent({
      category,
      eventType,
      projectId: projectId || null,
      conversationId: conversationId || null,
      messageId: messageId || null,
      userId: req.user?.id || null,
      sourceBranch: sourceBranch || null,
      details: details && typeof details === 'object' ? details : null
    });
    res.json({ ok: true, id: saved?.id || null });
  } catch (err) {
    console.error('[Telemetry] Failed to save UX event:', err);
    res.status(500).json({ error: 'Failed to save telemetry event' });
  }
});

// Stage-2 Re-ranking classifier for borderline interactive question cards
app.post('/api/ux/verify-question', requireAuth, async (req, res) => {
  try {
    const { messageId, text, extractedPrompt, options } = req.body || {};
    const result = await verifyQuestionCardRerank({
      messageId: messageId ? String(messageId) : undefined,
      text: String(text || ''),
      extractedPrompt: String(extractedPrompt || ''),
      options: Array.isArray(options) ? options : []
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.json({ ok: true, isQuestion: true });
  }
});

app.get('/api/telemetry/ux/summary', requireAuth, requireSuperAdmin, (req, res) => {
  try {
    const days = Number(req.query.days) || 30;
    const category = typeof req.query.category === 'string' && req.query.category ? req.query.category : null;
    const limit = Number(req.query.limit) || 50;
    const summary = dbRepo.getUxTelemetrySummary({ days, category, limit });
    res.json({ ok: true, ...summary });
  } catch (err) {
    console.error('[Telemetry] Failed to read UX summary:', err);
    res.status(500).json({ error: 'Failed to read telemetry summary' });
  }
});

// Dev Preview Transparent Reverse Proxy (remote SSH tunnel FIRST, then local loopback)
app.use('/api/preview-proxy/remote/:serverId/:port', requireAuth, (req, res, next) => {
  if (!req.user.isSuperAdmin && !req.user.canUsePreviewProxy) {
    return res.status(403).send('Доступ к Web Preview запрещён вашими правами');
  }
  next();
}, handleRemotePreviewProxy);

app.use('/api/preview-proxy/:port', requireAuth, (req, res, next) => {
  if (!req.user.isSuperAdmin && !req.user.canUsePreviewProxy) {
    return res.status(403).send('Доступ к Web Preview запрещён вашими правами');
  }
  next();
}, handlePreviewProxy);

// WebSocket Connection handling with Authentication
wss.on('connection', (ws, req) => {
  // Extract token from query or cookies
  let token = null;
  const parsedUrl = new URL(req.url, 'http://localhost');
  token = parsedUrl.searchParams.get('token');

  if (!token && req.headers.cookie) {
    const cookies = Object.fromEntries(
      req.headers.cookie.split(';').map((c) => {
        const [k, ...v] = c.trim().split('=');
        return [k, decodeURIComponent(v.join('='))];
      })
    );
    token = cookies['pm_session'];
  }

  const session = validateSession(token);
  if (!session) {
    ws.send(JSON.stringify({ type: 'error', error: 'Authentication required' }));
    ws.close(4001, 'Unauthorized');
    return;
  }

  ws.authenticated = true;
  ws.user = session;
  ws.subscribedConversationId = null;

  ws.send(
    JSON.stringify({
      type: 'client_build_info',
      buildId: currentClientBuildId,
      bootId: SERVER_BOOT_ID
    })
  );

  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString());

      if (msg.type === 'subscribe') {
        const conv = dbRepo.getConversation(msg.conversationId);
        if (conv && !canAccessConversation(ws.user, conv, { allowAdminInspect: true })) {
          ws.send(JSON.stringify({ type: 'error', error: 'Нет доступа к этому диалогу' }));
          return;
        }
        ws.subscribedConversationId = msg.conversationId;

        // If there's an active session, sync state immediately to this client
        const active = getActiveSession(msg.conversationId);
        const queuedTurns = getQueuedTurns(msg.conversationId);
        if (active) {
          ws.send(
            JSON.stringify({
              type: 'sync_state',
              conversationId: msg.conversationId,
              isRunning: true,
              assistantMessageId: active.assistantMessageId,
              currentContent: active.accumulatedText,
              currentSteps: Array.from(active.stepMap.values()),
              queue: queuedTurns
            })
          );
        } else {
          ws.send(
            JSON.stringify({
              type: 'sync_state',
              conversationId: msg.conversationId,
              isRunning: false,
              queue: queuedTurns
            })
          );
        }

        // Sync saved draft for this user & conversation immediately on subscribe
        const uid = getWsUserId(ws.user);
        const existingDraft = dbRepo.getSessionDraft(uid, msg.conversationId);
        if (existingDraft) {
          ws.send(
            JSON.stringify({
              type: 'draft_synced',
              ...existingDraft,
              senderTabId: null,
            })
          );
        }
      }

      if (msg.type === 'draft_update' && msg.conversationId) {
        const conv = dbRepo.getConversation(msg.conversationId);
        if (conv && !canAccessConversation(ws.user, conv, { allowAdminInspect: true })) {
          return;
        }
        const uid = getWsUserId(ws.user);
        const saved = dbRepo.upsertSessionDraft(
          uid,
          msg.conversationId,
          msg.text || '',
          msg.quotes || [],
          msg.attachments || []
        );
        if (saved) {
          broadcastDraftToUser(uid, { ...saved, senderTabId: msg.senderTabId || null }, ws);
        }
      }

      if (msg.type === 'unsubscribe') {
        ws.subscribedConversationId = null;
      }

      // Terminal PTY Handlers (strictly gated by canUseTerminal + allowed CWD, local & remote Anxdevkit parity!)
      if (msg.type === 'terminal_init') {
        if (!ws.user.isSuperAdmin && !ws.user.canUseTerminal) {
          ws.send(JSON.stringify({ type: 'terminal_output', terminalId: msg.terminalId, data: '\r\n\x1b[31m⛔ Доступ к серверному терминалу запрещён вашими правами.\x1b[0m\r\n' }));
          ws.send(JSON.stringify({ type: 'terminal_exit', terminalId: msg.terminalId, code: 1 }));
          return;
        }

        const { terminalId, cwd, cols, rows, serverId } = msg;
        const targetServerId = serverId && String(serverId) !== 'local' ? String(serverId) : 'local';

        if (targetServerId !== 'local') {
          let effectiveCwd = cwd || null;
          if (!ws.user.isSuperAdmin) {
            const allowedRoots = getAllowedProjectPathsForUser(ws.user, targetServerId);
            if (!effectiveCwd || !isRemotePathWithinRoots(effectiveCwd, allowedRoots)) {
              effectiveCwd = allowedRoots[0] || '';
            }
            if (!effectiveCwd) {
              ws.send(JSON.stringify({ type: 'terminal_output', terminalId, data: '\r\n\x1b[31m⛔ Нет доступных проектов на этом удалённом сервере.\x1b[0m\r\n' }));
              ws.send(JSON.stringify({ type: 'terminal_exit', terminalId, code: 1 }));
              return;
            }
          }
          ws.activeTerminalId = terminalId;
          terminalManager
            .createRemoteTerminal({
              terminalId,
              serverId: targetServerId,
              cwd: effectiveCwd,
              cols: cols || 80,
              rows: rows || 24,
              onData: (data) => {
                if (ws.readyState === 1) {
                  ws.send(JSON.stringify({ type: 'terminal_output', terminalId, data }));
                }
              },
              onExit: (code) => {
                if (ws.readyState === 1) {
                  ws.send(JSON.stringify({ type: 'terminal_exit', terminalId, code }));
                }
              }
            })
            .catch((err) => {
              if (ws.readyState === 1) {
                ws.send(JSON.stringify({ type: 'terminal_output', terminalId, data: `\r\n\x1b[31m⛔ Ошибка удалённого терминала Anxdevkit: ${err.message}\x1b[0m\r\n` }));
                ws.send(JSON.stringify({ type: 'terminal_exit', terminalId, code: 1 }));
              }
            });
          return;
        }

        let effectiveCwd = cwd || os.homedir();
        if (!ws.user.isSuperAdmin) {
          const allowedRoots = getAllowedProjectPathsForUser(ws.user, 'local');
          if (!cwd || !isPathAllowedForUser(ws.user, cwd, allowedRoots)) {
            effectiveCwd = allowedRoots[0] || '';
          }
          if (!effectiveCwd) {
            ws.send(JSON.stringify({ type: 'terminal_exit', terminalId, code: 1 }));
            return;
          }
        }
        ws.activeTerminalId = terminalId;

        terminalManager.createTerminal({
          terminalId,
          cwd: effectiveCwd,
          cols: cols || 80,
          rows: rows || 24,
          onData: (data) => {
            if (ws.readyState === 1) {
              ws.send(JSON.stringify({ type: 'terminal_output', terminalId, data }));
            }
          },
          onExit: (code) => {
            if (ws.readyState === 1) {
              ws.send(JSON.stringify({ type: 'terminal_exit', terminalId, code }));
            }
          }
        });
      }

      if (msg.type === 'terminal_input') {
        if (!ws.user.isSuperAdmin && !ws.user.canUseTerminal) return;
        if (ws.activeTerminalId !== msg.terminalId) return;
        terminalManager.write(msg.terminalId, msg.data);
      }

      if (msg.type === 'terminal_resize') {
        if (!ws.user.isSuperAdmin && !ws.user.canUseTerminal) return;
        if (ws.activeTerminalId !== msg.terminalId) return;
        terminalManager.resize(msg.terminalId, msg.cols, msg.rows);
      }

      if (msg.type === 'terminal_close') {
        if (ws.activeTerminalId !== msg.terminalId && !ws.user.isSuperAdmin) return;
        terminalManager.closeTerminal(msg.terminalId);
        if (ws.activeTerminalId === msg.terminalId) {
          ws.activeTerminalId = null;
        }
      }
    } catch (err) {
      console.error('WS message error:', err);
    }
  });

  ws.on('close', () => {
    ws.subscribedConversationId = null;
    if (ws.activeTerminalId) {
      terminalManager.closeTerminal(ws.activeTerminalId);
      ws.activeTerminalId = null;
    }
  });
});

// Serve frontend build if exists
if (fs.existsSync(PUBLIC_DIR)) {
  app.use(
    express.static(PUBLIC_DIR, {
      setHeaders(res, filePath) {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      }
    })
  );
  app.use((req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(PUBLIC_INDEX_PATH);
  });
}

const PORT = process.env.PORT || 3050;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`[Gemini Project Management] Server listening on http://0.0.0.0:${PORT}`);
  startJokesScheduler();
  setTimeout(() => {
    try {
      const res = syncAgyTranscripts();
      console.log(`[TokenStats] Initial agy transcript sync: ${res.scannedFiles} files, ${res.importedTurns} turns, ${res.updatedMessages} messages updated`);
    } catch (err) {
      console.warn('[TokenStats] Initial sync failed:', err.message);
    }
  }, 1500).unref?.();
});

function gracefulShutdown() {
  telegramBot.stopPolling();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref?.();
}

process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);
