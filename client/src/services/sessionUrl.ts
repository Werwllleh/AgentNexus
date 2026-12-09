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
 * Builds the full absolute URL for copying/sharing a session link.
 */
export function buildSessionAbsoluteUrl(conversationId: string): string {
  if (typeof window === 'undefined') return buildSessionHref(conversationId);
  return `${window.location.origin}${buildSessionHref(conversationId)}`;
}

export interface ParsedUrlRoute {
  sessionId: string | null;
  projectId: string | null;
}

/**
 * Parses session UUID and optional project id from the current browser URL.
 * Supports:
 *  - /s/<uuid>
 *  - /session/<uuid>
 *  - /?session=<uuid>
 *  - /?project=<projectId>
 */
export function parseUrlRoute(
  pathname: string = typeof window !== 'undefined' ? window.location.pathname : '/',
  search: string = typeof window !== 'undefined' ? window.location.search : ''
): ParsedUrlRoute {
  const params = new URLSearchParams(search);
  const projectId = params.get('project') || null;

  const pathMatch = pathname.match(/^\/(?:s|session)\/([^/?#]+)/i);
  if (pathMatch && pathMatch[1]) {
    const decoded = decodeURIComponent(pathMatch[1]).trim();
    if (isUuid(decoded)) {
      return { sessionId: decoded, projectId };
    }
  }

  const querySession = params.get('session');
  if (querySession && isUuid(querySession)) {
    return { sessionId: querySession.trim(), projectId };
  }

  return { sessionId: null, projectId };
}
