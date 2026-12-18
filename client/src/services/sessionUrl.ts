import { AppMode, AdminTab, MeTab } from '../types.ts';

const VALID_ADMIN_TABS: readonly AdminTab[] = ['users', 'accounts', 'servers', 'gateway', 'sessions', 'stats', 'audit'];

function parseAdminTab(raw: string | null | undefined): AdminTab | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase() as AdminTab;
  return VALID_ADMIN_TABS.includes(normalized) ? normalized : null;
}

function parseMeTab(raw: string | null | undefined): MeTab {
  if (!raw) return 'profile';
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'profile') return 'profile';
  return parseAdminTab(normalized) || 'profile';
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): boolean {
  return Boolean(value && UUID_RE.test(String(value).trim()));
}

/**
 * Builds the canonical direct URL path for a conversation session.
 */
export function buildSessionHref(conversationId: string): string {
  return `/s/${encodeURIComponent(conversationId)}`;
}

/**
 * Builds the canonical SPA URL path for the current app mode, project, or session.
 */
export function buildAppRouteHref(params: {
  mode: AppMode;
  projectId?: string | null;
  sessionId?: string | null;
  adminTab?: AdminTab | null;
  meTab?: MeTab | null;
  sessionsScope?: 'projects' | 'recent' | null;
}): string {
  if (params.mode === 'profile' || params.mode === 'admin') {
    const resolvedTab =
      params.mode === 'admin'
        ? parseAdminTab(params.adminTab) || 'users'
        : parseMeTab(params.meTab);
    return resolvedTab === 'profile' ? '/me' : `/me/${resolvedTab}`;
  }
  if (params.sessionId && isUuid(params.sessionId)) {
    return buildSessionHref(params.sessionId);
  }
  if (params.mode === 'chat') {
    return '/chat';
  }
  if (params.sessionsScope === 'recent') {
    return '/projects?tab=recent';
  }
  if (params.projectId && params.projectId !== 'chat-general') {
    return `/projects/${encodeURIComponent(params.projectId)}`;
  }
  return '/projects';
}

/**
 * Builds the full absolute URL for copying/sharing a session link.
 */
export function buildSessionAbsoluteUrl(conversationId: string): string {
  if (typeof window === 'undefined') return buildSessionHref(conversationId);
  return `${window.location.origin}${buildSessionHref(conversationId)}`;
}

export interface ParsedUrlRoute {
  mode: AppMode | null;
  sessionId: string | null;
  projectId: string | null;
  adminTab?: AdminTab | null;
  meTab?: MeTab | null;
  sessionsScope?: 'projects' | 'recent' | null;
}

/**
 * Parses app mode (/chat, /projects, /admin), session UUID, and optional project id
 * from the current browser URL.
 * Supports:
 *  - /admin (and /admin/*)
 *  - /chat and /chat/<uuid>
 *  - /projects, /projects/<projectId>, /projects/<projectId>/<uuid>
 *  - /s/<uuid> and /session/<uuid>
 *  - Legacy query params: /?mode=chat|projects|admin, /?project=<id>, /?session=<uuid>
 */
export function parseUrlRoute(
  pathname: string = typeof window !== 'undefined' ? window.location.pathname : '/',
  search: string = typeof window !== 'undefined' ? window.location.search : ''
): ParsedUrlRoute {
  const params = new URLSearchParams(search);
  const queryProject = params.get('project') || null;
  const querySession = params.get('session');
  const queryTabRaw = params.get('tab')?.trim().toLowerCase();
  const parsedSessionsScope: 'projects' | 'recent' | null =
    queryTabRaw === 'recent' ? 'recent' : queryTabRaw === 'projects' ? 'projects' : null;
  const queryModeRaw = params.get('mode');
  const queryMode: AppMode | null =
    queryModeRaw === 'chat' || queryModeRaw === 'projects' || queryModeRaw === 'admin' || queryModeRaw === 'profile'
      ? queryModeRaw
      : null;

  const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';

  // 0. /me, /me/<tab>, or /profile
  if (cleanPath === '/me' || cleanPath.startsWith('/me/') || cleanPath === '/profile') {
    const meMatch = cleanPath.match(/^\/me\/([^/?#]+)/i);
    const parsedTab = parseMeTab(meMatch ? decodeURIComponent(meMatch[1]) : null);
    return {
      mode: 'profile',
      sessionId: null,
      projectId: null,
      adminTab: parsedTab !== 'profile' ? parsedTab : null,
      meTab: parsedTab,
    };
  }

  // 1. Legacy /admin or /admin/<tab> -> unified /me/<tab>
  if (cleanPath === '/admin' || cleanPath.startsWith('/admin/')) {
    const adminMatch = cleanPath.match(/^\/admin\/([^/?#]+)/i);
    const parsedTab = parseAdminTab(adminMatch ? decodeURIComponent(adminMatch[1]) : null) || 'users';
    return { mode: 'profile', sessionId: null, projectId: null, adminTab: parsedTab, meTab: parsedTab };
  }

  // 2. /chat or /chat/<uuid>
  if (cleanPath === '/chat' || cleanPath.startsWith('/chat/')) {
    const chatMatch = cleanPath.match(/^\/chat\/([^/?#]+)/i);
    if (chatMatch && chatMatch[1]) {
      const decoded = decodeURIComponent(chatMatch[1]).trim();
      if (isUuid(decoded)) {
        return { mode: 'chat', sessionId: decoded, projectId: 'chat-general' };
      }
    }
    return { mode: 'chat', sessionId: null, projectId: 'chat-general' };
  }

  // 3. /projects, /projects/<projectId>, /projects/<projectId>/<uuid>
  if (cleanPath === '/projects' || cleanPath.startsWith('/projects/')) {
    const projMatch = cleanPath.match(/^\/projects\/([^/?#]+)(?:\/([^/?#]+))?/i);
    if (projMatch && projMatch[1]) {
      const decodedProj = decodeURIComponent(projMatch[1]).trim();
      const decodedSess = projMatch[2] ? decodeURIComponent(projMatch[2]).trim() : null;
      return {
        mode: 'projects',
        projectId: decodedProj || null,
        sessionId: decodedSess && isUuid(decodedSess) ? decodedSess : null,
        sessionsScope: parsedSessionsScope,
      };
    }
    return { mode: 'projects', sessionId: null, projectId: queryProject, sessionsScope: parsedSessionsScope };
  }

  // 4. Direct session link: /s/<uuid> or /session/<uuid>
  const sessionMatch = cleanPath.match(/^\/(?:s|session)\/([^/?#]+)/i);
  if (sessionMatch && sessionMatch[1]) {
    const decoded = decodeURIComponent(sessionMatch[1]).trim();
    if (isUuid(decoded)) {
      return { mode: queryMode, sessionId: decoded, projectId: queryProject };
    }
  }

  // 5. Legacy query fallback (/?session=<uuid>, /?project=<id>, /?mode=...)
  if (querySession && isUuid(querySession)) {
    return { mode: queryMode, sessionId: querySession.trim(), projectId: queryProject };
  }
  if (queryMode === 'chat' || queryProject === 'chat-general') {
    return { mode: 'chat', sessionId: null, projectId: 'chat-general' };
  }
  if (queryMode) {
    return { mode: queryMode, sessionId: null, projectId: queryProject };
  }
  if (queryProject) {
    return { mode: 'projects', sessionId: null, projectId: queryProject };
  }

  return { mode: null, sessionId: null, projectId: null };
}
