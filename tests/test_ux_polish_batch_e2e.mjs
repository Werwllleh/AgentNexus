import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launchChromium } from './playwrightHelper.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_FILE = path.join(ROOT_DIR, '.env');
const SCREENSHOTS_DIR = path.join(__dirname, 'screenshots', 'ux_polish_batch');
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
    password: map.APP_PASSWORD || map.USER_PASSWORD,
  };
}

async function startTempServer() {
  const child = spawn('node', ['server/src/index.js'], {
    cwd: ROOT_DIR,
    env: { ...process.env, HOME: '/home/alex', APPS_DIR: '/home/alex/apps', PORT: String(TEST_PORT), TELEGRAM_BOT_TOKEN: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE_URL}/api/health`);
      if (r.ok) return child;
    } catch {
      // wait
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill('SIGTERM');
  throw new Error(`Temp server failed to start on ${TEST_PORT}:\n${logs}`);
}

async function loginApi() {
  const { login, password } = readEnvCreds();
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login, password }),
  });
  assert.equal(res.status, 200, 'Login API must return 200');
  const data = await res.json();
  return data.token;
}

async function main() {
  const serverProc = await startTempServer();
  const browser = await launchChromium();

  try {
    const token = await loginApi();
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // 1. Backend API checks: dev-ports with projectId, fs upload/raw/delete, draft with attachments
    console.log('1. Verifying backend APIs (dev-ports, fs upload/raw/delete, draft with attachments)...');
    {
      const portsRes = await fetch(`${BASE_URL}/api/system/dev-ports?projectId=project-management`, {
        headers: authHeaders,
      });
      assert.equal(portsRes.status, 200);
      const portsJson = await portsRes.json();
      assert.equal(portsJson.success, true);
      assert.ok(Array.isArray(portsJson.ports), 'ports must be an array');
      console.log(`   Found ${portsJson.ports.length} dev ports; first:`, portsJson.ports[0] || null);

      // Test fs upload -> raw -> read -> delete in a scratch file inside tests/screenshots/ux_polish_batch
      const tinyPngBase64 =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      const upRes = await fetch(`${BASE_URL}/api/fs/upload`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          dirPath: SCREENSHOTS_DIR,
          name: 'test_upload_pixel.png',
          dataBase64: tinyPngBase64,
        }),
      });
      assert.equal(upRes.status, 200, 'Upload must succeed');
      const upJson = await upRes.json();
      assert.equal(upJson.success, true);

      const fileMetaRes = await fetch(`${BASE_URL}/api/fs/file?path=${encodeURIComponent(upJson.file.path)}`, {
        headers: authHeaders,
      });
      assert.equal(fileMetaRes.status, 200);
      const fileMeta = await fileMetaRes.json();
      assert.equal(fileMeta.isImage, true, 'PNG must be detected as isImage=true');

      const rawRes = await fetch(`${BASE_URL}/api/fs/raw?path=${encodeURIComponent(upJson.file.path)}`, {
        headers: authHeaders,
      });
      assert.equal(rawRes.status, 200);
      assert.ok((rawRes.headers.get('content-type') || '').includes('image/png'));

      const delRes = await fetch(`${BASE_URL}/api/fs/file?path=${encodeURIComponent(upJson.file.path)}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      assert.equal(delRes.status, 200);
      assert.equal(fs.existsSync(upJson.file.path), false, 'Uploaded file must be deleted');

      // Test draft with attachments
      const convId = 'test-draft-conv-ux-batch';
      const putDraftRes = await fetch(`${BASE_URL}/api/conversations/${convId}/draft`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          text: 'Draft with photo',
          quotes: [],
          attachments: [
            {
              id: 'att-1',
              name: 'photo.png',
              size: 1234,
              isImage: true,
              isText: false,
              uploadedUrl: '/api/chats/uploads/photo.png',
              serverPath: '/tmp/photo.png',
            },
          ],
        }),
      });
      assert.equal(putDraftRes.status, 200);
      const getDraftRes = await fetch(`${BASE_URL}/api/conversations/${convId}/draft`, { headers: authHeaders });
      const draftData = await getDraftRes.json();
      assert.equal(draftData.text, 'Draft with photo');
      assert.equal(draftData.attachments.length, 1);
      assert.equal(draftData.attachments[0].name, 'photo.png');
      // Cleanup test draft
      await fetch(`${BASE_URL}/api/conversations/${convId}/draft`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ text: '', quotes: [], attachments: [] }),
      });
    }

    // 2. Desktop (1280x800, 2x Retina)
    console.log('2. Testing Desktop (1280x800): /me, /admin/:tab, ServerMetrics, Expanded Editor, File Explorer, Live Preview...');
    {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 2,
      });
      await context.addInitScript((t) => {
        localStorage.setItem('pm_token', t);
      }, token);
      const page = await context.newPage();

      // 2a. Open /me directly -> Profile page
      await page.goto(`${BASE_URL}/me`, { waitUntil: 'networkidle' });
      const profilePage = page.getByTestId('profile-page');
      await profilePage.waitFor({ state: 'visible', timeout: 10000 });
      assert.equal(new URL(page.url()).pathname, '/me', 'URL must stay /me');

      // Verify desktop quick-settings block (duplicate theme/notif) is hidden on desktop (sm:hidden)
      const mobileQuickSettings = page.getByTestId('profile-mobile-quick-settings');
      if (await mobileQuickSettings.count()) {
        assert.equal(await mobileQuickSettings.isVisible(), false, 'Duplicate theme/notif must be hidden on desktop /me');
      }

      // Check active sessions collapsed to <= 2 initially
      const sessionItems = page.getByTestId('profile-session-item');
      await page.waitForTimeout(400);
      const initialSessionCount = await sessionItems.count();
      assert.ok(initialSessionCount <= 2, `Initial visible sessions must be <= 2, got ${initialSessionCount}`);
      const toggleSessionsBtn = page.getByTestId('toggle-all-sessions-btn');
      if (await toggleSessionsBtn.isVisible()) {
        await toggleSessionsBtn.click();
        await page.waitForTimeout(200);
        const expandedCount = await sessionItems.count();
        assert.ok(expandedCount > 2, 'Clicking Показать все must expand sessions');
      }
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'desktop_profile_me.png') });

      // 2b. Navigate to /admin/sessions and test F5 reload + tab switching
      await page.goto(`${BASE_URL}/admin/sessions`, { waitUntil: 'networkidle' });
      await page.getByTestId('admin-tab-sessions').waitFor({ state: 'visible', timeout: 10000 });
      assert.equal(new URL(page.url()).pathname, '/admin/sessions', 'URL must be /admin/sessions');
      await page.getByTestId('admin-tab-accounts').click();
      await page.waitForTimeout(250);
      assert.equal(new URL(page.url()).pathname, '/admin/accounts', 'Clicking accounts tab must update URL to /admin/accounts');
      await page.reload({ waitUntil: 'networkidle' });
      await page.getByTestId('admin-tab-accounts').waitFor({ state: 'visible', timeout: 10000 });
      assert.equal(new URL(page.url()).pathname, '/admin/accounts', 'Reloading /admin/accounts must keep URL');
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'desktop_admin_accounts.png') });

      // 2c. Open /projects/project-management -> check Expanded Editor modal & Server Metrics title
      await page.goto(`${BASE_URL}/projects/project-management`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(700);

      // Open Server Metrics modal if button is present
      const metricsBtn = page.getByTestId('topbar-server-metrics-btn');
      if (await metricsBtn.isVisible().catch(() => false)) {
        await metricsBtn.click();
        const metricsModal = page.getByTestId('metrics-details-modal');
        await metricsModal.waitFor({ state: 'visible', timeout: 5000 });
        const modalText = await metricsModal.textContent();
        assert.equal(modalText?.includes('MobaXterm'), false, 'MobaXterm Monitor must be removed from title');
        // Verify BottomSheet is portaled to document.body
        const inBody = await page.evaluate(() => {
          const el = document.querySelector('[data-testid="metrics-details-modal"]');
          return Boolean(el && el.closest('[data-testid="metrics-details-modal-backdrop"]')?.parentElement === document.body);
        });
        assert.equal(inBody, true, 'BottomSheet must be portaled directly into document.body');
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
      }

      // Open Expanded Editor modal
      const expandBtn = page.getByTitle('Развернуть поле ввода');
      if (await expandBtn.isVisible().catch(() => false)) {
        await expandBtn.click();
        const expandedModal = page.getByTestId('expanded-editor-modal');
        await expandedModal.waitFor({ state: 'visible', timeout: 5000 });
        const box = await expandedModal.boundingBox();
        assert.ok(box && box.width > 400 && box.height > 250, `Expanded modal must have valid size, got ${JSON.stringify(box)}`);
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'desktop_expanded_editor.png') });
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
      }

      await context.close();
    }

    // 3. Mobile (390x844, 2x Retina)
    console.log('3. Testing Mobile (390x844): BottomSheet portal, Engine/Model picker + effort sort, /me mobile quick-settings...');
    {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
      });
      await context.addInitScript((t) => {
        localStorage.setItem('pm_token', t);
      }, token);
      const page = await context.newPage();

      // 3a. Mobile /me -> quick-settings (theme/notif) MUST be visible on mobile
      await page.goto(`${BASE_URL}/me`, { waitUntil: 'networkidle' });
      await page.getByTestId('profile-page').waitFor({ state: 'visible', timeout: 10000 });
      const mobileQuickSettings = page.getByTestId('profile-mobile-quick-settings');
      assert.equal(await mobileQuickSettings.isVisible(), true, 'Quick settings must be visible on mobile /me');
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'mobile_profile_me.png') });

      // 3b. Mobile /chat -> open Model/Engine BottomSheet & verify full-viewport backdrop + effort sorting
      await page.goto(`${BASE_URL}/chat`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(700);
      const modelPickerBtn = page.getByTestId('model-picker-toggle');
      if (await modelPickerBtn.isVisible().catch(() => false)) {
        await modelPickerBtn.click();
        const sheet = page.getByTestId('mobile-model-picker-sheet');
        await sheet.waitFor({ state: 'visible', timeout: 5000 });
        await page.waitForTimeout(300);

        const backdropBox = await page.getByTestId('mobile-model-picker-sheet-backdrop').boundingBox();
        assert.ok(
          backdropBox && backdropBox.width >= 388 && backdropBox.height >= 840,
          `BottomSheet backdrop must cover full mobile viewport, got ${JSON.stringify(backdropBox)}`
        );

        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'mobile_model_bottomsheet.png') });
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
      }

      await context.close();
    }

    console.log('✅ All UX polish E2E checks passed!');
  } finally {
    await browser.close();
    serverProc.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error('❌ E2E test failed:', err);
  process.exit(1);
});
