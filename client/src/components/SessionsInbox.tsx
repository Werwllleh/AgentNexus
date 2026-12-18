import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Search,
  X,
  Plus,
  Terminal,
  CheckCircle2,
  Loader2,
  AlertCircle,
  PauseCircle,
  Sparkles,
  Bot,
  Cpu,
  GitBranch,
  FolderPlus,
  FolderGit2,
  Trash2,
  ListOrdered,
  Archive,
  ArchiveRestore,
  MoreHorizontal,
  Pin
} from 'lucide-react';
import { Conversation, Project } from '../types.ts';
import { buildSessionHref } from '../services/sessionUrl.ts';
import {
  SessionContextMenu,
  getCanonicalSessionId,
  isConversationArchived,
  isConversationPinned,
  isConversationReviewed,
  isConversationWaitingReview
} from './SessionContextMenu.tsx';

function formatRelativeCompact(timestamp?: number): string {
  if (!timestamp) return '';
  const diffMs = Date.now() - timestamp;
  if (diffMs < 60_000) return 'сейчас';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins} м`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ч`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'вчера';
  if (days < 7) return `${days} д`;
  const d = new Date(timestamp);
  const months = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  return `${d.getDate()} ${months[d.getMonth()]}`;
}

const AVATAR_PALETTE = [
  'bg-rose-500 text-white',
  'bg-indigo-500 text-white',
  'bg-emerald-600 text-white',
  'bg-amber-500 text-white',
  'bg-sky-600 text-white',
  'bg-purple-600 text-white',
  'bg-teal-600 text-white',
  'bg-pink-600 text-white'
];

function getAvatarColor(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

function getEngineCornerIcon(engine?: string | null) {
  switch (engine) {
    case 'claude':
      return <Bot className="w-2.5 h-2.5 text-amber-600 dark:text-amber-400" />;
    case 'openai':
      return <Cpu className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />;
    default:
      return <Sparkles className="w-2.5 h-2.5 text-indigo-600 dark:text-indigo-400" />;
  }
}

interface SessionsInboxProps {
  project: Project | null;
  projects: Project[];
  sessions: Conversation[];
  allSessions?: Conversation[];
  selectedConversationId: string | null;
  onSelectProject: (projectId: string) => void;
  onOpenSession: (conv: Conversation) => void;
  onRenameConversation?: (conversationId: string, newTitle: string) => void;
  onUpdateConversationMeta?: (
    conversationId: string,
    patch: { title?: string; isPinned?: boolean; isArchived?: boolean; reviewed?: boolean }
  ) => void | Promise<void>;
  onDeleteConversation?: (conversationId: string) => void;
  onNewSession: () => void;
  onOpenImportSession?: () => void;
  onOpenDirectoryPicker?: () => void;
  isLoading?: boolean;
  scope?: 'projects' | 'recent';
  onScopeChange?: (scope: 'projects' | 'recent') => void;
}

export const SessionsInbox: React.FC<SessionsInboxProps> = ({
  project,
  projects,
  sessions,
  allSessions = [],
  selectedConversationId,
  onSelectProject,
  onOpenSession,
  onRenameConversation,
  onUpdateConversationMeta,
  onDeleteConversation,
  onNewSession,
  onOpenImportSession,
  onOpenDirectoryPicker,
  isLoading = false,
  scope,
  onScopeChange
}) => {
  const [internalScope, setInternalScope] = useState<'projects' | 'recent'>('projects');
  const inboxScope = scope ?? internalScope;
  const setInboxScope = onScopeChange ?? setInternalScope;
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'waiting' | 'archived'>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ convId: string; x: number; y: number } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const projectsStripRef = useRef<HTMLDivElement>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 2200);
  };

  const isRecentScope = inboxScope === 'recent';

  // Scroll horizontal project strip back to start when selected project changes so it's always first & visible
  useEffect(() => {
    if (project?.id && projectsStripRef.current) {
      projectsStripRef.current.scrollTo({ left: 0, behavior: 'smooth' });
    }
  }, [project?.id]);

  const projectNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of projects) map[p.id] = p.name;
    map['chat-general'] = 'AI Чат';
    return map;
  }, [projects]);

  // Compute project activity state and sort mobile horizontal strip:
  // 0: selected project -> 1: projects with running agent -> 2: projects where agent awaits reply -> 3: rest
  const sortedProjects = useMemo(() => {
    const runningSet = new Set<string>();
    const waitingSet = new Set<string>();
    const latestActivity = new Map<string, number>();

    const source = allSessions.length > 0 ? allSessions : sessions;
    for (const s of source) {
      if (!s.project_id) continue;
      const ts = s.updated_at || s.created_at || 0;
      if (ts > (latestActivity.get(s.project_id) || 0)) {
        latestActivity.set(s.project_id, ts);
      }
      if (s.isRunning || s.status === 'running') {
        runningSet.add(s.project_id);
      } else if (s.status !== 'error') {
        waitingSet.add(s.project_id);
      }
    }

    return projects
      .map((p, idx) => {
        const isSelected = project?.id === p.id;
        const isRunning = Boolean(p.hasRunningSession || runningSet.has(p.id));
        const isWaiting = !isRunning && waitingSet.has(p.id);
        const priority = isSelected ? 0 : isRunning ? 1 : isWaiting ? 2 : 3;
        const sortGroup: 'selected' | 'running' | 'waiting' | 'idle' = isSelected
          ? 'selected'
          : isRunning
          ? 'running'
          : isWaiting
          ? 'waiting'
          : 'idle';
        return {
          project: p,
          idx,
          priority,
          sortGroup,
          isRunning,
          isWaiting,
          latestTs: latestActivity.get(p.id) || 0
        };
      })
      .sort((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority;
        if (a.latestTs !== b.latestTs) return b.latestTs - a.latestTs;
        return a.idx - b.idx;
      });
  }, [projects, project?.id, allSessions, sessions]);

  // Sessions are scoped to selected project, OR global recent across all projects when inboxScope === 'recent'
  const scopedBaseSessions = useMemo(() => {
    if (isRecentScope) {
      const source = allSessions.length > 0 ? allSessions : sessions;
      return [...source].sort((a, b) => {
        const pinDiff = Number(isConversationPinned(b)) - Number(isConversationPinned(a));
        if (pinDiff !== 0) return pinDiff;
        return (b.updated_at || 0) - (a.updated_at || 0);
      });
    }
    if (!project) return [];
    return sessions
      .filter((s) => s.project_id === project.id)
      .sort((a, b) => {
        const pinDiff = Number(isConversationPinned(b)) - Number(isConversationPinned(a));
        if (pinDiff !== 0) return pinDiff;
        return (b.updated_at || 0) - (a.updated_at || 0);
      });
  }, [isRecentScope, project, sessions, allSessions]);

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedBaseSessions.filter((s) => {
      const archived = isConversationArchived(s);
      const isRunning = Boolean(s.isRunning || s.status === 'running');
      if (statusFilter === 'archived') {
        if (!archived) return false;
      } else {
        if (archived) return false;
        if (statusFilter === 'active' && !isRunning) return false;
        if (statusFilter === 'waiting' && !isConversationWaitingReview(s)) return false;
      }
      if (!q) return true;
      const pName = (s.projectName || projectNameById[s.project_id] || s.project_id || '').toLowerCase();
      return (
        (s.title || '').toLowerCase().includes(q) ||
        (s.lastMessagePreview || '').toLowerCase().includes(q) ||
        (isRecentScope && pName.includes(q)) ||
        (s.worktree_branch || '').toLowerCase().includes(q)
      );
    });
  }, [scopedBaseSessions, statusFilter, searchQuery, projectNameById, isRecentScope]);

  const activeSessions = useMemo(
    () => filteredSessions.filter((s) => !isConversationArchived(s) && (s.isRunning || s.status === 'running')),
    [filteredSessions]
  );

  const waitingSessions = useMemo(
    () =>
      filteredSessions.filter(
        (s) => !isConversationArchived(s) && !(s.isRunning || s.status === 'running') && !isConversationReviewed(s)
      ),
    [filteredSessions]
  );

  const reviewedSessions = useMemo(
    () =>
      filteredSessions.filter(
        (s) => !isConversationArchived(s) && !(s.isRunning || s.status === 'running') && isConversationReviewed(s)
      ),
    [filteredSessions]
  );

  const activeContextConv = useMemo(
    () => (contextMenu ? scopedBaseSessions.find((s) => s.id === contextMenu.convId) || null : null),
    [contextMenu, scopedBaseSessions]
  );

  const totalActiveInScope = useMemo(
    () => scopedBaseSessions.filter((s) => !isConversationArchived(s) && (s.isRunning || s.status === 'running')).length,
    [scopedBaseSessions]
  );

  const totalArchivedInScope = useMemo(
    () => scopedBaseSessions.filter((s) => isConversationArchived(s)).length,
    [scopedBaseSessions]
  );

  const renderSessionRow = (conv: Conversation) => {
    const isRunning = Boolean(conv.isRunning || conv.status === 'running');
    const isError = conv.status === 'error' || conv.lastMessageStatus === 'error';
    const isStopped = conv.lastMessageStatus === 'stopped';
    const isSelected = conv.id === selectedConversationId;
    const isDeleting = deletingId === conv.id;
    const projLabel = isRecentScope
      ? conv.projectName || projectNameById[conv.project_id] || conv.project_id
      : project?.name || conv.projectName || conv.project_id;
    const initial = projLabel.trim().charAt(0).toUpperCase() || 'S';

    if (isDeleting) {
      return (
        <div
          key={conv.id}
          data-testid={`inbox-delete-confirm-${conv.id}`}
          data-project-id={conv.project_id}
          className="w-full px-4 py-3.5 border-b border-rose-200/80 dark:border-rose-500/20 bg-rose-50/70 dark:bg-rose-950/30 flex items-center justify-between gap-3"
        >
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-rose-700 dark:text-rose-300">
              Удалить сессию?
            </div>
            <div className="text-[11.5px] text-rose-600/80 dark:text-rose-400/80 truncate mt-0.5">
              {conv.title || 'Новый диалог'}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid={`inbox-confirm-delete-btn-${conv.id}`}
              onClick={() => {
                onDeleteConversation?.(conv.id);
                setDeletingId(null);
              }}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 active:scale-95 text-white text-xs font-semibold transition cursor-pointer"
            >
              Удалить
            </button>
            <button
              type="button"
              data-testid={`inbox-cancel-delete-btn-${conv.id}`}
              onClick={() => setDeletingId(null)}
              className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 text-xs font-medium transition cursor-pointer"
            >
              Отмена
            </button>
          </div>
        </div>
      );
    }

    const archived = isConversationArchived(conv);
    const pinned = isConversationPinned(conv);

    return (
      <a
        key={conv.id}
        href={buildSessionHref(getCanonicalSessionId(conv))}
        data-testid={`inbox-session-item-${conv.id}`}
        data-session-id={conv.id}
        data-project-id={conv.project_id}
        data-session-state={archived ? 'archived' : isRunning ? 'active' : 'waiting'}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          onOpenSession(conv);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setContextMenu({ convId: conv.id, x: e.clientX, y: e.clientY });
        }}
        className={`w-full text-left px-3.5 py-3 flex items-start gap-3 border-b border-zinc-100 dark:border-white/5 transition active:bg-zinc-100 dark:active:bg-zinc-800/70 cursor-pointer no-underline ${
          isSelected
            ? 'bg-indigo-50/70 dark:bg-indigo-500/10'
            : 'bg-white dark:bg-[#090a10] hover:bg-zinc-50 dark:hover:bg-zinc-900/60'
        }`}
      >
        {/* Project Avatar + Engine Corner Badge */}
        <div className="relative shrink-0 mt-0.5">
          <div
            className={`w-10 h-10 rounded-full flex items-center justify-center font-semibold text-sm shadow-2xs ${getAvatarColor(
              conv.project_id
            )}`}
          >
            {conv.project_id === 'chat-general' ? <Sparkles className="w-4 h-4" /> : initial}
          </div>
          <span className="absolute -bottom-0.5 -right-0.5 w-4.5 h-4.5 rounded-full bg-white dark:bg-[#11131d] border border-zinc-200 dark:border-zinc-700 flex items-center justify-center shadow-2xs">
            {getEngineCornerIcon(conv.engine)}
          </span>
        </div>

        {/* Title, Status + Preview, Branch Meta */}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1 min-w-0">
              {pinned && <Pin className="w-3 h-3 text-indigo-500 shrink-0" />}
              <div className="font-semibold text-[14px] text-zinc-900 dark:text-zinc-100 truncate leading-snug">
                {conv.title || 'Новый диалог'}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <span className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 tabular-nums">
                {isRunning ? 'сейчас' : formatRelativeCompact(conv.updated_at)}
              </span>
              {onUpdateConversationMeta && (
                <button
                  type="button"
                  data-testid={`inbox-archive-session-btn-${conv.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onUpdateConversationMeta(conv.id, { isArchived: !archived });
                    showToast(archived ? 'Сессия восстановлена из архива' : 'Сессия перемещена в архив');
                  }}
                  className="p-1.5 -my-1 rounded-lg text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 active:scale-95 transition cursor-pointer"
                  title={archived ? 'Восстановить из архива' : 'В архив'}
                  aria-label={archived ? 'Восстановить из архива' : 'В архив'}
                >
                  {archived ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                </button>
              )}
              <button
                type="button"
                data-testid={`inbox-menu-session-btn-${conv.id}`}
                data-context-menu-trigger={conv.id}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setContextMenu((prev) =>
                    prev?.convId === conv.id
                      ? null
                      : { convId: conv.id, x: rect.right - 12, y: rect.bottom + 4 }
                  );
                }}
                className="p-1.5 -my-1 -mr-1.5 rounded-lg text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/10 active:scale-95 transition cursor-pointer"
                title="Действия с сессией"
                aria-label="Действия с сессией"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Status badge + 2-line preview */}
          <div className="mt-1 text-[12.5px] leading-snug text-zinc-600 dark:text-zinc-400 line-clamp-2">
            {isRunning ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 mr-1.5 rounded-md bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 text-[11px] font-medium align-middle">
                <Loader2 className="w-3 h-3 animate-spin" />
                В работе
              </span>
            ) : isError ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 mr-1.5 rounded-md bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 text-[11px] font-medium align-middle">
                <AlertCircle className="w-3 h-3" />
                Ошибка
              </span>
            ) : isStopped ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 mr-1.5 rounded-md bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[11px] font-medium align-middle">
                <PauseCircle className="w-3 h-3" />
                Пауза
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 mr-1.5 rounded-md bg-indigo-50/90 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[11px] font-medium align-middle">
                <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                Готово
              </span>
            )}
            <span>{conv.lastMessagePreview || 'Нажмите, чтобы открыть диалог'}</span>
          </div>

          {/* Project / Branch & Queue footer */}
          {(isRecentScope || conv.worktree_branch || project?.gitBranch || (conv.queuedCount ?? 0) > 0) && (
            <div className="mt-1.5 flex items-center gap-2 text-[11px] text-zinc-400 dark:text-zinc-500 font-mono truncate">
              {isRecentScope && (
                <span className="inline-flex items-center gap-1 font-sans font-medium text-zinc-500 dark:text-zinc-400 truncate">
                  {projLabel}
                </span>
              )}
              {(conv.worktree_branch || (!isRecentScope && project?.gitBranch)) && (
                <span className="inline-flex items-center gap-1 truncate">
                  <GitBranch className="w-2.5 h-2.5 shrink-0" />
                  <span className="truncate">{conv.worktree_branch || project?.gitBranch}</span>
                </span>
              )}
              {(conv.queuedCount ?? 0) > 0 && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-[10px] font-semibold shrink-0">
                  <ListOrdered className="w-2.5 h-2.5" />
                  <span>{conv.queuedCount}</span>
                </span>
              )}
            </div>
          )}
        </div>
      </a>
    );
  };

  return (
    <div
      data-testid="mobile-sessions-inbox"
      className="flex-1 flex flex-col h-full min-h-0 bg-white dark:bg-[#090a10] relative overflow-hidden"
    >
      {/* Top Scope Switcher: Проекты | Последние */}
      {(projects.length > 0 || onOpenDirectoryPicker) && (
        <div className="px-3 pt-2.5 pb-2 border-b border-zinc-100 dark:border-white/5 bg-[#f8f9fb] dark:bg-[#0d0f16] shrink-0 space-y-2">
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-zinc-200/60 dark:bg-white/[0.05] border border-zinc-200/70 dark:border-white/[0.06] text-xs">
            <button
              type="button"
              data-testid="inbox-scope-projects"
              onClick={() => setInboxScope('projects')}
              className={`py-1.5 px-2.5 rounded-lg font-medium transition cursor-pointer ${
                inboxScope === 'projects'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              Проекты
            </button>
            <button
              type="button"
              data-testid="inbox-scope-recent"
              onClick={() => setInboxScope('recent')}
              className={`py-1.5 px-2.5 rounded-lg font-medium transition cursor-pointer ${
                inboxScope === 'recent'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              Последние
            </button>
          </div>

          {/* Horizontal Project Switcher Strip (only shown in "Проекты" scope, never in "Последние") */}
          {!isRecentScope && (
            <div
              ref={projectsStripRef}
              data-testid="mobile-projects-strip"
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar"
            >
              {sortedProjects.map(({ project: p, sortGroup, isRunning, isWaiting }) => {
                const isActive = project?.id === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`mobile-project-pill-${p.id}`}
                    data-project-pill="true"
                    data-project-id={p.id}
                    data-project-sort-group={sortGroup}
                    onClick={() => onSelectProject(p.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium transition shrink-0 flex items-center gap-1.5 cursor-pointer ${
                      isActive
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 border border-zinc-200/80 dark:border-white/10'
                    }`}
                  >
                    {isRunning ? (
                      <span
                        className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                          isActive ? 'bg-white' : 'bg-indigo-500'
                        }`}
                      />
                    ) : isWaiting ? (
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isActive ? 'bg-emerald-200' : 'bg-emerald-500'
                        }`}
                      />
                    ) : null}
                    <span>{p.name}</span>
                  </button>
                );
              })}
              {onOpenDirectoryPicker && (
                <button
                  type="button"
                  data-testid="inbox-add-project-btn"
                  onClick={onOpenDirectoryPicker}
                  className="p-1.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-white/10 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 shrink-0 cursor-pointer"
                  title="Добавить проект"
                  aria-label="Добавить проект"
                >
                  <FolderPlus className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Header: Project Name + Session count + quick actions */}
      <div className="px-4 pt-3 pb-2 shrink-0">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100 truncate">
              {isRecentScope ? 'Последние сессии' : project ? project.name : 'Проекты'}
            </h1>
            {(project || isRecentScope) && (
              <span className="inline-flex items-center justify-center min-w-[22px] h-5.5 px-1.5 rounded-full bg-indigo-600 text-white text-xs font-semibold tabular-nums shrink-0">
                {filteredSessions.length}
              </span>
            )}
          </div>

          {(project || isRecentScope) && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setSearchOpen((v) => !v)}
                data-testid="inbox-search-toggle"
                className={`p-2 rounded-xl transition cursor-pointer ${
                  searchOpen
                    ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400'
                    : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
                title={isRecentScope ? 'Поиск последних сессий' : 'Поиск сессий проекта'}
              >
                <Search className="w-4.5 h-4.5" />
              </button>
              {!isRecentScope && project && onOpenImportSession && (
                <button
                  type="button"
                  onClick={onOpenImportSession}
                  data-testid="inbox-import-terminal-btn"
                  className="p-2 rounded-xl text-zinc-500 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
                  title="Перенести сессию из терминала в этот проект"
                >
                  <Terminal className="w-4.5 h-4.5" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Collapsible Search input */}
        {searchOpen && (project || isRecentScope) && (
          <div className="relative mb-2.5">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              autoFocus
              placeholder={isRecentScope ? 'Поиск по всем проектам...' : `Поиск в ${project?.name || ''}...`}
              className="w-full pl-9 pr-8 py-2 rounded-xl text-xs bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-hidden focus:border-indigo-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-zinc-400 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {/* Segmented Filter Tabs: Все | Активные | Ждут вас */}
        {(project || isRecentScope) && (
          <div className="inline-flex items-center p-0.5 rounded-xl bg-zinc-100 dark:bg-zinc-900 max-w-full overflow-x-auto no-scrollbar">
            <button
              type="button"
              data-testid="inbox-tab-all"
              onClick={() => setStatusFilter('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer whitespace-nowrap shrink-0 ${
                statusFilter === 'all'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              Все
            </button>
            <button
              type="button"
              data-testid="inbox-tab-active"
              onClick={() => setStatusFilter('active')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                statusFilter === 'active'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              <span>Активные</span>
              {totalActiveInScope > 0 && (
                <span className="inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-indigo-600 text-white text-[10px] font-semibold">
                  {totalActiveInScope}
                </span>
              )}
            </button>
            <button
              type="button"
              data-testid="inbox-tab-waiting"
              onClick={() => setStatusFilter('waiting')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer whitespace-nowrap shrink-0 ${
                statusFilter === 'waiting'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              Ждут вас
            </button>
            <button
              type="button"
              data-testid="inbox-tab-archived"
              onClick={() => setStatusFilter('archived')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                statusFilter === 'archived'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              <span>Архив</span>
              {totalArchivedInScope > 0 && (
                <span className="text-[10px] font-mono opacity-75">{totalArchivedInScope}</span>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Scrollable Project-Scoped or Recent Sessions List */}
      <div className="flex-1 min-h-0 overflow-y-auto pb-20 overscroll-contain">
        {!project && !isRecentScope ? (
          <div className="p-4 space-y-2">
            <div className="text-xs text-zinc-500 dark:text-zinc-400 mb-2">
              {isLoading && projects.length === 0
                ? 'Загрузка списка проектов...'
                : 'Выберите проект, чтобы открыть его сессии:'}
            </div>
            {isLoading && projects.length === 0 ? (
              <div data-testid="inbox-projects-skeleton" className="space-y-2.5">
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="p-3.5 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-zinc-900/50 flex items-center gap-3 animate-pulse"
                  >
                    <div className="w-5 h-5 rounded-md bg-zinc-200 dark:bg-zinc-800 shrink-0" />
                    <div className="flex-1 space-y-1.5">
                      <div className="h-3.5 rounded bg-zinc-200 dark:bg-zinc-800 w-3/5" />
                      <div className="h-2.5 rounded bg-zinc-200/70 dark:bg-zinc-800/70 w-1/3" />
                    </div>
                  </div>
                ))}
              </div>
            ) : projects.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectProject(p.id)}
                className="w-full text-left p-3.5 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50/70 dark:bg-zinc-900/50 flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <FolderGit2 className="w-4 h-4 text-indigo-500 shrink-0" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">{p.name}</span>
                      {p.isRemote && p.serverName && (
                        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-sky-500/12 text-sky-700 dark:text-sky-300 shrink-0 truncate max-w-[100px]">
                          {p.serverName}
                        </span>
                      )}
                    </div>
                    {p.gitBranch && (
                      <div className="text-[11px] font-mono text-zinc-400 truncate">{p.gitBranch}</div>
                    )}
                  </div>
                </div>
                {p.conversationCount > 0 && (
                  <span className="text-xs font-mono text-zinc-400 shrink-0">{p.conversationCount}</span>
                )}
              </button>
            ))}
          </div>
        ) : isLoading && filteredSessions.length === 0 ? (
          <div data-testid="inbox-sessions-skeleton" className="p-4 space-y-3">
            {[0, 1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="p-3.5 rounded-2xl border border-zinc-200/70 dark:border-white/[0.06] bg-zinc-50/70 dark:bg-white/[0.02] space-y-2 animate-pulse"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="h-3.5 rounded bg-zinc-200 dark:bg-zinc-800 w-3/5" />
                  <div className="h-3 rounded bg-zinc-200/70 dark:bg-zinc-800/70 w-10" />
                </div>
                <div className="h-3 rounded bg-zinc-200/70 dark:bg-zinc-800/70 w-4/5" />
              </div>
            ))}
          </div>
        ) : filteredSessions.length === 0 ? (
          <div className="py-16 px-6 text-center text-xs text-zinc-400 dark:text-zinc-500">
            {isRecentScope
              ? 'Пока нет недавних сессий.'
              : `В проекте «${project?.name || ''}» пока нет сессий. Нажмите «+» внизу, чтобы начать новый диалог.`}
          </div>
        ) : isRecentScope ? (
          <section data-testid="inbox-group-recent">
            {filteredSessions.map(renderSessionRow)}
          </section>
        ) : (
          <>
            {/* Active Group ("Активные") */}
            {activeSessions.length > 0 && (
              <section data-testid="inbox-group-active">
                <div className="px-4 py-2 flex items-center gap-2 bg-zinc-50/80 dark:bg-zinc-900/50 border-y border-zinc-100 dark:border-white/5">
                  <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                  <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Активные
                  </span>
                  <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-indigo-600 text-white text-[10px] font-semibold tabular-nums">
                    {activeSessions.length}
                  </span>
                </div>
                {activeSessions.map(renderSessionRow)}
              </section>
            )}

            {/* Waiting Group ("Ждут вас") */}
            {waitingSessions.length > 0 && (
              <section data-testid="inbox-group-waiting">
                <div className="px-4 py-2 flex items-center gap-2 bg-zinc-50/80 dark:bg-zinc-900/50 border-y border-zinc-100 dark:border-white/5">
                  <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
                    Ждут вас
                  </span>
                  <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-indigo-600/90 text-white text-[10px] font-semibold tabular-nums">
                    {waitingSessions.length}
                  </span>
                </div>
                {waitingSessions.map(renderSessionRow)}
              </section>
            )}

            {reviewedSessions.length > 0 && (
              <section data-testid="inbox-group-reviewed">
                <div className="px-4 py-2 flex items-center gap-2 bg-zinc-50/80 dark:bg-zinc-900/50 border-y border-zinc-100 dark:border-white/5">
                  <span className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                    Разобрано
                  </span>
                  <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 text-[10px] font-semibold tabular-nums">
                    {reviewedSessions.length}
                  </span>
                </div>
                {reviewedSessions.map(renderSessionRow)}
              </section>
            )}

            {statusFilter === 'archived' && filteredSessions.length > 0 && (
              <section data-testid="inbox-group-archived">
                <div className="px-4 py-2 flex items-center gap-2 bg-zinc-50/80 dark:bg-zinc-900/50 border-y border-zinc-100 dark:border-white/5">
                  <Archive className="w-3.5 h-3.5 text-zinc-400" />
                  <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
                    В архиве
                  </span>
                  <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 text-[10px] font-semibold tabular-nums">
                    {filteredSessions.length}
                  </span>
                </div>
                {filteredSessions.map(renderSessionRow)}
              </section>
            )}
          </>
        )}
      </div>

      <SessionContextMenu
        conversation={activeContextConv}
        position={contextMenu ? { x: contextMenu.x, y: contextMenu.y } : null}
        onClose={() => setContextMenu(null)}
        onToast={showToast}
        onOpen={onOpenSession}
        onToggleReviewed={(conv) => {
          const already = isConversationReviewed(conv);
          onUpdateConversationMeta?.(conv.id, { reviewed: !already });
          showToast(already ? 'Возвращено в «Ждут вас»' : 'Убрано из «Ждут вас»');
        }}
        onTogglePin={(conv) => {
          const pinned = isConversationPinned(conv);
          onUpdateConversationMeta?.(conv.id, { isPinned: !pinned });
          showToast(pinned ? 'Сессия откреплена' : 'Сессия закреплена');
        }}
        onRename={(conv, newTitle) => {
          if (onUpdateConversationMeta) {
            return onUpdateConversationMeta(conv.id, { title: newTitle });
          }
          onRenameConversation?.(conv.id, newTitle);
        }}
        onToggleArchive={(conv) => {
          const archived = isConversationArchived(conv);
          onUpdateConversationMeta?.(conv.id, { isArchived: !archived });
          showToast(archived ? 'Сессия восстановлена из архива' : 'Сессия перемещена в архив');
        }}
        onDeletePermanent={
          onDeleteConversation
            ? (conv) => {
                onDeleteConversation(conv.id);
                showToast('Сессия удалена навсегда');
              }
            : undefined
        }
      />

      {toastMsg && (
        <div
          data-testid="inbox-action-toast"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[140] px-3.5 py-2 rounded-xl bg-zinc-900/95 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-medium shadow-xl pointer-events-none"
        >
          {toastMsg}
        </div>
      )}

      {/* Floating Action Button (+) — creates a new session directly inside the selected project */}
      {project && (
        <button
          type="button"
          data-testid="inbox-fab-new-session"
          onClick={onNewSession}
          className="fixed bottom-5 right-5 z-30 w-13 h-13 rounded-full bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white shadow-xl shadow-indigo-600/35 flex items-center justify-center transition cursor-pointer md:hidden"
          title={`Новая сессия в ${project.name}`}
          aria-label="Новая сессия"
        >
          <Plus className="w-6 h-6" />
        </button>
      )}
    </div>
  );
};
