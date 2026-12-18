import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import ssh2Pkg from '../server/node_modules/ssh2/lib/index.js';
import {
  encryptVaultSecret,
  decryptVaultSecret,
  decryptVaultSecretBuffer,
  generateControlKeypair,
  signRpcEnvelope,
  verifyRpcEnvelope,
  computeSshKeyFingerprint
} from '../server/src/vault.js';
import {
  isPrivateOrForbiddenIp,
  validateProxyTarget,
  remoteProxyGateway
} from '../server/src/remoteProxyGateway.js';
import { getDevkitBundle } from '../server/src/devkit/index.js';
import { remoteServerManager } from '../server/src/remoteServerManager.js';
import { dbRepo } from '../server/src/db.js';
import { parseAuthorizedKeysContent, evaluateSecurityPosture, SAFE_QGA_ALLOW_RPCS } from '../server/src/securityPosture.js';

const { Server: SshServer, utils: sshUtils } = ssh2Pkg;

function rawHttpConnect(proxyPort, target, authHeader = null) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(proxyPort, '127.0.0.1');
    let data = '';
    sock.setTimeout(5000, () => {
      sock.destroy();
      reject(new Error('CONNECT test timeout'));
    });
    sock.once('error', reject);
    sock.once('connect', () => {
      const lines = [`CONNECT ${target} HTTP/1.1`, `Host: ${target}`];
      if (authHeader) lines.push(`Proxy-Authorization: ${authHeader}`);
      lines.push('', '');
      sock.write(lines.join('\r\n'));
    });
    sock.on('data', (chunk) => {
      data += chunk.toString('latin1');
      if (data.includes('\r\n\r\n')) {
        const statusLine = data.split('\r\n')[0];
        sock.destroy();
        resolve(statusLine);
      }
    });
  });
}

async function testVaultCrypto() {
  console.log('--- [1/4] Vault Envelope Encryption, AAD & Ed25519 Tests ---');
  const secret = 'mock-vault-ssh-secret-payload-1234567890';
  const enc = encryptVaultSecret(secret, { serverId: 'srv-1', secretType: 'ssh_private_key' });
  assert.ok(enc.saltHex && enc.ivHex && enc.tagHex && enc.ciphertextHex);
  assert.ok(!enc.ciphertextHex.includes('test-secret'));

  // Valid decryption
  const decStr = decryptVaultSecret(enc, { serverId: 'srv-1', secretType: 'ssh_private_key' });
  assert.equal(decStr, secret);

  const decBuf = decryptVaultSecretBuffer(enc, { serverId: 'srv-1', secretType: 'ssh_private_key' });
  assert.equal(decBuf.toString('utf8'), secret);
  decBuf.fill(0);

  // AAD transplant attack (different serverId or secretType MUST fail!)
  assert.throws(() => decryptVaultSecret(enc, { serverId: 'srv-2', secretType: 'ssh_private_key' }));
  assert.throws(() => decryptVaultSecret(enc, { serverId: 'srv-1', secretType: 'ssh_password' }));

  // Ciphertext tamper MUST fail!
  const tampered = { ...enc, ciphertextHex: (enc.ciphertextHex[0] === 'a' ? 'b' : 'a') + enc.ciphertextHex.slice(1) };
  assert.throws(() => decryptVaultSecret(tampered, { serverId: 'srv-1', secretType: 'ssh_private_key' }));

  // Ed25519 signing & verification
  const kp1 = generateControlKeypair();
  const kp2 = generateControlKeypair();
  const payload = { id: 'req-1', serverId: 'srv-1', action: 'ping', params: { a: 1, b: 2 }, exp: Date.now() + 30000, nonce: 'abc1234567' };
  const sig = signRpcEnvelope(payload, kp1.privateKeyPem);
  assert.equal(verifyRpcEnvelope(payload, sig, kp1.publicKeyPem), true);
  // Canonical key-order independence
  const reordered = { nonce: payload.nonce, exp: payload.exp, params: { b: 2, a: 1 }, action: 'ping', serverId: 'srv-1', id: 'req-1' };
  assert.equal(verifyRpcEnvelope(reordered, sig, kp1.publicKeyPem), true);
  // Modified payload & wrong key MUST fail
  assert.equal(verifyRpcEnvelope({ ...payload, action: 'exec.run' }, sig, kp1.publicKeyPem), false);
  assert.equal(verifyRpcEnvelope(payload, sig, kp2.publicKeyPem), false);
  console.log('✓ Vault crypto, AAD binding & Ed25519 signing PASSED');
}

async function testProxyAntiSsrfAndKillSwitch() {
  console.log('--- [2/4] Proxy Anti-SSRF, Allowlist & Kill-Switch Tests ---');
  const forbiddenIps = [
    '0.0.0.0', '10.0.0.1', '100.64.0.1', '127.0.0.1', '127.255.255.254',
    '169.254.169.254', '172.16.0.1', '172.31.255.254', '192.168.1.1',
    '224.0.0.1', '255.255.255.255',
    '::', '::1', '::ffff:127.0.0.1', '::ffff:169.254.169.254', '::ffff:10.0.0.5',
    '64:ff9b::127.0.0.1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1'
  ];
  for (const ip of forbiddenIps) {
    assert.equal(isPrivateOrForbiddenIp(ip), true, `Expected ${ip} to be forbidden`);
  }
  for (const pubIp of ['8.8.8.8', '1.1.1.1', '140.82.121.4', '2606:4700:4700::1111']) {
    assert.equal(isPrivateOrForbiddenIp(pubIp), false, `Expected ${pubIp} to be public`);
  }

  // Port allowlist & SSRF hostname rejection
  const r22 = await validateProxyTarget({ host: 'github.com', port: 22, policy: 'ai_plus_dev' });
  assert.equal(r22.allowed, false);
  const r3050 = await validateProxyTarget({ host: '127.0.0.1', port: 3050, policy: 'all_https' });
  assert.equal(r3050.allowed, false);
  const r80Blocked = await validateProxyTarget({ host: 'github.com', port: 80, policy: 'ai_plus_dev', allowHttpPort80: false });
  assert.equal(r80Blocked.allowed, false);
  const rLocal = await validateProxyTarget({ host: 'localhost', port: 443, policy: 'all_https' });
  assert.equal(rLocal.allowed, false);
  const rMeta = await validateProxyTarget({ host: '169.254.169.254', port: 443, policy: 'all_https' });
  assert.equal(rMeta.allowed, false);
  const rStrictDeny = await validateProxyTarget({ host: 'example.com', port: 443, policy: 'strict_ai' });
  assert.equal(rStrictDeny.allowed, false);
  const rCustomDeny = await validateProxyTarget({ host: 'evil.com', port: 443, policy: 'custom', allowedDomains: ['*.good.org'] });
  assert.equal(rCustomDeny.allowed, false);

  // Live HTTP CONNECT proxy server tests
  const proxyPort = await remoteProxyGateway.ensureStarted();
  const noAuth = await rawHttpConnect(proxyPort, 'github.com:443', null);
  assert.match(noAuth, /407/);

  const badAuth = await rawHttpConnect(proxyPort, 'github.com:443', 'Basic ' + Buffer.from('fake:wrong').toString('base64'));
  assert.match(badAuth, /407/);

  const grant = remoteProxyGateway.issueGrant({
    serverId: 'test-srv-proxy',
    turnId: 'turn-test-1',
    proxyPolicy: 'strict_ai'
  });
  const goodAuth = 'Basic ' + Buffer.from(`${grant.username}:${grant.password}`).toString('base64');

  // SSRF attempt with valid token MUST get 403
  const ssrfResp = await rawHttpConnect(proxyPort, '127.0.0.1:3050', goodAuth);
  assert.match(ssrfResp, /403/);
  const metaResp = await rawHttpConnect(proxyPort, '169.254.169.254:443', goodAuth);
  assert.match(metaResp, /403/);
  const policyDenyResp = await rawHttpConnect(proxyPort, 'example.com:443', goodAuth);
  assert.match(policyDenyResp, /403/);

  // Instant Kill-Switch: after revoke, SAME token MUST immediately get 407!
  grant.revoke();
  const afterRevoke = await rawHttpConnect(proxyPort, 'googleapis.com:443', goodAuth);
  assert.match(afterRevoke, /407/);

  console.log('✓ Proxy Anti-SSRF, domain/port allowlists & instant Kill-Switch PASSED');
}

async function testAnxdevkitProcessSecurity() {
  console.log('--- [3/4] Anxdevkit Anti-Manual-Launch & Ed25519 Signed RPC Tests ---');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anxdevkit-sec-test-'));
  const devkitDir = path.join(tmpDir, '.anx-devkit');
  const workDir = path.join(tmpDir, 'workspace');
  fs.mkdirSync(devkitDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(workDir, { recursive: true });

  const bundle = getDevkitBundle();
  const scriptPath = path.join(devkitDir, 'anxdevkit.mjs');
  fs.writeFileSync(scriptPath, bundle.scriptContent, { mode: 0o600 });
  const kp = generateControlKeypair();
  const wrongKp = generateControlKeypair();
  const serverId = 'test-srv-' + crypto.randomBytes(4).toString('hex');
  fs.writeFileSync(path.join(devkitDir, 'control.pub'), kp.publicKeyPem, { mode: 0o600 });
  fs.writeFileSync(path.join(devkitDir, 'server.id'), serverId, { mode: 0o600 });

  try {
    // 1. Direct manual launch WITHOUT SSH_CONNECTION MUST exit 126!
    const manualCode = await new Promise((resolve) => {
      const env = { ...process.env, ANXDEVKIT_DIR: devkitDir };
      delete env.SSH_CONNECTION;
      delete env.SSH_CLIENT;
      const c = spawn(process.execPath, [scriptPath], { env, stdio: ['pipe', 'pipe', 'pipe'] });
      c.on('close', resolve);
    });
    assert.equal(manualCode, 126, 'Manual launch without SSH_CONNECTION must exit 126');

    // 2. Launch in simulated SSH channel and verify Ed25519 enforcement + anti-replay + jail
    const child = spawn(process.execPath, [scriptPath], {
      env: { ...process.env, ANXDEVKIT_DIR: devkitDir, SSH_CONNECTION: '10.0.0.1 55555 10.0.0.2 22' },
      stdio: ['pipe', 'pipe', 'pipe']
    });

    const rl = readline.createInterface({ input: child.stdout });
    const linesQueue = [];
    const waiters = [];
    rl.on('line', (l) => {
      const parsed = JSON.parse(l);
      if (waiters.length > 0) waiters.shift()(parsed);
      else linesQueue.push(parsed);
    });
    const nextMsg = () =>
      linesQueue.length > 0
        ? Promise.resolve(linesQueue.shift())
        : new Promise((resolve) => waiters.push(resolve));

    const ready = await nextMsg();
    assert.equal(ready.type, 'ready');
    assert.equal(ready.selfHash, bundle.sha256, 'Self SHA-256 hash must match bundle');

    const sendSigned = async (action, params = {}, overrides = {}, signerKey = kp.privateKeyPem) => {
      const payload = {
        id: crypto.randomUUID(),
        serverId,
        action,
        params,
        exp: Date.now() + 30_000,
        nonce: crypto.randomBytes(12).toString('hex'),
        ...overrides
      };
      const sig = signRpcEnvelope(payload, signerKey);
      child.stdin.write(JSON.stringify({ payload, sig }) + '\n');
      return await nextMsg();
    };

    // Valid ping
    const pingRes = await sendSigned('ping');
    assert.equal(pingRes.ok, true);
    assert.equal(pingRes.result.selfHash, bundle.sha256);

    // Forged signature MUST be rejected
    const forged = await sendSigned('ping', {}, {}, wrongKp.privateKeyPem);
    assert.equal(forged.ok, false);
    assert.equal(forged.code, 'UNAUTHORIZED');

    // Expired envelope MUST be rejected
    const expired = await sendSigned('ping', {}, { exp: Date.now() - 5000 });
    assert.equal(expired.ok, false);
    assert.equal(expired.code, 'UNAUTHORIZED');

    // Reset auth failure counter with a valid call, then test anti-replay nonce!
    const validNonce = 'unique-nonce-' + crypto.randomBytes(6).toString('hex');
    const first = await sendSigned('ping', {}, { nonce: validNonce });
    assert.equal(first.ok, true);
    const replay = await sendSigned('ping', {}, { nonce: validNonce });
    assert.equal(replay.ok, false);
    assert.equal(replay.code, 'UNAUTHORIZED');

    // File operations inside workspace
    const wRes = await sendSigned('fs.write', { rootDir: workDir, path: 'hello.txt', content: 'Hello Anxdevkit!' });
    assert.equal(wRes.ok, true);
    const rRes = await sendSigned('fs.read', { rootDir: workDir, path: 'hello.txt' });
    assert.equal(rRes.ok, true);
    assert.equal(rRes.result.content, 'Hello Anxdevkit!');
    const eRes = await sendSigned('fs.edit', { rootDir: workDir, path: 'hello.txt', target: 'Anxdevkit', replacement: 'ZeroSecret' });
    assert.equal(eRes.ok, true);
    const rRes2 = await sendSigned('fs.read', { rootDir: workDir, path: 'hello.txt' });
    assert.equal(rRes2.result.content, 'Hello ZeroSecret!');

    // Path traversal outside rootDir MUST fail
    const trav = await sendSigned('fs.read', { rootDir: workDir, path: '../../etc/passwd' });
    assert.equal(trav.ok, false);

    // Access to ~/.anx-devkit MUST fail even without rootDir
    const selfRead = await sendSigned('fs.read', { path: path.join(devkitDir, 'control.pub') });
    assert.equal(selfRead.ok, false);

    // Exec with proxyUrl injected & redacted from output
    const fakeProxy = 'http://anx_u1:super_secret_turn_pw@127.0.0.1:49999';
    const exRes = await sendSigned('exec.run', {
      rootDir: workDir,
      command: 'echo "PROXY=$HTTPS_PROXY"',
      proxyUrl: fakeProxy
    });
    assert.equal(exRes.ok, true);
    assert.ok(exRes.result.stdout.includes('[ANX_PROXY]'), 'Proxy secret must be redacted in stdout');
    assert.ok(!exRes.result.stdout.includes('super_secret_turn_pw'), 'Raw proxy secret must never leak');

    // Destructive rm -rf / MUST be blocked
    const rmRes = await sendSigned('exec.run', { rootDir: workDir, command: 'rm -rf /' });
    assert.equal(rmRes.ok, false);

    // ops.securityAudit signed RPC returns QGA + authorizedKeys + sshd snapshot
    const secAudit = await sendSigned('ops.securityAudit', {});
    assert.equal(secAudit.ok, true);
    assert.ok(secAudit.result.qga && secAudit.result.authorizedKeys && secAudit.result.sshd);

    child.stdin.end();
    await new Promise((resolve) => child.once('close', resolve));
    console.log('✓ Anxdevkit anti-manual-launch, Ed25519, anti-replay, jail & proxy redaction PASSED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function testMockSshHostKeyPinningAndRevoke() {
  console.log('--- [4/4] Real SSH2 Wire-Protocol Host Key Pinning, MITM Reject & Revoke Tests ---');
  process.env.ANX_ALLOW_LOOPBACK_SSH = '1';

  const hostKp1 = sshUtils.generateKeyPairSync('ed25519', { comment: 'mock-host-1' });
  const hostKp2 = sshUtils.generateKeyPairSync('ed25519', { comment: 'mock-host-mitm' });
  const clientKp = sshUtils.generateKeyPairSync('ed25519', { comment: 'mock-client' });

  let currentHostKey = hostKp1.private;
  const sshServer = new SshServer({ hostKeys: [currentHostKey] }, (client) => {
    client.on('error', () => {});
    client.on('authentication', (ctx) => ctx.accept());
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept();
        session.on('exec', (acceptExec) => {
          const stream = acceptExec();
          stream.exit(0);
          stream.end();
        });
      });
    });
  });

  const sshPort = await new Promise((resolve, reject) => {
    sshServer.once('error', reject);
    sshServer.listen(0, '127.0.0.1', () => resolve(sshServer.address().port));
  });

  let createdServerId = null;
  try {
    // 1. Probe Host Key (TOFU) without credentials
    const probe = await remoteServerManager.probeHostKey({ host: '127.0.0.1', port: sshPort });
    assert.equal(probe.algorithm, 'ssh-ed25519');
    assert.ok(probe.hostKeyFingerprint.startsWith('SHA256:'));

    // 2. Create server with pinned host key + encrypted private key
    const created = await remoteServerManager.createServer({
      name: 'Mock SSH Test Server',
      host: '127.0.0.1',
      port: sshPort,
      username: 'deploy',
      authType: 'key',
      privateKey: clientKp.private,
      hostKeyFingerprint: probe.hostKeyFingerprint,
      hostPublicKey: probe.hostPublicKey,
      proxyMode: 'direct',
      proxyPolicy: 'ai_plus_dev'
    });
    createdServerId = created.id;

    // Secrets MUST NEVER appear in serialized client object
    const serializedStr = JSON.stringify(created);
    assert.ok(!serializedStr.includes('PRIVATE KEY'));
    assert.equal(dbRepo.listRemoteServerSecretTypes(created.id).includes('ssh_private_key'), true);

    // 3. Valid connection with matching pinned host key succeeds
    const row = dbRepo.getRemoteServerById(created.id);
    const rawConn = await remoteServerManager.openRawSshClient(row, { useBootstrapCredentials: true });
    rawConn.end();

    // 4. Simulate MITM attack (server presents different host key hostKp2!) -> MUST REJECT!
    const mitmServer = new SshServer({ hostKeys: [hostKp2.private] }, (c) => {
      c.on('error', () => {});
      c.on('authentication', (ctx) => ctx.accept());
    });
    const mitmPort = await new Promise((resolve, reject) => {
      mitmServer.once('error', reject);
      mitmServer.listen(0, '127.0.0.1', () => resolve(mitmServer.address().port));
    });
    try {
      const mitmRow = { ...row, port: mitmPort };
      await assert.rejects(
        () => remoteServerManager.openRawSshClient(mitmRow, { useBootstrapCredentials: true }),
        /Host Key Verification FAILED|handshake|verification/i
      );
    } finally {
      await new Promise((r) => mitmServer.close(r));
    }

    // 5. Revoke (Kill-Switch) MUST wipe ALL encrypted secrets & mark revoked
    const rev = await remoteServerManager.revokeServer(created.id, { uninstallRemote: false, deleteRecord: false });
    assert.equal(rev.revoked, true);
    assert.equal(dbRepo.listRemoteServerSecretTypes(created.id).length, 0, 'All secrets must be wiped on Kill-Switch');

    // Clean up test DB row
    dbRepo.deleteRemoteServer(created.id);
    createdServerId = null;
    console.log('✓ Real SSH2 Host Key Pinning, MITM rejection & Kill-Switch secret wipe PASSED');
  } finally {
    if (createdServerId) {
      try { dbRepo.deleteRemoteServer(createdServerId); } catch {}
    }
    await new Promise((r) => sshServer.close(r));
  }
}

async function testQgaAndAuthorizedKeysPosture() {
  console.log('--- [5/5] QGA Exposure & authorized_keys Drift Detection Tests ---');
  const kpA = sshUtils.generateKeyPairSync('ed25519', { comment: 'owner@laptop' });
  const kpRogue = sshUtils.generateKeyPairSync('ed25519', { comment: 'attacker@45.128.206.69' });

  const initialAk = parseAuthorizedKeysContent(
    `restrict,command="$HOME/.anx-devkit/bin/anx-gateway" ${kpA.public}\n`
  );
  assert.equal(initialAk.count, 1);
  assert.equal(initialAk.entries[0].isRestricted, true);
  assert.equal(initialAk.entries[0].isAnxdevkit, true);

  const baseline = {
    hash: initialAk.hash,
    fingerprints: initialAk.entries.map((e) => e.fingerprint),
    acceptedAt: Date.now()
  };

  // 1. Unrestricted qemu-ga MUST be flagged critical (AdminVPS attack vector)
  const vulnReport = evaluateSecurityPosture(
    {
      qga: { active: true, installed: true, enabledState: 'static', processRunning: true, cmdline: '/usr/sbin/qemu-ga', configText: '' },
      authorizedKeys: initialAk,
      sshd: { port: '22', permitRootLogin: 'no', passwordAuthentication: 'no', pubkeyAuthentication: 'yes' }
    },
    baseline
  );
  assert.equal(vulnReport.qga.status, 'vulnerable');
  assert.equal(vulnReport.riskLevel, 'critical');

  // 2. Safe --allow-rpcs QGA + unchanged keys + hardened sshd -> 'ok'
  const safeReport = evaluateSecurityPosture(
    {
      qga: {
        active: true,
        installed: true,
        enabledState: 'enabled',
        processRunning: true,
        cmdline: `/usr/sbin/qemu-ga --allow-rpcs=${SAFE_QGA_ALLOW_RPCS.join(',')}`,
        configText: ''
      },
      authorizedKeys: initialAk,
      sshd: { port: '22', permitRootLogin: 'no', passwordAuthentication: 'no', pubkeyAuthentication: 'yes' }
    },
    baseline
  );
  assert.equal(safeReport.qga.status, 'restricted');
  assert.equal(safeReport.riskLevel, 'ok');
  assert.equal(safeReport.authorizedKeys.driftDetected, false);

  // 3. Simulated AdminVPS-style rogue key injection -> MUST detect drift + addedKeys + critical!
  const compromisedAk = parseAuthorizedKeysContent(
    `restrict,command="$HOME/.anx-devkit/bin/anx-gateway" ${kpA.public}\n${kpRogue.public}\n`
  );
  const driftReport = evaluateSecurityPosture(
    {
      qga: { active: false, installed: false, enabledState: 'masked', processRunning: false, cmdline: '', configText: '' },
      authorizedKeys: compromisedAk,
      sshd: { port: '22', permitRootLogin: 'no', passwordAuthentication: 'no', pubkeyAuthentication: 'yes' }
    },
    baseline
  );
  assert.equal(driftReport.qga.status, 'protected');
  assert.equal(driftReport.authorizedKeys.driftDetected, true);
  assert.equal(driftReport.authorizedKeys.addedKeys.length, 1);
  assert.equal(driftReport.authorizedKeys.addedKeys[0].comment, 'attacker@45.128.206.69');
  assert.equal(driftReport.riskLevel, 'critical');
  console.log('✓ QGA exposure classification & rogue SSH key drift detection PASSED');
}

async function main() {
  try {
    await testVaultCrypto();
    await testProxyAntiSsrfAndKillSwitch();
    await testAnxdevkitProcessSecurity();
    await testMockSshHostKeyPinningAndRevoke();
    await testQgaAndAuthorizedKeysPosture();
    console.log('\n✅ ALL REMOTE SERVER & ANXDEVKIT SECURITY TESTS PASSED!');
  } finally {
    await remoteProxyGateway.shutdown();
  }
}

main().catch((err) => {
  console.error('❌ Security test failed:', err);
  process.exit(1);
});
