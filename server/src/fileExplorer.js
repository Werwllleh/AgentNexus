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
export function isSafePath(targetPath) {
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
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'svg', 'bmp', 'avif', 'jfif'
]);

const VIDEO_EXTENSIONS = new Set([
  'mp4', 'webm', 'mov', 'm4v', 'ogv'
]);

const AUDIO_EXTENSIONS = new Set([
  'mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus'
]);

const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'avif', 'jfif', 'wasm', 'bin', 'exe',
  'tar', 'gz', 'zip', '7z', 'rar', 'pdf', 'mp4', 'webm', 'mov', 'm4v', 'ogv',
  'mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus', 'db', 'sqlite', 'pyc', 'class',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'woff', 'woff2', 'ttf', 'otf', 'eot'
]);

const MIME_MAP = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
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
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  aac: 'audio/aac',
  opus: 'audio/opus',
  zip: 'application/zip',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
};

export function getMimeType(filePath) {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  return MIME_MAP[ext] || 'application/octet-stream';
}

/**
 * Reads text file content safely, or returns metadata for images/video/audio/pdf/binaries.
 */
export function readFileContent(filePath) {
  const resolved = path.resolve(filePath);
  if (!isSafePath(resolved) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    throw new Error('Файл не найден или доступ заблокирован');
  }

  const stat = fs.statSync(resolved);
  const ext = path.extname(resolved).slice(1).toLowerCase();
  const isImage = IMAGE_EXTENSIONS.has(ext);
  const isVideo = VIDEO_EXTENSIONS.has(ext);
  const isAudio = AUDIO_EXTENSIONS.has(ext);
  const isPdf = ext === 'pdf';
  const isBinary = BINARY_EXTENSIONS.has(ext) || isImage || isVideo || isAudio || isPdf;

  if (isImage) {
    if (stat.size > 25 * 1024 * 1024) {
      throw new Error('Изображение слишком велико для предпросмотра (>25MB)');
    }
    return {
      path: resolved,
      name: path.basename(resolved),
      size: stat.size,
      extension: ext,
      isBinary: true,
      isImage: true,
      isVideo: false,
      isAudio: false,
      isPdf: false,
      mimeType: getMimeType(resolved),
      content: ''
    };
  }

  if (isVideo || isAudio || isPdf) {
    return {
      path: resolved,
      name: path.basename(resolved),
      size: stat.size,
      extension: ext,
      isBinary: true,
      isImage: false,
      isVideo,
      isAudio,
      isPdf,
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
      isVideo: false,
      isAudio: false,
      isPdf: false,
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
    isVideo: false,
    isAudio: false,
    isPdf: false,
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
 * Moves a file or directory safely into a target directory.
 */
export function moveEntrySafely(sourcePath, targetDirPath) {
  const resolvedSrc = path.resolve(sourcePath || '');
  const resolvedTargetDir = path.resolve(targetDirPath || '');

  if (!isSafePath(resolvedSrc) || !fs.existsSync(resolvedSrc)) {
    throw new Error('Исходный файл или папка не найдены');
  }
  if (!isSafePath(resolvedTargetDir) || !fs.existsSync(resolvedTargetDir) || !fs.statSync(resolvedTargetDir).isDirectory()) {
    throw new Error('Целевая директория не найдена или недоступна');
  }

  const srcSegments = resolvedSrc.split(path.sep);
  const dstSegments = resolvedTargetDir.split(path.sep);
  if (srcSegments.includes('.git') || dstSegments.includes('.git')) {
    throw new Error('Перемещение системных файлов .git запрещено');
  }

  const baseName = path.basename(resolvedSrc);
  const destination = path.join(resolvedTargetDir, baseName);

  if (resolvedSrc === destination) {
    return { moved: false, from: resolvedSrc, to: destination, name: baseName };
  }
  if (resolvedTargetDir === resolvedSrc || resolvedTargetDir.startsWith(resolvedSrc + path.sep)) {
    throw new Error('Нельзя переместить папку внутрь самой себя');
  }
  if (!isSafePath(destination)) {
    throw new Error('Доступ к целевому пути заблокирован');
  }
  if (fs.existsSync(destination)) {
    throw new Error(`В целевой папке уже существует «${baseName}»`);
  }

  fs.renameSync(resolvedSrc, destination);
  return { moved: true, from: resolvedSrc, to: destination, name: baseName };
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
 * Saves edited UTF-8 text content into an existing file safely.
 */
export function writeFileSafely(filePath, content) {
  const resolved = path.resolve(filePath || '');
  if (!isSafePath(resolved) || !fs.existsSync(resolved)) {
    throw new Error('Файл не найден или доступ заблокирован');
  }
  const stat = fs.lstatSync(resolved);
  if (stat.isDirectory()) {
    throw new Error('Нельзя сохранить текст поверх директории');
  }
  if (resolved.split(path.sep).includes('.git')) {
    throw new Error('Редактирование системных файлов .git запрещено');
  }
  const text = String(content ?? '');
  const byteLen = Buffer.byteLength(text, 'utf-8');
  if (byteLen > 2 * 1024 * 1024) {
    throw new Error('Файл превышает лимит редактирования (2MB)');
  }
  fs.writeFileSync(resolved, text, 'utf-8');
  return { saved: true, path: resolved, name: path.basename(resolved), size: byteLen };
}

/**
 * Creates a new empty file or subfolder inside dirPath safely.
 */
export function createEntrySafely(dirPath, name, isDirectory = false) {
  const resolvedDir = path.resolve(dirPath || '');
  if (!isSafePath(resolvedDir) || !fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
    throw new Error('Целевая директория не найдена или недоступна');
  }
  const cleanName = path.basename(String(name || '').trim()).replace(/[/\\:*?"<>|\x00-\x1f]/g, '');
  if (!cleanName || cleanName === '.' || cleanName === '..' || cleanName === '.git') {
    throw new Error('Некорректное имя файла или папки');
  }
  const target = path.join(resolvedDir, cleanName);
  if (!isSafePath(target)) {
    throw new Error('Доступ к целевому пути заблокирован');
  }
  if (fs.existsSync(target)) {
    throw new Error(`«${cleanName}» уже существует в этой папке`);
  }
  if (isDirectory) {
    fs.mkdirSync(target, { recursive: false });
  } else {
    fs.writeFileSync(target, '', 'utf-8');
  }
  return { created: true, path: target, name: cleanName, isDirectory: Boolean(isDirectory) };
}

/**
 * Renames a file or folder within its parent directory safely.
 */
export function renameEntrySafely(sourcePath, newName) {
  const resolvedSrc = path.resolve(sourcePath || '');
  if (!isSafePath(resolvedSrc) || !fs.existsSync(resolvedSrc)) {
    throw new Error('Исходный файл или папка не найдены');
  }
  if (resolvedSrc.split(path.sep).includes('.git')) {
    throw new Error('Переименование системных файлов .git запрещено');
  }
  const cleanName = path.basename(String(newName || '').trim()).replace(/[/\\:*?"<>|\x00-\x1f]/g, '');
  if (!cleanName || cleanName === '.' || cleanName === '..' || cleanName === '.git') {
    throw new Error('Некорректное новое имя');
  }
  const parentDir = path.dirname(resolvedSrc);
  const destination = path.join(parentDir, cleanName);
  if (resolvedSrc === destination) {
    return { renamed: false, from: resolvedSrc, to: destination, name: cleanName };
  }
  if (!isSafePath(destination)) {
    throw new Error('Доступ к целевому пути заблокирован');
  }
  if (fs.existsSync(destination)) {
    throw new Error(`«${cleanName}» уже существует в этой папке`);
  }
  fs.renameSync(resolvedSrc, destination);
  return { renamed: true, from: resolvedSrc, to: destination, name: cleanName };
}

const IGNORED_SEARCH_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '.nuxt', '.cache',
  '__pycache__', '.venv', 'venv', 'coverage', '.worktrees', '.pytest_cache', 'target'
]);

/**
 * Fast recursive file search within a project directory (for @-mentions and File Explorer quick search).
 */
export function searchProjectFiles(projectPath, query = '', limit = 50) {
  const root = path.resolve(projectPath || '');
  if (!isSafePath(root) || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    return [];
  }
  const q = String(query || '').trim().toLowerCase();
  const maxResults = Math.min(120, Math.max(5, Number(limit) || 50));
  const matches = [];
  let visited = 0;
  const MAX_VISITED = 4000;

  const walk = (dir, depth) => {
    if (depth > 8 || visited >= MAX_VISITED) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (visited >= MAX_VISITED) break;
      if (entry.isDirectory() && IGNORED_SEARCH_DIRS.has(entry.name)) continue;
      visited += 1;
      const fullPath = path.join(dir, entry.name);
      const relPath = path.relative(root, fullPath).replace(/\\/g, '/');
      const isDir = entry.isDirectory();
      if (!q || relPath.toLowerCase().includes(q) || entry.name.toLowerCase().includes(q)) {
        const nameLower = entry.name.toLowerCase();
        const score = !q
          ? (isDir ? 1 : 0)
          : nameLower === q
            ? 0
            : nameLower.startsWith(q)
              ? 1
              : nameLower.includes(q)
                ? 2
                : 3;
        matches.push({ name: entry.name, path: fullPath, relativePath: relPath, isDirectory: isDir, score });
      }
      if (isDir) {
        walk(fullPath, depth + 1);
      }
    }
  };

  walk(root, 0);
  matches.sort((a, b) => a.score - b.score || a.relativePath.length - b.relativePath.length || a.relativePath.localeCompare(b.relativePath));
  return matches.slice(0, maxResults).map(({ score: _s, ...rest }) => rest);
}

/**
 * Fast text search across project files (uses `git grep` with safe JS fallback).
 */
export async function grepProjectCode(projectPath, query, limit = 60) {
  const root = path.resolve(projectPath || '');
  if (!isSafePath(root) || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    return [];
  }
  const q = String(query || '').trim();
  if (q.length < 2) return [];
  const maxResults = Math.min(120, Math.max(5, Number(limit) || 60));

  if (fs.existsSync(path.join(root, '.git'))) {
    try {
      const { stdout } = await execFileAsync(
        'git',
        ['grep', '-n', '-I', '-i', '-F', '--max-count', '8', '--', q],
        { cwd: root, timeout: 4000, maxBuffer: 2 * 1024 * 1024 }
      );
      const lines = stdout.split('\n').filter(Boolean);
      const results = [];
      for (const line of lines) {
        const firstColon = line.indexOf(':');
        if (firstColon <= 0) continue;
        const secondColon = line.indexOf(':', firstColon + 1);
        if (secondColon <= firstColon) continue;
        const relPath = line.slice(0, firstColon);
        const lineNum = parseInt(line.slice(firstColon + 1, secondColon), 10) || 1;
        const preview = line.slice(secondColon + 1).trim().slice(0, 220);
        results.push({
          relativePath: relPath,
          path: path.join(root, relPath),
          name: path.basename(relPath),
          line: lineNum,
          preview
        });
        if (results.length >= maxResults) break;
      }
      return results;
    } catch (err) {
      // git grep exits with code 1 when no matches found
      if (err && err.code === 1) return [];
    }
  }

  // Fallback for non-git directories
  const files = searchProjectFiles(root, '', 200).filter((f) => !f.isDirectory);
  const qLower = q.toLowerCase();
  const results = [];
  for (const f of files) {
    if (results.length >= maxResults) break;
    const ext = path.extname(f.name).slice(1).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext) || IMAGE_EXTENSIONS.has(ext)) continue;
    try {
      const st = fs.statSync(f.path);
      if (st.size > 512 * 1024) continue;
      const lines = fs.readFileSync(f.path, 'utf-8').split('\n');
      let perFile = 0;
      for (let i = 0; i < lines.length; i += 1) {
        if (lines[i].toLowerCase().includes(qLower)) {
          results.push({
            relativePath: f.relativePath,
            path: f.path,
            name: f.name,
            line: i + 1,
            preview: lines[i].trim().slice(0, 220)
          });
          perFile += 1;
          if (perFile >= 5 || results.length >= maxResults) break;
        }
      }
    } catch { /* skip unreadable */ }
  }
  return results;
}

/**
 * Returns unified git diff for a single changed file inside a project.
 */
export async function getGitFileDiff(projectPath, relativeFile) {
  const root = path.resolve(projectPath || '');
  if (!isSafePath(root) || !fs.existsSync(path.join(root, '.git'))) {
    throw new Error('Git-репозиторий не найден');
  }
  const rel = String(relativeFile || '').replace(/^\/+/, '');
  const full = path.resolve(root, rel);
  if (!full.startsWith(root + path.sep) || !isSafePath(full)) {
    throw new Error('Некорректный путь файла');
  }
  try {
    const { stdout } = await execFileAsync('git', ['diff', 'HEAD', '--', rel], {
      cwd: root,
      timeout: 4000,
      maxBuffer: 2 * 1024 * 1024
    });
    if (stdout.trim()) return { file: rel, diff: stdout };
  } catch { /* try untracked */ }
  if (fs.existsSync(full) && fs.statSync(full).isFile() && fs.statSync(full).size < 256 * 1024) {
    const content = fs.readFileSync(full, 'utf-8');
    const lines = content.split('\n').slice(0, 120).map((l) => `+ ${l}`).join('\n');
    return { file: rel, diff: `--- /dev/null\n+++ b/${rel}\n${lines}` };
  }
  return { file: rel, diff: '' };
}

/**
 * Reverts a single changed file (git checkout -- file) safely.
 */
export async function gitCheckoutFile(projectPath, relativeFile) {
  const root = path.resolve(projectPath || '');
  if (!isSafePath(root) || !fs.existsSync(path.join(root, '.git'))) {
    throw new Error('Git-репозиторий не найден');
  }
  const rel = String(relativeFile || '').replace(/^\/+/, '');
  const full = path.resolve(root, rel);
  if (!full.startsWith(root + path.sep) || !isSafePath(full)) {
    throw new Error('Некорректный путь файла');
  }
  try {
    await execFileAsync('git', ['checkout', 'HEAD', '--', rel], { cwd: root, timeout: 4000 });
    return { reverted: true, file: rel };
  } catch {
    // If file is untracked, remove it safely
    const { stdout } = await execFileAsync('git', ['ls-files', '--others', '--exclude-standard', '--', rel], {
      cwd: root,
      timeout: 3000
    });
    if (stdout.trim() && fs.existsSync(full) && fs.statSync(full).isFile()) {
      fs.unlinkSync(full);
      return { reverted: true, file: rel, removedUntracked: true };
    }
    throw new Error('Не удалось откатить файл');
  }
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
