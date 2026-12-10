import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  MessageSquare,
  ExternalLink,
  CheckCheck,
  Pin,
  PinOff,
  Pencil,
  Link2,
  Copy,
  Download,
  Archive,
  ArchiveRestore,
  Trash2,
  Sparkles,
  Bot,
  X
} from 'lucide-react';
import { Conversation } from '../types.ts';
import { fetchConversation } from '../services/api.ts';
import { buildSessionHref } from '../services/sessionUrl.ts';

export function isConversationArchived(conv: Conversation): boolean {
  return Boolean(conv.isArchived || conv.is_archived);
}

export function isConversationPinned(conv: Conversation): boolean {
  return Boolean(conv.isPinned || conv.is_pinned);
}

export function isConversationReviewed(conv: Conversation): boolean {
  const reviewedAt = conv.reviewedAt ?? conv.reviewed_at ?? null;
  if (!reviewedAt) return false;
  return reviewedAt >= (conv.updated_at || 0);
}

export function isConversationWaitingReview(conv: Conversation): boolean {
  if (isConversationArchived(conv)) return false;
  if (conv.isRunning || conv.status === 'running') return false;
  if (isConversationReviewed(conv)) return false;
  return conv.lastMessageRole === 'assistant' || conv.status === 'idle';
}

export function getCanonicalSessionId(conv: Conversation): string {
  return (conv.agy_id && String(conv.agy_id).trim()) || conv.id;
}

export async function exportConversationMarkdown(conv: Conversation): Promise<void> {
  const detail = await fetchConversation(conv.id);
  const canonicalId = getCanonicalSessionId(detail);
  const createdStr = new Date(detail.created_at || Date.now()).toLocaleString('ru-RU');
  const lines: string[] = [
    `# ${detail.title || 'Диалог'}`,
    '',
    `- **Проект:** ${detail.projectName || detail.project_id}`,
    `- **ID сессии:** \`${canonicalId}\``,
    `- **Создан:** ${createdStr}`,
    ''
  ];

  for (const msg of detail.messages || []) {
    const ts = msg.created_at ? new Date(msg.created_at).toLocaleString('ru-RU') : '';
    const who = msg.role === 'user' ? 'Пользователь' : `Агент${msg.model ? ` (${msg.model})` : ''}`;
    lines.push('---', '', `### ${who}${ts ? ` · ${ts}` : ''}`, '', (msg.content || '').trim(), '');
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const safeName = (detail.title || canonicalId)
    .toLowerCase()
    .replace(/[^a-zа-яё0-9_-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'session';
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface SessionContextMenuActionHandlers {
  onOpen: (conv: Conversation) => void;
  onToggleReviewed: (conv: Conversation) => void | Promise<void>;
  onTogglePin: (conv: Conversation) => void | Promise<void>;
  onRename: (conv: Conversation, newTitle: string) => void | Promise<void>;
  onToggleArchive: (conv: Conversation) => void | Promise<void>;
  onDeletePermanent?: (conv: Conversation) => void | Promise<void>;
}

interface SessionContextMenuProps extends SessionContextMenuActionHandlers {
  conversation: Conversation | null;
  position: { x: number; y: number } | null;
  onClose: () => void;
  onToast?: (text: string) => void;
}

export const SessionContextMenu: React.FC<SessionContextMenuProps> = ({
  conversation,
  position,
  onClose,
  onToast,
  onOpen,
  onToggleReviewed,
  onTogglePin,
  onRename,
  onToggleArchive,
  onDeletePermanent
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [measuredSize, setMeasuredSize] = useState<{ w: number; h: number }>({ w: 276, h: 380 });
  const [renameTarget, setRenameTarget] = useState<Conversation | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [isExporting, setIsExporting] = useState(false);

  const isOpen = Boolean(conversation && position);

  useLayoutEffect(() => {
    if (!isOpen || !menuRef.current) return;
    const w = menuRef.current.offsetWidth;
    const h = menuRef.current.offsetHeight;
    if (w > 0 && h > 0 && (Math.abs(w - measuredSize.w) > 2 || Math.abs(h - measuredSize.h) > 2)) {
      setMeasuredSize({ w, h });
    }
  }, [isOpen, conversation?.id, conversation?.isArchived, conversation?.is_archived]);

  const coords = (() => {
    if (!position) return { left: 0, top: 0 };
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    let left = position.x;
    let top = position.y;
    if (left + measuredSize.w + 12 > vw) left = Math.max(8, vw - measuredSize.w - 12);
    if (top + measuredSize.h + 12 > vh) top = Math.max(8, vh - measuredSize.h - 12);
    if (left < 8) left = 8;
    if (top < 8) top = 8;
    return { left, top };
  })();

  // Close on outside click or scroll (ignore trigger button so its own onClick can toggle cleanly)
  useEffect(() => {
    if (!isOpen) return;
    const openedAt = Date.now();
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (menuRef.current && menuRef.current.contains(target)) return;
      if (target?.closest?.('[data-context-menu-trigger]')) return;
      onClose();
    };
    const handleScroll = (e: Event) => {
      if (Date.now() - openedAt < 150) return;
      if (menuRef.current && menuRef.current.contains(e.target as Node)) return;
      onClose();
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [isOpen, onClose]);

  const copyText = async (text: string, toastMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast?.(toastMsg);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      onToast?.(toastMsg);
    }
  };

  const triggerOpenNewTab = (conv: Conversation) => {
    const href = buildSessionHref(getCanonicalSessionId(conv));
    window.open(href, '_blank', 'noopener,noreferrer');
    onClose();
  };

  const triggerCopyLink = (conv: Conversation) => {
    const url = `${window.location.origin}${buildSessionHref(getCanonicalSessionId(conv))}`;
    copyText(url, 'Ссылка на сессию скопирована');
    onClose();
  };

  const triggerCopyId = (conv: Conversation) => {
    const cid = getCanonicalSessionId(conv);
    copyText(cid, `ID скопирован: ${cid.slice(0, 8)}…`);
    onClose();
  };

  const triggerExport = async (conv: Conversation) => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      await exportConversationMarkdown(conv);
      onToast?.('Сессия экспортирована в Markdown');
    } catch {
      onToast?.('Не удалось экспортировать сессию');
    } finally {
      setIsExporting(false);
      onClose();
    }
  };

  const triggerStartRename = (conv: Conversation) => {
    setRenameTarget(conv);
    setRenameValue(conv.title || '');
    onClose();
  };

  // Keyboard shortcuts when menu is open
  useEffect(() => {
    if (!isOpen || !conversation) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (key === 'o' || key === 'щ') {
        e.preventDefault();
        onOpen(conversation);
        onClose();
      } else if (key === 't' || key === 'е') {
        e.preventDefault();
        triggerOpenNewTab(conversation);
      } else if (key === 'm' || key === 'ь') {
        e.preventDefault();
        onToggleReviewed(conversation);
        onClose();
      } else if (key === 'p' || key === 'з') {
        e.preventDefault();
        onTogglePin(conversation);
        onClose();
      } else if (key === 'r' || key === 'к') {
        e.preventDefault();
        triggerStartRename(conversation);
      } else if (key === 'l' || key === 'д') {
        e.preventDefault();
        triggerCopyLink(conversation);
      } else if (key === 'c' || key === 'с') {
        e.preventDefault();
        triggerCopyId(conversation);
      } else if (key === 'e' || key === 'у') {
        e.preventDefault();
        triggerExport(conversation);
      } else if (key === 'a' || key === 'ф') {
        e.preventDefault();
        onToggleArchive(conversation);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, conversation]);

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    const target = renameTarget;
    const nextTitle = renameValue.trim();
    setRenameTarget(null);
    await onRename(target, nextTitle);
    onToast?.('Название сессии обновлено');
  };

  const archived = conversation ? isConversationArchived(conversation) : false;
  const pinned = conversation ? isConversationPinned(conversation) : false;
  const reviewed = conversation ? isConversationReviewed(conversation) : false;

  const statusText = conversation
    ? archived
      ? 'в архиве'
      : conversation.isRunning || conversation.status === 'running'
        ? 'в работе'
        : conversation.status === 'error'
          ? 'ошибка'
          : reviewed
            ? 'разобрано'
            : isConversationWaitingReview(conversation)
              ? 'ждёт вас'
              : 'готово'
    : '';

  const itemClass =
    'w-full flex items-center justify-between gap-2 px-3 py-1.5 text-[13px] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/10 transition-colors cursor-pointer text-left';
  const kbdClass =
    'text-[10px] font-mono font-medium px-1.5 py-0.5 rounded border border-zinc-200 dark:border-white/15 bg-zinc-50 dark:bg-white/5 text-zinc-400 dark:text-zinc-500 shrink-0';

  return (
    <>
      {isOpen && conversation && (
        <div
          ref={menuRef}
          data-testid="session-context-menu"
          role="menu"
          style={{ left: coords.left, top: coords.top }}
          className="fixed z-[120] w-[276px] max-w-[calc(100vw-16px)] rounded-2xl border border-zinc-200/90 dark:border-white/15 bg-white/98 dark:bg-[#161822]/98 backdrop-blur-xl shadow-2xl py-1.5 select-none"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="px-3 py-2 border-b border-zinc-100 dark:border-white/10 mb-1">
            <div className="flex items-center gap-1.5 min-w-0">
              {conversation.engine === 'claude' || conversation.engine === 'openai' ? (
                <Bot className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              )}
              <span className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                {conversation.title || 'Без названия'}
              </span>
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
              {conversation.projectName || conversation.project_id} · {statusText}
            </div>
          </div>

          {/* Group 1: Navigation & Review */}
          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-open"
            onClick={() => {
              onOpen(conversation);
              onClose();
            }}
            className={itemClass}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <MessageSquare className="w-4 h-4 text-zinc-400 shrink-0" />
              <span className="truncate">Открыть</span>
            </span>
            <kbd className={kbdClass}>O</kbd>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-open-tab"
            onClick={() => triggerOpenNewTab(conversation)}
            className={itemClass}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <ExternalLink className="w-4 h-4 text-zinc-400 shrink-0" />
              <span className="truncate">Открыть в новой вкладке</span>
            </span>
            <kbd className={kbdClass}>T</kbd>
          </button>

          {!archived && (
            <button
              type="button"
              role="menuitem"
              data-testid="ctx-action-toggle-reviewed"
              onClick={() => {
                onToggleReviewed(conversation);
                onClose();
              }}
              className={itemClass}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <CheckCheck className="w-4 h-4 text-zinc-400 shrink-0" />
                <span className="truncate">
                  {reviewed ? 'Вернуть в «Ждут вас»' : 'Разобрано — убрать из «Ждут вас»'}
                </span>
              </span>
              <kbd className={kbdClass}>M</kbd>
            </button>
          )}

          <div className="my-1 border-t border-zinc-100 dark:border-white/10" />

          {/* Group 2: Pin & Rename */}
          {!archived && (
            <button
              type="button"
              role="menuitem"
              data-testid="ctx-action-toggle-pin"
              onClick={() => {
                onTogglePin(conversation);
                onClose();
              }}
              className={itemClass}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                {pinned ? (
                  <PinOff className="w-4 h-4 text-indigo-500 shrink-0" />
                ) : (
                  <Pin className="w-4 h-4 text-zinc-400 shrink-0" />
                )}
                <span className="truncate">{pinned ? 'Открепить' : 'Закрепить'}</span>
              </span>
              <kbd className={kbdClass}>P</kbd>
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-rename"
            onClick={() => triggerStartRename(conversation)}
            className={itemClass}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Pencil className="w-4 h-4 text-zinc-400 shrink-0" />
              <span className="truncate">Переименовать</span>
            </span>
            <kbd className={kbdClass}>R</kbd>
          </button>

          <div className="my-1 border-t border-zinc-100 dark:border-white/10" />

          {/* Group 3: Copy & Export */}
          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-copy-link"
            onClick={() => triggerCopyLink(conversation)}
            className={itemClass}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Link2 className="w-4 h-4 text-zinc-400 shrink-0" />
              <span className="truncate">Скопировать ссылку</span>
            </span>
            <kbd className={kbdClass}>L</kbd>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-copy-id"
            onClick={() => triggerCopyId(conversation)}
            className={itemClass}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Copy className="w-4 h-4 text-zinc-400 shrink-0" />
              <span className="truncate">Скопировать ID</span>
            </span>
            <kbd className={kbdClass}>C</kbd>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-export-md"
            disabled={isExporting}
            onClick={() => triggerExport(conversation)}
            className={itemClass}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Download className="w-4 h-4 text-zinc-400 shrink-0" />
              <span className="truncate">
                {isExporting ? 'Экспорт…' : 'Экспорт в Markdown'}
              </span>
            </span>
            <kbd className={kbdClass}>E</kbd>
          </button>

          <div className="my-1 border-t border-zinc-100 dark:border-white/10" />

          {/* Group 4: Archive / Restore / Delete Permanent */}
          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-toggle-archive"
            onClick={() => {
              onToggleArchive(conversation);
              onClose();
            }}
            className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-[13px] transition-colors cursor-pointer text-left ${
              archived
                ? 'text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10'
                : 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              {archived ? (
                <ArchiveRestore className="w-4 h-4 shrink-0" />
              ) : (
                <Archive className="w-4 h-4 shrink-0" />
              )}
              <span className="truncate">
                {archived ? 'Восстановить из архива' : 'В архив'}
              </span>
            </span>
            <kbd className={kbdClass}>A</kbd>
          </button>

          {archived && onDeletePermanent && (
            <button
              type="button"
              role="menuitem"
              data-testid="ctx-action-delete-permanent"
              onClick={() => {
                if (confirm(`Удалить сессию «${conversation.title}» навсегда? Это действие необратимо.`)) {
                  onDeletePermanent(conversation);
                }
                onClose();
              }}
              className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-[13px] text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors cursor-pointer text-left"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Trash2 className="w-4 h-4 shrink-0" />
                <span className="truncate">Удалить навсегда</span>
              </span>
            </button>
          )}
        </div>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div
          data-testid="rename-session-modal"
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/40 backdrop-blur-xs p-4"
          onClick={() => setRenameTarget(null)}
        >
          <form
            onSubmit={handleRenameSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-zinc-200 dark:border-white/15 bg-white dark:bg-[#161822] shadow-2xl p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Переименовать сессию
              </h3>
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              autoFocus
              data-testid="rename-session-input"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              maxLength={200}
              placeholder="Название сессии…"
              className="w-full px-3 py-2 text-sm rounded-xl border border-zinc-300 dark:border-white/15 bg-zinc-50 dark:bg-white/5 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-3 py-1.5 rounded-xl text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10 cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                data-testid="rename-session-submit"
                disabled={!renameValue.trim()}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white cursor-pointer"
              >
                Сохранить
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
};
