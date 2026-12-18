import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import ssh2Pkg from 'ssh2';
import { dbRepo } from './db.js';
import { logSecurityIncident } from './guardrails.js';
import { telegramBot } from './telegramBot.js';
import { evaluateSecurityPosture } from './securityPosture.js';
import {
  computeSshKeyFingerprint,
  decryptVaultSecret,
  decryptVaultSecretBuffer,
  encryptVaultSecret,
  generateControlKeypair,
  signRpcEnvelope
} from './vault.js';
import {
  PROXY_POLICY_LABELS,
  remoteProxyGateway,
  validateSshHostTarget
} from './remoteProxyGateway.js';
import {
  buildAuthorizedKeysLine,
  buildGatewayWrapperScript,
  getDevkitBundle
} from './devkit/index.js';

const { Client: SshClient, utils: sshUtils } = ssh2Pkg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REMOTE_WORKSPACES_ROOT = path.resolve(__dirname, '../data/remote_workspaces');

const RPC_TIMEOUT_MS = 90_000;
const CONNECT_TIMEOUT_MS = 20_000;
const MAX_LINE_BYTES = 16 * 1024 * 1024;
const PORTABLE_NODE_VERSION = 'v22.14.0';

function parseHostKeyAlgo(keyBuf) {
  try {
    if (!Buffer.isBuffer(keyBuf) || keyBuf.length < 8) return 'ssh-unknown';
    const len = keyBuf.readUInt32BE(0);
    if (len > 0 && len < 64 && 4 + len <= keyBuf.length) {
      return keyBuf.subarray(4, 4 + len).toString('ascii');
    }
  } catch {}
  return 'ssh-unknown';
}

function safeJsonParse(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function serializeServerForClient(row, activeSession = null) {
  if (!row) return null;
  const secretTypes = dbRepo.listRemoteServerSecretTypes(row.id);
  const allowedDomains = safeJsonParse(row.allowed_domains_json, []);
  const osInfo = safeJsonParse(row.os_info_json, null);
  const securityAudit = safeJsonParse(row.last_security_audit_json, null);
  const keysBaseline = safeJsonParse(row.authorized_keys_baseline_json, null);
  const activeGrants = remoteProxyGateway.getActiveGrantsSummary(row.id);
  const remoteProjects = dbRepo.listRemoteProjects(row.id);

  return {
    id: row.id,
    name: row.name,
    host: row.host,
    port: row.port,
    username: row.username,
    authType: row.auth_type,
    keyFingerprint: row.key_fingerprint || null,
    hasPassphrase: Boolean(row.has_passphrase),
    bootstrapPasswordPurged: Boolean(row.bootstrap_password_purged),
    hasStoredPassword: secretTypes.includes('ssh_password'),
    hasDedicatedKey: secretTypes.includes('dedicated_ssh_key'),
    hasUpstreamProxyUrl: secretTypes.includes('upstream_proxy_url'),
    hostKeyFingerprint: row.host_key_fingerprint,
    devkitStatus: row.devkit_status,
    devkitVersion: row.devkit_version || null,
    devkitHash: row.devkit_hash ? `${row.devkit_hash.slice(0, 12)}...` : null,
    remoteAppsDir: row.remote_apps_dir || null,
    proxyMode: row.proxy_mode || 'direct',
    proxyPolicy: row.proxy_policy || 'ai_plus_dev',
    proxyPolicyLabel: PROXY_POLICY_LABELS[row.proxy_policy] || row.proxy_policy,
    allowedDomains: Array.isArray(allowedDomains) ? allowedDomains : [],
    allowHttpPort80: Boolean(row.allow_http_port80),
    allowPty: Boolean(row.allow_pty),
    isRevoked: Boolean(row.is_revoked),
    isConnected: Boolean(activeSession && activeSession.ready),
    reverseTunnelPort: activeSession?.reverseTunnelPort || null,
    activeProxyGrants: activeGrants.length,
    projectCount: remoteProjects.length,
    lastSeenAt: row.last_seen_at || null,
    lastLatencyMs: row.last_latency_ms ?? null,
    lastError: row.last_error || null,
    osInfo,
    securityRiskLevel: row.security_risk_level || 'unknown',
    lastSecurityAuditAt: row.last_security_audit_at || null,
    hasKeysBaseline: Boolean(keysBaseline?.hash),
    securityAudit,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

class RemoteServerManager {
  constructor() {
    this.connections = new Map(); // serverId -> ConnectionState
    this.connectLocks = new Map(); // serverId -> Promise
  }

  listServers() {
    const rows = dbRepo.listRemoteServers();
    return rows.map((r) => serializeServerForClient(r, this.connections.get(r.id)));
  }

  getServer(serverId) {
    const row = dbRepo.getRemoteServerById(serverId);
    return row ? serializeServerForClient(row, this.connections.get(row.id)) : null;
  }

  /**
   * Step 1 of TOFU Host Key Pinning: probes SSH server host key WITHOUT sending any credentials.
   */
  async probeHostKey({ host, port = 22 }) {
    const portNum = Math.max(1, Math.min(65535, Number(port) || 22));
    const allowLoopback = process.env.ANX_ALLOW_LOOPBACK_SSH === '1';
    const validated = await validateSshHostTarget(host, { allowLoopback });

    return await new Promise((resolve, reject) => {
      const client = new SshClient();
      let captured = null;
      let finished = false;

      const finish = (err, data) => {
        if (finished) return;
        finished = true;
        try { client.end(); } catch {}
        try { client.destroy(); } catch {}
        if (err) reject(err);
        else resolve(data);
      };

      const timer = setTimeout(() => {
        finish(new Error(`Таймаут подключения к ${validated.host}:${portNum}`));
      }, 10_000);

      client.on('error', (err) => {
        clearTimeout(timer);
        if (captured) {
          return finish(null, captured);
        }
        finish(new Error(`Не удалось получить SSH-ключ хоста: ${err.message}`));
      });

      client.on('close', () => {
        clearTimeout(timer);
        if (captured) return finish(null, captured);
        finish(new Error('SSH-сервер закрыл соединение до обмена ключами'));
      });

      client.connect({
        host: validated.resolvedIp,
        port: portNum,
        username: 'probe',
        readyTimeout: 10_000,
        tryKeyboard: false,
        authHandler: () => false,
        hostVerifier: (keyBuf) => {
          const algo = parseHostKeyAlgo(keyBuf);
          const fingerprint = computeSshKeyFingerprint(keyBuf);
          const publicKey = `${algo} ${keyBuf.toString('base64')}`;
          captured = {
            host: validated.host,
            resolvedIp: validated.resolvedIp,
            port: portNum,
            algorithm: algo,
            hostKeyFingerprint: fingerprint,
            hostPublicKey: publicKey
          };
          // Abort immediately after capturing host key — zero credentials sent!
          return false;
        }
      });
    });
  }

  /**
   * Registers a new remote server with encrypted credentials and mandatory Host Key Pinning.
   */
  async createServer(input) {
    const name = String(input.name || '').trim();
    const host = String(input.host || '').trim();
    const port = Math.max(1, Math.min(65535, Number(input.port) || 22));
    const username = String(input.username || '').trim();
    const authType = input.authType === 'password' ? 'password' : 'key';
    const hostKeyFingerprint = String(input.hostKeyFingerprint || '').trim();
    const hostPublicKey = String(input.hostPublicKey || '').trim();

    if (!name || name.length > 120) throw new Error('Укажите название сервера (до 120 символов)');
    if (!host) throw new Error('Укажите адрес хоста или IP');
    if (!username || !/^[a-zA-Z0-9._-]+$/.test(username)) {
      throw new Error('Некорректное имя SSH-пользователя');
    }
    if (!hostKeyFingerprint || !hostPublicKey) {
      throw new Error('Обязательно подтвердите SHA-256 отпечаток SSH-ключа хоста (Host Key Pinning)');
    }

    const allowLoopback = process.env.ANX_ALLOW_LOOPBACK_SSH === '1';
    await validateSshHostTarget(host, { allowLoopback });

    if (authType === 'key') {
      if (!input.privateKey || !String(input.privateKey).trim()) {
        throw new Error('Укажите приватный SSH-ключ');
      }
      // Validate SSH key syntax before saving
      const parsed = sshUtils.parseKey(String(input.privateKey).trim(), input.passphrase || undefined);
      if (parsed instanceof Error) {
        throw new Error(`Некорректный SSH-ключ или неверная passphrase: ${parsed.message}`);
      }
    } else {
      if (!input.password || !String(input.password)) {
        throw new Error('Укажите SSH-пароль для первичного подключения');
      }
    }

    const serverId = crypto.randomUUID();
    const controlKp = generateControlKeypair();

    const allowedDomains = Array.isArray(input.allowedDomains)
      ? input.allowedDomains.map((d) => String(d).trim().toLowerCase()).filter(Boolean)
      : [];

    let keyFingerprint = null;
    if (authType === 'key') {
      const parsed = sshUtils.parseKey(String(input.privateKey).trim(), input.passphrase || undefined);
      const pubSsh = Array.isArray(parsed) ? parsed[0].getPublicSSH() : parsed.getPublicSSH();
      keyFingerprint = computeSshKeyFingerprint(pubSsh);
    }

    const proxyMode = input.proxyMode === 'upstream_proxy' ? 'upstream_proxy' : 'direct';
    const proxyPolicy = ['strict_ai', 'ai_plus_dev', 'custom', 'all_https'].includes(input.proxyPolicy)
      ? input.proxyPolicy
      : 'ai_plus_dev';

    dbRepo.createRemoteServer({
      id: serverId,
      name,
      host,
      port,
      username,
      authType,
      keyFingerprint,
      hasPassphrase: Boolean(input.passphrase),
      bootstrapPasswordPurged: false,
      hostKeyFingerprint,
      hostPublicKey,
      controlPublicKey: controlKp.publicKeyPem,
      devkitStatus: 'pending',
      remoteAppsDir: input.remoteAppsDir ? String(input.remoteAppsDir).trim() : null,
      proxyMode,
      proxyPolicy,
      allowedDomains,
      allowHttpPort80: Boolean(input.allowHttpPort80),
      allowPty: input.allowPty !== false
    });

    // Encrypt and store secrets separately with AAD bound to serverId + secretType
    dbRepo.upsertRemoteServerSecret(
      serverId,
      'control_ed25519_priv',
      encryptVaultSecret(controlKp.privateKeyPem, { serverId, secretType: 'control_ed25519_priv' })
    );

    if (authType === 'key') {
      dbRepo.upsertRemoteServerSecret(
        serverId,
        'ssh_private_key',
        encryptVaultSecret(String(input.privateKey).trim(), { serverId, secretType: 'ssh_private_key' })
      );
      if (input.passphrase) {
        dbRepo.upsertRemoteServerSecret(
          serverId,
          'ssh_passphrase',
          encryptVaultSecret(String(input.passphrase), { serverId, secretType: 'ssh_passphrase' })
        );
      }
    } else {
      dbRepo.upsertRemoteServerSecret(
        serverId,
        'ssh_password',
        encryptVaultSecret(String(input.password), { serverId, secretType: 'ssh_password' })
      );
    }

    if (input.upstreamProxyUrl && String(input.upstreamProxyUrl).trim()) {
      const cleanProxy = String(input.upstreamProxyUrl).trim();
      new URL(cleanProxy); // validate URL format
      dbRepo.upsertRemoteServerSecret(
        serverId,
        'upstream_proxy_url',
        encryptVaultSecret(cleanProxy, { serverId, secretType: 'upstream_proxy_url' })
      );
    }

    return this.getServer(serverId);
  }

  updateServerPolicy(serverId, patch = {}) {
    const existing = dbRepo.getRemoteServerById(serverId);
    if (!existing) throw new Error('Сервер не найден');
    if (existing.is_revoked) throw new Error('Сервер отозван');

    const update = {};
    if (typeof patch.name === 'string' && patch.name.trim()) update.name = patch.name.trim().slice(0, 120);
    if (patch.remoteAppsDir !== undefined) {
      update.remoteAppsDir = patch.remoteAppsDir ? String(patch.remoteAppsDir).trim() : null;
    }
    if (['direct', 'upstream_proxy'].includes(patch.proxyMode)) update.proxyMode = patch.proxyMode;
    if (['strict_ai', 'ai_plus_dev', 'custom', 'all_https'].includes(patch.proxyPolicy)) {
      update.proxyPolicy = patch.proxyPolicy;
    }
    if (Array.isArray(patch.allowedDomains)) {
      update.allowedDomains = patch.allowedDomains.map((d) => String(d).trim().toLowerCase()).filter(Boolean);
    }
    if (typeof patch.allowHttpPort80 === 'boolean') update.allowHttpPort80 = patch.allowHttpPort80;
    if (typeof patch.allowPty === 'boolean') update.allowPty = patch.allowPty;

    if (patch.upstreamProxyUrl !== undefined) {
      const clean = String(patch.upstreamProxyUrl || '').trim();
      if (!clean) {
        dbRepo.deleteRemoteServerSecret(serverId, 'upstream_proxy_url');
      } else {
        new URL(clean);
        dbRepo.upsertRemoteServerSecret(
          serverId,
          'upstream_proxy_url',
          encryptVaultSecret(clean, { serverId, secretType: 'upstream_proxy_url' })
        );
      }
    }

    dbRepo.updateRemoteServer(serverId, update);
    return this.getServer(serverId);
  }

  /**
   * Builds an ssh2 connection with strict Host Key Pinning and RAM-only credential zeroing.
   */
  async openRawSshClient(serverRow, { useBootstrapCredentials = false } = {}) {
    if (serverRow.is_revoked) {
      throw new Error('Сервер отозван — подключение заблокировано');
    }

    const allowLoopback = process.env.ANX_ALLOW_LOOPBACK_SSH === '1';
    const validated = await validateSshHostTarget(serverRow.host, { allowLoopback });

    const expectedPubParts = String(serverRow.host_public_key || '').trim().split(/\s+/);
    const expectedKeyBuf = expectedPubParts.length >= 2 ? Buffer.from(expectedPubParts[1], 'base64') : null;
    if (!expectedKeyBuf || expectedKeyBuf.length === 0) {
      throw new Error('Отсутствует закреплённый ключ хоста (Host Key Pinning)');
    }

    const connectOpts = {
      host: validated.resolvedIp,
      port: serverRow.port || 22,
      username: serverRow.username,
      readyTimeout: CONNECT_TIMEOUT_MS,
      keepaliveInterval: 15_000,
      keepaliveCountMax: 4,
      hostVerifier: (keyBuf) => {
        const matches =
          Buffer.isBuffer(keyBuf) &&
          keyBuf.length === expectedKeyBuf.length &&
          crypto.timingSafeEqual(keyBuf, expectedKeyBuf);
        if (!matches) {
          const actualFp = computeSshKeyFingerprint(keyBuf);
          logSecurityIncident({
            ip: validated.resolvedIp,
            userId: 'system',
            prompt: `SSH Host Key mismatch for server ${serverRow.name} (${serverRow.host})`,
            category: 'ssh_mitm_alert',
            reason: `Ожидался ${serverRow.host_key_fingerprint}, получен ${actualFp}`
          });
        }
        return matches;
      }
    };

    const buffersToWipe = [];
    const loadSecretBuf = (secretType) => {
      const rec = dbRepo.getRemoteServerSecret(serverRow.id, secretType);
      if (!rec) return null;
      const buf = decryptVaultSecretBuffer(rec, { serverId: serverRow.id, secretType });
      if (buf) buffersToWipe.push(buf);
      return buf;
    };

    try {
      if (!useBootstrapCredentials) {
        const dedicated = loadSecretBuf('dedicated_ssh_key');
        if (dedicated) {
          connectOpts.privateKey = dedicated;
        }
      }

      if (!connectOpts.privateKey) {
        const privKey = loadSecretBuf('ssh_private_key');
        if (privKey) {
          connectOpts.privateKey = privKey;
          const pass = loadSecretBuf('ssh_passphrase');
          if (pass) connectOpts.passphrase = pass.toString('utf8');
        } else {
          const passwordBuf = loadSecretBuf('ssh_password');
          if (passwordBuf) {
            connectOpts.password = passwordBuf.toString('utf8');
          } else {
            throw new Error('Нет доступных SSH-учётных данных для подключения к серверу');
          }
        }
      }

      return await new Promise((resolve, reject) => {
        const client = new SshClient();
        let settled = false;
        const done = (err) => {
          if (settled) return;
          settled = true;
          if (err) {
            try { client.destroy(); } catch {}
            reject(err);
          } else {
            resolve(client);
          }
        };

        client.once('ready', () => done(null));
        client.once('error', (err) => {
          if (/handshake|verification/i.test(err.message)) {
            done(new Error(`SSH Host Key Verification FAILED (возможна MITM-атака!): ${err.message}`));
          } else {
            done(new Error(`Ошибка SSH-подключения: ${err.message}`));
          }
        });
        client.once('close', () => {
          if (!settled) done(new Error('SSH-соединение закрыто во время подключения'));
        });

        client.connect(connectOpts);
      });
    } finally {
      for (const b of buffersToWipe) {
        try { b.fill(0); } catch {}
      }
      connectOpts.password = undefined;
      connectOpts.passphrase = undefined;
      connectOpts.privateKey = undefined;
    }
  }

  execSimple(client, command, { stdinBuf = null, timeoutMs = 30_000 } = {}) {
    return new Promise((resolve, reject) => {
      client.exec(command, (err, stream) => {
        if (err) return reject(err);
        let stdout = '';
        let stderr = '';
        let done = false;
        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          try { stream.close(); } catch {}
          reject(new Error('Таймаут выполнения SSH-команды'));
        }, timeoutMs);

        stream.on('data', (d) => {
          stdout += d.toString('utf8');
        });
        stream.stderr.on('data', (d) => {
          stderr += d.toString('utf8');
        });
        stream.on('close', (code) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve({ code: code ?? 0, stdout, stderr });
        });
        if (stdinBuf !== null) {
          stream.end(stdinBuf);
        }
      });
    });
  }

  /**
   * Unprivileged Anxdevkit Bootstrap (ZERO sudo required):
   * 1. Probes remote OS & Node >= 18 (installs user-space portable Node via Server A proxy if missing).
   * 2. Uploads anxdevkit.mjs, control.pub, server.id, pty_bridge.py, bin/anx-gateway (chmod 700/600).
   * 3. Generates dedicated Ed25519 SSH key locked with `restrict,port-forwarding,command="...anx-gateway"`.
   * 4. Verifies dedicated key + signed Ed25519 ping + SHA-256 tamper check.
   * 5. Purges bootstrap password from SQLite (if purgeBootstrapPassword !== false).
   */
  async installDevkit(serverId, { purgeBootstrapPassword = true, onLog = null } = {}) {
    const serverRow = dbRepo.getRemoteServerById(serverId);
    if (!serverRow) throw new Error('Сервер не найден');
    if (serverRow.is_revoked) throw new Error('Сервер отозван');

    const log = (msg) => {
      if (typeof onLog === 'function') {
        try { onLog(msg); } catch {}
      }
    };

    this.disconnectServer(serverId);
    dbRepo.updateRemoteServer(serverId, { devkitStatus: 'installing', lastError: null });

    let bootstrapClient = null;
    try {
      log('Подключение по SSH с проверкой закреплённого Host Key...');
      bootstrapClient = await this.openRawSshClient(serverRow, { useBootstrapCredentials: true });

      // Step 1: Detect environment
      log('Проверка окружения удалённого сервера (OS, архитектура, Node.js, Python3)...');
      const probe = await this.execSimple(
        bootstrapClient,
        'echo "HOME=$HOME"; echo "UNAME_S=$(uname -s)"; echo "UNAME_M=$(uname -m)"; echo "NODE=$(command -v node || true)"; echo "NODE_VER=$(node -v 2>/dev/null || true)"; echo "PYTHON3=$(command -v python3 || true)"; echo "GIT=$(command -v git || true)"'
      );
      if (probe.code !== 0) {
        throw new Error(`Ошибка диагностики окружения: ${probe.stderr || probe.stdout}`);
      }

      const envMap = {};
      for (const line of probe.stdout.split('\n')) {
        const idx = line.indexOf('=');
        if (idx > 0) envMap[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
      }

      const remoteHome = envMap.HOME || `/home/${serverRow.username}`;
      const nodeVerMatch = (envMap.NODE_VER || '').match(/^v(\d+)\./);
      const nodeMajor = nodeVerMatch ? Number(nodeVerMatch[1]) : 0;

      // Step 2: Create ~/.anx-devkit with strict 0700 permissions
      log('Создание изолированной директории ~/.anx-devkit (chmod 700)...');
      const mkdirRes = await this.execSimple(
        bootstrapClient,
        'mkdir -p "$HOME/.anx-devkit/bin" "$HOME/.ssh" && chmod 700 "$HOME/.anx-devkit" "$HOME/.anx-devkit/bin" "$HOME/.ssh"'
      );
      if (mkdirRes.code !== 0) {
        throw new Error(`Не удалось создать ~/.anx-devkit: ${mkdirRes.stderr}`);
      }

      // Step 3: If Node.js < 18, install portable user-space Node.js via Server A proxy (NO sudo!)
      if (nodeMajor < 18) {
        const unameS = (envMap.UNAME_S || '').toLowerCase();
        const unameM = (envMap.UNAME_M || '').toLowerCase();
        if (unameS !== 'linux') {
          throw new Error(`На сервере отсутствует Node.js >= 18, а автоустановка поддерживается для Linux (обнаружено: ${unameS})`);
        }
        const archMap = { x86_64: 'x64', amd64: 'x64', aarch64: 'arm64', arm64: 'arm64' };
        const nodeArch = archMap[unameM];
        if (!nodeArch) {
          throw new Error(`Неподдерживаемая архитектура CPU для автоустановки Node.js: ${unameM}`);
        }

        log(`Node.js >= 18 не найден (${envMap.NODE_VER || 'нет'}). Устанавливаем портативный Node ${PORTABLE_NODE_VERSION} (user-space) через прокси Сервера A...`);
        await remoteProxyGateway.ensureStarted();
        const upstreamProxyUrl = this.getServerUpstreamProxyUrl(serverId);
        const tempGrant = remoteProxyGateway.issueGrant({
          serverId,
          turnId: 'bootstrap-node',
          proxyMode: serverRow.proxy_mode || 'direct',
          proxyPolicy: 'ai_plus_dev',
          allowHttpPort80: false,
          upstreamProxyUrl,
          ttlMs: 5 * 60 * 1000
        });

        let boundPort = null;
        const onTcp = (info, accept, reject) => {
          const ch = accept();
          const pSock = net.connect(remoteProxyGateway.getPort(), '127.0.0.1');
          ch.pipe(pSock);
          pSock.pipe(ch);
          ch.on('error', () => { try { pSock.destroy(); } catch {} });
          pSock.on('error', () => { try { ch.destroy(); } catch {} });
        };

        try {
          bootstrapClient.on('tcp connection', onTcp);
          boundPort = await new Promise((resolve, reject) => {
            bootstrapClient.forwardIn('127.0.0.1', 0, (err, port) => {
              if (err) return reject(err);
              resolve(port);
            });
          });

          const proxyUrl = tempGrant.buildProxyUrl(boundPort);
          const tarballUrl = `https://nodejs.org/dist/${PORTABLE_NODE_VERSION}/node-${PORTABLE_NODE_VERSION}-linux-${nodeArch}.tar.xz`;
          const installCmd = [
            'set -e',
            'mkdir -p "$HOME/.anx-devkit/runtime"',
            'TMP_TAR="$HOME/.anx-devkit/runtime/node.tar.xz"',
            'read -r ANX_PROXY',
            `if command -v curl >/dev/null 2>&1; then curl -fsSL --proxy "$ANX_PROXY" "${tarballUrl}" -o "$TMP_TAR"; elif command -v wget >/dev/null 2>&1; then https_proxy="$ANX_PROXY" wget -qO "$TMP_TAR" "${tarballUrl}"; else echo "curl/wget not found" >&2; exit 1; fi`,
            'rm -rf "$HOME/.anx-devkit/runtime/node"',
            'mkdir -p "$HOME/.anx-devkit/runtime/node"',
            'tar -xJf "$TMP_TAR" --strip-components=1 -C "$HOME/.anx-devkit/runtime/node"',
            'rm -f "$TMP_TAR"',
            '"$HOME/.anx-devkit/runtime/node/bin/node" -v'
          ].join('\n');

          const dlRes = await this.execSimple(bootstrapClient, installCmd, {
            stdinBuf: Buffer.from(`${proxyUrl}\n`, 'utf8'),
            timeoutMs: 180_000
          });
          if (dlRes.code !== 0) {
            throw new Error(`Ошибка установки портативного Node.js: ${dlRes.stderr || dlRes.stdout}`);
          }
          log(`Портативный Node.js установлен: ${dlRes.stdout.trim()}`);
        } finally {
          tempGrant.revoke();
          bootstrapClient.removeListener('tcp connection', onTcp);
          if (boundPort) {
            try { bootstrapClient.unforwardIn('127.0.0.1', boundPort, () => {}); } catch {}
          }
        }
      }

      // Step 4: Upload Anxdevkit files over stdin pipes (zero shell escaping issues)
      const bundle = getDevkitBundle();
      const gatewayScript = buildGatewayWrapperScript({ allowPty: Boolean(serverRow.allow_pty) });

      log(`Загрузка Anxdevkit v${bundle.version} (SHA-256: ${bundle.sha256.slice(0, 12)}...)...`);
      await this.execSimple(
        bootstrapClient,
        'cat > "$HOME/.anx-devkit/anxdevkit.mjs" && chmod 600 "$HOME/.anx-devkit/anxdevkit.mjs"',
        { stdinBuf: Buffer.from(bundle.scriptContent, 'utf8') }
      );
      await this.execSimple(
        bootstrapClient,
        'cat > "$HOME/.anx-devkit/control.pub" && chmod 600 "$HOME/.anx-devkit/control.pub"',
        { stdinBuf: Buffer.from(serverRow.control_public_key, 'utf8') }
      );
      await this.execSimple(
        bootstrapClient,
        'cat > "$HOME/.anx-devkit/server.id" && chmod 600 "$HOME/.anx-devkit/server.id"',
        { stdinBuf: Buffer.from(serverId, 'utf8') }
      );
      await this.execSimple(
        bootstrapClient,
        'cat > "$HOME/.anx-devkit/bin/anx-gateway" && chmod 700 "$HOME/.anx-devkit/bin/anx-gateway"',
        { stdinBuf: Buffer.from(gatewayScript, 'utf8') }
      );
      if (bundle.ptyBridgeContent) {
        await this.execSimple(
          bootstrapClient,
          'cat > "$HOME/.anx-devkit/pty_bridge.py" && chmod 600 "$HOME/.anx-devkit/pty_bridge.py"',
          { stdinBuf: Buffer.from(bundle.ptyBridgeContent, 'utf8') }
        );
      }

      // Step 5: Generate dedicated restricted Ed25519 SSH key & install in ~/.ssh/authorized_keys
      log('Генерация выделенного ограниченного SSH-ключа Ed25519 (forced-command anx-gateway)...');
      const dedicatedKp = sshUtils.generateKeyPairSync('ed25519', { comment: `anxdevkit:${serverId}` });
      const parsedDedicated = sshUtils.parseKey(dedicatedKp.public);
      const dedicatedFp = computeSshKeyFingerprint(parsedDedicated.getPublicSSH());

      const authKeyLine = buildAuthorizedKeysLine({
        sshPublicKey: dedicatedKp.public,
        serverId,
        panelPublicIp: process.env.PANEL_PUBLIC_IP || null,
        allowPty: Boolean(serverRow.allow_pty)
      });

      const updateAuthKeysCmd = [
        'set -e',
        'AK="$HOME/.ssh/authorized_keys"',
        'touch "$AK" && chmod 600 "$AK"',
        `grep -v "anxdevkit:${serverId}" "$AK" > "$AK.anx.tmp" || true`,
        'cat >> "$AK.anx.tmp"',
        'mv "$AK.anx.tmp" "$AK" && chmod 600 "$AK"'
      ].join('\n');

      const akRes = await this.execSimple(bootstrapClient, updateAuthKeysCmd, {
        stdinBuf: Buffer.from(`${authKeyLine}\n`, 'utf8')
      });
      if (akRes.code !== 0) {
        throw new Error(`Не удалось установить выделенный SSH-ключ в authorized_keys: ${akRes.stderr}`);
      }

      // Encrypt dedicated private key into vault
      dbRepo.upsertRemoteServerSecret(
        serverId,
        'dedicated_ssh_key',
        encryptVaultSecret(dedicatedKp.private, { serverId, secretType: 'dedicated_ssh_key' })
      );

      dbRepo.updateRemoteServer(serverId, {
        devkitVersion: bundle.version,
        devkitHash: bundle.sha256,
        keyFingerprint: dedicatedFp,
        remoteAppsDir: serverRow.remote_apps_dir || remoteHome
      });

      // Close bootstrap connection before verifying dedicated key!
      try { bootstrapClient.end(); } catch {}
      bootstrapClient = null;

      // Step 6: Verify dedicated restricted key + Ed25519 signed RPC ping + SHA-256 tamper verification
      log('Проверка защищённого канала (dedicated key + Ed25519 подпись + контроль целостности SHA-256)...');
      const startPing = Date.now();
      const pingInfo = await this.callRpc(serverId, 'ping', {});
      const latencyMs = Date.now() - startPing;

      if (pingInfo.selfHash !== bundle.sha256) {
        throw new Error('Контрольная сумма Anxdevkit на удалённом сервере не совпадает после установки!');
      }

      // Step 7: Purge one-time bootstrap password after dedicated key succeeded
      let purged = false;
      if (purgeBootstrapPassword && dbRepo.getRemoteServerSecret(serverId, 'ssh_password')) {
        dbRepo.deleteRemoteServerSecret(serverId, 'ssh_password');
        purged = true;
        log('Одноразовый SSH-пароль удалён из хранилища (активен только выделенный Ed25519-ключ).');
      }

      dbRepo.updateRemoteServer(serverId, {
        authType: 'dedicated_key',
        bootstrapPasswordPurged: purged || Boolean(serverRow.bootstrap_password_purged),
        devkitStatus: 'installed',
        devkitVersion: pingInfo.version || bundle.version,
        devkitHash: bundle.sha256,
        remoteAppsDir: serverRow.remote_apps_dir || pingInfo.homeDir || remoteHome,
        lastSeenAt: Date.now(),
        lastLatencyMs: latencyMs,
        lastError: null,
        osInfo: {
          hostname: pingInfo.hostname,
          osPretty: pingInfo.osPretty,
          platform: pingInfo.platform,
          arch: pingInfo.arch,
          nodeVersion: pingInfo.nodeVersion,
          homeDir: pingInfo.homeDir
        }
      });

      log(`Anxdevkit v${bundle.version} успешно установлен и верифицирован (${latencyMs} мс)!`);
      // Capture initial security posture & authorized_keys baseline automatically
      try {
        await this.acceptServerKeysBaseline(serverId);
        log('Зафиксирован начальный эталон authorized_keys и выполнен аудит QGA/SSHD.');
      } catch (auditErr) {
        log(`Предупреждение аудита безопасности: ${auditErr.message}`);
      }
      return this.getServer(serverId);
    } catch (err) {
      dbRepo.updateRemoteServer(serverId, {
        devkitStatus: 'error',
        lastError: err.message
      });
      throw err;
    } finally {
      if (bootstrapClient) {
        try { bootstrapClient.end(); } catch {}
      }
    }
  }

  getServerUpstreamProxyUrl(serverId) {
    const rec = dbRepo.getRemoteServerSecret(serverId, 'upstream_proxy_url');
    if (rec) {
      return decryptVaultSecret(rec, { serverId, secretType: 'upstream_proxy_url' });
    }
    return process.env.REMOTE_UPSTREAM_PROXY || null;
  }

  getControlPrivateKey(serverId) {
    const rec = dbRepo.getRemoteServerSecret(serverId, 'control_ed25519_priv');
    if (!rec) throw new Error('Приватный ключ подписи Control Plane не найден');
    return decryptVaultSecret(rec, { serverId, secretType: 'control_ed25519_priv' });
  }

  /**
   * Ensures an active, tamper-verified SSH + Anxdevkit RPC channel + gated reverse proxy tunnel.
   */
  async ensureConnected(serverId) {
    const existing = this.connections.get(serverId);
    if (existing && existing.ready && !existing.closed) {
      return existing;
    }

    if (this.connectLocks.has(serverId)) {
      return this.connectLocks.get(serverId);
    }

    const promise = this._establishConnection(serverId);
    this.connectLocks.set(serverId, promise);
    try {
      return await promise;
    } finally {
      this.connectLocks.delete(serverId);
    }
  }

  async _establishConnection(serverId) {
    const serverRow = dbRepo.getRemoteServerById(serverId);
    if (!serverRow) throw new Error('Удалённый сервер не найден');
    if (serverRow.is_revoked) throw new Error('Сервер отозван');

    await remoteProxyGateway.ensureStarted();
    const client = await this.openRawSshClient(serverRow, { useBootstrapCredentials: false });

    const state = {
      serverId,
      client,
      rpcStream: null,
      ready: false,
      closed: false,
      reverseTunnelPort: null,
      pending: new Map()
    };

    const cleanup = (reason = 'Соединение разорвано') => {
      if (state.closed) return;
      state.closed = true;
      state.ready = false;
      if (this.connections.get(serverId) === state) {
        this.connections.delete(serverId);
      }
      for (const [, p] of state.pending.entries()) {
        clearTimeout(p.timer);
        p.reject(new Error(reason));
      }
      state.pending.clear();
      try { state.rpcStream?.close(); } catch {}
      try { state.client?.end(); } catch {}
    };

    client.on('close', () => cleanup('SSH-соединение закрыто'));
    client.on('error', (err) => cleanup(`SSH ошибка: ${err.message}`));

    // Double Kill-Switch on Reverse Tunnel: ONLY forward incoming tunnel connections if
    // Server A currently has at least one active, non-revoked proxy grant for this serverId!
    client.on('tcp connection', (info, accept, reject) => {
      const activeGrants = remoteProxyGateway.getActiveGrantsSummary(serverId);
      if (!activeGrants || activeGrants.length === 0) {
        dbRepo.recordRemoteProxyAudit({
          serverId,
          protocol: 'TUNNEL',
          targetHost: `${info.destIP}:${info.destPort}`,
          targetPort: info.destPort || 0,
          action: 'deny',
          reason: 'Попытка обращения в прокси-туннель вне активной сессии панели (Kill-Switch)'
        });
        return reject();
      }
      const proxyPort = remoteProxyGateway.getPort();
      if (!proxyPort) return reject();
      const ch = accept();
      const sock = net.connect(proxyPort, '127.0.0.1');
      ch.pipe(sock);
      sock.pipe(ch);
      ch.on('error', () => { try { sock.destroy(); } catch {} });
      sock.on('error', () => { try { ch.destroy(); } catch {} });
    });

    // Establish SSH Reverse Tunnel on ephemeral loopback port on Server B
    try {
      state.reverseTunnelPort = await new Promise((resolve, reject) => {
        client.forwardIn('127.0.0.1', 0, (err, port) => {
          if (err) return reject(err);
          resolve(port);
        });
      });
    } catch (err) {
      cleanup(`Не удалось открыть обратный прокси-туннель: ${err.message}`);
      throw new Error(`Не удалось открыть SSH reverse-туннель прокси (проверьте AllowTcpForwarding на удалённом сервере): ${err.message}`);
    }

    // Start Anxdevkit RPC channel (`anx-rpc` forced-command)
    const bundle = getDevkitBundle();
    await new Promise((resolve, reject) => {
      client.exec('anx-rpc', (err, stream) => {
        if (err) return reject(new Error(`Не удалось запустить Anxdevkit RPC: ${err.message}`));
        state.rpcStream = stream;

        let stderrBuf = '';
        stream.stderr.on('data', (d) => {
          stderrBuf += d.toString('utf8').slice(0, 1000);
        });

        const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
        let readyResolved = false;

        const readyTimer = setTimeout(() => {
          if (!readyResolved) {
            readyResolved = true;
            reject(new Error(`Таймаут инициализации Anxdevkit. ${stderrBuf.trim()}`));
          }
        }, 12_000);

        rl.on('line', (rawLine) => {
          if (rawLine.length > MAX_LINE_BYTES) return;
          let msg;
          try {
            msg = JSON.parse(rawLine);
          } catch {
            return;
          }

          if (!readyResolved && msg.type === 'ready') {
            clearTimeout(readyTimer);
            readyResolved = true;

            // Tamper Check: verify Anxdevkit SHA-256 matches expected bundle hash!
            const expectedHash = serverRow.devkit_hash || bundle.sha256;
            if (expectedHash && msg.selfHash && msg.selfHash !== expectedHash) {
              const reason = `Tamper Alert: контрольная сумма Anxdevkit на "${serverRow.name}" не совпадает!`;
              logSecurityIncident({
                ip: serverRow.host,
                userId: 'system',
                prompt: `Anxdevkit tamper check failed for server ${serverId}`,
                category: 'devkit_tamper',
                reason
              });
              dbRepo.updateRemoteServer(serverId, { devkitStatus: 'error', lastError: reason });
              cleanup(reason);
              return reject(new Error(reason));
            }

            state.ready = true;
            return resolve();
          }

          if (msg.id && state.pending.has(msg.id)) {
            const pending = state.pending.get(msg.id);
            state.pending.delete(msg.id);
            clearTimeout(pending.timer);
            if (msg.ok) {
              pending.resolve(msg.result);
            } else {
              pending.reject(new Error(msg.error || 'Anxdevkit RPC error'));
            }
          }
        });

        stream.on('close', (code) => {
          clearTimeout(readyTimer);
          if (!readyResolved) {
            readyResolved = true;
            reject(new Error(`Anxdevkit завершился (код ${code}): ${stderrBuf.trim() || 'нет вывода'}`));
          }
          cleanup(`Канал Anxdevkit закрыт (код ${code})`);
        });
      });
    });

    this.connections.set(serverId, state);
    return state;
  }

  /**
   * Sends a cryptographically signed Ed25519 RPC call to Anxdevkit on Server B.
   */
  async callRpc(serverId, action, params = {}, { timeoutMs = RPC_TIMEOUT_MS } = {}) {
    const state = await this.ensureConnected(serverId);
    const privKeyPem = this.getControlPrivateKey(serverId);

    const reqId = crypto.randomUUID();
    const payload = {
      id: reqId,
      serverId: String(serverId),
      action: String(action),
      params: params || {},
      exp: Date.now() + 60_000,
      nonce: crypto.randomBytes(16).toString('hex')
    };
    const sig = signRpcEnvelope(payload, privKeyPem);
    const frame = JSON.stringify({ payload, sig }) + '\n';

    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        state.pending.delete(reqId);
        reject(new Error(`Таймаут RPC-вызова "${action}" (${Math.round(timeoutMs / 1000)}с)`));
      }, timeoutMs);

      state.pending.set(reqId, { resolve, reject, timer });
      try {
        state.rpcStream.write(frame);
      } catch (err) {
        clearTimeout(timer);
        state.pending.delete(reqId);
        reject(err);
      }
    });
  }

  /**
   * Issues an ephemeral Per-Turn proxy grant bound to the server's active SSH Reverse Tunnel.
   */
  async issueTurnProxyGrant(serverId, { conversationId = null, turnId = null, ttlMs = 30 * 60 * 1000 } = {}) {
    const serverRow = dbRepo.getRemoteServerById(serverId);
    if (!serverRow) throw new Error('Сервер не найден');
    if (serverRow.is_revoked) throw new Error('Сервер отозван');

    const state = await this.ensureConnected(serverId);
    const allowedDomains = safeJsonParse(serverRow.allowed_domains_json, []);
    const upstreamProxyUrl = this.getServerUpstreamProxyUrl(serverId);

    const grant = remoteProxyGateway.issueGrant({
      serverId,
      conversationId,
      turnId,
      proxyMode: serverRow.proxy_mode || 'direct',
      proxyPolicy: serverRow.proxy_policy || 'ai_plus_dev',
      allowedDomains,
      allowHttpPort80: Boolean(serverRow.allow_http_port80),
      upstreamProxyUrl,
      ttlMs
    });

    return {
      ...grant,
      reverseTunnelPort: state.reverseTunnelPort,
      proxyUrl: grant.buildProxyUrl(state.reverseTunnelPort)
    };
  }

  /**
   * Convenience wrapper: executes an Anxdevkit RPC with a short-lived proxy grant (auto-revoked on completion).
   */
  async callRpcWithProxy(serverId, action, params = {}, opts = {}) {
    const grant = await this.issueTurnProxyGrant(serverId, {
      conversationId: opts.conversationId || null,
      turnId: opts.turnId || `rpc-${crypto.randomBytes(4).toString('hex')}`,
      ttlMs: (opts.timeoutMs || RPC_TIMEOUT_MS) + 30_000
    });
    try {
      return await this.callRpc(serverId, action, { ...params, proxyUrl: grant.proxyUrl }, opts);
    } finally {
      grant.revoke();
    }
  }

  /**
   * Opens a signed remote interactive PTY over SSH forced-command (`anx-pty <signed-token>`),
   * injecting an ephemeral proxy grant so terminal commands route through Server A.
   */
  async openRemotePty(serverId, { cwd = null, cols = 100, rows = 30 } = {}) {
    const serverRow = dbRepo.getRemoteServerById(serverId);
    if (!serverRow) throw new Error('Сервер не найден');
    if (serverRow.is_revoked) throw new Error('Сервер отозван');
    if (!serverRow.allow_pty) {
      throw new Error('Интерактивный терминал (PTY) отключён политикой этого сервера');
    }

    const state = await this.ensureConnected(serverId);
    const privKeyPem = this.getControlPrivateKey(serverId);
    const grant = await this.issueTurnProxyGrant(serverId, {
      turnId: `pty-${crypto.randomBytes(6).toString('hex')}`,
      ttlMs: 4 * 60 * 60 * 1000 // max 4h interactive terminal session
    });

    const payload = {
      action: 'pty.open',
      serverId: String(serverId),
      cwd: cwd || serverRow.remote_apps_dir || null,
      cols: Number(cols) || 100,
      rows: Number(rows) || 30,
      proxyUrl: grant.proxyUrl,
      exp: Date.now() + 30_000,
      nonce: crypto.randomBytes(12).toString('hex')
    };
    const sig = signRpcEnvelope(payload, privKeyPem);
    const tokenB64 = Buffer.from(JSON.stringify({ payload, sig }), 'utf8').toString('base64url');

    try {
      const stream = await new Promise((resolve, reject) => {
        state.client.exec(
          `anx-pty ${tokenB64}`,
          { pty: { cols: payload.cols, rows: payload.rows, term: 'xterm-256color' } },
          (err, s) => {
            if (err) return reject(err);
            resolve(s);
          }
        );
      });

      stream.once('close', () => grant.revoke());
      stream.once('error', () => grant.revoke());
      return { stream, revokeGrant: () => grant.revoke() };
    } catch (err) {
      grant.revoke();
      throw err;
    }
  }

  /**
   * Opens a forwarded TCP stream to 127.0.0.1:<targetPort> on Server B for Web Preview.
   */
  async forwardRemoteLocalPort(serverId, targetPort) {
    const portNum = Number(targetPort);
    if (!Number.isInteger(portNum) || portNum < 1000 || portNum > 65535) {
      throw new Error('Недопустимый порт для удалённого Web Preview');
    }
    const state = await this.ensureConnected(serverId);
    return await new Promise((resolve, reject) => {
      state.client.forwardOut('127.0.0.1', 0, '127.0.0.1', portNum, (err, channel) => {
        if (err) return reject(new Error(`Порт ${portNum} на удалённом сервере недоступен: ${err.message}`));
        resolve(channel);
      });
    });
  }

  /**
   * Tests connectivity, Ed25519 signature, tamper check, updates latency,
   * and immediately triggers a full security audit if authorized_keys hash drifted!
   */
  async testServer(serverId) {
    const start = Date.now();
    const info = await this.callRpc(serverId, 'ping', {});
    const latencyMs = Date.now() - start;
    dbRepo.updateRemoteServer(serverId, {
      devkitStatus: 'installed',
      devkitVersion: info.version || null,
      lastSeenAt: Date.now(),
      lastLatencyMs: latencyMs,
      lastError: null,
      osInfo: {
        hostname: info.hostname,
        osPretty: info.osPretty,
        platform: info.platform,
        arch: info.arch,
        nodeVersion: info.nodeVersion,
        homeDir: info.homeDir
      }
    });

    // O(1) authorized_keys drift check on every ping!
    const row = dbRepo.getRemoteServerById(serverId);
    const baseline = safeJsonParse(row?.authorized_keys_baseline_json, null);
    let securityReport = null;
    if (baseline?.hash && info.authorizedKeysHash && baseline.hash !== info.authorizedKeysHash) {
      try {
        securityReport = await this.auditServerSecurity(serverId, { notifyOnDrift: true });
      } catch {}
    }

    return { ok: true, latencyMs, info, securityReport, server: this.getServer(serverId) };
  }

  /**
   * Runs live remote QGA + authorized_keys + sshd_config audit via signed Anxdevkit RPC.
   * Logs security_audit incident and alerts SuperAdmin via Telegram if rogue SSH keys appear!
   */
  async auditServerSecurity(serverId, { notifyOnDrift = true } = {}) {
    const row = dbRepo.getRemoteServerById(serverId);
    if (!row) throw new Error('Сервер не найден');
    if (row.is_revoked) throw new Error('Сервер отозван');

    const rawProbe = await this.callRpc(serverId, 'ops.securityAudit', {});
    const baseline = safeJsonParse(row.authorized_keys_baseline_json, null);
    const report = evaluateSecurityPosture(rawProbe, baseline);

    dbRepo.updateRemoteServer(serverId, {
      lastSecurityAuditJson: JSON.stringify(report),
      lastSecurityAuditAt: report.checkedAt,
      securityRiskLevel: report.riskLevel
    });

    if (notifyOnDrift && report.authorizedKeys.addedKeys.length > 0) {
      const addedDesc = report.authorizedKeys.addedKeys
        .map((k) => `${k.type} ${k.comment} (${k.fingerprint.slice(0, 22)}…)`)
        .join(', ');
      logSecurityIncident({
        ip: row.host,
        userId: 'system',
        prompt: `Remote authorized_keys drift on ${row.name} (${row.host})`,
        category: 'authorized_keys_drift',
        reason: `На сервере "${row.name}" обнаружены новые несанкционированные SSH-ключи: ${addedDesc}`
      });
      telegramBot
        .sendSuperAdminAlert(
          `Новый SSH-ключ на удалённом сервере "${row.name}"!`,
          `Хост: <code>${row.username}@${row.host}:${row.port}</code>\n` +
            `Добавлено ключей: <b>+${report.authorizedKeys.addedKeys.length}</b>\n` +
            `Ключи: <code>${addedDesc}</code>\n` +
            `QGA статус: <b>${report.qga.status}</b>`
        )
        .catch(() => {});
    }

    return report;
  }

  /**
   * Pins the current remote ~/.ssh/authorized_keys snapshot as the trusted baseline.
   */
  async acceptServerKeysBaseline(serverId) {
    const row = dbRepo.getRemoteServerById(serverId);
    if (!row) throw new Error('Сервер не найден');
    if (row.is_revoked) throw new Error('Сервер отозван');

    const rawProbe = await this.callRpc(serverId, 'ops.securityAudit', {});
    const ak = rawProbe?.authorizedKeys || { hash: '', count: 0, entries: [] };
    const baseline = {
      hash: ak.hash,
      fingerprints: (ak.entries || []).map((e) => e.fingerprint),
      count: ak.count || 0,
      acceptedAt: Date.now()
    };
    const report = evaluateSecurityPosture(rawProbe, baseline);

    dbRepo.updateRemoteServer(serverId, {
      authorizedKeysBaselineJson: JSON.stringify(baseline),
      lastSecurityAuditJson: JSON.stringify(report),
      lastSecurityAuditAt: report.checkedAt,
      securityRiskLevel: report.riskLevel
    });

    return report;
  }

  disconnectServer(serverId) {
    remoteProxyGateway.revokeAllForServer(serverId);
    const state = this.connections.get(serverId);
    if (state) {
      state.closed = true;
      state.ready = false;
      this.connections.delete(serverId);
      for (const [, p] of state.pending.entries()) {
        clearTimeout(p.timer);
        p.reject(new Error('Соединение с сервером закрыто администратором'));
      }
      state.pending.clear();
      try { state.rpcStream?.close(); } catch {}
      try { state.client?.end(); } catch {}
    }
  }

  /**
   * Emergency Kill-Switch & Revocation:
   * 1. Marks server revoked & revokes all active proxy grants immediately.
   * 2. Best-effort remote uninstall (~/.anx-devkit + authorized_keys cleanup).
   * 3. Destroys SSH connection, wipes all stored encrypted secrets, deletes shadow workspaces.
   */
  async revokeServer(serverId, { uninstallRemote = true, deleteRecord = false } = {}) {
    const serverRow = dbRepo.getRemoteServerById(serverId);
    if (!serverRow) throw new Error('Сервер не найден');

    let remoteUninstalled = false;
    remoteProxyGateway.revokeAllForServer(serverId);

    if (uninstallRemote && !serverRow.is_revoked && serverRow.devkit_status === 'installed') {
      try {
        await this.callRpc(serverId, 'admin.uninstall', { serverId }, { timeoutMs: 5000 });
        remoteUninstalled = true;
      } catch {
        // Remote host unreachable or client already cut access — safe because Anxdevkit has zero AI/secrets!
      }
    }

    dbRepo.updateRemoteServer(serverId, {
      isRevoked: true,
      devkitStatus: 'revoked',
      lastError: 'Сервер отозван администратором (Kill-Switch)'
    });

    this.disconnectServer(serverId);
    dbRepo.deleteAllRemoteServerSecrets(serverId);

    // Clean local shadow workspaces for this server
    try {
      const wsDir = path.join(REMOTE_WORKSPACES_ROOT, String(serverId));
      if (fs.existsSync(wsDir)) {
        fs.rmSync(wsDir, { recursive: true, force: true });
      }
    } catch {}

    if (deleteRecord) {
      dbRepo.deleteRemoteServer(serverId);
      return { deleted: true, remoteUninstalled };
    }

    return { revoked: true, remoteUninstalled, server: this.getServer(serverId) };
  }
}

export const remoteServerManager = new RemoteServerManager();
