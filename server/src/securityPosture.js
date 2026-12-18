import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import util from 'node:util';
import { db, dbRepo } from './db.js';
import { logSecurityIncident } from './guardrails.js';
import { telegramBot } from './telegramBot.js';

const execFileAsync = util.promisify(execFile);

export const DANGEROUS_QGA_RPCS = [
  'guest-exec',
  'guest-exec-status',
  'guest-file-open',
  'guest-file-write',
  'guest-file-read',
  'guest-ssh-add-authorized-keys',
  'guest-ssh-remove-authorized-keys',
  'guest-ssh-get-authorized-keys',
  'guest-set-user-password'
];

export const SAFE_QGA_ALLOW_RPCS = [
  'guest-ping',
  'guest-info',
  'guest-shutdown',
  'guest-fsfreeze-status',
  'guest-fsfreeze-freeze',
  'guest-fsfreeze-thaw',
  'guest-get-time',
  'guest-set-time'
];

const LOCAL_BASELINE_SETTING_KEY = 'local_authorized_keys_baseline_v1';

const SSH_KEY_TYPES = new Set([
  'ssh-ed25519',
  'ssh-rsa',
  'ssh-dss',
  'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521',
  'sk-ssh-ed25519@openssh.com',
  'sk-ecdsa-sha2-nistp256@openssh.com'
]);

/**
 * Parses OpenSSH authorized_keys into privacy-safe fingerprint entries (no raw key blobs exposed).
 */
export function parseAuthorizedKeysContent(rawContent) {
  const entries = [];
  const lines = String(rawContent || '').split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    // Split tokens respecting quoted options like command="..." from="..."
    const tokens = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"' && line[i - 1] !== '\\') {
        inQuotes = !inQuotes;
        current += ch;
      } else if (!inQuotes && /\s/.test(ch)) {
        if (current) {
          tokens.push(current);
          current = '';
        }
      } else {
        current += ch;
      }
    }
    if (current) tokens.push(current);

    let keyTypeIdx = tokens.findIndex((t) => SSH_KEY_TYPES.has(t));
    if (keyTypeIdx === -1 || keyTypeIdx + 1 >= tokens.length) continue;

    const optionsStr = keyTypeIdx > 0 ? tokens.slice(0, keyTypeIdx).join(' ') : '';
    const type = tokens[keyTypeIdx];
    const keyB64 = tokens[keyTypeIdx + 1];
    const comment = tokens.slice(keyTypeIdx + 2).join(' ').slice(0, 120);

    let fingerprint = '';
    try {
      const buf = Buffer.from(keyB64, 'base64');
      if (buf.length < 16) continue;
      fingerprint = `SHA256:${crypto.createHash('sha256').update(buf).digest('base64').replace(/=+$/, '')}`;
    } catch {
      continue;
    }

    const isRestricted = /\b(restrict|command=|from=)/i.test(optionsStr);
    const isAnxdevkit = /anxdevkit:/i.test(comment) || /anx-gateway/i.test(optionsStr);

    entries.push({
      fingerprint,
      type,
      comment: comment || '(без комментария)',
      isRestricted,
      isAnxdevkit
    });
  }

  const canonicalList = entries
    .map((e) => `${e.fingerprint}|${e.type}|${e.isRestricted ? 'R' : 'U'}`)
    .sort();
  const hash = crypto.createHash('sha256').update(canonicalList.join('\n')).digest('hex');

  return {
    hash,
    count: entries.length,
    entries
  };
}

/**
 * Parses readable sshd_config text following OpenSSH first-match-wins semantics.
 */
export function parseSshdConfigLines(rawText) {
  const settings = {
    port: null,
    permitRootLogin: null,
    passwordAuthentication: null,
    pubkeyAuthentication: null,
    authorizedKeysFile: null
  };

  for (const rawLine of String(rawText || '').split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z]+)\s+(.+)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'port' && settings.port === null) settings.port = val;
    else if (key === 'permitrootlogin' && settings.permitRootLogin === null) settings.permitRootLogin = val.toLowerCase();
    else if (key === 'passwordauthentication' && settings.passwordAuthentication === null) settings.passwordAuthentication = val.toLowerCase();
    else if (key === 'pubkeyauthentication' && settings.pubkeyAuthentication === null) settings.pubkeyAuthentication = val.toLowerCase();
    else if (key === 'authorizedkeysfile' && settings.authorizedKeysFile === null) settings.authorizedKeysFile = val;
  }

  return {
    port: settings.port || '22',
    permitRootLogin: settings.permitRootLogin || 'unknown',
    passwordAuthentication: settings.passwordAuthentication || 'unknown',
    pubkeyAuthentication: settings.pubkeyAuthentication || 'unknown',
    authorizedKeysFile: settings.authorizedKeysFile || '.ssh/authorized_keys'
  };
}

/**
 * Analyzes raw QGA + authorized_keys + sshd_config probe output against a pinned baseline.
 * Pure function — shared identically by local panel server and every remote Anxdevkit server!
 */
export function evaluateSecurityPosture(rawProbe, baseline = null) {
  const findings = [];
  let riskLevel = 'ok'; // 'ok' | 'warning' | 'critical'

  const escalate = (level) => {
    if (level === 'critical') riskLevel = 'critical';
    else if (level === 'warning' && riskLevel === 'ok') riskLevel = 'warning';
  };

  // 1. Evaluate QEMU Guest Agent (QGA) exposure (AdminVPS attack vector)
  const qga = rawProbe?.qga || {};
  const qgaActive = Boolean(qga.active || qga.processRunning);
  const qgaCmdline = String(qga.cmdline || '');
  const qgaConfigText = String(qga.configText || '');
  const combinedQga = `${qgaCmdline}\n${qgaConfigText}`;

  const allowMatch = combinedQga.match(/(?:--allow-rpcs[=\s]+|allow-rpcs\s*=\s*)([^\s\n]+)/i);
  const blockMatch = combinedQga.match(/(?:--block-rpcs[=\s]+|--blacklist[=\s]+|block-rpcs\s*=\s*|blacklist\s*=\s*)([^\s\n]+)/i);
  const allowedRpcs = allowMatch ? allowMatch[1].split(',').map((s) => s.trim()).filter(Boolean) : null;
  const blockedRpcs = blockMatch ? blockMatch[1].split(',').map((s) => s.trim()).filter(Boolean) : [];

  let qgaStatus = 'protected';
  let qgaSummary = 'qemu-guest-agent не активен или не установлен';

  if (qgaActive) {
    if (allowedRpcs && allowedRpcs.length > 0) {
      const dangerousStillAllowed = DANGEROUS_QGA_RPCS.filter((rpc) => allowedRpcs.includes(rpc));
      if (dangerousStillAllowed.length === 0) {
        qgaStatus = 'restricted';
        qgaSummary = `qemu-ga работает в безопасном allowlist-режиме (${allowedRpcs.length} RPC)`;
      } else {
        qgaStatus = 'vulnerable';
        qgaSummary = `qemu-ga разрешает опасные RPC: ${dangerousStillAllowed.join(', ')}`;
        escalate('critical');
        findings.push({
          id: 'qga_dangerous_rpcs',
          severity: 'critical',
          title: 'QEMU Guest Agent разрешает опасные RPC',
          detail: `В allowlist остались опасные команды: ${dangerousStillAllowed.join(', ')}`
        });
      }
    } else {
      const missingBlocks = DANGEROUS_QGA_RPCS.filter((rpc) => !blockedRpcs.includes(rpc));
      if (missingBlocks.length === 0) {
        qgaStatus = 'restricted';
        qgaSummary = 'qemu-ga активен, все опасные RPC заблокированы';
      } else {
        qgaStatus = 'vulnerable';
        qgaSummary = 'qemu-ga запущен от root БЕЗ ограничения опасных RPC (вектор атаки AdminVPS)';
        escalate('critical');
        findings.push({
          id: 'qga_unrestricted',
          severity: 'critical',
          title: 'Активен незащищённый qemu-guest-agent (риск подброса SSH-ключа)',
          detail:
            'Служба qemu-ga работает от root без --allow-rpcs. При взломе панели хостера злоумышленник сможет пробросить свой SSH-ключ или выполнить код от root. Рекомендуется замаскировать службу (systemctl mask qemu-guest-agent) или перевести на строгий --allow-rpcs.'
        });
      }
    }
  } else if (qga.installed && qga.enabledState !== 'masked') {
    qgaStatus = 'inactive_unmasked';
    qgaSummary = `qemu-guest-agent остановлен, но не замаскирован (${qga.enabledState || 'static'})`;
    escalate('warning');
    findings.push({
      id: 'qga_not_masked',
      severity: 'warning',
      title: 'Пакет qemu-guest-agent установлен и не замаскирован',
      detail: 'Сервис не запущен сейчас, но может быть активирован udev/перезагрузкой. Выполните systemctl mask qemu-guest-agent или apt purge.'
    });
  }

  // 2. Evaluate SSH authorized_keys integrity & drift
  const ak = rawProbe?.authorizedKeys || { hash: '', count: 0, entries: [] };
  const liveEntries = Array.isArray(ak.entries) ? ak.entries : [];
  const liveFingerprints = new Set(liveEntries.map((e) => e.fingerprint));

  let driftDetected = false;
  let addedKeys = [];
  let removedKeys = [];

  if (baseline && baseline.hash) {
    const baseFingerprints = new Set(Array.isArray(baseline.fingerprints) ? baseline.fingerprints : []);
    addedKeys = liveEntries.filter((e) => !baseFingerprints.has(e.fingerprint));
    removedKeys = Array.from(baseFingerprints).filter((fp) => !liveFingerprints.has(fp));
    if (addedKeys.length > 0 || (baseline.hash !== ak.hash && removedKeys.length > 0)) {
      driftDetected = true;
    }
    if (addedKeys.length > 0) {
      escalate('critical');
      findings.push({
        id: 'authorized_keys_new_keys',
        severity: 'critical',
        title: `Обнаружены несанкционированные SSH-ключи (+${addedKeys.length})!`,
        detail: `Новые ключи в authorized_keys: ${addedKeys
          .map((k) => `${k.type} ${k.comment} (${k.fingerprint.slice(0, 22)}…)`)
          .join('; ')}. Проверьте сервер немедленно или подтвердите эталон, если добавляли их сами.`
      });
    } else if (removedKeys.length > 0) {
      escalate('warning');
      findings.push({
        id: 'authorized_keys_removed',
        severity: 'warning',
        title: `Изменился список authorized_keys (-${removedKeys.length})`,
        detail: 'Некоторые ключи из эталона были удалены. Обновите эталон, если изменение было запланировано.'
      });
    }
  } else {
    findings.push({
      id: 'authorized_keys_no_baseline',
      severity: 'info',
      title: 'Эталон authorized_keys ещё не зафиксирован',
      detail: 'Нажмите «Зафиксировать эталон ключей», чтобы панель мгновенно обнаруживала любые новые SSH-ключи и слала алерт в Telegram.'
    });
  }

  // 3. Evaluate sshd_config posture
  const sshd = rawProbe?.sshd || {};
  if (sshd.permitRootLogin === 'yes') {
    escalate('critical');
    findings.push({
      id: 'sshd_root_login',
      severity: 'critical',
      title: 'Включён прямой вход под root по SSH (PermitRootLogin yes)',
      detail: 'Отключите PermitRootLogin no в /etc/ssh/sshd_config.'
    });
  }
  if (sshd.passwordAuthentication === 'yes') {
    escalate('warning');
    findings.push({
      id: 'sshd_password_auth',
      severity: 'warning',
      title: 'Включён вход по паролю SSH (PasswordAuthentication yes)',
      detail: 'Рекомендуется отключить PasswordAuthentication no и использовать только SSH-ключи (и при возможности ограничить порт 22 по IP).'
    });
  }

  const hardeningCommands = {
    maskQga: 'sudo systemctl stop qemu-guest-agent && sudo systemctl disable qemu-guest-agent && sudo systemctl mask qemu-guest-agent',
    purgeQga: 'sudo systemctl stop qemu-guest-agent && sudo apt purge -y qemu-guest-agent && sudo systemctl mask qemu-guest-agent',
    restrictQgaAllowlist:
      `sudo mkdir -p /etc/systemd/system/qemu-guest-agent.service.d && printf '[Service]\\nExecStart=\\nExecStart=/usr/sbin/qemu-ga --allow-rpcs=${SAFE_QGA_ALLOW_RPCS.join(',')}\\n' | sudo tee /etc/systemd/system/qemu-guest-agent.service.d/hardening.conf && sudo systemctl daemon-reload && sudo systemctl restart qemu-guest-agent`,
    hardenSshd:
      `printf 'PermitRootLogin no\\nPasswordAuthentication no\\nPubkeyAuthentication yes\\nKbdInteractiveAuthentication no\\nPermitEmptyPasswords no\\n' | sudo tee /etc/ssh/sshd_config.d/00-anx-hardening.conf && sudo chmod 644 /etc/ssh/sshd_config.d/00-anx-hardening.conf && sudo sshd -t && sudo systemctl reload ssh`
  };

  return {
    checkedAt: Date.now(),
    riskLevel,
    qga: {
      status: qgaStatus,
      summary: qgaSummary,
      active: qgaActive,
      installed: Boolean(qga.installed),
      enabledState: qga.enabledState || 'unknown',
      virtioPortPresent: Boolean(qga.virtioPortPresent),
      allowedRpcs,
      blockedRpcs
    },
    authorizedKeys: {
      hash: ak.hash || '',
      count: liveEntries.length,
      entries: liveEntries,
      hasBaseline: Boolean(baseline && baseline.hash),
      baselineAcceptedAt: baseline?.acceptedAt || null,
      driftDetected,
      addedKeys,
      removedKeys
    },
    sshd: {
      port: sshd.port || '22',
      permitRootLogin: sshd.permitRootLogin || 'unknown',
      passwordAuthentication: sshd.passwordAuthentication || 'unknown',
      pubkeyAuthentication: sshd.pubkeyAuthentication || 'unknown',
      authorizedKeysFile: sshd.authorizedKeysFile || '.ssh/authorized_keys'
    },
    findings,
    hardeningCommands
  };
}

function getLocalKeysBaseline() {
  try {
    const row = db.prepare('SELECT value FROM admin_settings WHERE key = ?').get(LOCAL_BASELINE_SETTING_KEY);
    return row ? JSON.parse(row.value) : null;
  } catch {
    return null;
  }
}

function saveLocalKeysBaseline(baselineObj) {
  db.prepare('INSERT OR REPLACE INTO admin_settings (key, value, updated_at) VALUES (?, ?, ?)').run(
    LOCAL_BASELINE_SETTING_KEY,
    JSON.stringify(baselineObj),
    Date.now()
  );
}

async function execSafe(cmd, args, timeout = 3000) {
  try {
    const { stdout } = await execFileAsync(cmd, args, { timeout, maxBuffer: 512 * 1024 });
    return { ok: true, stdout: String(stdout || '').trim() };
  } catch (err) {
    return { ok: false, stdout: String(err?.stdout || '').trim() };
  }
}

/**
 * Runs a strictly read-only security posture audit on THIS local Control Plane server.
 */
export async function probeLocalSecurityPosture() {
  const [activeRes, enabledRes, whichRes, psRes] = await Promise.all([
    execSafe('systemctl', ['is-active', 'qemu-guest-agent']),
    execSafe('systemctl', ['is-enabled', 'qemu-guest-agent']),
    execSafe('which', ['qemu-ga']),
    execSafe('ps', ['-eo', 'args'])
  ]);

  const qgaProcLine = psRes.stdout
    .split('\n')
    .find((l) => /(?:^|\/)qemu-ga(?:\s|$)/.test(l.trim())) || '';

  let configText = '';
  for (const cfgPath of ['/etc/qemu/qemu-ga.conf', '/etc/default/qemu-guest-agent']) {
    try {
      if (fs.existsSync(cfgPath)) {
        configText += '\n' + fs.readFileSync(cfgPath, 'utf8');
      }
    } catch {}
  }

  const akPath = path.join(os.homedir(), '.ssh', 'authorized_keys');
  let akRaw = '';
  try {
    if (fs.existsSync(akPath)) akRaw = fs.readFileSync(akPath, 'utf8');
  } catch {}
  const authorizedKeys = parseAuthorizedKeysContent(akRaw);

  // Read drop-ins FIRST (matching standard `Include /etc/ssh/sshd_config.d/*.conf` at top of sshd_config)
  let sshdRaw = '';
  try {
    if (fs.existsSync('/etc/ssh/sshd_config.d')) {
      for (const f of fs.readdirSync('/etc/ssh/sshd_config.d').sort()) {
        if (!f.endsWith('.conf')) continue;
        try {
          sshdRaw += fs.readFileSync(path.join('/etc/ssh/sshd_config.d', f), 'utf8') + '\n';
        } catch {}
      }
    }
    if (fs.existsSync('/etc/ssh/sshd_config')) {
      sshdRaw += fs.readFileSync('/etc/ssh/sshd_config', 'utf8') + '\n';
    }
  } catch {}

  const sshd = parseSshdConfigLines(sshdRaw);
  // If PasswordAuthentication wasn't explicitly set in config files, OpenSSH defaults to 'yes'
  if (sshd.passwordAuthentication === 'unknown' && sshdRaw.length > 0) {
    sshd.passwordAuthentication = 'yes';
  }

  return {
    hostname: os.hostname(),
    username: os.userInfo().username,
    qga: {
      active: activeRes.stdout === 'active',
      enabledState: enabledRes.stdout || 'not-found',
      installed: Boolean(whichRes.ok && whichRes.stdout) || fs.existsSync('/usr/sbin/qemu-ga'),
      processRunning: Boolean(qgaProcLine),
      cmdline: qgaProcLine,
      configText,
      virtioPortPresent: fs.existsSync('/dev/virtio-ports/org.qemu.guest_agent.0')
    },
    authorizedKeys,
    sshd
  };
}

export async function auditLocalSecurityPosture({ notifyOnDrift = true } = {}) {
  const probe = await probeLocalSecurityPosture();
  const baseline = getLocalKeysBaseline();
  const report = evaluateSecurityPosture(probe, baseline);

  if (notifyOnDrift && report.authorizedKeys.addedKeys.length > 0) {
    const addedDesc = report.authorizedKeys.addedKeys
      .map((k) => `${k.type} ${k.comment} (${k.fingerprint.slice(0, 22)}…)`)
      .join(', ');
    logSecurityIncident({
      ip: '127.0.0.1',
      userId: 'system',
      prompt: `Local authorized_keys drift detected on ${probe.hostname}`,
      category: 'authorized_keys_drift',
      reason: `Обнаружены новые SSH-ключи на локальном сервере: ${addedDesc}`
    });
    telegramBot
      .sendSuperAdminAlert(
        'Обнаружен новый SSH-ключ на сервере панели!',
        `Хост: <b>${probe.hostname}</b> (<code>${probe.username}</code>)\n` +
          `Новые ключи (+${report.authorizedKeys.addedKeys.length}): <code>${addedDesc}</code>\n` +
          `Проверьте ~/.ssh/authorized_keys и qemu-guest-agent!`
      )
      .catch(() => {});
  }

  return {
    hostname: probe.hostname,
    username: probe.username,
    ...report
  };
}

export async function acceptLocalKeysBaseline() {
  const probe = await probeLocalSecurityPosture();
  const baseline = {
    hash: probe.authorizedKeys.hash,
    fingerprints: probe.authorizedKeys.entries.map((e) => e.fingerprint),
    count: probe.authorizedKeys.count,
    acceptedAt: Date.now()
  };
  saveLocalKeysBaseline(baseline);
  return await auditLocalSecurityPosture({ notifyOnDrift: false });
}
