import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  User,
  Shield,
  Send,
  Laptop,
  Trash2,
  Loader2,
  ExternalLink,
  Check,
  Copy,
  Bell,
  Sparkles,
  LogOut,
  Sun,
  Moon,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ArrowLeft,
  RotateCw
} from 'lucide-react';
import {
  fetchUserProfile,
  fetchUsage,
  updateUserPreferences,
  revokeOwnSession,
  revokeOtherOwnSessions,
  createSuperAdminTelegramBindLink
} from '../services/api.ts';
import { UsageData, UserProfileData } from '../types.ts';
import { Theme } from '../services/theme.ts';
import { formatQuotaReset } from '../services/usageFormat.ts';
import { BottomSheet } from './BottomSheet.tsx';

interface ProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLogout: () => Promise<void> | void;
  onUserUpdated?: () => void;
  theme?: Theme;
  onToggleTheme?: () => void;
  onOpenNotificationSettings?: () => void;
  asPage?: boolean;
  embedded?: boolean;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  isOpen,
  onClose,
  onLogout,
  onUserUpdated,
  theme,
  onToggleTheme,
  onOpenNotificationSettings,
  asPage = false,
  embedded = false
}) => {
  const [data, setData] = useState<UserProfileData | null>(null);
  const [aiUsage, setAiUsage] = useState<UsageData | null>(null);
  const [loadingAiUsage, setLoadingAiUsage] = useState(false);
  const [loading, setLoading] = useState(false);
  const [savingPref, setSavingPref] = useState(false);
  const [revokingOthers, setRevokingOthers] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [bindLink, setBindLink] = useState<string | null>(null);
  const [copiedBind, setCopiedBind] = useState(false);
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAiUsage = useCallback(async (force = false) => {
    setLoadingAiUsage(true);
    try {
      const res = await fetchUsage(force);
      if (res) setAiUsage(res);
    } catch {
      // silent
    } finally {
      setLoadingAiUsage(false);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const profile = await fetchUserProfile();
      setData(profile);
      if (profile?.user?.isSuperAdmin) {
        loadAiUsage(false);
      }
    } catch (err: any) {
      setError(err.message || 'Не удалось загрузить профиль');
    } finally {
      setLoading(false);
    }
  }, [loadAiUsage]);

  useEffect(() => {
    if (isOpen) {
      load();
      setBindLink(null);
    }
  }, [isOpen, load]);

  if (!isOpen) return null;

  const handleToggleTgNotif = async () => {
    if (!data || savingPref) return;
    setSavingPref(true);
    try {
      await updateUserPreferences({ telegramNotifications: !data.user.telegramNotifications });
      await load();
      onUserUpdated?.();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSavingPref(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    try {
      await revokeOwnSession(sessionId);
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRevokeOtherSessions = async () => {
    if (revokingOthers) return;
    setRevokingOthers(true);
    setError(null);
    try {
      await revokeOtherOwnSessions();
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRevokingOthers(false);
    }
  };

  const handleLogoutClick = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await onLogout();
      onClose();
    } finally {
      setLoggingOut(false);
    }
  };

  const handleCreateBindLink = async () => {
    setError(null);
    try {
      const res = await createSuperAdminTelegramBindLink();
      setBindLink(res.bindLink);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleCopyBind = () => {
    if (!bindLink) return;
    navigator.clipboard.writeText(bindLink);
    setCopiedBind(true);
    setTimeout(() => setCopiedBind(false), 2000);
  };

  const u = data?.user;
  const usage = data?.usage;
  const visibleSessions = data?.sessions
    ? showAllSessions
      ? data.sessions
      : data.sessions.slice(0, 2)
    : [];
  const hiddenSessionsCount = data?.sessions ? Math.max(0, data.sessions.length - 2) : 0;

  const content = (
      <div className={`flex flex-col bg-white dark:bg-[#12141e] ${asPage || embedded ? 'rounded-2xl border border-zinc-200/80 dark:border-white/10 shadow-sm overflow-hidden' : ''}`}>
        {/* Header (hidden when embedded inside AccountHubPage) */}
        {!embedded && (
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-200 dark:border-white/10">
          <div className="flex items-center gap-3">
            {asPage && (
              <button
                type="button"
                data-testid="profile-back-btn"
                onClick={onClose}
                className="p-2 -ml-1 rounded-xl text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer transition"
                title="Назад"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              {u?.isSuperAdmin ? <Shield className="w-[18px] h-[18px]" /> : <User className="w-[18px] h-[18px]" />}
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-zinc-900 dark:text-zinc-100">
                {u?.displayName || 'Профиль и устройства'}
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {u?.telegramUsername ? `@${u.telegramUsername}` : 'Профиль и устройства'}
              </p>
            </div>
          </div>
          {!asPage && (
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        )}

        {/* Body */}
        <div className="p-5 space-y-4 text-[13px]">
          {error && (
            <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-300">
              {error}
            </div>
          )}

          {loading && !data ? (
            <div className="flex items-center justify-center py-10 text-zinc-400 gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Загрузка профиля...</span>
            </div>
          ) : u ? (
            <>
              {/* Quotas & Usage: SuperAdmin sees AI model limits (/usage) + own request count; Members see personal request quotas */}
              {u.isSuperAdmin ? (
                <div
                  data-testid="profile-admin-quotas"
                  className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-white/10 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                      <span>Лимиты AI-моделей (/usage)</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => loadAiUsage(true)}
                      disabled={loadingAiUsage}
                      className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 cursor-pointer transition"
                      title="Обновить лимиты моделей"
                    >
                      <RotateCw className={`w-3.5 h-3.5 ${loadingAiUsage ? 'animate-spin text-indigo-500' : ''}`} />
                    </button>
                  </div>

                  {aiUsage?.groups?.length ? (
                    <div className="space-y-2.5">
                      {aiUsage.groups.map((g) => (
                        <div key={g.name} className="space-y-1.5">
                          <div className="text-xs font-medium text-zinc-700 dark:text-zinc-300">{g.name}</div>
                          <div className="grid grid-cols-2 gap-3">
                            {g.fiveHour && (() => {
                              const resetInfo = formatQuotaReset(g.fiveHour.resetTime);
                              return (
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                                    <span>5ч окно</span>
                                    <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                                      {Math.round(g.fiveHour.percent)}%
                                    </span>
                                  </div>
                                  <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${
                                        g.fiveHour.percent >= 85
                                          ? 'bg-rose-500'
                                          : g.fiveHour.percent >= 65
                                          ? 'bg-amber-500'
                                          : 'bg-indigo-500'
                                      }`}
                                      style={{ width: `${Math.min(100, Math.max(0, Math.round(g.fiveHour.percent)))}%` }}
                                    />
                                  </div>
                                  {resetInfo && (
                                    <div
                                      title={resetInfo.exactTitle}
                                      className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500"
                                    >
                                      Сброс {resetInfo.countdown}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                            {g.weekly && (() => {
                              const resetInfo = formatQuotaReset(g.weekly.resetTime);
                              return (
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                                    <span>Неделя</span>
                                    <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                                      {Math.round(g.weekly.percent)}%
                                    </span>
                                  </div>
                                  <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${
                                        g.weekly.percent >= 85
                                          ? 'bg-rose-500'
                                          : g.weekly.percent >= 65
                                          ? 'bg-amber-500'
                                          : 'bg-emerald-500'
                                      }`}
                                      style={{ width: `${Math.min(100, Math.max(0, Math.round(g.weekly.percent)))}%` }}
                                    />
                                  </div>
                                  {resetInfo && (
                                    <div
                                      title={resetInfo.exactTitle}
                                      className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500"
                                    >
                                      Сброс {resetInfo.countdown}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-xs text-zinc-500 dark:text-zinc-400">
                      {loadingAiUsage ? 'Загрузка лимитов моделей...' : 'Нет данных о лимитах моделей'}
                    </div>
                  )}

                  {usage && (
                    <div className="pt-2 border-t border-zinc-200/70 dark:border-white/10 flex items-center justify-between text-[11.5px] text-zinc-500 dark:text-zinc-400">
                      <span>Ваши запросы (без лимита)</span>
                      <span className="font-mono text-zinc-700 dark:text-zinc-300">
                        {usage.daily} за 24ч · {usage.weekly} за 7д
                      </span>
                    </div>
                  )}
                </div>
              ) : usage ? (
                <div
                  data-testid="profile-member-quotas"
                  className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-white/10 space-y-2.5"
                >
                  <div className="font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                    <span>Ваша квота запросов</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between text-[11.5px] text-zinc-500 dark:text-zinc-400 mb-1">
                        <span>За 24 часа</span>
                        <span className="font-mono font-semibold text-zinc-800 dark:text-zinc-200">
                          {usage.daily}{u.dailyRequestLimit ? ` / ${u.dailyRequestLimit}` : ' · ∞'}
                        </span>
                      </div>
                      {u.dailyRequestLimit ? (
                        <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              usage.daily / u.dailyRequestLimit >= 0.85
                                ? 'bg-rose-500'
                                : usage.daily / u.dailyRequestLimit >= 0.65
                                ? 'bg-amber-500'
                                : 'bg-indigo-500'
                            }`}
                            style={{ width: `${Math.min(100, Math.round((usage.daily / u.dailyRequestLimit) * 100))}%` }}
                          />
                        </div>
                      ) : null}
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11.5px] text-zinc-500 dark:text-zinc-400 mb-1">
                        <span>За 7 дней</span>
                        <span className="font-mono font-semibold text-zinc-800 dark:text-zinc-200">
                          {usage.weekly}{u.weeklyRequestLimit ? ` / ${u.weeklyRequestLimit}` : ' · ∞'}
                        </span>
                      </div>
                      {u.weeklyRequestLimit ? (
                        <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              usage.weekly / u.weeklyRequestLimit >= 0.85
                                ? 'bg-rose-500'
                                : usage.weekly / u.weeklyRequestLimit >= 0.65
                                ? 'bg-amber-500'
                                : 'bg-emerald-500'
                            }`}
                            style={{ width: `${Math.min(100, Math.round((usage.weekly / u.weeklyRequestLimit) * 100))}%` }}
                          />
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}

              {/* Appearance & Quick Settings (mobile-only — desktop already has them in TopBar) */}
              {(onToggleTheme || onOpenNotificationSettings) && (
                <div
                  data-testid="profile-mobile-quick-settings"
                  className="sm:hidden p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-white/10 space-y-2.5"
                >
                  {onToggleTheme && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 font-medium text-zinc-800 dark:text-zinc-200">
                        {theme === 'dark' ? <Moon className="w-4 h-4 text-indigo-400" /> : <Sun className="w-4 h-4 text-amber-500" />}
                        <span>Тема оформления</span>
                      </span>
                      <button
                        type="button"
                        data-testid="profile-theme-toggle-btn"
                        onClick={onToggleTheme}
                        className="px-3 py-1.5 rounded-lg bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-white/10 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:border-indigo-400 transition cursor-pointer"
                      >
                        {theme === 'dark' ? 'Тёмная → Светлая' : 'Светлая → Тёмная'}
                      </button>
                    </div>
                  )}
                  {onOpenNotificationSettings && (
                    <button
                      type="button"
                      data-testid="profile-notifications-btn"
                      onClick={onOpenNotificationSettings}
                      className="w-full flex items-center justify-between gap-2 pt-2 border-t border-zinc-200/70 dark:border-white/10 text-zinc-700 dark:text-zinc-300 hover:text-indigo-600 dark:hover:text-indigo-400 transition cursor-pointer"
                    >
                      <span className="flex items-center gap-2 font-medium">
                        <Bell className="w-4 h-4 text-zinc-400" />
                        <span>Push-уведомления и звуки</span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-zinc-400" />
                    </button>
                  )}
                </div>
              )}

              {/* Telegram Connection & Notifications */}
              <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-white/10 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Send className="w-3.5 h-3.5 text-sky-500" />
                    <span className="font-semibold text-zinc-800 dark:text-zinc-200">Telegram-бот</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                    u.telegramConnected
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                  }`}>
                    {u.telegramConnected ? `Привязан (@${u.telegramUsername || 'ok'})` : 'Не привязан'}
                  </span>
                </div>

                {u.telegramConnected && (
                  <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
                    <span className="flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
                      <Bell className="w-3.5 h-3.5" />
                      <span>Уведомления о завершении задач и вопросах агента</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={u.telegramNotifications}
                      disabled={savingPref}
                      onChange={handleToggleTgNotif}
                      className="rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                  </label>
                )}

                {u.isSuperAdmin && data.botInfo.configured && (
                  <div className="pt-1 space-y-2">
                    <button
                      type="button"
                      onClick={handleCreateBindLink}
                      className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{u.telegramConnected ? 'Перепривязать Telegram суперадмина' : 'Привязать Telegram для OTP и алертов'}</span>
                    </button>
                    {bindLink && (
                      <div className="p-2.5 rounded-lg bg-white dark:bg-zinc-950 border border-sky-500/30 space-y-2">
                        <p className="text-[11px] text-zinc-600 dark:text-zinc-300">
                          Перейдите по ссылке и нажмите <b>Start</b> в @{data.botInfo.username}:
                        </p>
                        <div className="flex items-center gap-1.5">
                          <a
                            href={bindLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex-1 truncate text-sky-600 dark:text-sky-400 hover:underline font-mono text-[11px]"
                          >
                            {bindLink}
                          </a>
                          <button
                            type="button"
                            onClick={handleCopyBind}
                            className="p-1.5 rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 cursor-pointer"
                            title="Скопировать ссылку"
                          >
                            {copiedBind ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                          <a
                            href={bindLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 rounded-md bg-sky-600 text-white"
                            title="Открыть в Telegram"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Own Active Sessions */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
                    <Laptop className="w-4 h-4 text-indigo-500" />
                    <span>Активные устройства ({data.sessions.length})</span>
                  </div>
                  {data.sessions.length > 1 && (
                    <button
                      type="button"
                      data-testid="revoke-other-sessions-btn"
                      disabled={revokingOthers}
                      onClick={handleRevokeOtherSessions}
                      className="px-2.5 py-1 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer disabled:opacity-50"
                    >
                      {revokingOthers ? 'Завершаем...' : 'Завершить остальные'}
                    </button>
                  )}
                </div>
                <div className="space-y-1.5" data-testid="profile-sessions-list">
                  {visibleSessions.map((s) => (
                    <div
                      key={s.sessionId}
                      data-testid="profile-session-item"
                      className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-white/10 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                            {s.ip}
                          </span>
                          {s.isCurrent && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 text-[10px] font-semibold">
                              текущее
                            </span>
                          )}
                        </div>
                        <div className="text-[11.5px] text-zinc-500 truncate mt-0.5">
                          {s.userAgent || 'Веб-браузер'}
                        </div>
                      </div>
                      {!s.isCurrent && (
                        <button
                          type="button"
                          onClick={() => handleRevokeSession(s.sessionId)}
                          className="p-2 rounded-lg text-zinc-400 hover:text-rose-500 hover:bg-rose-500/10 transition cursor-pointer shrink-0"
                          title="Завершить сессию"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                  {hiddenSessionsCount > 0 && (
                    <button
                      type="button"
                      data-testid="toggle-all-sessions-btn"
                      onClick={() => setShowAllSessions((prev) => !prev)}
                      className="w-full py-2 px-3 rounded-xl border border-dashed border-zinc-300 dark:border-white/15 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/60 inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                    >
                      {showAllSessions ? (
                        <>
                          <ChevronUp className="w-3.5 h-3.5" />
                          <span>Свернуть список</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="w-3.5 h-3.5" />
                          <span>Показать все ({data.sessions.length})</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </div>

        {/* Footer with Logout action */}
        <div className="px-5 py-3.5 border-t border-zinc-200 dark:border-white/10 bg-zinc-50/70 dark:bg-zinc-900/40 flex items-center justify-between gap-3">
          <button
            type="button"
            data-testid="profile-logout-btn"
            disabled={loggingOut}
            onClick={handleLogoutClick}
            className="px-3.5 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/20 text-[13px] font-medium inline-flex items-center gap-2 transition cursor-pointer disabled:opacity-50"
          >
            {loggingOut ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" />}
            <span>{loggingOut ? 'Выход...' : 'Выйти из аккаунта'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-zinc-200/80 dark:bg-zinc-800 hover:bg-zinc-300/80 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-[13px] font-medium transition cursor-pointer"
          >
            {asPage ? 'Назад' : 'Готово'}
          </button>
        </div>
      </div>
  );

  if (embedded) {
    return <div data-testid="profile-embedded-card">{content}</div>;
  }

  if (asPage) {
    return (
      <div
        data-testid="profile-page"
        className="flex-1 min-h-0 overflow-y-auto bg-bg-primary px-3 sm:px-6 py-4 sm:py-8"
      >
        <div className="max-w-2xl mx-auto">{content}</div>
      </div>
    );
  }

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      hideHeader
      maxWidthClass="sm:max-w-lg"
      bodyClassName="p-0"
      testId="profile-modal"
    >
      {content}
    </BottomSheet>
  );
};
