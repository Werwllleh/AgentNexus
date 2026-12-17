import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  KeyRound,
  Plus,
  RotateCw,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  ExternalLink,
  Copy,
  Check,
  Terminal,
  Sparkles,
  Bot,
  Cpu,
  X,
  LogIn,
  ShieldCheck
} from 'lucide-react';
import { EngineAccount, EngineAccountAuthSession } from '../types.ts';
import {
  fetchAdminAccounts,
  createAdminAccount,
  activateAdminAccount,
  checkAdminAccount,
  deleteAdminAccount,
  startAdminAccountAuth,
  fetchAdminAccountAuthStatus,
  sendAdminAccountAuthInput,
  cancelAdminAccountAuth
} from '../services/api.ts';
import { formatQuotaReset } from '../services/usageFormat.ts';

interface AccountsManagerProps {
  onAccountActivated?: (account: EngineAccount) => void;
}

const ENGINE_META: Record<
  'gemini' | 'claude' | 'openai',
  { name: string; badgeClass: string; Icon: React.FC<{ className?: string }> }
> = {
  gemini: {
    name: 'Gemini Antigravity (agy)',
    badgeClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
    Icon: Sparkles
  },
  claude: {
    name: 'Claude Code',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    Icon: Bot
  },
  openai: {
    name: 'OpenAI API',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    Icon: Cpu
  }
};

export const AccountsManager: React.FC<AccountsManagerProps> = ({ onAccountActivated }) => {
  const [accounts, setAccounts] = useState<EngineAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [engineFilter, setEngineFilter] = useState<'all' | 'gemini' | 'claude' | 'openai'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedCmdId, setCopiedCmdId] = useState<string | null>(null);

  // Add Account modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [formEngine, setFormEngine] = useState<'gemini' | 'claude' | 'openai'>('gemini');
  const [formLabel, setFormLabel] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formApiKey, setFormApiKey] = useState('');
  const [formOAuthToken, setFormOAuthToken] = useState('');
  const [formMakeActive, setFormMakeActive] = useState(false);
  const [creating, setCreating] = useState(false);

  // Interactive Auth modal
  const [authTarget, setAuthTarget] = useState<EngineAccount | null>(null);
  const [authSession, setAuthSession] = useState<EngineAccountAuthSession | null>(null);
  const [authInput, setAuthInput] = useState('');
  const [startingAuth, setStartingAuth] = useState(false);
  const authTermRef = React.useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (authTermRef.current) {
      authTermRef.current.scrollTop = authTermRef.current.scrollHeight;
    }
  }, [authSession?.output]);

  const loadAccounts = useCallback(async (refresh = false) => {
    if (refresh) setRefreshingAll(true);
    else setLoading(true);
    try {
      const res = await fetchAdminAccounts({ refresh });
      setAccounts(res.accounts || []);
    } catch (err: any) {
      setErrorMsg(err.message || 'Не удалось загрузить аккаунты');
    } finally {
      setLoading(false);
      setRefreshingAll(false);
    }
  }, []);

  useEffect(() => {
    loadAccounts(false);
  }, [loadAccounts]);

  // Poll interactive auth status while auth modal is open
  useEffect(() => {
    if (!authTarget) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetchAdminAccountAuthStatus(authTarget.id);
        if (cancelled) return;
        setAuthSession(res);
        if (res.status === 'authorized') {
          setSuccessMsg(`Аккаунт "${authTarget.label}" успешно авторизован`);
          loadAccounts(false);
        }
      } catch {
        // ignore transient errors
      }
    };
    const timer = setInterval(poll, 1500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [authTarget, loadAccounts]);

  const filteredAccounts = useMemo(() => {
    if (engineFilter === 'all') return accounts;
    return accounts.filter((a) => a.engine === engineFilter);
  }, [accounts, engineFilter]);

  const handleActivate = async (acc: EngineAccount) => {
    setBusyId(acc.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await activateAdminAccount(acc.id);
      setSuccessMsg(`Активный аккаунт ${ENGINE_META[acc.engine].name}: ${res.account.label}`);
      await loadAccounts(false);
      onAccountActivated?.(res.account);
    } catch (err: any) {
      setErrorMsg(err.message || 'Ошибка переключения аккаунта');
    } finally {
      setBusyId(null);
    }
  };

  const handleCheck = async (acc: EngineAccount) => {
    setBusyId(acc.id);
    setErrorMsg(null);
    try {
      await checkAdminAccount(acc.id);
      await loadAccounts(false);
    } catch (err: any) {
      setErrorMsg(err.message || 'Ошибка проверки аккаунта');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (acc: EngineAccount) => {
    setBusyId(acc.id);
    setErrorMsg(null);
    try {
      await deleteAdminAccount(acc.id);
      setConfirmDeleteId(null);
      setSuccessMsg(`Аккаунт "${acc.label}" удалён`);
      await loadAccounts(false);
    } catch (err: any) {
      setErrorMsg(err.message || 'Ошибка удаления аккаунта');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setErrorMsg(null);
    try {
      const res = await createAdminAccount({
        engine: formEngine,
        label: formLabel.trim(),
        email: formEmail.trim() || undefined,
        apiKey: formEngine === 'openai' ? formApiKey.trim() : undefined,
        oauthToken: formEngine === 'gemini' ? formOAuthToken.trim() || undefined : undefined,
        makeActive: formMakeActive
      });
      setShowAddModal(false);
      setFormLabel('');
      setFormEmail('');
      setFormApiKey('');
      setFormOAuthToken('');
      setFormMakeActive(false);
      setSuccessMsg(`Аккаунт "${res.account.label}" добавлен`);
      await loadAccounts(false);
      if (res.account.isActive) {
        onAccountActivated?.(res.account);
      }
      if (formEngine !== 'openai' && !res.account.hasCredentials) {
        openAuthModal(res.account);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Ошибка создания аккаунта');
    } finally {
      setCreating(false);
    }
  };

  const openAuthModal = async (acc: EngineAccount) => {
    setAuthTarget(acc);
    setAuthSession(null);
    setAuthInput('');
    setStartingAuth(true);
    try {
      const res = await startAdminAccountAuth(acc.id);
      setAuthSession(res);
    } catch (err: any) {
      setErrorMsg(err.message || 'Не удалось запустить авторизацию');
    } finally {
      setStartingAuth(false);
    }
  };

  const closeAuthModal = async () => {
    const target = authTarget;
    setAuthTarget(null);
    setAuthSession(null);
    if (target) {
      await cancelAdminAccountAuth(target.id).catch(() => {});
      await loadAccounts(false);
    }
  };

  const handleSendAuthInput = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authTarget) return;
    try {
      // Raw PTY prompts (agy login / claude auth login) expect \r (Enter)
      await sendAdminAccountAuthInput(authTarget.id, `${authInput}\r`);
      setAuthInput('');
    } catch (err: any) {
      setErrorMsg(err.message || 'Ошибка отправки ввода');
    }
  };

  const handleSendRawAuthKey = async (seq: string) => {
    if (!authTarget) return;
    try {
      await sendAdminAccountAuthInput(authTarget.id, seq);
    } catch (err: any) {
      setErrorMsg(err.message || 'Ошибка отправки клавиши');
    }
  };

  const copyText = (id: string, text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedCmdId(id);
      setTimeout(() => setCopiedCmdId(null), 1500);
    });
  };

  return (
    <div className="space-y-4" data-testid="admin-accounts-panel">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {[
            { id: 'all' as const, label: 'Все движки' },
            { id: 'gemini' as const, label: 'Gemini (agy)' },
            { id: 'claude' as const, label: 'Claude Code' },
            { id: 'openai' as const, label: 'OpenAI' }
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              data-testid={`accounts-filter-${f.id}`}
              onClick={() => setEngineFilter(f.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                engineFilter === f.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white dark:bg-[#11131d] border border-zinc-200 dark:border-white/10 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-white/5'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="accounts-refresh-all-btn"
            onClick={() => loadAccounts(true)}
            disabled={refreshingAll}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-[#11131d] border border-zinc-200 dark:border-white/10 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/5 transition cursor-pointer disabled:opacity-50"
          >
            <RotateCw className={`w-3.5 h-3.5 ${refreshingAll ? 'animate-spin text-indigo-500' : ''}`} />
            <span>Обновить квоты</span>
          </button>
          <button
            type="button"
            data-testid="accounts-add-btn"
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition shadow-sm cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Добавить аккаунт</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-200 text-xs flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-200 text-xs flex items-center justify-between gap-2">
          <span>{successMsg}</span>
          <button type="button" onClick={() => setSuccessMsg(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Accounts Grid */}
      {loading && accounts.length === 0 ? (
        <div className="py-10 text-center text-xs text-zinc-500">Загрузка аккаунтов...</div>
      ) : filteredAccounts.length === 0 ? (
        <div className="p-6 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 text-center space-y-2">
          <KeyRound className="w-7 h-7 text-zinc-400 mx-auto" />
          <div className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
            Аккаунты не найдены
          </div>
          <p className="text-xs text-zinc-500">
            Добавьте резервный аккаунт, чтобы мгновенно переключаться при исчерпании лимитов.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {filteredAccounts.map((acc) => {
            const meta = ENGINE_META[acc.engine];
            const EngineIcon = meta.Icon;
            const primaryGroup = acc.lastQuota?.groups?.[0] || null;
            const isBusy = busyId === acc.id;

            return (
              <div
                key={acc.id}
                data-testid={`account-card-${acc.id}`}
                className={`p-4 rounded-2xl bg-white dark:bg-[#11131d] border transition space-y-3 ${
                  acc.isActive
                    ? 'border-indigo-400 dark:border-indigo-500/60 ring-1 ring-indigo-500/20 shadow-sm'
                    : 'border-zinc-200/80 dark:border-white/10'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium border ${meta.badgeClass}`}
                      >
                        <EngineIcon className="w-3 h-3" />
                        <span>{meta.name}</span>
                      </span>
                      {acc.isActive && (
                        <span
                          data-testid={`account-active-badge-${acc.id}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Активный</span>
                        </span>
                      )}
                      {acc.subscriptionTier && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono uppercase bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                          {acc.subscriptionTier}
                        </span>
                      )}
                    </div>

                    <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      {acc.label}
                    </div>
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono truncate">
                      {acc.email || acc.maskedKey || (acc.accountType === 'system' ? 'Профиль сервера' : 'Изолированный профиль')}
                    </div>
                  </div>

                  {/* Status Pill */}
                  <span
                    className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium ${
                      acc.status === 'authorized'
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : acc.status === 'needs_auth'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : acc.status === 'error'
                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500'
                    }`}
                  >
                    {acc.status === 'authorized'
                      ? 'Авторизован'
                      : acc.status === 'needs_auth'
                      ? 'Нужен вход'
                      : acc.status === 'error'
                      ? 'Ошибка'
                      : 'Не проверен'}
                  </span>
                </div>

                {/* Gemini Quota Bars */}
                {acc.engine === 'gemini' && primaryGroup && (
                  <div className="p-2.5 rounded-xl bg-zinc-50 dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/[0.06] space-y-2">
                    {primaryGroup.fiveHour && (() => {
                      const reset = formatQuotaReset(primaryGroup.fiveHour.resetTime);
                      const pct = Math.round(primaryGroup.fiveHour.percent);
                      return (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-mono text-zinc-600 dark:text-zinc-300">
                            <span>5ч окно {reset ? `· ${reset.countdown}` : ''}</span>
                            <span className="font-semibold">{pct}%</span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${pct <= 15 ? 'bg-rose-500' : 'bg-indigo-500'}`}
                              style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                            />
                          </div>
                        </div>
                      );
                    })()}
                    {primaryGroup.weekly && (() => {
                      const reset = formatQuotaReset(primaryGroup.weekly.resetTime);
                      const pct = Math.round(primaryGroup.weekly.percent);
                      return (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-mono text-zinc-600 dark:text-zinc-300">
                            <span>Неделя {reset ? `· ${reset.countdown}` : ''}</span>
                            <span className="font-semibold">{pct}%</span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${pct <= 15 ? 'bg-rose-500' : 'bg-emerald-500'}`}
                              style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                            />
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {acc.lastError && (
                  <div className="text-[11px] text-rose-600 dark:text-rose-400 bg-rose-500/10 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span className="break-words">{acc.lastError}</span>
                  </div>
                )}

                {/* Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-zinc-100 dark:border-white/[0.06]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!acc.isActive && (
                      <button
                        type="button"
                        data-testid={`account-activate-btn-${acc.id}`}
                        disabled={isBusy}
                        onClick={() => handleActivate(acc)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Сделать активным</span>
                      </button>
                    )}

                    <button
                      type="button"
                      data-testid={`account-check-btn-${acc.id}`}
                      disabled={isBusy}
                      onClick={() => handleCheck(acc)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-100 dark:bg-white/[0.06] hover:bg-zinc-200 dark:hover:bg-white/[0.1] text-zinc-700 dark:text-zinc-200 text-xs font-medium transition cursor-pointer disabled:opacity-50"
                    >
                      <RotateCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                      <span>Проверить</span>
                    </button>

                    {acc.accountType === 'profile' && (
                      <button
                        type="button"
                        data-testid={`account-auth-btn-${acc.id}`}
                        onClick={() => openAuthModal(acc)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 text-xs font-medium transition cursor-pointer"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        <span>{acc.hasCredentials ? 'Переавторизовать' : 'Войти / OAuth'}</span>
                      </button>
                    )}
                  </div>

                  {acc.canDelete && (
                    confirmDeleteId === acc.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          data-testid={`account-confirm-delete-btn-${acc.id}`}
                          disabled={isBusy}
                          onClick={() => handleDelete(acc)}
                          className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Удалить
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 rounded-lg bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 text-[11px] cursor-pointer"
                        >
                          Отмена
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        data-testid={`account-delete-btn-${acc.id}`}
                        onClick={() => setConfirmDeleteId(acc.id)}
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition cursor-pointer"
                        title="Удалить аккаунт"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add Account Modal */}
      {showAddModal && (
        <div
          data-testid="add-account-modal"
          className="fixed inset-0 z-[110] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleCreate}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#12141e] border border-zinc-200 dark:border-white/10 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Добавить аккаунт подписки
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                  Движок
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['gemini', 'claude', 'openai'] as const).map((eng) => (
                    <button
                      key={eng}
                      type="button"
                      data-testid={`add-account-engine-${eng}`}
                      onClick={() => setFormEngine(eng)}
                      className={`py-2 px-2 rounded-xl border text-center font-medium transition cursor-pointer ${
                        formEngine === eng
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-zinc-50 dark:bg-white/[0.04] border-zinc-200 dark:border-white/10 text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      {eng === 'gemini' ? 'Gemini' : eng === 'claude' ? 'Claude' : 'OpenAI'}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                  Название (для списка) *
                </label>
                <input
                  type="text"
                  required
                  data-testid="add-account-label-input"
                  value={formLabel}
                  onChange={(e) => setFormLabel(e.target.value)}
                  placeholder="Например: Google Ultra #2 или Claude Work"
                  className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-black/30 border border-zinc-200 dark:border-white/10 text-zinc-900 dark:text-zinc-100 outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                  Email / заметка (необязательно)
                </label>
                <input
                  type="text"
                  data-testid="add-account-email-input"
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  placeholder="account@gmail.com"
                  className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-black/30 border border-zinc-200 dark:border-white/10 text-zinc-900 dark:text-zinc-100 outline-none focus:border-indigo-500"
                />
              </div>

              {formEngine === 'openai' && (
                <div>
                  <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                    OpenAI API Key *
                  </label>
                  <input
                    type="password"
                    required
                    autoComplete="new-password"
                    data-testid="add-account-apikey-input"
                    value={formApiKey}
                    onChange={(e) => setFormApiKey(e.target.value)}
                    placeholder="sk-..."
                    className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-black/30 border border-zinc-200 dark:border-white/10 text-zinc-900 dark:text-zinc-100 font-mono outline-none focus:border-indigo-500"
                  />
                </div>
              )}

              {formEngine === 'gemini' && (
                <div>
                  <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                    OAuth токен (необязательно — иначе откроется вход)
                  </label>
                  <textarea
                    rows={2}
                    data-testid="add-account-oauth-input"
                    value={formOAuthToken}
                    onChange={(e) => setFormOAuthToken(e.target.value)}
                    placeholder="Оставьте пустым для входа через браузер/терминал"
                    className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-black/30 border border-zinc-200 dark:border-white/10 text-zinc-900 dark:text-zinc-100 font-mono text-[11px] outline-none focus:border-indigo-500"
                  />
                </div>
              )}

              <label className="flex items-center gap-2 cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={formMakeActive}
                  onChange={(e) => setFormMakeActive(e.target.checked)}
                  className="rounded border-zinc-300 text-indigo-600"
                />
                <span className="text-zinc-700 dark:text-zinc-300">Сразу сделать активным</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/5 cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                data-testid="add-account-submit-btn"
                disabled={creating}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50"
              >
                {creating ? 'Создание...' : 'Создать'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Interactive OAuth Auth Modal */}
      {authTarget && (
        <div
          data-testid="account-auth-modal"
          className="fixed inset-0 z-[115] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#12141e] border border-zinc-200 dark:border-white/10 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  Авторизация: {authTarget.label}
                </h3>
                <p className="text-[11px] text-zinc-500">
                  Изолированный профиль {ENGINE_META[authTarget.engine].name}
                </p>
              </div>
              <button
                type="button"
                onClick={closeAuthModal}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {authSession?.status === 'authorized' ? (
              <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Аккаунт успешно авторизован и готов к работе!</span>
              </div>
            ) : (
              <>
                {authSession?.authUrl && (
                  <div className="flex items-center gap-2">
                    <a
                      href={authSession.authUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="account-auth-oauth-link"
                      className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition shadow-sm"
                    >
                      <ExternalLink className="w-4 h-4 shrink-0" />
                      <span>Открыть страницу входа (OAuth)</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => copyText(`${authTarget.id}-url`, authSession.authUrl || '')}
                      title="Скопировать OAuth-ссылку"
                      className="px-3 py-2.5 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      {copiedCmdId === `${authTarget.id}-url` ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                )}

                <div
                  ref={authTermRef}
                  data-testid="account-auth-terminal-output"
                  className="rounded-xl bg-zinc-950 text-zinc-200 p-3 font-mono text-[11px] leading-relaxed h-48 overflow-y-auto whitespace-pre-wrap break-all border border-zinc-800"
                >
                  {startingAuth
                    ? 'Запуск изолированного CLI-входа...'
                    : authSession?.output || 'Ожидание вывода CLI...'}
                </div>

                {/* Quick PTY control keys for interactive CLI menus */}
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      data-testid="auth-key-enter"
                      onClick={() => handleSendRawAuthKey('\r')}
                      disabled={!authSession?.active}
                      className="px-2 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-[11px] font-mono text-zinc-700 dark:text-zinc-200 disabled:opacity-40 cursor-pointer"
                    >
                      Enter ↵
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSendRawAuthKey('\x1b[A')}
                      disabled={!authSession?.active}
                      title="Стрелка вверх"
                      className="px-2 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-[11px] font-mono text-zinc-700 dark:text-zinc-200 disabled:opacity-40 cursor-pointer"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSendRawAuthKey('\x1b[B')}
                      disabled={!authSession?.active}
                      title="Стрелка вниз"
                      className="px-2 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-[11px] font-mono text-zinc-700 dark:text-zinc-200 disabled:opacity-40 cursor-pointer"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSendRawAuthKey('\x03')}
                      disabled={!authSession?.active}
                      title="Отправить Ctrl+C"
                      className="px-2 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-400 text-[11px] font-mono text-zinc-600 dark:text-zinc-300 disabled:opacity-40 cursor-pointer"
                    >
                      Ctrl+C
                    </button>
                  </div>
                  <button
                    type="button"
                    data-testid="auth-restart-btn"
                    onClick={() => openAuthModal(authTarget)}
                    disabled={startingAuth}
                    className="px-2.5 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCw className={`w-3 h-3 ${startingAuth ? 'animate-spin' : ''}`} />
                    <span>Перезапустить</span>
                  </button>
                </div>

                <form onSubmit={handleSendAuthInput} className="flex items-center gap-2">
                  <input
                    type="text"
                    data-testid="account-auth-input"
                    value={authInput}
                    onChange={(e) => setAuthInput(e.target.value)}
                    disabled={!authSession?.active}
                    placeholder="Вставьте код авторизации / URL или нажмите Enter..."
                    className="flex-1 px-3 py-1.5 rounded-xl bg-zinc-50 dark:bg-black/30 border border-zinc-200 dark:border-white/10 text-xs font-mono text-zinc-900 dark:text-zinc-100 outline-none focus:border-indigo-500 disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    data-testid="account-auth-send-btn"
                    disabled={!authSession?.active}
                    className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white disabled:opacity-40 cursor-pointer"
                  >
                    Отправить
                  </button>
                </form>

                {(authSession?.manualCommand || authTarget.manualAuthCommand) && (
                  <div className="p-2.5 rounded-xl bg-zinc-100 dark:bg-white/[0.04] border border-zinc-200/80 dark:border-white/10 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-zinc-500">
                      <span className="inline-flex items-center gap-1">
                        <Terminal className="w-3 h-3" />
                        <span>Или запустите во встроенном терминале:</span>
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
                            authTarget.id,
                            authSession?.manualCommand || authTarget.manualAuthCommand || ''
                          )
                        }
                        className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 cursor-pointer"
                      >
                        {copiedCmdId === authTarget.id ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>Копировать</span>
                      </button>
                    </div>
                    <code className="block text-[10.5px] font-mono text-zinc-700 dark:text-zinc-300 break-all">
                      {authSession?.manualCommand || authTarget.manualAuthCommand}
                    </code>
                  </div>
                )}
              </>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={closeAuthModal}
                className="px-4 py-1.5 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-200 cursor-pointer"
              >
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
