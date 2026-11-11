import React, { useState, useEffect } from 'react';
import {
  Bell,
  BellRing,
  BellOff,
  Volume2,
  CheckCircle2,
  AlertTriangle,
  X,
  Sparkles,
  Send
} from 'lucide-react';
import {
  NotificationSettings,
  getNotificationSettings,
  saveNotificationSettings,
  getPermissionState,
  requestNotificationPermission,
  playNotificationChime,
  sendNotification
} from '../services/notificationService.ts';

interface NotificationSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const NotificationSettingsModal: React.FC<NotificationSettingsModalProps> = ({
  isOpen,
  onClose
}) => {
  const [settings, setSettings] = useState<NotificationSettings>(getNotificationSettings);
  const [permission, setPermission] = useState<NotificationPermission>('default');
  const [testSent, setTestSent] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSettings(getNotificationSettings());
      setPermission(getPermissionState());
      setTestSent(false);
    }
  }, [isOpen]);

  const handleToggle = (key: keyof NotificationSettings) => {
    const updated = { ...settings, [key]: !settings[key] };
    setSettings(updated);
    saveNotificationSettings(updated);
  };

  const handleRequestPermission = async () => {
    const perm = await requestNotificationPermission();
    setPermission(perm);
    if (perm === 'granted') {
      const updated = { ...settings, enabled: true };
      setSettings(updated);
      saveNotificationSettings(updated);
      sendNotification('AgentNexus', {
        body: '✓ Уведомления успешно включены!',
        tag: 'test-welcome'
      });
    }
  };

  const handleTestNotification = () => {
    playNotificationChime();
    sendNotification('AgentNexus Studio', {
      body: 'Тестовое уведомление: агент готов к выполнению задач!',
      tag: 'test-manual'
    });
    setTestSent(true);
    setTimeout(() => setTestSent(false), 3000);
  };

  if (!isOpen) return null;

  return (
    <div
      data-testid="notification-settings-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
    >
      <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400">
              <BellRing className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Уведомления браузера
              </h3>
              <p className="text-[11px] text-zinc-500 font-mono">Web Push & Аудио-сигналы</p>
            </div>
          </div>

          <button
            type="button"
            data-testid="close-notification-modal-btn"
            onClick={onClose}
            className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4">
          {/* Permission State Banner */}
          {permission === 'granted' ? (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                  Разрешение предоставлено
                </p>
                <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                  Браузер отправляет системные push-уведомления.
                </p>
              </div>
            </div>
          ) : permission === 'denied' ? (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-rose-800 dark:text-rose-300">
                  Уведомления заблокированы
                </p>
                <p className="text-[11px] text-rose-600 dark:text-rose-400">
                  Разрешите уведомления в настройках сайта в адресной строке браузера.
                </p>
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex flex-col gap-2.5">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                  Включите уведомления браузера
                </p>
              </div>
              <p className="text-[11px] text-amber-700 dark:text-amber-400">
                Получайте системные оповещения при завершении длительных задач или вопросах агента, даже когда вкладка неактивна.
              </p>
              <button
                type="button"
                data-testid="request-permission-btn"
                onClick={handleRequestPermission}
                className="w-full py-1.5 px-3 bg-amber-600 hover:bg-amber-500 text-white rounded-lg text-xs font-medium transition cursor-pointer shadow-xs flex items-center justify-center gap-1.5"
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>Запросить разрешение</span>
              </button>
            </div>
          )}

          {/* Toggle Switches */}
          <div className="space-y-3 pt-1">
            <label className="flex items-center justify-between p-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-800 cursor-pointer">
              <div className="pr-3">
                <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200 block">
                  Завершение задач агента
                </span>
                <span className="text-[10px] text-zinc-500">
                  Уведомлять, когда фоновая сессия завершила выполнение шагов
                </span>
              </div>
              <input
                type="checkbox"
                data-testid="toggle-turn-done"
                checked={settings.onTurnDone}
                onChange={() => handleToggle('onTurnDone')}
                className="w-4 h-4 text-blue-600 rounded border-zinc-300 focus:ring-blue-500 cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between p-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-800 cursor-pointer">
              <div className="pr-3">
                <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200 block">
                  Интерактивные вопросы
                </span>
                <span className="text-[10px] text-zinc-500">
                  Уведомлять, когда агент запрашивает уточнение или подтверждение
                </span>
              </div>
              <input
                type="checkbox"
                data-testid="toggle-question"
                checked={settings.onQuestion}
                onChange={() => handleToggle('onQuestion')}
                className="w-4 h-4 text-blue-600 rounded border-zinc-300 focus:ring-blue-500 cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between p-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-800 cursor-pointer">
              <div className="pr-3 flex items-center gap-2">
                <Volume2 className="w-4 h-4 text-zinc-500" />
                <div>
                  <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200 block">
                    Звуковой сигнал (Chime)
                  </span>
                  <span className="text-[10px] text-zinc-500">
                    Мягкий звуковой сигнал через встроенный аудио-синтезатор
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="play-chime-btn"
                  onClick={(e) => {
                    e.preventDefault();
                    playNotificationChime();
                  }}
                  className="px-2 py-0.5 rounded text-[10px] font-mono bg-zinc-200 dark:bg-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-300 transition"
                  title="Прослушать сигнал"
                >
                  Тест
                </button>
                <input
                  type="checkbox"
                  data-testid="toggle-sound"
                  checked={settings.soundEnabled}
                  onChange={() => handleToggle('soundEnabled')}
                  className="w-4 h-4 text-blue-600 rounded border-zinc-300 focus:ring-blue-500 cursor-pointer"
                />
              </div>
            </label>
          </div>

          {/* Test Notification Button */}
          <button
            type="button"
            data-testid="send-test-notification-btn"
            onClick={handleTestNotification}
            className="w-full py-2 px-3 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700/80 border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-800 dark:text-zinc-200 transition cursor-pointer flex items-center justify-center gap-1.5"
          >
            <Send className="w-3.5 h-3.5 text-blue-500" />
            <span>{testSent ? 'Уведомление отправлено!' : 'Отправить тестовое уведомление'}</span>
          </button>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-zinc-50 dark:bg-zinc-950/80 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between text-[11px] text-zinc-500 font-mono">
          <div className="flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            <span>Работает в фоне и PWA</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 rounded-lg bg-zinc-200 dark:bg-zinc-800 hover:bg-zinc-300 text-zinc-800 dark:text-zinc-200 text-xs font-medium transition cursor-pointer"
          >
            Готово
          </button>
        </div>
      </div>
    </div>
  );
};
