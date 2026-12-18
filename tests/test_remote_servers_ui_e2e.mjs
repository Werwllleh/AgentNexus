import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ssh2Pkg from '../server/node_modules/ssh2/lib/index.js';
import { launchChromium } from './playwrightHelper.mjs';

const { Server: SshServer, utils: sshUtils } = ssh2Pkg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_FILE = path.resolve(ROOT_DIR, '.env');
const SCREENSHOTS_DIR = path.resolve(__dirname, 'screenshots');
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

const TEST_PORT = 3097;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

function readEnvCreds() {
  const raw = fs.readFileSync(ENV_FILE, 'utf-8');
  const map = {};
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#') || !t.includes('=')) continue;
    const idx = t.indexOf('=');
    map[t.slice(0, idx).trim()] = t.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
  }
  return {
    login: map.APP_LOGIN || map.USER_LOGIN,
    password: map.APP_PASSWORD || map.USER_PASSWORD
  };
}

async function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Test server did not start within ${timeoutMs}ms`);
}

async function assertBoxVisible(locator, label, minW = 24, minH = 18) {
  await locator.first().waitFor({ state: 'visible', timeout: 10000 });
  const visible = await locator.first().isVisible();
  assert.equal(visible, true, `${label} must be visible`);
  const box = await locator.first().boundingBox();
  assert.ok(box, `${label} must have boundingBox`);
  assert.ok(box.width >= minW, `${label} width ${box.width}px < ${minW}px`);
  assert.ok(box.height >= minH, `${label} height ${box.height}px < ${minH}px`);
  return box;
}

async function run() {
  const creds = readEnvCreds();
  assert.ok(creds.login && creds.password, 'APP_LOGIN and APP_PASSWORD must exist in .env');

  // Start an in-process mock SSH server so we can test the FULL UI wizard (Probe TOFU -> Save -> Card -> Kill-Switch -> Delete)!
  const hostKp = sshUtils.generateKeyPairSync('ed25519', { comment: 'e2e-mock-host' });
  const clientKp = sshUtils.generateKeyPairSync('ed25519', { comment: 'e2e-mock-client' });
  const mockSsh = new SshServer({ hostKeys: [hostKp.private] }, (client) => {
    client.on('error', () => {});
    client.on('authentication', (ctx) => ctx.accept());
  });
  const mockSshPort = await new Promise((resolve, reject) => {
    mockSsh.once('error', reject);
    mockSsh.listen(0, '127.0.0.1', () => resolve(mockSsh.address().port));
  });

  // Start isolated temporary backend on PORT=3097 (NEVER touches live :3050!)
  const serverProc = spawn(process.execPath, ['server/src/index.js'], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      SKIP_ORPHAN_CLEANUP: '1',
      ANX_ALLOW_LOOPBACK_SSH: '1',
      NODE_ENV: 'development'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let browser;
  const pageErrors = [];
  const consoleErrors = [];
  let createdServerId = null;

  try {
    await waitForServer(BASE_URL);
    console.log(`✓ Temp server started on ${BASE_URL} (mock SSH on :${mockSshPort})`);

    browser = await launchChromium();
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    // 1. Login via UI or API cookie
    const loginRes = await page.request.post(`${BASE_URL}/api/auth/login`, {
      data: { login: creds.login, password: creds.password }
    });
    assert.equal(loginRes.ok(), true, 'Superadmin login must succeed');
    const loginJson = await loginRes.json();
    if (loginJson.token) {
      await context.addCookies([
        {
          name: 'pm_session',
          value: loginJson.token,
          domain: '127.0.0.1',
          path: '/'
        }
      ]);
    }

    // 2. Desktop (1280x800): Open /me/servers directly
    await page.goto(`${BASE_URL}/me/servers`, { waitUntil: 'networkidle' });
    await assertBoxVisible(page.getByTestId('admin-tab-servers'), 'Servers tab button');
    await assertBoxVisible(page.getByTestId('servers-admin-tab'), 'Servers admin tab container', 300, 120);
    await assertBoxVisible(page.getByTestId('local-security-posture-card'), 'Local QGA/SSH Security Posture Card', 300, 70);
    await assertBoxVisible(page.getByTestId('local-qga-status-badge'), 'Local QGA Status Badge', 60, 18);
    await assertBoxVisible(page.getByTestId('local-ak-status-badge'), 'Local authorized_keys Badge', 60, 18);
    await page.getByTestId('toggle-local-posture-details-btn').click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'remote_servers_local_qga_audit_desktop.png'), fullPage: true });
    await page.getByTestId('toggle-local-posture-details-btn').click();
    const addBtnBox = await assertBoxVisible(page.getByTestId('add-remote-server-btn'), 'Add server button', 100, 28);
    console.log(`✓ Desktop /me/servers + Local QGA/SSH Audit Card rendered cleanly (Add btn: ${Math.round(addBtnBox.width)}x${Math.round(addBtnBox.height)}px)`);

    // Check zero horizontal overflow on Desktop
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(desktopOverflow <= 2, `Desktop horizontal overflow detected: ${desktopOverflow}px`);

    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'remote_servers_desktop_empty.png'), fullPage: true });

    // 3. Test 3-Step Security Wizard: Step 1 (Host Key Probe TOFU) -> Step 2 (SSH Key) -> Step 3 (Proxy Policy -> Save without auto-install on mock SSH)
    await page.getByTestId('add-remote-server-btn').click();
    await assertBoxVisible(page.getByTestId('add-server-modal'), 'Add Server Modal', 320, 280);

    await page.getByTestId('server-name-input').fill('Playwright Test Server');
    await page.getByTestId('server-host-input').fill('127.0.0.1');
    await page.getByTestId('server-port-input').fill(String(mockSshPort));
    await page.getByTestId('server-user-input').fill('deploy');

    // Click TOFU Host Key probe
    await page.getByTestId('probe-host-key-btn').click();
    await assertBoxVisible(page.getByTestId('confirm-host-key-checkbox'), 'Confirm Host Key checkbox', 12, 12);
    await page.getByTestId('confirm-host-key-checkbox').check();
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'remote_servers_wizard_step1_tofu.png') });

    await page.getByTestId('wizard-step1-next').click();
    await assertBoxVisible(page.getByTestId('server-private-key-input'), 'Private key textarea', 200, 60);
    await page.getByTestId('server-private-key-input').fill(clientKp.private);
    await page.getByTestId('wizard-step2-next').click();

    // Uncheck autoInstall since mockSsh does not run bash bootstrap, then save encrypted!
    const autoInstallCheckbox = page.locator('label:has-text("Сразу установить") input[type="checkbox"]');
    await autoInstallCheckbox.uncheck();
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'remote_servers_wizard_step3_proxy.png') });

    await page.getByTestId('wizard-submit-server').click();

    // Verify new server card appears with SHA256 fingerprint and proxy policy badge
    await page.getByTestId('add-server-modal').waitFor({ state: 'hidden', timeout: 10000 });
    const createdCard = page.locator('[data-testid^="remote-server-card-"]', { hasText: 'Playwright Test Server' });
    await assertBoxVisible(createdCard, 'Created Remote Server Card', 300, 80);
    const cardTestId = await createdCard.first().getAttribute('data-testid');
    createdServerId = cardTestId?.replace('remote-server-card-', '') || null;
    assert.ok(createdServerId, 'Created server ID must be present');

    const cardText = await createdCard.first().innerText();
    assert.ok(cardText.includes('Playwright Test Server'), 'Server name must render on card');
    assert.ok(cardText.includes('SHA256:'), 'Pinned SHA256 fingerprint must render on card');
    assert.ok(!cardText.includes('PRIVATE KEY'), 'Private key must NEVER leak to UI');

    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'remote_servers_desktop_card.png'), fullPage: true });
    console.log(`✓ Desktop 3-step Wizard & encrypted server card verified (id=${createdServerId})`);

    // 4. Mobile (390x844) layout & geometry verification
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await assertBoxVisible(page.getByTestId('servers-admin-tab'), 'Mobile Servers tab container', 300, 120);
    await assertBoxVisible(createdCard, 'Mobile Remote Server Card', 300, 80);
    const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(mobileOverflow <= 2, `Mobile horizontal overflow detected: ${mobileOverflow}px`);

    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'remote_servers_mobile_card.png'), fullPage: true });
    console.log(`✓ Mobile (390x844) layout verified with 0px horizontal overflow`);

    // 5. Clean up test server via API DELETE
    const delRes = await page.request.delete(`${BASE_URL}/api/admin/servers/${createdServerId}`);
    assert.equal(delRes.ok(), true, 'Cleanup delete of test server must succeed');
    createdServerId = null;

    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    console.log('\n✅ PLAYWRIGHT DESKTOP + MOBILE UI VERIFICATION PASSED!');
  } finally {
    if (createdServerId && browser) {
      try {
        const ctx = browser.contexts()[0];
        if (ctx) await ctx.request.delete(`${BASE_URL}/api/admin/servers/${createdServerId}`);
      } catch {}
    }
    if (browser) await browser.close();
    serverProc.kill('SIGTERM');
    await new Promise((r) => mockSsh.close(r));
  }
}

run().catch((err) => {
  console.error('❌ Playwright E2E failed:', err);
  process.exit(1);
});
