import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launchChromium } from './playwrightHelper.mjs';
import { computeSessionContext, formatTokensRu } from '../client/src/services/sessionContext.ts';
import { AGENT_WORKING_JOKES, pickNextJokeIndex } from '../client/src/services/agentHumor.ts';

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
    const k = t.slice(0, idx).trim();
    const v = t.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    map[k] = v;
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
  assert.ok(data.token, 'Login API must return JWT token');
  return data.token;
}

function runUnitChecks() {
  console.log('\n[Unit] Checking sessionContext & agentHumor helpers...');
  assert.equal(formatTokensRu(0), '0');
  assert.equal(formatTokensRu(253000), '253 тыс.');
  assert.equal(formatTokensRu(1_000_000), '1,0 млн');
  assert.equal(formatTokensRu(1500), '1,5 тыс.');

  const ctx = computeSessionContext(
    {
      id: 'c1',
      project_id: 'project-management',
      title: 'Test',
      created_at: Date.now(),
      updated_at: Date.now(),
      status: 'idle',
      context_tokens: 240_000,
      messages: [{ id: 'm1', conversation_id: 'c1', role: 'user', content: 'hi', created_at: Date.now(), status: 'done' }]
    },
    'gemini',
    'auto',
    false
  );
  assert.equal(ctx.percent, 24);
  assert.equal(ctx.maxTokens, 1_000_000);
  assert.equal(ctx.tone, 'ok');
  assert.equal(ctx.isExact, true);

  const claudeHigh = computeSessionContext(
    {
      id: 'c2',
      project_id: 'project-management',
      title: 'Test',
      created_at: Date.now(),
      updated_at: Date.now(),
      status: 'idle',
      context_tokens: 180_000,
      messages: []
    },
    'claude',
    'sonnet',
    false
  );
  assert.equal(claudeHigh.percent, 90);
  assert.equal(claudeHigh.tone, 'danger');

  assert.ok(AGENT_WORKING_JOKES.length >= 20, 'Should have rich joke list');
  assert.ok(AGENT_WORKING_JOKES.includes('Открываю заметки, забываю зачем открыл'));
  const nextIdx = pickNextJokeIndex(0);
  assert.notEqual(nextIdx, 0, 'pickNextJokeIndex should advance to a different joke');
  console.log('  ✓ All unit checks passed');
}

async function verifyViewport(browser, token, label, width, height) {
  console.log(`\n=== [${label}] Playwright Visual Verification (${width}x${height}) ===`);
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

  // Intercept conversation GET to simulate a live running turn + 24% context usage so we can visually verify BOTH features!
  await page.route('**/api/conversations/*', async (route) => {
    if (route.request().method() === 'GET' && !route.request().url().includes('/queue')) {
      const response = await route.fetch();
      const body = await response.json();
      if (body && body.id) {
        const now = Date.now();
        body.isRunning = true;
        body.status = 'running';
        body.context_tokens = 240_000;
        body.messages = [
          ...(body.messages || []),
          {
            id: 'mock-streaming-asst',
            conversation_id: body.id,
            role: 'assistant',
            content: '',
            created_at: now - 42_000,
            status: 'streaming',
            steps: [
              {
                id: 'mock-step-0',
                stepIndex: 1,
                stepType: 'tool',
                toolName: 'update_steps',
                toolParams: {
                  steps: [
                    { title: 'Прочитать тексты и структуру проекта', status: 'done' },
                    { title: 'Обновить UI плана и статус-бара', status: 'in_progress' },
                    { title: 'Проверить Desktop и Mobile в Playwright', status: 'pending' }
                  ]
                },
                status: 'done',
                durationSeconds: 0.4
              },
              {
                id: 'mock-step-1',
                stepIndex: 2,
                stepType: 'tool',
                toolName: 'edit_file',
                toolParams: { Path: '/home/alex/apps/project-management/client/src/components/AgentPlanCard.tsx' },
                status: 'done',
                durationSeconds: 1.2
              },
              {
                id: 'mock-step-2',
                stepIndex: 3,
                stepType: 'tool',
                toolName: 'read_file',
                toolParams: { Path: '/home/alex/apps/project-management/client/src/components/PromptInput.tsx' },
                status: 'done',
                durationSeconds: 0.5
              },
              {
                id: 'mock-step-3',
                stepIndex: 4,
                stepType: 'tool',
                toolName: 'run_command',
                toolParams: { toolSummary: 'Прогон финальных тестов' },
                toolOutput: 'Command exited with code 0',
                status: 'active',
                durationSeconds: 12.0
              }
            ]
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
  await page.waitForTimeout(800);

  // Navigate into a project/chat view where PromptInput is rendered
  const ctxBtn = page.getByTestId('session-context-btn').first();
  if (width < 768) {
    const mobileInbox = page.getByTestId('mobile-sessions-inbox');
    if (await mobileInbox.isVisible({ timeout: 3000 }).catch(() => false)) {
      const inboxItem = mobileInbox.locator("[data-testid^='inbox-session-item-']").first();
      if (await inboxItem.isVisible({ timeout: 4000 }).catch(() => false)) {
        await inboxItem.click();
        await page.waitForTimeout(800);
      } else {
        const fab = page.getByTestId('inbox-fab-new-session');
        if (await fab.isVisible().catch(() => false)) {
          await fab.click();
          await page.waitForTimeout(800);
        }
      }
    }
  }
  if (!(await ctxBtn.isVisible().catch(() => false))) {
    const projCard = page.locator("[data-testid^='select-project-']").first();
    if (await projCard.isVisible().catch(() => false)) {
      await projCard.click();
      await page.waitForTimeout(800);
    }
  }

  await ctxBtn.waitFor({ state: 'visible', timeout: 10000 });
  const btnBox = await ctxBtn.boundingBox();
  assert.ok(btnBox, `[${label}] session-context-btn has no boundingBox`);
  assert.ok(btnBox.width >= 46 && btnBox.height >= 32, `[${label}] session-context-btn too small: ${JSON.stringify(btnBox)}`);
  assert.ok(btnBox.x >= 0 && btnBox.x + btnBox.width <= width + 1, `[${label}] button clipped: ${JSON.stringify(btnBox)}`);
  console.log(`  ✓ session-context-btn visible (${btnBox.width.toFixed(1)}x${btnBox.height.toFixed(1)}px): "${(await ctxBtn.innerText()).trim()}"`);

  // Verify animated sparkle orb is visible with active CSS animations
  const orbEl = page.getByTestId('agent-running-sparkle-orb').first();
  await orbEl.waitFor({ state: 'visible', timeout: 5000 });
  const orbBox = await orbEl.boundingBox();
  assert.ok(orbBox && orbBox.width >= 24 && orbBox.height >= 24, `[${label}] sparkle orb too small: ${JSON.stringify(orbBox)}`);
  const animCount = await orbEl.evaluate((el) => el.getAnimations({ subtree: true }).length);
  assert.ok(animCount >= 3, `[${label}] Expected >=3 active CSS animations on sparkle orb, got ${animCount}`);
  console.log(`  ✓ agent-running-sparkle-orb visible (${orbBox.width.toFixed(1)}x${orbBox.height.toFixed(1)}px, ${animCount} active animations)`);

  // Verify live running joke status bar is visible and non-crushed
  const jokeEl = page.getByTestId('agent-running-joke').first();
  await jokeEl.waitFor({ state: 'visible', timeout: 5000 });
  const jbox = await jokeEl.boundingBox();
  assert.ok(jbox && jbox.width > 40 && jbox.height >= 14, `[${label}] joke bar crushed: ${JSON.stringify(jbox)}`);
  const jokeText = (await jokeEl.innerText()).trim();
  assert.ok(AGENT_WORKING_JOKES.includes(jokeText), `[${label}] unexpected joke text: "${jokeText}"`);
  console.log(`  ✓ agent-running-joke visible (${jbox.width.toFixed(1)}x${jbox.height.toFixed(1)}px): "${jokeText}"`);

  // Click to open popover
  await ctxBtn.click();
  const popover = page.getByTestId('session-context-popover');
  await popover.waitFor({ state: 'visible', timeout: 5000 });
  const popBox = await popover.boundingBox();
  assert.ok(popBox, `[${label}] session-context-popover has no boundingBox`);
  assert.ok(popBox.width >= 240 && popBox.height >= 140, `[${label}] popover too small: ${JSON.stringify(popBox)}`);
  assert.ok(popBox.x >= -1 && popBox.x + popBox.width <= width + 1, `[${label}] popover overflows horizontally: ${JSON.stringify(popBox)} vs vw=${width}`);
  assert.ok(popBox.y >= 0, `[${label}] popover clipped at top: ${JSON.stringify(popBox)}`);

  const popText = await popover.innerText();
  assert.ok(popText.includes('Контекст сессии'), `[${label}] missing title in popover`);
  assert.ok(popText.includes('токенов'), `[${label}] missing token count in popover`);
  const tokensEl = page.getByTestId('session-context-tokens');
  assert.ok(await tokensEl.isVisible(), `[${label}] session-context-tokens not visible`);
  const newBtn = page.getByTestId('context-new-session-btn');
  assert.ok(await newBtn.isVisible(), `[${label}] context-new-session-btn not visible`);
  const compactBtn = page.getByTestId('context-compact-btn');
  assert.ok(await compactBtn.isVisible(), `[${label}] context-compact-btn not visible`);
  const compactBox = await compactBtn.boundingBox();
  assert.ok(compactBox && compactBox.width >= 90 && compactBox.height >= 26, `[${label}] compact btn bad box: ${JSON.stringify(compactBox)}`);
  console.log(`  ✓ session-context-popover visible (${popBox.width.toFixed(1)}x${popBox.height.toFixed(1)}px): "${(await tokensEl.innerText()).trim()}" (+ Новая сессия + Сжать контекст)`);

  const shotPath = path.join(SCREENSHOTS_DIR, `session_context_${label}.png`);
  await page.screenshot({ path: shotPath });
  console.log(`  ✓ Screenshot saved: ${shotPath}`);

  // Close popover via Escape
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  assert.equal(await popover.isVisible(), false, `[${label}] popover did not close on Escape`);
  console.log('  ✓ Popover closed cleanly on Escape');

  // Check zero horizontal overflow
  const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
  assert.equal(hasOverflow, false, `[${label}] Horizontal document overflow detected!`);
  console.log('  ✓ Zero horizontal overflow');

  assert.equal(consoleErrors.length, 0, `[${label}] Console/Page errors: ${consoleErrors.join('; ')}`);
  console.log('  ✓ Zero console/page errors');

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
  console.log('\n✅ ALL PLAYWRIGHT VISUAL & UNIT CHECKS PASSED!');
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
