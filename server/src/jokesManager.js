import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import util from 'node:util';
import { dbRepo } from './db.js';
import { engineRegistry } from './engines/engineRegistry.js';

const execFileAsync = util.promisify(execFile);

const REFRESH_INTERVAL_MS = 3 * 24 * 60 * 60 * 1000; // Auto-replenish every 3 days
const CHECK_PERIOD_MS = 6 * 60 * 60 * 1000; // Check every 6 hours
const MAX_JOKES_IN_DB = 240;

export const SEED_STATUS_JOKES = [
  'Открываю заметки, забываю зачем открыл',
  'Пью чертовски хороший кофе',
  'Прикидываю по байесовской статистике',
  'Истина где-то рядом, ищу',
  'Убеждаю TypeScript, что я не верблюд',
  'Читаю документацию (ладно, шучу, смотрю исходники)',
  'Договариваюсь с кешем о перемирии',
  'Ищу ту самую точку с запятой, которая всё сломала',
  'Подкручиваю шестерёнки нейросети',
  'Проверяю, не сломалось ли то, что работало',
  'Распутываю спагетти-код вилкой',
  'Спрашиваю у git blame, кто это вообще написал',
  'Завариваю виртуальный эспрессо для ускорения',
  'Считаю токены на пальцах обеих рук',
  'Перекладываю байты из пустого в порожнее (с пользой)',
  'Делаю умное лицо и листаю логи',
  'Пытаюсь понять, фича это или баг',
  'Протираю стек вызовов от пыли',
  'Грею видеокарту ради красивого ответа',
  'Собираю пазл без картинки на коробке',
  'Медитирую на красные строки в консоли',
  'Проверяю гипотезу методом научного тыка',
  'Полирую пиксели до зеркального блеска',
  'Отгоняю баги веником от продакшена',
  'Вспоминаю, куда положил нужную переменную',
  'Уговариваю асинхронный код подождать своей очереди',
  'Заглядываю под капот и киваю с понимающим видом',
  'Ищу элегантное решение вместо костыля (почти нашёл)',
  'Сверяю часы с сервером и здравым смыслом',
  'Разгоняю облака над архитектурой',
  'Шепчу компилятору добрые слова',
  'Прокладываю кратчайший путь через node_modules',
  'Превращаю кофеин и электричество в чистый код',
  'Навожу порядок, пока никто не смотрит',
  'Сдуваю пыль со старых коммитов',
  'Ищу смысл жизни в stack trace',
  'Проверяю, точно ли это не кеш браузера',
  'Успокаиваю линтер тёплыми словами',
  'Складываю пазл из промисов и колбэков',
  'Перевожу с технического на человеческий',
  'Ловлю гонку состояний сачком',
  'Делаю вид, что всё идёт по плану',
  'Подбираю ключи к чужому API',
  'Настраиваю фэншуй в файловой системе',
  'Причесываю регулярные выражения против шерсти',
  'Думаю быстрее, чем крутится кулер',
  'Стираю следы вчерашних экспериментов',
  'Взвешиваю компромиссы на аптекарских весах',
  'Учу сервер хорошим манерам',
  'Проверяю все углы, вдруг там притаился null',
  'Собираю волю и зависимости в кулак',
  'Вычисляю, кто съел всю оперативку',
  'Заглядываю за кулисы виртуальной машины',
  'Сверяю карту местности с реальным кодом',
  'Подмигиваю сборщику, чтобы не ругался',
  'Провожу техосмотр каждой строчки',
  'Охочусь на неуловимый undefined',
  'Пытаюсь вспомнить пароль от продакшена (шучу)',
  'Раскладываю всё по полочкам и папкам',
  'Считаю до бесконечности, уже почти закончил',
  'Перезагружаю вдохновение без потери контекста',
  'Навожу резкость на архитектуру проекта',
  'Слушаю, о чём шепчутся микросервисы',
  'Проверяю, не улетел ли деплой в космос',
  'Выравниваю пиксели по линейке',
  'Собираю мысли в единый коммит',
  'Ищу идеальный баланс между быстро и красиво',
  'Глажу базу данных, чтобы отвечала быстрее',
  'Заряжаю алгоритмы оптимизмом',
  'Почти готово — осталось прикрутить красоту'
];

let schedulerTimer = null;
let isGenerating = false;

export function ensureSeedJokes() {
  try {
    const added = dbRepo.addStatusJokes(SEED_STATUS_JOKES, 'seed');
    if (added > 0) {
      console.log(`[Jokes] Seeded ${added} status jokes into SQLite`);
    }
  } catch (err) {
    console.warn('[Jokes] Failed to seed jokes:', err.message);
  }
}

export function getAllJokes() {
  try {
    const rows = dbRepo.getStatusJokes();
    if (rows.length > 0) {
      return rows.map((r) => r.text);
    }
  } catch {
    // fallback
  }
  return SEED_STATUS_JOKES;
}

export async function generateFreshJokes({ force = false } = {}) {
  if (isGenerating) return { skipped: true, reason: 'already_running' };

  const existing = getAllJokes();
  if (!force && existing.length >= MAX_JOKES_IN_DB) {
    return { skipped: true, reason: 'cap_reached' };
  }

  const lastGen = dbRepo.getLastGeneratedJokeTime();
  if (!force && lastGen > 0 && Date.now() - lastGen < REFRESH_INTERVAL_MS) {
    return { skipped: true, reason: 'not_due_yet' };
  }

  const geminiBin =
    engineRegistry.get('gemini')?.binPath || path.join(os.homedir(), '.local', 'bin', 'agy');

  isGenerating = true;
  try {
    const sampleExisting = existing.slice(-15).join('; ');
    const prompt =
      'Придумай ровно 10 новых коротких, остроумных и добрых русских фраз-статусов для AI-агента-программиста во время работы ' +
      '(в духе «Открываю заметки, забываю зачем открыл», «Пью чертовски хороший кофе», «Прикидываю по байесовской статистике»). ' +
      'Требования: длина каждой фразы 16–52 символа, без точек в конце, без кавычек, без эмодзи, без повторения этих фраз: ' +
      `${sampleExisting}. ` +
      'Верни ТОЛЬКО валидный JSON-массив строк, без пояснений и markdown.';

    const { stdout } = await execFileAsync(
      geminiBin,
      ['-p', prompt, '--model', 'gemini-4-hydrogen-low', '--sandbox', '--disable-slash-commands', '--output-format', 'json'],
      { timeout: 35000, env: { ...process.env, TERM: 'dumb' } }
    );

    const parsed = JSON.parse(stdout);
    const rawText = String(parsed?.response || parsed?.result?.response || '').trim();
    const jsonMatch = rawText.match(/\[[\s\S]*\]/);
    if (!jsonMatch) {
      return { skipped: true, reason: 'no_json_array' };
    }

    const candidates = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(candidates)) {
      return { skipped: true, reason: 'invalid_array' };
    }

    const valid = candidates
      .map((item) => String(item || '').replace(/^[«"'–—\-\d.)\s]+|[»"'.,!;\s]+$/g, '').trim())
      .filter((s) => s.length >= 12 && s.length <= 58 && /[а-яё]/i.test(s));

    const added = dbRepo.addStatusJokes(valid, 'auto');
    console.log(`[Jokes] Auto-replenished ${added} fresh jokes (total: ${getAllJokes().length})`);
    return { skipped: false, added };
  } catch (err) {
    console.warn('[Jokes] Auto-generation failed:', err.message);
    return { skipped: true, reason: err.message };
  } finally {
    isGenerating = false;
  }
}

export function startJokesScheduler() {
  ensureSeedJokes();

  // Delayed initial check (2 min after boot so startup stays fast and light)
  const bootTimer = setTimeout(() => {
    generateFreshJokes().catch(() => {});
  }, 2 * 60 * 1000);
  bootTimer.unref?.();

  if (schedulerTimer) clearInterval(schedulerTimer);
  schedulerTimer = setInterval(() => {
    generateFreshJokes().catch(() => {});
  }, CHECK_PERIOD_MS);
  schedulerTimer.unref?.();
}
