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
  assert.equal(res.status, 200);
  const data = await res.json();
  return data.token;
}

async function verifyViewport(browser, token, label, width, height) {
  console.log(`\n=== [${label}] Multi-Question Wizard Verification (${width}x${height}) ===`);
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();

  const consoleErrors = [];
  page.on('pageerror', (err) => consoleErrors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.addInitScript((t) => {
    localStorage.setItem('pm_token', t);
    localStorage.setItem('nexus_theme', 'light');
  }, token);

  await page.route('**/api/conversations/*', async (route) => {
    if (route.request().method() === 'GET' && !route.request().url().includes('/queue')) {
      const response = await route.fetch();
      const body = await response.json();
      if (body && body.id) {
        body.isRunning = false;
        body.status = 'idle';
        body.messages = [
          ...(body.messages || []),
          {
            id: 'mock-multi-q-msg',
            conversation_id: body.id,
            role: 'assistant',
            content:
              'Вопросы для согласования перед запуском:\n\n' +
              '1. **Перенос:** Переносим V3-чат на боевой сервер по показанному плану?\n' +
              '2. **Почта:** Кому уходят заявки с нового чата?\n' +
              '3. **Скрипты:** Что из стороннего кода перенести в блок «Другие скрипты»?',
            created_at: Date.now(),
            status: 'done',
            model: 'Orchestrator (Neon)'
          }
        ];
      }
      await route.fulfill({
        status: response.status(),
        headers: response.headers(),
        body: JSON.stringify(body)
      });
      return;
    }
    await route.continue();
  });

  await page.goto(`${BASE_URL}/?project=vpn`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);

  if (width < 768) {
    const mobileInbox = page.getByTestId('mobile-sessions-inbox');
    if (await mobileInbox.isVisible({ timeout: 3000 }).catch(() => false)) {
      const inboxItem = mobileInbox.locator("[data-testid^='inbox-session-item-']").first();
      if (await inboxItem.isVisible({ timeout: 4000 }).catch(() => false)) {
        await inboxItem.click();
        await page.waitForTimeout(700);
      }
    }
  }

  const card = page.getByTestId('interactive-question-card').last();
  await card.waitFor({ state: 'visible', timeout: 10000 });

  // Verify named pill tabs exist
  const tab0 = card.getByTestId('wizard-step-dot-0');
  const tab1 = card.getByTestId('wizard-step-dot-1');
  const tab2 = card.getByTestId('wizard-step-dot-2');
  const tabConfirm = card.getByTestId('wizard-step-dot-confirm');
  assert.ok((await tab0.innerText()).includes('Перенос'), 'Tab 0 should show Перенос');
  assert.ok((await tab1.innerText()).includes('Почта'), 'Tab 1 should show Почта');
  assert.ok((await tab2.innerText()).includes('Скрипты'), 'Tab 2 should show Скрипты');
  assert.ok((await tabConfirm.innerText()).includes('Проверить'), 'Confirm tab should show Проверить');

  // Answer all 3 steps and reach "Проверьте ответы"
  await card.getByTestId('wizard-custom-answer-input').fill('Да, переносить');
  await card.getByTestId('wizard-next-btn').click();
  await card.getByTestId('wizard-custom-answer-input').fill('Пока оставляй как есть');
  await card.getByTestId('wizard-next-btn').click();
  await card.getByTestId('wizard-custom-answer-input').fill('Botfaqtor и чистильщик');
  await card.getByTestId('wizard-next-btn').click();

  const confirmStep = card.getByTestId('wizard-confirmation-step');
  await confirmStep.waitFor({ state: 'visible', timeout: 5000 });
  const cBox = await confirmStep.boundingBox();
  assert.ok(cBox && cBox.width >= 260 && cBox.height >= 160, `[${label}] confirm step bad box: ${JSON.stringify(cBox)}`);
  assert.ok((await card.getByTestId('wizard-step-label').innerText()).includes('проверка'));

  const shotPath = path.join(SCREENSHOTS_DIR, `multi_wizard_confirm_${label}.png`);
  await page.screenshot({ path: shotPath });
  console.log(`  ✓ Named pill tabs + "Проверьте ответы" rendered cleanly (${cBox.width.toFixed(1)}x${cBox.height.toFixed(1)}px) -> ${shotPath}`);

  const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
  assert.equal(hasOverflow, false, `[${label}] Horizontal overflow!`);
  assert.equal(consoleErrors.length, 0, `[${label}] Console errors: ${consoleErrors.join('; ')}`);

  await context.close();
}

async function main() {
  const token = await loginApi();
  const browser = await launchChromium();
  try {
    await verifyViewport(browser, token, 'desktop', 1280, 800);
    await verifyViewport(browser, token, 'mobile', 390, 844);
  } finally {
    await browser.close();
  }
  console.log('\n✅ ALL MULTI-QUESTION WIZARD E2E & VISUAL CHECKS PASSED!');
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
