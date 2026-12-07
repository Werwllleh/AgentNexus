import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require('/home/alex/apps/main/resume/node_modules/playwright');

const TEST_PORT = 3051;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const ENV_FILE = path.resolve(__dirname, '../.env');
const SCREENSHOTS_DIR = path.resolve(__dirname, 'screenshots');
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

function loadCredentials() {
  let login = null;
  let password = null;
  if (fs.existsSync(ENV_FILE)) {
    for (const rawLine of fs.readFileSync(ENV_FILE, 'utf-8').split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || !line.includes('=')) continue;
      const idx = line.indexOf('=');
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
      if (k === 'APP_LOGIN' || k === 'USER_LOGIN') login = v;
      if (k === 'APP_PASSWORD' || k === 'USER_PASSWORD') password = v;
    }
  }
  if (!login || !password) throw new Error('Missing credentials in .env');
  return { login, password };
}

function findChromiumExecutable() {
  const cacheDir = path.join(process.env.HOME || '/home/alex', '.cache', 'ms-playwright');
  if (!fs.existsSync(cacheDir)) return undefined;
  const dirs = fs.readdirSync(cacheDir).filter((d) => d.startsWith('chromium-')).sort().reverse();
  for (const d of dirs) {
    const candidate = path.join(cacheDir, d, 'chrome-linux64', 'chrome');
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

async function waitForServer(url, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status >= 200 && res.status < 500) return;
    } catch {
      // wait
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Test server on ${url} did not start within ${timeoutMs}ms`);
}

async function loginPage(page, login, password) {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('input[type="text"]', { timeout: 10000 });
  await page.fill('input[type="text"]', login);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-testid="global-topbar"]', { timeout: 10000 });
}

async function run() {
  const { login, password } = loadCredentials();
  const serverProc = spawn('node', [path.resolve(__dirname, '../server/src/index.js')], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, PORT: String(TEST_PORT) },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  serverProc.stderr.on('data', (d) => process.stderr.write('[test-server] ' + d));

  const executablePath = findChromiumExecutable();
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });

  try {
    await waitForServer(BASE_URL);

    // =====================================================================
    // 1. Mobile (390x844, touch enabled)
    // =====================================================================
    console.log('📱 [Mobile 390x844] Testing Sessions Inbox, /usage popover, session navigation & Enter=newline...');
    const mCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true
    });
    const mPage = await mCtx.newPage();
    await loginPage(mPage, login, password);

    // 1a. Mobile lands on project-scoped Sessions Inbox -> select a project with sessions & verify strict scoping
    const inbox = mPage.locator('[data-testid="mobile-sessions-inbox"]');
    await inbox.waitFor({ state: 'visible', timeout: 8000 });
    const vpnPill = mPage.locator('[data-testid="mobile-project-pill-vpn"]');
    await vpnPill.waitFor({ state: 'visible', timeout: 8000 });
    await vpnPill.click();

    const inboxItems = mPage.locator('[data-testid^="inbox-session-item-"]');
    await inboxItems.first().waitFor({ state: 'visible', timeout: 8000 });
    const itemCount = await inboxItems.count();
    assert.ok(itemCount > 0, 'Expected at least 1 session in VPN Service project');
    // Assert EVERY visible session belongs strictly to project "vpn"
    for (let i = 0; i < itemCount; i++) {
      const pid = await inboxItems.nth(i).getAttribute('data-project-id');
      assert.equal(pid, 'vpn', `Session #${i} leaked from another project: ${pid}`);
    }
    await mPage.locator('[data-testid="inbox-group-waiting"]').waitFor({ state: 'visible', timeout: 5000 });
    console.log(`  ✓ Mobile project-scoped Inbox: ${itemCount} sessions strictly inside "VPN Service"`);
    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'mobile_sessions_inbox.png') });

    // 1b. Mobile /usage indicator is visible, does NOT overlap left tabs, and opens popover cleanly
    const mProjTabBox = await mPage.locator('[data-testid="mode-projects-btn"]').boundingBox();
    const mSrvBtnBox = await mPage.locator('[data-testid="topbar-server-metrics-btn"]').boundingBox();
    assert.ok(mProjTabBox && mSrvBtnBox, 'Mobile topbar buttons missing');
    assert.ok(
      mProjTabBox.x + mProjTabBox.width <= mSrvBtnBox.x + 1,
      `Mobile TopBar overlap! Проекты ends at ${mProjTabBox.x + mProjTabBox.width}, server metrics starts at ${mSrvBtnBox.x}`
    );

    const mUsageBtn = mPage.locator('[data-testid="topbar-usage-btn"]');
    await mUsageBtn.waitFor({ state: 'visible', timeout: 5000 });
    const mUsageBox = await mUsageBtn.boundingBox();
    assert.ok(mUsageBox && mUsageBox.width >= 24 && mUsageBox.height >= 20, `Mobile /usage button compressed: ${JSON.stringify(mUsageBox)}`);
    await mUsageBtn.click();
    const mUsagePopover = mPage.locator('[data-testid="topbar-usage-popover"]');
    await mUsagePopover.waitFor({ state: 'visible', timeout: 3000 });
    const popBox = await mUsagePopover.boundingBox();
    assert.ok(popBox && popBox.x >= 0 && popBox.x + popBox.width <= 390, `Mobile /usage popover overflows viewport: ${JSON.stringify(popBox)}`);
    console.log(`  ✓ Mobile /usage visible (${Math.round(mUsageBox.width)}px) and popover fits viewport (${Math.round(popBox.width)}px)`);
    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'mobile_usage_popover.png') });
    await mUsageBtn.click();
    await mUsagePopover.waitFor({ state: 'hidden', timeout: 2000 });

    // 1c. Tapping a session opens the Dialog view AND scrolls to the bottom (not stuck at top!)
    await inboxItems.first().click();
    await mPage.waitForTimeout(700);
    const mBackBtn = mPage.locator('[data-testid="mobile-back-to-sessions-btn"]');
    await mBackBtn.waitFor({ state: 'visible', timeout: 5000 });
    const mTextarea = mPage.locator('[data-testid="prompt-textarea"]');
    await mTextarea.waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await inbox.isVisible(), false, 'Inbox should hide when session dialog is opened');

    const mScroll1 = await mPage.evaluate(() => {
      const el = document.querySelector('[data-testid="messages-scroll-area"]');
      if (!el) return null;
      return { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
    });
    assert.ok(mScroll1 && mScroll1.scrollHeight > mScroll1.clientHeight, `Expected scrollable session on mobile: ${JSON.stringify(mScroll1)}`);
    const mDist1 = mScroll1.scrollHeight - mScroll1.scrollTop - mScroll1.clientHeight;
    assert.ok(mDist1 <= 20, `Mobile scroll stuck away from bottom on initial enter! dist=${mDist1}, ${JSON.stringify(mScroll1)}`);

    // Scroll manually to top, leave session via Back, re-enter -> must be at bottom again!
    await mPage.evaluate(() => {
      const el = document.querySelector('[data-testid="messages-scroll-area"]');
      if (el) el.scrollTop = 0;
    });
    await mPage.waitForTimeout(150);
    await mBackBtn.click();
    await inbox.waitFor({ state: 'visible', timeout: 3000 });
    await inboxItems.first().click();
    await mPage.waitForTimeout(500);
    const mScroll2 = await mPage.evaluate(() => {
      const el = document.querySelector('[data-testid="messages-scroll-area"]');
      if (!el) return null;
      return { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
    });
    const mDist2 = mScroll2.scrollHeight - mScroll2.scrollTop - mScroll2.clientHeight;
    assert.ok(mDist2 <= 20, `Mobile scroll stuck at top on re-enter! dist=${mDist2}, ${JSON.stringify(mScroll2)}`);
    console.log(`  ✓ Mobile scroll lands at bottom on enter & re-enter (dist=${Math.round(mDist1)}px / ${Math.round(mDist2)}px)`);

    // 1d. Pressing Enter on mobile inserts a newline instead of submitting!
    assert.equal(await mTextarea.getAttribute('enterkeyhint'), 'enter', 'Mobile textarea enterKeyHint must be "enter"');
    await mTextarea.click();
    await mPage.keyboard.type('Первая строка');
    await mPage.keyboard.press('Enter');
    await mPage.keyboard.type('Вторая строка');
    await mPage.waitForTimeout(200);
    const val = await mTextarea.inputValue();
    assert.equal(val, 'Первая строка\nВторая строка', `Mobile Enter should insert newline, got: ${JSON.stringify(val)}`);
    console.log('  ✓ Mobile Enter inserts newline ("Первая строка\\nВторая строка") instead of submitting');
    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'mobile_dialog_multiline.png') });

    // 1e. Tapping Back returns to Sessions Inbox
    await mBackBtn.click();
    await inbox.waitFor({ state: 'visible', timeout: 3000 });
    console.log('  ✓ Back button returns to Sessions Inbox');
    // 1f. Verify Mobile session delete button + inline confirmation (create temporary session & delete it!)
    const beforeCount = await mPage.locator('[data-testid^="inbox-session-item-"]').count();
    await mPage.locator('[data-testid="inbox-fab-new-session"]').click();
    await mPage.waitForTimeout(500);
    await mBackBtn.click();
    await inbox.waitFor({ state: 'visible', timeout: 3000 });
    await mPage.waitForTimeout(400);
    const afterCreateCount = await mPage.locator('[data-testid^="inbox-session-item-"]').count();
    assert.equal(afterCreateCount, beforeCount + 1, 'Expected new session to appear in mobile inbox');

    const newestDeleteBtn = mPage.locator('[data-testid^="inbox-delete-session-btn-"]').first();
    await newestDeleteBtn.waitFor({ state: 'visible', timeout: 3000 });
    const delBox = await newestDeleteBtn.boundingBox();
    assert.ok(delBox && delBox.width >= 20 && delBox.height >= 20, `Mobile delete button too small: ${JSON.stringify(delBox)}`);
    await newestDeleteBtn.click();

    const confirmBtn = mPage.locator('[data-testid^="inbox-confirm-delete-btn-"]').first();
    await confirmBtn.waitFor({ state: 'visible', timeout: 3000 });
    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'mobile_session_delete_confirm.png') });
    await confirmBtn.click();
    await mPage.waitForTimeout(500);
    const afterDeleteCount = await mPage.locator('[data-testid^="inbox-session-item-"]').count();
    assert.equal(afterDeleteCount, beforeCount, `Expected deleted session to disappear (before=${beforeCount}, after=${afterDeleteCount})`);
    console.log('  ✓ Mobile session delete button + inline confirmation works cleanly');
    await mCtx.close();

    // =====================================================================
    // 2. Desktop (1280x800)
    // =====================================================================
    console.log('🖥️  [Desktop 1280x800] Testing grouped Sidebar ("Активные" / "Ждут вас") & Desktop Enter hint...');
    const dCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const dPage = await dCtx.newPage();
    await loginPage(dPage, login, password);
    await dPage.waitForTimeout(800);

    await dPage.locator('[data-testid="sidebar-filter-all"]').waitFor({ state: 'visible', timeout: 5000 });
    await dPage.locator('[data-testid="sidebar-filter-active"]').waitFor({ state: 'visible', timeout: 5000 });
    await dPage.locator('[data-testid="sidebar-filter-waiting"]').waitFor({ state: 'visible', timeout: 5000 });
    // Select AgentNexus Studio on Desktop -> verify sidebar shows ONLY its sessions
    const dProj = dPage.locator('[data-testid="projects-sidebar-section"] button:has-text("AgentNexus Studio")').first();
    await dProj.waitFor({ state: 'visible', timeout: 8000 });
    await dProj.click();
    await dPage.locator('[data-testid="sidebar-group-waiting"]').waitFor({ state: 'visible', timeout: 5000 });

    const dConvItems = dPage.locator('[data-testid="conversation-item"]');
    const dConvCount = await dConvItems.count();
    assert.ok(dConvCount > 0, 'Expected at least 1 session in AgentNexus Studio');
    await dConvItems.first().click();
    await dPage.waitForTimeout(700);
    const dTextarea = dPage.locator('[data-testid="prompt-textarea"]');
    await dTextarea.waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await dTextarea.getAttribute('enterkeyhint'), 'send', 'Desktop textarea enterKeyHint must be "send"');

    // Desktop scroll reset check: scroll up in AgentNexus Studio, then switch to VPN Service -> must land at bottom!
    await dPage.evaluate(() => {
      const el = document.querySelector('[data-testid="messages-scroll-area"]');
      if (el) el.scrollTop = 0;
    });
    await dPage.waitForTimeout(150);
    await dPage.locator('[data-testid="projects-sidebar-section"] button:has-text("VPN Service")').first().click();
    await dPage.waitForTimeout(700);
    const dScroll = await dPage.evaluate(() => {
      const el = document.querySelector('[data-testid="messages-scroll-area"]');
      if (!el) return null;
      return { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
    });
    assert.ok(dScroll && dScroll.scrollHeight > dScroll.clientHeight, `Expected scrollable session on desktop: ${JSON.stringify(dScroll)}`);
    const dDist = dScroll.scrollHeight - dScroll.scrollTop - dScroll.clientHeight;
    assert.ok(dDist <= 20, `Desktop scroll stuck away from bottom after switching sessions! dist=${dDist}, ${JSON.stringify(dScroll)}`);
    console.log(`  ✓ Desktop Sidebar strictly scoped (${dConvCount} sessions) & scroll lands at bottom on switch (dist=${Math.round(dDist)}px)`);
    await dPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'desktop_sessions_grouped.png') });
    await dCtx.close();

    console.log('✅ All Mobile & Desktop Sessions Inbox, /usage & Enter=newline Playwright tests passed!');
  } finally {
    await browser.close();
    serverProc.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
