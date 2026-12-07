import React, { useEffect, useState, useMemo } from 'react';
import {
  X,
  Terminal,
  Search,
  RotateCw,
  ArrowDownToLine,
  CheckCircle2,
  Bot,
  Sparkles,
  Loader2,
  Clock
} from 'lucide-react';
import { Conversation, Project, TerminalSessionItem } from '../types.ts';
import { fetchTerminalSessions, importTerminalSession } from '../services/api.ts';

interface ImportSessionModalProps {
  isOpen: boolean;
  project: Project | null;
  onClose: () => void;
  onImported: (conversation: Conversation) => void;
}

export const ImportSessionModal: React.FC<ImportSessionModalProps> = ({
  isOpen,
  project,
  onClose,
  onImported
}) => {
  const [sessions, setSessions] = useState<TerminalSessionItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [engineFilter, setEngineFilter] = useState<'all' | 'gemini' | 'claude'>('all');
  const [importingId, setImportingId] = useState<string | null>(null);

  // Manual ID import fallback
  const [manualId, setManualId] = useState('');
  const [manualEngine, setManualEngine] = useState<'gemini' | 'claude'>('gemini');

  const loadSessions = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetchTerminalSessions(project?.id || null, 'all');
      setSessions(res.sessions || []);
    } catch (err: any) {
      setError(err.message || 'Не удалось загрузить терминальные сессии');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadSessions();
    }
  }, [isOpen, project?.id]);

  useEffect(() => {
    if (!isOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [isOpen, onClose]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sessions.filter((s) => {
      if (engineFilter !== 'all' && s.engine !== engineFilter) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.engineLabel.toLowerCase().includes(q)
      );
    });
  }, [sessions, search, engineFilter]);

  const handleImport = async (sessionId: string, engine: 'gemini' | 'claude', title?: string) => {
    if (!project) return;
    setImportingId(sessionId);
    setError(null);
    try {
      const res = await importTerminalSession({
        projectId: project.id,
        sessionId,
        engine,
        title
      });
      if (res.conversation) {
        onImported(res.conversation);
        onClose();
      }
    } catch (err: any) {
      setError(err.message || 'Ошибка переноса сессии');
    } finally {
      setImportingId(null);
    }
  };

  const handleManualImport = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualId.trim();
    if (!trimmed || !project) return;
    await handleImport(trimmed, manualEngine);
    setManualId('');
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="import-session-modal"
    >
      <div className="w-full max-w-2xl max-h-[85dvh] flex flex-col bg-white dark:bg-[#11131d] border border-zinc-200 dark:border-white/10 rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-zinc-200 dark:border-white/10 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200/80 dark:border-indigo-500/30 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
              <Terminal className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                Перенос сессии из терминала в веб
              </h3>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                Выберите CLI-сессию (agy / Claude), чтобы продолжить её в проекте {project?.name || ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={loadSessions}
              disabled={isLoading}
              className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer disabled:opacity-50"
              title="Обновить список"
            >
              <RotateCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-indigo-500' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
              title="Закрыть"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search & Filter Bar */}
        <div className="px-4 py-2.5 border-b border-zinc-100 dark:border-white/5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0 bg-zinc-50/60 dark:bg-zinc-900/40">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск по названию или ID сессии..."
              data-testid="terminal-session-search"
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-hidden focus:border-indigo-500"
            />
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {(['all', 'gemini', 'claude'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setEngineFilter(tab)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                  engineFilter === tab
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border border-zinc-200 dark:border-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                {tab === 'all' ? 'Все' : tab === 'gemini' ? 'Antigravity' : 'Claude'}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="mx-4 mt-3 px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 shrink-0">
            {error}
          </div>
        )}

        {/* Sessions List */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-2" data-testid="terminal-sessions-list">
          {isLoading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-zinc-400 text-xs">
              <Loader2 className="w-5 h-5 animate-spin text-indigo-500" />
              <span>Сканирование терминальных сессий...</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-12 text-center text-xs text-zinc-400 dark:text-zinc-500">
              Терминальные сессии не найдены. Вы можете вставить ID сессии вручную ниже.
            </div>
          ) : (
            filtered.map((s) => {
              const isImportedHere = Boolean(s.importedConversationId && s.importedProjectId === project?.id);
              const isBusy = importingId === s.id;
              return (
                <div
                  key={`${s.engine}-${s.id}`}
                  data-testid={`terminal-session-row-${s.id}`}
                  className="p-3 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50/50 dark:bg-zinc-900/40 hover:border-indigo-400/70 dark:hover:border-indigo-500/40 transition flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 mb-1">
                      {s.engine === 'claude' ? (
                        <Bot className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                      )}
                      <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {s.title}
                      </span>
                      {s.status === 'active' && (
                        <span className="px-1.5 py-0.5 rounded-full text-[9px] font-mono bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
                          active
                        </span>
                      )}
                      {s.projectMatch && (
                        <span className="px-1.5 py-0.5 rounded-full text-[9px] font-mono bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 shrink-0">
                          этот проект
                        </span>
                      )}
                    </div>
                    <div className="flex items-center flex-wrap gap-x-3 gap-y-0.5 text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
                      <span className="truncate max-w-[160px]" title={s.id}>
                        {s.id.slice(0, 12)}…
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-2.5 h-2.5" />
                        {s.modifiedLabel}
                      </span>
                      <span>{s.size}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy || !project}
                    data-testid={`import-session-btn-${s.id}`}
                    onClick={() => handleImport(s.id, s.engine, s.title)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer shrink-0 disabled:opacity-50 ${
                      isImportedHere
                        ? 'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30'
                        : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-2xs'
                    }`}
                  >
                    {isBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : isImportedHere ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <ArrowDownToLine className="w-3.5 h-3.5" />
                    )}
                    <span>{isImportedHere ? 'Синхр. / Открыть' : 'Перенести'}</span>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Manual ID Footer */}
        <form
          onSubmit={handleManualImport}
          className="px-4 py-3 border-t border-zinc-200 dark:border-white/10 bg-zinc-50/80 dark:bg-zinc-900/60 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0"
        >
          <select
            value={manualEngine}
            onChange={(e) => setManualEngine(e.target.value as 'gemini' | 'claude')}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 focus:outline-hidden"
          >
            <option value="gemini">Antigravity (agy)</option>
            <option value="claude">Claude Code</option>
          </select>
          <input
            type="text"
            value={manualId}
            onChange={(e) => setManualId(e.target.value)}
            placeholder="Или вставьте ID сессии вручную (UUID)..."
            data-testid="manual-session-id-input"
            className="flex-1 px-3 py-1.5 rounded-lg text-xs font-mono bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-hidden focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={!manualId.trim() || !project || Boolean(importingId)}
            data-testid="manual-import-submit-btn"
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 disabled:opacity-40 transition cursor-pointer shrink-0"
          >
            Импорт по ID
          </button>
        </form>
      </div>
    </div>
  );
};
