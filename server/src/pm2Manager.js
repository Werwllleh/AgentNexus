/**
 * pm2Manager.js
 * Safe ES module for inspecting PM2 processes, reading log tails, and restarting services.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';

const execFile = promisify(execFileCb);

const PROCESS_NAME_RE = /^[a-zA-Z0-9._-]+$/;
const MAX_TAIL_BYTES = 256 * 1024; // 256 KB tail cap to avoid loading huge log files into RAM
const DEFAULT_LOG_LINES = 120;
const MIN_LOG_LINES = 10;
const MAX_LOG_LINES = 500;
const SELF_HOST_PROCESS_NAME = 'gemini-hub';

let cachedPm2Bin = null;

function isExecutableFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function buildPm2Env() {
  const home = process.env.HOME || os.homedir();
  const pm2Home = process.env.PM2_HOME || path.join(home, '.pm2');
  const nodeBinDir = path.dirname(process.execPath);
  const pathParts = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  if (!pathParts.includes(nodeBinDir)) {
    pathParts.unshift(nodeBinDir);
  }

  return {
    ...process.env,
    HOME: home,
    PM2_HOME: pm2Home,
    PATH: pathParts.join(path.delimiter)
  };
}

/**
 * Dynamically locate the pm2 executable without hardcoding Node versions.
 */
async function resolvePm2Bin() {
  const envBin = process.env.PM2_BIN?.trim();
  if (envBin && isExecutableFile(envBin)) {
    return envBin;
  }

  if (cachedPm2Bin && isExecutableFile(cachedPm2Bin)) {
    return cachedPm2Bin;
  }

  try {
    const { stdout } = await execFile('which', ['pm2'], {
      env: buildPm2Env(),
      timeout: 5000
    });
    const resolved = stdout.trim().split(/\r?\n/)[0]?.trim();
    if (resolved && isExecutableFile(resolved)) {
      cachedPm2Bin = resolved;
      return resolved;
    }
  } catch {
    // Fallback to sibling binary next to current Node executable
  }

  const siblingPm2 = path.join(path.dirname(process.execPath), 'pm2');
  if (isExecutableFile(siblingPm2)) {
    cachedPm2Bin = siblingPm2;
    return siblingPm2;
  }

  throw new Error('PM2 binary not found (checked PM2_BIN, which pm2, and Node bin dir)');
}

function isInsideProject(targetPath, resolvedProjectPath) {
  if (!targetPath || !resolvedProjectPath) return false;
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget === resolvedProjectPath) return true;
  const prefix = resolvedProjectPath.endsWith(path.sep)
    ? resolvedProjectPath
    : resolvedProjectPath + path.sep;
  return resolvedTarget.startsWith(prefix);
}

function parsePm2JsonOutput(rawOutput) {
  const trimmed = (rawOutput || '').trim();
  if (!trimmed) return [];

  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    const startIdx = trimmed.indexOf('[');
    if (startIdx !== -1) {
      const parsed = JSON.parse(trimmed.slice(startIdx));
      return Array.isArray(parsed) ? parsed : [];
    }
    throw new Error('Failed to parse PM2 jlist JSON output');
  }
}

function readLogTail(filePath, lineCount) {
  if (!filePath || typeof filePath !== 'string') return [];

  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return [];
  }

  if (!stat.isFile() || stat.size === 0) {
    return [];
  }

  const bytesToRead = Math.min(stat.size, MAX_TAIL_BYTES);
  const startPos = stat.size - bytesToRead;
  const buffer = Buffer.allocUnsafe(bytesToRead);

  let totalRead = 0;
  const fd = fs.openSync(filePath, 'r');
  try {
    while (totalRead < bytesToRead) {
      const readNow = fs.readSync(
        fd,
        buffer,
        totalRead,
        bytesToRead - totalRead,
        startPos + totalRead
      );
      if (readNow <= 0) break;
      totalRead += readNow;
    }
  } finally {
    fs.closeSync(fd);
  }

  if (totalRead === 0) return [];

  const text = buffer.toString('utf8', 0, totalRead);
  const lines = text.split(/\r?\n/);

  // Drop potentially truncated first line if we started reading mid-file
  if (startPos > 0 && lines.length > 1) {
    lines.shift();
  }

  // Drop trailing empty line caused by final newline
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  return lines.slice(-lineCount);
}

/**
 * List all PM2 processes, flagging and prioritizing processes belonging to projectPath.
 */
export async function listPm2Processes(projectPath = null) {
  const pm2Bin = await resolvePm2Bin();
  const { stdout } = await execFile(pm2Bin, ['jlist'], {
    env: buildPm2Env(),
    timeout: 10000,
    maxBuffer: 10 * 1024 * 1024
  });

  const rawList = parsePm2JsonOutput(stdout);
  const resolvedProject = projectPath ? path.resolve(projectPath) : null;
  const now = Date.now();

  const processes = rawList.map((proc) => {
    const pm2Env = proc.pm2_env || {};
    const monit = proc.monit || {};
    const status = String(pm2Env.status || 'unknown');
    const pmUptime = Number(pm2Env.pm_uptime) || 0;
    const cwd = pm2Env.pm_cwd || pm2Env.cwd || '';
    const script = pm2Env.pm_exec_path || '';

    const belongsToProject = Boolean(
      resolvedProject &&
      (isInsideProject(cwd, resolvedProject) || isInsideProject(script, resolvedProject))
    );

    return {
      id: proc.pm_id ?? pm2Env.pm_id ?? null,
      name: String(proc.name ?? pm2Env.name ?? ''),
      status,
      cpu: Number(monit.cpu) || 0,
      memoryBytes: Number(monit.memory) || 0,
      uptimeMs: status === 'online' && pmUptime > 0 ? Math.max(0, now - pmUptime) : 0,
      restarts: Number(pm2Env.restart_time) || 0,
      cwd,
      script,
      outLogPath: pm2Env.pm_out_log_path || '',
      errLogPath: pm2Env.pm_err_log_path || '',
      belongsToProject
    };
  });

  processes.sort((a, b) => {
    if (a.belongsToProject !== b.belongsToProject) {
      return a.belongsToProject ? -1 : 1;
    }
    const aOnline = a.status === 'online';
    const bOnline = b.status === 'online';
    if (aOnline !== bOnline) {
      return aOnline ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });

  return processes;
}

/**
 * Safely read tail lines of stdout/stderr logs for a known PM2 process.
 */
export async function getPm2Logs(processName, lines = DEFAULT_LOG_LINES) {
  if (!processName || typeof processName !== 'string') {
    throw new Error('Process name is required');
  }

  const processes = await listPm2Processes();
  const proc = processes.find((p) => p.name === processName);
  if (!proc) {
    throw new Error(`PM2 process "${processName}" not found`);
  }

  const lineCount = Math.min(MAX_LOG_LINES, Math.max(MIN_LOG_LINES, Number(lines) || DEFAULT_LOG_LINES));
  const outLines = readLogTail(proc.outLogPath, lineCount);
  const errLines = readLogTail(proc.errLogPath, lineCount);

  return {
    name: proc.name,
    status: proc.status,
    outLines,
    errLines,
    outLogPath: proc.outLogPath,
    errLogPath: proc.errLogPath
  };
}

/**
 * Restart a PM2 process by name, blocking synchronous self-restart of gemini-hub.
 */
export async function restartPm2Process(processName) {
  if (!processName || typeof processName !== 'string' || !PROCESS_NAME_RE.test(processName)) {
    throw new Error('Invalid PM2 process name');
  }

  const processes = await listPm2Processes();
  const proc = processes.find((p) => p.name === processName);
  if (!proc) {
    throw new Error(`PM2 process "${processName}" not found`);
  }

  if (processName === SELF_HOST_PROCESS_NAME) {
    return {
      success: false,
      isSelfHost: true,
      error: 'Перезапуск самого AgentNexus (gemini-hub) через UI заблокирован для защиты активных сессий'
    };
  }

  const pm2Bin = await resolvePm2Bin();
  await execFile(pm2Bin, ['restart', processName], {
    env: buildPm2Env(),
    timeout: 15000
  });

  return {
    success: true,
    name: processName
  };
}
