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

async function doLogin(page, login, password) {
  await page.waitForSelector('input[type="text"], header', { timeout: 10000 });
  const loginInput = page.locator('input[type="text"]');
  if (await loginInput.isVisible().catch(() => false)) {
    await loginInput.fill(login);
    await page.locator('input[type="password"]').fill(password);
    await page.locator('button[type="submit"]').click();
  }
  await page.waitForSelector('header', { timeout: 10000 });
}

async function run() {
  const { login, password } = loadCredentials();
  const errors = [];

  console.log('\n🚀 [Playwright] Starting Comprehensive Model Selection & Mobile-First UX Verification...');
  const browser = await chromium.launch({ headless: true });

  try {
    // =========================================================================
    // 1. DESKTOP (1280x800): Model Selection, Persistence, Baked Effort, Chat Mode, Real Prompt
    // =========================================================================
    console.log('\n🖥️  Step 1: Desktop Viewport (1280x800)...');
    const deskCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await deskCtx.newPage();
    page.on('pageerror', (err) => errors.push(`DESKTOP PAGE ERROR: ${err}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`DESKTOP CONSOLE ERROR: ${msg.text()}`);
    });

    await page.goto(`${BASE_URL}/?project=project-management`);
    await doLogin(page, login, password);
    await page.waitForLoadState('networkidle');

    // 1.1 Sidebar brand header clearance invariant (studio-badge vs bell)
    const studioBox = await page.locator('[data-testid="studio-badge"]').first().boundingBox();
    const bellBox = await page.locator('[data-testid="notifications-bell-btn"]').first().boundingBox();
    assert.ok(studioBox && bellBox, 'Missing studio-badge or bell button');
    const gap = bellBox.x - (studioBox.x + studioBox.width);
    assert.ok(gap >= 15, `Insufficient gap between STUDIO badge and Bell: ${gap}px`);
    console.log(`  ✓ Sidebar header clearance OK (gap=${gap.toFixed(1)}px)`);

    // 1.2 Open Engine & Model Selector Popover
    const engineBtn = page.locator('[data-testid="engine-selector-btn"]');
    await engineBtn.waitFor({ state: 'visible', timeout: 8000 });
    const btnBox = await engineBtn.boundingBox();
    assert.ok(btnBox && btnBox.width >= 80 && btnBox.height >= 24, `Engine btn invalid: ${JSON.stringify(btnBox)}`);

    await engineBtn.click();
    const popup = page.locator('[data-testid="engine-options-popup"]');
    await popup.waitFor({ state: 'visible', timeout: 5000 });
    const popBox = await popup.boundingBox();
    assert.ok(popBox && popBox.width >= 280 && popBox.height >= 180, `Desktop popup invalid: ${JSON.stringify(popBox)}`);
    console.log(`  ✓ Desktop model popover geometry OK (${Math.round(popBox.width)}x${Math.round(popBox.height)}px)`);

    // 1.3 Verify OpenAI disabled when no key
    const openaiBtn = popup.locator('[data-testid="engine-option-openai"]');
    assert.ok(await openaiBtn.isVisible(), 'OpenAI button should be visible');
    if (await openaiBtn.isDisabled()) {
      const txt = (await openaiBtn.innerText()).toLowerCase();
      assert.ok(txt.includes('нет ключа'), `Expected 'нет ключа' on disabled OpenAI, got: ${txt}`);
      console.log('  ✓ Disabled OpenAI engine clearly marked ("нет ключа")');
    }

    // 1.4 Verify live agy models loaded dynamically via model cards
    const optionVals = await popup
      .locator('[data-testid^="model-card-"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-model-id')));
    console.log('  ✓ Live Gemini models:', optionVals);
    assert.ok(optionVals.includes('auto'), 'Missing auto model');
    assert.ok(!optionVals.includes('gemini-3.8-flash-high'), 'Obsolete hardcoded gemini-3.8-flash-high must not exist');
    const specificModels = optionVals.filter((v) => v && v !== 'auto');
    assert.ok(specificModels.length >= 1, `Expected live agy models, got ${optionVals}`);

    // 1.5 Select a specific model (prefer low for fast E2E) & verify baked-effort lock
    const chosenModel = specificModels.find((m) => m.includes('low')) || specificModels[0];
    const chosenCard = popup.locator(`[data-testid="model-card-${chosenModel}"]`);
    await chosenCard.click();
    assert.equal(await chosenCard.getAttribute('data-selected'), 'true');
    if (/-(low|medium|high|xhigh|max)$/.test(chosenModel)) {
      assert.ok(await popup.locator('[data-testid="baked-effort-badge"]').isVisible(), 'Baked effort badge should be visible');
      assert.ok(await popup.locator('[data-testid="effort-select"]').isDisabled(), 'Effort select should be disabled for baked-effort model');
      console.log(`  ✓ Baked-effort lock verified for ${chosenModel}`);
    }

    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'model_picker_desktop_v2.png') });

    // 1.6 Reload page and verify chosen model PERSISTS (not reset to 'auto')
    await page.reload();
    await page.waitForSelector('[data-testid="engine-selector-btn"]', { timeout: 10000 });
    await page.waitForLoadState('networkidle');
    await engineBtn.click();
    await popup.waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await popup.locator(`[data-testid="model-card-${chosenModel}"]`).getAttribute('data-selected'), 'true');
    console.log(`  ✓ Model '${chosenModel}' persisted across reload!`);

    // 1.7 Switch to Claude engine and verify sonnet + enabled effort
    await popup.locator('[data-testid="engine-option-claude"]').click();
    assert.equal(await popup.locator('[data-testid="model-card-sonnet"]').getAttribute('data-selected'), 'true');
    assert.ok(await popup.locator('[data-testid="effort-select"]').isEnabled(), 'Claude sonnet should allow effort selection');
    console.log('  ✓ Switched to Claude (sonnet) cleanly');

    // Switch back to Gemini + chosenModel and test outside-click dismissal
    await popup.locator('[data-testid="engine-option-gemini"]').click();
    await popup.locator(`[data-testid="model-card-${chosenModel}"]`).click();
    await page.locator('header h2').click();
    await popup.waitFor({ state: 'hidden', timeout: 3000 });
    console.log('  ✓ Outside-click closes desktop model popover');

    // 1.8 Verify AI Chat Mode supports full dynamic model selector (zero hardcoded 3.8 Flash)
    await page.locator('[data-testid="mode-chat-btn"]').click();
    const chatBadge = page.locator('[data-testid="chat-mode-model-badge"]');
    await chatBadge.waitFor({ state: 'visible', timeout: 5000 });
    const badgeText = await chatBadge.innerText();
    assert.ok(!badgeText.includes('3.8 Flash'), `Found hardcoded 3.8 Flash in chat badge: ${badgeText}`);
    assert.ok(await engineBtn.isVisible(), 'Engine selector must be visible in AI Chat mode');
    console.log(`  ✓ AI Chat Mode dynamic model badge ('${badgeText}') & selector verified`);

    // 1.9 Real End-to-End Turn Execution with specific model (verifies zero --model/--effort CLI conflict!)
    await page.locator('[data-testid="header-new-chat-btn"]').click();
    await page.waitForSelector('textarea', { timeout: 5000 });
    await page.locator('textarea').fill('Ответь одним словом: ГОТОВО');
    await page.locator('[data-testid="send-prompt-btn"]').click();

    // Wait for assistant message to finish (status done, not error, and has model badge)
    const lastAssistant = page.locator('[data-testid="assistant-card"]').last();
    await lastAssistant.waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForFunction(
      () => {
        const cards = document.querySelectorAll('[data-testid="assistant-card"]');
        if (cards.length === 0) return false;
        const last = cards[cards.length - 1];
        const text = last.innerText || '';
        return !text.includes('генерация...') && !text.includes('Выполняю:') && text.trim().length > 10;
      },
      { timeout: 45000 }
    );
    const asstText = await lastAssistant.innerText();
    assert.ok(!asstText.includes('Ошибка выполнения'), `Real prompt execution failed: ${asstText}`);
    const msgModelBadge = lastAssistant.locator('[data-testid="message-model-badge"]');
    assert.ok(await msgModelBadge.isVisible(), 'Assistant MessageCard must display model badge');
    console.log(`  ✓ Real E2E turn succeeded with model badge: '${await msgModelBadge.innerText()}'`);

    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'desktop_chat_verified_v2.png') });
    await deskCtx.close();

    // =========================================================================
    // 2. MOBILE (390x844): Header Actions, Files Master-Detail, Bottom Sheet Picker, Sidebar Touch
    // =========================================================================
    console.log('\n📱 Step 2: Mobile Viewport (390x844)...');
    const mobCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      isMobile: true,
      hasTouch: true
    });
    const mPage = await mobCtx.newPage();
    mPage.on('pageerror', (err) => errors.push(`MOBILE PAGE ERROR: ${err}`));
    mPage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`MOBILE CONSOLE ERROR: ${msg.text()}`);
    });

    await mPage.goto(`${BASE_URL}/?project=project-management`);
    await doLogin(mPage, login, password);
    await mPage.waitForLoadState('networkidle');

    // 2.1 Zero horizontal overflow
    const overflow = await mPage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth
    }));
    assert.ok(overflow.scrollWidth <= overflow.clientWidth, `Mobile horizontal overflow: ${JSON.stringify(overflow)}`);
    console.log(`  ✓ Mobile zero horizontal overflow (${overflow.scrollWidth}/${overflow.clientWidth}px)`);

    // 2.2 All mobile header buttons visible, touch-sized, and within 390px
    for (const tid of ['open-mobile-menu-btn', 'open-files-btn', 'toggle-terminal-btn', 'toggle-preview-btn', 'header-new-chat-btn']) {
      const el = mPage.locator(`[data-testid="${tid}"]`);
      assert.ok(await el.isVisible(), `Mobile header button ${tid} should be visible`);
      const box = await el.boundingBox();
      assert.ok(box && box.width >= 28 && box.height >= 28, `Mobile header button ${tid} squished: ${JSON.stringify(box)}`);
      assert.ok(box.x + box.width <= 390, `Mobile header button ${tid} overflows right edge: ${JSON.stringify(box)}`);
    }
    console.log('  ✓ All 5 mobile header actions visible & within 390px');

    // 2.3 Mobile Files & Git Modal Master-Detail Drilldown
    await mPage.locator('[data-testid="open-files-btn"]').click();
    const filesModal = mPage.locator('[data-testid="project-files-modal"]');
    await filesModal.waitFor({ state: 'visible', timeout: 8000 });
    const pkgBtn = filesModal.locator('button:has-text("package.json")').first();
    await pkgBtn.waitFor({ state: 'visible', timeout: 5000 });
    await pkgBtn.click();

    const backBtn = filesModal.locator('[data-testid="mobile-back-to-files-btn"]');
    await backBtn.waitFor({ state: 'visible', timeout: 5000 });
    const codePre = filesModal.locator('pre').first();
    await codePre.waitFor({ state: 'visible', timeout: 5000 });
    const preBox = await codePre.boundingBox();
    assert.ok(preBox && preBox.height >= 350, `Mobile code viewer squished: ${JSON.stringify(preBox)}`);
    console.log(`  ✓ Mobile Files master-detail drilldown OK (viewer height=${Math.round(preBox.height)}px)`);
    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'mobile_files_drilldown_v2.png') });

    await backBtn.click();
    await pkgBtn.waitFor({ state: 'visible', timeout: 3000 });
    await filesModal.locator('[data-testid="close-files-modal-btn"]').click();
    await filesModal.waitFor({ state: 'hidden', timeout: 3000 });

    // 2.4 Mobile Bottom Sheet Model Picker geometry & no Send collision
    const mEngineBtn = mPage.locator('[data-testid="engine-selector-btn"]');
    const mBtnBox = await mEngineBtn.boundingBox();
    const mSendBox = await mPage.locator('[data-testid="send-prompt-btn"]').boundingBox();
    assert.ok(
      mBtnBox && mSendBox && mBtnBox.x + mBtnBox.width < mSendBox.x,
      `Engine btn collides with Send btn on mobile: ${JSON.stringify(mBtnBox)} vs ${JSON.stringify(mSendBox)}`
    );

    await mEngineBtn.click();
    const mPopup = mPage.locator('[data-testid="engine-options-popup"]');
    await mPopup.waitFor({ state: 'visible', timeout: 5000 });
    const mPopBox = await mPopup.boundingBox();
    assert.ok(
      mPopBox && mPopBox.x >= 0 && mPopBox.x + mPopBox.width <= 390,
      `Mobile bottom sheet overflows width: ${JSON.stringify(mPopBox)}`
    );
    assert.ok(
      mPopBox.y >= 0 && mPopBox.y + mPopBox.height <= 844,
      `Mobile bottom sheet overflows height: ${JSON.stringify(mPopBox)}`
    );
    console.log(`  ✓ Mobile Bottom Sheet model picker geometry OK (${Math.round(mPopBox.width)}x${Math.round(mPopBox.height)}px)`);
    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'model_picker_mobile_v2.png') });

    // Verify select inside popup is visible (base branch mobile test compatibility)
    assert.ok(await mPopup.locator('select').first().isVisible(), 'select inside popup must be visible');
    await mPopup.locator('button[title="Закрыть"]').click();
    await mPopup.waitFor({ state: 'hidden', timeout: 3000 });

    // Verify zero console/page errors during normal desktop + mobile flows before intentional 400 guardrail test
    assert.equal(errors.length, 0, `Detected JS/Console errors:\n${errors.join('\n')}`);
    const pageErrorsOnly = [];
    mPage.on('pageerror', (err) => pageErrorsOnly.push(String(err)));

    // 2.5 Mobile Security Guardrail check (rm -rf / intentionally returns HTTP 400)
    await mPage.locator('textarea').fill('rm -rf /');
    await mPage.locator('button[title="Отправить (Enter)"]').click();
    await mPage.waitForSelector('text=Система безопасности заблокировала запрос', { timeout: 5000 });
    assert.equal(pageErrorsOnly.length, 0, `Page errors during guardrail test: ${pageErrorsOnly.join('\n')}`);
    console.log('  ✓ Mobile security guardrail banner verified');

    // 2.6 Mobile Sidebar Drawer scroll, touch conversation actions, and pinned telemetry
    await mPage.locator('[data-testid="open-mobile-menu-btn"]').click();
    await mPage.waitForTimeout(350);
    const scrollContainer = mPage.locator('[data-testid="sidebar-scrollable-content"]');
    const scrollProps = await scrollContainer.evaluate((el) => ({
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      overflowY: getComputedStyle(el).overflowY
    }));
    assert.ok(['auto', 'scroll'].includes(scrollProps.overflowY), `Unexpected overflowY: ${scrollProps.overflowY}`);
    assert.ok(scrollProps.scrollHeight > scrollProps.clientHeight, `Mobile sidebar must scroll: ${JSON.stringify(scrollProps)}`);

    const convActions = mPage.locator('[data-testid="conversation-actions"]').first();
    if ((await convActions.count()) > 0) {
      const opacity = await convActions.evaluate((el) => parseFloat(getComputedStyle(el).opacity));
      assert.ok(opacity >= 0.9, `Mobile conversation actions must be visible without hover, got opacity=${opacity}`);
      console.log(`  ✓ Mobile conversation rename/delete actions visible without hover (opacity=${opacity})`);
    }

    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'mobile_sidebar_v2.png') });
    await mobCtx.close();
  } finally {
    await browser.close();
  }

  console.log('\n🎉 ALL PLAYWRIGHT DESKTOP & MOBILE E2E TESTS PASSED WITH 0 CONSOLE ERRORS!\n');
}

run().catch((err) => {
  console.error('\n❌ Playwright Suite Failed:', err);
  process.exit(1);
});
