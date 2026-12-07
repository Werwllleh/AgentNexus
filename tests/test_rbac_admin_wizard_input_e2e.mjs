import fs from 'node:fs';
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

const TEST_PORT = 3059;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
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

async function waitForHealth(timeoutMs = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE_URL}/api/health`);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Test server failed to start within timeout');
}

async function apiJson(urlPath, { method = 'GET', token = null, body = null } = {}) {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE_URL}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

const FIVE_QUESTIONS_MD = `Ниже 5 уточнений перед стартом разработки:

1. **Hydrogen по умолчанию в чате:** разрешить всю линейку Hydrogen (\`low\`, \`medium\`, \`high\`, \`xhigh\`) или конкретно одну модель (\`gemini-4-hydrogen-medium\` / \`high\`)?
2. **Видимость диалогов в общих проектах:** если двум пользователям выдан один проект, должны ли они видеть диалоги друг друга в этом проекте или у каждого строго свои личные диалоги?
3. **Инструменты агента в режиме \`chat_only\`:** верно ли, что для обычных пользователей в AI Чате нужно полностью запретить доступ агента к файловой системе и shell-командам сервера?
4. **Telegram для суперадмина:** оставить вход по паролю из \`.env\` + добавить возможность привязать ваш \`@username\` для входа по OTP и получения алертов?
5. **Какие из идей берём сразу в этот релиз** (например: пресеты ролей, квоты на пользователя, Telegram-уведомления, временный доступ, статистика)?

Как только согласуем эти пункты — сразу приступлю к работе.`;

async function run() {
  const creds = readEnvCreds();
  assert.ok(creds.password, 'Master password must be present in .env');

  // Spawn isolated server instance on TEST_PORT (disable polling in test instance to avoid 409 conflict if another runs)
  const serverProc = spawn('node', [path.resolve(__dirname, '../server/src/index.js')], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      NODE_ENV: 'test'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  serverProc.stderr.on('data', (d) => {
    const s = d.toString();
    if (!s.includes('409')) process.stderr.write(`[srv-err] ${s}`);
  });

  const db = new DatabaseSync(DB_FILE);
  const cleanupUserIds = [];
  const cleanupConvIds = [];
  let browser = null;

  try {
    await waitForHealth();
    console.log('✅ Test server healthy on', BASE_URL);

    // 1. Bot info check
    const botRes = await apiJson('/api/auth/telegram/bot-info');
    assert.equal(botRes.status, 200);
    assert.equal(botRes.data.configured, true, 'Telegram bot must be configured from .env');
    console.log('✅ Telegram bot configured:', botRes.data.username || '(initializing)');

    // 2. SuperAdmin password login
    const loginRes = await apiJson('/api/auth/login', {
      method: 'POST',
      body: { login: creds.login, password: creds.password }
    });
    assert.equal(loginRes.status, 200, `Login failed: ${JSON.stringify(loginRes.data)}`);
    const adminToken = loginRes.data.token;
    assert.equal(loginRes.data.user.isSuperAdmin, true);
    console.log('✅ SuperAdmin login OK');

    // 3. Admin Overview & Catalog
    const ovRes = await apiJson('/api/admin/overview', { token: adminToken });
    assert.equal(ovRes.status, 200);
    const catRes = await apiJson('/api/admin/catalog', { token: adminToken });
    assert.equal(catRes.status, 200);
    assert.ok(catRes.data.presets.length >= 4, 'Must have 4 role presets');
    assert.deepEqual(
      catRes.data.defaultChatHydrogenModels.sort(),
      ['gemini-4-hydrogen-high', 'gemini-4-hydrogen-low', 'gemini-4-hydrogen-medium'],
      'Default chat Hydrogen models must strictly be low, medium, high (NO xhigh!)'
    );
    console.log('✅ Admin overview & catalog verified (Hydrogen strictly up to high)');

    // 4. Create test chat_only member via invite API
    const testUsername = `e2e_test_${Date.now().toString(36)}`;
    const inviteRes = await apiJson('/api/admin/users/invite', {
      method: 'POST',
      token: adminToken,
      body: {
        telegramUsername: testUsername,
        displayName: 'E2E Test Guest',
        rolePreset: 'guest_chat'
      }
    });
    assert.equal(inviteRes.status, 200, `Invite failed: ${JSON.stringify(inviteRes.data)}`);
    const testUserId = inviteRes.data.user.id;
    cleanupUserIds.push(testUserId);
    assert.equal(inviteRes.data.user.accessScope, 'chat_only');
    assert.equal(inviteRes.data.user.status, 'invited');
    console.log('✅ Invited guest_chat user created:', testUsername);

    // Activate test user & issue session in SQLite to test live RBAC boundaries
    const memberToken = crypto.randomBytes(32).toString('hex');
    db.prepare("UPDATE users SET status = 'active', telegram_id = ?, telegram_chat_id = ? WHERE id = ?")
      .run(`999${Date.now()}`, `999${Date.now()}`, testUserId);
    db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at, ip, user_agent, last_active_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(memberToken, testUserId, Date.now(), Date.now() + 3600_000, '127.0.0.1', 'e2e-test', Date.now());

    // 5. Strict RBAC Enforcement Checks for chat_only user
    const guestProjects = await apiJson('/api/projects', { token: memberToken });
    assert.equal(guestProjects.status, 200);
    assert.equal(guestProjects.data.length, 0, 'chat_only user must see ZERO server projects');

    const guestChatEngines = await apiJson('/api/engines?context=chat', { token: memberToken });
    assert.equal(guestChatEngines.status, 200);
    assert.equal(guestChatEngines.data.length, 1, 'chat_only user gets only gemini engine');
    const guestModelIds = guestChatEngines.data[0].models.map((m) => m.id).sort();
    assert.deepEqual(
      guestModelIds,
      ['gemini-4-hydrogen-high', 'gemini-4-hydrogen-low', 'gemini-4-hydrogen-medium'],
      'chat_only user must ONLY have Hydrogen low/medium/high'
    );

    // Attempt forbidden project prompt
    const forbidProjPrompt = await apiJson('/api/prompt', {
      method: 'POST',
      token: memberToken,
      body: { projectId: 'vpn', prompt: 'hello' }
    });
    assert.equal(forbidProjPrompt.status, 403, 'chat_only user cannot send prompt to vpn project');

    // Attempt forbidden model xhigh in chat-general
    const forbidModelPrompt = await apiJson('/api/prompt', {
      method: 'POST',
      token: memberToken,
      body: { projectId: 'chat-general', prompt: 'hello', engine: 'gemini', model: 'gemini-4-hydrogen-xhigh' }
    });
    assert.equal(forbidModelPrompt.status, 403, 'chat_only user cannot bypass Hydrogen-up-to-high with xhigh');

    // Attempt forbidden .env read, fs browse, admin API, server metrics, terminal sessions, system update
    assert.equal((await apiJson('/api/fs/file?path=/home/alex/apps/project-management/.env', { token: memberToken })).status, 403);
    assert.equal((await apiJson('/api/fs/browse?path=/home/alex/apps', { token: memberToken })).status, 403);
    assert.equal((await apiJson('/api/admin/users', { token: memberToken })).status, 403);
    assert.equal((await apiJson('/api/system/metrics', { token: memberToken })).status, 403);
    assert.equal((await apiJson('/api/terminal-sessions', { token: memberToken })).status, 403);
    assert.equal((await apiJson('/api/system/update', { method: 'POST', token: memberToken, body: {} })).status, 403);
    console.log('✅ chat_only RBAC & Sandbox API boundaries 100% enforced');

    // 6. Upgrade test user to selected_projects=['vpn'] + projectRole='viewer' (Read-Only)
    const patchRes = await apiJson(`/api/admin/users/${testUserId}`, {
      method: 'PATCH',
      token: adminToken,
      body: {
        accessScope: 'selected_projects',
        allowedProjects: ['vpn'],
        projectRole: 'viewer',
        canUseGitWrite: false
      }
    });
    assert.equal(patchRes.status, 200);

    const viewerProjects = await apiJson('/api/projects', { token: memberToken });
    assert.equal(viewerProjects.status, 200);
    assert.deepEqual(viewerProjects.data.map((p) => p.id), ['vpn'], 'selected_projects viewer sees ONLY vpn');

    assert.equal((await apiJson('/api/projects/autonote', { token: memberToken })).status, 403);
    assert.equal((await apiJson('/api/fs/file?path=/home/alex/apps/vpn/.env', { token: memberToken })).status, 403, '.env must be blocked even inside allowed project');
    assert.equal((await apiJson('/api/fs/file?path=/home/alex/apps/vpn/README.md', { token: memberToken })).status, 200, 'README.md inside allowed project should be readable');
    assert.equal((await apiJson('/api/git/commit', { method: 'POST', token: memberToken, body: { path: '/home/alex/apps/vpn', message: 'nope' } })).status, 403);
    console.log('✅ selected_projects + Read-Only viewer boundaries 100% enforced');

    // 7. Seed two temporary conversations (1 in Projects mode, 1 in AI Chat mode) with the 5-question list
    const projConvId = `e2e-wiz-proj-${Date.now()}`;
    const chatConvId = `e2e-wiz-chat-${Date.now()}`;
    cleanupConvIds.push(projConvId, chatConvId);
    const now = Date.now();
    for (const [cid, pid] of [[projConvId, 'vpn'], [chatConvId, 'chat-general']]) {
      db.prepare(`
        INSERT INTO conversations (id, project_id, title, created_at, updated_at, status, owner_user_id)
        VALUES (?, ?, ?, ?, ?, 'idle', 'superadmin')
      `).run(cid, pid, 'E2E Wizard Test', now, now);
      db.prepare(`
        INSERT INTO messages (id, conversation_id, role, content, created_at, status)
        VALUES (?, ?, 'user', 'Крупное обновление панели, сначала анализ', ?, 'done')
      `).run(crypto.randomUUID(), cid, now - 1000);
      db.prepare(`
        INSERT INTO messages (id, conversation_id, role, content, created_at, status, engine, model)
        VALUES (?, ?, 'assistant', ?, ?, 'done', 'gemini', 'Gemini 4 Neon (High)')
      `).run(crypto.randomUUID(), cid, FIVE_QUESTIONS_MD, now);
    }

    // ==================== PLAYWRIGHT VISUAL UI VERIFICATION ====================
    // Dynamically find installed chromium executable if default version differs
    let executablePath = undefined;
    const msPwDir = path.join(process.env.HOME || '/home/alex', '.cache', 'ms-playwright');
    if (fs.existsSync(msPwDir)) {
      for (const entry of fs.readdirSync(msPwDir)) {
        if (entry.startsWith('chromium_headless_shell-')) {
          const candidate = path.join(msPwDir, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
          if (fs.existsSync(candidate)) {
            executablePath = candidate;
            break;
          }
        }
      }
    }
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });

    // --- DESKTOP (1280x800) ---
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="login-method-tabs"]', { timeout: 8000 });
    assert.equal(await page.locator('[data-testid="login-tab-telegram"]').isVisible(), true);
    assert.equal(await page.locator('[data-testid="login-tab-password"]').isVisible(), true);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'rbac_login_desktop.png') });
    console.log('✅ Desktop LoginView verified (Telegram OTP + Password tabs)');

    // Login as SuperAdmin via Password tab
    await page.click('[data-testid="login-tab-password"]');
    await page.fill('[data-testid="login-username-input"]', creds.login);
    await page.fill('[data-testid="login-password-input"]', creds.password);
    await page.click('[data-testid="login-submit-btn"]');
    await page.waitForSelector('[data-testid="global-topbar"]', { timeout: 10000 });
    assert.equal(await page.locator('[data-testid="mode-admin-btn"]').isVisible(), true, 'SuperAdmin must see Админ tab');

    // Open Admin Panel & verify all sub-tabs + Invite modal
    await page.click('[data-testid="mode-admin-btn"]');
    await page.waitForSelector('[data-testid="admin-panel"]', { timeout: 8000 });
    const adminBox = await page.locator('[data-testid="admin-panel"]').boundingBox();
    assert.ok(adminBox && adminBox.width > 800 && adminBox.height > 500, 'AdminPanel bounding box valid');
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'rbac_admin_desktop.png') });

    // Open Invite modal
    await page.click('[data-testid="admin-invite-user-btn"]');
    await page.waitForSelector('[data-testid="admin-user-modal"]', { timeout: 5000 });
    const modalBox = await page.locator('[data-testid="admin-user-modal"]').boundingBox();
    assert.ok(modalBox && modalBox.width > 400 && modalBox.height > 400, 'Invite modal bounding box valid');
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'rbac_admin_invite_modal.png') });
    await page.keyboard.press('Escape');
    // Close modal via Cancel button if Escape didn't close
    if (await page.locator('[data-testid="admin-user-modal"]').isVisible()) {
      await page.locator('[data-testid="admin-user-modal"] button:has-text("Отмена")').click();
    }

    // Check Sessions, Stats, Audit tabs
    await page.click('[data-testid="admin-tab-sessions"]');
    await page.waitForSelector('[data-testid="admin-sessions-section"]', { timeout: 4000 });
    await page.click('[data-testid="admin-tab-stats"]');
    await page.waitForSelector('[data-testid="admin-stats-section"]', { timeout: 4000 });
    await page.click('[data-testid="admin-tab-audit"]');
    await page.waitForSelector('[data-testid="admin-audit-section"]', { timeout: 4000 });
    console.log('✅ AdminPanel all 4 tabs + Invite modal verified on Desktop');

    // Check ProfileModal
    await page.click('[data-testid="topbar-profile-btn"]');
    await page.waitForSelector('[data-testid="profile-modal"]', { timeout: 5000 });
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'rbac_profile_modal.png') });
    await page.locator('[data-testid="profile-modal"] button').first().click();

    // --- VERIFY CLAUDE-STYLE QUESTION WIZARD + PROMPT INPUT OVERLAP FIX IN PROJECTS MODE ---
    await page.click('[data-testid="mode-projects-btn"]');
    await page.waitForTimeout(400);
    await page.goto(`${BASE_URL}/?project=vpn`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="prompt-textarea"]', { timeout: 8000 });

    // Click our seeded E2E Wizard Test conversation
    await page.locator('text=E2E Wizard Test').first().click();
    await page.waitForSelector('[data-testid="interactive-question-card"]', { timeout: 8000 });

    const stepLabel1 = await page.locator('[data-testid="wizard-step-label"]').textContent();
    assert.ok(stepLabel1?.includes('Вопрос 1 из 5'), `Expected Вопрос 1 из 5, got: ${stepLabel1}`);
    assert.equal(await page.locator('[data-testid="wizard-custom-answer-input"]').isVisible(), true);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'question_wizard_step1_desktop.png') });

    // Walk through all 5 questions using BOTH custom input AND clickable options!
    await page.fill('[data-testid="wizard-custom-answer-input"]', 'Только до high');
    await page.click('[data-testid="wizard-next-btn"]'); // -> Q2
    assert.ok((await page.locator('[data-testid="wizard-step-label"]').textContent())?.includes('Вопрос 2 из 5'));
    await page.locator('[data-testid="interactive-option-btn"]').first().click();
    await page.click('[data-testid="wizard-next-btn"]'); // -> Q3
    await page.locator('[data-testid="interactive-option-btn"]').first().click();
    await page.click('[data-testid="wizard-next-btn"]'); // -> Q4
    await page.locator('[data-testid="interactive-option-btn"]').first().click();
    await page.click('[data-testid="wizard-next-btn"]'); // -> Q5
    await page.locator('[data-testid="interactive-option-btn"]').first().click();
    await page.click('[data-testid="wizard-next-btn"]'); // -> Confirmation step!

    await page.waitForSelector('[data-testid="wizard-confirmation-step"]', { timeout: 4000 });
    const submitText = await page.locator('[data-testid="wizard-submit-answers-btn"]').textContent();
    assert.ok(submitText?.includes('5/5'), `Expected 5/5 in confirmation CTA, got: ${submitText}`);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'question_wizard_confirm_desktop.png') });
    console.log('✅ Question Wizard 5-step flow + custom input + confirmation verified in Projects mode!');

    // --- VERIFY PROMPT INPUT NO-OVERLAP GEOMETRY (DESKTOP 1280x800) ---
    const multiLineText = Array.from({ length: 12 }, (_, i) => `Строка текста #${i + 1} для проверки отсутствия наложения на кнопки выбора модели, файла и секрета.`).join('\n');
    await page.fill('[data-testid="prompt-textarea"]', multiLineText);
    await page.waitForTimeout(150);

    const taBoxD = await page.locator('[data-testid="prompt-textarea"]').boundingBox();
    const tbBoxD = await page.locator('[data-testid="prompt-toolbar"]').boundingBox();
    const engBtnD = await page.locator('[data-testid="engine-selector-btn"]').boundingBox();
    const attachBtnD = await page.locator('[data-testid="attach-file-btn"]').boundingBox();
    const secretBtnD = await page.locator('[data-testid="toggle-secret-input-btn"]').boundingBox();
    const sendBtnD = await page.locator('[data-testid="send-prompt-btn"]').boundingBox();

    assert.ok(taBoxD && tbBoxD && engBtnD && attachBtnD && secretBtnD && sendBtnD, 'All PromptInput elements must have bounding boxes');
    assert.ok(
      taBoxD.y + taBoxD.height <= tbBoxD.y + 1,
      `DESKTOP OVERLAP DETECTED! textarea bottom (${taBoxD.y + taBoxD.height}) > toolbar top (${tbBoxD.y})`
    );
    assert.ok(
      taBoxD.y + taBoxD.height <= engBtnD.y + 1 &&
      taBoxD.y + taBoxD.height <= attachBtnD.y + 1 &&
      taBoxD.y + taBoxD.height <= secretBtnD.y + 1,
      'Textarea must sit strictly above model, attach, and secret buttons on Desktop'
    );
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'prompt_input_multiline_desktop.png') });
    console.log(`✅ Desktop PromptInput ZERO overlap verified! textareaBottom=${Math.round(taBoxD.y + taBoxD.height)} <= toolbarTop=${Math.round(tbBoxD.y)}`);

    // --- VERIFY QUESTION WIZARD IN AI CHAT MODE TOO ---
    await page.click('[data-testid="mode-chat-btn"]');
    await page.waitForTimeout(500);
    await page.locator('text=E2E Wizard Test').first().click();
    await page.waitForSelector('[data-testid="interactive-question-card"]', { timeout: 8000 });
    const chatStepLabel = await page.locator('[data-testid="wizard-step-label"]').textContent();
    assert.ok(chatStepLabel?.includes('Вопрос 1 из 5'), `Expected Вопрос 1 из 5 in Chat Mode, got: ${chatStepLabel}`);
    console.log('✅ Question Wizard verified in AI Chat mode as well!');

    // --- MOBILE (390x844) VISUAL VERIFICATION ---
    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mPage = await mobileContext.newPage();
    await mPage.goto(BASE_URL, { waitUntil: 'networkidle' });
    await mPage.click('[data-testid="login-tab-password"]');
    await mPage.fill('[data-testid="login-username-input"]', creds.login);
    await mPage.fill('[data-testid="login-password-input"]', creds.password);
    await mPage.click('[data-testid="login-submit-btn"]');
    await mPage.waitForSelector('[data-testid="global-topbar"]', { timeout: 10000 });

    // Mobile AdminPanel check
    await mPage.click('[data-testid="mode-admin-btn"]');
    await mPage.waitForSelector('[data-testid="admin-panel"]', { timeout: 8000 });
    const mobileOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(mobileOverflow, false, 'Mobile AdminPanel must not overflow horizontally');
    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'rbac_admin_mobile.png') });

    // Mobile Chat Mode + PromptInput Overlap + Question Wizard check
    await mPage.click('[data-testid="mode-chat-btn"]');
    await mPage.waitForTimeout(500);
    await mPage.waitForSelector('[data-testid="prompt-textarea"]', { timeout: 8000 });
    await mPage.fill('[data-testid="prompt-textarea"]', multiLineText);
    await mPage.waitForTimeout(150);

    const taBoxM = await mPage.locator('[data-testid="prompt-textarea"]').boundingBox();
    const tbBoxM = await mPage.locator('[data-testid="prompt-toolbar"]').boundingBox();
    const engBtnM = await mPage.locator('[data-testid="engine-selector-btn"]').boundingBox();
    assert.ok(taBoxM && tbBoxM && engBtnM, 'Mobile PromptInput bounding boxes present');
    assert.ok(
      taBoxM.y + taBoxM.height <= tbBoxM.y + 1,
      `MOBILE OVERLAP DETECTED! textarea bottom (${taBoxM.y + taBoxM.height}) > toolbar top (${tbBoxM.y})`
    );
    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'prompt_input_multiline_mobile.png') });
    console.log(`✅ Mobile (390x844) PromptInput ZERO overlap verified! textareaBottom=${Math.round(taBoxM.y + taBoxM.height)} <= toolbarTop=${Math.round(tbBoxM.y)}`);

    // Mobile Question Wizard check (open menu -> select E2E Wizard Test)
    if (!(await mPage.locator('[data-testid="interactive-question-card"]').isVisible())) {
      await mPage.click('[data-testid="open-mobile-menu-btn"]');
      await mPage.waitForTimeout(300);
      await mPage.locator('text=E2E Wizard Test').first().click();
      await mPage.waitForSelector('[data-testid="interactive-question-card"]', { timeout: 8000 });
    }
    const wizBoxM = await mPage.locator('[data-testid="interactive-question-card"]').boundingBox();
    assert.ok(wizBoxM && wizBoxM.width > 280 && wizBoxM.height > 150, 'Mobile Question Wizard visible with valid geometry');
    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'question_wizard_mobile.png') });
    console.log('✅ Mobile (390x844) Question Wizard verified!');

    console.log('\n🎉 ALL RBAC, SANDBOX, ADMIN PANEL, QUESTION WIZARD & PROMPT INPUT TESTS PASSED!');
  } finally {
    if (browser) await browser.close();
    serverProc.kill('SIGTERM');

    // Clean up temporary test users, sessions, and conversations from SQLite
    for (const uid of cleanupUserIds) {
      try {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(uid);
        db.prepare('DELETE FROM otp_codes WHERE user_id = ?').run(uid);
        db.prepare('DELETE FROM usage_events WHERE user_id = ?').run(uid);
        db.prepare('DELETE FROM users WHERE id = ?').run(uid);
      } catch {}
    }
    for (const cid of cleanupConvIds) {
      try {
        db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(cid);
        db.prepare('DELETE FROM conversations WHERE id = ?').run(cid);
      } catch {}
    }
    db.close();
  }
}

run().catch((err) => {
  console.error('❌ E2E TEST FAILED:', err);
  process.exit(1);
});
