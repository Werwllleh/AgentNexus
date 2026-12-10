# AgentNexus (`project-management`) — карта проекта

## Назначение и стек
**AgentNexus** (`https://pm.proaaa.ru`) — веб-студия и мульти-агентный оркестратор (Gemini Antigravity, Claude Code, OpenAI/Codex) для автономной разработки проектов в `/home/alex/apps`.
- **Стек:** Node.js backend (`server/src/`) + React / TypeScript / Vite frontend (`client/src/`) + Python PTY-мост (`pty_bridge.py`) + Telegram-бот + Playwright E2E тесты (`tests/`).

## Runtime и порты
- **PM2:** процесс `gemini-hub` (`ecosystem.config.cjs`, `server/src/index.js`, порт `:3050`, `APPS_DIR=/home/alex/apps`).
- **Nginx:** `/etc/nginx/sites-available/pm.proaaa.ru.conf` -> `127.0.0.1:3050`.

## Карта ключевых модулей
- `server/src/index.js` — HTTP/WebSocket сервер и API-роуты
- `server/src/sessionManager.js`, `engines/`, `cliSessionImporter.js` — управление AI-сессиями и адаптеры CLI-движков
- `server/src/auth.js`, `rbac.js`, `adminRoutes.js`, `accountManager.js` — авторизация, роли, администрирование и мультиаккаунты подписок (`agy`, `claude`, `openai`)
- `server/src/guardrails.js`, `projectScopeGuard.js` — защита границ проектов и безопасности
- `server/src/projectManager.js`, `fileExplorer.js`, `terminalManager.js`, `pty_bridge.py`, `worktreeManager.js`, `versionManager.js`, `devPreview.js` — работа с проектами, файлами, PTY-терминалом и git worktree
- `server/src/db.js`, `tokenStatsManager.js`, `documentExporter.js`, `systemMetrics.js`, `telegramBot.js`, `jokesManager.js`, `envLoader.js` — БД и UX-телеметрия, аналитика расхода токенов (`agy`), экспорт документов песочницы (`.pptx`/`.docx`/`.xlsx`), метрики сервера, Telegram-бот и автопополняемая коллекция статусов (`/api/jokes`)
- `client/src/` — React UI (`App.tsx`, `components/`, `services/`, `types.ts`, `index.css`)
- `tests/` — автотесты и общий серверный хелпер `playwrightHelper.mjs` (глобальный Playwright + `~/.playwright-browsers`)

## Основные команды
```bash
npm run dev:server                  # Запуск backend в dev-режиме
npm run dev:client                  # Запуск Vite dev-сервера
npm run build:client                # Сборка фронтенда (client/)
npm run set-password                # Установка/сброс пароля пользователя
npm run projects                    # CLI-управление проектами
pm2 restart gemini-hub              # Перезапуск production-процесса
```

## Критичные инварианты (Self-Hosting `gemini-hub`)
- **Никогда не перезапускать `gemini-hub` внутри хода с основной задачей (даже через отложенный `sleep`):** текущая AI-сессия запущена как дочерний процесс `gemini-hub`, поэтому рестарт может прервать финальный ответ и пометить сообщение статусом `остановлено`. При правках только фронтенда (`npm run build:client`) рестарт не нужен — сервер подхватывает новый `server/public/` динамически. При правках бэкенда сначала полностью завершить тесты (на временном порту), закрыть шаги плана и отдать финальный ответ, а `pm2 restart gemini-hub` (с `PM2_HOME=/home/alex/.pm2` и NVM в `PATH`) выполнять **только отдельным коротким запросом после ответа пользователя**.

## Переменные окружения и документация
- Шаблон переменных окружения: [`.env.example`](./.env.example). Подробное описание платформы: [`README.md`](./README.md).
- Значения секретов хранятся в `.env` и в документацию не записываются.
