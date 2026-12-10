import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launchChromium } from './playwrightHelper.mjs';
import { db, dbRepo } from '../server/src/db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SCREENSHOTS_DIR = path.join(__dirname, 'screenshots');
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

const PORT = 3194;
const BASE_URL = `http://127.0.0.1:${PORT}`;

async function waitForHealth(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not become healthy at ${url} within ${timeoutMs}ms`);
}

function assertBoxInViewport(box, label, vw, vh, { minW = 100, minH = 100 } = {}) {
  assert.ok(box, `${label}: boundingBox() is null`);
  assert.ok(box.width >= minW, `${label}: width ${box.width} < ${minW}`);
  assert.ok(box.height >= minH, `${label}: height ${box.height} < ${minH}`);
  assert.ok(box.x >= 0 && box.x + box.width <= vw + 2, `${label}: horizontal overflow (${box.x}..${box.x + box.width} vs ${vw})`);
  assert.ok(box.y >= 0 && box.y + box.height <= vh + 2, `${label}: vertical overflow (${box.y}..${box.y + box.height} vs ${vh})`);
}

async function run() {
  const serverProc = spawn('node', ['server/src/index.js'], {
    cwd: ROOT_DIR,
    env: { ...process.env, PORT: String(PORT), DISABLE_TELEGRAM_BOT: 'true' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const testConvId = crypto.randomUUID();
  const testAgyId = crypto.randomUUID();
  const testMsgId = crypto.randomUUID();
  const token = `e2e_ctx_${crypto.randomBytes(24).toString('hex')}`;
  const nowTs = Date.now();
  db.prepare(
    'INSERT INTO sessions (token, user_id, created_at, expires_at, ip, user_agent, last_active_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(token, 'superadmin', nowTs, nowTs + 3600_000, '127.0.0.1', 'Playwright-E2E', nowTs);

  let browser;
  try {
    await waitForHealth(BASE_URL);

    // Seed a test conversation in 'project-management' with an explicit agy_id
    const now = Date.now();
    dbRepo.createConversation(testConvId, 'project-management', 'Тест контекстного меню', {
      engine: 'gemini',
      model: 'gemini-4-hydrogen-medium',
      ownerUserId: 'superadmin'
    });
    dbRepo.updateConversation(testConvId, { agyId: testAgyId });
    dbRepo.createMessage(testMsgId, testConvId, 'assistant', 'Ответ для проверки контекстного меню.', 'done', {
      engine: 'gemini',
      model: 'gemini-4-hydrogen-medium',
      createdAt: now
    });

    // 0. API check: resolve conversation by agy_id directly!
    const agyRes = await fetch(`${BASE_URL}/api/conversations/${testAgyId}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(agyRes.status, 200, 'GET /api/conversations/:agy_id must resolve by agy_id');
    const agyJson = await agyRes.json();
    assert.equal(agyJson.id, testConvId, 'Resolved conversation must match internal id');
    console.log('✓ API lookup by agy_id verified');

    browser = await launchChromium();

    // =========================================================================
    // 1. DESKTOP (1280x800)
    // =========================================================================
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await desktopCtx.newPage();
    await page.addInitScript((tok) => {
      localStorage.setItem('pm_token', tok);
    }, token);

    await page.goto(`${BASE_URL}/?project=project-management`, { waitUntil: 'networkidle' });
    const convRow = page.locator(`[data-testid="conversation-item"][data-session-id="${testConvId}"]`);
    await convRow.waitFor({ state: 'visible', timeout: 10000 });

    // A) Open via right-click (contextmenu)
    await convRow.click({ button: 'right' });
    const menu = page.locator('[data-testid="session-context-menu"]');
    await menu.waitFor({ state: 'visible', timeout: 5000 });
    assertBoxInViewport(await menu.boundingBox(), 'Desktop context menu (right-click)', 1280, 800, { minW: 240, minH: 260 });
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'session_context_menu_desktop.png') });

    // Verify Pin action
    await page.locator('[data-testid="ctx-action-toggle-pin"]').click();
    await menu.waitFor({ state: 'hidden' });
    await convRow.locator('[data-testid="pinned-session-icon"]').waitFor({ state: 'visible', timeout: 5000 });

    // B) Open via hover "..." button AND verify second click toggles/closes it!
    await convRow.hover();
    const dotsBtn = convRow.locator('[data-testid="session-context-menu-btn"]');
    await dotsBtn.waitFor({ state: 'visible', timeout: 5000 });
    await dotsBtn.click();
    await menu.waitFor({ state: 'visible', timeout: 5000 });
    assertBoxInViewport(await menu.boundingBox(), 'Desktop context menu (dots button)', 1280, 800, { minW: 240, minH: 260 });
    // Second click on "..." must close the menu
    await dotsBtn.click();
    await menu.waitFor({ state: 'hidden', timeout: 3000 });
    // Re-open via "..." for rename test
    await convRow.hover();
    await dotsBtn.click();
    await menu.waitFor({ state: 'visible', timeout: 5000 });

    // Verify Rename via modal
    await page.locator('[data-testid="ctx-action-rename"]').click();
    const renameModal = page.locator('[data-testid="rename-session-modal"]');
    await renameModal.waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('[data-testid="rename-session-input"]').fill('Переименованная сессия E2E');
    await page.locator('[data-testid="rename-session-submit"]').click();
    await renameModal.waitFor({ state: 'hidden' });
    await page.waitForFunction(
      (id) => {
        const el = document.querySelector(`[data-testid="conversation-item"][data-session-id="${id}"]`);
        return el && el.textContent && el.textContent.includes('Переименованная сессия E2E');
      },
      testConvId,
      { timeout: 5000 }
    );

    // Verify Mark Reviewed moves session into "Разобрано" group & updates context menu status to "разобрано"
    await convRow.click({ button: 'right' });
    await page.locator('[data-testid="ctx-action-toggle-reviewed"]').click();
    await page.locator('[data-testid="sidebar-group-reviewed"]').waitFor({ state: 'visible', timeout: 5000 });
    await convRow.click({ button: 'right' });
    const menuTextAfterReview = await menu.innerText();
    assert.ok(menuTextAfterReview.includes('разобрано'), `Expected "разобрано" in context menu subtitle, got: ${menuTextAfterReview}`);
    assert.ok(menuTextAfterReview.includes('Вернуть в «Ждут вас»'), 'Expected toggle label "Вернуть в «Ждут вас»"');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });

    await page.locator('[data-testid="sidebar-filter-waiting"]').click();
    assert.equal(await convRow.count(), 0, 'Reviewed session must not appear in "Ждут вас"');
    await page.locator('[data-testid="sidebar-filter-all"]').click();
    await convRow.waitFor({ state: 'visible', timeout: 5000 });

    // Verify Archive moves session to "Архив" tab
    await convRow.click({ button: 'right' });
    await page.locator('[data-testid="ctx-action-toggle-archive"]').click();
    await page.waitForFunction(
      (id) => !document.querySelector(`[data-testid="conversation-item"][data-session-id="${id}"]`),
      testConvId,
      { timeout: 5000 }
    );
    await page.locator('[data-testid="sidebar-filter-archived"]').click();
    await convRow.waitFor({ state: 'visible', timeout: 5000 });
    await convRow.click({ button: 'right' });
    await page.locator('[data-testid="ctx-action-delete-permanent"]').waitFor({ state: 'visible', timeout: 5000 });
    // Restore from archive
    await page.locator('[data-testid="ctx-action-toggle-archive"]').click();
    await page.locator('[data-testid="sidebar-filter-all"]').click();
    await convRow.waitFor({ state: 'visible', timeout: 5000 });

    console.log('✓ Desktop (1280x800) right-click, dots button, pin, rename, reviewed, archive/restore passed');
    await desktopCtx.close();

    // =========================================================================
    // 2. MOBILE (390x844)
    // =========================================================================
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true
    });
    const mPage = await mobileCtx.newPage();
    await mPage.addInitScript((tok) => {
      localStorage.setItem('pm_token', tok);
    }, token);

    await mPage.goto(`${BASE_URL}/?project=project-management`, { waitUntil: 'networkidle' });
    const mMenuBtn = mPage.locator(`[data-testid="inbox-menu-session-btn-${testConvId}"]`);
    await mMenuBtn.waitFor({ state: 'visible', timeout: 10000 });
    await mMenuBtn.click();

    const mMenu = mPage.locator('[data-testid="session-context-menu"]');
    await mMenu.waitFor({ state: 'visible', timeout: 5000 });
    assertBoxInViewport(await mMenu.boundingBox(), 'Mobile context menu', 390, 844, { minW: 240, minH: 260 });
    const mobileOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(mobileOverflow, false, 'Mobile layout must not have horizontal overflow');
    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'session_context_menu_mobile.png') });
    console.log('✓ Mobile (390x844) context menu & viewport bounds passed');
    await mobileCtx.close();

    console.log('✅ ALL SESSION CONTEXT MENU E2E & VISUAL CHECKS PASSED!');
  } finally {
    if (browser) await browser.close().catch(() => {});
    try {
      dbRepo.deleteConversation(testConvId);
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    } catch {}
    serverProc.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('SESSION CONTEXT MENU E2E FAILED:', err);
  process.exit(1);
});
