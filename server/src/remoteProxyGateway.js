import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';
import { dbRepo } from './db.js';

const DEFAULT_MAX_CONNS_PER_GRANT = 32;
const DEFAULT_MAX_BYTES_PER_GRANT = 512 * 1024 * 1024; // 512 MB per turn/op
const DEFAULT_GRANT_TTL_MS = 30 * 60 * 1000; // 30 min max safety cap
const SOCKET_IDLE_TIMEOUT_MS = 120 * 1000;

export const STRICT_AI_DOMAINS = [
  'googleapis.com',
  '*.googleapis.com',
  'google.com',
  '*.google.com',
  'gstatic.com',
  '*.gstatic.com',
  'anthropic.com',
  '*.anthropic.com',
  'claude.ai',
  '*.claude.ai',
  'openai.com',
  '*.openai.com'
];

export const DEV_REGISTRY_DOMAINS = [
  'github.com',
  '*.github.com',
  'githubusercontent.com',
  '*.githubusercontent.com',
  'gitlab.com',
  '*.gitlab.com',
  'bitbucket.org',
  '*.bitbucket.org',
  'npmjs.org',
  '*.npmjs.org',
  'npmjs.com',
  '*.npmjs.com',
  'yarnpkg.com',
  '*.yarnpkg.com',
  'pypi.org',
  '*.pypi.org',
  'pythonhosted.org',
  '*.pythonhosted.org',
  'nodejs.org',
  '*.nodejs.org',
  'debian.org',
  '*.debian.org',
  'ubuntu.com',
  '*.ubuntu.com',
  'alpinelinux.org',
  '*.alpinelinux.org',
  'crates.io',
  '*.crates.io',
  'golang.org',
  '*.golang.org',
  'docker.io',
  '*.docker.io',
  'docker.com',
  '*.docker.com',
  'ghcr.io',
  '*.ghcr.io',
  'jsdelivr.net',
  '*.jsdelivr.net',
  'unpkg.com',
  'cloudflare.com',
  '*.cloudflare.com',
  'playwright.azureedge.net'
];

export const PROXY_POLICY_LABELS = {
  strict_ai: 'Только AI-домены',
  ai_plus_dev: 'AI + Реестры пакетов (Git/npm/PyPI/Node)',
  custom: 'Только свой список доменов',
  all_https: 'Любые публичные HTTPS (с анти-SSRF)'
};

function parseIpv4ToInt(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    num = ((num << 8) | n) >>> 0;
  }
  return num;
}

function isIpv4InCidr(ipInt, baseStr, prefixLen) {
  const baseInt = parseIpv4ToInt(baseStr);
  if (baseInt === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

const FORBIDDEN_IPV4_CIDRS = [
  ['0.0.0.0', 8],       // Current network / unspecified
  ['10.0.0.0', 8],      // RFC1918 Private
  ['100.64.0.0', 10],   // CGNAT / Tailscale
  ['127.0.0.0', 8],     // Loopback
  ['169.254.0.0', 16],  // Link-local / Cloud metadata (AWS/GCP/Azure)
  ['172.16.0.0', 12],   // RFC1918 Private
  ['192.0.0.0', 24],    // IETF Protocol
  ['192.0.2.0', 24],    // TEST-NET-1
  ['192.168.0.0', 16],  // RFC1918 Private
  ['198.18.0.0', 15],   // Benchmark
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24],  // TEST-NET-3
  ['224.0.0.0', 4],     // Multicast
  ['240.0.0.0', 4]      // Reserved / Broadcast
];

function expandIpv6Groups(rawIp) {
  let ip = String(rawIp || '').trim().toLowerCase();
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);

  // Handle trailing IPv4-mapped notation (e.g., ::ffff:127.0.0.1)
  const lastColon = ip.lastIndexOf(':');
  if (lastColon !== -1 && ip.slice(lastColon + 1).includes('.')) {
    const v4Part = ip.slice(lastColon + 1);
    const v4Int = parseIpv4ToInt(v4Part);
    if (v4Int === null) return null;
    const hi = ((v4Int >>> 16) & 0xffff).toString(16);
    const lo = (v4Int & 0xffff).toString(16);
    ip = `${ip.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = ip.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  if (halves.length === 1 && left.length !== 8) return null;

  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;

  const full = [...left, ...Array(missing).fill('0'), ...right];
  if (full.length !== 8) return null;

  const groups = [];
  for (const g of full) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    groups.push(parseInt(g, 16));
  }
  return groups;
}

/**
 * Returns true if the IP address is loopback, private, link-local, metadata,
 * multicast, unspecified, or IPv4-mapped/NAT64 pointing to a forbidden IPv4.
 */
export function isPrivateOrForbiddenIp(ipStr) {
  const ip = String(ipStr || '').trim().replace(/^\[|\]$/g, '');
  const version = net.isIP(ip);
  if (version === 4) {
    const intVal = parseIpv4ToInt(ip);
    if (intVal === null) return true;
    return FORBIDDEN_IPV4_CIDRS.some(([base, prefix]) => isIpv4InCidr(intVal, base, prefix));
  }
  if (version === 6) {
    const g = expandIpv6Groups(ip);
    if (!g) return true;
    // :: (unspecified) or ::1 (loopback)
    const isAllZeroPrefix = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0;
    if (isAllZeroPrefix && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true;
    // ::ffff:0:0/96 (IPv4-mapped) or ::ffff:0:0:0/96
    if (
      (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) ||
      (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0)
    ) {
      const v4Int = ((g[6] << 16) | g[7]) >>> 0;
      return FORBIDDEN_IPV4_CIDRS.some(([base, prefix]) => isIpv4InCidr(v4Int, base, prefix));
    }
    // 64:ff9b::/96 (NAT64 well-known prefix)
    if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
      const v4Int = ((g[6] << 16) | g[7]) >>> 0;
      return FORBIDDEN_IPV4_CIDRS.some(([base, prefix]) => isIpv4InCidr(v4Int, base, prefix));
    }
    // fc00::/7 (Unique Local Address)
    if ((g[0] & 0xfe00) === 0xfc00) return true;
    // fe80::/10 (Link-local)
    if ((g[0] & 0xffc0) === 0xfe80) return true;
    // fec0::/10 (Deprecated site-local)
    if ((g[0] & 0xffc0) === 0xfec0) return true;
    // ff00::/8 (Multicast)
    if ((g[0] & 0xff00) === 0xff00) return true;
    // 2001:db8::/32 (Documentation)
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
    return false;
  }
  return true;
}

/**
 * Validates an SSH remote server host against loopback / cloud-metadata SSRF.
 * Note: RFC1918 private LAN hosts are allowed for superadmin (e.g., VPN/intranet servers),
 * unless allowLoopback is explicitly false (default) which blocks 127.0.0.0/8, ::1, 0.0.0.0, 169.254.0.0/16.
 */
export async function validateSshHostTarget(rawHost, { allowLoopback = false } = {}) {
  const host = String(rawHost || '').trim().replace(/^\[|\]$/g, '');
  if (!host || host.length > 253 || /[\s/\\@:?#]/.test(host)) {
    throw new Error('Некорректный адрес хоста');
  }
  const lower = host.toLowerCase();
  if (!allowLoopback && (lower === 'localhost' || lower.endsWith('.localhost'))) {
    throw new Error('Подключение к localhost запрещено политикой безопасности');
  }

  let addresses = [];
  if (net.isIP(host)) {
    addresses = [{ address: host, family: net.isIP(host) }];
  } else {
    try {
      addresses = await dns.lookup(host, { all: true });
    } catch (err) {
      throw new Error(`Не удалось разрешить DNS для хоста "${host}": ${err.message}`);
    }
  }

  if (!addresses || addresses.length === 0) {
    throw new Error(`DNS не вернул IP-адресов для "${host}"`);
  }

  for (const entry of addresses) {
    const ip = entry.address;
    if (net.isIP(ip) === 4) {
      const intVal = parseIpv4ToInt(ip);
      if (intVal === null) throw new Error(`Некорректный IP: ${ip}`);
      if (isIpv4InCidr(intVal, '0.0.0.0', 8)) throw new Error('Адрес 0.0.0.0/8 запрещён');
      if (isIpv4InCidr(intVal, '169.254.0.0', 16)) throw new Error('Link-local / Cloud Metadata (169.254.0.0/16) запрещён');
      if (!allowLoopback && isIpv4InCidr(intVal, '127.0.0.0', 8)) {
        throw new Error('Loopback-адрес (127.0.0.0/8) запрещён');
      }
    } else if (net.isIP(ip) === 6) {
      const g = expandIpv6Groups(ip);
      if (!g) throw new Error(`Некорректный IPv6: ${ip}`);
      const isZeroPref = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0;
      if (isZeroPref && g[6] === 0 && g[7] === 0) throw new Error('Адрес :: запрещён');
      if (!allowLoopback && isZeroPref && g[6] === 0 && g[7] === 1) throw new Error('Loopback ::1 запрещён');
      if ((g[0] & 0xffc0) === 0xfe80) throw new Error('Link-local IPv6 fe80::/10 запрещён');
    }
  }

  return {
    host,
    resolvedIp: addresses[0].address,
    allIps: addresses.map((a) => a.address)
  };
}

export function matchDomainPattern(hostname, pattern) {
  const h = String(hostname || '').trim().toLowerCase().replace(/\.$/, '');
  const p = String(pattern || '').trim().toLowerCase().replace(/\.$/, '');
  if (!h || !p) return false;
  if (p.startsWith('*.')) {
    const base = p.slice(2);
    if (!base) return false;
    return h === base || h.endsWith(`.${base}`);
  }
  return h === p;
}

export function isDomainAllowedByPolicy(hostname, policy = 'ai_plus_dev', customDomains = []) {
  const h = String(hostname || '').trim().toLowerCase().replace(/\.$/, '');
  if (!h) return false;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
    return false;
  }

  const extras = Array.isArray(customDomains) ? customDomains.filter(Boolean) : [];
  if (policy === 'all_https') {
    return true;
  }
  if (policy === 'strict_ai') {
    return [...STRICT_AI_DOMAINS, ...extras].some((p) => matchDomainPattern(h, p));
  }
  if (policy === 'custom') {
    return extras.some((p) => matchDomainPattern(h, p));
  }
  // default: 'ai_plus_dev'
  return [...STRICT_AI_DOMAINS, ...DEV_REGISTRY_DOMAINS, ...extras].some((p) => matchDomainPattern(h, p));
}

export async function validateProxyTarget({
  host,
  port,
  policy = 'ai_plus_dev',
  allowedDomains = [],
  allowHttpPort80 = false,
  skipDnsCheckForUpstream = false
}) {
  const cleanHost = String(host || '').trim().replace(/^\[|\]$/g, '').toLowerCase();
  const portNum = Number(port);

  if (!cleanHost || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    return { allowed: false, reason: 'Некорректный целевой хост или порт' };
  }

  // 1. Strict Port Allowlist
  const allowedPorts = allowHttpPort80 ? new Set([443, 80]) : new Set([443]);
  if (!allowedPorts.has(portNum)) {
    return {
      allowed: false,
      reason: `Порт ${portNum} заблокирован политикой прокси (разрешены: ${Array.from(allowedPorts).join(', ')})`
    };
  }

  // 2. Reject forbidden hostnames immediately
  if (
    cleanHost === 'localhost' ||
    cleanHost.endsWith('.localhost') ||
    cleanHost.endsWith('.local') ||
    cleanHost.endsWith('.internal')
  ) {
    return { allowed: false, reason: `Внутренний домен "${cleanHost}" запрещён (SSRF)` };
  }

  // 3. Domain policy check (literal IP allowed only in all_https or explicit custom allowlist)
  const isLiteralIp = net.isIP(cleanHost) !== 0;
  if (isLiteralIp) {
    if (isPrivateOrForbiddenIp(cleanHost)) {
      return { allowed: false, reason: `Приватный или системный IP ${cleanHost} заблокирован (SSRF)` };
    }
    if (policy !== 'all_https' && !allowedDomains.includes(cleanHost)) {
      return { allowed: false, reason: `Прямое подключение по IP ${cleanHost} запрещено политикой "${policy}"` };
    }
    return { allowed: true, host: cleanHost, port: portNum, resolvedIp: cleanHost };
  }

  if (!isDomainAllowedByPolicy(cleanHost, policy, allowedDomains)) {
    return { allowed: false, reason: `Домен "${cleanHost}" не входит в разрешённый список ("${policy}")` };
  }

  // 4. DNS Resolution + Anti-SSRF IP check on ALL resolved records
  if (skipDnsCheckForUpstream) {
    // Even with upstream proxy, attempt local DNS sanity check if resolvable to prevent SSRF against Server A's LAN
    try {
      const records = await dns.lookup(cleanHost, { all: true });
      for (const rec of records) {
        if (isPrivateOrForbiddenIp(rec.address)) {
          return {
            allowed: false,
            resolvedIp: rec.address,
            reason: `Домен "${cleanHost}" резолвится в запрещённый IP ${rec.address} (SSRF)`
          };
        }
      }
      return { allowed: true, host: cleanHost, port: portNum, resolvedIp: records[0]?.address || cleanHost };
    } catch {
      // Upstream proxy (e.g. VPN SOCKS5) may resolve DNS remotely when local DNS fails
      return { allowed: true, host: cleanHost, port: portNum, resolvedIp: null };
    }
  }

  let records;
  try {
    records = await dns.lookup(cleanHost, { all: true });
  } catch (err) {
    return { allowed: false, reason: `DNS ошибка для "${cleanHost}": ${err.message}` };
  }

  if (!records || records.length === 0) {
    return { allowed: false, reason: `DNS не вернул записей для "${cleanHost}"` };
  }

  for (const rec of records) {
    if (isPrivateOrForbiddenIp(rec.address)) {
      return {
        allowed: false,
        resolvedIp: rec.address,
        reason: `Домен "${cleanHost}" резолвится в запрещённый IP ${rec.address} (SSRF)`
      };
    }
  }

  return {
    allowed: true,
    host: cleanHost,
    port: portNum,
    resolvedIp: records[0].address
  };
}

/**
 * Establishes a raw TCP tunnel through an optional upstream HTTP CONNECT or SOCKS5 proxy
 * (e.g., local VPN proxy configured on Server A via REMOTE_UPSTREAM_PROXY).
 */
function connectViaUpstreamProxy(upstreamUrlStr, targetHost, targetPort) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(upstreamUrlStr);
    } catch {
      return reject(new Error('Некорректный формат URL upstream-прокси'));
    }

    const proto = parsed.protocol.replace(/:$/, '').toLowerCase();
    const proxyHost = parsed.hostname;
    const proxyPort = Number(parsed.port) || (proto.startsWith('socks') ? 1080 : 8080);
    const username = parsed.username ? decodeURIComponent(parsed.username) : '';
    const password = parsed.password ? decodeURIComponent(parsed.password) : '';

    if (proto === 'http' || proto === 'https') {
      const sock = net.connect({ host: proxyHost, port: proxyPort });
      let settled = false;
      const done = (err, s) => {
        if (settled) return;
        settled = true;
        if (err) {
          try { sock.destroy(); } catch {}
          reject(err);
        } else {
          resolve(s);
        }
      };

      sock.setTimeout(15000, () => done(new Error('Таймаут подключения к upstream HTTP-прокси')));
      sock.once('error', (err) => done(err));
      sock.once('connect', () => {
        const lines = [
          `CONNECT ${targetHost}:${targetPort} HTTP/1.1`,
          `Host: ${targetHost}:${targetPort}`
        ];
        if (username || password) {
          const auth = Buffer.from(`${username}:${password}`).toString('base64');
          lines.push(`Proxy-Authorization: Basic ${auth}`);
        }
        lines.push('', '');
        sock.write(lines.join('\r\n'));
      });

      let buf = Buffer.alloc(0);
      const onData = (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) {
          if (buf.length > 8192) {
            sock.removeListener('data', onData);
            done(new Error('Слишком большой заголовок ответа upstream-прокси'));
          }
          return;
        }
        sock.removeListener('data', onData);
        const headerStr = buf.subarray(0, idx).toString('latin1');
        const rest = buf.subarray(idx + 4);
        const statusLine = headerStr.split('\r\n')[0] || '';
        if (!/^HTTP\/1\.[01]\s+200\b/i.test(statusLine)) {
          return done(new Error(`Upstream HTTP-прокси отклонил CONNECT: ${statusLine}`));
        }
        sock.setTimeout(0);
        if (rest.length > 0) sock.unshift(rest);
        done(null, sock);
      };
      sock.on('data', onData);
      return;
    }

    if (proto === 'socks5' || proto === 'socks5h' || proto === 'socks') {
      const sock = net.connect({ host: proxyHost, port: proxyPort });
      let settled = false;
      const done = (err, s) => {
        if (settled) return;
        settled = true;
        if (err) {
          try { sock.destroy(); } catch {}
          reject(err);
        } else {
          resolve(s);
        }
      };

      sock.setTimeout(15000, () => done(new Error('Таймаут подключения к upstream SOCKS5-прокси')));
      sock.once('error', (err) => done(err));

      const hasAuth = Boolean(username || password);
      let stage = 'greeting';
      let buf = Buffer.alloc(0);

      const sendConnectRequest = () => {
        const hostBuf = Buffer.from(targetHost, 'utf8');
        if (hostBuf.length > 255) {
          return done(new Error('Слишком длинное имя хоста для SOCKS5'));
        }
        const req = Buffer.alloc(4 + 1 + hostBuf.length + 2);
        req[0] = 0x05; // VER
        req[1] = 0x01; // CMD = CONNECT
        req[2] = 0x00; // RSV
        req[3] = 0x03; // ATYP = DOMAINNAME (remote DNS resolution)
        req[4] = hostBuf.length;
        hostBuf.copy(req, 5);
        req.writeUInt16BE(targetPort, 5 + hostBuf.length);
        stage = 'connect';
        sock.write(req);
      };

      const onData = (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length > 0) {
          if (stage === 'greeting') {
            if (buf.length < 2) return;
            const ver = buf[0];
            const method = buf[1];
            buf = buf.subarray(2);
            if (ver !== 0x05) return done(new Error('Неподдерживаемая версия SOCKS5 upstream'));
            if (method === 0x00) {
              sendConnectRequest();
            } else if (method === 0x02 && hasAuth) {
              const uBuf = Buffer.from(username, 'utf8');
              const pBuf = Buffer.from(password, 'utf8');
              const authReq = Buffer.alloc(3 + uBuf.length + pBuf.length);
              authReq[0] = 0x01;
              authReq[1] = uBuf.length;
              uBuf.copy(authReq, 2);
              authReq[2 + uBuf.length] = pBuf.length;
              pBuf.copy(authReq, 3 + uBuf.length);
              stage = 'auth';
              sock.write(authReq);
            } else {
              return done(new Error(`Upstream SOCKS5 отклонил метод авторизации (${method})`));
            }
          } else if (stage === 'auth') {
            if (buf.length < 2) return;
            const status = buf[1];
            buf = buf.subarray(2);
            if (status !== 0x00) return done(new Error('Ошибка авторизации на upstream SOCKS5-прокси'));
            sendConnectRequest();
          } else if (stage === 'connect') {
            if (buf.length < 4) return;
            if (buf[0] !== 0x05) return done(new Error('Некорректный ответ SOCKS5 upstream'));
            if (buf[1] !== 0x00) return done(new Error(`Upstream SOCKS5 ошибка CONNECT (код ${buf[1]})`));
            const atyp = buf[3];
            let needed = 0;
            if (atyp === 0x01) needed = 4 + 4 + 2;
            else if (atyp === 0x04) needed = 4 + 16 + 2;
            else if (atyp === 0x03) {
              if (buf.length < 5) return;
              needed = 4 + 1 + buf[4] + 2;
            } else {
              return done(new Error('Неизвестный ATYP от SOCKS5 upstream'));
            }
            if (buf.length < needed) return;
            const rest = buf.subarray(needed);
            sock.removeListener('data', onData);
            sock.setTimeout(0);
            if (rest.length > 0) sock.unshift(rest);
            return done(null, sock);
          }
        }
      };

      sock.on('data', onData);
      sock.once('connect', () => {
        const methods = hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
        sock.write(methods);
      });
      return;
    }

    reject(new Error(`Неподдерживаемый протокол upstream-прокси: ${proto}`));
  });
}

function parseBasicProxyAuth(headerVal) {
  if (!headerVal || typeof headerVal !== 'string') return null;
  const trimmed = headerVal.trim();
  if (!/^basic\s+/i.test(trimmed)) return null;
  const b64 = trimmed.replace(/^basic\s+/i, '').trim();
  try {
    const decoded = Buffer.from(b64, 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep <= 0) return null;
    return {
      username: decoded.slice(0, sep),
      password: decoded.slice(sep + 1)
    };
  } catch {
    return null;
  }
}

function safeEqualStrings(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

class RemoteProxyGateway {
  constructor() {
    this.server = null;
    this.port = null;
    this.grants = new Map(); // username -> GrantRecord
    this.grantIdToUser = new Map(); // grantId -> username
    this.startPromise = null;
  }

  async ensureStarted() {
    if (this.server && this.port) return this.port;
    if (this.startPromise) return this.startPromise;

    this.startPromise = new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        this.handleHttpForward(req, res).catch((err) => {
          if (!res.headersSent) {
            res.writeHead(502, { 'Content-Type': 'text/plain' });
            res.end(`Proxy error: ${err.message}`);
          }
        });
      });

      srv.on('connect', (req, clientSocket, head) => {
        this.handleConnect(req, clientSocket, head).catch(() => {
          try {
            clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
            clientSocket.destroy();
          } catch {}
        });
      });

      srv.on('error', (err) => {
        console.error('[RemoteProxyGateway] Server error:', err.message);
        reject(err);
      });

      // STRICTLY bind 127.0.0.1 ephemeral port — NEVER exposed to external network!
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        this.server = srv;
        this.port = addr.port;
        console.log(`[RemoteProxyGateway] Controlled egress proxy listening on 127.0.0.1:${this.port}`);
        resolve(this.port);
      });
    });

    try {
      return await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  getPort() {
    return this.port;
  }

  /**
   * Issues an ephemeral, turn-scoped Proxy-Authorization grant.
   * Revoking the grant immediately kills all open sockets associated with it.
   */
  issueGrant({
    serverId,
    conversationId = null,
    turnId = null,
    proxyMode = 'direct',
    proxyPolicy = 'ai_plus_dev',
    allowedDomains = [],
    allowHttpPort80 = false,
    upstreamProxyUrl = null,
    ttlMs = DEFAULT_GRANT_TTL_MS,
    maxConcurrentConns = DEFAULT_MAX_CONNS_PER_GRANT,
    maxBytes = DEFAULT_MAX_BYTES_PER_GRANT
  }) {
    const grantId = crypto.randomUUID();
    const username = `anx_${crypto.randomBytes(8).toString('hex')}`;
    const password = crypto.randomBytes(24).toString('base64url');
    const now = Date.now();

    const effectiveUpstream =
      proxyMode === 'upstream_proxy'
        ? upstreamProxyUrl || process.env.REMOTE_UPSTREAM_PROXY || null
        : null;

    const grant = {
      grantId,
      serverId: String(serverId),
      conversationId: conversationId ? String(conversationId) : null,
      turnId: turnId ? String(turnId) : null,
      username,
      password,
      proxyMode,
      proxyPolicy: proxyPolicy || 'ai_plus_dev',
      allowedDomains: Array.isArray(allowedDomains) ? allowedDomains : [],
      allowHttpPort80: Boolean(allowHttpPort80),
      upstreamProxyUrl: effectiveUpstream,
      createdAt: now,
      expiresAt: now + Math.max(10_000, Number(ttlMs) || DEFAULT_GRANT_TTL_MS),
      maxConcurrentConns,
      maxBytes,
      activeConns: 0,
      totalBytes: 0,
      sockets: new Set(),
      revoked: false,
      timer: null
    };

    grant.timer = setTimeout(() => {
      this.revokeGrant(grantId);
    }, grant.expiresAt - now);
    grant.timer.unref?.();

    this.grants.set(username, grant);
    this.grantIdToUser.set(grantId, username);

    return {
      grantId,
      username,
      password,
      expiresAt: grant.expiresAt,
      buildProxyUrl: (remoteTunnelPort) =>
        `http://${encodeURIComponent(username)}:${encodeURIComponent(password)}@127.0.0.1:${remoteTunnelPort}`,
      revoke: () => this.revokeGrant(grantId)
    };
  }

  authenticateRequest(req) {
    const parsed = parseBasicProxyAuth(req.headers['proxy-authorization']);
    if (!parsed) return { ok: false, reason: 'Отсутствует Proxy-Authorization' };

    const grant = this.grants.get(parsed.username);
    if (!grant || grant.revoked) {
      return { ok: false, reason: 'Недействительный или отозванный токен прокси' };
    }
    if (!safeEqualStrings(parsed.password, grant.password)) {
      return { ok: false, reason: 'Неверный секрет токена прокси' };
    }
    if (Date.now() > grant.expiresAt) {
      this.revokeGrant(grant.grantId);
      return { ok: false, reason: 'Срок действия токена прокси истёк' };
    }
    if (grant.activeConns >= grant.maxConcurrentConns) {
      return { ok: false, grant, reason: 'Превышен лимит одновременных соединений' };
    }
    if (grant.totalBytes >= grant.maxBytes) {
      return { ok: false, grant, reason: 'Превышен лимит трафика на текущий ход' };
    }
    return { ok: true, grant };
  }

  revokeGrant(grantId) {
    const username = this.grantIdToUser.get(grantId);
    if (!username) return false;
    this.grantIdToUser.delete(grantId);
    const grant = this.grants.get(username);
    if (!grant) return false;

    grant.revoked = true;
    if (grant.timer) {
      clearTimeout(grant.timer);
      grant.timer = null;
    }
    for (const sock of grant.sockets) {
      try {
        sock.destroy();
      } catch {}
    }
    grant.sockets.clear();
    this.grants.delete(username);
    return true;
  }

  revokeAllForServer(serverId) {
    const sid = String(serverId);
    let count = 0;
    for (const grant of Array.from(this.grants.values())) {
      if (grant.serverId === sid) {
        if (this.revokeGrant(grant.grantId)) count++;
      }
    }
    return count;
  }

  getActiveGrantsSummary(serverId = null) {
    const list = [];
    for (const g of this.grants.values()) {
      if (serverId && g.serverId !== String(serverId)) continue;
      list.push({
        grantId: g.grantId,
        serverId: g.serverId,
        conversationId: g.conversationId,
        turnId: g.turnId,
        proxyMode: g.proxyMode,
        proxyPolicy: g.proxyPolicy,
        activeConns: g.activeConns,
        totalBytes: g.totalBytes,
        expiresAt: g.expiresAt
      });
    }
    return list;
  }

  parseHostPort(rawTarget, defaultPort = 443) {
    const str = String(rawTarget || '').trim();
    if (!str) return null;
    // IPv6 bracket notation [::1]:443
    if (str.startsWith('[')) {
      const endBracket = str.indexOf(']');
      if (endBracket === -1) return null;
      const host = str.slice(1, endBracket);
      const rest = str.slice(endBracket + 1);
      const port = rest.startsWith(':') ? Number(rest.slice(1)) : defaultPort;
      return { host, port };
    }
    const idx = str.lastIndexOf(':');
    if (idx === -1) return { host: str, port: defaultPort };
    return { host: str.slice(0, idx), port: Number(str.slice(idx + 1)) };
  }

  async handleConnect(req, clientSocket, head) {
    const auth = this.authenticateRequest(req);
    const target = this.parseHostPort(req.url, 443);

    if (!auth.ok) {
      if (auth.grant) {
        dbRepo.recordRemoteProxyAudit({
          serverId: auth.grant.serverId,
          conversationId: auth.grant.conversationId,
          turnId: auth.grant.turnId,
          protocol: 'CONNECT',
          targetHost: target?.host || String(req.url || ''),
          targetPort: target?.port || 0,
          action: 'deny',
          reason: auth.reason
        });
      }
      try {
        clientSocket.write(
          'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="AnxdevkitProxy"\r\nConnection: close\r\n\r\n'
        );
        clientSocket.destroy();
      } catch {}
      return;
    }

    const { grant } = auth;
    if (!target) {
      clientSocket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      clientSocket.destroy();
      return;
    }

    const check = await validateProxyTarget({
      host: target.host,
      port: target.port,
      policy: grant.proxyPolicy,
      allowedDomains: grant.allowedDomains,
      allowHttpPort80: grant.allowHttpPort80,
      skipDnsCheckForUpstream: Boolean(grant.upstreamProxyUrl)
    });

    if (!check.allowed) {
      dbRepo.recordRemoteProxyAudit({
        serverId: grant.serverId,
        conversationId: grant.conversationId,
        turnId: grant.turnId,
        protocol: 'CONNECT',
        targetHost: target.host,
        targetPort: target.port,
        resolvedIp: check.resolvedIp || null,
        action: 'deny',
        reason: check.reason
      });
      try {
        clientSocket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        clientSocket.destroy();
      } catch {}
      return;
    }

    let upstreamSocket;
    try {
      if (grant.upstreamProxyUrl) {
        upstreamSocket = await connectViaUpstreamProxy(grant.upstreamProxyUrl, check.host, check.port);
      } else {
        upstreamSocket = await new Promise((resolve, reject) => {
          // Connect directly to validated resolvedIp to defeat DNS rebinding!
          const s = net.connect({ host: check.resolvedIp, port: check.port });
          s.setTimeout(15000, () => {
            s.destroy();
            reject(new Error('Upstream connect timeout'));
          });
          s.once('error', reject);
          s.once('connect', () => {
            s.setTimeout(0);
            resolve(s);
          });
        });
      }
    } catch (err) {
      dbRepo.recordRemoteProxyAudit({
        serverId: grant.serverId,
        conversationId: grant.conversationId,
        turnId: grant.turnId,
        protocol: 'CONNECT',
        targetHost: check.host,
        targetPort: check.port,
        resolvedIp: check.resolvedIp || null,
        action: 'deny',
        reason: `Ошибка соединения: ${err.message}`
      });
      try {
        clientSocket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
        clientSocket.destroy();
      } catch {}
      return;
    }

    if (grant.revoked) {
      upstreamSocket.destroy();
      clientSocket.destroy();
      return;
    }

    grant.activeConns += 1;
    grant.sockets.add(clientSocket);
    grant.sockets.add(upstreamSocket);

    let bytesIn = 0;
    let bytesOut = 0;
    let cleaned = false;

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      grant.activeConns = Math.max(0, grant.activeConns - 1);
      grant.sockets.delete(clientSocket);
      grant.sockets.delete(upstreamSocket);
      try { clientSocket.destroy(); } catch {}
      try { upstreamSocket.destroy(); } catch {}
      dbRepo.recordRemoteProxyAudit({
        serverId: grant.serverId,
        conversationId: grant.conversationId,
        turnId: grant.turnId,
        protocol: 'CONNECT',
        targetHost: check.host,
        targetPort: check.port,
        resolvedIp: check.resolvedIp || null,
        action: 'allow',
        bytesIn,
        bytesOut
      });
    };

    clientSocket.setTimeout(SOCKET_IDLE_TIMEOUT_MS, cleanup);
    upstreamSocket.setTimeout(SOCKET_IDLE_TIMEOUT_MS, cleanup);

    clientSocket.on('data', (chunk) => {
      bytesOut += chunk.length;
      grant.totalBytes += chunk.length;
      if (grant.revoked || grant.totalBytes > grant.maxBytes) {
        cleanup();
      }
    });
    upstreamSocket.on('data', (chunk) => {
      bytesIn += chunk.length;
      grant.totalBytes += chunk.length;
      if (grant.revoked || grant.totalBytes > grant.maxBytes) {
        cleanup();
      }
    });

    clientSocket.once('close', cleanup);
    clientSocket.once('error', cleanup);
    upstreamSocket.once('close', cleanup);
    upstreamSocket.once('error', cleanup);

    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head && head.length > 0) {
      bytesOut += head.length;
      upstreamSocket.write(head);
    }
    clientSocket.pipe(upstreamSocket);
    upstreamSocket.pipe(clientSocket);
  }

  async handleHttpForward(req, res) {
    const auth = this.authenticateRequest(req);
    if (!auth.ok) {
      res.writeHead(407, {
        'Proxy-Authenticate': 'Basic realm="AnxdevkitProxy"',
        'Content-Type': 'text/plain'
      });
      res.end(auth.reason || 'Proxy Authentication Required');
      return;
    }

    const { grant } = auth;
    let parsedUrl;
    try {
      parsedUrl = new URL(req.url);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('Invalid proxy URL');
      return;
    }

    const targetHost = parsedUrl.hostname;
    const targetPort = Number(parsedUrl.port) || (parsedUrl.protocol === 'https:' ? 443 : 80);

    const check = await validateProxyTarget({
      host: targetHost,
      port: targetPort,
      policy: grant.proxyPolicy,
      allowedDomains: grant.allowedDomains,
      allowHttpPort80: grant.allowHttpPort80,
      skipDnsCheckForUpstream: Boolean(grant.upstreamProxyUrl)
    });

    if (!check.allowed) {
      dbRepo.recordRemoteProxyAudit({
        serverId: grant.serverId,
        conversationId: grant.conversationId,
        turnId: grant.turnId,
        protocol: 'HTTP',
        targetHost,
        targetPort,
        resolvedIp: check.resolvedIp || null,
        action: 'deny',
        reason: check.reason
      });
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end(check.reason || 'Forbidden');
      return;
    }

    const headers = { ...req.headers };
    delete headers['proxy-authorization'];
    delete headers['proxy-connection'];
    headers.host = parsedUrl.host;

    const createConnection = grant.upstreamProxyUrl
      ? (_opts, cb) => {
          connectViaUpstreamProxy(grant.upstreamProxyUrl, check.host, check.port)
            .then((s) => cb(null, s))
            .catch((e) => cb(e));
        }
      : (_opts, cb) => {
          const s = net.connect({ host: check.resolvedIp, port: check.port });
          cb(null, s);
        };

    const proxyReq = http.request(
      {
        host: check.resolvedIp || check.host,
        port: check.port,
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: req.method,
        headers,
        createConnection
      },
      (proxyRes) => {
        let bytesIn = 0;
        proxyRes.on('data', (c) => {
          bytesIn += c.length;
          grant.totalBytes += c.length;
        });
        proxyRes.on('end', () => {
          dbRepo.recordRemoteProxyAudit({
            serverId: grant.serverId,
            conversationId: grant.conversationId,
            turnId: grant.turnId,
            protocol: 'HTTP',
            targetHost: check.host,
            targetPort: check.port,
            resolvedIp: check.resolvedIp || null,
            action: 'allow',
            bytesIn
          });
        });
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );

    proxyReq.on('error', (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain' });
        res.end(`Upstream error: ${err.message}`);
      }
    });
    req.pipe(proxyReq);
  }

  async shutdown() {
    for (const g of Array.from(this.grants.values())) {
      this.revokeGrant(g.grantId);
    }
    if (this.server) {
      await new Promise((resolve) => this.server.close(() => resolve()));
      this.server = null;
      this.port = null;
    }
  }
}

export const remoteProxyGateway = new RemoteProxyGateway();
