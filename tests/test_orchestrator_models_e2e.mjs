import fs from 'node:fs';
import os from 'node:os';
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

function assertBoxInViewport(box, label, vpW, vpH, { minW = 40, minH = 24 } = {}) {
  assert.ok(box, `${label}: boundingBox must not be null`);
  assert.ok(box.width >= minW, `${label}: width ${box.width} < ${minW}`);
  assert.ok(box.height >= minH, `${label}: height ${box.height} < ${minH}`);
  assert.ok(box.x >= -1 && box.x + box.width <= vpW + 2, `${label}: right ${box.x + box.width} exceeds ${vpW}`);
  assert.ok(box.y >= -1 && box.y + box.height <= vpH + 2, `${label}: bottom ${box.y + box.height} exceeds ${vpH}`);
}

async function run() {
  const creds = readEnvCreds();
  const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: creds.login, password: creds.password })
  });
  const { token } = await loginRes.json();
  assert.ok(token, 'Must login on live :3050');

  const detectedExec = findPlaywrightChromiumExecutable();
  const browser = await chromium.launch({
    headless: true,
    ...(detectedExec ? { executablePath: detectedExec } : {})
  });

  try {
    // =========================================================================
    // 1. DESKTOP (1280x800) Light & Dark
    // =========================================================================
    const dCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const dPage = await dCtx.newPage();
    await dPage.addInitScript((tok) => localStorage.setItem('pm_token', tok), token);

    let capturedPromptPayload = null;
    await dPage.route('**/api/prompt', async (route) => {
      capturedPromptPayload = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          conversationId: capturedPromptPayload.conversationId || 'orch-e2e-test',
          userMessageId: 'u-1',
          assistantMessageId: 'a-1',
          displayPrompt: capturedPromptPayload.prompt,
          engine: 'gemini',
          model: capturedPromptPayload.model,
          plannerModel: capturedPromptPayload.plannerModel,
          executorModel: capturedPromptPayload.executorModel,
          modelDisplayName: 'Orchestrator (Neon)'
        })
      });
    });

    await dPage.goto(`${BASE_URL}/?project=project-management`, { waitUntil: 'networkidle' });
    await dPage.locator('[data-testid="new-conversation-btn"]').click();
    await dPage.waitForSelector('[data-testid="engine-selector-btn"]', { timeout: 8000 });

    const engineBtn = dPage.locator('[data-testid="engine-selector-btn"]');
    await engineBtn.click();
    const popup = dPage.locator('[data-testid="engine-options-popup"]');
    await popup.waitFor({ state: 'visible', timeout: 5000 });

    // Select Orchestrator (Neon)
    await popup.locator('[data-testid="model-card-gemini-pro-orchestrator-neon"]').click();
    const pairSection = popup.locator('[data-testid="orchestrator-pair-section"]');
    await pairSection.waitFor({ state: 'visible', timeout: 5000 });
    assertBoxInViewport(await pairSection.boundingBox(), 'Desktop orchestrator pair section', 1280, 800, { minW: 260, minH: 90 });

    // Choose custom Planner + Executor
    const plannerSelect = popup.locator('[data-testid="orchestrator-planner-select"]');
    const executorSelect = popup.locator('[data-testid="orchestrator-executor-select"]');
    await plannerSelect.selectOption('gemini-4-neon-high');
    await executorSelect.selectOption('gemini-4-hydrogen-low');

    // Verify pill summary is visible
    const pillSummary = dPage.locator('[data-testid="orchestrator-pill-summary"]');
    await pillSummary.waitFor({ state: 'visible', timeout: 3000 });
    const summaryText = await pillSummary.innerText();
    assert.ok(summaryText.includes('→'), `Expected arrow in orchestrator summary, got: ${summaryText}`);

    // Capture Light Mode screenshot
    await dPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'orchestrator_picker_desktop.png') });

    // Capture Dark Mode screenshot
    await dPage.evaluate(() => {
      document.documentElement.classList.add('dark');
      localStorage.setItem('nexus_theme', 'dark');
    });
    await dPage.waitForTimeout(150);
    await dPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'orchestrator_picker_desktop_dark.png') });
    await dPage.evaluate(() => {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('nexus_theme', 'light');
    });

    // Reload page and verify persistence in localStorage
    await dPage.reload({ waitUntil: 'networkidle' });
    await dPage.locator('[data-testid="new-conversation-btn"]').click();
    await dPage.waitForSelector('[data-testid="engine-selector-btn"]', { timeout: 8000 });
    await dPage.locator('[data-testid="engine-selector-btn"]').click();
    await popup.waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await popup.locator('[data-testid="orchestrator-planner-select"]').inputValue(), 'gemini-4-neon-high');
    assert.equal(await popup.locator('[data-testid="orchestrator-executor-select"]').inputValue(), 'gemini-4-hydrogen-low');

    // Verify POST /api/prompt sends plannerModel & executorModel
    await dPage.locator('[data-testid="prompt-textarea"]').fill('Тест выбора планировщика и исполнителя');
    await dPage.locator('[data-testid="send-prompt-btn"]').click();
    await dPage.waitForTimeout(400);
    assert.ok(capturedPromptPayload, 'POST /api/prompt must be called');
    assert.equal(capturedPromptPayload.model, 'gemini-pro-orchestrator-neon');
    assert.equal(capturedPromptPayload.plannerModel, 'gemini-4-neon-high');
    assert.equal(capturedPromptPayload.executorModel, 'gemini-4-hydrogen-low');

    // Switch to regular model and verify orchestrator section hides
    await dPage.locator('[data-testid="engine-selector-btn"]').click();
    await popup.waitFor({ state: 'visible', timeout: 5000 });
    await popup.locator('[data-testid="model-card-gemini-4-hydrogen-low"]').click();
    await pairSection.waitFor({ state: 'hidden', timeout: 3000 });

    console.log('✓ Desktop (1280x800) orchestrator Planner + Executor UI & persistence checks passed');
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
    await mPage.goto(`${BASE_URL}/?project=project-management`, { waitUntil: 'networkidle' });

    const newSessBtn = mPage.locator('[data-testid="inbox-fab-new-session"]');
    if (await newSessBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
      await newSessBtn.click();
    }
    await mPage.waitForSelector('[data-testid="engine-selector-btn"]', { timeout: 8000 });
    await mPage.locator('[data-testid="engine-selector-btn"]').click();
    const mPopup = mPage.locator('[data-testid="engine-options-popup"]');
    await mPopup.waitFor({ state: 'visible', timeout: 5000 });

    await mPopup.locator('[data-testid="model-card-gemini-pro-orchestrator-neon"]').click();
    const mPairSection = mPopup.locator('[data-testid="orchestrator-pair-section"]');
    await mPairSection.waitFor({ state: 'visible', timeout: 5000 });
    assertBoxInViewport(await mPopup.boundingBox(), 'Mobile model picker popup', 390, 844, { minW: 300, minH: 200 });
    assertBoxInViewport(await mPairSection.boundingBox(), 'Mobile orchestrator pair section', 390, 844, { minW: 260, minH: 90 });

    const mOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(mOverflow, false, 'Mobile orchestrator picker must have zero horizontal overflow');

    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'orchestrator_picker_mobile.png') });
    console.log('✓ Mobile (390x844) orchestrator Planner + Executor bottom sheet checks passed');
    await mCtx.close();

    console.log('✅ ALL ORCHESTRATOR E2E & VISUAL CHECKS PASSED!');
  } finally {
    await browser.close().catch(() => {});
  }
}

run().catch((err) => {
  console.error('ORCHESTRATOR E2E FAILED:', err);
  process.exit(1);
});
