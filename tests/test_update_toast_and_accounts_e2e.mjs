import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launchChromium } from './playwrightHelper.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_FILE = path.join(ROOT_DIR, '.env');
const SCREENSHOTS_DIR = path.join(__dirname, 'screenshots');
const TEST_PORT = 3059;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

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

async function startIsolatedServer() {
  const child = spawn('node', ['server/src/index.js'], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      TELEGRAM_BOT_TOKEN: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let logs = '';
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });

  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) {
        const data = await res.json();
        return { child, health: data };
      }
    } catch {
      // wait
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill('SIGTERM');
  throw new Error(`Isolated test server failed to boot on :${TEST_PORT}. Logs:\n${logs}`);
}

async function loginInContext(context) {
  const { login, password } = readEnvCreds();
  const res = await context.request.post(`${BASE_URL}/api/auth/login`, {
    data: { login, password }
  });
  assert.equal(res.status(), 200);
  const data = await res.json();
  return data.token;
}

async function verifyUpdateReloadToast(browser, label, width, height) {
  console.log(`\n=== [${label}] Update Reload Toast (${width}x${height}) ===`);
  const context = await browser.newContext({ viewport: { width, height } });
  const token = await loginInContext(context);
  const page = await context.newPage();

  const consoleErrors = [];
  page.on('pageerror', (err) => consoleErrors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.addInitScript((t) => {
    localStorage.setItem('pm_token', t);
    localStorage.setItem('nexus_theme', 'light');
  }, token);

  let healthCalls = 0;
  await page.route('**/api/health', async (route) => {
    healthCalls += 1;
    if (healthCalls === 1) {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'ok',
        app: 'AgentNexus',
        version: '2.0.0',
        buildId: 'new-build-e2e-9999',
        bootId: 'boot-e2e'
      })
    });
  });

  await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });

  // Wait >15s? No, initialBuildId is set on call #1; simulate focus after moving clock or wait?
  // Wait 15.2s would slow test; instead test initial load + WS or focus after 15s?
  // Even simpler: trigger reload toast via a quick page.evaluate dispatch or wait 15.1s?
  // Let's check: initialBuildIdRef was set by first /api/health OR WS client_build_info.
  // Advancing Date.now() in page for focus throttle check makes test instantaneous!
  await page.evaluate(() => {
    const baseNow = Date.now();
    Date.now = () => baseNow + 20_000;
    window.dispatchEvent(new Event('focus'));
  });

  const toast = page.getByTestId('update-reload-toast');
  await toast.waitFor({ state: 'visible', timeout: 5000 });

  const reloadBtn = page.getByTestId('reload-tab-btn');
  const dismissBtn = page.getByTestId('dismiss-reload-toast-btn');
  assert.equal(await reloadBtn.isVisible(), true, `[${label}] reload-tab-btn not visible`);

  const toastBox = await toast.boundingBox();
  const btnBox = await reloadBtn.boundingBox();
  assert.ok(
    toastBox && toastBox.y >= 48 && toastBox.y + toastBox.height < height && toastBox.width >= 250,
    `[${label}] bad toast geometry: ${JSON.stringify(toastBox)}`
  );
  assert.ok(
    btnBox && btnBox.width >= 100 && btnBox.height >= 28 && btnBox.x + btnBox.width <= width,
    `[${label}] bad reload button geometry: ${JSON.stringify(btnBox)}`
  );
  console.log(`  ✓ update-reload-toast visible (${toastBox.width.toFixed(0)}x${toastBox.height.toFixed(0)}px at y=${toastBox.y.toFixed(0)})`);

  const shotPath = path.join(SCREENSHOTS_DIR, `update_toast_${label}.png`);
  await page.screenshot({ path: shotPath });
  console.log(`  ✓ Screenshot saved: ${shotPath}`);

  await dismissBtn.click();
  await toast.waitFor({ state: 'hidden', timeout: 3000 });
  console.log('  ✓ Toast dismissed cleanly');

  const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
  assert.equal(hasOverflow, false, `[${label}] Horizontal overflow!`);
  assert.equal(consoleErrors.length, 0, `[${label}] Console errors: ${consoleErrors.join('; ')}`);
  await context.close();
}

async function verifyMultiAccounts(browser) {
  console.log('\n=== [desktop + mobile] Multi-Account Subscriptions UI & Security ===');
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const token = await loginInContext(context);
  const createdIds = [];

  try {
    // 1. Verify API seeds & zero-secret serialization
    const listRes = await context.request.get(`${BASE_URL}/api/admin/accounts`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(listRes.status(), 200);
    const listJson = await listRes.json();
    assert.ok(Array.isArray(listJson.accounts) && listJson.accounts.length >= 2, 'Expected default system accounts');
    const rawStr = JSON.stringify(listJson);
    assert.equal(rawStr.includes('secret_enc'), false, 'secret_enc leaked in API response!');
    console.log(`  ✓ Default system accounts present (${listJson.accounts.length}), zero secret leaks`);

    const page = await context.newPage();
    const consoleErrors = [];
    page.on('pageerror', (err) => consoleErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.addInitScript((t) => {
      localStorage.setItem('pm_token', t);
      localStorage.setItem('nexus_theme', 'light');
    }, token);

    await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });

    // 2. Check TopBar usage popover active account + manage button
    const usageBtn = page.getByTestId('topbar-usage-btn');
    await usageBtn.waitFor({ state: 'visible', timeout: 6000 });
    await usageBtn.click();
    const manageBtn = page.getByTestId('topbar-manage-accounts-btn');
    await manageBtn.waitFor({ state: 'visible', timeout: 4000 });
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'usage_popover_accounts.png') });
    await manageBtn.click();

    // 3. Accounts tab opened
    const accountsPanel = page.getByTestId('admin-accounts-panel');
    await accountsPanel.waitFor({ state: 'visible', timeout: 6000 });
    console.log('  ✓ Opened Admin → Аккаунты via TopBar popover');

    // 4. Create test OpenAI account via UI
    await page.getByTestId('accounts-add-btn').click();
    await page.getByTestId('add-account-modal').waitFor({ state: 'visible' });
    await page.getByTestId('add-account-engine-openai').click();
    await page.getByTestId('add-account-label-input').fill('E2E OpenAI Backup');
    await page.getByTestId('add-account-apikey-input').fill('sk-test-dummy-e2e-9876543210');
    await page.getByTestId('add-account-submit-btn').click();
    await page.getByTestId('add-account-modal').waitFor({ state: 'hidden', timeout: 5000 });

    // Verify masked key in API & track ID for cleanup
    const afterOpenAi = await (
      await context.request.get(`${BASE_URL}/api/admin/accounts`, {
        headers: { Authorization: `Bearer ${token}` }
      })
    ).json();
    const createdOpenAi = afterOpenAi.accounts.find((a) => a.label === 'E2E OpenAI Backup');
    assert.ok(createdOpenAi, 'Created OpenAI account not found');
    createdIds.push(createdOpenAi.id);
    assert.equal(createdOpenAi.maskedKey, 'sk-t...3210');
    assert.equal(JSON.stringify(afterOpenAi).includes('sk-test-dummy-e2e-9876543210'), false, 'Plaintext API key leaked!');
    console.log('  ✓ OpenAI account created, masked as sk-t...3210, zero plaintext leak');

    // 5. Create test Gemini isolated profile via API/UI and verify 0700 dir
    const gemCreateRes = await context.request.post(`${BASE_URL}/api/admin/accounts`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { engine: 'gemini', label: 'E2E Gemini #2', email: 'e2e@example.com' }
    });
    assert.equal(gemCreateRes.status(), 200);
    const gemAcc = (await gemCreateRes.json()).account;
    createdIds.push(gemAcc.id);

    const isolatedDir = path.join(ROOT_DIR, 'server/data/accounts/gemini', gemAcc.id.replace(/[^a-zA-Z0-9_-]/g, '_'));
    assert.equal(fs.existsSync(isolatedDir), true, 'Isolated profile directory was not created');
    const mode = fs.statSync(isolatedDir).mode & 0o777;
    assert.equal(mode, 0o700, `Expected 0700 permissions on ${isolatedDir}, got ${mode.toString(8)}`);
    console.log(`  ✓ Isolated Gemini profile dir created with mode 0700`);

    // Reload accounts list & test switching active Gemini account back and forth
    await page.getByTestId('accounts-filter-all').click();
    await page.getByTestId('admin-tab-users').click();
    await page.getByTestId('admin-tab-accounts').click();

    const activateBtn = page.getByTestId(`account-activate-btn-${gemAcc.id}`);
    await activateBtn.waitFor({ state: 'visible', timeout: 5000 });
    await activateBtn.click();
    await page.getByTestId(`account-active-badge-${gemAcc.id}`).waitFor({ state: 'visible', timeout: 5000 });
    console.log('  ✓ Switched active Gemini account to E2E Gemini #2');

    // Capture Desktop screenshot
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'accounts_desktop.png') });

    // Switch back to gemini-system before mobile screenshot
    await page.getByTestId('account-activate-btn-gemini-system').click();
    await page.getByTestId('account-active-badge-gemini-system').waitFor({ state: 'visible', timeout: 5000 });

    // Check Mobile layout (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const cardBox = await page.getByTestId('account-card-gemini-system').boundingBox();
    assert.ok(cardBox && cardBox.width >= 300 && cardBox.height >= 100, `Bad mobile card box: ${JSON.stringify(cardBox)}`);
    const hasMobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
    assert.equal(hasMobileOverflow, false, 'Mobile horizontal overflow in AccountsManager!');
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'accounts_mobile.png') });
    console.log('  ✓ Mobile (390x844) layout verified with zero overflow');

    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
  } finally {
    for (const id of createdIds) {
      await context.request.delete(`${BASE_URL}/api/admin/accounts/${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${token}` }
      }).catch(() => {});
    }
    await context.close();
  }
}

async function main() {
  const { child, health } = await startIsolatedServer();
  assert.ok(health.buildId, 'GET /api/health must return buildId');
  console.log(`✓ Isolated server booted on :${TEST_PORT} with buildId=${health.buildId}`);

  const browser = await launchChromium();
  try {
    await verifyUpdateReloadToast(browser, 'desktop', 1280, 800);
    await verifyUpdateReloadToast(browser, 'mobile', 390, 844);
    await verifyMultiAccounts(browser);
  } finally {
    await browser.close();
    child.kill('SIGTERM');
  }
  console.log('\n✅ ALL UPDATE TOAST & MULTI-ACCOUNT E2E TESTS PASSED!');
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
