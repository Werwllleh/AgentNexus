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

const TEST_PORT = 3062;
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

function assertBoxInViewport(box, label, vpW, vpH) {
  assert.ok(box, `${label}: boundingBox must not be null`);
  assert.ok(box.width >= 60, `${label}: width ${box.width} too small`);
  assert.ok(box.height >= 24, `${label}: height ${box.height} too small`);
  assert.ok(box.x >= -1 && box.x + box.width <= vpW + 2, `${label}: horizontally outside viewport`);
  assert.ok(box.y >= -1 && box.y + box.height <= vpH + 2, `${label}: vertically outside viewport`);
}

async function run() {
  const serverProc = spawn('node', ['server/src/index.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, PORT: String(TEST_PORT), NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const db = new DatabaseSync(DB_FILE);
  const existingConvId = `test-race-conv-${crypto.randomUUID()}`;
  let browser;

  try {
    await waitForHealth();
    const creds = readEnvCreds();
    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login: creds.login, password: creds.password })
    });
    const loginData = await loginRes.json();
    assert.ok(loginData.token, 'Admin login must return token');
    const token = loginData.token;

    // Seed an existing conversation in project-management
    const now = Date.now();
    db.prepare(`
      INSERT INTO conversations (id, project_id, title, created_at, updated_at, status, owner_user_id)
      VALUES (?, 'project-management', 'Тест гонки отправки промпта', ?, ?, 'idle', 'superadmin')
    `).run(existingConvId, now + 200000, now + 200000);
    db.prepare(`
      INSERT INTO messages (id, conversation_id, role, content, created_at, status)
      VALUES (?, ?, 'user', 'Первое сообщение в диалоге', ?, 'done')
    `).run(crypto.randomUUID(), existingConvId, now + 200001);
    db.prepare(`
      INSERT INTO messages (id, conversation_id, role, content, created_at, status)
      VALUES (?, ?, 'assistant', 'Ответ на первое сообщение', ?, 'done')
    `).run(crypto.randomUUID(), existingConvId, now + 200002);

    const detectedExec = findPlaywrightChromiumExecutable();
    browser = await chromium.launch({
      headless: true,
      ...(detectedExec ? { executablePath: detectedExec } : {})
    });

    // =========================================================================
    // 1. DESKTOP (1280x800): Existing conversation + delayed POST /api/prompt
    //    while real WS server immediately sends sync_state(isRunning: false)!
    // =========================================================================
    const dCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const dPage = await dCtx.newPage();
    await dPage.addInitScript((tok) => localStorage.setItem('pm_token', tok), token);

    await dPage.route('**/api/prompt', async (route) => {
      const body = route.request().postDataJSON();
      // Simulate real-world delay while WS subscribe has ALREADY returned sync_state(isRunning: false)!
      await new Promise((r) => setTimeout(r, 500));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          conversationId: body.conversationId,
          title: 'Тест гонки отправки промпта',
          userMessageId: `srv-user-${Date.now()}`,
          assistantMessageId: `srv-asst-${Date.now()}`,
          displayPrompt: body.prompt,
          engine: body.engine || 'gemini',
          model: body.model || 'auto',
          modelDisplayName: 'Auto'
        })
      });
    });

    await dPage.goto(`${BASE_URL}/?project=project-management`, { waitUntil: 'networkidle' });
    await dPage.waitForSelector('text=Ответ на первое сообщение', { timeout: 10000 });

    const followUpPrompt = 'Второй промпт не должен исчезать во время sync_state!';
    const dTextarea = dPage.locator('[data-testid="prompt-textarea"]');
    await dTextarea.fill(followUpPrompt);
    await dTextarea.press('Enter');

    // Check during the race window (200ms after send, AFTER WS sync_state:false arrived, BEFORE POST resolves!)
    await dPage.waitForTimeout(200);
    const promptMidFlight = dPage.getByText(followUpPrompt).first();
    assert.equal(
      await promptMidFlight.isVisible(),
      true,
      'User prompt MUST remain visible during in-flight POST even after premature WS sync_state(isRunning:false)'
    );

    // Wait for delayed POST /api/prompt to finish & reconcile
    await dPage.waitForTimeout(550);
    assert.equal(
      await promptMidFlight.isVisible(),
      true,
      'User prompt MUST remain visible after POST /api/prompt resolves'
    );
    assertBoxInViewport(await promptMidFlight.boundingBox(), 'Desktop sent prompt bubble', 1280, 800);

    const streamingCard = dPage.locator('[data-testid="assistant-card"]').last();
    assert.equal(await streamingCard.isVisible(), true, 'Streaming assistant card must remain visible');
    assertBoxInViewport(await streamingCard.boundingBox(), 'Desktop streaming assistant card', 1280, 800);

    await dPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'prompt_race_desktop.png') });
    console.log('✓ Desktop (1280x800) prompt visibility race regression passed');
    await dCtx.close();

    // =========================================================================
    // 2. MOBILE (390x844): Brand-new conversation + delayed POST /api/prompt
    // =========================================================================
    const mCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true
    });
    const mPage = await mCtx.newPage();
    await mPage.addInitScript((tok) => localStorage.setItem('pm_token', tok), token);

    await mPage.route('**/api/prompt', async (route) => {
      const body = route.request().postDataJSON();
      await new Promise((r) => setTimeout(r, 500));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          conversationId: body.conversationId,
          title: 'Новый мобильный промпт',
          userMessageId: `srv-m-user-${Date.now()}`,
          assistantMessageId: `srv-m-asst-${Date.now()}`,
          displayPrompt: body.prompt,
          engine: body.engine || 'gemini',
          model: body.model || 'auto',
          modelDisplayName: 'Auto'
        })
      });
    });

    await mPage.goto(`${BASE_URL}/?project=project-management`, { waitUntil: 'networkidle' });
    // Open seeded conversation or start new chat on mobile
    const visibleRow = mPage.locator('[data-testid="sessions-inbox"], .md\\:hidden').getByText('Тест гонки отправки промпта').first();
    if (await visibleRow.isVisible({ timeout: 5000 }).catch(() => false)) {
      await visibleRow.click();
    }
    await mPage.waitForSelector('[data-testid="prompt-textarea"]', { timeout: 10000 });

    const mobilePrompt = 'Мобильный промпт должен оставаться на экране сразу после отправки';
    const mTextarea = mPage.locator('[data-testid="prompt-textarea"]');
    await mTextarea.fill(mobilePrompt);
    const sendBtn = mPage.locator('[data-testid="send-prompt-btn"]');
    if (await sendBtn.isVisible().catch(() => false)) {
      await sendBtn.click();
    } else {
      await mPage.locator('button[type="button"][title*="Отправить"], button[aria-label*="Отправить"]').last().click();
    }

    await mPage.waitForTimeout(200);
    const mPromptEl = mPage.getByText(mobilePrompt).first();
    assert.equal(await mPromptEl.isVisible(), true, 'Mobile prompt MUST stay visible mid-flight');

    await mPage.waitForTimeout(550);
    assert.equal(await mPromptEl.isVisible(), true, 'Mobile prompt MUST stay visible after POST resolves');
    assertBoxInViewport(await mPromptEl.boundingBox(), 'Mobile sent prompt bubble', 390, 844);

    const mobileOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(mobileOverflow, false, 'Mobile view must have zero horizontal overflow');

    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'prompt_race_mobile.png') });
    console.log('✓ Mobile (390x844) prompt visibility race regression passed');
    await mCtx.close();

    console.log('✅ ALL PROMPT VISIBILITY RACE TESTS PASSED!');
  } finally {
    if (browser) await browser.close().catch(() => {});
    try {
      db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(existingConvId);
      db.prepare('DELETE FROM conversations WHERE id = ?').run(existingConvId);
      db.close();
    } catch {}
    serverProc.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('RACE TEST FAILED:', err);
  process.exit(1);
});
