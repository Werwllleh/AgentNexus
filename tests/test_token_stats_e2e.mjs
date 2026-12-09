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
  assert.equal(res.status, 200, 'Login API must return 200');
  const data = await res.json();
  return data.token;
}

async function assertBoxVisible(locator, label, minW = 20, minH = 16) {
  await locator.first().waitFor({ state: 'visible', timeout: 10000 });
  const visible = await locator.first().isVisible();
  assert.equal(visible, true, `${label} must be visible`);
  const box = await locator.first().boundingBox();
  assert.ok(box, `${label} must have a boundingBox`);
  assert.ok(box.width >= minW, `${label} width ${box.width}px < ${minW}px`);
  assert.ok(box.height >= minH, `${label} height ${box.height}px < ${minH}px`);
  return box;
}

async function openAdminStatsTab(page, range = 'all') {
  const adminBtn = page.locator('button:has-text("Админ")').first();
  await adminBtn.waitFor({ state: 'visible', timeout: 10000 });
  await adminBtn.click();

  const statsTabBtn = page.getByTestId('admin-tab-stats');
  await statsTabBtn.waitFor({ state: 'visible', timeout: 15000 });
  await statsTabBtn.click();

  await page.getByTestId('admin-stats-section').waitFor({ state: 'visible', timeout: 15000 });
  const rangeBtn = page.getByTestId(`admin-stats-range-${range}`);
  await rangeBtn.waitFor({ state: 'visible', timeout: 10000 });
  await rangeBtn.click();
  await page.waitForTimeout(500);
}

async function openConversationInChat(page, isMobile, projectId) {
  await page.goto(`${BASE_URL}/?project=${encodeURIComponent(projectId)}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  if (isMobile) {
    const mobileInbox = page.getByTestId('mobile-sessions-inbox');
    if (await mobileInbox.isVisible({ timeout: 3000 }).catch(() => false)) {
      const inboxItem = mobileInbox.locator("[data-testid^='inbox-session-item-']").first();
      if (await inboxItem.isVisible({ timeout: 4000 }).catch(() => false)) {
        await inboxItem.click();
        await page.waitForTimeout(700);
      }
    }
  } else {
    const alreadyVisible = await page.getByTestId('message-token-usage').first().isVisible().catch(() => false);
    if (!alreadyVisible) {
      const convItems = page.locator('[data-testid="conversation-item"]');
      const count = await convItems.count();
      if (count > 0) {
        await convItems.first().click();
        await page.waitForTimeout(700);
      }
    }
  }
}

async function findConversationWithTokenBadge(token) {
  const res = await fetch(`${BASE_URL}/api/conversations?limit=30`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(res.status, 200, 'GET /api/conversations must return 200');
  const data = await res.json();
  const list = data.conversations || data || [];
  for (const c of list) {
    const dRes = await fetch(`${BASE_URL}/api/conversations/${c.id}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (dRes.status !== 200) continue;
    const detail = await dRes.json();
    const hasUsage = (detail.messages || []).some((m) => m.role === 'assistant' && m.tokenUsage && m.tokenUsage.inputTokens > 0);
    if (hasUsage) {
      return { id: c.id, projectId: c.project_id, title: c.title };
    }
  }
  return null;
}

async function main() {
  const token = await loginApi();

  // 1. Verify Backend API (/api/admin/stats?range=all & /api/admin/stats/sync)
  console.log('1. Testing Token Stats API...');
  const syncRes = await fetch(`${BASE_URL}/api/admin/stats/sync`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(syncRes.status, 200, 'POST /api/admin/stats/sync must return 200');
  const syncData = await syncRes.json();
  assert.equal(syncData.success, true, 'Sync must succeed');
  console.log(`   ✓ Synced ${syncData.scannedFiles} files, ${syncData.importedTurns} turns, ${syncData.updatedMessages} messages`);

  const statsRes = await fetch(`${BASE_URL}/api/admin/stats?range=all`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(statsRes.status, 200, 'GET /api/admin/stats?range=all must return 200');
  const statsJson = await statsRes.json();
  assert.ok(statsJson.tokens, 'Response must contain tokens object');
  assert.ok(statsJson.tokens.summary.totalTurns > 0, 'totalTurns must be > 0');
  assert.ok(statsJson.tokens.summary.inputTokens > 0, 'inputTokens must be > 0');
  assert.ok(statsJson.tokens.modeComparison.length > 0, 'modeComparison must be non-empty');
  assert.ok(statsJson.tokens.byModel.length > 0, 'byModel must be non-empty');
  console.log(
    `   ✓ API OK: ${statsJson.tokens.summary.totalTurns} turns, ${statsJson.tokens.summary.totalSteps} steps, ` +
      `${statsJson.tokens.modeComparison.length} modes, Hit ${statsJson.tokens.summary.cacheHitRate}%`
  );

  const sampleConv = await findConversationWithTokenBadge(token);
  assert.ok(sampleConv, 'Must find at least one conversation with backfilled message tokenUsage');
  console.log(`   ✓ Found conversation with token badges: ${sampleConv.id} (${sampleConv.title})`);

  const browser = await launchChromium();
  try {
    // 2. Desktop Light (1280x800)
    console.log('2. Testing Desktop Light (1280x800)...');
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await context.addInitScript((t) => {
        localStorage.setItem('pm_token', t);
        localStorage.setItem('nexus_theme', 'light');
      }, token);
      const page = await context.newPage();
      page.on('pageerror', (err) => console.error('   [PAGEERROR]:', err.message));
      page.on('console', (msg) => {
        if (msg.type() === 'error') console.error('   [CONSOLE ERROR]:', msg.text());
      });
      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      await openAdminStatsTab(page, 'all');

      await assertBoxVisible(page.getByTestId('token-stats-panel'), 'Desktop Light token-stats-panel', 400, 200);
      await assertBoxVisible(page.getByTestId('token-kpi-grid'), 'Desktop Light token-kpi-grid', 400, 70);
      await assertBoxVisible(page.getByTestId('token-mode-comparison'), 'Desktop Light token-mode-comparison', 400, 120);
      await assertBoxVisible(page.getByTestId('token-by-model'), 'Desktop Light token-by-model', 300, 100);
      await assertBoxVisible(page.getByTestId('token-by-project'), 'Desktop Light token-by-project', 300, 80);

      // Toggle "На 1 ход" and back to "На 10 шагов"
      await page.locator('button:has-text("На 1 ход")').click();
      await page.waitForTimeout(150);
      await page.locator('button:has-text("На 10 шагов")').click();
      await page.waitForTimeout(150);

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 2, `Desktop Light horizontal overflow detected: ${overflow}px`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'token_stats_admin_desktop_light.png'),
        fullPage: false
      });
      await context.close();
      console.log('   ✓ Desktop Light Admin Stats OK');
    }

    // 3. Desktop Dark (1280x800) — Admin Stats + Chat Message Token Badge
    console.log('3. Testing Desktop Dark (1280x800) Admin Stats + Chat Badge...');
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await context.addInitScript(({ t, convId, projId }) => {
        localStorage.setItem('pm_token', t);
        localStorage.setItem('nexus_theme', 'dark');
        localStorage.setItem('nexus_selected_project', projId);
        localStorage.setItem('nexus_selected_conversation', convId);
      }, { t: token, convId: sampleConv.id, projId: sampleConv.projectId });
      const page = await context.newPage();
      await page.goto(BASE_URL, { waitUntil: 'networkidle' });

      // Check Admin Stats in Dark theme
      await openAdminStatsTab(page, 'all');
      await assertBoxVisible(page.getByTestId('token-mode-comparison'), 'Desktop Dark token-mode-comparison', 400, 120);
      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'token_stats_admin_desktop_dark.png'),
        fullPage: false
      });

      // Open conversation in Projects view and verify message token badge
      await openConversationInChat(page, false, sampleConv.projectId);
      const badge = page.getByTestId('message-token-usage').last();
      const badgeBox = await assertBoxVisible(badge, 'Desktop Dark message-token-usage', 120, 20);
      await badge.scrollIntoViewIfNeeded();
      await badge.click();
      const details = page.getByTestId('message-token-usage-details').last();
      await assertBoxVisible(details, 'Desktop Dark message-token-usage-details', 180, 36);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'token_badge_chat_desktop_dark.png'),
        fullPage: false
      });
      console.log(`   ✓ Desktop Dark OK (badge ${Math.round(badgeBox.width)}x${Math.round(badgeBox.height)}px)`);
      await context.close();
    }

    // 4. Mobile Light (390x844) — Admin Stats + Chat Badge
    console.log('4. Testing Mobile Light (390x844)...');
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await context.addInitScript(({ t, convId, projId }) => {
        localStorage.setItem('pm_token', t);
        localStorage.setItem('nexus_theme', 'light');
        localStorage.setItem('nexus_selected_project', projId);
        localStorage.setItem('nexus_selected_conversation', convId);
      }, { t: token, convId: sampleConv.id, projId: sampleConv.projectId });
      const page = await context.newPage();
      await page.goto(BASE_URL, { waitUntil: 'networkidle' });

      await openAdminStatsTab(page, 'all');
      await assertBoxVisible(page.getByTestId('token-kpi-grid'), 'Mobile token-kpi-grid', 280, 70);
      await assertBoxVisible(page.getByTestId('token-mode-comparison'), 'Mobile token-mode-comparison', 280, 100);

      const mobOverflowAdmin = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(mobOverflowAdmin <= 2, `Mobile Admin horizontal overflow: ${mobOverflowAdmin}px`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'token_stats_admin_mobile_light.png'),
        fullPage: false
      });

      // Check chat badge on Mobile
      await openConversationInChat(page, true, sampleConv.projectId);
      const badge = page.getByTestId('message-token-usage').last();
      const badgeBox = await assertBoxVisible(badge, 'Mobile message-token-usage', 120, 20);
      assert.ok(badgeBox.x + badgeBox.width <= 390, `Mobile badge exceeds viewport right edge: ${badgeBox.x + badgeBox.width}`);
      await badge.scrollIntoViewIfNeeded();
      await badge.click();
      const details = page.getByTestId('message-token-usage-details').last();
      await assertBoxVisible(details, 'Mobile message-token-usage-details', 180, 36);

      const mobOverflowChat = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(mobOverflowChat <= 2, `Mobile Chat horizontal overflow: ${mobOverflowChat}px`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'token_badge_chat_mobile_light.png'),
        fullPage: false
      });
      console.log(`   ✓ Mobile Light OK (badge ${Math.round(badgeBox.width)}x${Math.round(badgeBox.height)}px, overflow=${mobOverflowAdmin}px/${mobOverflowChat}px)`);
      await context.close();
    }

    console.log('\n✅ ALL TOKEN STATS E2E & VISUAL CHECKS PASSED!');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
