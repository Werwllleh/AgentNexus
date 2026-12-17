import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launchChromium } from './playwrightHelper.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_FILE = path.join(ROOT_DIR, '.env');
const SCREENSHOTS_DIR = path.join(__dirname, 'screenshots', 'video_player');
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

const TEST_PORT = 3098;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

// Minimal valid ftyp+mdat MP4 binary payload (sufficient for MIME/Range/DOM video rendering checks)
const TINY_MP4_BASE64 =
  'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAAIZnJlZQAAAu1tZGF0AAACrgYF//+q3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE1NQ==';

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
    env: {
      ...process.env,
      HOME: process.env.HOME || '/home/alex',
      APPS_DIR: '/home/alex/apps',
      PORT: String(TEST_PORT),
      TELEGRAM_BOT_TOKEN: '',
    },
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
  const setCookie = res.headers.get('set-cookie') || '';
  const cookieHeader = setCookie.split(';')[0];
  const data = await res.json();
  return { token: data.token, cookieHeader };
}

async function main() {
  const serverProc = await startTempServer();
  const browser = await launchChromium();
  const uploadedFilesToClean = [];

  try {
    const { token, cookieHeader } = await loginApi();

    // 1. Upload test .mp4 and verify MIME + Range support on backend
    const uploadRes = await fetch(`${BASE_URL}/api/chats/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        Cookie: cookieHeader,
      },
      body: JSON.stringify({
        files: [{ name: 'demo-video.mp4', data: `data:video/mp4;base64,${TINY_MP4_BASE64}` }],
      }),
    });
    assert.equal(uploadRes.status, 200, 'Upload API must return 200');
    const uploadJson = await uploadRes.json();
    const uploadedFile = uploadJson.files?.[0];
    assert.ok(uploadedFile?.path, 'Upload response must include file path');
    const serverFilename = path.basename(uploadedFile.path);
    uploadedFilesToClean.push(uploadedFile.path);

    const getRes = await fetch(`${BASE_URL}/api/chats/uploads/${encodeURIComponent(serverFilename)}`, {
      headers: { Authorization: `Bearer ${token}`, Cookie: cookieHeader },
    });
    assert.equal(getRes.status, 200, 'GET uploaded video must return 200');
    assert.match(getRes.headers.get('content-type') || '', /video\/mp4/i, 'Content-Type must be video/mp4');

    const rangeRes = await fetch(`${BASE_URL}/api/chats/uploads/${encodeURIComponent(serverFilename)}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Cookie: cookieHeader,
        Range: 'bytes=0-15',
      },
    });
    assert.equal(rangeRes.status, 206, 'Range request must return 206 Partial Content');
    assert.ok(rangeRes.headers.get('content-range'), 'Range response must include Content-Range');
    console.log('[PASS] Backend /api/chats/uploads serves video/mp4 with 206 Range support');

    // Mock conversation containing both inline user video and agent markdown video link
    const mockConvId = '11111111-2222-4333-8444-555555555555';
    const mockMessages = [
      {
        id: 'msg-user-video-1',
        role: 'user',
        content:
          `[[INLINE_ATTACH:1|demo-video.mp4]]\n\nВот видео для проверки\n\n### 📎 Прикрепленный файл: \`demo-video.mp4\` (1.2 MB)\nПуть на сервере: \`${uploadedFile.path}\``,
        timestamp: Date.now() - 5000,
        status: 'done',
      },
      {
        id: 'msg-agent-video-1',
        role: 'assistant',
        content: `Готово, вот ссылка на видео с встроенным плеером:\n\n[demo-video.mp4](/api/chats/uploads/${serverFilename})`,
        timestamp: Date.now() - 2000,
        status: 'done',
      },
    ];

    async function runViewportChecks(viewport, prefix) {
      const context = await browser.newContext({ viewport });
      await context.addInitScript((t) => {
        localStorage.setItem('pm_token', t);
      }, token);
      await context.addCookies([
        {
          name: cookieHeader.split('=')[0] || 'pm_token',
          value: cookieHeader.split('=').slice(1).join('=') || token,
          domain: '127.0.0.1',
          path: '/',
        },
      ]);
      const page = await context.newPage();

      // Mock conversation detail & draft for our test conversation
      await page.route(`**/api/conversations/${mockConvId}/draft*`, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ draft: null }),
        });
      });
      await page.route(`**/api/conversations/${mockConvId}`, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: mockConvId,
            title: 'Тест видеоплеера',
            project_id: 'chat-general',
            mode: 'chat_only',
            engine: 'gemini',
            isRunning: false,
            created_at: Date.now() - 10000,
            updated_at: Date.now() - 2000,
            messages: mockMessages,
          }),
        });
      });

      await page.goto(`${BASE_URL}/s/${mockConvId}`, { waitUntil: 'networkidle' });

      // Wait for user inline video card and agent video card
      const userVideoCard = page.locator('[data-testid="inline-user-video-card"]').first();
      const userVideoPlayer = page.locator('[data-testid="inline-user-video-player"]').first();
      const agentVideoCard = page.locator('[data-testid="agent-video-card"]').first();
      const agentVideoPlayer = agentVideoCard.locator('video').first();

      await userVideoCard.waitFor({ state: 'visible', timeout: 10000 });
      await agentVideoCard.waitFor({ state: 'visible', timeout: 10000 });

      const userBox = await userVideoPlayer.boundingBox();
      assert.ok(userBox && userBox.width >= 180 && userBox.height >= 80, `${prefix} user video boundingBox invalid: ${JSON.stringify(userBox)}`);

      const agentBox = await agentVideoPlayer.boundingBox();
      assert.ok(agentBox && agentBox.width >= 180 && agentBox.height >= 80, `${prefix} agent video boundingBox invalid: ${JSON.stringify(agentBox)}`);

      // Check no horizontal overflow
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      assert.ok(
        overflow.scrollWidth <= overflow.innerWidth + 2,
        `${prefix} horizontal overflow detected: scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`
      );

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, `${prefix}_chat_video.png`),
        fullPage: false,
      });

      // Test PromptInput video chip + lightbox preview on Desktop
      if (prefix === 'desktop') {
        const tmpMp4Path = path.join(SCREENSHOTS_DIR, 'composer_sample.mp4');
        fs.writeFileSync(tmpMp4Path, Buffer.from(TINY_MP4_BASE64, 'base64'));
        try {
          const fileInput = page.locator('input[type="file"]').first();
          await fileInput.setInputFiles(tmpMp4Path);

          const videoChip = page.locator('.inline-attach-chip--video').first();
          await videoChip.waitFor({ state: 'visible', timeout: 10000 });
          // Wait for upload to complete
          await page.waitForFunction(
            () => {
              const el = document.querySelector('.inline-attach-chip--video');
              return el && el.getAttribute('data-upload-status') === 'uploaded';
            },
            { timeout: 10000 }
          );

          const chipBox = await videoChip.boundingBox();
          assert.ok(chipBox && chipBox.width >= 80 && chipBox.height >= 28, `Composer video chip box invalid: ${JSON.stringify(chipBox)}`);

          // Click video chip to open composer video lightbox
          await videoChip.click();
          const lightboxVideo = page.locator('[data-testid="composer-video-lightbox-player"]');
          await lightboxVideo.waitFor({ state: 'visible', timeout: 5000 });
          const lbBox = await lightboxVideo.boundingBox();
          assert.ok(lbBox && lbBox.width >= 180 && lbBox.height >= 80, `Lightbox video box invalid: ${JSON.stringify(lbBox)}`);

          await page.screenshot({
            path: path.join(SCREENSHOTS_DIR, 'desktop_composer_lightbox.png'),
            fullPage: false,
          });

          await page.locator('[data-testid="composer-image-lightbox-close"]').click();
          await lightboxVideo.waitFor({ state: 'hidden', timeout: 5000 });
          console.log('[PASS] Composer video chip + video lightbox preview');
        } finally {
          if (fs.existsSync(tmpMp4Path)) fs.unlinkSync(tmpMp4Path);
        }
      }

      console.log(
        `[PASS] ${prefix} (${viewport.width}x${viewport.height}) userVideo=${Math.round(userBox.width)}x${Math.round(userBox.height)}, agentVideo=${Math.round(agentBox.width)}x${Math.round(agentBox.height)}`
      );
      await context.close();
    }

    await runViewportChecks({ width: 1280, height: 800 }, 'desktop');
    await runViewportChecks({ width: 390, height: 844 }, 'mobile');
  } finally {
    await browser.close();
    serverProc.kill('SIGTERM');
    for (const p of uploadedFilesToClean) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {}
    }
  }
}

main().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
