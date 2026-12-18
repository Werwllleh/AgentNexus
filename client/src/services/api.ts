import {
  Project,
  Conversation,
  ConversationDetail,
  AIEngine,
  FsBrowseResponse,
  FileContentResponse,
  GitStatusResponse,
  GitInfo,
  VersionInfo,
  UpdateResult,
  DevPortInfo,
  SystemMetrics,
  UploadedChatFile,
  SecretPayload,
  TerminalSessionItem,
  AuthUser,
  BotInfo,
  UserUsageCounts,
  AdminOverview,
  AdminCatalog,
  AdminUser,
  ActiveWebSession,
  RunningAgentSession,
  AuditLogEntry,
  UsageStatsResponse,
  UserProfileData,
  QueuedTurn,
  EngineAccount,
  EngineAccountAuthSession,
  RemoteServer,
  AccessibleServer,
  ProbeHostKeyResult,
  RemoteProxyAuditEvent,
  RemoteProxyMode,
  RemoteProxyPolicy,
  SecurityPostureReport
} from '../types.ts';
import { networkActivity } from './networkActivity.ts';

const BASE_URL = '';

let authToken: string | null = localStorage.getItem('pm_token');

export function setAuthToken(token: string | null) {
  authToken = token;
  if (token) {
    localStorage.setItem('pm_token', token);
  } else {
    localStorage.removeItem('pm_token');
  }
}

export function getAuthToken(): string | null {
  return authToken || localStorage.getItem('pm_token');
}

function isTransientNetworkError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    err instanceof TypeError ||
    msg.includes('load failed') ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('the internet connection appears to be offline')
  );
}

/**
 * Resilient fetch wrapper that automatically recovers from stale pooled sockets
 * on iOS Safari / Cloudflare HTTP/3 (e.g. returning to Safari after switching to Telegram for OTP).
 */
async function resilientFetch(url: string, options: RequestInit = {}, maxRetries = 2): Promise<Response> {
  let lastErr: any = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fetch(url, {
        cache: 'no-store',
        ...options
      });
    } catch (err: any) {
      lastErr = err;
      if (attempt < maxRetries && isTransientNetworkError(err)) {
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
        continue;
      }
      if (isTransientNetworkError(err)) {
        throw new Error('Сбой соединения с сервером. Нажмите кнопку ещё раз.');
      }
      throw err;
    }
  }
  throw lastErr;
}

async function request(url: string, options: RequestInit = {}, meta?: { silent?: boolean }): Promise<any> {
  const reqId = networkActivity.begin(url, options.method, meta);
  try {
    const headers = new Headers(options.headers || {});
    const token = getAuthToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    const res = await resilientFetch(`${BASE_URL}${url}`, {
      ...options,
      headers,
      credentials: 'include',
    }, options.method && options.method !== 'GET' ? 1 : 2);

    if (res.status === 401) {
      setAuthToken(null);
      window.dispatchEvent(new CustomEvent('auth_unauthorized'));
      throw new Error('Требуется авторизация');
    }

    if (!res.ok) {
      const errorData = await res.json().catch(() => ({}));
      const err: any = new Error(errorData.error || `HTTP error ${res.status}`);
      err.status = res.status;
      err.code = errorData.code;
      err.isSecurityBlock = errorData.isSecurityBlock;
      err.category = errorData.category;
      err.isProjectMismatch = errorData.isProjectMismatch;
      err.currentProject = errorData.currentProject;
      err.suggestedProject = errorData.suggestedProject;
      err.matchedSignals = errorData.matchedSignals;
      err.confidence = errorData.confidence;
      throw err;
    }

    return await res.json();
  } finally {
    networkActivity.end(reqId);
  }
}

// Auth API
export async function login(loginInput: string, passwordInput: string): Promise<{ success: boolean; token: string }> {
  const res = await resilientFetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: loginInput, password: passwordInput }),
    credentials: 'include',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Ошибка входа');
  }

  if (data.token) {
    setAuthToken(data.token);
  }
  return data;
}

export async function fetchTelegramBotInfo(): Promise<BotInfo> {
  try {
    const res = await resilientFetch(`${BASE_URL}/api/auth/telegram/bot-info`, { credentials: 'include' }, 1);
    if (!res.ok) return { configured: false, username: null, firstName: null };
    return res.json();
  } catch {
    return { configured: false, username: null, firstName: null };
  }
}

export async function requestTelegramCode(username: string): Promise<{
  success: boolean;
  expiresInSec?: number;
  cooldownSec?: number;
  botUsername?: string | null;
  message?: string;
}> {
  const res = await resilientFetch(`${BASE_URL}/api/auth/telegram/request-code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
    credentials: 'include'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err: any = new Error(data.error || 'Не удалось отправить код');
    err.needsBotStart = data.needsBotStart;
    err.botUsername = data.botUsername;
    err.retryAfterSec = data.retryAfterSec;
    throw err;
  }
  return data;
}

export async function verifyTelegramCode(username: string, code: string): Promise<{
  success: boolean;
  token: string;
  user: AuthUser;
}> {
  const res = await resilientFetch(`${BASE_URL}/api/auth/telegram/verify-code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, code }),
    credentials: 'include'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Неверный код');
  }
  if (data.token) {
    setAuthToken(data.token);
  }
  return data;
}

export async function checkAuth(): Promise<{
  authenticated: boolean;
  user?: AuthUser;
  usage?: UserUsageCounts;
  botInfo?: BotInfo;
}> {
  try {
    const token = getAuthToken();
    const headers: HeadersInit = {};
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const res = await resilientFetch(`${BASE_URL}/api/auth/me`, {
      headers,
      credentials: 'include',
    }, 1);
    if (!res.ok) return { authenticated: false };
    return res.json();
  } catch {
    return { authenticated: false };
  }
}

export async function logout(): Promise<void> {
  try {
    await request('/api/auth/logout', { method: 'POST' });
  } finally {
    setAuthToken(null);
  }
}

export async function refreshSession(): Promise<boolean> {
  try {
    const res = await request('/api/auth/refresh', { method: 'POST' });
    return !!res.success;
  } catch {
    return false;
  }
}

// Protected App API
export async function fetchProjects(opts?: { silent?: boolean }): Promise<Project[]> {
  return request('/api/projects', {}, opts);
}

export async function fetchProject(id: string): Promise<Project> {
  return request(`/api/projects/${id}`);
}

export async function fetchAllConversations(limit = 150, opts?: { silent?: boolean }): Promise<Conversation[]> {
  return request(`/api/conversations?limit=${limit}`, {}, opts);
}

export async function fetchConversations(projectId: string, opts?: { silent?: boolean }): Promise<Conversation[]> {
  return request(`/api/projects/${projectId}/conversations`, {}, opts);
}

export async function fetchConversation(id: string, opts?: { silent?: boolean }): Promise<ConversationDetail> {
  return request(`/api/conversations/${id}`, {}, opts);
}

export async function createConversation(
  projectId: string,
  options?: { title?: string; useWorktree?: boolean; branchName?: string } | string
): Promise<Conversation> {
  const payload = typeof options === 'string' ? { title: options } : options || {};
  return request(`/api/projects/${projectId}/conversations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function fetchProjectGitInfo(projectId: string): Promise<GitInfo> {
  return request(`/api/projects/${projectId}/git-info`);
}

export async function mergeWorktree(conversationId: string): Promise<{ success: boolean; message: string }> {
  return request(`/api/conversations/${conversationId}/worktree/merge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function discardWorktree(conversationId: string): Promise<{ success: boolean; message: string }> {
  return request(`/api/conversations/${conversationId}/worktree/discard`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function renameConversation(id: string, title: string): Promise<{ success: boolean; conversation: Conversation }> {
  return request(`/api/conversations/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
}

export async function updateConversationMeta(
  id: string,
  patch: { title?: string; isPinned?: boolean; isArchived?: boolean; reviewed?: boolean }
): Promise<{ success: boolean; conversation: Conversation }> {
  return request(`/api/conversations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export async function deleteConversation(id: string): Promise<{ success: boolean; id: string }> {
  return request(`/api/conversations/${id}`, {
    method: 'DELETE',
  });
}

export async function sendPrompt({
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
  forceCurrentProject,
}: {
  projectId: string;
  conversationId?: string | null;
  prompt: string;
  secret?: SecretPayload | null;
  engine?: string;
  model?: string;
  plannerModel?: string | null;
  executorModel?: string | null;
  mode?: string;
  effort?: string;
  forceCurrentProject?: boolean;
}): Promise<any> {
  return request('/api/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      projectId,
      conversationId,
      prompt,
      ...(secret && secret.value ? { secret } : {}),
      engine,
      model,
      ...(plannerModel && plannerModel !== 'auto' ? { plannerModel } : {}),
      ...(executorModel && executorModel !== 'auto' ? { executorModel } : {}),
      mode,
      effort,
      ...(forceCurrentProject ? { forceCurrentProject: true } : {})
    }),
  });
}

export async function fetchTerminalSessions(
  projectId?: string | null,
  engine: 'all' | 'gemini' | 'claude' = 'all'
): Promise<{ sessions: TerminalSessionItem[] }> {
  const params = new URLSearchParams();
  if (projectId) params.set('projectId', projectId);
  if (engine && engine !== 'all') params.set('engine', engine);
  const qs = params.toString();
  return request(`/api/terminal-sessions${qs ? `?${qs}` : ''}`);
}

export async function importTerminalSession({
  projectId,
  sessionId,
  engine,
  title
}: {
  projectId: string;
  sessionId: string;
  engine: 'gemini' | 'claude';
  title?: string;
}): Promise<{
  success: boolean;
  conversation: Conversation;
  importedMessagesCount: number;
  alreadyExisted: boolean;
}> {
  return request('/api/terminal-sessions/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId, sessionId, engine, title })
  });
}

export async function stopConversation(conversationId: string): Promise<{ success: boolean }> {
  return request(`/api/conversations/${conversationId}/stop`, {
    method: 'POST',
  });
}

export async function removeQueuedTurn(
  conversationId: string,
  itemId: string
): Promise<{ success: boolean; removed: boolean; removedItem?: QueuedTurn; queue: QueuedTurn[] }> {
  return request(`/api/conversations/${conversationId}/queue/${itemId}`, {
    method: 'DELETE',
  });
}

export async function moveQueuedTurn(
  conversationId: string,
  itemId: string,
  direction: 'up' | 'down' | 'top' = 'up'
): Promise<{ success: boolean; moved: boolean; queue: QueuedTurn[] }> {
  return request(`/api/conversations/${conversationId}/queue/${itemId}/move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ direction }),
  });
}

export async function clearQueuedTurns(
  conversationId: string
): Promise<{ success: boolean; cleared: boolean; queue: QueuedTurn[] }> {
  return request(`/api/conversations/${conversationId}/queue`, {
    method: 'DELETE',
  });
}

export async function runNextQueuedTurn(
  conversationId: string
): Promise<any> {
  return request(`/api/conversations/${conversationId}/queue/run-next`, {
    method: 'POST',
  });
}

export async function fetchUsage(force = false): Promise<any> {
  return request(`/api/system/usage${force ? '?force=true' : ''}`);
}

// AI Engines API
export async function fetchEngines(refresh = false, context: 'chat' | 'projects' = 'projects'): Promise<AIEngine[]> {
  const params = new URLSearchParams();
  if (refresh) params.set('refresh', 'true');
  params.set('context', context);
  return request(`/api/engines?${params.toString()}`);
}

// File Explorer & Project Picker API (local & remote Anxdevkit parity)
function appendServerParam(qs: string, serverId?: string | null): string {
  if (!serverId || serverId === 'local') return qs;
  const sep = qs.includes('?') ? '&' : '?';
  return `${qs}${sep}serverId=${encodeURIComponent(serverId)}`;
}

export async function browseFs(dirPath?: string, serverId?: string | null): Promise<FsBrowseResponse> {
  const base = dirPath ? `?path=${encodeURIComponent(dirPath)}` : '';
  return request(`/api/fs/browse${appendServerParam(base, serverId)}`);
}

export async function fetchFileContent(filePath: string, serverId?: string | null): Promise<FileContentResponse> {
  const q = `?path=${encodeURIComponent(filePath)}`;
  return request(`/api/fs/file${appendServerParam(q, serverId)}`);
}

export function buildRawProjectFileUrl(filePath: string, download = false, serverId?: string | null): string {
  const dl = download ? '&download=1' : '';
  const srv = serverId && serverId !== 'local' ? `&serverId=${encodeURIComponent(serverId)}` : '';
  return `${BASE_URL}/api/fs/raw?path=${encodeURIComponent(filePath)}${dl}${srv}`;
}

export async function uploadProjectFile(
  dirPath: string,
  name: string,
  dataBase64: string,
  serverId?: string | null
): Promise<{ success: boolean; file: { name: string; path: string; size: number } }> {
  return request('/api/fs/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dirPath, name, dataBase64, ...(serverId && serverId !== 'local' ? { serverId } : {}) }),
  });
}

export async function moveProjectEntry(
  sourcePath: string,
  targetDirPath: string,
  serverId?: string | null
): Promise<{ success: boolean; moved: boolean; from: string; to: string; name: string }> {
  return request('/api/fs/move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sourcePath, targetDirPath, ...(serverId && serverId !== 'local' ? { serverId } : {}) }),
  });
}

export async function deleteProjectFile(
  filePath: string,
  serverId?: string | null
): Promise<{ success: boolean; deleted: boolean; path: string; name: string }> {
  const q = `?path=${encodeURIComponent(filePath)}`;
  return request(`/api/fs/file${appendServerParam(q, serverId)}`, {
    method: 'DELETE',
  });
}

export async function saveProjectFile(
  filePath: string,
  content: string,
  serverId?: string | null
): Promise<{ success: boolean; saved: boolean; path: string; name: string; size: number }> {
  return request('/api/fs/file', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: filePath, content, ...(serverId && serverId !== 'local' ? { serverId } : {}) }),
  });
}

export async function createProjectEntry(
  dirPath: string,
  name: string,
  isDirectory = false,
  serverId?: string | null
): Promise<{ success: boolean; created: boolean; path: string; name: string; isDirectory: boolean }> {
  return request('/api/fs/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dirPath, name, isDirectory, ...(serverId && serverId !== 'local' ? { serverId } : {}) }),
  });
}

export async function renameProjectEntry(
  sourcePath: string,
  newName: string,
  serverId?: string | null
): Promise<{ success: boolean; renamed: boolean; from: string; to: string; name: string }> {
  return request('/api/fs/rename', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sourcePath, newName, ...(serverId && serverId !== 'local' ? { serverId } : {}) }),
  });
}

export interface ProjectSearchFileItem {
  name: string;
  path: string;
  relativePath: string;
  isDirectory: boolean;
}

export async function searchProjectFilesApi(
  projectPath: string,
  q = '',
  limit = 40,
  serverId?: string | null
): Promise<ProjectSearchFileItem[]> {
  try {
    const qs = `?path=${encodeURIComponent(projectPath)}&q=${encodeURIComponent(q)}&limit=${limit}`;
    const res = await request(
      `/api/fs/search${appendServerParam(qs, serverId)}`,
      {},
      { silent: true }
    );
    return Array.isArray(res?.items) ? res.items : [];
  } catch {
    return [];
  }
}

export interface ProjectGrepMatch {
  relativePath: string;
  path: string;
  name: string;
  line: number;
  preview: string;
}

export async function grepProjectCodeApi(
  projectPath: string,
  q: string,
  limit = 60,
  serverId?: string | null
): Promise<ProjectGrepMatch[]> {
  try {
    const qs = `?path=${encodeURIComponent(projectPath)}&q=${encodeURIComponent(q)}&limit=${limit}`;
    const res = await request(
      `/api/fs/grep${appendServerParam(qs, serverId)}`,
      {},
      { silent: true }
    );
    return Array.isArray(res?.matches) ? res.matches : [];
  } catch {
    return [];
  }
}

export async function fetchGitFileDiff(
  projectPath: string,
  file: string,
  serverId?: string | null
): Promise<{ file: string; diff: string }> {
  const qs = `?path=${encodeURIComponent(projectPath)}&file=${encodeURIComponent(file)}`;
  return request(`/api/fs/git-diff-file${appendServerParam(qs, serverId)}`);
}

export async function checkoutGitFile(
  projectPath: string,
  file: string,
  serverId?: string | null
): Promise<{ success: boolean; reverted: boolean; file: string }> {
  return request('/api/git/checkout-file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: projectPath, file, ...(serverId && serverId !== 'local' ? { serverId } : {}) }),
  });
}

export interface Pm2ProcessInfo {
  id: number;
  name: string;
  status: string;
  cpu: number;
  memoryBytes: number;
  uptimeMs: number;
  restarts: number;
  cwd: string;
  script: string;
  outLogPath: string;
  errLogPath: string;
  belongsToProject: boolean;
}

export async function fetchPm2Processes(projectId?: string | null, serverId?: string | null): Promise<Pm2ProcessInfo[]> {
  try {
    const base = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const res = await request(`/api/pm2/processes${appendServerParam(base, serverId)}`, {}, { silent: true });
    return Array.isArray(res?.processes) ? res.processes : [];
  } catch {
    return [];
  }
}

export async function fetchPm2Logs(
  name: string,
  lines = 120,
  serverId?: string | null
): Promise<{ name: string; status: string; outLines: string[]; errLines: string[] }> {
  const qs = `?name=${encodeURIComponent(name)}&lines=${lines}`;
  return request(`/api/pm2/logs${appendServerParam(qs, serverId)}`);
}

export async function restartPm2ProcessApi(
  name: string,
  serverId?: string | null
): Promise<{ success: boolean; name?: string; error?: string; isSelfHost?: boolean }> {
  return request('/api/pm2/restart', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, ...(serverId && serverId !== 'local' ? { serverId } : {}) }),
  });
}

export interface SavedPromptTemplate {
  id: string;
  title: string;
  slashCommand: string;
  content: string;
  createdAt?: number;
  updatedAt?: number;
}

export async function fetchSavedPrompts(): Promise<SavedPromptTemplate[]> {
  try {
    const res = await request('/api/prompts', {}, { silent: true });
    return Array.isArray(res?.prompts) ? res.prompts : [];
  } catch {
    return [];
  }
}

export async function savePromptTemplate(payload: {
  id?: string;
  title: string;
  slashCommand?: string;
  content: string;
}): Promise<{ success: boolean; prompt: SavedPromptTemplate }> {
  return request('/api/prompts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function deletePromptTemplate(id: string): Promise<{ success: boolean }> {
  return request(`/api/prompts/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export interface MessageSearchHit {
  messageId: string;
  conversationId: string;
  agyId?: string | null;
  projectId: string;
  conversationTitle: string;
  role: 'user' | 'assistant';
  snippet: string;
  createdAt: number;
}

export async function searchMessagesApi(q: string, limit = 30): Promise<MessageSearchHit[]> {
  try {
    const res = await request(
      `/api/search/messages?q=${encodeURIComponent(q)}&limit=${limit}`,
      {},
      { silent: true }
    );
    return Array.isArray(res?.results) ? res.results : [];
  } catch {
    return [];
  }
}

export function buildConversationExportUrl(conversationId: string): string {
  return `${BASE_URL}/api/conversations/${encodeURIComponent(conversationId)}/export`;
}

export async function transcribeVoiceAudioApi(
  audioBase64: string,
  mimeType = 'audio/webm'
): Promise<{ success: boolean; text: string; model?: string; error?: string }> {
  return request('/api/voice/transcribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audioBase64, mimeType }),
  });
}

export async function fetchGitStatus(projectPath: string, serverId?: string | null): Promise<GitStatusResponse> {
  const qs = `?path=${encodeURIComponent(projectPath)}`;
  return request(`/api/fs/git-status${appendServerParam(qs, serverId)}`);
}

export async function gitCommit(projectPath: string, message: string, stageAll = true, serverId?: string | null): Promise<{ success: boolean; output: string }> {
  return request('/api/git/commit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: projectPath, message, stageAll, ...(serverId && serverId !== 'local' ? { serverId } : {}) }),
  });
}

export async function gitPush(projectPath: string, remote = 'origin', serverId?: string | null): Promise<{ success: boolean; output: string; branch: string }> {
  return request('/api/git/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: projectPath, remote, ...(serverId && serverId !== 'local' ? { serverId } : {}) }),
  });
}

export async function gitDiscard(projectPath: string, serverId?: string | null): Promise<{ success: boolean }> {
  return request('/api/git/discard', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: projectPath, ...(serverId && serverId !== 'local' ? { serverId } : {}) }),
  });
}

export async function addProjectFolder(data: {
  folderPath: string;
  name?: string;
  description?: string;
  category?: string;
  serverId?: string;
}): Promise<{ success: boolean; project: Project }> {
  return request('/api/projects/add-folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

export async function deleteRemoteProjectApi(projectId: string): Promise<{ success: boolean }> {
  return request(`/api/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' });
}

// Versioning & Update Center API
export async function fetchVersionInfo(force = false): Promise<VersionInfo> {
  return request(`/api/system/version${force ? '?force=true' : ''}`);
}

export async function triggerSystemUpdate(branch = 'master'): Promise<UpdateResult> {
  return request('/api/system/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ branch }),
  });
}

export async function fetchUpdateStatus(): Promise<{ isUpdating: boolean; logs: any[] }> {
  return request('/api/system/update-status');
}

export async function checkHealth(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE_URL}/api/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3000)
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchHealthInfo(): Promise<{
  status: string;
  buildId?: string;
  bootId?: string;
  version?: string;
} | null> {
  try {
    const res = await fetch(`${BASE_URL}/api/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3000)
    });
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function fetchDevPorts(projectId?: string | null, serverId?: string | null): Promise<DevPortInfo[]> {
  try {
    const base = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const res = await request(`/api/system/dev-ports${appendServerParam(base, serverId)}`);
    return res.ports || [];
  } catch (err) {
    console.warn('Failed to fetch dev ports:', err);
    return [];
  }
}

export async function fetchSystemMetrics(force = false, serverId?: string | null): Promise<SystemMetrics | null> {
  try {
    const base = force ? '?force=true' : '';
    const res = await request(`/api/system/metrics${appendServerParam(base, serverId)}`);
    return res.metrics || null;
  } catch (err) {
    console.warn('Failed to fetch system metrics:', err);
    return null;
  }
}

// =========================================================================
// Remote Servers & Anxdevkit API
// =========================================================================
export async function fetchAccessibleServers(): Promise<AccessibleServer[]> {
  try {
    const res = await request('/api/servers/accessible', {}, { silent: true });
    return Array.isArray(res?.servers) ? res.servers : [];
  } catch {
    return [];
  }
}

export async function fetchAdminServers(): Promise<{
  servers: RemoteServer[];
  vaultStatus: { ready: boolean; keyVersion: number; keySource: string };
  proxyPolicyLabels: Record<string, string>;
  hasGlobalUpstreamProxy: boolean;
}> {
  return request('/api/admin/servers');
}

export async function probeAdminServerHostKey(host: string, port = 22): Promise<{ success: boolean; probe: ProbeHostKeyResult }> {
  return request('/api/admin/servers/probe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ host, port }),
  });
}

export async function createAdminServer(payload: {
  name: string;
  host: string;
  port: number;
  username: string;
  authType: 'key' | 'password';
  privateKey?: string;
  passphrase?: string;
  password?: string;
  hostKeyFingerprint: string;
  hostPublicKey: string;
  remoteAppsDir?: string;
  proxyMode: RemoteProxyMode;
  proxyPolicy: RemoteProxyPolicy;
  allowedDomains?: string[];
  allowHttpPort80?: boolean;
  allowPty?: boolean;
  upstreamProxyUrl?: string;
}): Promise<{ success: boolean; server: RemoteServer }> {
  return request('/api/admin/servers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function updateAdminServer(
  id: string,
  payload: {
    name?: string;
    remoteAppsDir?: string;
    proxyMode?: RemoteProxyMode;
    proxyPolicy?: RemoteProxyPolicy;
    allowedDomains?: string[];
    allowHttpPort80?: boolean;
    allowPty?: boolean;
    upstreamProxyUrl?: string;
  }
): Promise<{ success: boolean; server: RemoteServer }> {
  return request(`/api/admin/servers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function installAdminServerDevkit(
  id: string,
  purgeBootstrapPassword = true
): Promise<{ success: boolean; server: RemoteServer; logs: Array<{ ts: number; text: string }> }> {
  return request(`/api/admin/servers/${encodeURIComponent(id)}/install-devkit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ purgeBootstrapPassword }),
  });
}

export async function testAdminServer(
  id: string
): Promise<{ ok: boolean; latencyMs: number; server: RemoteServer; info: Record<string, any> }> {
  return request(`/api/admin/servers/${encodeURIComponent(id)}/test`, { method: 'POST' });
}

export async function disconnectAdminServer(id: string): Promise<{ success: boolean; server: RemoteServer }> {
  return request(`/api/admin/servers/${encodeURIComponent(id)}/disconnect`, { method: 'POST' });
}

export async function revokeAdminServer(
  id: string,
  options: { uninstallRemote?: boolean; deleteRecord?: boolean } = {}
): Promise<{ success: boolean; revoked?: boolean; deleted?: boolean; remoteUninstalled: boolean; server?: RemoteServer }> {
  return request(`/api/admin/servers/${encodeURIComponent(id)}/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });
}

export async function deleteAdminServer(id: string): Promise<{ success: boolean; deleted: boolean; remoteUninstalled: boolean }> {
  return request(`/api/admin/servers/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchAdminServerProxyAudit(
  id: string,
  limit = 80
): Promise<{ events: RemoteProxyAuditEvent[]; activeGrants: any[] }> {
  return request(`/api/admin/servers/${encodeURIComponent(id)}/proxy-audit?limit=${limit}`);
}

export async function fetchLocalSecurityPosture(): Promise<{ success: boolean; report: SecurityPostureReport }> {
  return request('/api/admin/security-posture/local');
}

export async function acceptLocalSecurityBaseline(): Promise<{ success: boolean; report: SecurityPostureReport }> {
  return request('/api/admin/security-posture/local/accept-baseline', { method: 'POST' });
}

export async function runRemoteServerSecurityAudit(
  id: string
): Promise<{ success: boolean; report: SecurityPostureReport; server: RemoteServer }> {
  return request(`/api/admin/servers/${encodeURIComponent(id)}/security-audit`, { method: 'POST' });
}

export async function acceptRemoteServerKeysBaseline(
  id: string
): Promise<{ success: boolean; report: SecurityPostureReport; server: RemoteServer }> {
  return request(`/api/admin/servers/${encodeURIComponent(id)}/accept-keys-baseline`, { method: 'POST' });
}

export async function uploadChatFiles(
  files: Array<{ name: string; type: string; size: number; data: string }>
): Promise<{ success: boolean; files: UploadedChatFile[] }> {
  return request('/api/chats/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ files })
  });
}

// ==================== User Self-Profile API ====================
export async function fetchUserProfile(): Promise<UserProfileData> {
  return request('/api/profile');
}

export async function updateUserPreferences(patch: {
  telegramNotifications?: boolean;
  displayName?: string;
}): Promise<{ success: boolean; user: AuthUser }> {
  return request('/api/profile/preferences', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch)
  });
}

export async function revokeOwnSession(sessionId: string): Promise<{ success: boolean }> {
  return request(`/api/profile/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE'
  });
}

export async function revokeOtherOwnSessions(): Promise<{ success: boolean; revokedCount: number }> {
  return request('/api/profile/sessions/revoke-others', {
    method: 'POST'
  });
}

export async function createSuperAdminTelegramBindLink(): Promise<{
  success: boolean;
  bindLink: string;
  botUsername: string;
  expiresAt: number;
}> {
  return request('/api/profile/telegram/bind-link', { method: 'POST' });
}

// ==================== SuperAdmin Panel API ====================
export async function fetchAdminOverview(): Promise<AdminOverview> {
  return request('/api/admin/overview');
}

export async function fetchAdminCatalog(): Promise<AdminCatalog> {
  return request('/api/admin/catalog');
}

export async function fetchAdminUsers(): Promise<{ users: AdminUser[] }> {
  return request('/api/admin/users');
}

export async function inviteAdminUser(payload: Record<string, any>): Promise<{
  success: boolean;
  user: AdminUser;
  inviteLink: string | null;
  botUsername: string | null;
}> {
  return request('/api/admin/users/invite', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

export async function updateAdminUser(userId: string, payload: Record<string, any>): Promise<{
  success: boolean;
  user: AdminUser;
}> {
  return request(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

export async function reinviteAdminUser(userId: string): Promise<{
  success: boolean;
  inviteLink: string | null;
  user: AdminUser;
}> {
  return request(`/api/admin/users/${encodeURIComponent(userId)}/reinvite`, { method: 'POST' });
}

export async function revokeAdminUserSessions(userId: string): Promise<{
  success: boolean;
  revokedCount: number;
}> {
  return request(`/api/admin/users/${encodeURIComponent(userId)}/revoke-sessions`, { method: 'POST' });
}

export async function deleteAdminUser(userId: string): Promise<{ success: boolean }> {
  return request(`/api/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE' });
}

export async function fetchAdminSessions(): Promise<{
  webSessions: ActiveWebSession[];
  runningAgents: RunningAgentSession[];
}> {
  return request('/api/admin/sessions');
}

export async function revokeAdminSession(sessionId: string): Promise<{ success: boolean }> {
  return request(`/api/admin/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
}

export async function stopAdminAgentSession(conversationId: string): Promise<{ success: boolean }> {
  return request(`/api/admin/agent-sessions/${encodeURIComponent(conversationId)}/stop`, { method: 'POST' });
}

export interface AdminConversationItem {
  id: string;
  agyId: string | null;
  canonicalId: string;
  projectId: string;
  projectName: string;
  title: string;
  status: string;
  isRunning: boolean;
  lastError: string | null;
  lastMessageStatus: string | null;
  lastMessagePreview: string;
  isProblematic: boolean;
  engine: string;
  model: string | null;
  ownerUserId: string;
  ownerDisplayName: string;
  ownerTelegramUsername: string | null;
  createdAt: number;
  updatedAt: number;
}

export async function fetchAdminConversations(params?: {
  q?: string;
  filter?: 'all' | 'problematic' | 'active';
  limit?: number;
}): Promise<{ conversations: AdminConversationItem[] }> {
  const sp = new URLSearchParams();
  if (params?.q) sp.set('q', params.q);
  if (params?.filter) sp.set('filter', params.filter);
  if (params?.limit) sp.set('limit', String(params.limit));
  const qs = sp.toString();
  return request(`/api/admin/conversations${qs ? `?${qs}` : ''}`);
}

export async function lookupAdminConversation(
  q: string
): Promise<{ success: boolean; conversation: AdminConversationItem }> {
  return request(`/api/admin/conversations/lookup?q=${encodeURIComponent(q)}`);
}

export async function fetchAdminAudit(params?: { limit?: number; userId?: string; category?: string }): Promise<{
  logs: AuditLogEntry[];
}> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.userId) qs.set('userId', params.userId);
  if (params?.category) qs.set('category', params.category);
  const str = qs.toString();
  return request(`/api/admin/audit${str ? `?${str}` : ''}`);
}

export async function fetchAdminStats(range: '24h' | '7d' | '30d' | 'all' = '7d'): Promise<UsageStatsResponse> {
  return request(`/api/admin/stats?range=${range}`);
}

export async function syncAdminTokenStats(): Promise<{
  success: boolean;
  scannedFiles: number;
  updatedFiles: number;
  importedTurns: number;
  updatedMessages: number;
}> {
  return request('/api/admin/stats/sync', { method: 'POST' });
}

export async function updateAdminSettings(payload: {
  publicUrl?: string;
  defaultDailyLimit?: number | null;
  defaultWeeklyLimit?: number | null;
}): Promise<{ success: boolean; settings: Record<string, any> }> {
  return request('/api/admin/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

// ==================== Engine Subscription Accounts API ====================
export async function fetchAdminAccounts(opts?: {
  engine?: string | null;
  refresh?: boolean;
}): Promise<{ accounts: EngineAccount[] }> {
  const qs = new URLSearchParams();
  if (opts?.engine) qs.set('engine', opts.engine);
  if (opts?.refresh) qs.set('refresh', 'true');
  const str = qs.toString();
  return request(`/api/admin/accounts${str ? `?${str}` : ''}`);
}

export async function createAdminAccount(payload: {
  engine: 'gemini' | 'claude' | 'openai';
  label: string;
  email?: string;
  apiKey?: string;
  oauthToken?: string;
  makeActive?: boolean;
}): Promise<{ success: boolean; account: EngineAccount }> {
  return request('/api/admin/accounts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

export async function updateAdminAccount(
  id: string,
  payload: { label?: string; email?: string; apiKey?: string; oauthToken?: string }
): Promise<{ success: boolean; account: EngineAccount }> {
  return request(`/api/admin/accounts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

export async function activateAdminAccount(
  id: string
): Promise<{ success: boolean; account: EngineAccount }> {
  return request(`/api/admin/accounts/${encodeURIComponent(id)}/activate`, {
    method: 'POST'
  });
}

export async function checkAdminAccount(
  id: string
): Promise<{ success: boolean; account: EngineAccount }> {
  return request(`/api/admin/accounts/${encodeURIComponent(id)}/check`, {
    method: 'POST'
  });
}

export async function deleteAdminAccount(id: string): Promise<{ success: boolean }> {
  return request(`/api/admin/accounts/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
}

export async function startAdminAccountAuth(
  id: string
): Promise<{ success: boolean } & EngineAccountAuthSession> {
  return request(`/api/admin/accounts/${encodeURIComponent(id)}/auth/start`, {
    method: 'POST'
  });
}

export async function fetchAdminAccountAuthStatus(
  id: string
): Promise<{ success: boolean } & EngineAccountAuthSession> {
  return request(
    `/api/admin/accounts/${encodeURIComponent(id)}/auth/status`,
    {},
    { silent: true }
  );
}

export async function sendAdminAccountAuthInput(
  id: string,
  input: string
): Promise<{ success: boolean }> {
  return request(`/api/admin/accounts/${encodeURIComponent(id)}/auth/input`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input })
  });
}

export async function cancelAdminAccountAuth(id: string): Promise<{ success: boolean }> {
  return request(`/api/admin/accounts/${encodeURIComponent(id)}/auth/cancel`, {
    method: 'POST'
  });
}

// ==================== UX & Guard Telemetry ====================
export interface UxTelemetryPayload {
  category: 'question_card' | 'project_guard';
  eventType:
    | 'shown'
    | 'submit_option'
    | 'submit_custom'
    | 'submit_none_fit'
    | 'collapsed'
    | 'preflight_switch'
    | 'preflight_force'
    | 'preflight_cancel'
    | 'runtime_switch'
    | 'runtime_continue';
  projectId?: string | null;
  conversationId?: string | null;
  messageId?: string | null;
  sourceBranch?: string | null;
  details?: Record<string, unknown> | null;
}

export function reportUxTelemetry(payload: UxTelemetryPayload): void {
  request(
    '/api/telemetry/ux',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    },
    { silent: true }
  ).catch(() => {
    // Non-blocking best-effort telemetry
  });
}

export async function verifyQuestionCardApi(payload: {
  messageId: string;
  text: string;
  extractedPrompt: string;
  options: string[];
}): Promise<{ isQuestion: boolean; cached?: boolean }> {
  try {
    return await request(
      '/api/ux/verify-question',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      },
      { silent: true }
    );
  } catch {
    return { isQuestion: true };
  }
}

export interface SessionDraftPayload {
  conversationId: string;
  text: string;
  quotes: Array<{ id: string; text: string; author: 'Агент' | 'Вы'; messageId?: string; comment?: string }>;
  attachments?: Array<{
    id: string;
    name: string;
    size: number;
    isImage: boolean;
    isText: boolean;
    uploadedUrl: string;
    serverPath: string;
    preview?: string | null;
    mimeType?: string;
  }>;
  clearedBySubmit?: boolean;
  updatedAt: number;
}

export async function fetchSessionDraft(conversationId: string): Promise<SessionDraftPayload | null> {
  try {
    return await request(`/api/conversations/${encodeURIComponent(conversationId)}/draft`, {}, { silent: true });
  } catch {
    return null;
  }
}

export async function saveSessionDraft(
  conversationId: string,
  text: string,
  quotes: SessionDraftPayload['quotes'] = [],
  senderTabId?: string | null,
  attachments: NonNullable<SessionDraftPayload['attachments']> = []
): Promise<SessionDraftPayload | null> {
  try {
    return await request(
      `/api/conversations/${encodeURIComponent(conversationId)}/draft`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, quotes, attachments, senderTabId }),
      },
      { silent: true }
    );
  } catch {
    return null;
  }
}

// ==================== AI Gateway (API Keys & doc.md) ====================
export interface GatewayModelOption {
  id: string;
  name: string;
  isHydrogen: boolean;
}

export interface GatewayKeyItem {
  id: string;
  name: string;
  projectId: string | null;
  keyPrefix: string;
  isActive: boolean;
  allowedModels: string[];
  defaultModel: string;
  rateLimitRpm: number;
  dailyRequestLimit: number | null;
  dailyRequests: number;
  totalRequests: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  docChars: number;
  docEstimatedTokens: number;
  docUpdatedAt: number | null;
  lastUsedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface GatewayLogItem {
  id: number;
  keyId: string;
  model: string;
  statusCode: number;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  errorMessage: string | null;
  createdAt: number;
}

export interface GatewayKeysResponse {
  keys: GatewayKeyItem[];
  models: GatewayModelOption[];
  defaultModels: string[];
  projects: Array<{ id: string; name: string }>;
  localBaseUrl: string;
}

export async function fetchGatewayKeys(): Promise<GatewayKeysResponse> {
  return request('/api/admin/gateway/keys');
}

export async function createGatewayKey(payload: {
  name: string;
  projectId?: string | null;
  allowedModels: string[];
  defaultModel?: string | null;
  rateLimitRpm?: number;
  dailyRequestLimit?: number | null;
  docContent?: string;
}): Promise<{ key: GatewayKeyItem; rawApiKey: string }> {
  return request('/api/admin/gateway/keys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

export async function updateGatewayKey(
  id: string,
  payload: {
    name?: string;
    projectId?: string | null;
    isActive?: boolean;
    allowedModels?: string[];
    defaultModel?: string | null;
    rateLimitRpm?: number;
    dailyRequestLimit?: number | null;
  }
): Promise<{ key: GatewayKeyItem }> {
  return request(`/api/admin/gateway/keys/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

export async function rotateGatewayKey(id: string): Promise<{ key: GatewayKeyItem; rawApiKey: string }> {
  return request(`/api/admin/gateway/keys/${encodeURIComponent(id)}/rotate`, {
    method: 'POST'
  });
}

export async function deleteGatewayKey(id: string): Promise<{ ok: boolean }> {
  return request(`/api/admin/gateway/keys/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
}

export async function fetchGatewayKeyDoc(
  id: string
): Promise<{ keyId: string; content: string; chars: number; estimatedTokens: number; updatedAt: number }> {
  return request(`/api/admin/gateway/keys/${encodeURIComponent(id)}/doc`);
}

export async function saveGatewayKeyDoc(
  id: string,
  content: string
): Promise<{ keyId: string; content: string; chars: number; estimatedTokens: number; updatedAt: number }> {
  return request(`/api/admin/gateway/keys/${encodeURIComponent(id)}/doc`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content })
  });
}

export async function compressGatewayKeyDoc(
  id: string,
  content: string
): Promise<{ content: string; chars: number; estimatedTokens: number; model: string }> {
  return request(`/api/admin/gateway/keys/${encodeURIComponent(id)}/compress-doc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content })
  });
}

export async function fetchGatewayKeyLogs(id: string, limit = 50): Promise<{ logs: GatewayLogItem[] }> {
  return request(`/api/admin/gateway/keys/${encodeURIComponent(id)}/logs?limit=${limit}`);
}
