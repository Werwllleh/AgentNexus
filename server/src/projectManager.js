import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dbRepo } from './db.js';
import { remoteServerManager } from './remoteServerManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECTS_FILE = path.resolve(__dirname, '../data/projects.json');

export function loadConfiguredProjects() {
  if (!fs.existsSync(PROJECTS_FILE)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(PROJECTS_FILE, 'utf-8');
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list;
  } catch (err) {
    console.error('Failed to parse projects.json:', err.message);
    return [];
  }
}

export function scanProjects() {
  const configs = loadConfiguredProjects();
  const projects = [];

  for (const cfg of configs) {
    if (!cfg.id || !cfg.path) continue;

    const projPath = path.resolve(cfg.path);

    // Security check: ensure path actually exists and is a directory
    try {
      const stat = fs.statSync(projPath);
      if (!stat.isDirectory()) continue;
    } catch {
      // directory does not exist or inaccessible
      continue;
    }

    let gitBranch = null;
    try {
      const gitDir = path.join(projPath, '.git');
      if (fs.existsSync(gitDir)) {
        gitBranch = execSync('git branch --show-current', {
          cwd: projPath,
          encoding: 'utf-8',
          timeout: 2000
        }).trim();
      }
    } catch {
      // not a git repo or timeout
    }

    const name = cfg.name || cfg.id;
    dbRepo.upsertProject(cfg.id, name, projPath, 'local');

    const conversations = dbRepo.getConversationsByProject(cfg.id);
    const hasRunningSession = conversations.some((c) => c.status === 'running');

    projects.push({
      id: cfg.id,
      name,
      path: projPath,
      serverId: 'local',
      isRemote: false,
      description: cfg.description || '',
      category: cfg.category || 'apps',
      ...(Array.isArray(cfg.aliases) ? { aliases: cfg.aliases } : {}),
      ...(Array.isArray(cfg.keywords) ? { keywords: cfg.keywords } : {}),
      gitBranch,
      conversationCount: conversations.length,
      hasRunningSession,
      conversations
    });
  }

  // Merge configured remote server projects (Anxdevkit)
  const remoteRows = dbRepo.listRemoteProjects();
  if (remoteRows.length > 0) {
    const serversMap = new Map(dbRepo.listRemoteServers().map((s) => [s.id, s]));
    for (const r of remoteRows) {
      const srv = serversMap.get(r.server_id);
      if (!srv) continue;

      const conversations = dbRepo.getConversationsByProject(r.id);
      const hasRunningSession = conversations.some((c) => c.status === 'running');

      projects.push({
        id: r.id,
        name: r.name,
        path: r.path,
        serverId: r.server_id,
        isRemote: true,
        serverName: srv.name,
        serverHost: srv.host,
        serverStatus: srv.devkit_status,
        serverRevoked: Boolean(srv.is_revoked),
        description: r.description || `Удалённый проект на ${srv.name}`,
        category: r.category || 'remote',
        gitBranch: r.git_branch || null,
        conversationCount: conversations.length,
        hasRunningSession,
        conversations
      });
    }
  }

  return projects;
}

export async function addRemoteFolderAsProject({ serverId, folderPath, name, description, category }) {
  const srv = remoteServerManager.getServer(serverId);
  if (!srv) throw new Error('Удалённый сервер не найден');
  if (srv.isRevoked) throw new Error(`Сервер "${srv.name}" отозван`);
  if (srv.devkitStatus !== 'installed') {
    throw new Error(`На сервере "${srv.name}" не установлен Anxdevkit`);
  }

  const browse = await remoteServerManager.callRpc(serverId, 'fs.browse', { path: folderPath });
  const resolvedPath = browse.currentPath || String(folderPath).trim();
  if (!resolvedPath) throw new Error('Не удалось определить путь на удалённом сервере');

  // Check for duplicate (same serverId + path)
  const existing = dbRepo
    .listRemoteProjects(serverId)
    .find((p) => p.path.replace(/\/+$/, '') === resolvedPath.replace(/\/+$/, ''));
  if (existing) {
    return getProjectById(existing.id);
  }

  let gitBranch = null;
  try {
    const gitInfo = await remoteServerManager.callRpc(serverId, 'git.info', { path: resolvedPath });
    if (gitInfo?.isGit) gitBranch = gitInfo.currentBranch || null;
  } catch {}

  const baseName =
    String(name || '').trim() ||
    browse.detectedProject?.name ||
    path.posix.basename(resolvedPath) ||
    'remote-project';
  const slug = baseName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'proj';
  const id = `srv-${String(serverId).slice(0, 6)}-${slug}-${Date.now().toString(36).slice(-4)}`;

  dbRepo.upsertRemoteProject({
    id,
    serverId,
    name: baseName,
    path: resolvedPath,
    description: String(description || browse.detectedProject?.description || '').trim(),
    category: category || 'remote',
    gitBranch
  });

  return getProjectById(id);
}

export function deleteRemoteProjectById(projectId) {
  return dbRepo.deleteRemoteProject(projectId);
}

export const CHAT_PROJECT_ID = 'chat-general';
export const CHAT_PROJECT_PATH = path.resolve(__dirname, '../data/chats');

export function getChatProject() {
  if (!fs.existsSync(CHAT_PROJECT_PATH)) {
    fs.mkdirSync(CHAT_PROJECT_PATH, { recursive: true });
  }
  dbRepo.upsertProject(CHAT_PROJECT_ID, 'AI Чат', CHAT_PROJECT_PATH, 'local');
  const conversations = dbRepo.getConversationsByProject(CHAT_PROJECT_ID);
  const hasRunningSession = conversations.some((c) => c.status === 'running');

  return {
    id: CHAT_PROJECT_ID,
    name: 'AI Чат',
    path: CHAT_PROJECT_PATH,
    serverId: 'local',
    isRemote: false,
    description: 'Свободный диалог с выбранной AI-моделью',
    category: 'chat',
    gitBranch: null,
    conversationCount: conversations.length,
    hasRunningSession,
    conversations,
    isSystemChat: true
  };
}

export function getProjectById(id) {
  if (!id || typeof id !== 'string') return null;
  if (id === CHAT_PROJECT_ID) {
    return getChatProject();
  }
  const projects = scanProjects();
  return projects.find((p) => p.id === id) || null;
}
