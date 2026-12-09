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

const SAMPLE_MSG = `Есть 3 чистых варианта, как развести эти уровни:

1. **Вариант 1 (рекомендую) — вынести «Последние» на уровень выбора проектов:**
   - На Mobile и Desktop список проектов скрывается, когда открыты «Последние».
2. **Вариант 2 — отдельная вкладка в верхней шапке (\`TopBar\`):**
   - В шапке появится глобальная лента рядом с «Проекты».
3. **Вариант 3 — оставить вкладку на месте, но снимать фокус с проекта:**
   - Переименовать в «Все проекты» и убирать подсветку выбранного проекта.

Какой вариант вам ближе (1, 2 или 3)?`;

async function findIdleConversationId(token) {
  const res = await fetch(`${BASE_URL}/api/conversations?limit=20`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const list = await res.json();
  const idle = (Array.isArray(list) ? list : list.conversations || []).find((c) => !c.isRunning && c.status !== 'running');
  assert.ok(idle, 'Must find an idle conversation for testing');
  return idle.id;
}

async function mockConversation(page, convId) {
  await page.route(`**/api/conversations/${convId}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const resp = await route.fetch();
    const body = await resp.json();
    body.isRunning = false;
    body.status = 'idle';
    body.messages = [
      { id: 'u1', conversation_id: body.id, role: 'user', content: 'Как лучше оформить вкладку?', created_at: Date.now() - 5000, status: 'done' },
      { id: 'a1', conversation_id: body.id, role: 'assistant', content: SAMPLE_MSG, created_at: Date.now(), status: 'done', engine: 'gemini', model: 'Gemini 4 Neon (Medium)' }
    ];
    await route.fulfill({ response: resp, json: body });
  });
}

async function main() {
  const token = await loginApi();
  const convId = await findIdleConversationId(token);
  const browser = await launchChromium();

  try {
    // 1. Desktop Light (1280x800)
    console.log('1. Testing Question Dock on Desktop Light (1280x800)...');
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await context.addInitScript((t) => {
        localStorage.setItem('pm_token', t);
        localStorage.setItem('pm_theme', 'light');
      }, token);
      const page = await context.newPage();
      await mockConversation(page, convId);
      await page.goto(`${BASE_URL}/s/${convId}`, { waitUntil: 'networkidle' });
      await page.getByTestId('interactive-question-card').first().waitFor({ state: 'visible', timeout: 10000 });

      // Exactly 1 card on page and it must be docked above composer
      const cards = page.getByTestId('interactive-question-card');
      assert.equal(await cards.count(), 1, 'Must render exactly 1 question card (no duplicate inline + dock)');
      const card = cards.first();
      assert.equal(await card.getAttribute('data-variant'), 'dock', 'Card must have data-variant="dock"');

      const cardBox = await card.boundingBox();
      const inputBox = await page.getByTestId('prompt-textarea').boundingBox();
      assert.ok(cardBox && inputBox, 'Both dock card and prompt textarea must have bounding boxes');
      assert.ok(cardBox.y + cardBox.height <= inputBox.y + 8, 'Question dock must sit directly above prompt composer');

      // Check composer placeholder updated
      const placeholder = await page.getByTestId('prompt-textarea').getAttribute('data-placeholder');
      assert.ok(placeholder?.includes('Ответьте на вопрос агента выше'), `Unexpected placeholder: ${placeholder}`);

      // Check 3 options with rich descriptions and no raw markdown
      const options = card.getByTestId('interactive-option-btn');
      assert.equal(await options.count(), 3, 'Must render 3 option cards');
      const opt1Text = (await options.nth(0).textContent()) || '';
      assert.ok(opt1Text.includes('Рекомендуется'), 'Option 1 must show Рекомендуется badge');
      assert.ok(opt1Text.includes('список проектов скрывается'), 'Option 1 must include sub-bullet explanation');

      // Test keyboard shortcut '1' selects option 1, 'n' opens note input
      await page.keyboard.press('1');
      assert.equal(await options.nth(0).getAttribute('data-selected'), 'true', 'Pressing 1 must select option 1');
      await page.keyboard.press('n');
      await page.getByTestId('question-note-input').waitFor({ state: 'visible', timeout: 3000 });

      // Check meta buttons
      await page.getByTestId('question-rethink-btn').waitFor({ state: 'visible' });
      await page.getByTestId('question-later-btn').waitFor({ state: 'visible' });

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'question_dock_desktop_light.png'),
        fullPage: false
      });

      // Test collapse ("Спросить позже") and re-expand
      await page.getByTestId('question-later-btn').click();
      assert.equal(await options.count(), 0, 'Options must hide when collapsed');
      await page.getByTestId('question-collapse-btn').click();
      assert.equal(await options.count(), 3, 'Options must reappear when expanded');

      await context.close();
      console.log('   ✓ Desktop Light Question Dock OK');
    }

    // 2. Desktop Dark (1280x800)
    console.log('2. Testing Question Dock on Desktop Dark (1280x800)...');
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await context.addInitScript((t) => {
        localStorage.setItem('pm_token', t);
        localStorage.setItem('pm_theme', 'dark');
      }, token);
      const page = await context.newPage();
      await mockConversation(page, convId);
      await page.goto(`${BASE_URL}/s/${convId}`, { waitUntil: 'networkidle' });
      await page.getByTestId('interactive-question-card').first().waitFor({ state: 'visible', timeout: 10000 });

      const card = page.getByTestId('interactive-question-card').first();
      await card.waitFor({ state: 'visible', timeout: 10000 });
      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'question_dock_desktop_dark.png'),
        fullPage: false
      });
      await context.close();
      console.log('   ✓ Desktop Dark Question Dock OK');
    }

    // 3. Mobile Light (390x844)
    console.log('3. Testing Question Dock on Mobile (390x844)...');
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await context.addInitScript((t) => {
        localStorage.setItem('pm_token', t);
        localStorage.setItem('pm_theme', 'light');
      }, token);
      const page = await context.newPage();
      await mockConversation(page, convId);
      await page.goto(`${BASE_URL}/s/${convId}`, { waitUntil: 'networkidle' });
      await page.getByTestId('interactive-question-card').first().waitFor({ state: 'visible', timeout: 10000 });

      const card = page.getByTestId('interactive-question-card').first();
      await card.waitFor({ state: 'visible', timeout: 10000 });
      const box = await card.boundingBox();
      assert.ok(box && box.width >= 300 && box.width <= 390, `Mobile card width invalid: ${box?.width}`);

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 2, `Mobile horizontal overflow: ${overflow}px`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'question_dock_mobile_light.png'),
        fullPage: false
      });
      await context.close();
      console.log(`   ✓ Mobile Question Dock OK (width=${Math.round(box.width)}px, overflow=${overflow}px)`);
    }

    console.log('\n✅ ALL QUESTION DOCK E2E & VISUAL CHECKS PASSED!');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
