import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  FolderPlus,
  GitBranch,
  SquarePen,
  Terminal,
  Search,
  Pencil,
  Trash2,
  Check,
  X,
  Loader2,
  CheckCircle2,
  ListOrdered,
  Link2,
  Archive,
  ArchiveRestore,
  MoreHorizontal,
  Pin,
  MessageSquare
} from 'lucide-react';
import { Project, Conversation } from '../types.ts';
import { searchMessagesApi, MessageSearchHit } from '../services/api.ts';
import { buildSessionHref, buildSessionAbsoluteUrl } from '../services/sessionUrl.ts';
import {
  SessionContextMenu,
  getCanonicalSessionId,
  isConversationArchived,
  isConversationPinned,
  isConversationReviewed,
  isConversationWaitingReview
} from './SessionContextMenu.tsx';

function formatShortTime(timestamp?: number): string {
  if (!timestamp) return '';
  const diffMs = Date.now() - timestamp;
  if (diffMs < 60_000) return 'сейчас';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins} м`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ч`;
  const d = new Date(timestamp);
  const months = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  return `${d.getDate()} ${months[d.getMonth()]}`;
}

interface SidebarProps {
  projects: Project[];
  selectedProjectId: string | null;
  onSelectProject: (projectId: string) => void;
  conversations: Conversation[];
  allSessions?: Conversation[];
  selectedConversationId: string | null;
  onSelectConversation: (conversationId: string) => void;
  onOpenSession?: (conv: Conversation) => void;
  onNewConversation: () => void;
  onOpenImportSession?: () => void;
  onOpenCreateWorktree?: () => void;
  onRenameConversation?: (conversationId: string, newTitle: string) => void;
  onUpdateConversationMeta?: (
    conversationId: string,
    patch: { title?: string; isPinned?: boolean; isArchived?: boolean; reviewed?: boolean }
  ) => void | Promise<void>;
  onDeleteConversation?: (conversationId: string) => void;
  isOpenMobile?: boolean;
  onCloseMobile?: () => void;
  isCollapsed?: boolean;
  onOpenDirectoryPicker?: () => void;
  appMode?: 'projects' | 'chat';
  isLoadingProjects?: boolean;
  isLoadingConversations?: boolean;
  scope?: 'projects' | 'recent';
  onScopeChange?: (scope: 'projects' | 'recent') => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  conversations,
  allSessions = [],
  selectedConversationId,
  onSelectConversation,
  onOpenSession,
  onNewConversation,
  onOpenImportSession,
  onOpenCreateWorktree,
  onRenameConversation,
  onUpdateConversationMeta,
  onDeleteConversation,
  isOpenMobile,
  onCloseMobile,
  isCollapsed = false,
  onOpenDirectoryPicker,
  appMode = 'projects',
  isLoadingProjects = false,
  isLoadingConversations = false,
  scope,
  onScopeChange
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [internalSidebarScope, setInternalSidebarScope] = useState<'projects' | 'recent'>('projects');
  const sidebarScope = scope ?? internalSidebarScope;
  const setSidebarScope = onScopeChange ?? setInternalSidebarScope;
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'waiting' | 'archived'>('all');
  const [editingConvId, setEditingConvId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [deletingConvId, setDeletingConvId] = useState<string | null>(null);
  const [copiedLinkId, setCopiedLinkId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ convId: string; x: number; y: number } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [messageSearchHits, setMessageSearchHits] = useState<MessageSearchHit[]>([]);
  const [isSearchingMessages, setIsSearchingMessages] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 2200);
  };

  // Debounced full-text message search across conversations
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setMessageSearchHits([]);
      setIsSearchingMessages(false);
      return;
    }

    let cancelled = false;
    setIsSearchingMessages(true);
    const timer = window.setTimeout(async () => {
      try {
        const hits = await searchMessagesApi(trimmed, 20);
        if (!cancelled) {
          setMessageSearchHits(hits);
        }
      } finally {
        if (!cancelled) {
          setIsSearchingMessages(false);
        }
      }
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery]);

  // Ctrl+K focuses sidebar search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K' || e.key === 'л' || e.key === 'Л')) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.gitBranch && p.gitBranch.toLowerCase().includes(q)) ||
        (p.path && p.path.toLowerCase().includes(q))
    );
  }, [projects, searchQuery]);

  const projectNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of projects) map[p.id] = p.name;
    map['chat-general'] = 'AI Чат';
    return map;
  }, [projects]);

  const isRecentScope = appMode === 'projects' && sidebarScope === 'recent';

  // Scoped to selected project, OR global recent sessions across all projects when sidebarScope === 'recent'
  const scopedBaseSessions = useMemo(() => {
    const source = isRecentScope
      ? (allSessions.length > 0 ? allSessions : conversations)
      : conversations;
    return [...source].sort((a, b) => {
      const pinDiff = Number(isConversationPinned(b)) - Number(isConversationPinned(a));
      if (pinDiff !== 0) return pinDiff;
      return (b.updated_at || 0) - (a.updated_at || 0);
    });
  }, [isRecentScope, allSessions, conversations]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedBaseSessions.filter((c) => {
      const archived = isConversationArchived(c);
      const isRunning = Boolean(c.isRunning || c.status === 'running');
      if (statusFilter === 'archived') {
        if (!archived) return false;
      } else {
        if (archived) return false;
        if (statusFilter === 'active' && !isRunning) return false;
        if (statusFilter === 'waiting' && !isConversationWaitingReview(c)) return false;
      }
      if (!q) return true;
      const projName = (c.projectName || projectNameById[c.project_id] || c.project_id || '').toLowerCase();
      return (
        (c.title || '').toLowerCase().includes(q) ||
        (c.lastMessagePreview || '').toLowerCase().includes(q) ||
        (isRecentScope && projName.includes(q)) ||
        (c.worktree_branch && c.worktree_branch.toLowerCase().includes(q))
      );
    });
  }, [scopedBaseSessions, statusFilter, searchQuery, projectNameById, isRecentScope]);

  const activeList = useMemo(
    () => filteredConversations.filter((c) => !isConversationArchived(c) && (c.isRunning || c.status === 'running')),
    [filteredConversations]
  );

  const waitingList = useMemo(
    () =>
      filteredConversations.filter(
        (c) => !isConversationArchived(c) && !(c.isRunning || c.status === 'running') && !isConversationReviewed(c)
      ),
    [filteredConversations]
  );

  const reviewedList = useMemo(
    () =>
      filteredConversations.filter(
        (c) => !isConversationArchived(c) && !(c.isRunning || c.status === 'running') && isConversationReviewed(c)
      ),
    [filteredConversations]
  );

  const activeContextConv = useMemo(
    () => (contextMenu ? scopedBaseSessions.find((c) => c.id === contextMenu.convId) || null : null),
    [contextMenu, scopedBaseSessions]
  );

  const totalActiveCount = useMemo(
    () => scopedBaseSessions.filter((c) => !isConversationArchived(c) && (c.isRunning || c.status === 'running')).length,
    [scopedBaseSessions]
  );

  const totalArchivedCount = useMemo(
    () => scopedBaseSessions.filter((c) => isConversationArchived(c)).length,
    [scopedBaseSessions]
  );

  const handleCopySessionLink = (e: React.MouseEvent, convId: string) => {
    e.preventDefault();
    e.stopPropagation();
    const url = buildSessionAbsoluteUrl(convId);
    navigator.clipboard?.writeText(url).then(() => {
      setCopiedLinkId(convId);
      setTimeout(() => setCopiedLinkId((prev) => (prev === convId ? null : prev)), 1600);
    });
  };

  const handleProjectClick = (projId: string) => {
    onSelectProject(projId);
    onCloseMobile?.();
  };

  const handleConversationClick = (conv: Conversation) => {
    if (onOpenSession) {
      onOpenSession(conv);
    } else {
      onSelectConversation(conv.id);
    }
    onCloseMobile?.();
  };

  const handleNewConvClick = () => {
    onNewConversation();
    onCloseMobile?.();
  };

  const handleStartRename = (e: React.MouseEvent, conv: Conversation) => {
    e.stopPropagation();
    setEditingConvId(conv.id);
    setEditTitle(conv.title || '');
    setDeletingConvId(null);
  };

  const handleSaveRename = (e: React.MouseEvent | React.KeyboardEvent, convId: string) => {
    e.stopPropagation();
    if (editTitle.trim() && onRenameConversation) {
      onRenameConversation(convId, editTitle.trim());
    }
    setEditingConvId(null);
  };

  const handleCancelRename = (e: React.MouseEvent | React.KeyboardEvent) => {
    e.stopPropagation();
    setEditingConvId(null);
  };

  const handleStartDelete = (e: React.MouseEvent, convId: string) => {
    e.stopPropagation();
    setDeletingConvId(convId);
    setEditingConvId(null);
  };

  const handleConfirmDelete = (e: React.MouseEvent, convId: string) => {
    e.stopPropagation();
    onDeleteConversation?.(convId);
    setDeletingConvId(null);
  };

  const handleCancelDelete = (e: React.MouseEvent) => {
    e.stopPropagation();
    setDeletingConvId(null);
  };

  const renderConvItem = (conv: Conversation) => {
    const isSelected = conv.id === selectedConversationId;
    const isEditing = conv.id === editingConvId;
    const isDeleting = conv.id === deletingConvId;
    const isRunning = Boolean(conv.isRunning || conv.status === 'running');

    if (isEditing) {
      return (
        <div
          key={conv.id}
          data-testid="conversation-item"
          className="w-full px-2 py-1.5 rounded-lg text-xs bg-white dark:bg-zinc-900 border border-indigo-400"
        >
          <div className="flex items-center gap-1">
            <input
              type="text"
              value={editTitle}
              autoFocus
              onChange={(e) => setEditTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveRename(e, conv.id);
                if (e.key === 'Escape') handleCancelRename(e);
              }}
              className="flex-1 min-w-0 bg-transparent text-xs text-zinc-900 dark:text-zinc-100 focus:outline-hidden"
            />
            <button
              type="button"
              onClick={(e) => handleSaveRename(e, conv.id)}
              className="p-1 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleCancelRename}
              className="p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      );
    }

    if (isDeleting) {
      return (
        <div
          key={conv.id}
          data-testid="conversation-item"
          className="w-full px-2.5 py-2 rounded-lg text-xs bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60"
        >
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-rose-600 dark:text-rose-400 font-medium truncate">
              Удалить сессию?
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={(e) => handleConfirmDelete(e, conv.id)}
                className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-medium cursor-pointer"
              >
                Да
              </button>
              <button
                type="button"
                onClick={handleCancelDelete}
                className="px-2 py-0.5 rounded bg-zinc-200 dark:bg-zinc-700 text-zinc-700 dark:text-zinc-200 cursor-pointer"
              >
                Нет
              </button>
            </div>
          </div>
        </div>
      );
    }

    const archived = isConversationArchived(conv);
    const pinned = isConversationPinned(conv);
    const sessionHref = buildSessionHref(getCanonicalSessionId(conv));
    const displayProjectName = conv.projectName || projectNameById[conv.project_id] || null;

    return (
      <a
        key={conv.id}
        href={sessionHref}
        data-testid="conversation-item"
        data-session-id={conv.id}
        data-session-state={archived ? 'archived' : isRunning ? 'active' : 'waiting'}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          handleConversationClick(conv);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setContextMenu({ convId: conv.id, x: e.clientX, y: e.clientY });
        }}
        className={`block w-full text-left px-3 py-3 rounded-xl text-sm transition group cursor-pointer relative no-underline ${
          isSelected
            ? 'bg-indigo-50/95 dark:bg-indigo-500/15 text-zinc-900 dark:text-zinc-100 shadow-2xs'
            : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/50 dark:hover:bg-zinc-800/50'
        }`}
      >
        {isSelected && (
          <span
            className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-indigo-500"
            aria-hidden="true"
          />
        )}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            {isRunning ? (
              <Loader2 className="w-4 h-4 text-indigo-500 animate-spin shrink-0 mt-0.5" />
            ) : archived ? (
              <Archive className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  isSelected
                    ? 'text-indigo-600 dark:text-indigo-400'
                    : 'text-emerald-500/80 dark:text-emerald-400/70'
                }`}
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1 min-w-0">
                {pinned && (
                  <Pin
                    className="w-3 h-3 text-indigo-500 shrink-0"
                    data-testid="pinned-session-icon"
                  />
                )}
                <div className="font-medium leading-snug line-clamp-1 text-[14.5px] text-zinc-900 dark:text-zinc-100">
                  {conv.title || 'Новый диалог'}
                </div>
              </div>
              {conv.lastMessagePreview && (
                <div className="text-[12.5px] text-zinc-500 dark:text-zinc-400 line-clamp-1 mt-0.5">
                  {conv.lastMessagePreview}
                </div>
              )}
              <div className="flex items-center gap-1.5 mt-0.5 text-[11.5px] text-zinc-400 dark:text-zinc-500 truncate">
                {displayProjectName && (
                  <span className="truncate font-medium text-zinc-500 dark:text-zinc-400">
                    {displayProjectName}
                  </span>
                )}
                {(conv.queuedCount ?? 0) > 0 && (
                  <span
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-mono text-[10px] font-semibold shrink-0"
                    title={`В очереди: ${conv.queuedCount}`}
                  >
                    <ListOrdered className="w-2.5 h-2.5" />
                    {conv.queuedCount}
                  </span>
                )}
                {conv.worktree_branch && (
                  <span className="inline-flex items-center gap-0.5 font-mono text-emerald-600 dark:text-emerald-400 truncate">
                    · <GitBranch className="w-3 h-3 inline" /> {conv.worktree_branch}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-col items-end shrink-0 gap-1">
            <span className="text-[11.5px] text-zinc-400 dark:text-zinc-500 tabular-nums hidden md:inline md:group-hover:hidden">
              {isRunning ? '…' : formatShortTime(conv.updated_at)}
            </span>
            <div
              data-testid="conversation-actions"
              className="flex md:hidden md:group-hover:flex items-center rounded-xl border border-zinc-200/90 dark:border-white/15 bg-white/95 dark:bg-zinc-900/95 shadow-xs p-0.5 gap-0.5"
            >
              {onUpdateConversationMeta && (
                <span
                  role="button"
                  tabIndex={0}
                  data-testid="session-quick-archive-btn"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onUpdateConversationMeta(conv.id, { isArchived: !archived });
                    showToast(archived ? 'Сессия восстановлена из архива' : 'Сессия перемещена в архив');
                  }}
                  className={`p-1.5 rounded-lg cursor-pointer transition ${
                    archived
                      ? 'text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-500/15'
                      : 'text-zinc-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15'
                  }`}
                  title={archived ? 'Восстановить из архива' : 'В архив'}
                >
                  {archived ? (
                    <ArchiveRestore className="w-3.5 h-3.5 pointer-events-none" />
                  ) : (
                    <Archive className="w-3.5 h-3.5 pointer-events-none" />
                  )}
                </span>
              )}
              <span
                role="button"
                tabIndex={0}
                data-testid="session-context-menu-btn"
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
                className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/10 cursor-pointer transition"
                title="Действия с сессией"
              >
                <MoreHorizontal className="w-3.5 h-3.5 pointer-events-none" />
              </span>
            </div>
          </div>
        </div>
      </a>
    );
  };

  const handleMessageHitClick = (hit: MessageSearchHit) => {
    if (hit.projectId && hit.projectId !== selectedProjectId) {
      onSelectProject(hit.projectId);
    }
    onSelectConversation(hit.conversationId);
    onCloseMobile?.();
  };

  const trimmedSearchQuery = searchQuery.trim();
  const shouldShowMessageSearchBlock =
    trimmedSearchQuery.length >= 2 && (isSearchingMessages || messageSearchHits.length > 0);

  const messageSearchBlock = shouldShowMessageSearchBlock ? (
    <div
      data-testid="sidebar-message-search-results"
      className="pt-2 mt-2 border-t border-zinc-200/80 dark:border-white/10 space-y-1.5"
    >
      <div className="px-2 py-0.5 flex items-center justify-between gap-1.5 text-[10.5px] font-semibold text-zinc-500 dark:text-zinc-400">
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <MessageSquare className="w-3 h-3 text-indigo-500 shrink-0" />
          <span className="truncate">
            Совпадения в сообщениях ({messageSearchHits.length})
          </span>
        </span>
        {isSearchingMessages && (
          <Loader2 className="w-3 h-3 text-indigo-500 animate-spin shrink-0" />
        )}
      </div>

      {messageSearchHits.length > 0 && (
        <div className="space-y-1">
          {messageSearchHits.map((hit) => (
            <button
              key={hit.messageId}
              type="button"
              onClick={() => handleMessageHitClick(hit)}
              className="w-full text-left px-2.5 py-2 rounded-xl border border-zinc-200/70 dark:border-white/10 bg-white/80 dark:bg-zinc-900/60 hover:bg-indigo-50/70 dark:hover:bg-indigo-500/10 hover:border-indigo-300/70 dark:hover:border-indigo-500/30 transition cursor-pointer space-y-1"
            >
              <div className="flex items-center justify-between gap-2 min-w-0">
                <span className="text-[12px] font-medium text-zinc-900 dark:text-zinc-100 truncate">
                  {hit.conversationTitle || 'Новый диалог'}
                </span>
                <span
                  className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                    hit.role === 'user'
                      ? 'bg-zinc-200/80 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                      : 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                  }`}
                >
                  {hit.role === 'user' ? 'Вы' : 'Агент'}
                </span>
              </div>
              <div className="text-[11.5px] leading-snug text-zinc-500 dark:text-zinc-400 line-clamp-2 break-words">
                {hit.snippet}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  ) : null;

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpenMobile && (
        <div
          onClick={onCloseMobile}
          className="fixed inset-0 bg-black/40 backdrop-blur-xs z-40 md:hidden"
        />
      )}

      <aside
        data-testid="sidebar"
        className={`fixed inset-y-0 left-0 z-50 md:z-auto md:static flex flex-col shrink-0 h-full min-h-0 pt-safe md:pt-0 pb-safe md:pb-0 bg-[#f8f9fb] dark:bg-[#0d0f16] border-r border-zinc-200/80 dark:border-white/10 transition-all duration-200 ease-out overflow-hidden ${
          isOpenMobile ? 'translate-x-0 w-[304px] shadow-2xl md:shadow-none' : '-translate-x-full md:translate-x-0'
        } ${isCollapsed ? 'md:w-0 md:border-r-0 md:overflow-hidden' : 'md:w-[308px]'}`}
      >
        {/* Top Search & Quick Actions Row */}
        <div className="px-3 pt-3 pb-2.5 flex items-center gap-1.5 shrink-0">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Найти сессию..."
              data-testid="sidebar-search-input"
              className="w-full pl-9 pr-11 py-2.5 text-sm rounded-xl bg-white dark:bg-zinc-900/80 border border-zinc-200/90 dark:border-white/10 text-zinc-800 dark:text-zinc-200 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-hidden focus:border-indigo-400 dark:focus:border-indigo-500/60 transition"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            ) : (
              <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10.5px] font-mono text-zinc-400 dark:text-zinc-500 pointer-events-none">
                CtrlK
              </span>
            )}
          </div>

          {/* New conversation icon button */}
          <button
            type="button"
            onClick={handleNewConvClick}
            disabled={appMode === 'projects' && !selectedProjectId}
            data-testid="new-conversation-btn"
            title="Новый диалог (Ctrl+N)"
            aria-label="Новый диалог"
            className="w-10 h-10 flex items-center justify-center rounded-xl text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition cursor-pointer disabled:opacity-40 shrink-0"
          >
            <SquarePen className="w-5 h-5" />
          </button>

          {/* Import session from terminal icon button */}
          {appMode === 'projects' && onOpenImportSession && (
            <button
              type="button"
              onClick={() => {
                onOpenImportSession();
                onCloseMobile?.();
              }}
              disabled={!selectedProjectId}
              data-testid="import-terminal-session-btn"
              title="Перенести сессию из терминала (agy / Claude)"
              aria-label="Перенести сессию из терминала"
              className="w-10 h-10 flex items-center justify-center rounded-xl text-zinc-600 dark:text-zinc-300 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition cursor-pointer disabled:opacity-40 shrink-0"
            >
              <Terminal className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Top Scope Switcher (Projects mode): Проекты | Последние */}
        {appMode === 'projects' && (
          <div className="px-3 pb-2 shrink-0">
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-zinc-200/60 dark:bg-white/[0.05] border border-zinc-200/70 dark:border-white/[0.06] text-[12.5px]">
              <button
                type="button"
                data-testid="sidebar-scope-projects"
                onClick={() => setSidebarScope('projects')}
                className={`py-1.5 px-2.5 rounded-lg font-medium transition cursor-pointer ${
                  sidebarScope === 'projects'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                }`}
              >
                Проекты
              </button>
              <button
                type="button"
                data-testid="sidebar-scope-recent"
                onClick={() => setSidebarScope('recent')}
                className={`py-1.5 px-2.5 rounded-lg font-medium transition cursor-pointer ${
                  sidebarScope === 'recent'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                }`}
              >
                Последние
              </button>
            </div>
          </div>
        )}

        {/* Filter Tabs: Все | Активные | Ждут вас | Архив */}
        <div className="px-3 pb-2.5 flex items-center gap-1 text-[12.5px] shrink-0 overflow-x-auto no-scrollbar">
          <button
            type="button"
            data-testid="sidebar-filter-all"
            onClick={() => setStatusFilter('all')}
            className={`px-2.5 py-1.5 rounded-lg font-medium transition cursor-pointer whitespace-nowrap shrink-0 ${
              statusFilter === 'all'
                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs border border-zinc-200/70 dark:border-white/10'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            Все
          </button>
          <button
            type="button"
            data-testid="sidebar-filter-active"
            onClick={() => setStatusFilter('active')}
            className={`px-2.5 py-1.5 rounded-lg font-medium transition flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
              statusFilter === 'active'
                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs border border-zinc-200/70 dark:border-white/10'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            <span>Активные</span>
            {totalActiveCount > 0 && (
              <span className="inline-flex items-center justify-center min-w-[17px] h-[17px] px-1 rounded-full bg-indigo-600 text-white text-[10px] font-semibold">
                {totalActiveCount}
              </span>
            )}
          </button>
          <button
            type="button"
            data-testid="sidebar-filter-waiting"
            onClick={() => setStatusFilter('waiting')}
            className={`px-2.5 py-1.5 rounded-lg font-medium transition cursor-pointer whitespace-nowrap shrink-0 ${
              statusFilter === 'waiting'
                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs border border-zinc-200/70 dark:border-white/10'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            Ждут вас
          </button>
          <button
            type="button"
            data-testid="sidebar-filter-archived"
            onClick={() => setStatusFilter('archived')}
            className={`px-2.5 py-1.5 rounded-lg font-medium transition flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
              statusFilter === 'archived'
                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs border border-zinc-200/70 dark:border-white/10'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
            title="Архивные сессии"
          >
            <span>Архив</span>
            {totalArchivedCount > 0 && (
              <span className="text-[10.5px] font-mono opacity-75">{totalArchivedCount}</span>
            )}
          </button>
        </div>

        {/* Compact Projects Selector (hidden when "Последние" scope is active so user isn't confused) */}
        {appMode === 'projects' && !isRecentScope && (
          <div
            data-testid="projects-sidebar-section"
            className="px-2.5 pb-2.5 border-b border-zinc-200/70 dark:border-white/5 shrink-0 max-h-[32%] flex flex-col min-h-0"
          >
            <div className="flex items-center justify-between px-1.5 py-1 shrink-0">
              <span className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                Проекты
                <span className="ml-1.5 text-[11px] font-normal text-zinc-400 tabular-nums">{projects.length}</span>
              </span>
              {onOpenDirectoryPicker && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenDirectoryPicker();
                    onCloseMobile?.();
                  }}
                  data-testid="add-project-btn"
                  title="Добавить папку проекта"
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition cursor-pointer"
                >
                  <FolderPlus className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="overflow-y-auto space-y-0.5 pr-0.5 min-h-0">
              {isLoadingProjects && projects.length === 0 ? (
                <div data-testid="sidebar-projects-skeleton" className="space-y-1.5 py-1 px-1">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="flex items-center gap-2 px-2 py-1.5 rounded-xl">
                      <span className="w-2 h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 animate-pulse shrink-0" />
                      <span className="h-3.5 rounded-md bg-zinc-200/90 dark:bg-zinc-800/90 animate-pulse flex-1" style={{ maxWidth: `${65 + (i % 3) * 12}%` }} />
                    </div>
                  ))}
                </div>
              ) : filteredProjects.map((proj) => {
                const isSelected = proj.id === selectedProjectId;
                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => handleProjectClick(proj.id)}
                    className={`w-full text-left px-2.5 py-1.5 rounded-xl text-[13.5px] transition flex items-center justify-between gap-2 cursor-pointer ${
                      isSelected
                        ? 'bg-indigo-500/10 dark:bg-indigo-500/15 text-indigo-950 dark:text-indigo-100 font-medium'
                        : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/50 dark:hover:bg-zinc-800/50'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          proj.hasRunningSession
                            ? 'bg-indigo-500 animate-pulse'
                            : isSelected
                            ? 'bg-indigo-500'
                            : 'bg-zinc-300 dark:bg-zinc-700'
                        }`}
                      />
                      <span className="truncate">{proj.name}</span>
                      {proj.isRemote && proj.serverName && (
                        <span
                          className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium shrink-0 truncate max-w-[82px] ${
                            proj.serverRevoked
                              ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                              : 'bg-sky-500/12 text-sky-700 dark:text-sky-300'
                          }`}
                          title={`Удалённый сервер: ${proj.serverName} (${proj.serverHost || ''})`}
                        >
                          {proj.serverName}
                        </span>
                      )}
                    </div>
                    {proj.gitBranch && (
                      <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500 truncate max-w-[78px] shrink-0">
                        {proj.gitBranch}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Grouped Sessions List: "Активные" -> "Ждут вас" */}
        <div
          className="px-2.5 pt-2.5 pb-2.5 flex flex-col flex-1 min-h-0 overflow-hidden"
          data-testid="conversations-sidebar-section"
        >
          <div className="flex items-center justify-between px-1.5 pb-1.5 shrink-0 gap-1.5">
            <span
              className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
              title={isRecentScope ? 'Последние сессии по всем проектам' : 'Сессии диалогов'}
            >
              <span>{isRecentScope ? 'Последние сессии' : 'Сессии'}</span>
              {filteredConversations.length > 0 && (
                <span className="text-[11px] font-normal text-zinc-400 dark:text-zinc-500 tabular-nums">
                  {filteredConversations.length}
                </span>
              )}
              {isLoadingConversations && (
                <Loader2 className="w-3 h-3 text-indigo-500 animate-spin shrink-0" />
              )}
            </span>

            {appMode === 'projects' && onOpenCreateWorktree && (
              <button
                type="button"
                onClick={onOpenCreateWorktree}
                disabled={!selectedProjectId}
                data-testid="new-worktree-btn"
                title="Создать изолированный Git Worktree"
                aria-label="Создать Git Worktree"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition cursor-pointer disabled:opacity-40"
              >
                <GitBranch className="w-4 h-4" />
              </button>
            )}
          </div>

          {isLoadingConversations && filteredConversations.length === 0 && !shouldShowMessageSearchBlock ? (
            <div data-testid="sidebar-sessions-skeleton" className="space-y-2 py-1 px-1">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="p-2.5 rounded-xl bg-zinc-100/70 dark:bg-white/[0.03] space-y-1.5 animate-pulse">
                  <div className="h-3.5 rounded bg-zinc-200 dark:bg-zinc-800 w-4/5" />
                  <div className="h-2.5 rounded bg-zinc-200/70 dark:bg-zinc-800/70 w-3/5" />
                </div>
              ))}
            </div>
          ) : filteredConversations.length === 0 ? (
            shouldShowMessageSearchBlock ? (
              <div
                data-testid="conversations-list-container"
                className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5 overscroll-contain"
              >
                <div className="px-2 py-2 text-center text-zinc-400 dark:text-zinc-500 text-xs">
                  {isRecentScope ? (
                    <span>Нет совпадений среди недавних сессий</span>
                  ) : appMode === 'projects' && !selectedProjectId ? (
                    <span>Выберите проект выше</span>
                  ) : (
                    <span>Нет совпадений по названиям сессий</span>
                  )}
                </div>
                {messageSearchBlock}
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-center text-center px-3 py-6 text-zinc-400 dark:text-zinc-500 text-xs">
                {isRecentScope ? (
                  <span>Нет недавних сессий</span>
                ) : appMode === 'projects' && !selectedProjectId ? (
                  <span>Выберите проект выше</span>
                ) : (
                  <span>Нет сессий в этом проекте</span>
                )}
              </div>
            )
          ) : isRecentScope ? (
            <div
              data-testid="conversations-list-container"
              className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5 overscroll-contain"
            >
              <div data-testid="sidebar-group-recent" className="space-y-0.5">
                {(statusFilter === 'archived' ? filteredConversations : [...activeList, ...waitingList]).map(renderConvItem)}
              </div>
              {statusFilter !== 'archived' && reviewedList.length > 0 && (
                <div data-testid="sidebar-group-reviewed" className="space-y-0.5">
                  <div className="px-2 py-0.5 flex items-center gap-1.5 text-[10.5px] font-semibold text-zinc-500 dark:text-zinc-400">
                    <span>Разобрано</span>
                    <span className="text-[10px] font-mono text-zinc-400">{reviewedList.length}</span>
                  </div>
                  {reviewedList.map(renderConvItem)}
                </div>
              )}
              {messageSearchBlock}
            </div>
          ) : (
            <div
              data-testid="conversations-list-container"
              className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5 overscroll-contain"
            >
              {/* Active sessions group ("Активные") */}
              {activeList.length > 0 && (
                <div data-testid="sidebar-group-active" className="space-y-0.5">
                  <div className="px-2 py-0.5 flex items-center gap-1.5 text-[10.5px] font-semibold text-indigo-600 dark:text-indigo-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse" />
                    <span>Активные</span>
                    <span className="text-[10px] font-mono opacity-80">{activeList.length}</span>
                  </div>
                  {activeList.map(renderConvItem)}
                </div>
              )}

              {/* Waiting sessions group ("Ждут вас") */}
              {waitingList.length > 0 && (
                <div data-testid="sidebar-group-waiting" className="space-y-0.5">
                  <div className="px-2 py-0.5 flex items-center gap-1.5 text-[10.5px] font-semibold text-amber-600/90 dark:text-amber-400/90">
                    <span>Ждут вас</span>
                    <span className="text-[10px] font-mono text-zinc-400">{waitingList.length}</span>
                  </div>
                  {waitingList.map(renderConvItem)}
                </div>
              )}

              {/* Reviewed sessions group ("Разобрано") */}
              {reviewedList.length > 0 && (
                <div data-testid="sidebar-group-reviewed" className="space-y-0.5">
                  <div className="px-2 py-0.5 flex items-center gap-1.5 text-[10.5px] font-semibold text-zinc-500 dark:text-zinc-400">
                    <span>Разобрано</span>
                    <span className="text-[10px] font-mono text-zinc-400">{reviewedList.length}</span>
                  </div>
                  {reviewedList.map(renderConvItem)}
                </div>
              )}

              {/* Archived sessions group ("Архив") */}
              {statusFilter === 'archived' && filteredConversations.length > 0 && (
                <div data-testid="sidebar-group-archived" className="space-y-0.5">
                  <div className="px-2 py-0.5 flex items-center gap-1.5 text-[10.5px] font-semibold text-zinc-500 dark:text-zinc-400">
                    <Archive className="w-3 h-3" />
                    <span>В архиве</span>
                    <span className="text-[10px] font-mono text-zinc-400">{filteredConversations.length}</span>
                  </div>
                  {filteredConversations.map(renderConvItem)}
                </div>
              )}

              {messageSearchBlock}
            </div>
          )}
        </div>
      </aside>

      <SessionContextMenu
        conversation={activeContextConv}
        position={contextMenu ? { x: contextMenu.x, y: contextMenu.y } : null}
        onClose={() => setContextMenu(null)}
        onToast={showToast}
        onOpen={handleConversationClick}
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
          data-testid="session-action-toast"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[140] px-3.5 py-2 rounded-xl bg-zinc-900/95 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-medium shadow-xl pointer-events-none animate-in fade-in slide-in-from-bottom-2 duration-150"
        >
          {toastMsg}
        </div>
      )}
    </>
  );
};
