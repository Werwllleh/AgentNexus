import http from 'node:http';
import { execFile } from 'node:child_process';
import util from 'node:util';

const execFileAsync = util.promisify(execFile);

const IGNORED_PORTS = new Set([
  22, 25, 53, 80, 443, 5432, 5433, 27017, 6379, 3050
]);

/**
 * Scan for active listening TCP ports on the system
 */
export async function getListeningDevPorts() {
  try {
    const { stdout } = await execFileAsync('ss', ['-tlpn'], { timeout: 3000 });
    const lines = stdout.split('\n');
    const ports = [];

    for (const line of lines) {
      if (!line.includes('LISTEN')) continue;
      const parts = line.trim().split(/\s+/);
      if (parts.length < 4) continue;
      const localAddr = parts[3];
      const portMatch = localAddr.match(/:(\d+)$/);
      if (!portMatch) continue;
      const port = parseInt(portMatch[1], 10);
      if (port < 1000 || IGNORED_PORTS.has(port)) continue;

      let proc = 'unknown';
      const userMatch = line.match(/users:\(\("([^"]+)"/);
      if (userMatch) {
        proc = userMatch[1].split(' ')[0].replace(/[^a-zA-Z0-9_-]/g, '');
      }

      if (!ports.some((p) => p.port === port)) {
        ports.push({ port, process: proc, address: localAddr });
      }
    }

    // Sort: typical web ports (3000-9999) first, then ascending
    ports.sort((a, b) => {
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
