import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require('/home/alex/apps/main/resume/node_modules/playwright');

const BASE_URL = 'http://127.0.0.1:3050';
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

async function loginPage(page, login, password) {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('input[type="text"]', { timeout: 10000 });
  await page.fill('input[type="text"]', login);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForSelector('header', { timeout: 10000 });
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

async function run() {
  const { login, password } = loadCredentials();
  const executablePath = findChromiumExecutable();
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });

  try {
    // =====================================================================
    // 1. Desktop (1280x800)
    // =====================================================================
    console.log('🖥️  [Desktop 1280x800] Verifying decluttered UI, prompt width, secret input & terminal import...');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await loginPage(page, login, password);

    const projBtn = page.locator('button:has-text("AgentNexus Studio")').first();
    await projBtn.waitFor({ state: 'visible', timeout: 8000 });
    await projBtn.click();
    await page.waitForTimeout(800);

    // 1a. Verify TopBar & decluttered UI
    const topbar = page.locator('[data-testid="global-topbar"]');
    await topbar.waitFor({ state: 'visible', timeout: 5000 });
    const topbarBox = await topbar.boundingBox();
    assert.ok(topbarBox && topbarBox.height <= 44, `TopBar too tall: ${JSON.stringify(topbarBox)}`);
    assert.equal(await page.locator('header >> text=Готов').count(), 0, 'Idle "Готов" badge should be removed');
    assert.equal(await page.locator('button:has-text("/plan")').count(), 0, 'Noisy shortcut chips bar should be removed');

    // Verify minimal server load strip in TopBar opens detailed ServerMetricsModal on click
    const serverMetricsBtn = page.locator('[data-testid="topbar-server-metrics-btn"]');
    await serverMetricsBtn.waitFor({ state: 'visible', timeout: 5000 });
    const smBtnBox = await serverMetricsBtn.boundingBox();
    assert.ok(smBtnBox && smBtnBox.height <= 32, `TopBar server metrics chip should be minimal: ${JSON.stringify(smBtnBox)}`);
    await serverMetricsBtn.click();
    await page.waitForTimeout(500);
    const serverModal = page.locator('[data-testid="metrics-details-modal"]');
    await serverModal.waitFor({ state: 'visible', timeout: 5000 });
    // Verify modal backdrop sits ABOVE the left sidebar (point over sidebar hits modal overlay)
    const hitOverSidebar = await page.evaluate(() => {
      const el = document.elementFromPoint(120, 300);
      return el ? el.getAttribute('data-testid') : null;
    });
    assert.equal(hitOverSidebar, 'metrics-details-modal', `Sidebar should be behind modal backdrop, got: ${hitOverSidebar}`);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'redesign_desktop_server_modal.png') });
    // Close modal by clicking backdrop or close button
    const closeServerBtn = serverModal.locator('button[title="Закрыть"], button').last();
    await closeServerBtn.click();
    await serverModal.waitFor({ state: 'hidden', timeout: 3000 });
    console.log(`  ✓ Minimal TopBar (${Math.round(topbarBox.height)}px) + Server load chip opens detailed modal on click`);

    const convBox = await page.locator('[data-testid="conversations-sidebar-section"]').boundingBox();
    assert.ok(convBox && convBox.height >= 260, `Conversations section should fill sidebar: ${JSON.stringify(convBox)}`);
    console.log(`  ✓ Sidebar conversations height: ${Math.round(convBox.height)}px (clean, zero bottom widgets)`);

    // 1b. Open an existing conversation with messages to verify pixel-exact width alignment
    const convItems = page.locator('[data-testid="conversation-item"]');
    const convCount = await convItems.count();
    if (convCount > 0) {
      await convItems.first().click();
      await page.waitForTimeout(700);
    }

    const promptContainer = page.locator('[data-testid="prompt-input-container"]');
    await promptContainer.waitFor({ state: 'visible', timeout: 5000 });
    const inputBox = await promptContainer.boundingBox();
    assert.ok(inputBox && inputBox.width > 400 && inputBox.width <= 900, `Unexpected prompt width: ${JSON.stringify(inputBox)}`);

    const messagesCol = page.locator('[data-testid="messages-column"]');
    if ((await messagesCol.count()) > 0 && (await messagesCol.isVisible())) {
      const msgBox = await messagesCol.boundingBox();
      assert.ok(msgBox, 'messages-column boundingBox missing');
      const widthDiff = Math.abs(msgBox.width - inputBox.width);
      const xDiff = Math.abs(msgBox.x - inputBox.x);
      console.log(`  ✓ Width alignment: response=${Math.round(msgBox.width)}px (x=${Math.round(msgBox.x)}), input=${Math.round(inputBox.width)}px (x=${Math.round(inputBox.x)})`);
      assert.ok(widthDiff <= 2, `Prompt width (${inputBox.width}) != response width (${msgBox.width})`);
      assert.ok(xDiff <= 2, `Prompt x (${inputBox.x}) != response x (${msgBox.x})`);
    } else {
      console.log(`  ✓ Prompt container centered width: ${Math.round(inputBox.width)}px (empty conversation)`);
    }

    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'redesign_desktop_clean.png') });

    // 1c. Verify Secret Input panel
    const secretToggle = page.locator('[data-testid="toggle-secret-input-btn"]');
    await secretToggle.waitFor({ state: 'visible' });
    await secretToggle.click();

    const secretPanel = page.locator('[data-testid="secret-input-panel"]');
    await secretPanel.waitFor({ state: 'visible' });
    const secretValInput = page.locator('[data-testid="secret-value-input"]');
    await secretValInput.waitFor({ state: 'visible' });
    assert.equal(await secretValInput.getAttribute('type'), 'password', 'Secret input must be type="password"');
    const svBox = await secretValInput.boundingBox();
    assert.ok(svBox && svBox.width >= 150 && svBox.height >= 26, `Secret input compressed: ${JSON.stringify(svBox)}`);

    await page.fill('[data-testid="secret-label-input"]', 'DEMO_TOKEN');
    await page.fill('[data-testid="secret-value-input"]', 'dummy-test-value-not-sent');
    const sendBtn = page.locator('[data-testid="send-prompt-btn"]');
    assert.equal(await sendBtn.isDisabled(), false, 'Send button should be enabled when secret is filled');
    console.log(`  ✓ Secret input panel visible, masked (type=password), width=${Math.round(svBox.width)}px, Send enabled`);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'redesign_desktop_secret_input.png') });

    await secretToggle.click();

    // 1d. Verify Terminal Session Import Modal
    const importBtn = page.locator('[data-testid="import-terminal-session-btn"]');
    await importBtn.waitFor({ state: 'visible' });
    await importBtn.click();

    const importModal = page.locator('[data-testid="import-session-modal"]');
    await importModal.waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(1500);
    const rows = page.locator('[data-testid^="terminal-session-row-"]');
    const rowCount = await rows.count();
    console.log(`  ✓ Terminal session import modal loaded ${rowCount} CLI sessions`);
    assert.ok(rowCount > 0, 'Expected at least 1 terminal CLI session in import modal');
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'redesign_desktop_import_modal.png') });

    await page.keyboard.press('Escape');
    await importModal.waitFor({ state: 'hidden', timeout: 3000 });
    await ctx.close();

    // =====================================================================
    // 2. Mobile (390x844)
    // =====================================================================
    console.log('📱 [Mobile 390x844] Verifying mobile layout, secret input & prompt alignment...');
    const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mPage = await mCtx.newPage();
    await loginPage(mPage, login, password);

    await mPage.click('[data-testid="open-mobile-menu-btn"]');
    await mPage.waitForTimeout(400);
    const mProj = mPage.locator('button:has-text("AgentNexus Studio")').first();
    await mProj.waitFor({ state: 'visible', timeout: 8000 });
    await mProj.click();
    await mPage.waitForTimeout(700);

    const mPromptBox = await mPage.locator('[data-testid="prompt-input-container"]').boundingBox();
    assert.ok(mPromptBox && mPromptBox.width >= 320 && mPromptBox.width <= 390, `Mobile prompt box: ${JSON.stringify(mPromptBox)}`);

    await mPage.click('[data-testid="toggle-secret-input-btn"]');
    await mPage.locator('[data-testid="secret-input-panel"]').waitFor({ state: 'visible' });
    const mSvBox = await mPage.locator('[data-testid="secret-value-input"]').boundingBox();
    assert.ok(mSvBox && mSvBox.width >= 200 && mSvBox.height >= 26, `Mobile secret input box: ${JSON.stringify(mSvBox)}`);
    console.log(`  ✓ Mobile prompt width=${Math.round(mPromptBox.width)}px, secret input width=${Math.round(mSvBox.width)}px`);
    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'redesign_mobile_secret.png') });

    await mCtx.close();
    console.log('✅ All Desktop & Mobile Playwright checks passed!');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('❌ Playwright verification failed:', err);
  process.exit(1);
});
