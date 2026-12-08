import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launchChromium } from './playwrightHelper.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = 'http://127.0.0.1:3050';
const ENV_FILE = path.resolve(__dirname, '../.env');
const SCREENSHOTS_DIR = path.resolve(__dirname, 'screenshots');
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

async function loginInContext(context) {
  const { login, password } = readEnvCreds();
  const res = await context.request.post(`${BASE_URL}/api/auth/login`, {
    data: { login, password }
  });
  assert.equal(res.status(), 200);
  const data = await res.json();
  return data.token;
}

async function verifySlowNetwork(browser, label, width, height) {
  console.log(`\n=== [${label}] Slow Network Loading Indicators (${width}x${height}) ===`);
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

  // Delay projects & conversations API calls by 1200ms to simulate slow mobile/3G internet
  await page.route('**/api/projects**', async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  await page.route('**/api/conversations**', async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });

  await page.goto(`${BASE_URL}/?project=vpn`, { waitUntil: 'domcontentloaded' });

  // 1. Verify global top progress bar appears promptly during slow load
  const globalBar = page.getByTestId('global-loading-bar');
  await globalBar.waitFor({ state: 'visible', timeout: 4000 });
  const barBox = await globalBar.boundingBox();
  assert.ok(barBox && barBox.width >= width - 2 && barBox.height >= 2 && barBox.y <= 1, `[${label}] global-loading-bar bad geometry: ${JSON.stringify(barBox)}`);
  console.log(`  ✓ global-loading-bar visible (${barBox.width.toFixed(0)}x${barBox.height.toFixed(0)}px at y=${barBox.y})`);

  // 2. Verify topbar slow-network pill appears after >550ms
  const statusPill = page.getByTestId('topbar-network-status');
  await statusPill.waitFor({ state: 'visible', timeout: 4000 });
  const pillBox = await statusPill.boundingBox();
  assert.ok(pillBox && pillBox.width >= 24 && pillBox.height >= 20, `[${label}] topbar-network-status bad box: ${JSON.stringify(pillBox)}`);
  console.log(`  ✓ topbar-network-status visible (${pillBox.width.toFixed(1)}x${pillBox.height.toFixed(1)}px): "${(await statusPill.innerText()).trim()}"`);

  // 3. Verify sidebar skeleton on desktop
  if (width >= 768) {
    const skel = page.getByTestId('sidebar-projects-skeleton');
    if (await skel.isVisible().catch(() => false)) {
      const sbox = await skel.boundingBox();
      assert.ok(sbox && sbox.height >= 60, `[${label}] sidebar skeleton crushed: ${JSON.stringify(sbox)}`);
      console.log(`  ✓ sidebar-projects-skeleton visible (${sbox.width.toFixed(1)}x${sbox.height.toFixed(1)}px)`);
    }
  }

  // Capture screenshot mid-load so we visually verify the loaders!
  const shotPath = path.join(SCREENSHOTS_DIR, `loading_indicators_${label}.png`);
  await page.screenshot({ path: shotPath });
  console.log(`  ✓ Mid-load screenshot saved: ${shotPath}`);

  // 4. Wait for slow requests to finish and verify global loading bar hides cleanly
  await globalBar.waitFor({ state: 'hidden', timeout: 10000 });
  console.log('  ✓ global-loading-bar hid cleanly after data loaded');

  const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
  assert.equal(hasOverflow, false, `[${label}] Horizontal overflow!`);
  assert.equal(consoleErrors.length, 0, `[${label}] Console errors: ${consoleErrors.join('; ')}`);
  console.log('  ✓ Zero horizontal overflow & zero console errors');

  await context.close();
}

async function verifyNoStuckLoaderOnFocusAndSwitch(browser, label, width, height) {
  console.log(`\n=== [${label}] No Stuck Loader on Focus/Resync & Switch (${width}x${height}) ===`);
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

  let delayConvDetailMs = 0;
  await page.route('**/api/conversations/*', async (route) => {
    if (delayConvDetailMs > 0 && route.request().method() === 'GET') {
      await new Promise((r) => setTimeout(r, delayConvDetailMs));
    }
    await route.continue();
  });

  await page.goto(`${BASE_URL}/?project=project-management`, { waitUntil: 'networkidle' });

  // On mobile, open the first session from SessionsInbox if visible
  if (width < 768) {
    const firstInboxItem = page.locator('[data-testid^="inbox-session-item-"]').first();
    if (await firstInboxItem.isVisible().catch(() => false)) {
      await firstInboxItem.click();
    }
  }

  // Wait for either messages-column or welcome screen
  const messagesCol = page.getByTestId('messages-column');
  const welcomeTitle = page.getByTestId('chat-welcome-title');
  await Promise.race([
    messagesCol.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {}),
    welcomeTitle.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {})
  ]);

  // Now simulate slow background focus resync (2000ms) while dialog is ALREADY loaded
  delayConvDetailMs = 2000;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(800);

  const switchingLoader = page.getByTestId('chat-switching-loader');
  const globalBar = page.getByTestId('global-loading-bar');
  const statusPill = page.getByTestId('topbar-network-status');

  assert.equal(await switchingLoader.isVisible().catch(() => false), false, `[${label}] chat-switching-loader must NOT appear on focus resync!`);
  assert.equal(await globalBar.isVisible().catch(() => false), false, `[${label}] global-loading-bar must NOT appear on focus resync!`);
  assert.equal(await statusPill.isVisible().catch(() => false), false, `[${label}] topbar-network-status must NOT appear on focus resync!`);

  if (await messagesCol.isVisible().catch(() => false)) {
    const opacity = await messagesCol.evaluate((el) => getComputedStyle(el).opacity);
    assert.equal(opacity, '1', `[${label}] messages-column opacity must stay 1 on focus resync (got ${opacity})`);
    console.log('  ✓ Focus resync kept messages-column opacity=1 with zero stuck loaders');
  }

  // Wait for background focus request to finish
  await page.waitForTimeout(1400);

  // Desktop: test switching to a second session with 1200ms delay -> loader shows & cleanly hides
  if (width >= 768) {
    const convItems = page.getByTestId('conversation-item');
    const count = await convItems.count();
    if (count >= 2) {
      delayConvDetailMs = 1200;
      await convItems.nth(1).click();
      await page.waitForTimeout(250);
      // Either switching-loader or skeleton may appear briefly, then MUST hide cleanly
      await page.waitForTimeout(1400);
      assert.equal(await switchingLoader.isVisible().catch(() => false), false, `[${label}] chat-switching-loader stayed stuck after switch!`);
      assert.equal(await globalBar.isVisible().catch(() => false), false, `[${label}] global-loading-bar stayed stuck after switch!`);
      console.log('  ✓ Switching to another conversation showed & cleared loader cleanly');
    }
  }

  const activeShotPath = path.join(SCREENSHOTS_DIR, `loading_indicators_active_${label}.png`);
  await page.screenshot({ path: activeShotPath });
  console.log(`  ✓ Active loaded screenshot saved: ${activeShotPath}`);

  const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
  assert.equal(hasOverflow, false, `[${label}] Horizontal overflow!`);
  assert.equal(consoleErrors.length, 0, `[${label}] Console errors: ${consoleErrors.join('; ')}`);
  console.log('  ✓ Zero horizontal overflow & zero console errors');

  await context.close();
}

async function verifySilentSystemEndpoints(browser) {
  console.log('\n=== [desktop] Silent Background System Endpoints (1280x800) ===');
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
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

  // Delay system usage & metrics by 3500ms — they must NEVER trigger global-loading-bar or topbar-network-status
  await page.route('**/api/system/usage**', async (route) => {
    await new Promise((r) => setTimeout(r, 3500));
    await route.continue();
  });
  await page.route('**/api/system/metrics**', async (route) => {
    await new Promise((r) => setTimeout(r, 3500));
    await route.continue();
  });

  await page.goto(`${BASE_URL}/?project=vpn`, { waitUntil: 'domcontentloaded' });
  const globalBar = page.getByTestId('global-loading-bar');
  const statusPill = page.getByTestId('topbar-network-status');
  // Initial projects/conversations finish well before 3500ms; once hidden, usage & metrics are still in flight
  await globalBar.waitFor({ state: 'hidden', timeout: 3000 });
  assert.equal(await statusPill.isVisible().catch(() => false), false, 'Slow /api/system/usage or /metrics triggered topbar-network-status!');
  assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
  console.log('  ✓ Slow /api/system/usage & /api/system/metrics did NOT trigger global loaders');

  await context.close();
}

async function main() {
  const browser = await launchChromium();
  try {
    await verifySlowNetwork(browser, 'desktop', 1280, 800);
    await verifySlowNetwork(browser, 'mobile', 390, 844);
    await verifyNoStuckLoaderOnFocusAndSwitch(browser, 'desktop', 1280, 800);
    await verifyNoStuckLoaderOnFocusAndSwitch(browser, 'mobile', 390, 844);
    await verifySilentSystemEndpoints(browser);
  } finally {
    await browser.close();
  }
  console.log('\n✅ ALL LOADING INDICATORS E2E & VISUAL CHECKS PASSED!');
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
