import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync, execFile } from 'node:child_process';
import util from 'node:util';
import { dbRepo } from './db.js';
import { loadConfiguredProjects } from './projectManager.js';

const execFileAsync = util.promisify(execFile);

const HOME_DIR = os.homedir();
const DEFAULT_APPS_DIR = process.env.APPS_DIR || path.join(HOME_DIR, 'apps');
const ALLOWED_ROOTS = Array.from(new Set([HOME_DIR, DEFAULT_APPS_DIR]));
const PROJECTS_FILE = path.resolve(import.meta.dirname, '../data/projects.json');

/**
 * Checks whether a requested path is inside the allowed user root directory.
 * Safely resolves symlinks and prevents prefix traversal.
 */
function isSafePath(targetPath) {
  const resolved = path.resolve(targetPath);
  return ALLOWED_ROOTS.some((root) => {
    const normalizedRoot = path.resolve(root);
    const isDirectChild = resolved === normalizedRoot || resolved.startsWith(normalizedRoot + path.sep);
    if (!isDirectChild) return false;
    try {
      if (fs.existsSync(resolved)) {
        const real = fs.realpathSync(resolved);
        return real === normalizedRoot || real.startsWith(normalizedRoot + path.sep);
      }
    } catch {
      return false;
    }
    return true;
  });
}

/**
 * Browses a directory and returns files/folders with metadata and project detection.
 */
export function browseDirectory(requestedPath = DEFAULT_APPS_DIR) {
  let target = path.resolve(requestedPath || DEFAULT_APPS_DIR);

  if (!isSafePath(target)) {
    target = DEFAULT_APPS_DIR;
  }

  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    target = HOME_DIR;
  }

  const parentPath = path.dirname(target) !== target && isSafePath(path.dirname(target))
    ? path.dirname(target)
    : null;

  const entries = fs.readdirSync(target, { withFileTypes: true });
  const items = [];

  let isGitRepo = false;
  let detectedProject = null;

  // Check for project indicator files
  let hasGit = false;
  let pkgName = null;
  let pkgDesc = null;

  for (const entry of entries) {
    // Skip hidden system cache dirs
    if (entry.name === '.git') {
      hasGit = true;
      isGitRepo = true;
      continue;
    }

    const itemPath = path.join(target, entry.name);
    try {
      const isDir = entry.isDirectory();

      if (!isDir && entry.name === 'package.json') {
        try {
          const pkg = JSON.parse(fs.readFileSync(itemPath, 'utf-8'));
          pkgName = pkg.name;
          pkgDesc = pkg.description;
        } catch { /* ignore */ }
      }

      items.push({
        name: entry.name,
        path: itemPath,
        isDirectory: isDir,
        isProjectFolder: isDir && (
          fs.existsSync(path.join(itemPath, '.git')) ||
          fs.existsSync(path.join(itemPath, 'package.json')) ||
          fs.existsSync(path.join(itemPath, 'requirements.txt')) ||
          fs.existsSync(path.join(itemPath, 'Cargo.toml'))
        )
      });
    } catch {
      // ignore permission or unreadable errors
    }
  }

  // Sort: directories first, then alphabetically
  items.sort((a, b) => {
    if (a.isDirectory && !b.isDirectory) return -1;
    if (!a.isDirectory && b.isDirectory) return 1;
    return a.name.localeCompare(b.name);
  });

  if (hasGit || pkgName) {
    let branch = null;
    if (hasGit) {
      try {
        branch = execSync('git branch --show-current', { cwd: target, encoding: 'utf-8', timeout: 1500 }).trim();
      } catch { /* ignore */ }
    }
    detectedProject = {
      name: pkgName || path.basename(target),
      description: pkgDesc || `Проект в папке ${path.basename(target)}`,
      branch,
      path: target
    };
  }

  return {
    currentPath: target,
    parentPath,
    isGitRepo,
    detectedProject,
    items
  };
}

const IMAGE_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'svg', 'bmp', 'avif'
]);

const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'avif', 'wasm', 'bin', 'exe',
  'tar', 'gz', 'zip', '7z', 'pdf', 'mp4', 'mp3', 'wav', 'db', 'sqlite', 'pyc', 'class',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'woff', 'woff2', 'ttf', 'otf', 'eot'
]);

const MIME_MAP = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  avif: 'image/avif',
  pdf: 'application/pdf',
  json: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'application/javascript; charset=utf-8',
  mp4: 'video/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  zip: 'application/zip',
};

export function getMimeType(filePath) {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  return MIME_MAP[ext] || 'application/octet-stream';
}

/**
 * Reads text file content safely, or returns metadata for images/binaries.
 */
export function readFileContent(filePath) {
  const resolved = path.resolve(filePath);
  if (!isSafePath(resolved) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    throw new Error('Файл не найден или доступ заблокирован');
  }

  const stat = fs.statSync(resolved);
  const ext = path.extname(resolved).slice(1).toLowerCase();
  const isImage = IMAGE_EXTENSIONS.has(ext);
  const isBinary = BINARY_EXTENSIONS.has(ext) || isImage;

  if (isImage) {
    if (stat.size > 15 * 1024 * 1024) {
      throw new Error('Изображение слишком велико для предпросмотра (>15MB)');
    }
    return {
      path: resolved,
      name: path.basename(resolved),
      size: stat.size,
      extension: ext,
      isBinary: true,
      isImage: true,
      mimeType: getMimeType(resolved),
      content: ''
    };
  }

  if (isBinary) {
    return {
      path: resolved,
      name: path.basename(resolved),
      size: stat.size,
      extension: ext,
      isBinary: true,
      isImage: false,
      mimeType: getMimeType(resolved),
      content: `[Бинарный файл (${ext.toUpperCase()}) — размер: ${Math.max(1, Math.round(stat.size / 1024))} KB]`
    };
  }

  if (stat.size > 2 * 1024 * 1024) {
    throw new Error('Текстовый файл слишком велик для предпросмотра (>2MB)');
  }

  const content = fs.readFileSync(resolved, 'utf-8');
  return {
    path: resolved,
    name: path.basename(resolved),
    size: stat.size,
    extension: ext,
    isBinary: false,
    isImage: false,
    mimeType: getMimeType(resolved),
    content
  };
}

/**
 * Uploads a file (base64 encoded) into a target directory safely.
 */
export function uploadFileToDirectory(dirPath, { name, dataBase64 }) {
  const resolvedDir = path.resolve(dirPath || '');
  if (!isSafePath(resolvedDir) || !fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
    throw new Error('Целевая директория не найдена или доступ заблокирован');
  }

  const rawName = path.basename(String(name || '').trim()).replace(/[/\\:*?"<>|\x00-\x1f]/g, '_');
  if (!rawName || rawName === '.' || rawName === '..') {
    throw new Error('Некорректное имя файла');
  }

  const base64Clean = String(dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(base64Clean, 'base64');
  if (buffer.length > 25 * 1024 * 1024) {
    throw new Error('Файл превышает лимит загрузки (25MB)');
  }

  const targetFile = path.join(resolvedDir, rawName);
  if (!isSafePath(targetFile)) {
    throw new Error('Доступ к целевому пути заблокирован');
  }

  fs.writeFileSync(targetFile, buffer);
  return {
    name: rawName,
    path: targetFile,
    size: buffer.length
  };
}

/**
 * Deletes a single file safely (never deletes directories, project roots, or .git).
 */
export function deleteFileSafely(filePath) {
  const resolved = path.resolve(filePath || '');
  if (!isSafePath(resolved) || !fs.existsSync(resolved)) {
    throw new Error('Файл не найден или доступ заблокирован');
  }

  const stat = fs.lstatSync(resolved);
  if (stat.isDirectory()) {
    throw new Error('Удаление директорий через файловый менеджер запрещено');
  }

  const segments = resolved.split(path.sep);
  if (segments.includes('.git')) {
    throw new Error('Удаление системных файлов .git запрещено');
  }

  fs.unlinkSync(resolved);
  return { deleted: true, path: resolved, name: path.basename(resolved) };
}

/**
 * Returns Git status and changes for a project directory.
 */
export function getGitStatus(projectPath) {
  const resolved = path.resolve(projectPath);
  if (!fs.existsSync(path.join(resolved, '.git'))) {
    return { isGitRepo: false, isClean: true, branch: null, changedFiles: [], diffSummary: '' };
  }

  try {
    const branch = execSync('git branch --show-current', { cwd: resolved, encoding: 'utf-8', timeout: 2000 }).trim();
    const porcelain = execSync('git status --porcelain', { cwd: resolved, encoding: 'utf-8', timeout: 2000 }).trim();
    const diffStat = execSync('git diff --stat', { cwd: resolved, encoding: 'utf-8', timeout: 2000 }).trim();

    const changedFiles = [];
    if (porcelain) {
      const lines = porcelain.split('\n');
      for (const line of lines) {
        if (!line.trim()) continue;
        const status = line.slice(0, 2).trim();
        const file = line.slice(3).trim();
        changedFiles.push({ file, status });
      }
    }

    return {
      isGitRepo: true,
      branch: branch || 'HEAD',
      isClean: changedFiles.length === 0,
      changedFiles,
      diffSummary: diffStat
    };
  } catch (err) {
    return { isGitRepo: true, isClean: true, branch: 'unknown', changedFiles: [], error: err.message };
  }
}

/**
 * Adds an existing folder as a registered project in SQLite and projects.json.
 */
export function addFolderAsProject({ folderPath, name, description, category = 'apps' }) {
  const resolved = path.resolve(folderPath);
  if (!isSafePath(resolved) || !fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error('Указанная папка не существует или недоступна');
  }

  const id = path.basename(resolved).toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  const projName = name || path.basename(resolved);
  const projDesc = description || `Проект в ${resolved}`;

  // 1. Update SQLite
  dbRepo.upsertProject(id, projName, resolved);

  // 2. Update projects.json
  const existingList = loadConfiguredProjects();
  const existingIdx = existingList.findIndex((p) => p.id === id || path.resolve(p.path) === resolved);

  const newEntry = {
    id,
    name: projName,
    path: resolved,
    description: projDesc,
    category
  };

  if (existingIdx >= 0) {
    existingList[existingIdx] = newEntry;
  } else {
    existingList.push(newEntry);
  }

  fs.writeFileSync(PROJECTS_FILE, JSON.stringify(existingList, null, 2), 'utf-8');

  return newEntry;
}

/**
 * Creates a git commit in the specified project path
 */
export async function gitCommit({ projectPath, message, stageAll = true }) {
  const resolved = path.resolve(projectPath);
  if (!isSafePath(resolved)) throw new Error('Доступ к пути запрещен');
  if (!message || !message.trim()) throw new Error('Сообщение коммита обязательно');

  if (stageAll) {
    await execFileAsync('git', ['add', '-A'], { cwd: resolved, timeout: 5000 });
  }
  const { stdout } = await execFileAsync('git', ['commit', '-m', message.trim()], {
    cwd: resolved,
    timeout: 5000
  });
  return { success: true, output: stdout.trim() };
}

/**
 * Pushes committed changes to remote repository
 */
export async function gitPush({ projectPath, remote = 'origin' }) {
  const resolved = path.resolve(projectPath);
  if (!isSafePath(resolved)) throw new Error('Доступ к пути запрещен');

  const { stdout: branchOut } = await execFileAsync('git', ['branch', '--show-current'], {
    cwd: resolved,
    timeout: 2000
  });
  const branch = branchOut.trim();
  if (!branch) throw new Error('Не удалось определить текущую ветку (HEAD detached)');

  const { stdout, stderr } = await execFileAsync('git', ['push', remote, branch], {
    cwd: resolved,
    timeout: 30000
  });
  return { success: true, output: (stdout || stderr).trim(), branch };
}

/**
 * Discards all unstaged and uncommitted changes and cleans untracked files
 */
export async function gitDiscard({ projectPath }) {
  const resolved = path.resolve(projectPath);
  if (!isSafePath(resolved)) throw new Error('Доступ к пути запрещен');

  await execFileAsync('git', ['checkout', '--', '.'], { cwd: resolved, timeout: 5000 });
  await execFileAsync('git', ['clean', '-fd'], { cwd: resolved, timeout: 5000 });
  return { success: true };
}
