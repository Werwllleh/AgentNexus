import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Shield,
  Users,
  UserPlus,
  Activity,
  BarChart3,
  FileWarning,
  Search,
  Copy,
  Check,
  Edit3,
  Trash2,
  Ban,
  CheckCircle2,
  LogOut,
  Square,
  RotateCw,
  RefreshCw,
  Send,
  ExternalLink,
  X,
  Clock,
  FolderGit2,
  Cpu,
  Terminal,
  Lock,
  Sparkles,
  Link2,
  Settings2,
  AlertTriangle,
  KeyRound,
  Server,
  Webhook
} from 'lucide-react';
import { AccountsManager } from './AccountsManager.tsx';
import { ServersAdminTab } from './ServersAdminTab.tsx';
import { ApiGatewayPanel } from './ApiGatewayPanel.tsx';
import { BrandOrbitalLogo } from './BrandOrbitalLogo.tsx';
import {
  AdminOverview,
  AdminCatalog,
  AdminUser,
  ActiveWebSession,
  RunningAgentSession,
  AuditLogEntry,
  UsageStatsResponse,
  AccessScope,
  ProjectRole,
  ModelPolicy,
  RolePreset
} from '../types.ts';
import {
  fetchAdminOverview,
  fetchAdminCatalog,
  fetchAdminUsers,
  inviteAdminUser,
  updateAdminUser,
  reinviteAdminUser,
  revokeAdminUserSessions,
  deleteAdminUser,
  fetchAdminSessions,
  revokeAdminSession,
  stopAdminAgentSession,
  fetchAdminConversations,
  lookupAdminConversation,
  AdminConversationItem,
  fetchAdminAudit,
  fetchAdminStats,
  syncAdminTokenStats,
  updateAdminSettings,
  createSuperAdminTelegramBindLink
} from '../services/api.ts';
import { TokenStatsPanel } from './TokenStatsPanel.tsx';

type AdminTab = 'users' | 'accounts' | 'servers' | 'gateway' | 'sessions' | 'stats' | 'audit';

interface AdminPanelProps {
  initialTab?: AdminTab;
  onTabChange?: (tab: AdminTab) => void;
  onAccountActivated?: () => void;
  onConnectToSession?: (conv: { id: string; projectId: string; agyId?: string | null }) => void;
  embedded?: boolean;
}

interface UserFormState {
  id: string | null; // null = invite mode
  telegramUsername: string;
  displayName: string;
  rolePreset: string;
  accessScope: AccessScope;
  allowedProjects: string[];
  projectRole: ProjectRole;
  canUseChat: boolean;
  canUseTerminal: boolean;
  canUseGitWrite: boolean;
  canManageProjects: boolean;
  canViewServerMetrics: boolean;
  canImportCliSessions: boolean;
  canUsePreviewProxy: boolean;
  modelPolicy: ModelPolicy;
  dailyRequestLimit: string;
  weeklyRequestLimit: string;
  maxConcurrentSessions: number;
  expiresAt: string; // datetime-local value or ''
  telegramNotifications: boolean;
}

function toDatetimeLocal(ms: number | null | undefined): string {
  if (!ms) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDateTime(ms: number | null | undefined): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function arraysEqualAsSets(a: string[] = [], b: string[] = []): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size !== sb.size) return false;
  for (const item of sa) {
    if (!sb.has(item)) return false;
  }
  return true;
}

function detectMatchingPresetId(form: UserFormState, presets: RolePreset[] = []): string | null {
  for (const pr of presets) {
    if (form.accessScope !== pr.access_scope) continue;
    if (form.projectRole !== pr.project_role) continue;
    if (form.canUseChat !== pr.can_use_chat) continue;
    if (form.canUseTerminal !== pr.can_use_terminal) continue;
    if (form.canUseGitWrite !== pr.can_use_git_write) continue;
    if (form.canManageProjects !== pr.can_manage_projects) continue;
    if (form.canViewServerMetrics !== pr.can_view_server_metrics) continue;
    if (form.canImportCliSessions !== pr.can_import_cli_sessions) continue;
    if (form.canUsePreviewProxy !== pr.can_use_preview_proxy) continue;

    const pDaily = pr.daily_request_limit != null ? String(pr.daily_request_limit) : '';
    const pWeekly = pr.weekly_request_limit != null ? String(pr.weekly_request_limit) : '';
    if (form.dailyRequestLimit.trim() !== pDaily) continue;
    if (form.weeklyRequestLimit.trim() !== pWeekly) continue;
    if (form.maxConcurrentSessions !== pr.max_concurrent_sessions) continue;

    const fm = form.modelPolicy;
    const pm = pr.model_policy;
    if (fm.chatMode !== pm.chatMode) continue;
    if (!arraysEqualAsSets(fm.chatModels || [], pm.chatModels || [])) continue;
    if (fm.projectMode !== pm.projectMode) continue;
    if (!arraysEqualAsSets(fm.projectModels || [], pm.projectModels || [])) continue;
    if (!arraysEqualAsSets(fm.allowedEngines || [], pm.allowedEngines || [])) continue;

    return pr.id;
  }
  return null;
}

function createInitialForm(preset?: RolePreset): UserFormState {
  if (preset) {
    return {
      id: null,
      telegramUsername: '',
      displayName: '',
      rolePreset: preset.id,
      accessScope: preset.access_scope,
      allowedProjects: [...(preset.allowed_projects || [])],
      projectRole: preset.project_role,
      canUseChat: preset.can_use_chat,
      canUseTerminal: preset.can_use_terminal,
      canUseGitWrite: preset.can_use_git_write,
      canManageProjects: preset.can_manage_projects,
      canViewServerMetrics: preset.can_view_server_metrics,
      canImportCliSessions: preset.can_import_cli_sessions,
      canUsePreviewProxy: preset.can_use_preview_proxy,
      modelPolicy: {
        chatMode: preset.model_policy.chatMode || 'hydrogen_default',
        chatModels: [...(preset.model_policy.chatModels || [])],
        projectMode: preset.model_policy.projectMode || 'all',
        projectModels: [...(preset.model_policy.projectModels || [])],
        allowedEngines: [...(preset.model_policy.allowedEngines || ['gemini'])]
      },
      dailyRequestLimit: preset.daily_request_limit ? String(preset.daily_request_limit) : '',
      weeklyRequestLimit: preset.weekly_request_limit ? String(preset.weekly_request_limit) : '',
      maxConcurrentSessions: preset.max_concurrent_sessions || 1,
      expiresAt: '',
      telegramNotifications: true
    };
  }
  return {
    id: null,
    telegramUsername: '',
    displayName: '',
    rolePreset: 'guest_chat',
    accessScope: 'chat_only',
    allowedProjects: [],
    projectRole: 'viewer',
    canUseChat: true,
    canUseTerminal: false,
    canUseGitWrite: false,
    canManageProjects: false,
    canViewServerMetrics: false,
    canImportCliSessions: false,
    canUsePreviewProxy: false,
    modelPolicy: {
      chatMode: 'hydrogen_default',
      chatModels: [],
      projectMode: 'custom',
      projectModels: [],
      allowedEngines: ['gemini']
    },
    dailyRequestLimit: '50',
    weeklyRequestLimit: '250',
    maxConcurrentSessions: 1,
    expiresAt: '',
    telegramNotifications: true
  };
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  initialTab = 'users',
  onTabChange,
  onAccountActivated,
  onConnectToSession,
  embedded = false
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [catalog, setCatalog] = useState<AdminCatalog | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [webSessions, setWebSessions] = useState<ActiveWebSession[]>([]);
  const [runningAgents, setRunningAgents] = useState<RunningAgentSession[]>([]);
  const [adminConvs, setAdminConvs] = useState<AdminConversationItem[]>([]);
  const [convFilter, setConvFilter] = useState<'problematic' | 'all' | 'active'>('problematic');
  const [convSearch, setConvSearch] = useState('');
  const [agyLookupInput, setAgyLookupInput] = useState('');
  const [agyLookupLoading, setAgyLookupLoading] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [stats, setStats] = useState<UsageStatsResponse | null>(null);
  const [statsRange, setStatsRange] = useState<'24h' | '7d' | '30d' | 'all'>('7d');
  const [syncingTokens, setSyncingTokens] = useState(false);

  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // User Invite/Edit modal state
  const [isUserModalOpen, setIsUserModalOpen] = useState(false);
  const [form, setForm] = useState<UserFormState>(() => createInitialForm());
  const [savingUser, setSavingUser] = useState(false);
  const [freshInviteLink, setFreshInviteLink] = useState<{ username: string; link: string } | null>(null);

  // Settings & SuperAdmin TG Bind state
  const [publicUrlInput, setPublicUrlInput] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [adminBindLink, setAdminBindLink] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setBannerError(null);
    try {
      const [ov, cat, usr, sess, convsRes, aud, st] = await Promise.all([
        fetchAdminOverview(),
        fetchAdminCatalog(),
        fetchAdminUsers(),
        fetchAdminSessions(),
        fetchAdminConversations({ filter: convFilter, q: convSearch, limit: 100 }),
        fetchAdminAudit({ limit: 120 }),
        fetchAdminStats(statsRange)
      ]);
      setOverview(ov);
      setCatalog(cat);
      setUsers(usr.users || []);
      setWebSessions(sess.webSessions || []);
      setRunningAgents(sess.runningAgents || []);
      setAdminConvs(convsRes.conversations || []);
      setAuditLogs(aud.logs || []);
      setStats(st);
      setPublicUrlInput(cat.settings?.publicUrl || '');
    } catch (err: any) {
      setBannerError(err.message || 'Ошибка загрузки админ-панели');
    } finally {
      setLoading(false);
    }
  }, [statsRange, convFilter, convSearch]);

  const handleAgyConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = agyLookupInput.trim();
    if (!q) return;
    setAgyLookupLoading(true);
    setBannerError(null);
    try {
      const res = await lookupAdminConversation(q);
      if (res.conversation) {
        if (onConnectToSession) {
          onConnectToSession({
            id: res.conversation.id,
            projectId: res.conversation.projectId,
            agyId: res.conversation.agyId
          });
        } else {
          window.open(`/s/${res.conversation.canonicalId}`, '_blank', 'noopener,noreferrer');
        }
      }
    } catch (err: any) {
      setBannerError(err.message || `Сессия «${q}» не найдена`);
    } finally {
      setAgyLookupLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const showToast = (msg: string) => {
    setBannerSuccess(msg);
    setTimeout(() => setBannerSuccess((cur) => (cur === msg ? null : cur)), 4000);
  };

  const copyText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 2000);
  };

  const openInviteModal = () => {
    const defaultPreset = catalog?.presets.find((p) => p.id === 'guest_chat') || catalog?.presets[0];
    setForm(createInitialForm(defaultPreset));
    setFreshInviteLink(null);
    setIsUserModalOpen(true);
  };

  const openEditModal = (u: AdminUser) => {
    setForm({
      id: u.id,
      telegramUsername: u.telegramUsername || '',
      displayName: u.displayName || '',
      rolePreset: u.rolePreset || 'custom',
      accessScope: u.accessScope,
      allowedProjects: [...(u.allowedProjects || [])],
      projectRole: u.projectRole || 'developer',
      canUseChat: u.canUseChat,
      canUseTerminal: u.canUseTerminal,
      canUseGitWrite: u.canUseGitWrite,
      canManageProjects: u.canManageProjects,
      canViewServerMetrics: u.canViewServerMetrics,
      canImportCliSessions: u.canImportCliSessions,
      canUsePreviewProxy: u.canUsePreviewProxy,
      modelPolicy: {
        chatMode: u.modelPolicy?.chatMode || 'hydrogen_default',
        chatModels: [...(u.modelPolicy?.chatModels || [])],
        projectMode: u.modelPolicy?.projectMode || 'all',
        projectModels: [...(u.modelPolicy?.projectModels || [])],
        allowedEngines: [...(u.modelPolicy?.allowedEngines || ['gemini'])]
      },
      dailyRequestLimit: u.dailyRequestLimit ? String(u.dailyRequestLimit) : '',
      weeklyRequestLimit: u.weeklyRequestLimit ? String(u.weeklyRequestLimit) : '',
      maxConcurrentSessions: u.maxConcurrentSessions || 2,
      expiresAt: toDatetimeLocal(u.expiresAt),
      telegramNotifications: u.telegramNotifications
    });
    setFreshInviteLink(null);
    setIsUserModalOpen(true);
  };

  const applyPresetToForm = (preset: RolePreset) => {
    setForm((prev) => ({
      ...prev,
      rolePreset: preset.id,
      accessScope: preset.access_scope,
      projectRole: preset.project_role,
      canUseChat: preset.can_use_chat,
      canUseTerminal: preset.can_use_terminal,
      canUseGitWrite: preset.can_use_git_write,
      canManageProjects: preset.can_manage_projects,
      canViewServerMetrics: preset.can_view_server_metrics,
      canImportCliSessions: preset.can_import_cli_sessions,
      canUsePreviewProxy: preset.can_use_preview_proxy,
      modelPolicy: {
        chatMode: preset.model_policy.chatMode || 'hydrogen_default',
        chatModels: [...(preset.model_policy.chatModels || [])],
        projectMode: preset.model_policy.projectMode || 'all',
        projectModels: [...(preset.model_policy.projectModels || [])],
        allowedEngines: [...(preset.model_policy.allowedEngines || ['gemini'])]
      },
      dailyRequestLimit: preset.daily_request_limit ? String(preset.daily_request_limit) : '',
      weeklyRequestLimit: preset.weekly_request_limit ? String(preset.weekly_request_limit) : '',
      maxConcurrentSessions: preset.max_concurrent_sessions || 1
    }));
  };

  const setQuickExpiry = (hours: number | null) => {
    if (hours === null) {
      setForm((prev) => ({ ...prev, expiresAt: '' }));
      return;
    }
    setForm((prev) => ({ ...prev, expiresAt: toDatetimeLocal(Date.now() + hours * 3600 * 1000) }));
  };

  const toggleProjectInForm = (projectId: string) => {
    setForm((prev) => {
      const exists = prev.allowedProjects.includes(projectId);
      return {
        ...prev,
        allowedProjects: exists
          ? prev.allowedProjects.filter((id) => id !== projectId)
          : [...prev.allowedProjects, projectId]
      };
    });
  };

  const toggleEngineInPolicy = (engineId: string) => {
    setForm((prev) => {
      const cur = prev.modelPolicy.allowedEngines || [];
      const exists = cur.includes(engineId);
      const next = exists ? cur.filter((id) => id !== engineId) : [...cur, engineId];
      return {
        ...prev,
        modelPolicy: {
          ...prev.modelPolicy,
          allowedEngines: next.length > 0 ? next : ['gemini']
        }
      };
    });
  };

  const toggleCustomModel = (target: 'chatModels' | 'projectModels', modelKey: string) => {
    setForm((prev) => {
      const list = prev.modelPolicy[target] || [];
      const exists = list.includes(modelKey);
      return {
        ...prev,
        modelPolicy: {
          ...prev.modelPolicy,
          [target]: exists ? list.filter((m) => m !== modelKey) : [...list, modelKey]
        }
      };
    });
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUser(true);
    setBannerError(null);

    const effectivePreset = detectMatchingPresetId(form, catalog?.presets || []) || 'custom';
    const payload = {
      telegramUsername: form.telegramUsername.trim(),
      displayName: form.displayName.trim() || `@${form.telegramUsername.trim().replace(/^@+/, '')}`,
      rolePreset: effectivePreset,
      accessScope: form.accessScope,
      allowedProjects: form.allowedProjects,
      projectRole: form.projectRole,
      canUseChat: form.canUseChat,
      canUseTerminal: form.canUseTerminal,
      canUseGitWrite: form.canUseGitWrite,
      canManageProjects: form.canManageProjects,
      canViewServerMetrics: form.canViewServerMetrics,
      canImportCliSessions: form.canImportCliSessions,
      canUsePreviewProxy: form.canUsePreviewProxy,
      modelPolicy: form.modelPolicy,
      dailyRequestLimit: form.dailyRequestLimit ? Number(form.dailyRequestLimit) : null,
      weeklyRequestLimit: form.weeklyRequestLimit ? Number(form.weeklyRequestLimit) : null,
      maxConcurrentSessions: form.maxConcurrentSessions,
      expiresAt: form.expiresAt ? new Date(form.expiresAt).getTime() : null,
      telegramNotifications: form.telegramNotifications
    };

    try {
      if (form.id) {
        await updateAdminUser(form.id, payload);
        showToast('Права пользователя обновлены');
        setIsUserModalOpen(false);
        await loadAll();
      } else {
        const res = await inviteAdminUser(payload);
        await loadAll();
        if (res.inviteLink) {
          setFreshInviteLink({
            username: res.user.telegramUsername || form.telegramUsername,
            link: res.inviteLink
          });
          showToast(`Приглашение для @${res.user.telegramUsername} создано`);
        } else {
          setIsUserModalOpen(false);
          showToast(`Пользователь @${res.user.telegramUsername} добавлен`);
        }
      }
    } catch (err: any) {
      setBannerError(err.message || 'Ошибка сохранения пользователя');
    } finally {
      setSavingUser(false);
    }
  };

  const handleToggleBlock = async (u: AdminUser) => {
    const nextStatus = u.status === 'blocked' ? (u.telegramConnected ? 'active' : 'invited') : 'blocked';
    try {
      await updateAdminUser(u.id, { status: nextStatus });
      showToast(nextStatus === 'blocked' ? `Пользователь @${u.telegramUsername} заблокирован` : `Пользователь @${u.telegramUsername} разблокирован`);
      await loadAll();
    } catch (err: any) {
      setBannerError(err.message);
    }
  };

  const handleReinvite = async (u: AdminUser) => {
    try {
      const res = await reinviteAdminUser(u.id);
      if (res.inviteLink) {
        copyText(res.inviteLink, `reinv-${u.id}`);
        showToast(`Новая инвайт-ссылка для @${u.telegramUsername} скопирована`);
      }
      await loadAll();
    } catch (err: any) {
      setBannerError(err.message);
    }
  };

  const handleRevokeUserSessions = async (u: AdminUser) => {
    try {
      const res = await revokeAdminUserSessions(u.id);
      showToast(`Завершено сессий: ${res.revokedCount}`);
      await loadAll();
    } catch (err: any) {
      setBannerError(err.message);
    }
  };

  const handleDeleteUser = async (u: AdminUser) => {
    if (!window.confirm(`Удалить пользователя ${u.displayName} (@${u.telegramUsername || u.id})?`)) return;
    try {
      await deleteAdminUser(u.id);
      showToast('Пользователь удалён');
      await loadAll();
    } catch (err: any) {
      setBannerError(err.message);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await updateAdminSettings({ publicUrl: publicUrlInput.trim() });
      showToast('Настройки сохранены');
      await loadAll();
    } catch (err: any) {
      setBannerError(err.message);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleGenerateAdminBindLink = async () => {
    try {
      const res = await createSuperAdminTelegramBindLink();
      setAdminBindLink(res.bindLink);
    } catch (err: any) {
      setBannerError(err.message);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        (u.displayName || '').toLowerCase().includes(q) ||
        (u.telegramUsername || '').toLowerCase().includes(q) ||
        u.accessScope.toLowerCase().includes(q)
    );
  }, [users, searchQuery]);

  const projectNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of catalog?.projects || []) {
      m.set(p.id, p.name);
    }
    return m;
  }, [catalog]);

  const superAdminRow = users.find((u) => u.isSuperAdmin);

  return (
    <div
      data-testid="admin-panel"
      className="flex-1 min-h-0 flex flex-col bg-zinc-50 dark:bg-[#090b10] overflow-hidden"
    >
      {/* Admin Top Header — shown only in standalone mode */}
      {!embedded && (
        <div
          data-testid="admin-top-header"
          className="shrink-0 border-b border-zinc-200 dark:border-white/10 bg-white dark:bg-[#0d0f16] px-3 sm:px-6 py-2 sm:py-3"
        >
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <BrandOrbitalLogo variant="badge" sizePx={28} className="shrink-0" />
              <div className="min-w-0">
                <h1 className="text-sm sm:text-base font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2 truncate">
                  <span className="truncate">
                    Админ-панель<span className="hidden sm:inline"> AgentNexus</span>
                  </span>
                  {overview?.botInfo?.username && (
                    <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20 shrink-0">
                      <span className={`w-1.5 h-1.5 rounded-full ${overview.botInfo.running ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                      @{overview.botInfo.username}
                    </span>
                  )}
                </h1>
                <p className="hidden sm:block text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                  Управление пользователями, правами проектов, моделями и безопасностью
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={loadAll}
                disabled={loading}
                className="p-1.5 sm:p-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
                title="Обновить данные"
                aria-label="Обновить данные"
              >
                <RotateCw className={`w-4 h-4 ${loading ? 'animate-spin text-indigo-500' : ''}`} />
              </button>
              <button
                type="button"
                data-testid="admin-invite-user-btn"
                onClick={openInviteModal}
                className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center gap-1.5 shadow-sm transition cursor-pointer whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Пригласить<span className="hidden sm:inline"> в Telegram</span>
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Scrollable Content */}
      <div className={embedded ? 'w-full' : 'flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5'}>
        <div className={embedded ? 'space-y-5' : 'max-w-6xl mx-auto space-y-5'}>
          {/* Status Toasts */}
          {bannerError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-300 text-xs flex items-center justify-between gap-2">
              <span>{bannerError}</span>
              <button type="button" onClick={() => setBannerError(null)} className="cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {bannerSuccess && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                {bannerSuccess}
              </span>
              <button type="button" onClick={() => setBannerSuccess(null)} className="cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Sub-tabs (shown only in standalone mode; unified /me hub renders its own tabs) */}
          {!embedded && (
            <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-zinc-200 dark:border-white/10">
              {[
                { id: 'users' as AdminTab, label: 'Пользователи', icon: Users, badge: users.length },
                { id: 'accounts' as AdminTab, label: 'Аккаунты', icon: KeyRound },
                { id: 'servers' as AdminTab, label: 'Серверы', icon: Server },
                { id: 'gateway' as AdminTab, label: 'API-шлюз', icon: Webhook },
                { id: 'sessions' as AdminTab, label: 'Сессии', icon: Activity, badge: webSessions.length + runningAgents.length },
                { id: 'stats' as AdminTab, label: 'Статистика', icon: BarChart3 },
                { id: 'audit' as AdminTab, label: 'Аудит и настройки', icon: Settings2, badge: overview?.incidents24h || undefined }
              ].map((t) => {
                const Icon = t.icon;
                const isActive = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    data-testid={`admin-tab-${t.id}`}
                    onClick={() => {
                      setActiveTab(t.id);
                      onTabChange?.(t.id);
                    }}
                    className={`px-3.5 py-2 rounded-t-xl text-xs font-medium flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer border-b-2 ${
                      isActive
                        ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400 bg-white dark:bg-[#11131d]'
                        : 'border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                    {t.badge !== undefined && t.badge > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                        {t.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* ==================== TAB 1: USERS ==================== */}
          {activeTab === 'users' && (
            <div className="space-y-3" data-testid="admin-users-section">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="relative flex-1 min-w-[200px] max-w-sm">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Поиск по имени или @username..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl text-xs bg-white dark:bg-[#11131d] border border-zinc-200 dark:border-white/10 text-zinc-900 dark:text-zinc-100 focus:outline-hidden focus:border-indigo-500"
                  />
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={loadAll}
                    disabled={loading}
                    className="p-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-[#11131d] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
                    title="Обновить список"
                    aria-label="Обновить список"
                  >
                    <RotateCw className={`w-4 h-4 ${loading ? 'animate-spin text-indigo-500' : ''}`} />
                  </button>
                  <button
                    type="button"
                    data-testid="admin-invite-user-btn"
                    onClick={openInviteModal}
                    className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center gap-1.5 shadow-sm transition cursor-pointer whitespace-nowrap"
                  >
                    <UserPlus className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Пригласить<span className="hidden sm:inline"> в Telegram</span>
                    </span>
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                {filteredUsers.map((u) => {
                  const statusCfg: Record<string, { label: string; cls: string }> = {
                    active: { label: 'Активен', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
                    invited: { label: 'Приглашён', cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300' },
                    blocked: { label: 'Заблокирован', cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300' },
                    expired: { label: 'Истёк', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' }
                  };
                  const st = statusCfg[u.status] || statusCfg.invited;

                  const scopeLabel = u.isSuperAdmin
                    ? 'Полный доступ'
                    : u.accessScope === 'all_projects'
                    ? 'Все проекты'
                    : u.accessScope === 'selected_projects'
                    ? `Проекты (${u.allowedProjects.length})`
                    : 'Только AI Чат';

                  const chatModelLabel = u.isSuperAdmin
                    ? 'Все модели'
                    : u.modelPolicy?.chatMode === 'hydrogen_default'
                    ? 'Чат: Hydrogen (≤High)'
                    : u.modelPolicy?.chatMode === 'custom'
                    ? `Чат: ${u.modelPolicy.chatModels.length} мод.`
                    : 'Чат: все';

                  return (
                    <div
                      key={u.id}
                      data-testid={`admin-user-card-${u.telegramUsername || u.id}`}
                      className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                            {u.displayName}
                          </span>
                          {u.telegramUsername && (
                            <span className="text-xs font-mono text-sky-600 dark:text-sky-400">
                              @{u.telegramUsername}
                            </span>
                          )}
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${st.cls}`}>
                            {st.label}
                          </span>
                          {u.isSuperAdmin && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                              SUPERADMIN
                            </span>
                          )}
                          {!u.isSuperAdmin && u.accessScope !== 'chat_only' && u.projectRole === 'viewer' && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                              Read-Only / Plan
                            </span>
                          )}
                        </div>

                        {/* Permissions & Projects chips */}
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800/80 text-zinc-700 dark:text-zinc-300">
                            <FolderGit2 className="w-3 h-3 text-indigo-500" />
                            {scopeLabel}
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800/80 text-zinc-700 dark:text-zinc-300">
                            <Cpu className="w-3 h-3 text-purple-500" />
                            {chatModelLabel}
                          </span>
                          {u.canUseTerminal && !u.isSuperAdmin && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-400">
                              <Terminal className="w-3 h-3" />
                              Терминал
                            </span>
                          )}
                          {u.accessScope === 'selected_projects' && u.allowedProjects.map((pid) => (
                            <span
                              key={pid}
                              className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 font-mono text-[10px]"
                            >
                              {projectNameMap.get(pid) || pid}
                            </span>
                          ))}
                        </div>

                        {/* Meta line */}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-zinc-500 dark:text-zinc-400 font-mono">
                          <span>
                            24ч: {u.usage?.daily || 0}{u.dailyRequestLimit ? `/${u.dailyRequestLimit}` : ''}
                          </span>
                          <span>
                            7д: {u.usage?.weekly || 0}{u.weeklyRequestLimit ? `/${u.weeklyRequestLimit}` : ''}
                          </span>
                          <span>Сессий: {u.activeSessionsCount}</span>
                          <span>Вход: {formatDateTime(u.lastLoginAt)}</span>
                          {u.expiresAt && (
                            <span className="text-amber-600 dark:text-amber-400">
                              До: {formatDateTime(u.expiresAt)}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        {u.inviteLink && u.status === 'invited' && (
                          <button
                            type="button"
                            onClick={() => copyText(u.inviteLink!, `inv-${u.id}`)}
                            className="px-2.5 py-1.5 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 text-[11px] font-medium flex items-center gap-1 cursor-pointer transition"
                            title="Скопировать ссылку приглашения"
                          >
                            {copiedId === `inv-${u.id}` ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            <span>Инвайт</span>
                          </button>
                        )}
                        {!u.isSuperAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(u)}
                              className="p-2 rounded-lg bg-zinc-100 dark:bg-zinc-800/80 hover:bg-indigo-500/15 text-zinc-600 dark:text-zinc-300 hover:text-indigo-600 dark:hover:text-indigo-300 transition cursor-pointer"
                              title="Настроить права"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReinvite(u)}
                              className="p-2 rounded-lg bg-zinc-100 dark:bg-zinc-800/80 hover:bg-sky-500/15 text-zinc-600 dark:text-zinc-300 hover:text-sky-600 transition cursor-pointer"
                              title="Перевыпустить инвайт-ссылку"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRevokeUserSessions(u)}
                              className="p-2 rounded-lg bg-zinc-100 dark:bg-zinc-800/80 hover:bg-amber-500/15 text-zinc-600 dark:text-zinc-300 hover:text-amber-600 transition cursor-pointer"
                              title="Сбросить все активные сессии пользователя"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleBlock(u)}
                              className={`p-2 rounded-lg bg-zinc-100 dark:bg-zinc-800/80 transition cursor-pointer ${
                                u.status === 'blocked'
                                  ? 'text-emerald-600 hover:bg-emerald-500/15'
                                  : 'text-zinc-600 dark:text-zinc-300 hover:text-rose-600 hover:bg-rose-500/15'
                              }`}
                              title={u.status === 'blocked' ? 'Разблокировать' : 'Заблокировать'}
                            >
                              {u.status === 'blocked' ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Ban className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteUser(u)}
                              className="p-2 rounded-lg bg-zinc-100 dark:bg-zinc-800/80 hover:bg-rose-500/15 text-zinc-600 dark:text-zinc-300 hover:text-rose-600 transition cursor-pointer"
                              title="Удалить пользователя"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ==================== TAB 1b: ACCOUNTS ==================== */}
          {activeTab === 'accounts' && (
            <AccountsManager onAccountActivated={() => onAccountActivated?.()} />
          )}

          {/* ==================== TAB 1b2: REMOTE SERVERS ==================== */}
          {activeTab === 'servers' && <ServersAdminTab />}

          {/* ==================== TAB 1c: AI GATEWAY ==================== */}
          {activeTab === 'gateway' && <ApiGatewayPanel />}

          {/* ==================== TAB 2: SESSIONS ==================== */}
          {activeTab === 'sessions' && (
            <div className="space-y-4" data-testid="admin-sessions-section">
              {/* Direct Connect by agy_id / Session ID + Problematic Sessions Inspector */}
              <div className="p-4 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-3.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-700 dark:text-zinc-200 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                      <span>Подключение к AI-сессиям и диагностика проблем</span>
                    </h3>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                      Вставьте <code className="font-mono">agy_id</code> или UUID любой сессии (включая личные AI Чаты пользователей), чтобы открыть её и решить проблему.
                    </p>
                  </div>
                </div>

                {/* Quick Connect Form */}
                <form onSubmit={handleAgyConnectSubmit} className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    data-testid="admin-agy-connect-input"
                    value={agyLookupInput}
                    onChange={(e) => setAgyLookupInput(e.target.value)}
                    placeholder="Вставьте agy_id или ID сессии (например: a62847c5-8d15-4212-ba6c-ea3804693155)"
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-zinc-300 dark:border-white/15 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  />
                  <button
                    type="submit"
                    data-testid="admin-agy-connect-btn"
                    disabled={agyLookupLoading || !agyLookupInput.trim()}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition"
                  >
                    {agyLookupLoading ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Link2 className="w-3.5 h-3.5" />
                    )}
                    <span>Подключиться</span>
                  </button>
                </form>

                {/* Filter bar + Search */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 border-t border-zinc-100 dark:border-white/10">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {(
                      [
                        { id: 'problematic', label: 'Проблемные' },
                        { id: 'all', label: 'Все сессии' },
                        { id: 'active', label: 'Активные' }
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        data-testid={`admin-conv-filter-${f.id}`}
                        onClick={() => setConvFilter(f.id)}
                        className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer transition ${
                          convFilter === f.id
                            ? 'bg-indigo-600 text-white shadow-2xs'
                            : 'bg-zinc-100 dark:bg-white/5 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-white/10'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      data-testid="admin-conv-search-input"
                      value={convSearch}
                      onChange={(e) => setConvSearch(e.target.value)}
                      placeholder="Поиск по agy_id, пользователю, ошибке…"
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-zinc-200 dark:border-white/15 bg-zinc-50 dark:bg-zinc-900/60 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/35"
                    />
                  </div>
                </div>

                {/* Conversations list */}
                <div data-testid="admin-conversations-list" className="space-y-2 max-h-[380px] overflow-y-auto pr-0.5">
                  {adminConvs.length === 0 ? (
                    <p className="text-xs text-zinc-400 py-5 text-center">
                      {convFilter === 'problematic'
                        ? 'Проблемных сессий не найдено'
                        : 'Сессии по фильтру не найдены'}
                    </p>
                  ) : (
                    adminConvs.map((c) => (
                      <div
                        key={c.id}
                        data-testid={`admin-conv-row-${c.id}`}
                        className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                          c.isProblematic
                            ? 'bg-rose-50/40 dark:bg-rose-500/5 border-rose-200/80 dark:border-rose-500/25'
                            : 'bg-zinc-50 dark:bg-zinc-900/60 border-zinc-200/80 dark:border-white/10'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate max-w-[340px]">
                              {c.title}
                            </span>
                            {c.lastError && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 font-mono text-[10px] font-semibold">
                                {c.lastError}
                              </span>
                            )}
                            {!c.lastError && c.lastMessageStatus === 'stopped' && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono text-[10px] font-semibold">
                                stopped
                              </span>
                            )}
                            {c.isRunning && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-mono text-[10px] font-semibold">
                                running
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 flex-wrap text-[11px] text-zinc-500 dark:text-zinc-400">
                            <span className="font-medium text-zinc-700 dark:text-zinc-300">{c.projectName}</span>
                            <span>·</span>
                            <span>
                              {c.ownerDisplayName}
                              {c.ownerTelegramUsername ? ` (@${c.ownerTelegramUsername})` : ''}
                            </span>
                            <span>·</span>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(c.canonicalId);
                                showToast(`ID скопирован: ${c.canonicalId}`);
                              }}
                              className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-zinc-200/70 dark:bg-white/10 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 text-zinc-700 dark:text-zinc-300 cursor-pointer"
                              title="Копировать agy_id / ID сессии"
                            >
                              {c.agyId ? `agy:${c.agyId.slice(0, 8)}…` : `id:${c.id.slice(0, 8)}…`}
                            </button>
                            <span>·</span>
                            <span>{formatDateTime(c.updatedAt)}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            data-testid="admin-connect-session-btn"
                            onClick={() => {
                              if (onConnectToSession) {
                                onConnectToSession({ id: c.id, projectId: c.projectId, agyId: c.agyId });
                              } else {
                                window.open(`/s/${c.canonicalId}`, '_blank', 'noopener,noreferrer');
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                          >
                            <span>Подключиться</span>
                          </button>
                          <a
                            href={`/s/${c.canonicalId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 rounded-lg border border-zinc-200 dark:border-white/15 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/10 transition"
                            title="Открыть в новой вкладке"
                          >
                            <Link2 className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Running AI Agent Tasks */}
              <div className="p-4 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                  <span>Запущенные AI-задачи ({runningAgents.length})</span>
                </h3>
                {runningAgents.length === 0 ? (
                  <p className="text-xs text-zinc-400 py-4 text-center">Сейчас нет активных AI-процессов</p>
                ) : (
                  <div className="space-y-2">
                    {runningAgents.map((a) => (
                      <div
                        key={a.conversationId}
                        className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-white/10 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 text-xs">
                          <div className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                            {a.projectName} · {a.userDisplayName}
                          </div>
                          <div className="text-[11px] font-mono text-zinc-500 truncate">
                            {a.engine} / {a.model} · с {formatDateTime(a.startTime)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await stopAdminAgentSession(a.conversationId);
                            showToast('AI-сессия остановлена');
                            loadAll();
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Square className="w-3 h-3 fill-current" />
                          <span>Стоп</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Active Web Sessions */}
              <div className="p-4 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Активные веб-сессии ({webSessions.length})</span>
                </h3>
                <div className="space-y-2 max-h-[420px] overflow-y-auto pr-0.5">
                  {webSessions.map((s) => (
                    <div
                      key={s.sessionId}
                      className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-white/10 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 text-xs">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-zinc-900 dark:text-zinc-100">{s.displayName}</span>
                          {s.telegramUsername && (
                            <span className="font-mono text-[11px] text-sky-500">@{s.telegramUsername}</span>
                          )}
                          {s.isCurrent && (
                            <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 text-[9.5px] font-semibold">
                              вы
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] font-mono text-zinc-500">
                          {s.ip} · активность: {formatDateTime(s.lastActiveAt)}
                        </div>
                      </div>
                      {!s.isCurrent && (
                        <button
                          type="button"
                          onClick={async () => {
                            await revokeAdminSession(s.sessionId);
                            showToast('Сессия завершена');
                            loadAll();
                          }}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer shrink-0"
                          title="Завершить сессию"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 3: USAGE STATS ==================== */}
          {activeTab === 'stats' && (
            <div className="space-y-4" data-testid="admin-stats-section">
              {/* Bot Status + Overview KPI Cards */}
              {overview && (
                <div className="space-y-3" data-testid="admin-stats-overview">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {overview.botInfo?.username && (
                        <span
                          data-testid="admin-bot-badge"
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-mono bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20"
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${overview.botInfo.running ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                          @{overview.botInfo.username}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={loadAll}
                      disabled={loading}
                      className="p-2 rounded-xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-[#11131d] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
                      title="Обновить сводку"
                      aria-label="Обновить сводку"
                    >
                      <RotateCw className={`w-4 h-4 ${loading ? 'animate-spin text-indigo-500' : ''}`} />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="admin-overview-kpi-grid">
                    <div className="p-3.5 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10">
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center justify-between">
                        <span>Участники</span>
                        <Users className="w-3.5 h-3.5 text-indigo-500" />
                      </div>
                      <div className="text-xl font-bold text-zinc-900 dark:text-zinc-100 mt-1 font-mono">
                        {overview.usersTotal}
                      </div>
                      <div className="text-[10.5px] text-zinc-500 mt-0.5">
                        активных: {overview.usersActive} · ожидают: {overview.usersInvited}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10">
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center justify-between">
                        <span>Активные сессии</span>
                        <Activity className="w-3.5 h-3.5 text-emerald-500" />
                      </div>
                      <div className="text-xl font-bold text-zinc-900 dark:text-zinc-100 mt-1 font-mono">
                        {overview.webSessionsCount}
                      </div>
                      <div className="text-[10.5px] text-zinc-500 mt-0.5">
                        AI-задач в работе: {overview.runningAgentsCount}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10">
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center justify-between">
                        <span>Запросов (24ч)</span>
                        <BarChart3 className="w-3.5 h-3.5 text-sky-500" />
                      </div>
                      <div className="text-xl font-bold text-zinc-900 dark:text-zinc-100 mt-1 font-mono">
                        {overview.requests24h}
                      </div>
                      <div className="text-[10.5px] text-zinc-500 mt-0.5">
                        по всем движкам и моделям
                      </div>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10">
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center justify-between">
                        <span>Событий безопасности</span>
                        <FileWarning className={`w-3.5 h-3.5 ${overview.incidents24h > 0 ? 'text-amber-500' : 'text-zinc-400'}`} />
                      </div>
                      <div className="text-xl font-bold text-zinc-900 dark:text-zinc-100 mt-1 font-mono">
                        {overview.incidents24h}
                      </div>
                      <div className="text-[10.5px] text-zinc-500 mt-0.5">
                        за последние 24 часа
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="text-xs text-zinc-500 dark:text-zinc-400">
                  Всего запросов за период: <strong className="text-zinc-900 dark:text-zinc-100 font-mono">{stats?.total || 0}</strong>
                </div>
                <div className="flex items-center flex-wrap gap-2">
                  <button
                    type="button"
                    data-testid="admin-stats-sync-btn"
                    disabled={syncingTokens}
                    onClick={async () => {
                      setSyncingTokens(true);
                      setBannerError(null);
                      try {
                        const res = await syncAdminTokenStats();
                        const fresh = await fetchAdminStats(statsRange);
                        setStats(fresh);
                        setBannerSuccess(
                          `Логи agy синхронизированы: ${res.scannedFiles} файлов, ${res.importedTurns} ходов, обновлено ${res.updatedMessages} сообщений`
                        );
                      } catch (err: any) {
                        setBannerError(err.message || 'Ошибка синхронизации логов');
                      } finally {
                        setSyncingTokens(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white dark:bg-[#11131d] border border-zinc-200 dark:border-white/10 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.06] transition cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingTokens ? 'animate-spin' : ''}`} />
                    <span>{syncingTokens ? 'Синхронизация...' : 'Синхронизировать логи'}</span>
                  </button>
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#11131d] border border-zinc-200 dark:border-white/10">
                    {(['24h', '7d', '30d', 'all'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        data-testid={`admin-stats-range-${r}`}
                        onClick={() => setStatsRange(r)}
                        className={`px-2.5 sm:px-3 py-1 rounded-lg text-xs font-medium cursor-pointer transition ${
                          statsRange === r
                            ? 'bg-indigo-600 text-white'
                            : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                        }`}
                      >
                        {r === '24h' ? '24 часа' : r === '7d' ? '7 дней' : r === '30d' ? '30 дней' : 'Всё время'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <TokenStatsPanel
                tokens={stats?.tokens}
                projectNames={Object.fromEntries(
                  (catalog?.projects || []).map((p) => [p.id, p.name])
                )}
              />

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    По пользователям
                  </h3>
                  {!stats?.byUser?.length ? (
                    <p className="text-xs text-zinc-400 py-4 text-center">Нет данных за период</p>
                  ) : (
                    <div className="space-y-2.5">
                      {stats.byUser.map((row) => {
                        const pct = stats.total > 0 ? Math.round((row.requests / stats.total) * 100) : 0;
                        return (
                          <div key={row.user_id} className="space-y-1 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate">
                                {row.display_name || row.user_id}
                                {row.telegram_username ? ` (@${row.telegram_username})` : ''}
                              </span>
                              <span className="font-mono text-zinc-600 dark:text-zinc-400 shrink-0">
                                {row.requests} ({pct}%)
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                              <div className="h-full rounded-full bg-indigo-500" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="p-4 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    По моделям AI
                  </h3>
                  {!stats?.byModel?.length ? (
                    <p className="text-xs text-zinc-400 py-4 text-center">Нет данных за период</p>
                  ) : (
                    <div className="space-y-2.5">
                      {stats.byModel.map((row) => {
                        const pct = stats.total > 0 ? Math.round((row.requests / stats.total) * 100) : 0;
                        return (
                          <div key={`${row.engine}:${row.model}`} className="space-y-1 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-zinc-800 dark:text-zinc-200 truncate">
                                {row.engine} / {row.model}
                              </span>
                              <span className="font-mono text-zinc-600 dark:text-zinc-400 shrink-0">
                                {row.requests} ({pct}%)
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                              <div className="h-full rounded-full bg-purple-500" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 4: AUDIT & SETTINGS ==================== */}
          {activeTab === 'audit' && (
            <div className="space-y-4" data-testid="admin-audit-section">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* SuperAdmin Telegram Bind */}
                <div className="p-4 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                      <Send className="w-4 h-4 text-sky-500" />
                      <span>Telegram суперадмина (OTP + алерты)</span>
                    </h3>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                      superAdminRow?.telegramConnected
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    }`}>
                      {superAdminRow?.telegramConnected
                        ? `@${superAdminRow.telegramUsername || 'привязан'}`
                        : 'Не привязан'}
                    </span>
                  </div>
                  <p className="text-zinc-500 dark:text-zinc-400 leading-relaxed">
                    Привяжите свой Telegram к <strong>@{overview?.botInfo?.username || 'боту'}</strong>, чтобы входить по одноразовому коду и мгновенно получать алерты при брутфорсе, попытках обхода песочницы и активации приглашений.
                  </p>
                  <button
                    type="button"
                    onClick={handleGenerateAdminBindLink}
                    className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-medium inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{superAdminRow?.telegramConnected ? 'Обновить привязку Telegram' : 'Сгенерировать ссылку привязки'}</span>
                  </button>
                  {adminBindLink && (
                    <div className="p-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-sky-500/30 flex items-center gap-2">
                      <a
                        href={adminBindLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 truncate font-mono text-[11px] text-sky-600 dark:text-sky-400 hover:underline"
                      >
                        {adminBindLink}
                      </a>
                      <button
                        type="button"
                        onClick={() => copyText(adminBindLink, 'admin-bind')}
                        className="p-1.5 rounded-lg bg-zinc-200/70 dark:bg-zinc-800 cursor-pointer"
                      >
                        {copiedId === 'admin-bind' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                      <a
                        href={adminBindLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 rounded-lg bg-sky-600 text-white"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  )}
                </div>

                {/* Global Settings */}
                <form
                  onSubmit={handleSaveSettings}
                  className="p-4 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-3 text-xs"
                >
                  <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                    <Settings2 className="w-4 h-4 text-indigo-500" />
                    <span>Настройки панели и ссылок в уведомлениях</span>
                  </h3>
                  <div>
                    <label className="block text-[11px] text-zinc-500 dark:text-zinc-400 mb-1">
                      Публичный URL панели (для ссылок в Telegram-уведомлениях)
                    </label>
                    <input
                      type="url"
                      value={publicUrlInput}
                      onChange={(e) => setPublicUrlInput(e.target.value)}
                      placeholder="https://panel.example.com"
                      className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-white/10 text-zinc-900 dark:text-zinc-100 font-mono text-xs focus:outline-hidden focus:border-indigo-500"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-medium cursor-pointer transition disabled:opacity-50"
                  >
                    {savingSettings ? 'Сохранение...' : 'Сохранить настройки'}
                  </button>
                </form>
              </div>

              {/* Security Audit Log Table */}
              <div className="p-4 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  <FileWarning className="w-3.5 h-3.5 text-amber-500" />
                  <span>Журнал аудита и безопасности ({auditLogs.length})</span>
                </h3>
                {auditLogs.length === 0 ? (
                  <p className="text-xs text-zinc-400 py-6 text-center">Инцидентов и событий пока нет</p>
                ) : (
                  <div className="space-y-1.5 max-h-[380px] overflow-y-auto pr-0.5">
                    {auditLogs.map((log) => (
                      <div
                        key={log.id}
                        className="p-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/70 dark:border-white/5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                              {log.risk_category}
                            </span>
                            <span className="font-mono text-[10.5px] text-zinc-500">
                              user: {log.user_id || '—'} · ip: {log.ip}
                            </span>
                          </div>
                          <div className="text-zinc-800 dark:text-zinc-200">{log.reason}</div>
                          {log.prompt_snippet && (
                            <div className="text-[10.5px] font-mono text-zinc-500 truncate max-w-2xl">
                              {log.prompt_snippet}
                            </div>
                          )}
                        </div>
                        <span className="text-[10.5px] font-mono text-zinc-400 shrink-0">
                          {formatDateTime(log.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ==================== INVITE / EDIT USER MODAL ==================== */}
      {isUserModalOpen && (
        <div
          className="fixed inset-0 z-[110] bg-black/65 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4"
          onClick={() => setIsUserModalOpen(false)}
        >
          <div
            data-testid="admin-user-modal"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-[#12141e] shadow-2xl overflow-hidden"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-zinc-200 dark:border-white/10 shrink-0">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-indigo-500" />
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {form.id ? 'Редактирование прав участника' : 'Пригласить участника по Telegram'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsUserModalOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Fresh Invite Link Confirmation View */}
            {freshInviteLink ? (
              <div className="p-5 space-y-4 text-xs">
                <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 space-y-2">
                  <div className="font-semibold text-sm text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Приглашение для @{freshInviteLink.username} создано!</span>
                  </div>
                  <p className="text-zinc-600 dark:text-zinc-300 leading-relaxed">
                    Отправьте эту ссылку участнику в Telegram. После нажатия <b>Start</b> в боте его доступ автоматически активируется и бот сможет присылать коды входа.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="text"
                      readOnly
                      value={freshInviteLink.link}
                      data-testid="generated-invite-link-input"
                      className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-white/10 font-mono text-[11px] text-zinc-800 dark:text-zinc-200"
                    />
                    <button
                      type="button"
                      onClick={() => copyText(freshInviteLink.link, 'fresh-inv')}
                      className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedId === 'fresh-inv' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedId === 'fresh-inv' ? 'Скопировано' : 'Копировать'}</span>
                    </button>
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setFreshInviteLink(null);
                      setIsUserModalOpen(false);
                    }}
                    className="px-4 py-2 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium cursor-pointer"
                  >
                    Готово
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSaveUser} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 text-xs">
                {/* Identity */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 mb-1">
                      Telegram @username *
                    </label>
                    <input
                      type="text"
                      required
                      data-testid="invite-tg-username-input"
                      value={form.telegramUsername}
                      onChange={(e) => setForm((p) => ({ ...p, telegramUsername: e.target.value }))}
                      placeholder="username (без @ или с @)"
                      className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-white/10 text-zinc-900 dark:text-zinc-100 font-mono focus:outline-hidden focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 mb-1">
                      Отображаемое имя
                    </label>
                    <input
                      type="text"
                      data-testid="invite-display-name-input"
                      value={form.displayName}
                      onChange={(e) => setForm((p) => ({ ...p, displayName: e.target.value }))}
                      placeholder="Например: Иван (Backend)"
                      className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-white/10 text-zinc-900 dark:text-zinc-100 focus:outline-hidden focus:border-indigo-500"
                    />
                  </div>
                </div>

                {/* Role Presets */}
                {catalog && catalog.presets.length > 0 && (() => {
                  const matchedPresetId = detectMatchingPresetId(form, catalog.presets);
                  const isCustomConfig = !matchedPresetId;
                  return (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 uppercase tracking-wider">
                          Быстрый пресет прав
                        </label>
                        {isCustomConfig && (
                          <span
                            data-testid="custom-permissions-badge"
                            className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10.5px] font-semibold"
                          >
                            Индивидуальные настройки
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {catalog.presets.map((pr) => {
                          const active = matchedPresetId === pr.id;
                          return (
                            <button
                              key={pr.id}
                              type="button"
                              data-testid={`preset-btn-${pr.id}`}
                              data-active={active ? 'true' : 'false'}
                              onClick={() => applyPresetToForm(pr)}
                              className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
                                active
                                  ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-500 text-indigo-900 dark:text-indigo-200'
                                  : 'bg-zinc-50/70 dark:bg-zinc-900/50 border-zinc-200 dark:border-white/10 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/60'
                              }`}
                            >
                              <div className="font-semibold text-xs">{pr.name}</div>
                              <div className="text-[10.5px] text-zinc-500 dark:text-zinc-400 mt-0.5 leading-snug">
                                {pr.description}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                {/* Access Scope & Projects */}
                <div className="space-y-3 p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-white/10">
                  <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 uppercase tracking-wider">
                    Уровень доступа к проектам и чату
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {[
                      { id: 'chat_only' as AccessScope, label: 'Только AI Чат', desc: 'Без доступа к серверу' },
                      { id: 'selected_projects' as AccessScope, label: 'Выбранные проекты', desc: '1 или несколько штук' },
                      { id: 'all_projects' as AccessScope, label: 'Все проекты', desc: 'Все проекты на сервере' }
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setForm((p) => ({
                            ...p,
                            rolePreset: 'custom',
                            accessScope: opt.id,
                            canUseChat: opt.id === 'chat_only' ? true : p.canUseChat
                          }))
                        }
                        className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                          form.accessScope === opt.id
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white dark:bg-zinc-950 border-zinc-200 dark:border-white/10 text-zinc-700 dark:text-zinc-300'
                        }`}
                      >
                        <div className="font-semibold text-xs">{opt.label}</div>
                        <div className={`text-[10px] mt-0.5 ${form.accessScope === opt.id ? 'text-indigo-100' : 'text-zinc-400'}`}>
                          {opt.desc}
                        </div>
                      </button>
                    ))}
                  </div>

                  {form.accessScope === 'selected_projects' && catalog && (
                    <div className="space-y-1.5 pt-1">
                      <div className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                        Выберите разрешённые проекты ({form.allowedProjects.length}):
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto">
                        {catalog.projects.map((proj) => {
                          const checked = form.allowedProjects.includes(proj.id);
                          return (
                            <label
                              key={proj.id}
                              className={`flex items-center gap-2 p-2 rounded-lg border cursor-pointer transition ${
                                checked
                                  ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-400 dark:border-indigo-500/60'
                                  : 'bg-white dark:bg-zinc-950 border-zinc-200 dark:border-white/10'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleProjectInForm(proj.id)}
                                className="rounded text-indigo-600"
                              />
                              <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">{proj.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {form.accessScope !== 'chat_only' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-zinc-200/70 dark:border-white/10">
                      <div>
                        <label className="block text-[10.5px] font-medium text-zinc-500 mb-1">Роль в проектах</label>
                        <select
                          value={form.projectRole}
                          onChange={(e) =>
                            setForm((p) => ({
                              ...p,
                              projectRole: e.target.value as ProjectRole,
                              canUseGitWrite: e.target.value === 'viewer' ? false : p.canUseGitWrite,
                              canManageProjects: e.target.value === 'viewer' ? false : p.canManageProjects
                            }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-white/10 text-zinc-800 dark:text-zinc-200"
                        >
                          <option value="developer">Разработчик (правки кода + агент)</option>
                          <option value="viewer">Наблюдатель (Read-Only / Plan-only)</option>
                        </select>
                      </div>
                      <label className="flex items-center gap-2 pt-5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={form.canUseChat}
                          onChange={(e) => setForm((p) => ({ ...p, canUseChat: e.target.checked }))}
                          className="rounded text-indigo-600"
                        />
                        <span className="text-zinc-700 dark:text-zinc-300">Разрешить режим AI Чат</span>
                      </label>
                    </div>
                  )}

                  {/* Granular Capabilities */}
                  {form.accessScope !== 'chat_only' && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 border-t border-zinc-200/70 dark:border-white/10">
                      {[
                        { key: 'canUseGitWrite', label: 'Git commit/push', disabled: form.projectRole === 'viewer' },
                        { key: 'canManageProjects', label: 'Добавлять папки', disabled: form.projectRole === 'viewer' },
                        { key: 'canViewServerMetrics', label: 'Метрики сервера', disabled: false },
                        { key: 'canUsePreviewProxy', label: 'Web Preview', disabled: false },
                        { key: 'canImportCliSessions', label: 'Импорт CLI', disabled: false },
                        { key: 'canUseTerminal', label: 'PTY Терминал ⚠️', disabled: false }
                      ].map((cap) => (
                        <label
                          key={cap.key}
                          className={`flex items-center gap-1.5 text-[11px] ${cap.disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'}`}
                        >
                          <input
                            type="checkbox"
                            disabled={cap.disabled}
                            checked={(form as any)[cap.key]}
                            onChange={(e) => setForm((p) => ({ ...p, [cap.key]: e.target.checked }))}
                            className="rounded text-indigo-600"
                          />
                          <span className="text-zinc-700 dark:text-zinc-300">{cap.label}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                {/* Model Policy */}
                <div className="space-y-3 p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-white/10">
                  <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 uppercase tracking-wider">
                    Политика выбора AI-моделей
                  </label>

                  {/* Allowed Engines */}
                  {catalog && (
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-[11px] text-zinc-500">Движки:</span>
                      {catalog.engines.map((eng) => (
                        <label key={eng.id} className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={form.modelPolicy.allowedEngines.includes(eng.id)}
                            onChange={() => toggleEngineInPolicy(eng.id)}
                            className="rounded text-indigo-600"
                          />
                          <span className="text-zinc-700 dark:text-zinc-300 font-medium">{eng.name}</span>
                        </label>
                      ))}
                    </div>
                  )}

                  {/* Chat Model Policy */}
                  <div className="space-y-2 pt-2 border-t border-zinc-200/70 dark:border-white/10">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-medium text-zinc-700 dark:text-zinc-300">Модели для AI Чата:</span>
                      <select
                        data-testid="chat-model-policy-select"
                        value={form.modelPolicy.chatMode}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            modelPolicy: { ...p.modelPolicy, chatMode: e.target.value as any }
                          }))
                        }
                        className="px-2.5 py-1 rounded-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-white/10 text-zinc-800 dark:text-zinc-200"
                      >
                        <option value="hydrogen_default">Только Hydrogen до High (по умолчанию)</option>
                        <option value="all">Все доступные модели</option>
                        <option value="custom">Выбрать конкретные модели</option>
                      </select>
                    </div>

                    {form.modelPolicy.chatMode === 'custom' && catalog && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto p-2 rounded-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-white/10">
                        {catalog.engines
                          .filter((e) => form.modelPolicy.allowedEngines.includes(e.id))
                          .flatMap((e) =>
                            e.models
                              .filter((m) => m.id !== 'auto')
                              .map((m) => {
                                const checked = form.modelPolicy.chatModels.includes(m.id);
                                return (
                                  <label key={`${e.id}:${m.id}`} className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => toggleCustomModel('chatModels', m.id)}
                                      className="rounded text-indigo-600"
                                    />
                                    <span className="truncate text-zinc-700 dark:text-zinc-300">{m.name}</span>
                                  </label>
                                );
                              })
                          )}
                      </div>
                    )}
                  </div>

                  {/* Project Model Policy */}
                  {form.accessScope !== 'chat_only' && (
                    <div className="space-y-2 pt-2 border-t border-zinc-200/70 dark:border-white/10">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-medium text-zinc-700 dark:text-zinc-300">Модели для проектов:</span>
                        <select
                          value={form.modelPolicy.projectMode}
                          onChange={(e) =>
                            setForm((p) => ({
                              ...p,
                              modelPolicy: { ...p.modelPolicy, projectMode: e.target.value as any }
                            }))
                          }
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-white/10 text-zinc-800 dark:text-zinc-200"
                        >
                          <option value="all">Все модели выбранных движков</option>
                          <option value="custom">Выбрать конкретные модели</option>
                        </select>
                      </div>

                      {form.modelPolicy.projectMode === 'custom' && catalog && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto p-2 rounded-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-white/10">
                          {catalog.engines
                            .filter((e) => form.modelPolicy.allowedEngines.includes(e.id))
                            .flatMap((e) =>
                              e.models.map((m) => {
                                const checked = form.modelPolicy.projectModels.includes(m.id);
                                return (
                                  <label key={`${e.id}:${m.id}`} className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => toggleCustomModel('projectModels', m.id)}
                                      className="rounded text-indigo-600"
                                    />
                                    <span className="truncate text-zinc-700 dark:text-zinc-300">{m.name}</span>
                                  </label>
                                );
                              })
                            )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Quotas & Expiring Access */}
                <div className="space-y-3 p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-white/10">
                  <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 uppercase tracking-wider">
                    Квоты и срок действия доступа
                  </label>
                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[10.5px] text-zinc-500 mb-1">Запросов / день</label>
                      <input
                        type="number"
                        min={0}
                        value={form.dailyRequestLimit}
                        onChange={(e) => setForm((p) => ({ ...p, dailyRequestLimit: e.target.value }))}
                        placeholder="Без лимита"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-white/10 font-mono text-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[10.5px] text-zinc-500 mb-1">Запросов / нед.</label>
                      <input
                        type="number"
                        min={0}
                        value={form.weeklyRequestLimit}
                        onChange={(e) => setForm((p) => ({ ...p, weeklyRequestLimit: e.target.value }))}
                        placeholder="Без лимита"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-white/10 font-mono text-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[10.5px] text-zinc-500 mb-1">Макс. сессий</label>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={form.maxConcurrentSessions}
                        onChange={(e) => setForm((p) => ({ ...p, maxConcurrentSessions: Number(e.target.value) || 1 }))}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-white/10 font-mono text-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[10.5px] text-zinc-500 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        Временный доступ (автоотзыв):
                      </span>
                      <div className="flex items-center gap-1">
                        {[
                          { label: 'Бессрочно', h: null },
                          { label: '24ч', h: 24 },
                          { label: '7д', h: 24 * 7 },
                          { label: '30д', h: 24 * 30 }
                        ].map((b) => (
                          <button
                            key={b.label}
                            type="button"
                            onClick={() => setQuickExpiry(b.h)}
                            className="px-2 py-0.5 rounded-md bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-white/10 text-[10px] hover:border-indigo-500 cursor-pointer"
                          >
                            {b.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <input
                      type="datetime-local"
                      value={form.expiresAt}
                      onChange={(e) => setForm((p) => ({ ...p, expiresAt: e.target.value }))}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-white/10 font-mono text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                </div>

                {/* Footer buttons */}
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200 dark:border-white/10">
                  <button
                    type="button"
                    onClick={() => setIsUserModalOpen(false)}
                    className="px-4 py-2 rounded-xl border border-zinc-200 dark:border-white/10 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    Отмена
                  </button>
                  <button
                    type="submit"
                    data-testid="save-admin-user-btn"
                    disabled={savingUser || !form.telegramUsername.trim()}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-medium cursor-pointer disabled:opacity-50"
                  >
                    {savingUser ? 'Сохранение...' : form.id ? 'Сохранить права' : 'Создать приглашение'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
