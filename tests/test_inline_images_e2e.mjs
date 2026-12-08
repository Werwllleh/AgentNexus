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

// Valid 1x1 purple PNG for realistic image attachment testing
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';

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
  console.log(`\n=== [${label}] Inline Images & Lightbox Verification (${width}x${height}) ===`);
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

  // Serve sample PNG for mocked inline upload URL
  await page.route('**/api/chats/uploads/mock_inline_image.png*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: Buffer.from(SAMPLE_PNG_BASE64, 'base64')
    });
  });

  // Inject a sent user message with an inline image right between "4." and "ты забыл плашку"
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
            id: 'mock-inline-img-user',
            conversation_id: body.id,
            role: 'user',
            content:
              '1. Количество вариантов скорости подъема должно быть как в оригинале\n' +
              '2. Надо сделать компактный вид и не отображать в мобильной версии\n' +
              '3. Короткие пояснения в вопросах не требуются\n' +
              '4.\n[[INLINE_ATTACH:1|image.png]]\nты забыл плашку в мобильной версии\n\n' +
              '### 📎 Прикрепленный файл: `image.png` (208.0 KB)\n' +
              'Путь на сервере: `/home/alex/apps/project-management/server/data/chats/uploads/mock_inline_image.png`',
            created_at: Date.now(),
            status: 'done'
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

  // Part A: Type into rich composer and insert an inline image chip right at cursor position
  const editor = page.getByTestId('prompt-textarea');
  await editor.waitFor({ state: 'visible', timeout: 10000 });
  await editor.click();
  await page.keyboard.type('1. Первый пункт');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('2. ');

  const fileInput = page.getByTestId('file-upload-input');
  await fileInput.setInputFiles({
    name: 'image.png',
    mimeType: 'image/png',
    buffer: Buffer.from(SAMPLE_PNG_BASE64, 'base64')
  });
  await page.waitForTimeout(300);
  await page.keyboard.type('ты забыл плашку в мобильной версии');

  const inlineChip = editor.locator('[data-inline-attachment-id]').first();
  await inlineChip.waitFor({ state: 'visible', timeout: 5000 });
  const chipBox = await inlineChip.boundingBox();
  assert.ok(chipBox && chipBox.width >= 90 && chipBox.height >= 36, `[${label}] inline chip bad box: ${JSON.stringify(chipBox)}`);
  console.log(`  ✓ Inline composer chip visible inside editor (${chipBox.width.toFixed(1)}x${chipBox.height.toFixed(1)}px)`);

  // Part B: Verify sent user message renders inline image card (and no duplicate bottom tray)
  const sentCard = page.getByTestId('inline-user-image-card').last();
  await sentCard.waitFor({ state: 'visible', timeout: 5000 });
  const sentBox = await sentCard.boundingBox();
  assert.ok(sentBox && sentBox.width >= 150 && sentBox.height >= 120, `[${label}] sent inline image card bad box: ${JSON.stringify(sentBox)}`);
  console.log(`  ✓ Sent inline image card visible (${sentBox.width.toFixed(1)}x${sentBox.height.toFixed(1)}px)`);

  const shotPath = path.join(SCREENSHOTS_DIR, `inline_images_${label}.png`);
  await page.screenshot({ path: shotPath });
  console.log(`  ✓ Screenshot saved: ${shotPath}`);

  // Part C: Click sent image -> verify fullscreen Lightbox Modal opens & closes cleanly
  await sentCard.click();
  const lightbox = page.getByTestId('image-lightbox-modal');
  await lightbox.waitFor({ state: 'visible', timeout: 5000 });
  const lbBox = await lightbox.boundingBox();
  assert.ok(lbBox && lbBox.width >= width - 4 && lbBox.height >= height - 4, `[${label}] lightbox bad box: ${JSON.stringify(lbBox)}`);
  console.log(`  ✓ Image lightbox modal opened fullscreen (${lbBox.width.toFixed(0)}x${lbBox.height.toFixed(0)}px)`);

  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  assert.equal(await lightbox.isVisible(), false, `[${label}] lightbox did not close on Escape`);
  console.log('  ✓ Image lightbox closed cleanly on Escape');

  // Verify chip removal via × button
  await inlineChip.locator('[data-remove-attachment-id]').click();
  await page.waitForTimeout(200);
  assert.equal(await editor.locator('[data-inline-attachment-id]').count(), 0, `[${label}] chip not removed on × click`);
  console.log('  ✓ Inline chip removed cleanly via × button');

  const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
  assert.equal(hasOverflow, false, `[${label}] Horizontal overflow!`);
  assert.equal(consoleErrors.length, 0, `[${label}] Console errors: ${consoleErrors.join('; ')}`);
  console.log('  ✓ Zero horizontal overflow & zero console errors');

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
  console.log('\n✅ ALL INLINE IMAGES & LIGHTBOX E2E CHECKS PASSED!');
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
