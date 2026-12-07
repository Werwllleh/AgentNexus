import './envLoader.js';
import { dbRepo } from './db.js';
import { hydrateUser, normalizeTelegramUsername } from './rbac.js';
import { logSecurityIncident } from './guardrails.js';

const TELEGRAM_API_BASE = 'https://api.telegram.org/bot';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

class TelegramBotService {
  constructor() {
    this.token = null;
    this.botInfo = null; // { id, username, first_name }
    this.running = false;
    this.pollingAbort = null;
    this.updateOffset = 0;
    this.pollTimer = null;
    this.lastError = null;
  }

  getToken() {
    return (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  }

  isConfigured() {
    return this.getToken().length > 10;
  }

  async apiCall(method, body = null, { signal = null, timeoutMs = 15000 } = {}) {
    const token = this.getToken();
    if (!token) {
      throw new Error('TELEGRAM_BOT_TOKEN не настроен');
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timeout);
        throw new Error('Aborted');
      }
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      const res = await fetch(`${TELEGRAM_API_BASE}${token}/${method}`, {
        method: body ? 'POST' : 'GET',
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });
      const data = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
      if (!data.ok) {
        const err = new Error(data.description || `Telegram API error (${method})`);
        err.errorCode = data.error_code;
        throw err;
      }
      return data.result;
    } finally {
      clearTimeout(timeout);
      if (signal) signal.removeEventListener('abort', onExternalAbort);
    }
  }

  async init() {
    if (!this.isConfigured()) {
      console.log('[TelegramBot] TELEGRAM_BOT_TOKEN не задан — бот отключён');
      return false;
    }

    try {
      const me = await this.apiCall('getMe', null, { timeoutMs: 10000 });
      this.botInfo = {
        id: me.id,
        username: me.username,
        firstName: me.first_name
      };
      this.lastError = null;
      console.log(`[TelegramBot] Подключён бот @${me.username} (${me.first_name})`);
      this.startPolling();
      return true;
    } catch (err) {
      this.lastError = err.message;
      console.error('[TelegramBot] Ошибка инициализации getMe:', err.message);
      return false;
    }
  }

  getBotInfo() {
    return {
      configured: this.isConfigured(),
      running: this.running,
      username: this.botInfo?.username || null,
      firstName: this.botInfo?.firstName || null,
      lastError: this.lastError
    };
  }

  buildInviteLink(inviteToken) {
    if (!this.botInfo?.username || !inviteToken) return null;
    return `https://t.me/${this.botInfo.username}?start=inv_${inviteToken}`;
  }

  buildAdminBindLink(bindToken) {
    if (!this.botInfo?.username || !bindToken) return null;
    return `https://t.me/${this.botInfo.username}?start=bind_admin_${bindToken}`;
  }

  getPublicPanelUrl() {
    const fromSettings = dbRepo.getAdminSetting('public_url', null);
    if (fromSettings && typeof fromSettings === 'string' && fromSettings.trim()) {
      return fromSettings.trim().replace(/\/+$/, '');
    }
    if (process.env.APP_PUBLIC_URL) {
      return process.env.APP_PUBLIC_URL.trim().replace(/\/+$/, '');
    }
    return null;
  }

  startPolling() {
    if (this.running || !this.isConfigured()) return;
    this.running = true;
    this.pollLoop();
  }

  stopPolling() {
    this.running = false;
    if (this.pollingAbort) {
      try {
        this.pollingAbort.abort();
      } catch {}
      this.pollingAbort = null;
    }
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async pollLoop() {
    if (!this.running) return;
    this.pollingAbort = new AbortController();

    try {
      const updates = await this.apiCall(
        'getUpdates',
        {
          offset: this.updateOffset,
          timeout: 25,
          allowed_updates: ['message', 'callback_query']
        },
        { signal: this.pollingAbort.signal, timeoutMs: 35000 }
      );

      this.lastError = null;
      if (Array.isArray(updates)) {
        for (const upd of updates) {
          if (typeof upd.update_id === 'number') {
            this.updateOffset = Math.max(this.updateOffset, upd.update_id + 1);
          }
          this.handleUpdate(upd).catch((err) => {
            console.error('[TelegramBot] Error handling update:', err.message);
          });
        }
      }

      if (this.running) {
        this.pollTimer = setTimeout(() => this.pollLoop(), 250);
        this.pollTimer.unref?.();
      }
    } catch (err) {
      if (!this.running) return;
      if (err.name === 'AbortError' || err.message === 'Aborted') return;
      this.lastError = err.message;
      const delay = err.errorCode === 409 ? 10000 : 3000;
      console.warn(`[TelegramBot] Polling error (${err.message}), retry in ${delay}ms`);
      this.pollTimer = setTimeout(() => this.pollLoop(), delay);
      this.pollTimer.unref?.();
    }
  }

  async sendMessage(chatId, htmlText, extra = {}) {
    if (!this.isConfigured() || !chatId) return null;
    try {
      return await this.apiCall('sendMessage', {
        chat_id: chatId,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...extra
      });
    } catch (err) {
      console.error(`[TelegramBot] Failed to sendMessage to ${chatId}:`, err.message);
      return null;
    }
  }

  async answerCallbackQuery(callbackQueryId, text = '', showAlert = false) {
    try {
      await this.apiCall('answerCallbackQuery', {
        callback_query_id: callbackQueryId,
        text,
        show_alert: showAlert
      });
    } catch {
      // ignore
    }
  }

  async handleUpdate(upd) {
    if (upd.callback_query) {
      await this.handleCallbackQuery(upd.callback_query);
      return;
    }

    const msg = upd.message;
    if (!msg || !msg.from || !msg.chat) return;

    const chatId = String(msg.chat.id);
    const tgId = String(msg.from.id);
    const tgUsername = normalizeTelegramUsername(msg.from.username || '');
    const tgFullName = [msg.from.first_name, msg.from.last_name].filter(Boolean).join(' ').trim();
    const text = (msg.text || '').trim();

    // Sync username if user already bound by telegram_id
    const existingById = dbRepo.getUserByTelegramId(tgId);
    if (existingById && tgUsername && existingById.telegram_username !== tgUsername) {
      try {
        dbRepo.updateUser(existingById.id, { telegram_username: tgUsername, telegram_chat_id: chatId });
      } catch {
        // ignore unique collision if another row has it
      }
    }

    if (text.startsWith('/start')) {
      const parts = text.split(/\s+/);
      const payload = parts[1] || '';
      await this.handleStartCommand({ chatId, tgId, tgUsername, tgFullName, payload });
      return;
    }

    if (text.startsWith('/status')) {
      await this.handleStatusCommand({ chatId, tgId, tgUsername });
      return;
    }

    // Friendly hint for other messages
    const user = existingById || (tgUsername ? dbRepo.getUserByTelegramUsername(tgUsername) : null);
    if (user && user.status === 'active') {
      await this.sendMessage(
        chatId,
        '🤖 <b>AgentNexus Bot</b>\nИспользуйте веб-панель для запроса кода входа или команду /status для проверки доступа и квот.'
      );
    } else {
      await this.sendMessage(
        chatId,
        '🔒 Доступ к панели <b>AgentNexus</b> выдаётся только по приглашению администратора.'
      );
    }
  }

  async handleStartCommand({ chatId, tgId, tgUsername, tgFullName, payload }) {
    const panelUrl = this.getPublicPanelUrl();

    // 1. SuperAdmin self-binding token: /start bind_admin_<token>
    if (payload.startsWith('bind_admin_')) {
      const bindToken = payload.slice('bind_admin_'.length).trim();
      const storedBind = dbRepo.getAdminSetting('superadmin_bind_token', null);
      if (!storedBind || storedBind.token !== bindToken || storedBind.expiresAt < Date.now()) {
        await this.sendMessage(chatId, '❌ Ссылка привязки суперадминистратора недействительна или истекла. Сгенерируйте новую в панели.');
        return;
      }

      const superAdmin = dbRepo.getSuperAdmin();
      if (!superAdmin) {
        await this.sendMessage(chatId, '❌ Учётная запись суперадминистратора не найдена.');
        return;
      }

      dbRepo.updateUser(superAdmin.id, {
        telegram_id: tgId,
        telegram_chat_id: chatId,
        telegram_username: tgUsername || superAdmin.telegram_username || null
      });
      dbRepo.setAdminSetting('superadmin_bind_token', null);

      await this.sendMessage(
        chatId,
        `✅ <b>Telegram успешно привязан к суперадминистратору!</b>\n\n` +
        `Аккаунт: <code>@${escapeHtml(tgUsername || tgId)}</code>\n` +
        `Теперь вы можете входить в панель по одноразовому коду в Telegram и будете получать мгновенные алерты безопасности.`
      );
      return;
    }

    // 2. Invite activation via deep link: /start inv_<token>
    if (payload.startsWith('inv_')) {
      const invToken = payload.slice('inv_'.length).trim();
      const invitedRow = dbRepo.getUserByInviteToken(invToken);
      if (!invitedRow) {
        await this.sendMessage(chatId, '❌ Приглашение не найдено или уже использовано.');
        return;
      }
      if (invitedRow.invite_expires_at && invitedRow.invite_expires_at < Date.now()) {
        await this.sendMessage(chatId, '⏰ Срок действия приглашения истёк. Попросите администратора перевыпустить ссылку.');
        return;
      }
      if (invitedRow.status === 'blocked') {
        await this.sendMessage(chatId, '⛔ Ваша учётная запись заблокирована администратором.');
        return;
      }

      // If invited for a specific @username, verify match!
      if (invitedRow.telegram_username && tgUsername && invitedRow.telegram_username.toLowerCase() !== tgUsername.toLowerCase()) {
        logSecurityIncident({
          ip: 'telegram',
          userId: invitedRow.id,
          prompt: `Invite token used by @${tgUsername} instead of @${invitedRow.telegram_username}`,
          category: 'invite_username_mismatch',
          reason: `Попытка активации приглашения для @${invitedRow.telegram_username} с другого аккаунта @${tgUsername}`
        });
        await this.sendSuperAdminAlert(
          'Попытка чужой активации приглашения',
          `Приглашение для <code>@${escapeHtml(invitedRow.telegram_username)}</code> попытался активировать <code>@${escapeHtml(tgUsername)}</code> (TG ID: <code>${tgId}</code>).`
        );
        await this.sendMessage(
          chatId,
          `⛔ Это приглашение выдано для аккаунта <code>@${escapeHtml(invitedRow.telegram_username)}</code>, а не для вашего Telegram.`
        );
        return;
      }

      // Prevent binding same Telegram ID to two accounts
      const clash = dbRepo.getUserByTelegramId(tgId);
      if (clash && clash.id !== invitedRow.id) {
        await this.sendMessage(chatId, '⚠️ Этот Telegram-аккаунт уже привязан к другой учётной записи AgentNexus.');
        return;
      }

      const updatedRow = dbRepo.updateUser(invitedRow.id, {
        telegram_id: tgId,
        telegram_chat_id: chatId,
        telegram_username: tgUsername || invitedRow.telegram_username,
        display_name: invitedRow.display_name || tgFullName || `@${tgUsername}`,
        status: 'active',
        invite_token: null,
        invite_expires_at: null
      });
      const hydrated = hydrateUser(updatedRow);

      await this.sendActivationWelcome(chatId, hydrated, panelUrl);
      await this.sendSuperAdminAlert(
        'Приглашение активировано',
        `Пользователь <b>${escapeHtml(hydrated.displayName)}</b> (<code>@${escapeHtml(hydrated.telegramUsername || tgId)}</code>) активировал доступ через бота.`
      );
      return;
    }

    // 3. Plain /start without token: match invited or existing user by telegram_id or @username
    let userRow = dbRepo.getUserByTelegramId(tgId);
    if (!userRow && tgUsername) {
      userRow = dbRepo.getUserByTelegramUsername(tgUsername);
    }

    if (!userRow) {
      await this.sendMessage(
        chatId,
        '🔒 <b>Доступ ограничен</b>\nВаш аккаунт не найден в списке приглашённых. Попросите администратора выслать приглашение.'
      );
      return;
    }

    if (userRow.status === 'blocked') {
      await this.sendMessage(chatId, '⛔ Ваша учётная запись заблокирована администратором.');
      return;
    }

    if (userRow.status === 'invited') {
      if (userRow.invite_expires_at && userRow.invite_expires_at < Date.now()) {
        await this.sendMessage(chatId, '⏰ Срок действия вашего приглашения истёк. Запросите новое у администратора.');
        return;
      }
      const updatedRow = dbRepo.updateUser(userRow.id, {
        telegram_id: tgId,
        telegram_chat_id: chatId,
        telegram_username: tgUsername || userRow.telegram_username,
        status: 'active',
        invite_token: null,
        invite_expires_at: null
      });
      const hydrated = hydrateUser(updatedRow);
      await this.sendActivationWelcome(chatId, hydrated, panelUrl);
      await this.sendSuperAdminAlert(
        'Приглашение активировано',
        `Пользователь <b>${escapeHtml(hydrated.displayName)}</b> (<code>@${escapeHtml(hydrated.telegramUsername || tgId)}</code>) активировал доступ через /start.`
      );
      return;
    }

    // Already active user
    if (!userRow.telegram_chat_id || userRow.telegram_chat_id !== chatId) {
      dbRepo.updateUser(userRow.id, { telegram_chat_id: chatId, telegram_id: tgId });
    }
    const hydrated = hydrateUser(userRow);
    await this.sendMessage(
      chatId,
      `👋 С возвращением, <b>${escapeHtml(hydrated.displayName)}</b>!\n\n` +
      `Ваш Telegram привязан к <b>AgentNexus</b>.\n` +
      `Для входа введите <code>@${escapeHtml(hydrated.telegramUsername || tgUsername)}</code> на странице авторизации — я пришлю одноразовый код.` +
      (panelUrl ? `\n\n🌐 Панель: ${escapeHtml(panelUrl)}` : '')
    );
  }

  async sendActivationWelcome(chatId, user, panelUrl) {
    const scopeLabel =
      user.isSuperAdmin
        ? 'Суперадминистратор'
        : user.accessScope === 'all_projects'
        ? 'Все проекты + AI Чат'
        : user.accessScope === 'selected_projects'
        ? `Выбранные проекты (${user.allowedProjects.length})`
        : 'Только AI Чат (Hydrogen)';

    await this.sendMessage(
      chatId,
      `🎉 <b>Добро пожаловать в AgentNexus, ${escapeHtml(user.displayName)}!</b>\n\n` +
      `Ваш доступ активирован.\n` +
      `• Уровень: <b>${escapeHtml(scopeLabel)}</b>\n` +
      `• Telegram: <code>@${escapeHtml(user.telegramUsername || user.telegramId)}</code>\n\n` +
      `Теперь перейдите в веб-панель, введите <code>@${escapeHtml(user.telegramUsername || '')}</code> — бот мгновенно пришлёт 6-значный код входа.` +
      (panelUrl ? `\n\n🌐 Панель: ${escapeHtml(panelUrl)}` : '')
    );
  }

  async handleStatusCommand({ chatId, tgId, tgUsername }) {
    const row = dbRepo.getUserByTelegramId(tgId) || (tgUsername ? dbRepo.getUserByTelegramUsername(tgUsername) : null);
    if (!row) {
      await this.sendMessage(chatId, '🔒 Вы не зарегистрированы в AgentNexus.');
      return;
    }
    const user = hydrateUser(row);
    const usage = dbRepo.getUserUsageCounts(user.id);
    const dailyStr = user.dailyRequestLimit ? `${usage.daily}/${user.dailyRequestLimit}` : `${usage.daily} (без лимита)`;
    const weeklyStr = user.weeklyRequestLimit ? `${usage.weekly}/${user.weeklyRequestLimit}` : `${usage.weekly} (без лимита)`;
    const expStr = user.expiresAt ? new Date(user.expiresAt).toLocaleString('ru-RU') : 'бессрочно';

    await this.sendMessage(
      chatId,
      `📊 <b>Статус доступа AgentNexus</b>\n\n` +
      `• Имя: <b>${escapeHtml(user.displayName)}</b>\n` +
      `• Статус: <code>${escapeHtml(user.status)}</code>\n` +
      `• Доступ: <code>${escapeHtml(user.accessScope)}</code>\n` +
      `• Запросы сегодня: <b>${dailyStr}</b>\n` +
      `• Запросы за 7 дней: <b>${weeklyStr}</b>\n` +
      `• Действует до: <code>${escapeHtml(expStr)}</code>`
    );
  }

  async handleCallbackQuery(cq) {
    const data = cq.data || '';
    const tgId = String(cq.from?.id || '');

    if (data.startsWith('deny_otp:')) {
      const otpId = data.slice('deny_otp:'.length).trim();
      const otp = dbRepo.getOtpById(otpId);
      if (!otp) {
        await this.answerCallbackQuery(cq.id, 'Код уже недействителен.');
        return;
      }
      const userRow = dbRepo.getUserById(otp.user_id);
      if (!userRow || (userRow.telegram_id && userRow.telegram_id !== tgId)) {
        await this.answerCallbackQuery(cq.id, 'Нет прав на отмену этого кода.', true);
        return;
      }

      dbRepo.consumeOtp(otpId);
      logSecurityIncident({
        ip: otp.ip || 'unknown',
        userId: userRow.id,
        prompt: `User reported unauthorized OTP login attempt from IP ${otp.ip || 'unknown'}`,
        category: 'unauthorized_otp_report',
        reason: 'Пользователь нажал «Это не я» под кодом входа в Telegram'
      });

      await this.answerCallbackQuery(cq.id, 'Код отменён! Администратор уведомлён.', true);
      if (cq.message?.chat?.id) {
        await this.sendMessage(
          String(cq.message.chat.id),
          `🛡 <b>Попытка входа заблокирована.</b>\nКод аннулирован, инцидент с IP <code>${escapeHtml(otp.ip || 'unknown')}</code> записан в журнал безопасности.`
        );
      }
      await this.sendSuperAdminAlert(
        'Пользователь отклонил попытку входа!',
        `Пользователь <b>${escapeHtml(userRow.display_name)}</b> (<code>@${escapeHtml(userRow.telegram_username || userRow.id)}</code>) нажал <b>«Это не я»</b>.\nIP: <code>${escapeHtml(otp.ip || 'unknown')}</code>\nUA: <code>${escapeHtml((otp.user_agent || '').slice(0, 120))}</code>`
      );
      return;
    }

    await this.answerCallbackQuery(cq.id);
  }

  async sendOtpCode(user, code, { ip, userAgent, otpId }) {
    if (!this.isConfigured()) {
      throw new Error('Telegram-бот не настроен на сервере');
    }
    if (!user.telegramChatId) {
      throw new Error('Telegram-бот ещё не активирован для этого пользователя');
    }

    const shortUa = (userAgent || 'Неизвестное устройство').slice(0, 90);
    const html =
      `🔐 <b>Код входа в AgentNexus:</b>\n\n` +
      `<code>${escapeHtml(code)}</code>\n\n` +
      `⏱ Действует <b>5 минут</b>.\n` +
      `🌐 IP: <code>${escapeHtml(ip || 'unknown')}</code>\n` +
      `💻 Устройство: <code>${escapeHtml(shortUa)}</code>\n\n` +
      `Никому не сообщайте этот код.`;

    const sent = await this.sendMessage(user.telegramChatId, html, {
      reply_markup: {
        inline_keyboard: [
          [{ text: '🚫 Это не я — отменить вход', callback_data: `deny_otp:${otpId}` }]
        ]
      }
    });
    if (!sent) {
      throw new Error('Не удалось отправить код в Telegram. Убедитесь, что бот не заблокирован.');
    }
    return true;
  }

  async sendSuperAdminAlert(title, detailsHtml) {
    if (!this.isConfigured()) return;
    try {
      const superAdmin = dbRepo.getSuperAdmin();
      if (!superAdmin || !superAdmin.telegram_chat_id) return;
      const html = `🚨 <b>[AgentNexus Security] ${escapeHtml(title)}</b>\n\n${detailsHtml}`;
      await this.sendMessage(superAdmin.telegram_chat_id, html);
    } catch (err) {
      console.warn('[TelegramBot] Failed to send superadmin alert:', err.message);
    }
  }

  async sendTaskNotification(userId, { type = 'done', projectName, conversationTitle, conversationId, projectId, summary }) {
    if (!this.isConfigured() || !userId) return;
    try {
      const row = dbRepo.getUserById(userId);
      if (!row || !row.telegram_chat_id || !row.telegram_notifications) return;
      const panelUrl = this.getPublicPanelUrl();
      const icon = type === 'question' ? '❓' : type === 'error' ? '⚠️' : '✅';
      const heading =
        type === 'question'
          ? 'Агент задал вопрос и ждёт ответа'
          : type === 'error'
          ? 'Задача завершилась с ошибкой'
          : 'Задача агента завершена';
      const snippet = (summary || '').replace(/\s+/g, ' ').trim().slice(0, 220);
      let linkLine = '';
      if (panelUrl && projectId) {
        const url = projectId === 'chat-general'
          ? `${panelUrl}/?mode=chat&conversation=${encodeURIComponent(conversationId || '')}`
          : `${panelUrl}/?project=${encodeURIComponent(projectId)}&conversation=${encodeURIComponent(conversationId || '')}`;
        linkLine = `\n\n🔗 <a href="${escapeHtml(url)}">Открыть диалог в панели</a>`;
      }

      const html =
        `${icon} <b>${heading}</b>\n` +
        `📁 ${escapeHtml(projectName || 'AgentNexus')} · <i>${escapeHtml(conversationTitle || 'Диалог')}</i>` +
        (snippet ? `\n\n${escapeHtml(snippet)}${snippet.length >= 220 ? '…' : ''}` : '') +
        linkLine;

      await this.sendMessage(row.telegram_chat_id, html);
    } catch (err) {
      console.warn('[TelegramBot] Failed to send task notification:', err.message);
    }
  }
}

export const telegramBot = new TelegramBotService();
