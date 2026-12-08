import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  PanelLeft,
  MessageSquare,
  FolderGit2,
  Cpu,
  Activity,
  HardDrive,
  Bell,
  Sun,
  Moon,
  RotateCw,
  ArrowUpCircle,
  Shield,
  User as UserIcon,
  MessageSquarePlus,
  Loader2,
  WifiOff
} from 'lucide-react';
import { AppMode, AuthUser, SystemMetrics, UsageData, UserUsageCounts, VersionInfo } from '../types.ts';
import { Theme } from '../services/theme.ts';
import { fetchSystemMetrics, fetchUsage, activateAdminAccount } from '../services/api.ts';
import { useNetworkActivity } from '../services/networkActivity.ts';
import { formatQuotaReset } from '../services/usageFormat.ts';
import { ServerMetricsModal } from './ServerMetricsModal.tsx';

interface TopBarProps {
  appMode: AppMode;
  onToggleAppMode: (mode: AppMode) => void;
  isSidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onOpenMobileSidebar: () => void;
  theme: Theme;
  onToggleTheme: () => void;
  isConnected: boolean;
  versionInfo?: VersionInfo | null;
  onOpenUpdateModal: () => void;
  onOpenNotificationSettings: () => void;
  onOpenProfile: () => void;
  onNewChat?: () => void;
  chatTitle?: string | null;
  currentUser?: AuthUser | null;
  userUsage?: UserUsageCounts | null;
  usageRefreshKey?: number;
  onOpenAdminAccounts?: () => void;
  onAccountSwitched?: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  appMode,
  onToggleAppMode,
  isSidebarCollapsed,
  onToggleSidebar,
  onOpenMobileSidebar,
  theme,
  onToggleTheme,
  isConnected,
  versionInfo,
  onOpenUpdateModal,
  onOpenNotificationSettings,
  onOpenProfile,
  onNewChat,
  chatTitle,
  currentUser,
  userUsage,
  usageRefreshKey = 0,
  onOpenAdminAccounts,
  onAccountSwitched
}) => {
  const canSeeProjects = !currentUser || currentUser.isSuperAdmin || currentUser.accessScope !== 'chat_only';
  const canSeeChat = !currentUser || currentUser.isSuperAdmin || currentUser.canUseChat;
  const canSeeMetrics = !currentUser || currentUser.isSuperAdmin || currentUser.canViewServerMetrics;
  const isSuperAdmin = Boolean(currentUser?.isSuperAdmin);
  const visibleModeCount = (canSeeChat ? 1 : 0) + (canSeeProjects ? 1 : 0) + (isSuperAdmin ? 1 : 0);
  const isSingleModeChat = visibleModeCount === 1 && canSeeChat;
  const [serverMetrics, setServerMetrics] = useState<SystemMetrics | null>(null);
  const [isServerLoading, setIsServerLoading] = useState(false);
  const [showServerModal, setShowServerModal] = useState(false);

  const [usage, setUsage] = useState<UsageData | null>(null);
  const [isUsageLoading, setIsUsageLoading] = useState(false);
  const [switchingAccountId, setSwitchingAccountId] = useState<string | null>(null);
  const [showUsagePopover, setShowUsagePopover] = useState(false);
  const usageRef = useRef<HTMLDivElement>(null);
  const netActivity = useNetworkActivity();

  const loadServerMetrics = useCallback(async (force = false) => {
    setIsServerLoading(true);
    try {
      const data = await fetchSystemMetrics(force);
      if (data) setServerMetrics(data);
    } catch {
      // silent
    } finally {
      setIsServerLoading(false);
    }
  }, []);

  const loadUsage = useCallback(async (force = false) => {
    setIsUsageLoading(true);
    try {
      const data = await fetchUsage(force);
      if (data) setUsage(data);
    } catch {
      // silent
    } finally {
      setIsUsageLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!canSeeMetrics) return;
    loadServerMetrics();
    const interval = setInterval(() => loadServerMetrics(), 5000);
    return () => clearInterval(interval);
  }, [loadServerMetrics, canSeeMetrics]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    loadUsage(usageRefreshKey > 0);
  }, [loadUsage, isSuperAdmin, usageRefreshKey]);

  const handleQuickSwitchAccount = async (accountId: string) => {
    setSwitchingAccountId(accountId);
    try {
      await activateAdminAccount(accountId);
      await loadUsage(true);
      onAccountSwitched?.();
    } catch {
      // ignore
    } finally {
      setSwitchingAccountId(null);
    }
  };

  useEffect(() => {
    if (!showUsagePopover) return;
    const onOutside = (e: MouseEvent) => {
      if (usageRef.current && !usageRef.current.contains(e.target as Node)) {
        setShowUsagePopover(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowUsagePopover(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [showUsagePopover]);

  const cpuPct = serverMetrics ? Math.round(serverMetrics.cpu.usagePercent) : null;
  const memPct = serverMetrics ? Math.round(serverMetrics.memory.usagePercent) : null;
  const diskPct = serverMetrics ? Math.round(serverMetrics.disk.usagePercent) : null;

  // Primary usage bucket for compact inline bar (SuperAdmin)
  const primaryUsageBucket = usage?.groups?.[0]?.fiveHour || usage?.groups?.[0]?.weekly || null;
  const usagePct = primaryUsageBucket ? Math.round(primaryUsageBucket.percent) : null;

  // Member personal quota metrics (non-SuperAdmin)
  const dailyUsed = userUsage?.daily ?? 0;
  const weeklyUsed = userUsage?.weekly ?? 0;
  const dailyLimit = currentUser?.dailyRequestLimit ?? null;
  const weeklyLimit = currentUser?.weeklyRequestLimit ?? null;
  const memberQuotaPct = dailyLimit
    ? Math.min(100, Math.round((dailyUsed / dailyLimit) * 100))
    : weeklyLimit
    ? Math.min(100, Math.round((weeklyUsed / weeklyLimit) * 100))
    : null;
  const memberQuotaCompactLabel = dailyLimit
    ? `${dailyUsed}/${dailyLimit}`
    : weeklyLimit
    ? `${weeklyUsed}/${weeklyLimit}`
    : `${dailyUsed}`;

  const getPctTextClass = (pct: number | null) => {
    if (pct === null) return 'text-zinc-400 dark:text-zinc-500';
    if (pct >= 85) return 'text-rose-600 dark:text-rose-400 font-semibold';
    if (pct >= 65) return 'text-amber-600 dark:text-amber-400 font-medium';
    return 'text-zinc-600 dark:text-zinc-400';
  };

  const profileInitial = (
    currentUser?.displayName?.trim()?.[0] ||
    currentUser?.telegramUsername?.trim()?.[0] ||
    ''
  ).toUpperCase();

  return (
    <>
      <header className="w-full shrink-0 pt-safe border-b border-zinc-200/80 dark:border-white/10 bg-[#f8f9fb] dark:bg-[#0d0f16] select-none z-30">
      <div
        data-testid="global-topbar"
        className="h-14 sm:h-13 w-full px-3 sm:px-4 flex items-center justify-between gap-2"
      >
        {/* Left: Sidebar toggle + Mode Tabs (hidden when user only has Chat mode) */}
        <div data-testid="topbar-left" className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 shrink-0">
          {/* Mobile menu button */}
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            data-testid="open-mobile-menu-btn"
            className="md:hidden w-10 h-10 flex items-center justify-center rounded-xl text-zinc-700 hover:text-zinc-950 dark:text-zinc-200 dark:hover:text-white hover:bg-zinc-200/70 dark:hover:bg-zinc-800/80 transition cursor-pointer shrink-0 active:scale-95"
            title="Открыть меню"
            aria-label="Открыть меню"
          >
            <PanelLeft className="w-[22px] h-[22px]" />
          </button>

          {/* Desktop sidebar collapse toggle */}
          <button
            type="button"
            onClick={onToggleSidebar}
            data-testid="toggle-sidebar-btn"
            className="hidden md:flex w-10 h-10 items-center justify-center rounded-xl text-zinc-600 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-zinc-800/80 transition cursor-pointer shrink-0"
            title={isSidebarCollapsed ? 'Показать боковую панель' : 'Скрыть боковую панель'}
            aria-label="Переключить боковую панель"
          >
            <PanelLeft className="w-5 h-5" />
          </button>

          {!isSingleModeChat && (
            <nav
              className="flex items-center gap-0.5 p-1 rounded-xl bg-zinc-200/60 dark:bg-white/[0.05] border border-zinc-200/70 dark:border-white/[0.06] shrink-0"
              aria-label="Основная навигация"
            >
              {canSeeChat && (
                <button
                  type="button"
                  data-testid="mode-chat-btn"
                  onClick={() => onToggleAppMode('chat')}
                  className={`px-2.5 sm:px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 text-[13.5px] sm:text-sm font-medium transition cursor-pointer whitespace-nowrap ${
                    appMode === 'chat'
                      ? 'bg-white dark:bg-zinc-800/95 text-zinc-900 dark:text-white shadow-2xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  <MessageSquare className={`hidden sm:inline-block w-4 h-4 shrink-0 ${appMode === 'chat' ? 'text-indigo-500' : ''}`} />
                  <span>Чат</span>
                </button>
              )}

              {canSeeProjects && (
                <button
                  type="button"
                  data-testid="mode-projects-btn"
                  onClick={() => onToggleAppMode('projects')}
                  className={`px-2.5 sm:px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 text-[13.5px] sm:text-sm font-medium transition cursor-pointer whitespace-nowrap ${
                    appMode === 'projects'
                      ? 'bg-white dark:bg-zinc-800/95 text-zinc-900 dark:text-white shadow-2xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  <FolderGit2 className={`hidden sm:inline-block w-4 h-4 shrink-0 ${appMode === 'projects' ? 'text-indigo-500' : ''}`} />
                  <span>Проекты</span>
                </button>
              )}

              {isSuperAdmin && (
                <button
                  type="button"
                  data-testid="mode-admin-btn"
                  onClick={() => onToggleAppMode('admin')}
                  className={`px-2.5 sm:px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 text-[13.5px] sm:text-sm font-medium transition cursor-pointer whitespace-nowrap ${
                    appMode === 'admin'
                      ? 'bg-white dark:bg-zinc-800/95 text-indigo-600 dark:text-indigo-400 shadow-2xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  <Shield className="hidden sm:inline-block w-4 h-4 shrink-0" />
                  <span>Админ</span>
                </button>
              )}
            </nav>
          )}
        </div>

        {/* Center Title: Clean centered chat title for single-mode AI Chat users */}
        {isSingleModeChat && (
          <div className="flex-1 min-w-0 text-center px-2">
            <h1
              data-testid="topbar-chat-title"
              className="text-[17px] font-semibold text-zinc-900 dark:text-zinc-100 truncate tracking-[-0.01em]"
            >
              {chatTitle || 'Новый чат'}
            </h1>
          </div>
        )}

        {/* Right: Clean essential actions on mobile; full utility strip on md+ */}
        <div data-testid="topbar-right" className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Live network / reconnection status pill (visible on slow internet or WS reconnect) */}
          {!isConnected ? (
            <div
              data-testid="topbar-network-status"
              role="status"
              className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-500/15 border border-amber-200/90 dark:border-amber-500/30 text-amber-700 dark:text-amber-300 text-[11px] font-medium shrink-0 animate-in fade-in duration-150"
              title="Нет связи с сервером — переподключение..."
            >
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Переподключение...</span>
            </div>
          ) : netActivity.isSlow ? (
            <div
              data-testid="topbar-network-status"
              role="status"
              className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-full bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200/90 dark:border-indigo-500/30 text-indigo-700 dark:text-indigo-300 text-[11px] font-medium shrink-0 animate-in fade-in duration-150"
              title={netActivity.label}
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span className="hidden sm:inline max-w-[145px] truncate">{netActivity.label}</span>
            </div>
          ) : null}

          {/* New Chat button directly in TopBar when in Chat mode */}
          {appMode === 'chat' && onNewChat && (
            <button
              type="button"
              onClick={onNewChat}
              data-testid="topbar-new-chat-btn"
              className="w-10 h-10 flex items-center justify-center rounded-xl text-zinc-700 hover:text-indigo-600 dark:text-zinc-200 dark:hover:text-indigo-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800/80 transition cursor-pointer shrink-0 active:scale-95"
              title="Новый чат (Ctrl+N)"
              aria-label="Новый чат"
            >
              <MessageSquarePlus className="w-[22px] h-[22px]" />
            </button>
          )}

          {/* Server Load Strip — Desktop md+ only */}
          {canSeeMetrics && (
          <button
            type="button"
            data-testid="topbar-server-metrics-btn"
            onClick={() => {
              loadServerMetrics(true);
              setShowServerModal(true);
            }}
            title={
              serverMetrics
                ? `Сервер ${serverMetrics.os?.hostname || ''} • CPU ${cpuPct}% • RAM ${memPct}% • Disk ${diskPct}% — нажмите для подробностей`
                : 'Мониторинг сервера — нажмите для подробностей'
            }
            className="hidden md:flex items-center gap-2 px-2.5 py-1.5 rounded-xl border border-zinc-200/70 dark:border-white/[0.08] bg-white/70 dark:bg-white/[0.03] hover:bg-zinc-200/70 dark:hover:bg-zinc-800/80 transition cursor-pointer text-xs font-mono tabular-nums"
          >
            <span className={`inline-flex items-center gap-1 ${getPctTextClass(cpuPct)}`}>
              <Cpu className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500" />
              <span>{cpuPct !== null ? cpuPct : '—'}</span>
            </span>
            <span className={`inline-flex items-center gap-1 ${getPctTextClass(memPct)}`}>
              <Activity className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500" />
              <span>{memPct !== null ? memPct : '—'}</span>
            </span>
            <span className={`hidden lg:inline-flex items-center gap-1 ${getPctTextClass(diskPct)}`}>
              <HardDrive className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500" />
              <span>{diskPct !== null ? diskPct : '—'}</span>
            </span>
          </button>
          )}

          {/* AI Quota / Usage indicator — Desktop md+ only (mobile users see full quota cleanly inside ProfileModal) */}
          {isSuperAdmin ? (
          <div ref={usageRef} className="relative hidden md:block">
            <button
              type="button"
              data-testid="topbar-usage-btn"
              onClick={() => setShowUsagePopover((v) => !v)}
              title="Лимиты AI (/usage)"
              className="flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2.5 py-1.5 rounded-xl hover:bg-zinc-200/70 dark:hover:bg-zinc-800/80 transition cursor-pointer text-[11px] sm:text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-300"
            >
              <span className="hidden sm:inline-block w-9 h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden shrink-0">
                <span
                  className={`block h-full rounded-full transition-all ${
                    (usagePct ?? 0) >= 85
                      ? 'bg-rose-500'
                      : (usagePct ?? 0) >= 65
                      ? 'bg-amber-500'
                      : 'bg-indigo-500 dark:bg-indigo-400'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, usagePct ?? 0))}%` }}
                />
              </span>
              <span
                className={`sm:hidden w-2 h-2 rounded-full shrink-0 ${
                  (usagePct ?? 0) >= 85
                    ? 'bg-rose-500'
                    : (usagePct ?? 0) >= 65
                    ? 'bg-amber-500'
                    : 'bg-indigo-500'
                }`}
              />
              <span>{usagePct !== null ? `${usagePct}%` : '—'}</span>
            </button>

            {showUsagePopover && (
              <div
                data-testid="topbar-usage-popover"
                className="fixed left-3 right-3 top-[calc(3.5rem+env(safe-area-inset-top,0px))] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-76 rounded-2xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-[#12141e] shadow-2xl p-4 z-[90] text-xs"
              >
                <div className="flex items-center justify-between mb-2.5">
                  <div className="min-w-0">
                    <span className="font-semibold text-zinc-800 dark:text-zinc-200 block">Лимиты AI (/usage)</span>
                    {usage?.activeAccount && (
                      <span
                        data-testid="topbar-active-account-label"
                        className="text-[10.5px] text-indigo-600 dark:text-indigo-400 truncate block"
                      >
                        Аккаунт: {usage.activeAccount.label}
                        {usage.activeAccount.email ? ` (${usage.activeAccount.email})` : ''}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => loadUsage(true)}
                    disabled={isUsageLoading}
                    className="p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                    title="Обновить лимиты"
                  >
                    <RotateCw className={`w-3.5 h-3.5 ${isUsageLoading ? 'animate-spin text-indigo-500' : ''}`} />
                  </button>
                </div>
                {!usage?.groups?.length ? (
                  <div className="text-[11px] text-zinc-400 py-2">Нет данных о лимитах</div>
                ) : (
                  <div className="space-y-3">
                    {usage.groups.map((g) => (
                      <div key={g.name} className="space-y-1.5">
                        <div className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300">{g.name}</div>
                        {g.fiveHour && (() => {
                          const resetInfo = formatQuotaReset(g.fiveHour.resetTime);
                          return (
                            <div className="space-y-0.5">
                              <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono text-zinc-500 dark:text-zinc-400">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span>5ч окно</span>
                                  {resetInfo && (
                                    <span
                                      data-testid="usage-reset-5h"
                                      title={resetInfo.exactTitle}
                                      className="text-[10px] text-zinc-400 dark:text-zinc-500 truncate"
                                    >
                                      · {resetInfo.countdown}
                                    </span>
                                  )}
                                </div>
                                <span className="shrink-0 font-semibold text-zinc-700 dark:text-zinc-200">
                                  {Math.round(g.fiveHour.percent)}%
                                </span>
                              </div>
                              <div className="w-full h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-indigo-500"
                                  style={{ width: `${Math.min(100, Math.max(0, Math.round(g.fiveHour.percent)))}%` }}
                                />
                              </div>
                            </div>
                          );
                        })()}
                        {g.weekly && (() => {
                          const resetInfo = formatQuotaReset(g.weekly.resetTime);
                          return (
                            <div className="space-y-0.5">
                              <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono text-zinc-500 dark:text-zinc-400">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span>Неделя</span>
                                  {resetInfo && (
                                    <span
                                      data-testid="usage-reset-weekly"
                                      title={resetInfo.exactTitle}
                                      className="text-[10px] text-zinc-400 dark:text-zinc-500 truncate"
                                    >
                                      · {resetInfo.countdown}
                                    </span>
                                  )}
                                </div>
                                <span className="shrink-0 font-semibold text-zinc-700 dark:text-zinc-200">
                                  {Math.round(g.weekly.percent)}%
                                </span>
                              </div>
                              <div className="w-full h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-emerald-500"
                                  style={{ width: `${Math.min(100, Math.max(0, Math.round(g.weekly.percent)))}%` }}
                                />
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    ))}
                  </div>
                )}

                {isSuperAdmin && (
                  <div className="mt-3 pt-2.5 border-t border-zinc-200/80 dark:border-white/10 space-y-2">
                    {usage?.geminiAccounts && usage.geminiAccounts.length > 1 && (
                      <div className="space-y-1">
                        <div className="text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
                          Быстрое переключение Gemini:
                        </div>
                        <div className="space-y-1 max-h-32 overflow-y-auto">
                          {usage.geminiAccounts.map((acc) => (
                            <button
                              key={acc.id}
                              type="button"
                              disabled={acc.isActive || switchingAccountId === acc.id}
                              onClick={() => handleQuickSwitchAccount(acc.id)}
                              className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-[11px] transition cursor-pointer ${
                                acc.isActive
                                  ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-semibold'
                                  : 'hover:bg-zinc-100 dark:hover:bg-white/5 text-zinc-700 dark:text-zinc-300'
                              }`}
                            >
                              <span className="truncate">{acc.label}</span>
                              <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                                {acc.fiveHourPercent !== null ? `${acc.fiveHourPercent}%` : acc.status === 'needs_auth' ? 'вход' : '—'}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {onOpenAdminAccounts && (
                      <button
                        type="button"
                        data-testid="topbar-manage-accounts-btn"
                        onClick={() => {
                          setShowUsagePopover(false);
                          onOpenAdminAccounts();
                        }}
                        className="w-full py-1.5 px-2.5 rounded-lg bg-zinc-100 dark:bg-white/[0.06] hover:bg-zinc-200 dark:hover:bg-white/[0.1] text-[11px] font-medium text-zinc-700 dark:text-zinc-200 transition text-center cursor-pointer"
                      >
                        Управление аккаунтами →
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
          ) : currentUser ? (
          <div ref={usageRef} className="relative hidden md:block">
            <button
              type="button"
              data-testid="topbar-user-quota-btn"
              onClick={() => setShowUsagePopover((v) => !v)}
              title="Лимит ваших запросов"
              className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-xl hover:bg-zinc-200/70 dark:hover:bg-zinc-800/80 transition cursor-pointer text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-300"
            >
              {memberQuotaPct !== null && (
                <span className="hidden sm:inline-block w-9 h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden shrink-0">
                  <span
                    className={`block h-full rounded-full transition-all ${
                      memberQuotaPct >= 85
                        ? 'bg-rose-500'
                        : memberQuotaPct >= 65
                        ? 'bg-amber-500'
                        : 'bg-indigo-500 dark:bg-indigo-400'
                    }`}
                    style={{ width: `${memberQuotaPct}%` }}
                  />
                </span>
              )}
              <span
                className={`sm:hidden w-2 h-2 rounded-full shrink-0 ${
                  (memberQuotaPct ?? 0) >= 85
                    ? 'bg-rose-500'
                    : (memberQuotaPct ?? 0) >= 65
                    ? 'bg-amber-500'
                    : 'bg-indigo-500'
                }`}
              />
              <span>{memberQuotaCompactLabel}</span>
            </button>

            {showUsagePopover && (
              <div
                data-testid="topbar-user-quota-popover"
                className="fixed left-3 right-3 top-[calc(3.5rem+env(safe-area-inset-top,0px))] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-68 rounded-2xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-[#12141e] shadow-2xl p-4 z-[90] text-xs space-y-3"
              >
                <div className="font-semibold text-zinc-800 dark:text-zinc-200">Ваша квота запросов</div>
                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                      <span>За 24 часа</span>
                      <span className="text-zinc-800 dark:text-zinc-200 font-semibold">
                        {dailyUsed}{dailyLimit ? ` / ${dailyLimit}` : ' · без лимита'}
                      </span>
                    </div>
                    {dailyLimit && (
                      <div className="w-full h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            dailyUsed / dailyLimit >= 0.85
                              ? 'bg-rose-500'
                              : dailyUsed / dailyLimit >= 0.65
                              ? 'bg-amber-500'
                              : 'bg-indigo-500'
                          }`}
                          style={{ width: `${Math.min(100, Math.round((dailyUsed / dailyLimit) * 100))}%` }}
                        />
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                      <span>За 7 дней</span>
                      <span className="text-zinc-800 dark:text-zinc-200 font-semibold">
                        {weeklyUsed}{weeklyLimit ? ` / ${weeklyLimit}` : ' · без лимита'}
                      </span>
                    </div>
                    {weeklyLimit && (
                      <div className="w-full h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            weeklyUsed / weeklyLimit >= 0.85
                              ? 'bg-rose-500'
                              : weeklyUsed / weeklyLimit >= 0.65
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                          }`}
                          style={{ width: `${Math.min(100, Math.round((weeklyUsed / weeklyLimit) * 100))}%` }}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
          ) : null}

          <span className="h-5 w-px bg-zinc-200 dark:bg-white/10 hidden md:inline-block" />

          {/* Connection dot + Version/Update (Desktop md+ only for superadmin) */}
          {isSuperAdmin && (
            <button
              type="button"
              onClick={onOpenUpdateModal}
              data-testid="topbar-version-btn"
              title={
                versionInfo?.hasUpdate
                  ? `Доступно обновление (${versionInfo.commitsBehind || 1} комм.)`
                  : `AgentNexus ${versionInfo?.currentVersion ? `v${versionInfo.currentVersion}` : ''} • ${isConnected ? 'online' : 'offline'}`
              }
              className="hidden md:flex items-center gap-1.5 px-2 py-1.5 rounded-xl text-xs font-mono text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800/80 transition cursor-pointer"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isConnected ? 'bg-emerald-500' : 'bg-rose-500'
                }`}
              />
              {versionInfo?.hasUpdate ? (
                <ArrowUpCircle className="w-4 h-4 text-indigo-500" />
              ) : (
                <span>v{versionInfo?.currentVersion || ''}</span>
              )}
            </button>
          )}

          {/* Notifications (Desktop md+ only; on mobile lives cleanly inside ProfileModal) */}
          <button
            type="button"
            onClick={onOpenNotificationSettings}
            data-testid="notification-settings-btn"
            className="hidden md:flex w-9 h-9 items-center justify-center rounded-xl text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-zinc-800/80 transition cursor-pointer"
            title="Настройки уведомлений"
            aria-label="Уведомления"
          >
            <Bell className="w-[18px] h-[18px]" />
          </button>

          {/* Theme Toggle (Desktop md+ only; on mobile lives cleanly inside ProfileModal) */}
          <button
            type="button"
            onClick={onToggleTheme}
            data-testid="theme-toggle-btn"
            className="hidden md:flex w-9 h-9 items-center justify-center rounded-xl text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-zinc-800/80 transition cursor-pointer"
            title={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}
            aria-label="Переключить тему"
          >
            {theme === 'dark' ? <Sun className="w-[18px] h-[18px]" /> : <Moon className="w-[18px] h-[18px]" />}
          </button>

          {/* Account / Profile Chip (contains theme, notifications, quotas, devices & Logout inside ProfileModal) */}
          <button
            type="button"
            onClick={onOpenProfile}
            data-testid="topbar-profile-btn"
            className="flex items-center gap-2 p-1 md:pl-1.5 md:pr-3 md:py-1 rounded-full md:rounded-xl border border-zinc-200/90 dark:border-white/12 bg-white/90 dark:bg-zinc-900/90 hover:border-indigo-400/70 dark:hover:border-indigo-500/50 text-zinc-700 dark:text-zinc-200 transition cursor-pointer text-[13px] shadow-2xs shrink-0 active:scale-95"
            title="Профиль, настройки, устройства и выход"
            aria-label="Профиль"
          >
            <span className="w-7 h-7 rounded-full md:rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 flex items-center justify-center text-xs font-semibold shrink-0">
              {profileInitial || <UserIcon className="w-4 h-4" />}
            </span>
            <span className="hidden md:inline font-medium max-w-[120px] truncate">
              {currentUser?.telegramUsername ? `@${currentUser.telegramUsername}` : currentUser?.displayName || 'Профиль'}
            </span>
          </button>
        </div>
      </div>
      </header>

      {/* Detailed Server Metrics Modal — opens on click of the minimal top-bar server load */}
      <ServerMetricsModal
        isOpen={showServerModal}
        onClose={() => setShowServerModal(false)}
        metrics={serverMetrics}
        onRefresh={() => loadServerMetrics(true)}
        isLoading={isServerLoading}
      />
    </>
  );
};
