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

const UUID_PATH_RE = /^\/s\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

async function main() {
  const token = await loginApi();
  const browser = await launchChromium();

  try {
    // 1. Desktop (1280x800): Direct UUID links + "Последние" tab + direct /s/<uuid> reload
    console.log('1. Testing Desktop (1280x800): UUID links & Recent tab...');
    let sampleSessionHref = null;
    let sampleSessionTitle = null;
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await context.addInitScript((t) => {
        localStorage.setItem('pm_token', t);
      }, token);
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(`${BASE_URL}/?project=project-management`, { waitUntil: 'networkidle' });

      // Click "Последние" scope tab in sidebar -> projects list must be hidden!
      const recentTab = page.getByTestId('sidebar-scope-recent');
      await recentTab.waitFor({ state: 'visible', timeout: 10000 });
      const tabBox = await recentTab.boundingBox();
      assert.ok(tabBox && tabBox.width >= 50 && tabBox.height >= 24, 'Recent scope tab must have valid geometry');
      await recentTab.click();
      await page.waitForTimeout(200);

      assert.equal(
        await page.getByTestId('projects-sidebar-section').count(),
        0,
        'Desktop projects list must be hidden when "Последние" scope is active'
      );

      const recentGroup = page.getByTestId('sidebar-group-recent');
      await recentGroup.waitFor({ state: 'visible', timeout: 10000 });

      const firstItem = recentGroup.locator('[data-testid="conversation-item"]').first();
      await firstItem.waitFor({ state: 'visible', timeout: 10000 });
      sampleSessionHref = await firstItem.getAttribute('href');
      sampleSessionTitle = (await firstItem.textContent())?.trim() || '';
      assert.ok(sampleSessionHref && UUID_PATH_RE.test(sampleSessionHref), `Session link must be /s/<uuid>, got: ${sampleSessionHref}`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'recent_sessions_desktop.png'),
        fullPage: false
      });

      // Click the session -> URL must update to /s/<uuid>
      await firstItem.click();
      await page.waitForTimeout(500);
      const currentPath = new URL(page.url()).pathname;
      assert.equal(currentPath, sampleSessionHref, `Browser URL must update to ${sampleSessionHref}, got ${currentPath}`);

      assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
      await context.close();
      console.log(`   ✓ Desktop Recent tab & UUID URL sync OK (${sampleSessionHref})`);
    }

    // 2. Direct open /s/<uuid> in a brand new Desktop context
    console.log(`2. Testing direct URL load (${sampleSessionHref})...`);
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await context.addInitScript((t) => {
        localStorage.setItem('pm_token', t);
      }, token);
      const page = await context.newPage();
      await page.goto(`${BASE_URL}${sampleSessionHref}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(700);
      const finalPath = new URL(page.url()).pathname;
      assert.equal(finalPath, sampleSessionHref, `Direct URL must stay at ${sampleSessionHref}, got ${finalPath}`);

      // Verify message area rendered
      const messagesArea = page.locator('[data-testid="message-result-content"], [data-testid="chat-messages-area"]').first();
      await messagesArea.waitFor({ state: 'visible', timeout: 10000 });
      await context.close();
      console.log('   ✓ Direct /s/<uuid> load restored session OK');
    }

    // 3. Mobile (390x844): Horizontal project strip sorting + Recent tab + Direct UUID URL
    console.log('3. Testing Mobile (390x844): Project strip sorting & Recent tab...');
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await context.addInitScript((t) => {
        localStorage.setItem('pm_token', t);
      }, token);
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(`${BASE_URL}/?project=project-management`, { waitUntil: 'networkidle' });
      await page.getByTestId('mobile-sessions-inbox').waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForTimeout(500);

      // Verify project strip sorting: selected (0) -> running (1) -> waiting (2) -> idle (3)
      const strip = page.getByTestId('mobile-projects-strip');
      await strip.waitFor({ state: 'visible', timeout: 10000 });
      const stripBox = await strip.boundingBox();
      assert.ok(stripBox && stripBox.width >= 300 && stripBox.height >= 28, 'Mobile project strip must be visible');

      const pillMeta = await strip.locator('[data-project-pill="true"]').evaluateAll((els) =>
        els.map((el) => ({
          id: el.getAttribute('data-project-id'),
          group: el.getAttribute('data-project-sort-group')
        }))
      );
      assert.ok(pillMeta.length >= 2, 'Must have at least 2 projects in mobile strip');
      assert.equal(pillMeta[0].id, 'project-management', `First project must be selected ('project-management'), got: ${pillMeta[0].id}`);
      assert.equal(pillMeta[0].group, 'selected', `First project group must be 'selected', got: ${pillMeta[0].group}`);

      const orderMap = { selected: 0, running: 1, waiting: 2, idle: 3 };
      for (let i = 1; i < pillMeta.length; i += 1) {
        assert.ok(
          orderMap[pillMeta[i - 1].group] <= orderMap[pillMeta[i].group],
          `Project strip order violated at index ${i}: ${JSON.stringify(pillMeta)}`
        );
      }
      console.log(`   ✓ Initial mobile project order OK: ${pillMeta.map((p) => `${p.id}(${p.group})`).join(' -> ')}`);

      // Click the last project in the strip -> it must move to index 0 ('selected')!
      const secondProjId = pillMeta[pillMeta.length - 1].id;
      const targetPill = page.getByTestId(`mobile-project-pill-${secondProjId}`);
      await targetPill.scrollIntoViewIfNeeded();
      await targetPill.click();
      await page.waitForTimeout(400);

      const newFirst = await strip.locator('[data-project-pill="true"]').first().evaluate((el) => ({
        id: el.getAttribute('data-project-id'),
        group: el.getAttribute('data-project-sort-group')
      }));
      assert.equal(newFirst.id, secondProjId, `Newly selected project ${secondProjId} must move to first position, got ${newFirst.id}`);
      assert.equal(newFirst.group, 'selected');
      console.log(`   ✓ Re-selected project '${secondProjId}' moved to index 0 OK`);

      // Click "Последние" scope tab on Mobile -> horizontal project strip must be hidden!
      const mobRecentTab = page.getByTestId('inbox-scope-recent');
      await mobRecentTab.waitFor({ state: 'visible', timeout: 10000 });
      await mobRecentTab.click();
      await page.waitForTimeout(250);

      assert.equal(
        await page.getByTestId('mobile-projects-strip').count(),
        0,
        'Mobile horizontal projects strip must be hidden when "Последние" scope is active'
      );

      const mobRecentGroup = page.getByTestId('inbox-group-recent');
      await mobRecentGroup.waitFor({ state: 'visible', timeout: 10000 });

      const firstMobLink = await mobRecentGroup.locator('a[data-session-id]').first().getAttribute('href');
      assert.ok(firstMobLink && UUID_PATH_RE.test(firstMobLink), `Mobile recent session must have /s/<uuid> href, got: ${firstMobLink}`);

      const mobOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(mobOverflow <= 2, `Mobile horizontal overflow: ${mobOverflow}px`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'mobile_projects_sort_and_recent.png'),
        fullPage: false
      });

      // Open direct /s/<uuid> on mobile -> should open chat view directly
      await page.goto(`${BASE_URL}${sampleSessionHref}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(700);
      assert.equal(new URL(page.url()).pathname, sampleSessionHref);
      const mobChatOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(mobChatOverflow <= 2, `Mobile chat horizontal overflow: ${mobChatOverflow}px`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'mobile_direct_session_url.png'),
        fullPage: false
      });

      assert.equal(pageErrors.length, 0, `Unexpected mobile page errors: ${pageErrors.join('; ')}`);
      await context.close();
      console.log(`   ✓ Mobile Recent tab & direct /s/<uuid> OK (overflow=${mobOverflow}px/${mobChatOverflow}px)`);
    }

    console.log('\n✅ ALL SESSION URL, RECENT TAB & MOBILE PROJECT SORT CHECKS PASSED!');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
