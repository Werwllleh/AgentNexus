import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from './playwrightHelper.mjs';

function findPlaywrightChromiumExecutable() {
  const cacheDir = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (!fs.existsSync(cacheDir)) return undefined;
  try {
    const entries = fs.readdirSync(cacheDir).sort().reverse();
    for (const dir of entries) {
      if (!dir.startsWith('chromium')) continue;
      const candidates = [
        path.join(cacheDir, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
        path.join(cacheDir, dir, 'chrome-linux', 'chrome'),
        path.join(cacheDir, dir, 'chrome-linux64', 'chrome')
      ];
      for (const c of candidates) {
        if (fs.existsSync(c)) return c;
      }
    }
  } catch {
    // ignore
  }
  return undefined;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const TEST_PORT = 3061;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const ENV_FILE = path.resolve(__dirname, '../.env');
const DB_FILE = path.resolve(__dirname, '../server/data/pm.db');
const SCREENSHOTS_DIR = path.resolve(__dirname, 'screenshots');

fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

function readEnvCreds() {
  const raw = fs.readFileSync(ENV_FILE, 'utf-8');
  const map = {};
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq > 0) map[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
  }
  return {
    login: map.USER_LOGIN || map.APP_LOGIN || 'admin',
    password: map.USER_PASSWORD || map.APP_PASSWORD || ''
  };
}

async function waitForHealth(timeoutMs = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE_URL}/api/health`);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Test server failed to start within timeout');
}

async function apiJson(urlPath, { method = 'GET', token = null, body = null } = {}) {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE_URL}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

function assertBoxInViewport(box, label, vpWidth, vpHeight, { minW = 24, minH = 20 } = {}) {
  assert.ok(box, `${label}: boundingBox must not be null`);
  assert.ok(box.width >= minW, `${label}: width ${box.width} < ${minW}`);
  assert.ok(box.height >= minH, `${label}: height ${box.height} < ${minH}`);
  assert.ok(box.x >= -1, `${label}: x=${box.x} clipped left`);
  assert.ok(box.y >= -1, `${label}: y=${box.y} clipped top`);
  assert.ok(box.x + box.width <= vpWidth + 2, `${label}: right edge ${box.x + box.width} exceeds viewport ${vpWidth}`);
  assert.ok(box.y + box.height <= vpHeight + 2, `${label}: bottom edge ${box.y + box.height} exceeds viewport ${vpHeight}`);
}

async function run() {
  const serverProc = spawn('node', ['server/src/index.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, PORT: String(TEST_PORT), NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const db = new DatabaseSync(DB_FILE);
  const tempConvId = `test-scope-guard-${crypto.randomUUID()}`;
  const tempUserMsgId = crypto.randomUUID();
  const tempAsstMsgId = crypto.randomUUID();

  let browser;
  try {
    await waitForHealth();
    const creds = readEnvCreds();

    // Login via API to get auth token
    const loginRes = await apiJson('/api/auth/login', {
      method: 'POST',
      body: { login: creds.login, password: creds.password }
    });
    assert.equal(loginRes.ok, true, 'Admin login must succeed');
    const token = loginRes.data.token;
    assert.ok(token, 'Auth token must be returned');

    // Direct API check: POST /api/prompt in vpn with AgentNexus text -> 409 PROJECT_MISMATCH
    const apiMismatch = await apiJson('/api/prompt', {
      method: 'POST',
      token,
      body: {
        projectId: 'vpn',
        prompt: 'Добавь в панель AgentNexus проверку перед отправкой промпта'
      }
    });
    assert.equal(apiMismatch.status, 409, 'Expected 409 on project mismatch');
    assert.equal(apiMismatch.data.code, 'PROJECT_MISMATCH');
    assert.equal(apiMismatch.data.isProjectMismatch, true);
    assert.equal(apiMismatch.data.suggestedProject?.id, 'project-management');
    console.log('✓ API 409 PROJECT_MISMATCH verified');

    // Seed temporary conversation in VPN containing a runtime boundary stop message with [[SWITCH_PROJECT:...]]
    const now = Date.now();
    db.prepare(`
      INSERT INTO conversations (id, project_id, title, created_at, updated_at, status, owner_user_id)
      VALUES (?, 'vpn', 'Тест защиты границ проекта', ?, ?, 'idle', 'superadmin')
    `).run(tempConvId, now + 100000, now + 100000);
    db.prepare(`
      INSERT INTO messages (id, conversation_id, role, content, created_at, status)
      VALUES (?, ?, 'user', ?, ?, 'done')
    `).run(tempUserMsgId, tempConvId, 'Исправь кнопку в сайдбаре панели', now + 100001);
    db.prepare(`
      INSERT INTO messages (id, conversation_id, role, content, created_at, status)
      VALUES (?, ?, 'assistant', ?, ?, 'stopped')
    `).run(
      tempAsstMsgId,
      tempConvId,
      '⚠️ **[ЗАЩИТА ГРАНИЦ ПРОЕКТА]** Агент попытался изменить файл другого проекта «AgentNexus Studio» из сессии проекта «VPN Service». Выполнение остановлено — переключитесь в нужный проект.\n\n[[SWITCH_PROJECT:project-management|AgentNexus Studio]]',
      now + 100002
    );

    const detectedExec = findPlaywrightChromiumExecutable();
    browser = await chromium.launch({
      headless: true,
      ...(detectedExec ? { executablePath: detectedExec } : {})
    });

    // =========================================================================
    // 1. DESKTOP (1280x800)
    // =========================================================================
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await desktopCtx.newPage();
    await page.addInitScript((tok) => {
      localStorage.setItem('pm_token', tok);
    }, token);

    await page.goto(`${BASE_URL}/?project=vpn`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="active-project-composer-badge"]', { timeout: 10000 });

    // Check active project composer badge geometry & text
    const badgeDesktop = page.locator('[data-testid="active-project-composer-badge"]');
    await badgeDesktop.waitFor({ state: 'visible' });
    const badgeText = await badgeDesktop.innerText();
    assert.ok(badgeText.includes('VPN Service'), `Badge must show VPN Service, got: ${badgeText}`);
    assertBoxInViewport(await badgeDesktop.boundingBox(), 'Desktop composer badge', 1280, 800, { minW: 80, minH: 14 });

    // Check inline quick project switcher popover
    await badgeDesktop.click();
    const switcher = page.locator('[data-testid="composer-project-switcher"]');
    await switcher.waitFor({ state: 'visible' });
    assertBoxInViewport(await switcher.boundingBox(), 'Desktop project switcher popover', 1280, 800, { minW: 180, minH: 80 });
    await page.keyboard.press('Escape');
    await switcher.waitFor({ state: 'hidden' });

    // Check SWITCH_PROJECT action card rendered inside seeded VPN conversation
    const switchCardDesktop = page.locator('[data-testid="switch-project-action-card"]');
    await switchCardDesktop.waitFor({ state: 'visible', timeout: 10000 });
    const msgBodyText = await page.locator('[data-testid="message-result-content"]').last().innerText();
    assert.ok(!msgBodyText.includes('[[SWITCH_PROJECT:'), 'Raw SWITCH_PROJECT marker must be stripped from markdown');
    const switchBtnDesktop = page.locator('[data-testid="switch-project-action-btn"]');
    const continueBtnDesktop = page.locator('[data-testid="continue-current-project-btn"]');
    await continueBtnDesktop.waitFor({ state: 'visible', timeout: 8000 });
    assertBoxInViewport(await switchCardDesktop.boundingBox(), 'Desktop switch-project card', 1280, 800, { minW: 200, minH: 48 });
    const switchBtnDesktopBox = await switchBtnDesktop.boundingBox();
    const continueBtnDesktopBox = await continueBtnDesktop.boundingBox();
    assertBoxInViewport(switchBtnDesktopBox, 'Desktop switch-project btn', 1280, 800, { minW: 120, minH: 30 });
    assertBoxInViewport(continueBtnDesktopBox, 'Desktop continue-current-project btn', 1280, 800, { minW: 100, minH: 30 });
    assert.ok(
      continueBtnDesktopBox.x + continueBtnDesktopBox.width <= switchBtnDesktopBox.x + 1,
      'Desktop continue button must not overlap switch button'
    );

    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'switch_project_card_desktop.png') });

    // Trigger pre-execution mismatch modal from textarea
    const testPrompt = 'Добавь в панель AgentNexus проверку перед отправкой промпта';
    const textarea = page.locator('[data-testid="prompt-textarea"]');
    await textarea.fill(testPrompt);
    await textarea.press('Enter');

    const modalDesktop = page.locator('[data-testid="project-mismatch-modal"]');
    await modalDesktop.waitFor({ state: 'visible', timeout: 8000 });
    assertBoxInViewport(await modalDesktop.boundingBox(), 'Desktop mismatch modal', 1280, 800, { minW: 320, minH: 220 });
    assertBoxInViewport(await page.locator('[data-testid="mismatch-switch-and-send-btn"]').boundingBox(), 'Desktop switch & send btn', 1280, 800, { minW: 200, minH: 36 });
    assertBoxInViewport(await page.locator('[data-testid="mismatch-force-current-btn"]').boundingBox(), 'Desktop force current btn', 1280, 800, { minW: 120, minH: 32 });
    assertBoxInViewport(await page.locator('[data-testid="mismatch-cancel-btn"]').boundingBox(), 'Desktop cancel btn', 1280, 800, { minW: 120, minH: 32 });

    const signalsText = await page.locator('[data-testid="mismatch-signals-list"]').innerText();
    assert.ok(signalsText.toLowerCase().includes('agentnexus'), `Expected agentnexus in signals, got: ${signalsText}`);

    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'project_mismatch_desktop.png') });

    // Cancel modal and verify draft is restored into textarea
    await page.locator('[data-testid="mismatch-cancel-btn"]').click();
    await modalDesktop.waitFor({ state: 'hidden' });
    const restoredValue = (await textarea.innerText()).trim();
    assert.equal(restoredValue, testPrompt, 'Cancelled prompt must be restored into textarea');

    // Click one-click switch-project button in message card and verify project switches to AgentNexus Studio
    await switchBtnDesktop.click();
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="active-project-composer-badge"]');
        return el && el.textContent && el.textContent.includes('AgentNexus Studio');
      },
      null,
      { timeout: 8000 }
    );
    console.log('✓ Desktop (1280x800) visual & interactive checks passed');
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

    await mPage.goto(`${BASE_URL}/?project=vpn`, { waitUntil: 'networkidle' });
    // On mobile, SessionsInbox is rendered inside the main visible pane while Sidebar is translated off-screen (-translate-x-full)
    const visibleSessionRow = mPage.locator('[data-testid="sessions-inbox"], .md\\:hidden').getByText('Тест защиты границ проекта').first();
    if (await visibleSessionRow.isVisible({ timeout: 5000 }).catch(() => false)) {
      await visibleSessionRow.click();
    }

    await mPage.waitForSelector('[data-testid="active-project-composer-badge"]', { timeout: 10000 });
    const mBadge = mPage.locator('[data-testid="active-project-composer-badge"]');
    assertBoxInViewport(await mBadge.boundingBox(), 'Mobile composer badge', 390, 844, { minW: 80, minH: 14 });

    // Check no horizontal overflow on mobile
    const mobileOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(mobileOverflow, false, 'Mobile layout must not have horizontal overflow');

    // Check switch-project card on mobile
    const switchCardMobile = mPage.locator('[data-testid="switch-project-action-card"]');
    await switchCardMobile.waitFor({ state: 'visible', timeout: 8000 });
    assertBoxInViewport(await switchCardMobile.boundingBox(), 'Mobile switch-project card', 390, 844, { minW: 200, minH: 60 });
    assertBoxInViewport(await mPage.locator('[data-testid="switch-project-action-btn"]').boundingBox(), 'Mobile switch-project btn', 390, 844, { minW: 120, minH: 32 });
    const continueBtnMobile = mPage.locator('[data-testid="continue-current-project-btn"]');
    await continueBtnMobile.waitFor({ state: 'visible', timeout: 8000 });
    assertBoxInViewport(await continueBtnMobile.boundingBox(), 'Mobile continue-current-project btn', 390, 844, { minW: 100, minH: 32 });
    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'switch_project_card_mobile.png') });

    // Trigger mismatch modal on mobile
    const mTextarea = mPage.locator('[data-testid="prompt-textarea"]');
    await mTextarea.fill(testPrompt);
    const sendBtn = mPage.locator('[data-testid="send-prompt-btn"]');
    if (await sendBtn.isVisible().catch(() => false)) {
      await sendBtn.click();
    } else {
      // fallback submit button with ArrowUp
      await mPage.locator('button[type="button"][title*="Отправить"], button[aria-label*="Отправить"]').last().click();
    }

    const modalMobile = mPage.locator('[data-testid="project-mismatch-modal"]');
    await modalMobile.waitFor({ state: 'visible', timeout: 8000 });
    assertBoxInViewport(await modalMobile.boundingBox(), 'Mobile mismatch modal', 390, 844, { minW: 280, minH: 240 });
    assertBoxInViewport(await mPage.locator('[data-testid="mismatch-switch-and-send-btn"]').boundingBox(), 'Mobile switch & send btn', 390, 844, { minW: 200, minH: 36 });
    assertBoxInViewport(await mPage.locator('[data-testid="mismatch-force-current-btn"]').boundingBox(), 'Mobile force current btn', 390, 844, { minW: 200, minH: 32 });
    assertBoxInViewport(await mPage.locator('[data-testid="mismatch-cancel-btn"]').boundingBox(), 'Mobile cancel btn', 390, 844, { minW: 200, minH: 32 });

    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'project_mismatch_mobile.png') });
    console.log('✓ Mobile (390x844) visual & interactive checks passed');

    await mobileCtx.close();
    console.log('✅ ALL PLAYWRIGHT E2E & VISUAL CHECKS PASSED!');
  } finally {
    if (browser) await browser.close().catch(() => {});
    try {
      db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(tempConvId);
      db.prepare('DELETE FROM conversations WHERE id = ?').run(tempConvId);
      db.close();
    } catch {}
    serverProc.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('E2E TEST FAILED:', err);
  process.exit(1);
});
