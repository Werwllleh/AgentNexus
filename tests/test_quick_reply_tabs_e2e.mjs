import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launchChromium } from './playwrightHelper.mjs';
import {
  extractInteractiveQuestions,
  formatStructuredAnswers,
  parseStructuredAnswers
} from '../client/src/services/interactiveQuestions.ts';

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

function runUnitChecks() {
  console.log('\n[Unit] Checking extractInteractiveQuestions for confirmation questions...');
  const q1 = extractInteractiveQuestions('Обновим карточку плана, статус-бар и сводку.\n\nДелаем всё три пункта?');
  assert.equal(q1.length, 1);
  assert.deepEqual(q1[0].options.map((o) => o.title), ['Да', 'Нет']);

  const q2 = extractInteractiveQuestions('Переделать наш AgentPlanCard в этот минималистичный стиль?');
  assert.equal(q2.length, 1);
  assert.deepEqual(q2[0].options.map((o) => o.title), ['Да', 'Нет']);

  const q3 = extractInteractiveQuestions('Какой вариант делаем — А или Б?');
  assert.equal(q3.length, 1);
  assert.deepEqual(q3[0].options.map((o) => o.title), ['А', 'Б']);

  // Regression: Markdown headings "### Вариант 1. ..." + "Какой вариант тебе ближе?"
  const variantMsg = [
    '### Вариант 1. GitHub Actions self-hosted runner',
    '- Плюсы: уже встроен в проект.',
    '### Вариант 2. Tailscale + SSH на ПК',
    '- Плюсы: мгновенная отладка.',
    '### Вариант 3. Собственный лёгкий Build-Agent поверх нашего `bimmerforge-api`',
    '- Плюсы: не зависит от GitHub.',
    '',
    'Какой вариант тебе ближе? Если выберешь — подскажу точные шаги настройки.'
  ].join('\n');
  const qVariants = extractInteractiveQuestions(variantMsg);
  assert.equal(qVariants.length, 1, 'Must extract 1 question from variant headings message');
  assert.deepEqual(
    qVariants[0].options.map((o) => o.title),
    ['Вариант 1', 'Вариант 2', 'Вариант 3'],
    'Must extract Вариант 1..3 from Markdown headings'
  );
  assert.ok(qVariants[0].options[2].description?.includes('Build-Agent'));

  // Structured Q&A format & parse round-trip
  const formatted = formatStructuredAnswers(
    [
      { number: 1, question: 'Какое оформление использовать?', answer: 'Цвет логотипа #308d8f + фото' },
      { number: 2, question: 'Ссылка на политику?', answer: 'Ссылка тут - https://example.com/policy.pdf' }
    ],
    'Сделать аккуратно'
  );
  const parsed = parseStructuredAnswers(formatted);
  assert.ok(parsed);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].answer, 'Цвет логотипа #308d8f + фото');
  assert.equal(parsed.extraComment, 'Сделать аккуратно');
  assert.equal(parseStructuredAnswers('Обычное сообщение пользователя'), null);
  console.log('  ✓ All unit checks passed');
}

async function verifyViewport(browser, token, label, width, height) {
  console.log(`\n=== [${label}] Quick Reply Tabs Verification (${width}x${height}) ===`);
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
            id: 'mock-structured-qa-user',
            conversation_id: body.id,
            role: 'user',
            content: formatStructuredAnswers([
              {
                number: 1,
                question: 'Как перенести шаг «Количество остановок?» (в старом чате свободный ввод числа, в схеме V3 только кнопки)?',
                answer: 'Можно доработать схему V3, чтобы были табы-пресеты + текстовое поле'
              },
              {
                number: 2,
                question: 'Какое оформление использовать для версии V3?',
                answer: 'Цвет логотипа #308d8f + фото лифта'
              },
              {
                number: 3,
                question: 'Включать ли AI-ассистент и как оформить ссылку Политики ПДн?',
                answer: 'Ссылка на политику тут - https://example.com/policy.pdf'
              }
            ]),
            created_at: Date.now() - 5000,
            status: 'done'
          },
          {
            id: 'mock-confirm-q-msg',
            conversation_id: body.id,
            role: 'assistant',
            content:
              '### Вариант 1. GitHub Actions runner\nУже встроен в проект.\n\n' +
              '### Вариант 2. Tailscale + SSH\nБыстрая отладка напрямую.\n\n' +
              '### Вариант 3. Собственный Build-Agent\nНе зависит от GitHub и SSH.\n\n' +
              'Какой вариант тебе ближе? Если выберешь — подскажу точные шаги.',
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

  const tabs = page.getByTestId('quick-reply-tabs').last();
  await tabs.waitFor({ state: 'visible', timeout: 10000 });
  const tabsBox = await tabs.boundingBox();
  assert.ok(tabsBox && tabsBox.width >= 150 && tabsBox.height >= 28, `[${label}] quick-reply-tabs bad box: ${JSON.stringify(tabsBox)}`);

  // Verify structured Q&A user bubble rendered cleanly and NO "Ответы отправлены" clutter badge exists
  const qaCard = page.getByTestId('user-qa-answers-card').last();
  await qaCard.waitFor({ state: 'visible', timeout: 5000 });
  const qaBox = await qaCard.boundingBox();
  assert.ok(qaBox && qaBox.width >= 200 && qaBox.height >= 120, `[${label}] user-qa-answers-card bad box: ${JSON.stringify(qaBox)}`);
  const qaText = await qaCard.innerText();
  assert.ok(qaText.includes('Какое оформление использовать для версии V3?'), `[${label}] missing question text`);
  assert.ok(qaText.includes('Цвет логотипа #308d8f + фото лифта'), `[${label}] missing answer text`);
  assert.equal(await page.getByTestId('wizard-submitted-badge').count(), 0, `[${label}] redundant submitted badge should not render`);
  console.log(`  ✓ user-qa-answers-card visible (${qaBox.width.toFixed(1)}x${qaBox.height.toFixed(1)}px)`);

  // Ensure heavy wizard header ("Вопрос 1 из 1") is NOT rendered
  const wizardLabel = page.getByTestId('wizard-step-label');
  assert.equal(await wizardLabel.count(), 0, `[${label}] Should render compact tabs, not multi-step wizard!`);

  const optionBtns = tabs.getByTestId('interactive-option-btn');
  assert.equal(await optionBtns.count(), 3, `[${label}] Should show Вариант 1, 2, 3 buttons`);
  assert.ok((await optionBtns.nth(0).innerText()).includes('Вариант 1'));
  assert.ok((await optionBtns.nth(1).innerText()).includes('Вариант 2'));
  assert.ok((await optionBtns.nth(2).innerText()).includes('Вариант 3'));

  const customToggle = tabs.getByTestId('quick-reply-custom-toggle');
  assert.ok(await customToggle.isVisible(), `[${label}] Custom reply toggle must be visible`);

  const shotPath = path.join(SCREENSHOTS_DIR, `quick_reply_tabs_${label}.png`);
  await page.screenshot({ path: shotPath });
  console.log(`  ✓ Quick reply tabs rendered cleanly (${tabsBox.width.toFixed(1)}x${tabsBox.height.toFixed(1)}px) -> ${shotPath}`);

  const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
  assert.equal(hasOverflow, false, `[${label}] Horizontal overflow!`);
  assert.equal(consoleErrors.length, 0, `[${label}] Console errors: ${consoleErrors.join('; ')}`);

  await context.close();
}

async function main() {
  runUnitChecks();
  const token = await loginApi();
  const browser = await launchChromium();
  try {
    await verifyViewport(browser, token, 'desktop', 1280, 800);
    await verifyViewport(browser, token, 'mobile', 390, 844);
  } finally {
    await browser.close();
  }
  console.log('\n✅ ALL QUICK REPLY TABS E2E & VISUAL CHECKS PASSED!');
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
