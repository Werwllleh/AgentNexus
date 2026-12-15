import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launchChromium } from './playwrightHelper.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_FILE = path.resolve(ROOT_DIR, '.env');
const SCREENSHOTS_DIR = path.resolve(__dirname, 'screenshots');
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

const TEST_PORT = 3099;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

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

async function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Test server did not start within ${timeoutMs}ms`);
}

async function assertBoxVisible(locator, label, minW = 20, minH = 16) {
  await locator.first().waitFor({ state: 'visible', timeout: 10000 });
  const visible = await locator.first().isVisible();
  assert.equal(visible, true, `${label} must be visible`);
  const box = await locator.first().boundingBox();
  assert.ok(box, `${label} must have a boundingBox`);
  assert.ok(box.width >= minW, `${label} width ${box.width}px < ${minW}px`);
  assert.ok(box.height >= minH, `${label} height ${box.height}px < ${minH}px`);
  return box;
}

async function run() {
  const serverProc = spawn(process.execPath, ['server/src/index.js'], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      SKIP_ORPHAN_CLEANUP: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let serverStderr = '';
  serverProc.stderr.on('data', (d) => {
    serverStderr += d.toString();
  });

  let browser = null;
  let createdKeyId = null;
  let adminCookie = '';

  try {
    await waitForServer(BASE_URL);
    console.log(`[E2E] Temporary server ready at ${BASE_URL}`);

    // 1. Verify /api/v1/models rejects unauthenticated requests with OpenAI-format 401
    const unauthRes = await fetch(`${BASE_URL}/api/v1/models`);
    assert.equal(unauthRes.status, 401, 'Unauthenticated /api/v1/models must return 401');
    const unauthBody = await unauthRes.json();
    assert.equal(unauthBody?.error?.code, 'invalid_api_key', 'Expected OpenAI invalid_api_key code');
    console.log('[E2E] 401 unauthenticated check passed');

    // 2. Login via API to get session cookie
    const { login, password } = readEnvCreds();
    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login, password })
    });
    assert.equal(loginRes.status, 200, 'Admin login must return 200');
    const loginData = await loginRes.json();
    const token = loginData.token;
    assert.ok(token, 'Expected session token');
    adminCookie = `pm_session=${token}`;

    // 3. Launch Playwright Desktop (1280x800)
    browser = await launchChromium();
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.addCookies([
      { name: 'pm_session', value: token, domain: '127.0.0.1', path: '/' }
    ]);
    const page = await context.newPage();

    await page.goto(`${BASE_URL}/me/gateway`, { waitUntil: 'networkidle' });
    await assertBoxVisible(page.getByTestId('admin-tab-gateway'), 'Gateway tab', 40, 24);
    await assertBoxVisible(page.getByTestId('api-gateway-section'), 'API Gateway section', 300, 120);
    await assertBoxVisible(page.getByTestId('gateway-create-key-btn'), 'Create key button', 80, 28);

    // 4. Create new API key via UI
    await page.getByTestId('gateway-create-key-btn').click();
    await assertBoxVisible(page.getByTestId('gateway-create-modal'), 'Create key modal', 320, 240);
    await page.getByTestId('gateway-create-name-input').fill('E2E AutoNote Gateway');
    await page.getByTestId('gateway-create-submit-btn').click();

    await assertBoxVisible(page.getByTestId('gateway-revealed-key-banner'), 'Revealed key banner', 300, 60);
    const rawApiKey = (await page.getByTestId('gateway-raw-api-key').textContent())?.trim() || '';
    assert.ok(rawApiKey.startsWith('anx_'), `Raw API key must start with anx_, got: ${rawApiKey}`);
    console.log(`[E2E] Created API key via UI: ${rawApiKey.slice(0, 14)}...`);

    // Fetch keys list to get createdKeyId
    const keysRes = await fetch(`${BASE_URL}/api/admin/gateway/keys`, {
      headers: { Cookie: adminCookie }
    });
    const keysData = await keysRes.json();
    const createdKey = keysData.keys.find((k) => k.name === 'E2E AutoNote Gateway');
    assert.ok(createdKey, 'Created key must appear in /api/admin/gateway/keys');
    createdKeyId = createdKey.id;

    // 5. Edit doc.md via UI and verify file on disk
    const customDoc = `# Контекст проекта E2E AutoNote\n\n- Кодовое слово проекта: КЕДР-771\n- Отвечай максимально коротко (1 строка).\n`;
    const docArea = page.getByTestId('gateway-doc-textarea');
    await assertBoxVisible(docArea, 'doc.md editor textarea', 300, 140);
    await docArea.fill(customDoc);
    await page.getByTestId('gateway-save-doc-btn').click();
    await page.waitForTimeout(400);

    const docDiskPath = path.join(ROOT_DIR, 'server/data/api_workspaces', createdKeyId, 'doc.md');
    assert.equal(fs.existsSync(docDiskPath), true, 'doc.md must exist in isolated workspace');
    assert.equal(fs.readFileSync(docDiskPath, 'utf-8'), customDoc, 'doc.md disk content must match saved text');
    console.log('[E2E] doc.md persistence verified on disk');

    // Desktop screenshot (doc.md view + revealed key banner)
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'api_gateway_desktop.png'), fullPage: false });

    // Check Connect & Settings subtabs
    await page.getByTestId('gateway-subtab-connect').click();
    await assertBoxVisible(page.getByTestId('gateway-connect-pane'), 'Connect snippets pane', 300, 120);
    await page.getByTestId('gateway-subtab-settings').click();
    await assertBoxVisible(page.getByTestId('gateway-settings-pane'), 'Settings pane', 300, 120);

    // 6. Test public OpenAI-compatible endpoints with the created key
    const modelsRes = await fetch(`${BASE_URL}/api/v1/models`, {
      headers: { Authorization: `Bearer ${rawApiKey}` }
    });
    assert.equal(modelsRes.status, 200, 'GET /api/v1/models must return 200');
    const modelsBody = await modelsRes.json();
    assert.equal(modelsBody.object, 'list');
    assert.ok(Array.isArray(modelsBody.data) && modelsBody.data.length > 0, 'Allowed models list must be non-empty');
    console.log(`[E2E] GET /api/v1/models OK (${modelsBody.data.length} models)`);

    // Disallowed model check
    const badModelRes = await fetch(`${BASE_URL}/api/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${rawApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'disallowed-model-xyz',
        messages: [{ role: 'user', content: 'ping' }]
      })
    });
    assert.equal(badModelRes.status, 403, 'Disallowed model must return 403');
    const badModelBody = await badModelRes.json();
    assert.equal(badModelBody?.error?.code, 'model_not_allowed');
    console.log('[E2E] 403 disallowed model check passed');

    // Real completion using doc.md context!
    const targetModel = createdKey.defaultModel;
    console.log(`[E2E] Calling POST /api/v1/chat/completions with model=${targetModel}...`);
    const compRes = await fetch(`${BASE_URL}/api/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${rawApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: targetModel,
        messages: [{ role: 'user', content: 'Назови только кодовое слово проекта из контекста.' }]
      })
    });
    assert.equal(compRes.status, 200, `Completion must return 200, got ${compRes.status}`);
    const compBody = await compRes.json();
    assert.equal(compBody.object, 'chat.completion');
    const replyText = compBody?.choices?.[0]?.message?.content || '';
    console.log(`[E2E] Model reply: "${replyText}"`);
    assert.ok(
      replyText.includes('КЕДР-771'),
      `Model reply must include doc.md code word КЕДР-771, got: ${replyText}`
    );
    assert.ok(compBody.usage?.total_tokens > 0, 'Usage tokens must be populated');

    // 7. Verify logs subtab displays the recorded calls
    await page.getByTestId('gateway-subtab-logs').click();
    await assertBoxVisible(page.getByTestId('gateway-logs-pane'), 'Logs pane', 300, 80);
    await page.getByTestId('gateway-logs-pane').getByRole('button', { name: 'Обновить' }).click();
    await page.waitForTimeout(400);
    const logsText = await page.getByTestId('gateway-logs-pane').textContent();
    assert.ok(logsText && logsText.includes('200'), 'Logs pane must show 200 status entry');
    console.log('[E2E] Logs tab verified');

    // 8. Mobile Visual Verification (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('gateway-subtab-doc').click();
    await page.waitForTimeout(300);

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    assert.ok(
      overflow.scrollWidth <= overflow.innerWidth + 2,
      `Mobile horizontal overflow detected: scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`
    );
    await assertBoxVisible(page.getByTestId('api-gateway-section'), 'Mobile API Gateway section', 300, 120);
    await assertBoxVisible(page.getByTestId('gateway-doc-textarea'), 'Mobile doc.md textarea', 260, 120);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'api_gateway_mobile.png'), fullPage: false });
    console.log('[E2E] Mobile (390x844) layout & overflow check passed');

    console.log('[E2E] ALL AI GATEWAY TESTS PASSED!');
  } finally {
    // Cleanup test key & workspace
    if (createdKeyId && adminCookie) {
      try {
        await fetch(`${BASE_URL}/api/admin/gateway/keys/${encodeURIComponent(createdKeyId)}`, {
          method: 'DELETE',
          headers: { Cookie: adminCookie }
        });
        const wsDir = path.join(ROOT_DIR, 'server/data/api_workspaces', createdKeyId);
        assert.equal(fs.existsSync(wsDir), false, 'Deleted key workspace must be removed from disk');
        console.log('[E2E] Test key and isolated workspace cleaned up');
      } catch (e) {
        console.warn('[E2E] Cleanup warning:', e.message);
      }
    }
    if (browser) await browser.close().catch(() => {});
    serverProc.kill('SIGTERM');
    if (serverStderr.trim()) {
      console.log('[E2E] Server stderr (if any):', serverStderr.slice(0, 400));
    }
  }
}

run().catch((err) => {
  console.error('[E2E] FAILED:', err);
  process.exit(1);
});
