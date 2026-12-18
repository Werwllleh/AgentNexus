import fs from 'node:fs';
import http from 'node:http';
import { execFile } from 'node:child_process';
import util from 'node:util';
import { dbRepo } from './db.js';
import { remoteServerManager } from './remoteServerManager.js';

const execFileAsync = util.promisify(execFile);

const IGNORED_PORTS = new Set([
  22, 25, 53, 80, 443, 5432, 5433, 27017, 6379, 3050
]);

function matchProjectByCwd(cwd, projects) {
  if (!cwd) return null;
  for (const project of projects) {
    if (cwd === project.normalizedPath || cwd.startsWith(project.normalizedPath + '/')) {
      return project;
    }
  }
  return null;
}

function getPortSortRank(portInfo, currentProjectId) {
  if (currentProjectId && portInfo.projectId === currentProjectId) return 0;
  if (portInfo.projectId) return 1;
  return 2;
}

/**
 * Scan for active listening TCP ports on the system
 */
export async function getListeningDevPorts(currentProjectId = null) {
  try {
    const { stdout } = await execFileAsync('ss', ['-tlpn'], { timeout: 3000 });
    const lines = stdout.split('\n');
    const ports = [];

    let projects = [];
    try {
      projects = (dbRepo.getAllProjects() || [])
        .filter((p) => p && typeof p.path === 'string' && p.path.length > 0)
        .map((p) => ({
          ...p,
          normalizedPath: p.path.length > 1 ? p.path.replace(/\/+$/, '') : p.path
        }))
        // Longest path first so nested projects (e.g. /apps/main/foo vs /apps/main) match accurately
        .sort((a, b) => b.normalizedPath.length - a.normalizedPath.length);
    } catch {
      projects = [];
    }

    for (const line of lines) {
      if (!line.includes('LISTEN')) continue;
      const parts = line.trim().split(/\s+/);
      if (parts.length < 4) continue;
      const localAddr = parts[3];
      const portMatch = localAddr.match(/:(\d+)$/);
      if (!portMatch) continue;
      const port = parseInt(portMatch[1], 10);
      if (port < 1000 || IGNORED_PORTS.has(port)) continue;
      if (ports.some((p) => p.port === port)) continue;

      let proc = 'unknown';
      const userMatch = line.match(/users:\(\("([^"]+)"/);
      if (userMatch) {
        proc = userMatch[1].split(' ')[0].replace(/[^a-zA-Z0-9_-]/g, '');
      }

      let cwd = null;
      const pidMatch = line.match(/pid=(\d+)/);
      if (pidMatch) {
        try {
          cwd = fs.readlinkSync(`/proc/${pidMatch[1]}/cwd`);
        } catch {
          cwd = null;
        }
      }

      const matchedProject = matchProjectByCwd(cwd, projects);
      ports.push({
        port,
        process: proc,
        address: localAddr,
        projectId: matchedProject ? matchedProject.id : null,
        projectName: matchedProject ? matchedProject.name : null,
        cwd
      });
    }

    // Sort: current project first, then other recognized projects, then unrecognized;
    // within each group, typical web ports (3000-9999) first, then ascending
    ports.sort((a, b) => {
      const rankDiff = getPortSortRank(a, currentProjectId) - getPortSortRank(b, currentProjectId);
      if (rankDiff !== 0) return rankDiff;

      const aIsWeb = a.port >= 3000 && a.port <= 9999;
      const bIsWeb = b.port >= 3000 && b.port <= 9999;
      if (aIsWeb && !bIsWeb) return -1;
      if (!aIsWeb && bIsWeb) return 1;
      return a.port - b.port;
    });

    return ports;
  } catch (err) {
    console.warn('[DevPreview] Failed to scan listening ports:', err.message);
    return [];
  }
}

/**
 * Reverse proxy handler for previewing local dev apps inside AgentNexus iframe
 */
export function handlePreviewProxy(req, res) {
  const targetPort = parseInt(req.params.port, 10);
  if (!targetPort || targetPort < 1 || targetPort > 65535) {
    return res.status(400).json({ error: 'Неверный номер порта' });
  }

  // Preserve path and query
  let targetPath = req.url;
  if (!targetPath.startsWith('/')) {
    targetPath = '/' + targetPath;
  }

  const targetOptions = {
    hostname: '127.0.0.1',
    port: targetPort,
    path: targetPath,
    method: req.method,
    headers: {
      ...req.headers,
      host: `127.0.0.1:${targetPort}`,
      'accept-encoding': 'identity'
    }
  };
  delete targetOptions.headers['cookie'];

  const proxyReq = http.request(targetOptions, (proxyRes) => {
    const headers = { ...proxyRes.headers };
    // Remove headers that prevent iframe embedding
    delete headers['x-frame-options'];
    delete headers['content-security-policy'];
    delete headers['content-security-policy-report-only'];

    // Allow iframe embedding within AgentNexus
    headers['x-frame-options'] = 'SAMEORIGIN';

    res.writeHead(proxyRes.statusCode || 200, headers);
    proxyRes.pipe(res);
  });

  proxyReq.on('error', (err) => {
    res.status(502).json({
      error: `Dev-сервер на порту ${targetPort} недоступен (${err.message})`,
      port: targetPort
    });
  });

  req.pipe(proxyReq);
}

/**
 * Scan listening dev ports on a remote server via signed Anxdevkit RPC.
 */
export async function getRemoteListeningDevPorts(serverId, currentProjectId = null) {
  const remoteProjects = dbRepo.listRemoteProjects(serverId).map((p) => ({
    id: p.id,
    name: p.name,
    path: p.path
  }));
  const res = await remoteServerManager.callRpc(serverId, 'ops.listeningPorts', {
    projects: remoteProjects
  });
  const ports = Array.isArray(res?.ports) ? res.ports : [];
  ports.sort((a, b) => {
    const rankDiff = getPortSortRank(a, currentProjectId) - getPortSortRank(b, currentProjectId);
    if (rankDiff !== 0) return rankDiff;
    const aIsWeb = a.port >= 3000 && a.port <= 9999;
    const bIsWeb = b.port >= 3000 && b.port <= 9999;
    if (aIsWeb && !bIsWeb) return -1;
    if (!aIsWeb && bIsWeb) return 1;
    return a.port - b.port;
  });
  return ports;
}

/**
 * Transparent Reverse Proxy for Remote Server Web Preview via SSH forwardOut tunnel.
 * ZERO ports are ever exposed on Server B — traffic tunnels from Server A over SSH.
 */
export function handleRemotePreviewProxy(req, res) {
  const serverId = String(req.params.serverId || '').trim();
  const targetPort = parseInt(req.params.port, 10);
  if (!serverId || !targetPort || targetPort < 1000 || targetPort > 65535) {
    return res.status(400).json({ error: 'Неверные параметры сервера или порта' });
  }

  let targetPath = req.url || '/';
  if (!targetPath.startsWith('/')) {
    targetPath = '/' + targetPath;
  }

  const headers = {
    ...req.headers,
    host: `127.0.0.1:${targetPort}`,
    'accept-encoding': 'identity'
  };
  delete headers['cookie'];

  const proxyReq = http.request(
    {
      hostname: '127.0.0.1',
      port: targetPort,
      path: targetPath,
      method: req.method,
      headers,
      createConnection: (_opts, cb) => {
        remoteServerManager
          .forwardRemoteLocalPort(serverId, targetPort)
          .then((channel) => cb(null, channel))
          .catch((err) => cb(err));
      }
    },
    (proxyRes) => {
      const respHeaders = { ...proxyRes.headers };
      delete respHeaders['x-frame-options'];
      delete respHeaders['content-security-policy'];
      delete respHeaders['content-security-policy-report-only'];
      respHeaders['x-frame-options'] = 'SAMEORIGIN';

      res.writeHead(proxyRes.statusCode || 200, respHeaders);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('error', (err) => {
    if (!res.headersSent) {
      res.status(502).json({
        error: `Удалённый dev-сервер на порту ${targetPort} недоступен (${err.message})`,
        port: targetPort,
        serverId
      });
    }
  });

  req.pipe(proxyReq);
}
