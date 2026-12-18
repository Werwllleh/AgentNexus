import crypto from 'node:crypto';
import express from 'express';
import { dbRepo } from './db.js';
import {
  ROLE_PRESETS,
  getRolePresetsList,
  hydrateUser,
  normalizeTelegramUsername,
  requireSuperAdmin,
  serializeUserForClient,
  getDefaultChatHydrogenModels
} from './rbac.js';
import {
  listActiveSessions,
  revokeSessionByPrefix,
  revokeUserSessions,
  revokeOtherUserSessions
} from './auth.js';
import {
  getAllActiveSessionsSummary,
  stopSession,
  stopSessionsForServer,
  broadcast
} from './sessionManager.js';
import { scanProjects } from './projectManager.js';
import { engineRegistry } from './engines/engineRegistry.js';
import { syncAgyTranscripts, getTokenAnalytics } from './tokenStatsManager.js';
import { accountManager } from './accountManager.js';
import { telegramBot } from './telegramBot.js';
import { logSecurityIncident } from './guardrails.js';
import { createGatewayAdminRouter } from './apiGateway.js';
import { remoteServerManager } from './remoteServerManager.js';
import { terminalManager } from './terminalManager.js';
import { auditLocalSecurityPosture, acceptLocalKeysBaseline } from './securityPosture.js';
import { getVaultStatus } from './vault.js';
import { PROXY_POLICY_LABELS, remoteProxyGateway } from './remoteProxyGateway.js';

const INVITE_TTL_MS = 72 * 60 * 60 * 1000; // 72 hours

function parseOptionalLimit(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number.parseInt(String(val), 10);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

function parseOptionalExpiresAt(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (Number.isFinite(num) && num > Date.now() - 86400_000) return Math.round(num);
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : null;
}

function serializeUserForAdmin(row, sessionCountMap) {
  const user = hydrateUser(row);
  if (!user) return null;
  const usage = dbRepo.getUserUsageCounts(user.id);
  const inviteLink = user.inviteToken ? telegramBot.buildInviteLink(user.inviteToken) : null;
  return {
    ...serializeUserForClient(user),
    inviteLink,
    inviteExpiresAt: user.inviteExpiresAt,
    activeSessionsCount: sessionCountMap.get(user.id) || 0,
    usage
  };
}

export function createProfileRouter() {
  const router = express.Router();

  // Current user's full profile, quota usage, and own active sessions
  router.get('/', async (req, res) => {
    try {
      const user = req.user;
      const usage = dbRepo.getUserUsageCounts(user.id);
      const sessions = listActiveSessions({ userId: user.id, currentToken: user.token });
      const allProjects = scanProjects();
      const allowedProjectList = user.isSuperAdmin
        ? allProjects.map((p) => ({ id: p.id, name: p.name }))
        : user.accessScope === 'all_projects'
        ? allProjects.map((p) => ({ id: p.id, name: p.name }))
        : user.accessScope === 'selected_projects'
        ? allProjects.filter((p) => user.allowedProjects.includes(p.id)).map((p) => ({ id: p.id, name: p.name }))
        : [];

      res.json({
        user: serializeUserForClient(user),
        usage,
        sessions,
        allowedProjectsDetail: allowedProjectList,
        botInfo: telegramBot.getBotInfo()
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Update own notification preferences
  router.patch('/preferences', (req, res) => {
    try {
      const { telegramNotifications, displayName } = req.body || {};
      const patch = {};
      if (typeof telegramNotifications === 'boolean') {
        patch.telegram_notifications = telegramNotifications;
      }
      if (typeof displayName === 'string' && displayName.trim().length >= 2) {
        patch.display_name = displayName.trim().slice(0, 60);
      }
      const updated = dbRepo.updateUser(req.user.id, patch);
      res.json({ success: true, user: serializeUserForClient(hydrateUser(updated)) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // Revoke one of own sessions
  router.delete('/sessions/:sessionId', (req, res) => {
    try {
      const ok = revokeSessionByPrefix(req.params.sessionId, req.user.id);
      if (!ok) return res.status(404).json({ error: 'Сессия не найдена' });
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Revoke all other own sessions (keep current device)
  router.post('/sessions/revoke-others', (req, res) => {
    try {
      const revokedCount = revokeOtherUserSessions(req.user.id, req.user.token);
      res.json({ success: true, revokedCount });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Generate Telegram self-bind link for SuperAdmin
  router.post('/telegram/bind-link', requireSuperAdmin, (req, res) => {
    try {
      const botInfo = telegramBot.getBotInfo();
      if (!botInfo.configured || !botInfo.username) {
        return res.status(503).json({ error: 'Telegram-бот не настроен или не подключён' });
      }
      const token = crypto.randomBytes(16).toString('hex');
      const expiresAt = Date.now() + 15 * 60 * 1000;
      dbRepo.setAdminSetting('superadmin_bind_token', { token, expiresAt });
      const bindLink = telegramBot.buildAdminBindLink(token);
      res.json({ success: true, bindLink, botUsername: botInfo.username, expiresAt });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}

export function createAdminRouter() {
  const router = express.Router();
  router.use(requireSuperAdmin);
  router.use('/gateway', createGatewayAdminRouter());

  // Dashboard Overview
  router.get('/overview', async (req, res) => {
    try {
      const users = dbRepo.getAllUsers().map((r) => hydrateUser(r));
      const webSessions = listActiveSessions({ currentToken: req.user.token });
      const runningAgents = getAllActiveSessionsSummary();
      const now = Date.now();
      const incidents24h = dbRepo.getSecurityIncidentCountSince(now - 24 * 60 * 60 * 1000);
      const stats24h = dbRepo.getUsageStats(now - 24 * 60 * 60 * 1000);

      res.json({
        usersTotal: users.length,
        usersActive: users.filter((u) => u.status === 'active').length,
        usersInvited: users.filter((u) => u.status === 'invited').length,
        usersBlocked: users.filter((u) => u.status === 'blocked' || u.status === 'expired').length,
        webSessionsCount: webSessions.length,
        runningAgentsCount: runningAgents.length,
        incidents24h,
        requests24h: stats24h.total,
        botInfo: telegramBot.getBotInfo()
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Catalog: Role Presets + All Projects + All Models (for Admin UI pickers, zero hardcode)
  router.get('/catalog', async (req, res) => {
    try {
      const engines = await engineRegistry.getAllAsync(false);
      const projects = scanProjects().map((p) => ({
        id: p.id,
        name: p.name,
        path: p.path,
        category: p.category,
        gitBranch: p.gitBranch
      }));
      res.json({
        presets: getRolePresetsList(),
        projects,
        engines,
        defaultChatHydrogenModels: getDefaultChatHydrogenModels(engines),
        botInfo: telegramBot.getBotInfo(),
        settings: {
          publicUrl: dbRepo.getAdminSetting('public_url', process.env.APP_PUBLIC_URL || ''),
          defaultDailyLimit: dbRepo.getAdminSetting('default_daily_limit', 50),
          defaultWeeklyLimit: dbRepo.getAdminSetting('default_weekly_limit', 250)
        }
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // List all users
  router.get('/users', (req, res) => {
    try {
      const sessions = listActiveSessions();
      const sessionCountMap = new Map();
      for (const s of sessions) {
        sessionCountMap.set(s.userId, (sessionCountMap.get(s.userId) || 0) + 1);
      }
      const rows = dbRepo.getAllUsers();
      const users = rows.map((r) => serializeUserForAdmin(r, sessionCountMap));
      res.json({ users });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Invite a new user by Telegram @username
  router.post('/users/invite', (req, res) => {
    try {
      const body = req.body || {};
      const tgUsername = normalizeTelegramUsername(body.telegramUsername);
      if (!tgUsername || !/^[a-z0-9_]{3,32}$/.test(tgUsername)) {
        return res.status(400).json({ error: 'Укажите корректный Telegram @username (латиница, цифры, _)' });
      }

      const existing = dbRepo.getUserByTelegramUsername(tgUsername);
      if (existing) {
        return res.status(409).json({ error: `Пользователь @${tgUsername} уже существует в системе` });
      }

      const presetKey = body.rolePreset && ROLE_PRESETS[body.rolePreset] ? body.rolePreset : 'guest_chat';
      const preset = ROLE_PRESETS[presetKey];

      const id = crypto.randomUUID();
      const inviteToken = crypto.randomBytes(18).toString('base64url');
      const inviteExpiresAt = Date.now() + INVITE_TTL_MS;

      const accessScope = ['chat_only', 'selected_projects', 'all_projects'].includes(body.accessScope)
        ? body.accessScope
        : preset.access_scope;

      const projectRole = ['viewer', 'developer'].includes(body.projectRole)
        ? body.projectRole
        : preset.project_role;

      const allowedProjects = Array.isArray(body.allowedProjects)
        ? body.allowedProjects.map(String)
        : preset.allowed_projects;

      const modelPolicy = body.modelPolicy && typeof body.modelPolicy === 'object'
        ? {
            chatMode: body.modelPolicy.chatMode || 'hydrogen_default',
            chatModels: Array.isArray(body.modelPolicy.chatModels) ? body.modelPolicy.chatModels : [],
            projectMode: body.modelPolicy.projectMode || 'all',
            projectModels: Array.isArray(body.modelPolicy.projectModels) ? body.modelPolicy.projectModels : [],
            allowedEngines: Array.isArray(body.modelPolicy.allowedEngines) && body.modelPolicy.allowedEngines.length > 0
              ? body.modelPolicy.allowedEngines
              : preset.model_policy.allowedEngines
          }
        : preset.model_policy;

      const createdRow = dbRepo.createUser({
        id,
        role: 'member',
        display_name: (body.displayName || '').trim() || `@${tgUsername}`,
        telegram_username: tgUsername,
        status: 'invited',
        invite_token: inviteToken,
        invite_expires_at: inviteExpiresAt,
        access_scope: accessScope,
        allowed_projects: allowedProjects,
        project_role: projectRole,
        can_use_chat: body.canUseChat !== undefined ? Boolean(body.canUseChat) : preset.can_use_chat,
        can_use_terminal: body.canUseTerminal !== undefined ? Boolean(body.canUseTerminal) : preset.can_use_terminal,
        can_use_git_write: body.canUseGitWrite !== undefined ? Boolean(body.canUseGitWrite) : preset.can_use_git_write,
        can_manage_projects: body.canManageProjects !== undefined ? Boolean(body.canManageProjects) : preset.can_manage_projects,
        can_view_server_metrics: body.canViewServerMetrics !== undefined ? Boolean(body.canViewServerMetrics) : preset.can_view_server_metrics,
        can_import_cli_sessions: body.canImportCliSessions !== undefined ? Boolean(body.canImportCliSessions) : preset.can_import_cli_sessions,
        can_use_preview_proxy: body.canUsePreviewProxy !== undefined ? Boolean(body.canUsePreviewProxy) : preset.can_use_preview_proxy,
        model_policy: modelPolicy,
        daily_request_limit: body.dailyRequestLimit !== undefined ? parseOptionalLimit(body.dailyRequestLimit) : preset.daily_request_limit,
        weekly_request_limit: body.weeklyRequestLimit !== undefined ? parseOptionalLimit(body.weeklyRequestLimit) : preset.weekly_request_limit,
        max_concurrent_sessions: Math.min(Math.max(Number.parseInt(String(body.maxConcurrentSessions ?? preset.max_concurrent_sessions), 10) || 1, 1), 10),
        expires_at: parseOptionalExpiresAt(body.expiresAt),
        telegram_notifications: body.telegramNotifications !== false,
        role_preset: presetKey
      });

      logSecurityIncident({
        ip: req.ip || 'admin',
        userId: req.user.id,
        prompt: `Invited @${tgUsername} (scope=${accessScope}, preset=${presetKey})`,
        category: 'admin_user_invite',
        reason: `Приглашён пользователь @${tgUsername}`
      });

      const inviteLink = telegramBot.buildInviteLink(inviteToken);
      const userObj = serializeUserForAdmin(createdRow, new Map());

      res.json({
        success: true,
        user: userObj,
        inviteLink,
        botUsername: telegramBot.getBotInfo().username
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // Update user permissions, quotas, status, expiration
  router.patch('/users/:id', (req, res) => {
    try {
      const targetId = req.params.id;
      const existing = dbRepo.getUserById(targetId);
      if (!existing) return res.status(404).json({ error: 'Пользователь не найден' });
      if (existing.role === 'superadmin') {
        // SuperAdmin can only update display_name or telegram_notifications here
        const patch = {};
        if (typeof req.body?.displayName === 'string' && req.body.displayName.trim()) {
          patch.display_name = req.body.displayName.trim().slice(0, 60);
        }
        if (typeof req.body?.telegramNotifications === 'boolean') {
          patch.telegram_notifications = req.body.telegramNotifications;
        }
        const updated = dbRepo.updateUser(targetId, patch);
        return res.json({ success: true, user: serializeUserForAdmin(updated, new Map()) });
      }

      const b = req.body || {};
      const patch = {};
      if (typeof b.displayName === 'string' && b.displayName.trim()) {
        patch.display_name = b.displayName.trim().slice(0, 60);
      }
      if (b.telegramUsername !== undefined) {
        const clean = normalizeTelegramUsername(b.telegramUsername);
        if (!clean || !/^[a-z0-9_]{3,32}$/.test(clean)) {
          return res.status(400).json({ error: 'Некорректный Telegram @username' });
        }
        const clash = dbRepo.getUserByTelegramUsername(clean);
        if (clash && clash.id !== targetId) {
          return res.status(409).json({ error: `Username @${clean} уже занят` });
        }
        patch.telegram_username = clean;
      }
      if (['invited', 'active', 'blocked', 'expired'].includes(b.status)) {
        patch.status = b.status;
        if (b.status === 'blocked' || b.status === 'expired') {
          revokeUserSessions(targetId);
        }
      }
      if (['chat_only', 'selected_projects', 'all_projects'].includes(b.accessScope)) {
        patch.access_scope = b.accessScope;
      }
      if (Array.isArray(b.allowedProjects)) {
        patch.allowed_projects = b.allowedProjects.map(String);
      }
      if (['viewer', 'developer'].includes(b.projectRole)) {
        patch.project_role = b.projectRole;
      }
      if (b.canUseChat !== undefined) patch.can_use_chat = Boolean(b.canUseChat);
      if (b.canUseTerminal !== undefined) patch.can_use_terminal = Boolean(b.canUseTerminal);
      if (b.canUseGitWrite !== undefined) patch.can_use_git_write = Boolean(b.canUseGitWrite);
      if (b.canManageProjects !== undefined) patch.can_manage_projects = Boolean(b.canManageProjects);
      if (b.canViewServerMetrics !== undefined) patch.can_view_server_metrics = Boolean(b.canViewServerMetrics);
      if (b.canImportCliSessions !== undefined) patch.can_import_cli_sessions = Boolean(b.canImportCliSessions);
      if (b.canUsePreviewProxy !== undefined) patch.can_use_preview_proxy = Boolean(b.canUsePreviewProxy);
      if (b.modelPolicy && typeof b.modelPolicy === 'object') {
        patch.model_policy = b.modelPolicy;
      }
      if (b.dailyRequestLimit !== undefined) {
        patch.daily_request_limit = parseOptionalLimit(b.dailyRequestLimit);
      }
      if (b.weeklyRequestLimit !== undefined) {
        patch.weekly_request_limit = parseOptionalLimit(b.weeklyRequestLimit);
      }
      if (b.maxConcurrentSessions !== undefined) {
        patch.max_concurrent_sessions = Math.min(Math.max(Number.parseInt(String(b.maxConcurrentSessions), 10) || 1, 1), 10);
      }
      if (b.expiresAt !== undefined) {
        patch.expires_at = parseOptionalExpiresAt(b.expiresAt);
        // If extending expiration on an expired user, restore active status if TG bound
        if (existing.status === 'expired' && (!patch.expires_at || patch.expires_at > Date.now())) {
          patch.status = existing.telegram_chat_id ? 'active' : 'invited';
        }
      }
      if (typeof b.telegramNotifications === 'boolean') {
        patch.telegram_notifications = b.telegramNotifications;
      }
      if (typeof b.rolePreset === 'string') {
        patch.role_preset = b.rolePreset;
      }

      const updated = dbRepo.updateUser(targetId, patch);
      logSecurityIncident({
        ip: req.ip || 'admin',
        userId: req.user.id,
        prompt: `Updated user @${updated.telegram_username || targetId}`,
        category: 'admin_user_update',
        reason: `Изменены права/статус пользователя @${updated.telegram_username || targetId}`
      });

      const sessions = listActiveSessions({ userId: targetId });
      const countMap = new Map([[targetId, sessions.length]]);
      res.json({ success: true, user: serializeUserForAdmin(updated, countMap) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // Regenerate invite link
  router.post('/users/:id/reinvite', (req, res) => {
    try {
      const existing = dbRepo.getUserById(req.params.id);
      if (!existing || existing.role === 'superadmin') {
        return res.status(404).json({ error: 'Пользователь не найден' });
      }
      const inviteToken = crypto.randomBytes(18).toString('base64url');
      const inviteExpiresAt = Date.now() + INVITE_TTL_MS;
      const updated = dbRepo.updateUser(existing.id, {
        invite_token: inviteToken,
        invite_expires_at: inviteExpiresAt,
        status: existing.telegram_chat_id ? existing.status : 'invited'
      });
      res.json({
        success: true,
        inviteLink: telegramBot.buildInviteLink(inviteToken),
        user: serializeUserForAdmin(updated, new Map())
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Revoke all web sessions of a user
  router.post('/users/:id/revoke-sessions', (req, res) => {
    try {
      const count = revokeUserSessions(req.params.id);
      res.json({ success: true, revokedCount: count });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Delete user
  router.delete('/users/:id', (req, res) => {
    try {
      const existing = dbRepo.getUserById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Пользователь не найден' });
      if (existing.role === 'superadmin') {
        return res.status(400).json({ error: 'Нельзя удалить учётную запись суперадминистратора' });
      }
      const ok = dbRepo.deleteUser(existing.id);
      logSecurityIncident({
        ip: req.ip || 'admin',
        userId: req.user.id,
        prompt: `Deleted user @${existing.telegram_username || existing.id}`,
        category: 'admin_user_delete',
        reason: `Удалён пользователь @${existing.telegram_username || existing.id}`
      });
      res.json({ success: ok });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Active web sessions + running AI sessions
  router.get('/sessions', (req, res) => {
    try {
      res.json({
        webSessions: listActiveSessions({ currentToken: req.user.token }),
        runningAgents: getAllActiveSessionsSummary()
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Revoke specific web session
  router.delete('/sessions/:sessionId', (req, res) => {
    try {
      const ok = revokeSessionByPrefix(req.params.sessionId);
      if (!ok) return res.status(404).json({ error: 'Сессия не найдена' });
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Force-stop any running AI agent session
  router.post('/agent-sessions/:conversationId/stop', (req, res) => {
    try {
      const stopped = stopSession(req.params.conversationId);
      res.json({ success: stopped });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // All AI conversations across all users (with problematic filter + agy_id / id / owner search)
  router.get('/conversations', (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      const filter = String(req.query.filter || 'all');
      const limit = Number.parseInt(String(req.query.limit || '100'), 10) || 100;
      const activeSummary = getAllActiveSessionsSummary();
      const activeIds = new Set(activeSummary.map((a) => a.conversationId));
      const projectsList = scanProjects();
      const projMap = new Map(projectsList.map((p) => [p.id, p]));

      let rows = dbRepo.getAdminConversations({ q, filter, limit }).map((c) => {
        const isRunning = activeIds.has(c.id);
        const isChat = c.project_id === 'chat-general';
        const hasErr = Boolean(c.last_error && String(c.last_error).trim());
        const msgErr = c.last_message_status === 'error' || c.last_message_status === 'stopped';
        const contentWarn =
          typeof c.last_message_content === 'string' &&
          (c.last_message_content.includes('ЗАЩИТА ГРАНИЦ ПРОЕКТА') ||
            c.last_message_content.includes('СИСТЕМА БЕЗОПАСНОСТИ'));
        return {
          id: c.id,
          agyId: c.agy_id || null,
          canonicalId: c.agy_id || c.id,
          projectId: c.project_id,
          projectName: isChat ? 'AI Чат' : (projMap.get(c.project_id)?.name || c.project_id),
          title: c.title || 'Без названия',
          status: isRunning ? 'running' : c.status,
          isRunning,
          lastError: c.last_error || null,
          lastMessageStatus: c.last_message_status || null,
          lastMessagePreview: String(c.last_message_content || '').replace(/\s+/g, ' ').trim().slice(0, 160),
          isProblematic: hasErr || c.status === 'error' || msgErr || contentWarn,
          engine: c.engine || 'gemini',
          model: c.model || null,
          ownerUserId: c.owner_user_id || 'superadmin',
          ownerDisplayName: c.owner_display_name || (c.owner_user_id === 'superadmin' ? 'SuperAdmin' : c.owner_user_id),
          ownerTelegramUsername: c.owner_telegram_username || null,
          createdAt: c.created_at,
          updatedAt: c.updated_at
        };
      });

      if (filter === 'active') {
        rows = rows.filter((r) => r.isRunning);
      }

      res.json({ conversations: rows });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Direct lookup by agy_id or internal conversation id (for instant admin connect)
  router.get('/conversations/lookup', (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      if (!q) return res.status(400).json({ error: 'Укажите agy_id или ID сессии' });
      const conv = dbRepo.getConversationByIdOrAgyId(q);
      if (!conv) return res.status(404).json({ error: `Сессия «${q}» не найдена` });
      const owner = conv.owner_user_id ? dbRepo.getUserById(conv.owner_user_id) : null;
      const proj = conv.project_id === 'chat-general'
        ? { id: 'chat-general', name: 'AI Чат' }
        : scanProjects().find((p) => p.id === conv.project_id);
      res.json({
        success: true,
        conversation: {
          id: conv.id,
          agyId: conv.agy_id || null,
          canonicalId: conv.agy_id || conv.id,
          projectId: conv.project_id,
          projectName: proj?.name || conv.project_id,
          title: conv.title || 'Без названия',
          status: conv.status,
          lastError: conv.last_error || null,
          ownerUserId: conv.owner_user_id || 'superadmin',
          ownerDisplayName: owner?.display_name || conv.owner_user_id || 'SuperAdmin',
          ownerTelegramUsername: owner?.telegram_username || null,
          updatedAt: conv.updated_at
        }
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Security & Audit Logs
  router.get('/audit', (req, res) => {
    try {
      const limit = Number.parseInt(String(req.query.limit || '100'), 10) || 100;
      const userId = req.query.userId ? String(req.query.userId) : null;
      const category = req.query.category ? String(req.query.category) : null;
      const logs = dbRepo.getSecurityAuditLogs({ limit, userId, category });
      res.json({ logs });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Usage & Token Statistics (24h / 7d / 30d / all)
  router.get('/stats', (req, res) => {
    try {
      const range = String(req.query.range || '7d');
      const now = Date.now();
      const msMap = {
        '24h': 24 * 60 * 60 * 1000,
        '7d': 7 * 24 * 60 * 60 * 1000,
        '30d': 30 * 24 * 60 * 60 * 1000
      };
      const sinceTs = range === 'all' ? 0 : now - (msMap[range] || msMap['7d']);
      const syncInfo = syncAgyTranscripts();
      const stats = dbRepo.getUsageStats(sinceTs);
      const tokens = getTokenAnalytics({ sinceTimestamp: sinceTs });
      res.json({ range, ...stats, tokens, syncInfo });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Force resync all agy transcript logs into token statistics DB
  router.post('/stats/sync', (req, res) => {
    try {
      const syncInfo = syncAgyTranscripts({ force: true });
      res.json({ success: true, ...syncInfo });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Global Admin Settings
  router.patch('/settings', (req, res) => {
    try {
      const { publicUrl, defaultDailyLimit, defaultWeeklyLimit } = req.body || {};
      if (publicUrl !== undefined) {
        dbRepo.setAdminSetting('public_url', String(publicUrl || '').trim());
      }
      if (defaultDailyLimit !== undefined) {
        dbRepo.setAdminSetting('default_daily_limit', parseOptionalLimit(defaultDailyLimit));
      }
      if (defaultWeeklyLimit !== undefined) {
        dbRepo.setAdminSetting('default_weekly_limit', parseOptionalLimit(defaultWeeklyLimit));
      }
      res.json({ success: true, settings: dbRepo.getAllAdminSettings() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // ==================== Engine Subscription Accounts (SuperAdmin) ====================
  router.get('/accounts', async (req, res) => {
    try {
      const engine = req.query.engine ? String(req.query.engine) : null;
      const refresh = req.query.refresh === 'true';
      const accounts = refresh
        ? await accountManager.refreshAllAccountsQuotas({ engine, force: true })
        : accountManager.listAccounts(engine);
      res.json({ accounts });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/accounts', (req, res) => {
    try {
      const { engine, label, email, apiKey, oauthToken, makeActive } = req.body || {};
      const account = accountManager.createAccount({
        engine,
        label,
        email,
        apiKey,
        oauthToken,
        makeActive: Boolean(makeActive)
      });
      logSecurityIncident({
        ip: req.ip || 'unknown',
        userId: req.user?.id || 'superadmin',
        category: 'account_management',
        reason: `Создан аккаунт подписки ${account.engine}: ${account.label} (${account.id})`
      });
      res.json({ success: true, account });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.patch('/accounts/:id', (req, res) => {
    try {
      const { label, email, apiKey, oauthToken } = req.body || {};
      const account = accountManager.updateAccount(req.params.id, { label, email, apiKey, oauthToken });
      logSecurityIncident({
        ip: req.ip || 'unknown',
        userId: req.user?.id || 'superadmin',
        category: 'account_management',
        reason: `Обновлён аккаунт ${account.engine}: ${account.label} (${account.id})`
      });
      res.json({ success: true, account });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/accounts/:id/activate', (req, res) => {
    try {
      const account = accountManager.activateAccount(req.params.id);
      if (account.engine === 'gemini') {
        const gem = engineRegistry.get('gemini');
        gem?.invalidateModelsCache?.();
      }
      logSecurityIncident({
        ip: req.ip || 'unknown',
        userId: req.user?.id || 'superadmin',
        category: 'account_management',
        reason: `Переключён активный аккаунт ${account.engine} -> ${account.label} (${account.id})`
      });
      broadcast({
        type: 'account_switched',
        engine: account.engine,
        accountId: account.id,
        label: account.label
      });
      res.json({ success: true, account });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/accounts/:id/check', async (req, res) => {
    try {
      const account = await accountManager.checkAccountStatus(req.params.id, { force: true });
      res.json({ success: true, account });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/accounts/:id', (req, res) => {
    try {
      const existing = dbRepo.getEngineAccount(req.params.id);
      accountManager.deleteAccount(req.params.id);
      if (existing) {
        logSecurityIncident({
          ip: req.ip || 'unknown',
          userId: req.user?.id || 'superadmin',
          category: 'account_management',
          reason: `Удалён аккаунт ${existing.engine}: ${existing.label} (${existing.id})`
        });
      }
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/accounts/:id/auth/start', (req, res) => {
    try {
      const status = accountManager.startAccountAuth(req.params.id);
      res.json({ success: true, ...status });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/accounts/:id/auth/status', async (req, res) => {
    try {
      const status = await accountManager.getAccountAuthStatus(req.params.id);
      res.json({ success: true, ...status });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/accounts/:id/auth/input', (req, res) => {
    try {
      const { input } = req.body || {};
      const result = accountManager.sendAccountAuthInput(req.params.id, input);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/accounts/:id/auth/cancel', (req, res) => {
    try {
      const cancelled = accountManager.cancelAccountAuth(req.params.id);
      res.json({ success: cancelled });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // =========================================================================
  // Remote Servers & Anxdevkit Management (SuperAdmin ONLY)
  // =========================================================================
  const requireSecureTransportForSecrets = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    const hostHdr = String(req.headers.host || '').toLowerCase();
    const isLocalhost =
      hostHdr.startsWith('127.0.0.1') ||
      hostHdr.startsWith('localhost') ||
      hostHdr.startsWith('[::1]');
    if (process.env.NODE_ENV === 'production' && !req.secure && proto !== 'https' && !isLocalhost) {
      return res.status(426).json({
        error: 'Передача SSH-учётных данных разрешена исключительно по защищённому HTTPS соединению.'
      });
    }
    next();
  };

  router.get('/servers', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const servers = remoteServerManager.listServers();
      const vaultStatus = getVaultStatus();
      res.json({
        servers,
        vaultStatus,
        proxyPolicyLabels: PROXY_POLICY_LABELS,
        hasGlobalUpstreamProxy: Boolean(process.env.REMOTE_UPSTREAM_PROXY)
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/servers/probe', requireSecureTransportForSecrets, async (req, res) => {
    try {
      const { host, port } = req.body || {};
      const probe = await remoteServerManager.probeHostKey({ host, port });
      res.json({ success: true, probe });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/servers', requireSecureTransportForSecrets, async (req, res) => {
    try {
      const server = await remoteServerManager.createServer(req.body || {});
      logSecurityIncident({
        ip: req.ip || 'unknown',
        userId: req.user?.id || 'superadmin',
        prompt: `Added remote server ${server.name} (${server.host}:${server.port})`,
        category: 'remote_server_management',
        reason: `Добавлен удалённый сервер "${server.name}" (${server.host}:${server.port}, fingerprint: ${server.hostKeyFingerprint})`
      });
      res.status(201).json({ success: true, server });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.patch('/servers/:id', requireSecureTransportForSecrets, (req, res) => {
    try {
      const server = remoteServerManager.updateServerPolicy(req.params.id, req.body || {});
      res.json({ success: true, server });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/servers/:id/install-devkit', requireSecureTransportForSecrets, async (req, res) => {
    const logs = [];
    try {
      const { purgeBootstrapPassword = true } = req.body || {};
      const server = await remoteServerManager.installDevkit(req.params.id, {
        purgeBootstrapPassword: purgeBootstrapPassword !== false,
        onLog: (line) => logs.push({ ts: Date.now(), text: line })
      });
      logSecurityIncident({
        ip: req.ip || 'unknown',
        userId: req.user?.id || 'superadmin',
        prompt: `Installed Anxdevkit on ${server.name}`,
        category: 'remote_server_management',
        reason: `Установлен Anxdevkit v${server.devkitVersion} на "${server.name}" (passwordPurged=${server.bootstrapPasswordPurged})`
      });
      res.json({ success: true, server, logs });
    } catch (err) {
      res.status(400).json({ error: err.message, logs });
    }
  });

  router.post('/servers/:id/test', async (req, res) => {
    try {
      const result = await remoteServerManager.testServer(req.params.id);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/servers/:id/disconnect', (req, res) => {
    try {
      remoteServerManager.disconnectServer(req.params.id);
      res.json({ success: true, server: remoteServerManager.getServer(req.params.id) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/servers/:id/revoke', async (req, res) => {
    try {
      const { uninstallRemote = true, deleteRecord = false } = req.body || {};
      const existing = remoteServerManager.getServer(req.params.id);
      stopSessionsForServer(req.params.id);
      terminalManager.closeTerminalsForServer(req.params.id);
      const result = await remoteServerManager.revokeServer(req.params.id, {
        uninstallRemote: uninstallRemote !== false,
        deleteRecord: Boolean(deleteRecord)
      });
      logSecurityIncident({
        ip: req.ip || 'unknown',
        userId: req.user?.id || 'superadmin',
        prompt: `Revoked remote server ${existing?.name || req.params.id}`,
        category: 'remote_server_killswitch',
        reason: `Отозван удалённый сервер "${existing?.name || req.params.id}" (remoteUninstalled=${result.remoteUninstalled}, deleted=${Boolean(deleteRecord)})`
      });
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/servers/:id', async (req, res) => {
    try {
      const existing = remoteServerManager.getServer(req.params.id);
      stopSessionsForServer(req.params.id);
      terminalManager.closeTerminalsForServer(req.params.id);
      const result = await remoteServerManager.revokeServer(req.params.id, {
        uninstallRemote: true,
        deleteRecord: true
      });
      logSecurityIncident({
        ip: req.ip || 'unknown',
        userId: req.user?.id || 'superadmin',
        prompt: `Deleted remote server ${existing?.name || req.params.id}`,
        category: 'remote_server_management',
        reason: `Удалён удалённый сервер "${existing?.name || req.params.id}"`
      });
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/servers/:id/proxy-audit', (req, res) => {
    try {
      const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 80));
      const events = dbRepo.listRemoteProxyAudit(req.params.id, limit);
      const activeGrants = remoteProxyGateway.getActiveGrantsSummary(req.params.id);
      res.json({ events, activeGrants });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/servers/:id/metrics', async (req, res) => {
    try {
      const metrics = await remoteServerManager.callRpc(req.params.id, 'ops.metrics', {});
      res.json(metrics);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // =========================================================================
  // QGA, SSHD & authorized_keys Security Posture Audit (Local & Remote)
  // =========================================================================
  router.get('/security-posture/local', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const report = await auditLocalSecurityPosture({ notifyOnDrift: true });
      res.json({ success: true, report });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/security-posture/local/accept-baseline', async (req, res) => {
    try {
      const report = await acceptLocalKeysBaseline();
      logSecurityIncident({
        ip: req.ip || 'unknown',
        userId: req.user?.id || 'superadmin',
        prompt: 'Accepted local authorized_keys baseline',
        category: 'security_posture',
        reason: `Зафиксирован эталон authorized_keys локального сервера (${report.authorizedKeys.count} ключей)`
      });
      res.json({ success: true, report });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/servers/:id/security-audit', async (req, res) => {
    try {
      const report = await remoteServerManager.auditServerSecurity(req.params.id, { notifyOnDrift: true });
      res.json({ success: true, report, server: remoteServerManager.getServer(req.params.id) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/servers/:id/accept-keys-baseline', async (req, res) => {
    try {
      const report = await remoteServerManager.acceptServerKeysBaseline(req.params.id);
      const srv = remoteServerManager.getServer(req.params.id);
      logSecurityIncident({
        ip: req.ip || 'unknown',
        userId: req.user?.id || 'superadmin',
        prompt: `Accepted remote authorized_keys baseline for ${srv?.name || req.params.id}`,
        category: 'security_posture',
        reason: `Зафиксирован эталон authorized_keys для "${srv?.name || req.params.id}" (${report.authorizedKeys.count} ключей)`
      });
      res.json({ success: true, report, server: srv });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  return router;
}
