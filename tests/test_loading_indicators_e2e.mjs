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

async function loginApi() {
  const { login, password } = readEnvCreds();
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login, password })
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  return data.token;
}

async function verifySlowNetwork(browser, token, label, width, height) {
  console.log(`\n=== [${label}] Slow Network Loading Indicators (${width}x${height}) ===`);
  const context = await browser.newContext({ viewport: { width, height } });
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

async function main() {
  const token = await loginApi();
  const browser = await launchChromium();
  try {
    await verifySlowNetwork(browser, token, 'desktop', 1280, 800);
    await verifySlowNetwork(browser, token, 'mobile', 390, 844);
  } finally {
    await browser.close();
  }
  console.log('\n✅ ALL LOADING INDICATORS E2E & VISUAL CHECKS PASSED!');
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
