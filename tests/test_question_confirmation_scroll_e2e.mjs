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

async function findIdleConversationId(token) {
  const res = await fetch(`${BASE_URL}/api/conversations?limit=20`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const list = await res.json();
  const idle = (Array.isArray(list) ? list : list.conversations || []).find(
    (c) => !c.isRunning && c.status !== 'running'
  );
  assert.ok(idle, 'Must find an idle conversation for testing');
  return idle.id;
}

const MULTI_LONG_QUESTIONS_CONTENT = `Перед проектированием уточните, пожалуйста, три момента:

1. **Уровень доверия к гостевым серверам:** это ваши собственные/подконтрольные серверы (где нужно закрыть ручной запуск и доступ обычным пользователям/подрядчикам), или там есть чужие root-администраторы, от которых нужно гарантированно скрыть даже сам факт существования ваших AI-подписок?
2. **Права при подключении SSH:** на этапе первичной установки DevKit у SSH-пользователя обычно будет sudo/root (чтобы автоматически создать anx-devkit и включить ядерный systemd IPAddressDeny=any), или нужно обязательно поддерживать и беспривилегированную установку без sudo?
3. **Сеть текущего сервера:** текущий сервер сейчас ходит к AI напрямую со своего IP, или на нём есть локальный прокси/VPN-порт, в который наш remoteProxyGateway должен заворачивать исходящий трафик (как upstream-прокси)?`;

async function mockLongMultiQuestionConversation(page, convId) {
  await page.route(`**/api/conversations/${convId}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const resp = await route.fetch();
    const body = await resp.json();
    body.isRunning = false;
    body.status = 'idle';
    body.messages = [
      {
        id: 'u1',
        conversation_id: body.id,
        role: 'user',
        content: 'Спроектируй Anxdevkit для удалённых серверов',
        created_at: Date.now() - 5000,
        status: 'done'
      },
      {
        id: 'a1',
        conversation_id: body.id,
        role: 'assistant',
        content: MULTI_LONG_QUESTIONS_CONTENT,
        created_at: Date.now(),
        status: 'done',
        engine: 'gemini',
        model: 'Gemini 4 Neon (Medium)'
      }
    ];
    await route.fulfill({ response: resp, json: body });
  });
}

async function verifyViewport(browser, token, convId, { name, width, height, screenshotPath }) {
  console.log(`Testing Confirmation Scroll on ${name} (${width}x${height})...`);
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript((t) => {
    localStorage.setItem('pm_token', t);
    localStorage.setItem('pm_theme', 'light');
  }, token);

  const page = await context.newPage();
  await mockLongMultiQuestionConversation(page, convId);
  await page.goto(`${BASE_URL}/s/${convId}`, { waitUntil: 'networkidle' });

  const card = page.getByTestId('interactive-question-card').first();
  await card.waitFor({ state: 'visible', timeout: 10000 });

  const answerWithCustomText = async (text) => {
    const otherBtn = card.getByTestId('question-other-btn');
    if (await otherBtn.isVisible().catch(() => false)) {
      await otherBtn.click();
    }
    await card.getByTestId('wizard-custom-answer-input').fill(text);
  };

  // Answer Q1 with a long custom answer (matching user's screenshot!)
  await answerWithCustomText(
    'Это могут быть как и личные серверы, так и клиентские, суть такая, если клиент откажется от услуг, то ни при каких обстоятельствах он не смог продолжить работать с этим Anxdevkit (дадим такое название)'
  );
  const nextBtn1 = card.getByTestId('wizard-next-btn');
  const nextBox1 = await nextBtn1.boundingBox();
  assert.ok(nextBox1 && nextBox1.y + nextBox1.height <= height, `${name}: Next button on Q1 must be inside viewport`);
  await nextBtn1.click();

  // Answer Q2
  await answerWithCustomText('Поддерживать беспривилегированную установку');
  await card.getByTestId('wizard-next-btn').click();

  // Answer Q3
  await answerWithCustomText(
    'Сервер ходит напрямую, но на сервере есть уже проект с VPN, в котором уже есть прокси'
  );
  await card.getByTestId('wizard-next-btn').click();

  // Now on Confirmation Step ("Проверьте ответы")
  const confirmStep = card.getByTestId('wizard-confirmation-step');
  await confirmStep.waitFor({ state: 'visible', timeout: 5000 });

  const submitBtn = card.getByTestId('wizard-submit-answers-btn');
  const prevBtn = card.getByTestId('wizard-prev-btn');
  const listEl = card.getByTestId('wizard-confirmation-list');

  await submitBtn.waitFor({ state: 'visible', timeout: 5000 });
  const submitBox = await submitBtn.boundingBox();
  const prevBox = await prevBtn.boundingBox();
  const cardBox = await card.boundingBox();
  const listMetrics = await listEl.evaluate((el) => ({
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    overflowY: getComputedStyle(el).overflowY
  }));

  console.log(
    `   [${name}] card=(y=${Math.round(cardBox.y)}, h=${Math.round(cardBox.height)}), ` +
      `submitBtn=(y=${Math.round(submitBox.y)}, bottom=${Math.round(submitBox.y + submitBox.height)}/${height}, h=${Math.round(submitBox.height)}), ` +
      `list=(clientH=${listMetrics.clientHeight}, scrollH=${listMetrics.scrollHeight}, overflowY=${listMetrics.overflowY})`
  );

  // Critical geometric assertions
  assert.ok(submitBox, `${name}: Submit button must have a bounding box`);
  assert.ok(submitBox.height >= 28 && submitBox.width >= 100, `${name}: Submit button must not be squashed`);
  assert.ok(
    submitBox.y >= 0 && submitBox.y + submitBox.height <= height,
    `${name}: Submit button bottom (${submitBox.y + submitBox.height}) must fit within viewport height (${height})`
  );
  assert.ok(
    prevBox && prevBox.y + prevBox.height <= height,
    `${name}: Prev button must fit within viewport height`
  );
  assert.ok(
    listMetrics.overflowY === 'auto' || listMetrics.overflowY === 'scroll',
    `${name}: Confirmation list must have overflow-y: auto/scroll (got ${listMetrics.overflowY})`
  );
  assert.ok(listMetrics.clientHeight > 60, `${name}: Confirmation list must have usable height (got ${listMetrics.clientHeight})`);

  // Verify the list actually scrolls when content overflows
  if (listMetrics.scrollHeight > listMetrics.clientHeight) {
    const afterScrollTop = await listEl.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    });
    assert.ok(afterScrollTop > 0, `${name}: Confirmation list must be scrollable (scrollTop=${afterScrollTop})`);
    // Reset to top for screenshot
    await listEl.evaluate((el) => {
      el.scrollTop = 0;
    });
  }

  // Verify submit button is truly clickable (not occluded or outside viewport)
  await submitBtn.click({ trial: true });

  await page.screenshot({ path: screenshotPath });
  await context.close();
}

async function main() {
  const token = await loginApi();
  const convId = await findIdleConversationId(token);
  const browser = await launchChromium();

  try {
    await verifyViewport(browser, token, convId, {
      name: 'Mobile',
      width: 390,
      height: 844,
      screenshotPath: path.join(SCREENSHOTS_DIR, 'question_confirm_scroll_mobile.png')
    });

    await verifyViewport(browser, token, convId, {
      name: 'Desktop',
      width: 1280,
      height: 800,
      screenshotPath: path.join(SCREENSHOTS_DIR, 'question_confirm_scroll_desktop.png')
    });

    console.log('\n✅ ALL CONFIRMATION SCROLL & SUBMIT VISIBILITY CHECKS PASSED!');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
