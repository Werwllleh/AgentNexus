import fs from 'node:fs';
import path from 'node:path';
import { db, dbRepo } from './db.js';
import { CHAT_PROJECT_ID } from './projectManager.js';

/**
 * Matches Hydrogen models up to HIGH (low, medium, high — strictly excludes xhigh/max/auto).
 */
export const HYDROGEN_UP_TO_HIGH_REGEX = /^gemini-4-hydrogen-(low|medium|high)$/i;
const HYDROGEN_FALLBACK_IDS = [
  'gemini-4-hydrogen-low',
  'gemini-4-hydrogen-medium',
  'gemini-4-hydrogen-high'
];

export const ROLE_PRESETS = {
  guest_chat: {
    id: 'guest_chat',
    name: 'Гость (AI Чат • Hydrogen)',
    description: 'Только изолированный AI Чат без доступа к серверу и проектам. Модели Hydrogen (до High).',
    access_scope: 'chat_only',
    allowed_projects: [],
    project_role: 'viewer',
    can_use_chat: true,
    can_use_terminal: false,
    can_use_git_write: false,
    can_manage_projects: false,
    can_view_server_metrics: false,
    can_import_cli_sessions: false,
    can_use_preview_proxy: false,
    model_policy: {
      chatMode: 'hydrogen_default',
      chatModels: [],
      projectMode: 'custom',
      projectModels: [],
      allowedEngines: ['gemini']
    },
    daily_request_limit: 50,
    weekly_request_limit: 250,
    max_concurrent_sessions: 1
  },
  viewer_project: {
    id: 'viewer_project',
    name: 'Наблюдатель (Read-Only / Plan)',
    description: 'Просмотр файлов, Git-статуса и работа с агентом только в режиме Plan (без правок кода и терминала).',
    access_scope: 'selected_projects',
    allowed_projects: [],
    project_role: 'viewer',
    can_use_chat: true,
    can_use_terminal: false,
    can_use_git_write: false,
    can_manage_projects: false,
    can_view_server_metrics: false,
    can_import_cli_sessions: false,
    can_use_preview_proxy: false,
    model_policy: {
      chatMode: 'hydrogen_default',
      chatModels: [],
      projectMode: 'all',
      projectModels: [],
      allowedEngines: ['gemini', 'claude', 'openai']
    },
    daily_request_limit: 100,
    weekly_request_limit: 500,
    max_concurrent_sessions: 2
  },
  developer_project: {
    id: 'developer_project',
    name: 'Разработчик (Выбранные проекты)',
    description: 'Полная работа с кодом и Git в выделенных проектах + AI Чат (Hydrogen по умолчанию). Без терминала.',
    access_scope: 'selected_projects',
    allowed_projects: [],
    project_role: 'developer',
    can_use_chat: true,
    can_use_terminal: false,
    can_use_git_write: true,
    can_manage_projects: false,
    can_view_server_metrics: false,
    can_import_cli_sessions: false,
    can_use_preview_proxy: false,
    model_policy: {
      chatMode: 'hydrogen_default',
      chatModels: [],
      projectMode: 'all',
      projectModels: [],
      allowedEngines: ['gemini', 'claude', 'openai']
    },
    daily_request_limit: 200,
    weekly_request_limit: 1000,
    max_concurrent_sessions: 3
  },
  projects_admin: {
    id: 'projects_admin',
    name: 'Админ проектов (Все проекты)',
    description: 'Управление всеми проектами на сервере, Git, добавление папок и метрики. Без админ-панели.',
    access_scope: 'all_projects',
    allowed_projects: [],
    project_role: 'developer',
    can_use_chat: true,
    can_use_terminal: false,
    can_use_git_write: true,
    can_manage_projects: true,
    can_view_server_metrics: true,
    can_import_cli_sessions: false,
    can_use_preview_proxy: true,
    model_policy: {
      chatMode: 'all',
      chatModels: [],
      projectMode: 'all',
      projectModels: [],
      allowedEngines: ['gemini', 'claude', 'openai']
    },
    daily_request_limit: null,
    weekly_request_limit: null,
    max_concurrent_sessions: 4
  }
};

export function getRolePresetsList() {
  return Object.values(ROLE_PRESETS);
}

export function normalizeTelegramUsername(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw.trim().replace(/^@+/, '').toLowerCase();
}

export function getDefaultChatHydrogenModels(engines = []) {
  const gemini = engines.find((e) => e.id === 'gemini');
  if (gemini && Array.isArray(gemini.models)) {
    const matched = gemini.models
      .filter((m) => HYDROGEN_UP_TO_HIGH_REGEX.test(m.id))
      .map((m) => m.id);
    if (matched.length > 0) return matched;
  }
  return [...HYDROGEN_FALLBACK_IDS];
}

export function safeJsonParse(str, fallback) {
  if (!str) return fallback;
  if (typeof str === 'object') return str;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

/**
 * Hydrates a raw SQLite users row into a normalized permissions object.
 * Automatically checks expiration (`expires_at`) and marks user expired + revokes sessions.
 */
export function hydrateUser(row) {
  if (!row) return null;

  const isSuperAdmin = row.role === 'superadmin';
  let status = row.status;

  // Enforce expiring access automatically
  if (!isSuperAdmin && row.expires_at && row.expires_at <= Date.now() && status === 'active') {
    status = 'expired';
    try {
      dbRepo.updateUser(row.id, { status: 'expired' });
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.id);
    } catch (err) {
      console.error('[RBAC] Failed to mark expired user:', err.message);
    }
  }

  const allowedProjects = Array.isArray(safeJsonParse(row.allowed_projects, []))
    ? safeJsonParse(row.allowed_projects, [])
    : [];

  const rawPolicy = safeJsonParse(row.model_policy, {});
  const modelPolicy = {
    chatMode: rawPolicy.chatMode || (isSuperAdmin ? 'all' : 'hydrogen_default'),
    chatModels: Array.isArray(rawPolicy.chatModels) ? rawPolicy.chatModels : [],
    projectMode: rawPolicy.projectMode || (isSuperAdmin ? 'all' : 'all'),
    projectModels: Array.isArray(rawPolicy.projectModels) ? rawPolicy.projectModels : [],
    allowedEngines: Array.isArray(rawPolicy.allowedEngines) && rawPolicy.allowedEngines.length > 0
      ? rawPolicy.allowedEngines
      : isSuperAdmin
      ? ['gemini', 'claude', 'openai']
      : ['gemini']
  };

  return {
    id: row.id,
    role: isSuperAdmin ? 'superadmin' : 'member',
    isSuperAdmin,
    displayName: row.display_name,
    telegramUsername: row.telegram_username || null,
    telegramId: row.telegram_id || null,
    telegramConnected: Boolean(row.telegram_chat_id),
    telegramChatId: row.telegram_chat_id || null,
    status,
    inviteToken: row.invite_token || null,
    inviteExpiresAt: row.invite_expires_at || null,
    accessScope: isSuperAdmin ? 'all_projects' : (row.access_scope || 'chat_only'),
    allowedProjects,
    projectRole: isSuperAdmin ? 'developer' : (row.project_role || 'developer'),
    canUseChat: isSuperAdmin ? true : Boolean(row.can_use_chat),
    canUseTerminal: isSuperAdmin ? true : Boolean(row.can_use_terminal),
    canUseGitWrite: isSuperAdmin ? true : (Boolean(row.can_use_git_write) && row.project_role !== 'viewer'),
    canManageProjects: isSuperAdmin ? true : (Boolean(row.can_manage_projects) && row.project_role !== 'viewer'),
    canViewServerMetrics: isSuperAdmin ? true : Boolean(row.can_view_server_metrics),
    canImportCliSessions: isSuperAdmin ? true : Boolean(row.can_import_cli_sessions),
    canUsePreviewProxy: isSuperAdmin ? true : Boolean(row.can_use_preview_proxy),
    modelPolicy,
    dailyRequestLimit: isSuperAdmin ? null : (row.daily_request_limit ?? null),
    weeklyRequestLimit: isSuperAdmin ? null : (row.weekly_request_limit ?? null),
    maxConcurrentSessions: isSuperAdmin ? 20 : (row.max_concurrent_sessions || 2),
    expiresAt: isSuperAdmin ? null : (row.expires_at ?? null),
    telegramNotifications: Boolean(row.telegram_notifications),
    rolePreset: row.role_preset || (isSuperAdmin ? 'superadmin' : 'guest_chat'),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastLoginAt: row.last_login_at || null
  };
}

/**
 * Strips private internal fields before returning user object to client UI.
 */
export function serializeUserForClient(user) {
  if (!user) return null;
  return {
    id: user.id,
    role: user.role,
    isSuperAdmin: user.isSuperAdmin,
    displayName: user.displayName,
    telegramUsername: user.telegramUsername,
    telegramConnected: user.telegramConnected,
    status: user.status,
    accessScope: user.accessScope,
    allowedProjects: user.allowedProjects,
    projectRole: user.projectRole,
    canUseChat: user.canUseChat,
    canUseTerminal: user.canUseTerminal,
    canUseGitWrite: user.canUseGitWrite,
    canManageProjects: user.canManageProjects,
    canViewServerMetrics: user.canViewServerMetrics,
    canImportCliSessions: user.canImportCliSessions,
    canUsePreviewProxy: user.canUsePreviewProxy,
    modelPolicy: user.modelPolicy,
    dailyRequestLimit: user.dailyRequestLimit,
    weeklyRequestLimit: user.weeklyRequestLimit,
    maxConcurrentSessions: user.maxConcurrentSessions,
    expiresAt: user.expiresAt,
    telegramNotifications: user.telegramNotifications,
    rolePreset: user.rolePreset,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt
  };
}

export function canAccessProject(user, projectId) {
  if (!user || user.status !== 'active') return false;
  if (user.isSuperAdmin) return true;
  if (!projectId) return false;

  if (projectId === CHAT_PROJECT_ID) {
    return Boolean(user.canUseChat);
  }

  if (user.accessScope === 'chat_only') return false;
  if (user.accessScope === 'all_projects') return true;
  if (user.accessScope === 'selected_projects') {
    return user.allowedProjects.includes(projectId);
  }
  return false;
}

/**
 * Shared conversations in allowed projects (collaborative);
 * Strictly private conversations in AI Chat (`chat-general`);
 * Superadmin sees everything.
 */
export function canAccessConversation(user, conv, { allowAdminInspect = false } = {}) {
  if (!user || !conv || user.status !== 'active') return false;

  // SuperAdmin direct inspection/connection mode (e.g. via /s/<agy_id> or AdminPanel troubleshooting)
  if (allowAdminInspect && user.isSuperAdmin) {
    return true;
  }

  // AI Chat (chat-general) is strictly private per user in normal sidebar listings
  if (conv.project_id === CHAT_PROJECT_ID) {
    return (user.isSuperAdmin || Boolean(user.canUseChat)) && conv.owner_user_id === user.id;
  }

  if (user.isSuperAdmin) return true;
  return canAccessProject(user, conv.project_id);
}

export function isReadOnlyProjectUser(user, projectId) {
  if (!user || user.isSuperAdmin) return false;
  if (projectId === CHAT_PROJECT_ID) return false;
  return user.projectRole === 'viewer';
}

export function isChatSandboxedUser(user, projectId) {
  if (!user) return true;
  if (user.isSuperAdmin) return false;
  return projectId === CHAT_PROJECT_ID;
}

/**
 * Filters engines & models list according to user's modelPolicy and context ('chat' | 'projects').
 */
export function filterEnginesForUser(user, allEngines, context = 'projects') {
  if (!user) return [];
  if (user.isSuperAdmin) return allEngines;

  const isChat = context === 'chat';
  const policy = user.modelPolicy || {};
  const mode = isChat ? (policy.chatMode || 'hydrogen_default') : (policy.projectMode || 'all');
  const allowedEnginesSet = new Set(
    Array.isArray(policy.allowedEngines) && policy.allowedEngines.length > 0
      ? policy.allowedEngines
      : ['gemini']
  );

  if (isChat && mode === 'hydrogen_default') {
    // Strictly ONLY Gemini Hydrogen up to HIGH (low, medium, high — NO xhigh, NO auto)
    const allowedIds = new Set(getDefaultChatHydrogenModels(allEngines));
    return allEngines
      .filter((eng) => eng.id === 'gemini')
      .map((eng) => {
        const models = (eng.models || [])
          .filter((m) => allowedIds.has(m.id))
          .map((m, idx) => ({
            ...m,
            default: m.id === 'gemini-4-hydrogen-medium' || (idx === 0 && !eng.models.some((x) => x.id === 'gemini-4-hydrogen-medium'))
          }));
        return {
          ...eng,
          models
        };
      })
      .filter((eng) => eng.models.length > 0);
  }

  if (mode === 'custom') {
    const customList = isChat ? (policy.chatModels || []) : (policy.projectModels || []);
    const customSet = new Set(customList);
    return allEngines
      .filter((eng) => allowedEnginesSet.has(eng.id))
      .map((eng) => {
        const models = (eng.models || [])
          .filter((m) => {
            // Support either "engine:modelId" or plain "modelId"
            if (m.id === 'auto' && !customSet.has('auto') && !customSet.has(`${eng.id}:auto`)) {
              return false;
            }
            return customSet.has(m.id) || customSet.has(`${eng.id}:${m.id}`);
          })
          .map((m, idx) => ({ ...m, default: idx === 0 }));
        return {
          ...eng,
          models
        };
      })
      .filter((eng) => eng.models.length > 0);
  }

  // mode === 'all' (respecting allowedEngines)
  return allEngines
    .filter((eng) => allowedEnginesSet.has(eng.id))
    .map((eng) => {
      // For non-superadmin users in chat mode even with 'all', avoid implicit 'auto' bypass unless explicitly allowed
      const models = (eng.models || []).filter((m) => (isChat ? m.id !== 'auto' : true));
      return {
        ...eng,
        models: models.length > 0 ? models : eng.models
      };
    })
    .filter((eng) => eng.models.length > 0);
}

/**
 * Validates that (engineId, modelId) is allowed for user in the given context.
 * Returns { allowed: true, effectiveEngine, effectiveModel } or { allowed: false, reason }.
 */
export function validateModelAccess(user, allEngines, requestedEngine, requestedModel, context = 'projects') {
  if (!user) return { allowed: false, reason: 'Требуется авторизация' };
  if (user.isSuperAdmin) {
    return {
      allowed: true,
      effectiveEngine: requestedEngine || 'gemini',
      effectiveModel: requestedModel || 'auto'
    };
  }

  const allowedEngines = filterEnginesForUser(user, allEngines, context);
  if (allowedEngines.length === 0) {
    return { allowed: false, reason: 'Для вашего аккаунта не настроены доступные AI-модели' };
  }

  const targetEngine = allowedEngines.find((e) => e.id === (requestedEngine || 'gemini'));
  if (!targetEngine) {
    return { allowed: false, reason: `Движок "${requestedEngine}" недоступен по вашим правам доступа` };
  }

  // If client passed 'auto' or empty, resolve to default allowed model if allowed, else reject explicit forbidden model
  if (!requestedModel || requestedModel === 'auto') {
    const autoModel = targetEngine.models.find((m) => m.id === 'auto');
    if (autoModel) {
      return { allowed: true, effectiveEngine: targetEngine.id, effectiveModel: 'auto' };
    }
    const def = targetEngine.models.find((m) => m.default) || targetEngine.models[0];
    return { allowed: true, effectiveEngine: targetEngine.id, effectiveModel: def.id };
  }

  const matchedModel = targetEngine.models.find((m) => m.id === requestedModel);
  if (!matchedModel) {
    return {
      allowed: false,
      reason: `Модель "${requestedModel}" запрещена вашей политикой доступа`
    };
  }

  return {
    allowed: true,
    effectiveEngine: targetEngine.id,
    effectiveModel: matchedModel.id
  };
}

/**
 * Validates optional orchestrator sub-models (plannerModel & executorModel) against user's RBAC policy.
 */
export function validateOrchestratorSubModels(
  user,
  allEngines,
  engineId,
  { plannerModel = null, executorModel = null } = {},
  context = 'projects'
) {
  if (!user) return { allowed: false, reason: 'Требуется авторизация' };

  const normalize = (val) => {
    if (!val || typeof val !== 'string') return null;
    const trimmed = val.trim();
    return !trimmed || trimmed === 'auto' ? null : trimmed;
  };

  const effPlanner = normalize(plannerModel);
  const effExecutor = normalize(executorModel);

  if (!effPlanner && !effExecutor) {
    return { allowed: true, effectivePlannerModel: null, effectiveExecutorModel: null };
  }

  if (engineId !== 'gemini') {
    return { allowed: true, effectivePlannerModel: null, effectiveExecutorModel: null };
  }

  if (user.isSuperAdmin) {
    return {
      allowed: true,
      effectivePlannerModel: effPlanner,
      effectiveExecutorModel: effExecutor
    };
  }

  const allowedEngines = filterEnginesForUser(user, allEngines, context);
  const gemini = allowedEngines.find((e) => e.id === 'gemini');
  if (!gemini) {
    return { allowed: false, reason: 'Движок Gemini недоступен по вашим правам доступа' };
  }

  for (const subId of [effPlanner, effExecutor]) {
    if (!subId) continue;
    const matched = (gemini.models || []).find(
      (m) => m.id === subId && m.id !== 'auto' && !m.isOrchestrator
    );
    if (!matched) {
      return {
        allowed: false,
        reason: `Модель "${subId}" запрещена вашей политикой доступа`
      };
    }
  }

  return {
    allowed: true,
    effectivePlannerModel: effPlanner,
    effectiveExecutorModel: effExecutor
  };
}

/**
 * Checks per-user daily and weekly request quotas.
 */
export function checkUserQuota(user) {
  if (!user || user.isSuperAdmin) {
    return { allowed: true, usage: dbRepo.getUserUsageCounts(user?.id || 'superadmin') };
  }
  const usage = dbRepo.getUserUsageCounts(user.id);
  if (user.dailyRequestLimit !== null && user.dailyRequestLimit > 0 && usage.daily >= user.dailyRequestLimit) {
    return {
      allowed: false,
      usage,
      reason: `Достигнут дневной лимит запросов (${usage.daily}/${user.dailyRequestLimit}). Попробуйте позже или обратитесь к администратору.`
    };
  }
  if (user.weeklyRequestLimit !== null && user.weeklyRequestLimit > 0 && usage.weekly >= user.weeklyRequestLimit) {
    return {
      allowed: false,
      usage,
      reason: `Достигнут недельный лимит запросов (${usage.weekly}/${user.weeklyRequestLimit}). Обратитесь к администратору.`
    };
  }
  return { allowed: true, usage };
}

// Sensitive filenames / path segments forbidden for non-superadmin file reads
const SENSITIVE_PATH_PATTERNS = [
  /(?:^|\/)\.env(?:\.|$)/i,
  /(?:^|\/)\.secrets/i,
  /(?:^|\/)\.ssh(?:\/|$)/i,
  /(?:^|\/)auth\.json$/i,
  /(?:^|\/)pm\.db(?:-wal|-shm)?$/i,
  /(?:^|\/)agentnexus\.db/i,
  /\.pem$/i,
  /\.key$/i,
  /id_rsa/i,
  /id_ed25519/i,
  /\/etc\/shadow/i,
  /\/etc\/sudoers/i,
  /antigravity-oauth-token/i,
  /server\/data\/accounts/i,
  /\.account_key$/i
];

export function isSensitivePath(targetPath) {
  if (!targetPath || typeof targetPath !== 'string') return false;
  const normalized = targetPath.replace(/\\/g, '/');
  return SENSITIVE_PATH_PATTERNS.some((re) => re.test(normalized));
}

/**
 * Validates that targetPath is inside one of the user's allowed project roots
 * and does not point to sensitive credential files.
 */
export function isPathAllowedForUser(user, targetPath, allowedProjectPaths = []) {
  if (!user || user.status !== 'active') return false;
  if (user.isSuperAdmin) return true;
  if (!targetPath || typeof targetPath !== 'string') return false;

  const resolved = path.resolve(targetPath);
  if (isSensitivePath(resolved)) return false;

  let realTarget = resolved;
  try {
    if (fs.existsSync(resolved)) {
      realTarget = fs.realpathSync(resolved);
      if (isSensitivePath(realTarget)) return false;
    }
  } catch {
    return false;
  }

  return allowedProjectPaths.some((root) => {
    if (!root) return false;
    const normRoot = path.resolve(root);
    let realRoot = normRoot;
    try {
      if (fs.existsSync(normRoot)) {
        realRoot = fs.realpathSync(normRoot);
      }
    } catch {
      return false;
    }
    const insideLogical = resolved === normRoot || resolved.startsWith(normRoot + path.sep);
    const insideReal = realTarget === realRoot || realTarget.startsWith(realRoot + path.sep);
    return insideLogical && insideReal;
  });
}

export function requireSuperAdmin(req, res, next) {
  if (!req.user || !req.user.isSuperAdmin) {
    return res.status(403).json({
      error: 'Доступ разрешён только суперадминистратору',
      code: 'FORBIDDEN'
    });
  }
  next();
}
