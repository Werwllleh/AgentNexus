/**
 * Witty, friendly Russian working status phrases displayed while an agent is running.
 * Always active across all modes (Projects, AI Chat, Plan, Auto).
 * Automatically hydrated from `/api/jokes` (which auto-replenishes every 3 days on the server).
 */
export const AGENT_WORKING_JOKES: string[] = [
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

let cachedJokes: string[] = [...AGENT_WORKING_JOKES];
let jokesFetchPromise: Promise<string[]> | null = null;
let lastLoadedAt = 0;
const JOKES_CLIENT_TTL_MS = 60 * 60 * 1000; // Refresh from server at most once per hour

export function getActiveJokes(): string[] {
  return cachedJokes;
}

export async function loadServerJokes(): Promise<string[]> {
  if (typeof window === 'undefined') return cachedJokes;
  if (lastLoadedAt && Date.now() - lastLoadedAt < JOKES_CLIENT_TTL_MS) {
    return cachedJokes;
  }
  if (jokesFetchPromise) return jokesFetchPromise;

  jokesFetchPromise = (async () => {
    try {
      const token = localStorage.getItem('pm_token');
      const res = await fetch('/api/jokes', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include'
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.jokes) && data.jokes.length > 0) {
          cachedJokes = data.jokes;
          lastLoadedAt = Date.now();
        }
      }
    } catch {
      // keep local fallback silently
    } finally {
      jokesFetchPromise = null;
    }
    return cachedJokes;
  })();

  return jokesFetchPromise;
}

export function pickNextJokeIndex(currentIndex: number, total = cachedJokes.length): number {
  if (total <= 1) return 0;
  let next = Math.floor(Math.random() * total);
  if (next === currentIndex) {
    next = (currentIndex + 1) % total;
  }
  return next;
}
