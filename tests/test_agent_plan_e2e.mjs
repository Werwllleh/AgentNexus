import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { launchChromium } from './playwrightHelper.mjs';
import { extractAgentPlan } from '../client/src/services/agentPlan.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BASE_URL = 'http://127.0.0.1:3050';
const ENV_FILE = path.resolve(__dirname, '../.env');
const DB_FILE = path.resolve(__dirname, '../server/data/pm.db');
const SCREENSHOTS_DIR = path.resolve(__dirname, 'screenshots');
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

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

function runUnitTests() {
  assert.equal(extractAgentPlan(undefined), null);
  assert.equal(extractAgentPlan([]), null);
  assert.equal(
    extractAgentPlan([{ id: '1', stepIndex: 1, stepType: 'tool', toolName: 'read_file', toolParams: {}, status: 'done' }]),
    null
  );

  // Sequential update_steps — must pick the latest (highest stepIndex)
  const geminiPlan = extractAgentPlan([
    {
      id: 's1',
      stepIndex: 1,
      stepType: 'tool',
      toolName: 'update_steps',
      toolParams: {
        steps: [
          { title: 'Шаг 1', status: 'in_progress' },
          { title: 'Шаг 2', status: 'pending' }
        ]
      },
      status: 'done'
    },
    {
      id: 's2',
      stepIndex: 3,
      stepType: 'tool',
      toolName: 'update_steps',
      toolParams: JSON.stringify({
        steps: [
          { title: 'Шаг 1', status: 'done' },
          { title: 'Шаг 2', status: 'in_progress' },
          { title: 'Шаг 3', status: 'skipped' },
          { title: 'Шаг 4', status: 'pending' }
        ]
      }),
      status: 'done'
    }
  ]);
  assert.ok(geminiPlan);
  assert.equal(geminiPlan.totalCount, 4);
  assert.equal(geminiPlan.doneCount, 1);
  assert.equal(geminiPlan.completedCount, 2);
  assert.equal(geminiPlan.activeStepIndex, 1);
  assert.equal(geminiPlan.activeStep?.title, 'Шаг 2');
  assert.equal(geminiPlan.progressPercent, 50);
  assert.equal(geminiPlan.allCompleted, false);

  // Claude TodoWrite normalization
  const claudePlan = extractAgentPlan([
    {
      id: 'c1',
      stepIndex: 2,
      stepType: 'tool',
      toolName: 'TodoWrite',
      toolParams: {
        todos: [
          { content: 'Analyze API', status: 'completed' },
          { content: 'Run tests', status: 'completed' }
        ]
      },
      status: 'done'
    }
  ]);
  assert.ok(claudePlan);
  assert.equal(claudePlan.allCompleted, true);
  assert.equal(claudePlan.progressPercent, 100);
  assert.equal(claudePlan.activeStep, null);

  console.log('✓ extractAgentPlan unit tests passed');
}

async function run() {
  runUnitTests();

  const creds = readEnvCreds();
  const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: creds.login, password: creds.password })
  });
  const { token } = await loginRes.json();
  assert.ok(token, 'Must login on live :3050');

  const db = new DatabaseSync(DB_FILE);
  const convId = `test-agent-plan-${crypto.randomUUID()}`;
  const now = Date.now();
  const histMsgId = crypto.randomUUID();
  const activeAsstMsgId = crypto.randomUUID();

  let browser;
  try {
    // Seed conversation with 1 completed historical message (containing a completed plan)
    db.prepare(`
      INSERT INTO conversations (id, project_id, title, created_at, updated_at, status, owner_user_id)
      VALUES (?, 'project-management', 'Тест отображения плана агента', ?, ?, 'idle', 'superadmin')
    `).run(convId, now + 500000, now + 500000);
    db.prepare(`
      INSERT INTO messages (id, conversation_id, role, content, created_at, status)
      VALUES (?, ?, 'user', 'Сделай аудит и настройку', ?, 'done')
    `).run(crypto.randomUUID(), convId, now + 500001);
    db.prepare(`
      INSERT INTO messages (id, conversation_id, role, content, created_at, status)
      VALUES (?, ?, 'assistant', 'Аудит успешно завершён.', ?, 'done')
    `).run(histMsgId, convId, now + 500002);
    db.prepare(`
      INSERT INTO steps (id, message_id, step_index, step_type, tool_name, tool_params, tool_output, status, created_at)
      VALUES (?, ?, 1, 'tool', 'update_steps', ?, 'OK', 'done', ?)
    `).run(
      crypto.randomUUID(),
      histMsgId,
      JSON.stringify({
        steps: [
          { title: 'Изучить структуру проекта', status: 'done' },
          { title: 'Проверить сборку и конфиг', status: 'done' }
        ]
      }),
      now + 500002
    );

    browser = await launchChromium();

    const mockActiveStreaming = async (page) => {
      let activeWs = null;
      await page.routeWebSocket(/\/ws/, (ws) => {
        activeWs = ws;
        ws.on('message', (msg) => {
          try {
            const parsed = JSON.parse(String(msg));
            if (parsed.type === 'subscribe' && parsed.conversationId === convId) {
              ws.send(JSON.stringify({
                type: 'sync_state',
                conversationId: convId,
                isRunning: true,
                assistantMessageId: activeAsstMsgId,
                currentContent: '',
                currentSteps: [
                  {
                    id: 'a-step-1',
                    stepIndex: 1,
                    stepType: 'tool',
                    toolName: 'update_steps',
                    toolParams: {
                      steps: [
                        { title: 'Прочитать текущую реализацию API', status: 'done' },
                        { title: 'Реализовать новый обработчик и валидацию', status: 'in_progress' },
                        { title: 'Собрать фронтенд (npm run build:client)', status: 'pending' },
                        { title: 'Прогнать Playwright E2E проверки', status: 'pending' }
                      ]
                    },
                    status: 'done'
                  }
                ],
                queue: []
              }));
            }
          } catch {}
        });
      });

      await page.route(`**/api/conversations/${convId}`, async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: convId,
              project_id: 'project-management',
              title: 'Тест отображения плана агента',
              created_at: now + 500000,
              updated_at: now + 500005,
              status: 'running',
              isRunning: true,
              activeAssistantMessageId: activeAsstMsgId,
              queuedTurns: [],
              messages: [
                {
                  id: 'u-hist',
                  conversation_id: convId,
                  role: 'user',
                  content: 'Сделай аудит и настройку',
                  created_at: now + 500001,
                  status: 'done'
                },
                {
                  id: histMsgId,
                  conversation_id: convId,
                  role: 'assistant',
                  content: 'Аудит успешно завершён.',
                  created_at: now + 500002,
                  status: 'done',
                  steps: [
                    {
                      id: 'h-step-1',
                      stepIndex: 1,
                      stepType: 'tool',
                      toolName: 'update_steps',
                      toolParams: {
                        steps: [
                          { title: 'Изучить структуру проекта', status: 'done' },
                          { title: 'Проверить сборку и конфиг', status: 'done' }
                        ]
                      },
                      status: 'done'
                    }
                  ]
                },
                {
                  id: 'u-active',
                  conversation_id: convId,
                  role: 'user',
                  content: 'Добавь новый модуль и прогони тесты',
                  created_at: now + 500003,
                  status: 'done'
                },
                {
                  id: activeAsstMsgId,
                  conversation_id: convId,
                  role: 'assistant',
                  content: '',
                  created_at: now + 500004,
                  status: 'streaming',
                  engine: 'gemini',
                  model: 'Orchestrator (Neon)',
                  steps: [
                    {
                      id: 'a-step-1',
                      stepIndex: 1,
                      stepType: 'tool',
                      toolName: 'update_steps',
                      toolParams: {
                        steps: [
                          { title: 'Прочитать текущую реализацию API', status: 'done' },
                          { title: 'Реализовать новый обработчик и валидацию', status: 'in_progress' },
                          { title: 'Собрать фронтенд (npm run build:client)', status: 'pending' },
                          { title: 'Прогнать Playwright E2E проверки', status: 'pending' }
                        ]
                      },
                      status: 'done'
                    }
                  ]
                }
              ]
            })
          });
          return;
        }
        await route.continue();
      });
    };

    // =========================================================================
    // 1. DESKTOP (1280x800) Light & Dark
    // =========================================================================
    const dCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const dPage = await dCtx.newPage();
    await dPage.addInitScript((tok) => localStorage.setItem('pm_token', tok), token);
    await mockActiveStreaming(dPage);

    await dPage.goto(`${BASE_URL}/?project=project-management`, { waitUntil: 'networkidle' });
    await dPage.waitForSelector('[data-testid="live-agent-plan"]', { timeout: 10000 }).catch(async (err) => {
      console.error('DEBUG URL:', dPage.url());
      console.error('DEBUG status-bar count:', await dPage.locator('[data-testid="agent-running-status-bar"]').count());
      console.error('DEBUG body snippet:', (await dPage.locator('body').innerText()).slice(0, 300));
      throw err;
    });

    const dLivePlan = dPage.locator('[data-testid="live-agent-plan"]');
    const dTextarea = dPage.locator('[data-testid="prompt-textarea"]');
    const dPlanBox = await dLivePlan.boundingBox();
    const dTextareaBox = await dTextarea.boundingBox();
    assertBoxInViewport(dPlanBox, 'Desktop live agent plan', 1280, 800, { minW: 300, minH: 100 });
    assert.ok(dPlanBox.y + dPlanBox.height <= dTextareaBox.y + 2, 'Live plan MUST sit strictly above textarea');

    assert.equal(await dPage.locator('[data-testid="live-agent-plan-counter"]').innerText(), 'План 1 из 4');
    const activeItems = dLivePlan.locator('[data-step-active="true"]');
    assert.equal(await activeItems.count(), 1, 'Must highlight exactly 1 active step');
    assert.ok(
      (await activeItems.first().innerText()).includes('Реализовать новый обработчик и валидацию'),
      'Active step must show current in_progress title'
    );
    assert.ok(await dLivePlan.locator('[data-testid="plan-active-step-badge"]').isVisible(), 'Active step badge must be visible');

    // Capture Light Mode screenshot
    await dPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'agent_plan_desktop.png') });

    // Capture Dark Mode screenshot
    await dPage.evaluate(() => {
      document.documentElement.classList.add('dark');
      localStorage.setItem('nexus_theme', 'dark');
    });
    await dPage.waitForTimeout(150);
    await dPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'agent_plan_desktop_dark.png') });
    await dPage.evaluate(() => {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('nexus_theme', 'light');
    });

    // Test collapse & expand on live plan dock
    await dPage.locator('[data-testid="live-agent-plan-toggle"]').click();
    await dPage.locator('[data-testid="live-agent-plan-list"]').waitFor({ state: 'hidden', timeout: 3000 });
    await dPage.locator('[data-testid="live-agent-plan-toggle"]').click();
    await dPage.locator('[data-testid="live-agent-plan-list"]').waitFor({ state: 'visible', timeout: 3000 });

    // Historical message plan card check (collapsed by default since allCompleted, expands on click)
    const msgPlan = dPage.locator('[data-testid="message-agent-plan"]').first();
    await msgPlan.waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await dPage.locator('[data-testid="message-agent-plan-counter"]').first().innerText(), 'План 2 из 2');
    await dPage.locator('[data-testid="message-agent-plan-toggle"]').first().click();
    await dPage.locator('[data-testid="message-agent-plan-list"]').first().waitFor({ state: 'visible', timeout: 3000 });

    console.log('✓ Desktop (1280x800) agent plan dock & history checks passed');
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
    await mockActiveStreaming(mPage);

    await mPage.goto(`${BASE_URL}/?project=project-management`, { waitUntil: 'networkidle' });
    const visibleRow = mPage.locator('[data-testid="mobile-sessions-inbox"]').getByText('Тест отображения плана агента').first();
    if (await visibleRow.isVisible({ timeout: 5000 }).catch(() => false)) {
      await visibleRow.click();
    }
    await mPage.waitForSelector('[data-testid="live-agent-plan"]', { timeout: 10000 });

    const mLivePlan = mPage.locator('[data-testid="live-agent-plan"]');
    const mTextarea = mPage.locator('[data-testid="prompt-textarea"]');
    const mPlanBox = await mLivePlan.boundingBox();
    const mTextareaBox = await mTextarea.boundingBox();
    assertBoxInViewport(mPlanBox, 'Mobile live agent plan', 390, 844, { minW: 260, minH: 90 });
    assert.ok(mPlanBox.y + mPlanBox.height <= mTextareaBox.y + 2, 'Mobile live plan MUST sit strictly above textarea');

    const mOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(mOverflow, false, 'Mobile layout with live agent plan must have zero horizontal overflow');

    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'agent_plan_mobile.png') });
    console.log('✓ Mobile (390x844) agent plan dock checks passed');
    await mCtx.close();

    console.log('✅ ALL AGENT PLAN E2E & VISUAL CHECKS PASSED!');
  } finally {
    if (browser) await browser.close().catch(() => {});
    try {
      db.prepare('DELETE FROM steps WHERE message_id = ?').run(histMsgId);
      db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(convId);
      db.prepare('DELETE FROM conversations WHERE id = ?').run(convId);
      db.close();
    } catch {}
  }
}

run().catch((err) => {
  console.error('AGENT PLAN E2E FAILED:', err);
  process.exit(1);
});
