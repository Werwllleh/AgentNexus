import React from 'react';
import {
  ArrowLeft,
  User,
  Shield,
  Users,
  KeyRound,
  Server,
  Webhook,
  Activity,
  BarChart3,
  Settings2
} from 'lucide-react';
import { AuthUser, AdminTab, MeTab } from '../types.ts';
import { Theme } from '../services/theme.ts';
import { ProfileModal } from './ProfileModal.tsx';
import { AdminPanel } from './AdminPanel.tsx';

interface AccountHubPageProps {
  currentUser: AuthUser | null;
  activeTab: MeTab;
  onTabChange: (tab: MeTab) => void;
  onBack: () => void;
  onLogout: () => Promise<void> | void;
  onUserUpdated?: () => void;
  theme?: Theme;
  onToggleTheme?: () => void;
  onOpenNotificationSettings?: () => void;
  onAccountActivated?: () => void;
  onConnectToSession?: (conv: { id: string; projectId: string; agyId?: string | null }) => void;
}

const SUPERADMIN_TABS: Array<{
  id: MeTab;
  label: string;
  shortLabel?: string;
  icon: React.FC<{ className?: string }>;
  testId: string;
}> = [
  { id: 'profile', label: 'Профиль', icon: User, testId: 'me-tab-profile' },
  { id: 'users', label: 'Пользователи', icon: Users, testId: 'admin-tab-users' },
  { id: 'accounts', label: 'Аккаунты', icon: KeyRound, testId: 'admin-tab-accounts' },
  { id: 'servers', label: 'Серверы', icon: Server, testId: 'admin-tab-servers' },
  { id: 'gateway', label: 'API-шлюз', shortLabel: 'API', icon: Webhook, testId: 'admin-tab-gateway' },
  { id: 'sessions', label: 'Сессии', icon: Activity, testId: 'admin-tab-sessions' },
  { id: 'stats', label: 'Статистика', icon: BarChart3, testId: 'admin-tab-stats' },
  { id: 'audit', label: 'Аудит и настройки', shortLabel: 'Аудит', icon: Settings2, testId: 'admin-tab-audit' },
];

export const AccountHubPage: React.FC<AccountHubPageProps> = ({
  currentUser,
  activeTab,
  onTabChange,
  onBack,
  onLogout,
  onUserUpdated,
  theme,
  onToggleTheme,
  onOpenNotificationSettings,
  onAccountActivated,
  onConnectToSession,
}) => {
  const isSuperAdmin = Boolean(currentUser?.isSuperAdmin);
  const effectiveTab: MeTab = isSuperAdmin ? activeTab : 'profile';
  const isAdminSection = isSuperAdmin && effectiveTab !== 'profile';

  return (
    <div
      data-testid="profile-page"
      className="flex-1 flex flex-col min-h-0 overflow-hidden bg-zinc-50 dark:bg-[#0b0d14]"
    >
      {/* Unified Sticky Cabinet Header */}
      <div className="shrink-0 border-b border-zinc-200/90 dark:border-white/10 bg-white dark:bg-[#0f111a]">
        <div className="max-w-6xl mx-auto px-3 sm:px-6 pt-3 sm:pt-4 pb-0">
          <div className="flex items-center justify-between gap-3 pb-3">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <button
                type="button"
                data-testid="profile-back-btn"
                onClick={onBack}
                className="p-2 -ml-1 rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition cursor-pointer shrink-0"
                title="Вернуться к работе"
                aria-label="Назад"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500/20 to-violet-500/15 border border-indigo-500/20 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">
                {isSuperAdmin ? <Shield className="w-[18px] h-[18px]" /> : <User className="w-[18px] h-[18px]" />}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="text-[15px] sm:text-base font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                    {currentUser?.displayName || 'Личный кабинет'}
                  </h1>
                  {isSuperAdmin && (
                    <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-indigo-500/12 text-indigo-600 dark:text-indigo-300 border border-indigo-500/20">
                      Администратор
                    </span>
                  )}
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                  {currentUser?.telegramUsername
                    ? `@${currentUser.telegramUsername} · ${isSuperAdmin ? 'профиль и управление студией' : 'профиль и устройства'}`
                    : isSuperAdmin
                      ? 'Профиль, устройства и управление студией'
                      : 'Профиль, квоты и активные устройства'}
                </p>
              </div>
            </div>
          </div>

          {/* Unified Horizontal Tabs for SuperAdmin */}
          {isSuperAdmin && (
            <nav
              aria-label="Разделы кабинета"
              className="flex items-center gap-1 overflow-x-auto no-scrollbar -mb-px"
            >
              {SUPERADMIN_TABS.map((tab) => {
                const Icon = tab.icon;
                const isActive = effectiveTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={tab.testId}
                    onClick={() => onTabChange(tab.id)}
                    className={`relative px-3 sm:px-3.5 py-2.5 text-xs sm:text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer border-b-2 ${
                      isActive
                        ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400'
                        : 'border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 hover:border-zinc-300 dark:hover:border-white/20'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="sm:hidden">{tab.shortLabel || tab.label}</span>
                    <span className="hidden sm:inline">{tab.label}</span>
                  </button>
                );
              })}
            </nav>
          )}
        </div>
      </div>

      {/* Scrollable Tab Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-4 sm:py-6">
        {isAdminSection ? (
          <div className="max-w-6xl mx-auto">
            <AdminPanel
              embedded
              initialTab={effectiveTab as AdminTab}
              onTabChange={(nextTab) => onTabChange(nextTab)}
              onAccountActivated={onAccountActivated}
              onConnectToSession={onConnectToSession}
            />
          </div>
        ) : (
          <div className="max-w-6xl mx-auto">
            <ProfileModal
              asPage
              embedded
              isOpen
              onClose={onBack}
              onLogout={onLogout}
              onUserUpdated={onUserUpdated}
              theme={theme}
              onToggleTheme={onToggleTheme}
              onOpenNotificationSettings={onOpenNotificationSettings}
            />
          </div>
        )}
      </div>
    </div>
  );
};
