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

const PORT = 3197;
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
  throw new Error(`Server did not become healthy at ${url}`);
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
  const token = `e2e_admin_sess_${crypto.randomBytes(24).toString('hex')}`;
  const nowTs = Date.now();

  db.prepare(
    'INSERT INTO sessions (token, user_id, created_at, expires_at, ip, user_agent, last_active_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(token, 'superadmin', nowTs, nowTs + 3600_000, '127.0.0.1', 'Playwright-AdminSess', nowTs);

  let browser;
  try {
    await waitForHealth(BASE_URL);

    // Seed a problematic private AI Chat conversation owned by another user!
    dbRepo.createConversation(testConvId, 'chat-general', 'Проблемная пользовательская сессия E2E', {
      engine: 'gemini',
      model: 'gemini-4-hydrogen-high',
      ownerUserId: 'member-e2e-user'
    });
    dbRepo.updateConversation(testConvId, { agyId: testAgyId, lastError: 'sandbox_escape_attempt' });
    dbRepo.createMessage(
      testMsgId,
      testConvId,
      'assistant',
      '⛔ **[СИСТЕМА БЕЗОПАСНОСТИ]** Тестовая блокировка для проверки админ-подключения.',
      'stopped',
      { engine: 'gemini', model: 'gemini-4-hydrogen-high', createdAt: nowTs }
    );

    // 1. Verify API lookup & list
    const listRes = await fetch(`${BASE_URL}/api/admin/conversations?filter=problematic`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.ok(
      listJson.conversations.some((c) => c.id === testConvId && c.agyId === testAgyId),
      'Problematic user session must appear in /api/admin/conversations?filter=problematic'
    );

    const lookupRes = await fetch(`${BASE_URL}/api/admin/conversations/lookup?q=${testAgyId}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(lookupRes.status, 200);
    const lookupJson = await lookupRes.json();
    assert.equal(lookupJson.conversation.id, testConvId);
    console.log('✓ Admin conversations list & agy_id lookup API verified');

    browser = await launchChromium();

    // =========================================================================
    // 2. DESKTOP (1280x800)
    // =========================================================================
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await desktopCtx.newPage();
    await page.addInitScript((tok) => {
      localStorage.setItem('pm_token', tok);
    }, token);

    await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    // Open Admin tab in TopBar
    await page.getByRole('button', { name: /Админ/i }).first().click();
    await page.locator('[data-testid="admin-tab-sessions"]').click();
    await page.locator('[data-testid="admin-sessions-section"]').waitFor({ state: 'visible', timeout: 8000 });

    const row = page.locator(`[data-testid="admin-conv-row-${testConvId}"]`);
    await row.waitFor({ state: 'visible', timeout: 8000 });
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'admin_sessions_desktop.png') });

    // Connect by agy_id directly!
    await page.locator('[data-testid="admin-agy-connect-input"]').fill(testAgyId);
    await page.locator('[data-testid="admin-agy-connect-btn"]').click();

    await page.getByText('Тестовая блокировка для проверки админ-подключения.').waitFor({ state: 'visible', timeout: 10000 });
    console.log('✓ Desktop (1280x800) Admin agy_id connect to private user AI Chat verified');
    await desktopCtx.close();

    // =========================================================================
    // 3. MOBILE (390x844)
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

    await mPage.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await mPage.getByRole('button', { name: /Админ/i }).first().click();
    await mPage.locator('[data-testid="admin-tab-sessions"]').click();
    await mPage.locator('[data-testid="admin-sessions-section"]').waitFor({ state: 'visible', timeout: 8000 });
    const mobileOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(mobileOverflow, false, 'Mobile Admin Sessions view must not have horizontal overflow');
    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'admin_sessions_mobile.png') });
    console.log('✓ Mobile (390x844) Admin Sessions view passed');
    await mobileCtx.close();

    console.log('✅ ALL ADMIN SESSION CONNECT E2E & VISUAL CHECKS PASSED!');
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
  console.error('ADMIN SESSION CONNECT E2E FAILED:', err);
  process.exit(1);
});
