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

const QUOTA_ERROR_TEXT =
  '⚠️ Ошибка выполнения (код 3):\n' +
  'error: Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1h38m31s.\n' +
  'AGY_ERROR: {"short_error":"RESOURCE_EXHAUSTED (code 429): Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1h38m31s.","status":"RESOURCE_EXHAUSTED","error_code":429,"code_kind":"http","retryable":true,"error_id":"7760bf37-6b26-471d-b0e8-f738643f05b5-1037"}';

const PARTIAL_EXEC_ERROR_TEXT =
  'Я начал анализ структуры проекта и проверил конфигурацию.\n\n' +
  '⚠️ **Ошибка выполнения**: spawn claude ENOENT';

const AUTH_ERROR_TEXT =
  '⚠️ **[Claude Code]**: Your account is on hold. Visit claude.ai/restricted';

const NORMAL_REPORT_TEXT =
  'Сделано структурированное отображение ошибок.\n\n' +
  '### Что реализовано\n' +
  '- Разбирает (`⚠️ Ошибка выполнения (код N)`, `⚠️ **Ошибка выполнения**`, `⚠️ **[Engine]**:`, `AGY_ERROR: {...}`)\n\n' +
  '### Проверка\n' +
  '- Клиент собран успешно.';

async function setupConversationRoute(page, convId) {
  await page.route('**/api/conversations/*', async (route) => {
    const url = route.request().url();
    if (
      route.request().method() === 'GET' &&
      !url.includes('/queue') &&
      !url.includes('/context')
    ) {
      const response = await route.fetch();
      const body = await response.json();
      if (body && body.id) {
        body.isRunning = false;
        body.status = 'idle';
        body.messages = [
          {
            id: 'err-u1',
            conversation_id: body.id,
            role: 'user',
            content: 'Перезапусти gemini-hub',
            created_at: Date.now() - 120000
          },
          {
            id: 'err-a1',
            conversation_id: body.id,
            role: 'assistant',
            content: QUOTA_ERROR_TEXT,
            status: 'error',
            engine: 'gemini',
            model: 'Orchestrator (Neon)',
            created_at: Date.now() - 110000
          },
          {
            id: 'err-u2',
            conversation_id: body.id,
            role: 'user',
            content: 'Проверь конфигурацию проекта',
            created_at: Date.now() - 90000
          },
          {
            id: 'err-a2',
            conversation_id: body.id,
            role: 'assistant',
            content: PARTIAL_EXEC_ERROR_TEXT,
            status: 'error',
            engine: 'claude',
            model: 'Claude Sonnet',
            created_at: Date.now() - 80000
          },
          {
            id: 'err-u3',
            conversation_id: body.id,
            role: 'user',
            content: 'Запусти Claude Code',
            created_at: Date.now() - 50000
          },
          {
            id: 'err-a3',
            conversation_id: body.id,
            role: 'assistant',
            content: AUTH_ERROR_TEXT,
            status: 'error',
            engine: 'claude',
            model: 'Claude Code',
            created_at: Date.now() - 40000
          },
          {
            id: 'err-u4',
            conversation_id: body.id,
            role: 'user',
            content: 'Покажи отчёт о проверке',
            created_at: Date.now() - 30000
          },
          {
            id: 'err-a4',
            conversation_id: body.id,
            role: 'assistant',
            content: NORMAL_REPORT_TEXT,
            status: 'done',
            engine: 'gemini',
            model: 'Orchestrator (Neon)',
            created_at: Date.now() - 20000
          }
        ];
      }
      await route.fulfill({
        status: response.status(),
        contentType: 'application/json',
        body: JSON.stringify(body)
      });
      return;
    }
    await route.continue();
  });
}

async function assertCardsGeometry(page, label) {
  const cards = page.locator('[data-testid="execution-error-card"]');
  const count = await cards.count();
  assert.equal(count, 3, `[${label}] Expected 3 execution-error-card elements, got ${count}`);

  for (let i = 0; i < count; i += 1) {
    const card = cards.nth(i);
    assert.equal(await card.isVisible(), true, `[${label}] Card #${i} must be visible`);
    const box = await card.boundingBox();
    assert.ok(box && box.height > 60 && box.width > 200, `[${label}] Card #${i} box invalid: ${JSON.stringify(box)}`);
  }

  // Card 0: Quota error
  const quotaCard = cards.nth(0);
  assert.equal(await quotaCard.getAttribute('data-error-kind'), 'quota');
  const quotaTitle = await quotaCard.locator('[data-testid="execution-error-title"]').innerText();
  assert.ok(quotaTitle.includes('Лимит запросов исчерпан'), `[${label}] Unexpected quota title: ${quotaTitle}`);

  const resetPill = quotaCard.locator('[data-testid="execution-error-reset-pill"]');
  assert.equal(await resetPill.isVisible(), true, `[${label}] Reset pill must be visible`);
  const resetText = await resetPill.innerText();
  assert.ok(resetText.includes('1 ч 38 мин'), `[${label}] Unexpected reset pill text: ${resetText}`);

  const visibleCardText = await quotaCard.innerText();
  assert.ok(!visibleCardText.includes('AGY_ERROR'), `[${label}] Raw AGY_ERROR must be hidden before expanding details`);

  // Card 1: Partial text + general execution error
  const execCard = cards.nth(1);
  assert.equal(await execCard.getAttribute('data-error-kind'), 'execution');
  const partialAssistantCard = page.locator('[data-testid="assistant-card"]').nth(1);
  const partialContent = partialAssistantCard.locator('[data-testid="message-result-content"]');
  assert.equal(await partialContent.count(), 1, `[${label}] Expected 1 leading markdown block for partial error`);
  const partialText = await partialContent.first().innerText();
  assert.ok(partialText.includes('Я начал анализ структуры проекта'), `[${label}] Leading text missing`);

  // Card 2: Auth / restricted error
  const authCard = cards.nth(2);
  assert.equal(await authCard.getAttribute('data-error-kind'), 'auth');
  const authTitle = await authCard.locator('[data-testid="execution-error-title"]').innerText();
  assert.ok(authTitle.includes('Доступ к аккаунту ограничен'), `[${label}] Unexpected auth title: ${authTitle}`);

  // Card 3 (normal done report citing error markers inline): must NOT render ExecutionErrorCard
  const normalReportCard = page.locator('[data-testid="assistant-card"]').nth(3);
  assert.equal(
    await normalReportCard.locator('[data-testid="execution-error-card"]').count(),
    0,
    `[${label}] Normal status=done report must not render ExecutionErrorCard`
  );
  const normalReportBody = await normalReportCard.locator('[data-testid="message-result-content"]').innerText();
  assert.ok(
    normalReportBody.includes('Сделано структурированное отображение ошибок') &&
      normalReportBody.includes('Клиент собран успешно'),
    `[${label}] Normal report markdown content missing or truncated`
  );

  // No horizontal overflow
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth
  }));
  assert.ok(
    overflow.scrollWidth <= overflow.clientWidth + 2,
    `[${label}] Horizontal overflow detected: ${overflow.scrollWidth} > ${overflow.clientWidth}`
  );
}

async function openFirstConversation(page, isMobile) {
  await page.goto(`${BASE_URL}/?project=project-management`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);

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
    const alreadyVisible = await page.locator('[data-testid="execution-error-card"]').first().isVisible().catch(() => false);
    if (!alreadyVisible) {
      const convItems = page.locator('[data-testid="conversation-item"]');
      const count = await convItems.count();
      if (count > 0) {
        await convItems.first().click();
      }
    }
  }

  await page.locator('[data-testid="execution-error-card"]').first().waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForTimeout(300);
}

async function run() {
  const token = await loginApi();
  const browser = await launchChromium();
  const allErrors = [];

  try {
    // 1. Desktop Light (1280x800)
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      page.on('pageerror', (e) => allErrors.push(`desktop-light pageerror: ${e}`));
      page.on('console', (m) => {
        if (m.type() === 'error') allErrors.push(`desktop-light console.error: ${m.text()}`);
      });

      await page.addInitScript((t) => {
        localStorage.setItem('pm_token', t);
        localStorage.setItem('pm_theme', 'light');
      }, token);

      await setupConversationRoute(page);
      await openFirstConversation(page, false);
      await assertCardsGeometry(page, 'Desktop Light');

      const quotaCard = page.locator('[data-testid="execution-error-card"]').nth(0);
      await quotaCard.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'error_card_desktop_light.png')
      });

      // Expand technical details
      const detailsToggle = quotaCard.locator('[data-testid="execution-error-details-toggle"]');
      await detailsToggle.click();
      const detailsBox = quotaCard.locator('[data-testid="execution-error-details"]');
      await detailsBox.waitFor({ state: 'visible', timeout: 5000 });
      const detailsText = await detailsBox.innerText();
      assert.ok(detailsText.includes('7760bf37-6b26-471d-b0e8-f738643f05b5-1037'), 'Details must show error_id');
      assert.ok(detailsText.includes('RESOURCE_EXHAUSTED'), 'Details must show RESOURCE_EXHAUSTED');
      assert.ok(detailsText.includes('Код выхода: 3'), 'Details must show exit code 3');
      const detRect = await detailsBox.boundingBox();
      assert.ok(detRect && detRect.height > 80, 'Expanded details box height must be > 80');
      await detailsBox.scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'error_card_desktop_expanded.png')
      });

      // Click "Переключить аккаунт" -> opens admin accounts tab
      const switchBtn = quotaCard.locator('[data-testid="execution-error-switch-account-btn"]');
      if (await switchBtn.isVisible().catch(() => false)) {
        await switchBtn.click();
        await page.waitForTimeout(500);
        const accountsHeading = page.locator('text=Аккаунты').first();
        assert.equal(await accountsHeading.isVisible(), true, 'Clicking switch account must open Accounts view');
      }

      await context.close();
      console.log('✓ Desktop Light passed');
    }

    // 2. Desktop Dark (1280x800)
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      page.on('pageerror', (e) => allErrors.push(`desktop-dark pageerror: ${e}`));
      page.on('console', (m) => {
        if (m.type() === 'error') allErrors.push(`desktop-dark console.error: ${m.text()}`);
      });

      await page.addInitScript((t) => {
        localStorage.setItem('pm_token', t);
        localStorage.setItem('pm_theme', 'dark');
      }, token);

      await setupConversationRoute(page);
      await openFirstConversation(page, false);
      const isDarkActive = await page.evaluate(() => document.documentElement.classList.contains('dark'));
      assert.equal(isDarkActive, true, 'Desktop Dark must apply html.dark class');
      await assertCardsGeometry(page, 'Desktop Dark');

      await page.locator('[data-testid="execution-error-card"]').nth(0).scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'error_card_desktop_dark.png')
      });

      await context.close();
      console.log('✓ Desktop Dark passed');
    }

    // 3. Mobile Light (390x844)
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      page.on('pageerror', (e) => allErrors.push(`mobile-light pageerror: ${e}`));
      page.on('console', (m) => {
        if (m.type() === 'error') allErrors.push(`mobile-light console.error: ${m.text()}`);
      });

      await page.addInitScript((t) => {
        localStorage.setItem('pm_token', t);
        localStorage.setItem('pm_theme', 'light');
      }, token);

      await setupConversationRoute(page);
      await openFirstConversation(page, true);
      await assertCardsGeometry(page, 'Mobile Light');

      await page.locator('[data-testid="execution-error-card"]').nth(0).scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'error_card_mobile_light.png')
      });

      await context.close();
      console.log('✓ Mobile Light passed');
    }

    assert.equal(allErrors.length, 0, `Unexpected console/page errors:\n${allErrors.join('\n')}`);
    console.log('\nALL EXECUTION ERROR CARD E2E CHECKS PASSED!');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('E2E Test Failed:', err);
  process.exit(1);
});
