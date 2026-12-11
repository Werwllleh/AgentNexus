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
          title: 'Тестовая презентация',
          subtitle: 'Тестовая презентация со случайным наполнением для проверки верстки и визуального стиля',
          theme: 'dark',
          slides: [
            {
              layout: 'title',
              badge: 'ДЕМОНСТРАЦИОННЫЙ МАКЕТ',
              title: 'Добро пожаловать',
              subtitle: 'Тестовая презентация со случайным наполнением для проверки верстки и визуального стиля'
            },
            {
              layout: 'metrics',
              badge: 'ПОКАЗАТЕЛИ',
              title: 'Ключевые метрики',
              metrics: [
                { value: '99.9%', label: 'Аптайм', description: 'Стабильная работа сервиса' },
                { value: '120 мс', label: 'Отклик', description: 'Среднее время ответа API' },
                { value: '5×', label: 'Ускорение', description: 'Оптимизация рендеринга' }
              ]
            },
            {
              layout: 'bullets',
              badge: 'ЗАДАЧИ',
              title: 'Основные цели',
              bullets: [
                'Мгновенный просмотр прямо в диалоге',
                'Редактирование текстов на месте с Undo/Redo',
                'Экспорт в PowerPoint (.pptx) в один клик'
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
    // Inline 16:9 slide deck card renders immediately in chat!
    const inlineDeck = page.locator('[data-testid="inline-slide-deck-card"]');
    await inlineDeck.waitFor({ state: 'visible', timeout: 10000 });
    await inlineDeck.scrollIntoViewIfNeeded();
    const stageBox = await page.locator('[data-testid="inline-slide-stage"]').boundingBox();
    assert.ok(stageBox && stageBox.width >= 400 && stageBox.height >= 200, `Desktop inline slide stage invalid size: ${JSON.stringify(stageBox)}`);
    assert.ok(stageBox.x >= 0 && stageBox.x + stageBox.width <= 1282, 'Desktop inline slide stage horizontal overflow');
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'document_studio_slides_desktop.png') });

    // Inline edit title -> Undo -> Redo -> Save
    const inlineTitleInput = page.locator('[data-testid="inline-slide-title-input"]');
    await inlineTitleInput.fill('Добро пожаловать в AgentNexus');
    await page.locator('[data-testid="inline-deck-undo-btn"]').click();
    assert.equal(await inlineTitleInput.inputValue(), 'Добро пожаловать', 'Undo must restore previous title');
    await page.locator('[data-testid="inline-deck-redo-btn"]').click();
    assert.equal(await inlineTitleInput.inputValue(), 'Добро пожаловать в AgentNexus', 'Redo must re-apply title');
    await page.locator('[data-testid="inline-deck-save-status"]').click();
    await page.waitForTimeout(400);
    const savedDeck = JSON.parse(fs.readFileSync(createdFiles[0], 'utf-8'));
    assert.equal(savedDeck.slides[0].title, 'Добро пожаловать в AgentNexus', 'Inline edited title must persist on disk');

    // Navigate to slide 2 (metrics) & open TRUE FULLSCREEN Canvas
    await page.locator('[data-testid="inline-deck-next-btn"]').click();
    assert.equal((await page.locator('[data-testid="inline-deck-counter"]').innerText()).trim(), '2 из 3');
    await page.locator('[data-testid="inline-deck-prev-btn"]').click();
    await page.locator('[data-testid="inline-deck-fullscreen-btn"]').click();
    const slideFs = page.locator('[data-testid="inline-slide-deck-fullscreen"]');
    await slideFs.waitFor({ state: 'visible', timeout: 8000 });
    const fsBox = await slideFs.boundingBox();
    assert.ok(fsBox && fsBox.width >= 1270 && fsBox.height >= 780, `Fullscreen slide canvas must fill viewport: ${JSON.stringify(fsBox)}`);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'document_studio_fullscreen_slides_desktop.png') });
    await page.keyboard.press('Escape');
    await slideFs.waitFor({ state: 'hidden' });

    // Inline Word Doc card + True Fullscreen Canvas
    const docCard = page.locator('[data-testid="inline-doc-card"]');
    await docCard.waitFor({ state: 'visible', timeout: 8000 });
    await docCard.locator('[data-testid="inline-doc-mode-edit"]').click();
    await docCard.locator('[data-testid="inline-doc-textarea"]').waitFor({ state: 'visible', timeout: 5000 });
    await docCard.locator('[data-testid="inline-doc-mode-preview"]').click();
    await docCard.locator('[data-testid="inline-doc-fullscreen-btn"]').click();
    const docFs = page.locator('[data-testid="inline-doc-fullscreen"]');
    await docFs.waitFor({ state: 'visible', timeout: 8000 });
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'document_studio_fullscreen_doc_desktop.png') });
    await page.keyboard.press('Escape');
    await docFs.waitFor({ state: 'hidden' });

    // Inline Excel Sheet card + True Fullscreen Canvas
    const sheetCard = page.locator('[data-testid="inline-sheet-card"]');
    await sheetCard.waitFor({ state: 'visible', timeout: 8000 });
    await sheetCard.locator('[data-testid="inline-sheet-add-row-btn"]').click();
    await sheetCard.locator('[data-testid="inline-sheet-fullscreen-btn"]').click();
    const sheetFs = page.locator('[data-testid="inline-sheet-fullscreen"]');
    await sheetFs.waitFor({ state: 'visible', timeout: 8000 });
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'document_studio_fullscreen_sheet_desktop.png') });
    await page.keyboard.press('Escape');
    await sheetFs.waitFor({ state: 'hidden' });
    console.log('✓ Desktop (1280x800) Inline + True Fullscreen Slides, Word & Excel Canvas checks passed');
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
    await mPage.locator('[data-testid="inline-slide-deck-card"]').waitFor({ state: 'visible', timeout: 10000 });
    assertBoxInViewport(await mPage.locator('[data-testid="inline-slide-stage"]').boundingBox(), 'Mobile inline slide stage', 390, 844, { minW: 260, minH: 140 });
    const mobileOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(mobileOverflow, false, 'Mobile Inline Slide Deck must not have horizontal overflow');
    await mPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'document_studio_slides_mobile.png') });
    console.log('✓ Mobile (390x844) Inline Slide Deck visual & bounds checks passed');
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
