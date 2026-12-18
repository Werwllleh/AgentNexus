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
- `server/src/auth.js`, `rbac.js`, `adminRoutes.js`, `accountManager.js`, `apiGateway.js` — авторизация, роли, администрирование, мультиаккаунты подписок (`agy`, `claude`, `openai`) и OpenAI-совместимый AI-шлюз (`/api/v1/models`, `/api/v1/chat/completions`, ключи `anx_...` + изолированные песочницы `doc.md`)
- `server/src/vault.js`, `remoteProxyGateway.js`, `remoteServerManager.js`, `securityPosture.js`, `anxdevkitIpcHub.js`, `anxdevkitMcpBridge.js`, `devkit/` — удалённые серверы и беспривилегированный `Anxdevkit` (Zero-Secret Control Plane, HKDF + AES-256-GCM + AAD, SSH Host Key Pinning, Ed25519-подпись RPC, обязательный анти-SSRF прокси с per-turn auth, аудит QGA/SSHD + контроль дрейфа `authorized_keys` и Kill-Switch)
- `server/src/guardrails.js`, `projectScopeGuard.js`, `uxReranker.js` — защита границ проектов, re-ranking пограничных карточек вопросов и preflight-проверок, безопасность
- `server/src/projectManager.js`, `fileExplorer.js`, `terminalManager.js`, `pty_bridge.py`, `worktreeManager.js`, `versionManager.js`, `devPreview.js` — работа с проектами, файлами, PTY-терминалом и git worktree (локально и удалённо через `Anxdevkit`)
- `server/src/db.js`, `tokenStatsManager.js`, `documentExporter.js`, `systemMetrics.js`, `pm2Manager.js`, `voiceTranscriber.js`, `telegramBot.js`, `jokesManager.js`, `envLoader.js` — БД и UX-телеметрия, аналитика расхода токенов (`agy`), экспорт документов песочницы (`.pptx`/`.docx`/`.xlsx`), метрики сервера, логи/процессы PM2, транскрибация голоса (`Hydrogen`), Telegram-бот и автопополняемая коллекция статусов (`/api/jokes`)
- `client/src/` — React UI (`App.tsx`, `components/`, `services/`, `types.ts`, `index.css`); SPA-роуты: `/chat`, `/projects`, `/projects/<id>`, `/me`, `/me/<tab>` (включая `/me/servers`), `/s/<uuid>`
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
- **Автоматический безопасный рестарт `gemini-hub` после завершения ответа:** текущая AI-сессия запущена как дочерний процесс `gemini-hub`, поэтому синхронный `pm2 restart` или короткий `sleep` в середине ответа оборвёт генерацию. При правках только фронтенда (`npm run build:client`) рестарт не нужен — `server/public/` подхватывается динамически. При правках бэкенда сначала завершить тесты (на временном порту) и закрыть шаги плана, а в самом конце создать файл-флаг `touch server/data/.pending-restart`: `sessionManager.js` сам отследит момент, когда **все** активные AI-сессии полностью завершат генерацию (`status = 'done'` и WebSocket `done` уйдёт клиенту), удалит флаг и через 1.2с мягко перезапустит `gemini-hub` через PM2 autorestart.
- **Экономия токенов без потери качества (выбор младших моделей):** для простых, шаблонных, массовых или чисто обзорных подзадач (генерация текстов/шуток, ресёрч файлов, форматирование, простые проверки) самостоятельно делегировать субагентам с младшими моделями (`flash_lite` / `flash`), оставляя старшую модель для сложной архитектуры, отладки и критичных изменений.

## Переменные окружения и документация
- Шаблон переменных окружения: [`.env.example`](./.env.example). Подробное описание платформы: [`README.md`](./README.md).
- Значения секретов хранятся в `.env` и в документацию не записываются.
