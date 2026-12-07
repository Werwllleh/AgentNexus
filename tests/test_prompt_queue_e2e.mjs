import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require('/home/alex/apps/main/resume/node_modules/playwright');

const TEST_PORT = 3063;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const ENV_FILE = path.resolve(__dirname, '../.env');
const DB_FILE = path.resolve(__dirname, '../server/data/pm.db');
const SCREENSHOTS_DIR = path.resolve(__dirname, 'screenshots');

fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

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
  } catch {}
  return undefined;
}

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
  throw new Error('Test server failed to start');
}

function assertBoxInViewport(box, label, vpW, vpH, { minW = 28, minH = 24 } = {}) {
  assert.ok(box, `${label}: boundingBox must not be null`);
  assert.ok(box.width >= minW, `${label}: width ${box.width} < ${minW}`);
  assert.ok(box.height >= minH, `${label}: height ${box.height} < ${minH}`);
  assert.ok(box.x >= -1 && box.x + box.width <= vpW + 2, `${label}: right ${box.x + box.width} exceeds ${vpW}`);
  assert.ok(box.y >= -1 && box.y + box.height <= vpH + 2, `${label}: bottom ${box.y + box.height} exceeds ${vpH}`);
}

function setupMockQueueRoutes(page, convId) {
  let running = false;
  let queue = [];

  page.route('**/api/prompt', async (route) => {
    const body = route.request().postDataJSON();
    if (!running) {
      running = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          conversationId: body.conversationId || convId,
          title: 'Тест очереди заданий',
          userMessageId: `u-${Date.now()}`,
          assistantMessageId: `a-${Date.now()}`,
          displayPrompt: body.prompt,
          engine: body.engine || 'gemini',
          model: body.model || 'auto',
          modelDisplayName: 'Auto'
        })
      });
    } else {
      const item = {
        id: `q-${crypto.randomUUID().slice(0, 8)}`,
        conversationId: body.conversationId || convId,
        prompt: body.prompt,
        displayPrompt: body.prompt,
        hasSecret: false,
        engine: body.engine || 'gemini',
        model: body.model || 'auto',
        createdAt: Date.now()
      };
      queue.push(item);
      await route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          queued: true,
          conversationId: item.conversationId,
          queueItem: item,
          queue
        })
      });
    }
  });

  page.route(`**/api/conversations/${convId}/queue/*/move`, async (route) => {
    const url = route.request().url();
    const m = url.match(/\/queue\/([^/]+)\/move/);
    const itemId = m?.[1];
    const body = route.request().postDataJSON?.() || {};
    const direction = body.direction || 'up';
    const idx = queue.findIndex((i) => i.id === itemId);
    if (idx >= 0) {
      if (direction === 'up' && idx > 0) {
        const [item] = queue.splice(idx, 1);
        queue.splice(idx - 1, 0, item);
      } else if (direction === 'down' && idx < queue.length - 1) {
        const [item] = queue.splice(idx, 1);
        queue.splice(idx + 1, 0, item);
      }
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, moved: true, queue })
    });
  });

  page.route(`**/api/conversations/${convId}/queue/*`, async (route) => {
    if (route.request().method() === 'DELETE') {
      const url = route.request().url();
      const itemId = url.split('/queue/')[1];
      const idx = queue.findIndex((i) => i.id === itemId);
      const [removed] = idx >= 0 ? queue.splice(idx, 1) : [null];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, removed: Boolean(removed), removedItem: removed, queue })
      });
      return;
    }
    await route.continue();
  });

  page.route(`**/api/conversations/${convId}/queue`, async (route) => {
    if (route.request().method() === 'DELETE') {
      queue = [];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, cleared: true, queue: [] })
      });
      return;
    }
    await route.continue();
  });
}

async function run() {
  const serverProc = spawn('node', ['server/src/index.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, PORT: String(TEST_PORT), NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const db = new DatabaseSync(DB_FILE);
  const convId = `test-queue-ui-${crypto.randomUUID()}`;
  let browser;

  try {
    await waitForHealth();
    const creds = readEnvCreds();
    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login: creds.login, password: creds.password })
    });
    const { token } = await loginRes.json();
    assert.ok(token, 'Admin login must return token');

    // Seed conversation so it's immediately selected
    const now = Date.now();
    db.prepare(`
      INSERT INTO conversations (id, project_id, title, created_at, updated_at, status, owner_user_id)
      VALUES (?, 'project-management', 'Тест очереди заданий', ?, ?, 'idle', 'superadmin')
    `).run(convId, now + 300000, now + 300000);
    db.prepare(`
      INSERT INTO messages (id, conversation_id, role, content, created_at, status)
      VALUES (?, ?, 'user', 'Базовый запрос', ?, 'done')
    `).run(crypto.randomUUID(), convId, now + 300001);
    db.prepare(`
      INSERT INTO messages (id, conversation_id, role, content, created_at, status)
      VALUES (?, ?, 'assistant', 'Готов к новым заданиям.', ?, 'done')
    `).run(crypto.randomUUID(), convId, now + 300002);

    const detectedExec = findPlaywrightChromiumExecutable();
    browser = await chromium.launch({
      headless: true,
      ...(detectedExec ? { executablePath: detectedExec } : {})
    });

    // =========================================================================
    // 1. DESKTOP (1280x800)
    // =========================================================================
    const dCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const dPage = await dCtx.newPage();
    await dPage.addInitScript((tok) => localStorage.setItem('pm_token', tok), token);
    setupMockQueueRoutes(dPage, convId);

    await dPage.goto(`${BASE_URL}/?project=project-management`, { waitUntil: 'networkidle' });
    await dPage.waitForSelector('text=Готов к новым заданиям.', { timeout: 10000 });

    const dTextarea = dPage.locator('[data-testid="prompt-textarea"]');
    await dTextarea.fill('Выполни долгую задачу номер 1');
    await dTextarea.press('Enter');

    // Verify running state keeps textarea enabled, shows prominent sticky status bar strictly ABOVE textarea, and shows Enqueue + Stop buttons
    await dPage.waitForSelector('[data-testid="agent-running-status-bar"]', { timeout: 6000 });
    await dPage.waitForSelector('[data-testid="enqueue-prompt-btn"]', { timeout: 6000 });
    await dPage.waitForSelector('[data-testid="stop-generation-btn"]', { timeout: 6000 });
    assert.equal(await dTextarea.isDisabled(), false, 'Textarea MUST stay enabled while agent is running!');

    const dStatusBox = await dPage.locator('[data-testid="agent-running-status-bar"]').boundingBox();
    const dTextareaBox = await dTextarea.boundingBox();
    assertBoxInViewport(dStatusBox, 'Desktop running status bar', 1280, 800, { minW: 300, minH: 36 });
    assert.ok(dStatusBox.y + dStatusBox.height <= dTextareaBox.y + 2, 'Status bar MUST sit strictly above textarea');
    const dTimerText = await dPage.locator('[data-testid="agent-running-status-timer"]').innerText();
    assert.match(dTimerText.trim(), /^\d+:\d{2}$/, `Expected live timer format M:SS, got: ${dTimerText}`);

    assertBoxInViewport(await dPage.locator('[data-testid="enqueue-prompt-btn"]').boundingBox(), 'Desktop enqueue btn', 1280, 800, { minW: 80, minH: 36 });
    assertBoxInViewport(await dPage.locator('[data-testid="stop-generation-btn"]').boundingBox(), 'Desktop stop btn', 1280, 800, { minW: 36, minH: 36 });

    const dEnqBtn = dPage.locator('[data-testid="enqueue-prompt-btn"]');
    assert.equal(await dEnqBtn.isDisabled(), false, 'Enqueue button MUST be clickable even when textarea is empty!');
    await dEnqBtn.click();
    await dPage.waitForSelector('[data-testid="composer-notice-banner"]', { timeout: 6000 });
    const dFocused = await dPage.evaluate(() => document.activeElement?.getAttribute('data-testid'));
    assert.equal(dFocused, 'prompt-textarea', 'Clicking empty enqueue button must focus prompt textarea');

    // Queue 2 tasks while running
    await dTextarea.fill('Первое задание в очереди: проверить сборку');
    await dTextarea.press('Enter');
    await dPage.waitForSelector('[data-testid="prompt-queue-panel"]', { timeout: 6000 });

    await dTextarea.fill('Второе задание в очереди: запустить тесты');
    await dEnqBtn.click();
    await dPage.waitForFunction(() => document.querySelectorAll('[data-testid="queue-item"]').length === 2, null, { timeout: 6000 });

    assertBoxInViewport(await dPage.locator('[data-testid="prompt-queue-panel"]').boundingBox(), 'Desktop queue panel', 1280, 800, { minW: 300, minH: 90 });
    await dPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'prompt_queue_desktop.png') });

    // Also capture Dark Mode Desktop screenshot
    await dPage.evaluate(() => {
      document.documentElement.classList.add('dark');
      localStorage.setItem('nexus_theme', 'dark');
    });
    await dPage.waitForTimeout(150);
    await dPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'prompt_queue_desktop_dark.png') });
    await dPage.evaluate(() => {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('nexus_theme', 'light');
    });

    // Reorder: move 2nd item up -> becomes 1st
    await dPage.locator('[data-testid="queue-item-up-1"]').click();
    await dPage.waitForFunction(
      () => document.querySelectorAll('[data-testid="queue-item"]')[0]?.textContent?.includes('Второе задание в очереди'),
      null,
      { timeout: 6000 }
    );

    // Reorder down: move 1st item down -> back to 2nd
    await dPage.locator('[data-testid="queue-item-down-0"]').click();
    await dPage.waitForFunction(
      () => document.querySelectorAll('[data-testid="queue-item"]')[0]?.textContent?.includes('Первое задание в очереди'),
      null,
      { timeout: 6000 }
    );

    // Move 2nd back up so edit test checks 2nd item text
    await dPage.locator('[data-testid="queue-item-up-1"]').click();
    await dPage.waitForFunction(
      () => document.querySelectorAll('[data-testid="queue-item"]')[0]?.textContent?.includes('Второе задание в очереди'),
      null,
      { timeout: 6000 }
    );

    // Edit 1st item -> removes from queue and restores into textarea
    await dPage.locator('[data-testid="queue-item-edit-0"]').click();
    await dPage.waitForFunction(() => document.querySelectorAll('[data-testid="queue-item"]').length === 1, null, { timeout: 6000 });
    assert.equal(await dTextarea.inputValue(), 'Второе задание в очереди: запустить тесты', 'Edit button must restore prompt text into textarea');

    // Remove remaining item -> panel hides
    await dPage.locator('[data-testid="queue-item-remove-0"]').click();
    await dPage.locator('[data-testid="prompt-queue-panel"]').waitFor({ state: 'hidden', timeout: 6000 });

    console.log('✓ Desktop (1280x800) queue UI visual & interactive checks passed');
    await dCtx.close();

    // =========================================================================
    // 2. MOBILE (390x844)
    // =========================================================================
    const mCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true
    });
    const mPage = await mCtx.newPage();
    await mPage.addInitScript((tok) => localStorage.setItem('pm_token', tok), token);
    setupMockQueueRoutes(mPage, convId);

    await mPage.goto(`${BASE_URL}/?project=project-management`, { waitUntil: 'networkidle' });
    const visibleRow = mPage.locator('[data-testid="sessions-inbox"], .md\\:hidden').getByText('Тест очереди заданий').first();
    if (await visibleRow.isVisible({ timeout: 5000 }).catch(() => false)) {
      await visibleRow.click();
    }
    await mPage.waitForSelector('[data-testid="prompt-textarea"]', { timeout: 10000 });

    const mTextarea = mPage.locator('[data-testid="prompt-textarea"]');
    await mTextarea.fill('Мобильная задача 1');
    await mPage.locator('[data-testid="send-prompt-btn"]').click();
    await mPage.waitForSelector('[data-testid="enqueue-prompt-btn"]', { timeout: 6000 });
    const mEnqBtn = mPage.locator('[data-testid="enqueue-prompt-btn"]');
    assert.equal(await mEnqBtn.isDisabled(), false, 'Mobile enqueue button MUST be clickable when empty!');
    await mEnqBtn.click();
    await mPage.waitForSelector('[data-testid="composer-notice-banner"]', { timeout: 6000 });

    // Queue 2 tasks on mobile
    await mTextarea.fill('Мобильная очередь #1: обновить стили');
    await mEnqBtn.click();
    await mPage.waitForSelector('[data-testid="prompt-queue-panel"]', { timeout: 6000 });

    await mTextarea.fill('Мобильная очередь #2: прогнать Playwright');
    await mEnqBtn.click();
    await mPage.waitForFunction(() => document.querySelectorAll('[data-testid="queue-item"]').length === 2, null, { timeout: 6000 });

    // Check bounding boxes & non-overlap on 390px mobile
    const mStatusBox = await mPage.locator('[data-testid="agent-running-status-bar"]').boundingBox();
    const mTextareaBox = await mTextarea.boundingBox();
    const mPanelBox = await mPage.locator('[data-testid="prompt-queue-panel"]').boundingBox();
    const mEnqBox = await mPage.locator('[data-testid="enqueue-prompt-btn"]').boundingBox();
    const mStopBox = await mPage.locator('[data-testid="stop-generation-btn"]').boundingBox();
    const mModelBox = await mPage.locator('[data-testid="engine-selector-btn"]').boundingBox();

    assertBoxInViewport(mStatusBox, 'Mobile running status bar', 390, 844, { minW: 260, minH: 36 });
    assert.ok(mStatusBox.y + mStatusBox.height <= mTextareaBox.y + 2, 'Mobile status bar MUST sit strictly above textarea');
    assertBoxInViewport(mPanelBox, 'Mobile queue panel', 390, 844, { minW: 260, minH: 85 });
    assertBoxInViewport(mEnqBox, 'Mobile enqueue btn', 390, 844, { minW: 36, minH: 36 });
    assertBoxInViewport(mStopBox, 'Mobile stop btn', 390, 844, { minW: 36, minH: 36 });
    assertBoxInViewport(mModelBox, 'Mobile engine pill', 390, 844, { minW: 60, minH: 32 });
    assert.ok(mEnqBox.x + mEnqBox.width <= mStopBox.x + 1, 'Enqueue and Stop buttons must not overlap on mobile');

    const mobileOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(mobileOverflow, false, 'Mobile layout with queue must have zero horizontal overflow');

    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'prompt_queue_mobile.png') });
    console.log('✓ Mobile (390x844) queue UI visual & interactive checks passed');
    await mCtx.close();

    console.log('✅ ALL PROMPT QUEUE E2E & VISUAL CHECKS PASSED!');
  } finally {
    if (browser) await browser.close().catch(() => {});
    try {
      db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(convId);
      db.prepare('DELETE FROM conversations WHERE id = ?').run(convId);
      db.close();
    } catch {}
    serverProc.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('QUEUE E2E FAILED:', err);
  process.exit(1);
});
