import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launchChromium } from './playwrightHelper.mjs';
import { db, dbRepo } from '../server/src/db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SCREENSHOTS_DIR = path.join(__dirname, 'screenshots');
const SANDBOX_DIR = path.join(ROOT_DIR, 'server', 'data', 'chats', 'users', 'superadmin');
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
fs.mkdirSync(SANDBOX_DIR, { recursive: true });

const PORT = 3196;
const BASE_URL = `http://127.0.0.1:${PORT}`;

async function waitForHealth(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not become healthy at ${url}`);
}

function assertBoxInViewport(box, label, vw, vh, { minW = 100, minH = 40 } = {}) {
  assert.ok(box, `${label}: boundingBox() is null`);
  assert.ok(box.width >= minW, `${label}: width ${box.width} < ${minW}`);
  assert.ok(box.height >= minH, `${label}: height ${box.height} < ${minH}`);
  assert.ok(box.x >= -1 && box.x + box.width <= vw + 2, `${label}: horizontal overflow (${box.x}..${box.x + box.width} vs ${vw})`);
  assert.ok(box.y >= -1 && box.y + box.height <= vh + 2, `${label}: vertical overflow (${box.y}..${box.y + box.height} vs ${vh})`);
}

async function run() {
  const serverProc = spawn('node', ['server/src/index.js'], {
    cwd: ROOT_DIR,
    env: { ...process.env, PORT: String(PORT), DISABLE_TELEGRAM_BOT: 'true' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const testConvId = crypto.randomUUID();
  const testMsgId = crypto.randomUUID();
  const token = `e2e_studio_${crypto.randomBytes(24).toString('hex')}`;
  const nowTs = Date.now();

  const slideFile = 'e2e-bioethics.slides.json';
  const docFile = 'e2e-report.md';
  const sheetFile = 'e2e-budget.csv';
  const createdFiles = [
    path.join(SANDBOX_DIR, slideFile),
    path.join(SANDBOX_DIR, docFile),
    path.join(SANDBOX_DIR, sheetFile)
  ];

  db.prepare(
    'INSERT INTO sessions (token, user_id, created_at, expires_at, ip, user_agent, last_active_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(token, 'superadmin', nowTs, nowTs + 3600_000, '127.0.0.1', 'Playwright-Studio', nowTs);

  let browser;
  try {
    await waitForHealth(BASE_URL);

    // Seed 3 sandbox files: presentation, Word markdown, Excel CSV
    fs.writeFileSync(
      createdFiles[0],
      JSON.stringify(
        {
          title: 'История медицинской этики в России',
          subtitle: 'От древнерусской традиции к современной биоэтике',
          theme: 'indigo',
          slides: [
            {
              layout: 'title',
              badge: 'БИОЭТИКА · XI–XXI ВВ.',
              title: 'История медицинской этики в России',
              subtitle: 'От монастырского милосердия к современным комитетам'
            },
            {
              layout: 'bullets',
              badge: 'XIX ВЕК',
              title: 'Клинический гуманизм',
              bullets: [
                'М.Я. Мудров: «лечить не болезнь, а больного»',
                'Н.И. Пирогов: военно-полевая этика и разбор ошибок',
                'Ф.П. Гааз: «Спешите делать добро!»'
              ]
            }
          ]
        },
        null,
        2
      )
    );
    fs.writeFileSync(
      createdFiles[1],
      `# Отчёт по проекту\n\nКраткое резюме с **жирным текстом**.\n\n## Основные пункты\n- Пункт 1\n- Пункт 2\n\n| Этап | Статус |\n| --- | --- |\n| Этап 1 | Готово |\n`
    );
    fs.writeFileSync(
      createdFiles[2],
      `Статья,План,Факт\nСервер,1500,1450\nДомен,1200,1200\n`
    );

    // 1. Verify real binary exports (.pptx, .docx, .xlsx) return valid ZIP containers (PK signature)
    for (const [fn, fmt] of [
      [slideFile, 'pptx'],
      [docFile, 'docx'],
      [sheetFile, 'xlsx']
    ]) {
      const res = await fetch(`${BASE_URL}/api/chats/user-files/${encodeURIComponent(fn)}/export?format=${fmt}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.equal(res.status, 200, `Export ${fmt} must return 200`);
      const buf = Buffer.from(await res.arrayBuffer());
      assert.ok(buf.length > 2000, `Exported ${fmt} buffer too small: ${buf.length}`);
      assert.equal(buf[0], 0x50, `${fmt} must start with ZIP 'P'`);
      assert.equal(buf[1], 0x4b, `${fmt} must start with ZIP 'K'`);
    }
    console.log('✓ Server-side binary exports (.pptx, .docx, .xlsx) verified (valid Office OpenXML ZIPs)');

    // Seed a chat conversation referencing all 3 files
    dbRepo.createConversation(testConvId, 'project-management', 'Тест Document Studio', {
      engine: 'gemini',
      model: 'gemini-4-hydrogen-medium',
      ownerUserId: 'superadmin'
    });
    dbRepo.createMessage(
      testMsgId,
      testConvId,
      'assistant',
      `Подготовил все 3 файла:\n- [Презентация](/api/chats/user-files/${slideFile})\n- [Отчёт Word](/api/chats/user-files/${docFile})\n- [Таблица Excel](/api/chats/user-files/${sheetFile})`,
      'done',
      { engine: 'gemini', model: 'gemini-4-hydrogen-medium', createdAt: nowTs }
    );

    browser = await launchChromium();

    // =========================================================================
    // 2. DESKTOP (1280x800)
    // =========================================================================
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await desktopCtx.newPage();
    await page.addInitScript((tok) => {
      localStorage.setItem('pm_token', tok);
    }, token);

    await page.goto(`${BASE_URL}/s/${testConvId}`, { waitUntil: 'networkidle' });
    const cards = page.locator('[data-testid="document-studio-card"]');
    await cards.first().waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await cards.count(), 3, 'All 3 Document Studio cards must render');

    // Open Presentation Studio, edit title, save, verify persisted to disk
    await cards.nth(0).locator('[data-testid="open-document-studio-btn"]').click();
    const modal = page.locator('[data-testid="document-studio-modal"]');
    await modal.waitFor({ state: 'visible', timeout: 8000 });
    assertBoxInViewport(await page.locator('[data-testid="studio-slide-stage"]').boundingBox(), 'Desktop slide stage', 1280, 800, { minW: 400, minH: 200 });

    const titleInput = page.locator('[data-testid="studio-slide-title-input"]');
    await titleInput.fill('Обновлённый заголовок слайда E2E');
    await page.locator('[data-testid="studio-save-btn"]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="studio-save-btn"]')?.textContent?.includes('Сохранено'),
      null,
      { timeout: 5000 }
    );
    const savedDeck = JSON.parse(fs.readFileSync(createdFiles[0], 'utf-8'));
    assert.equal(savedDeck.slides[0].title, 'Обновлённый заголовок слайда E2E', 'Edited slide title must persist on disk');

    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'document_studio_slides_desktop.png') });
    await page.locator('[data-testid="studio-close-btn"]').click();
    await modal.waitFor({ state: 'hidden' });

    // Open Word Doc Studio & switch to Editor
    await cards.nth(1).locator('[data-testid="open-document-studio-btn"]').click();
    await page.locator('[data-testid="studio-doc-preview"]').waitFor({ state: 'visible', timeout: 8000 });
    await page.locator('[data-testid="doc-mode-edit-btn"]').click();
    await page.locator('[data-testid="studio-doc-textarea"]').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('[data-testid="studio-close-btn"]').click();
    await modal.waitFor({ state: 'hidden' });

    // Open Excel Sheet Studio & add row
    await cards.nth(2).locator('[data-testid="open-document-studio-btn"]').click();
    await page.locator('[data-testid="studio-add-row-btn"]').waitFor({ state: 'visible', timeout: 8000 });
    await page.locator('[data-testid="studio-add-row-btn"]').click();
    await page.locator('[data-testid="studio-close-btn"]').click();
    await modal.waitFor({ state: 'hidden' });
    console.log('✓ Desktop (1280x800) Slides + Word + Excel Studio interactive checks passed');
    await desktopCtx.close();

    // =========================================================================
    // 3. MOBILE (390x844)
    // =========================================================================
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true
    });
    const mPage = await mobileCtx.newPage();
    await mPage.addInitScript((tok) => {
      localStorage.setItem('pm_token', tok);
    }, token);

    await mPage.goto(`${BASE_URL}/s/${testConvId}`, { waitUntil: 'networkidle' });
    const mCards = mPage.locator('[data-testid="document-studio-card"]');
    await mCards.first().waitFor({ state: 'visible', timeout: 10000 });
    await mCards.nth(0).locator('[data-testid="open-document-studio-btn"]').click();
    await mPage.locator('[data-testid="studio-slide-stage"]').waitFor({ state: 'visible', timeout: 8000 });
    assertBoxInViewport(await mPage.locator('[data-testid="studio-slide-stage"]').boundingBox(), 'Mobile slide stage', 390, 844, { minW: 260, minH: 140 });
    const mobileOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(mobileOverflow, false, 'Mobile Document Studio must not have horizontal overflow');
    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'document_studio_slides_mobile.png') });
    console.log('✓ Mobile (390x844) Document Studio visual & bounds checks passed');
    await mobileCtx.close();

    console.log('✅ ALL DOCUMENT STUDIO (.pptx/.docx/.xlsx) E2E & VISUAL CHECKS PASSED!');
  } finally {
    if (browser) await browser.close().catch(() => {});
    for (const f of createdFiles) {
      try { fs.unlinkSync(f); } catch {}
    }
    try {
      dbRepo.deleteConversation(testConvId);
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    } catch {}
    serverProc.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('DOCUMENT STUDIO E2E FAILED:', err);
  process.exit(1);
});
