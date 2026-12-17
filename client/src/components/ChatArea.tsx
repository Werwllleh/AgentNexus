import React, { useRef, useEffect, useLayoutEffect, useState, useCallback, useMemo } from 'react';
import {
  FolderGit2,
  GitBranch,
  Terminal,
  Globe,
  ShieldAlert,
  Sparkles,
  Loader2,
  Square,
  X,
  Menu,
  Files,
  ChevronDown,
  ChevronLeft,
  ArrowDown,
  Play,
  FileSearch,
  CheckCircle2,
  GitMerge,
  Trash2,
  Plus,
  MessageSquarePlus,
  Quote,
  ScrollText,
  Download
} from 'lucide-react';
import { Project, ConversationDetail, AIEngine, SecretPayload, QueuedTurn, DraftAttachmentMeta } from '../types.ts';
import { MessageCard } from './MessageCard.tsx';
import { PromptInput, RunningStatusInfo } from './PromptInput.tsx';
import { extractAgentPlan } from '../services/agentPlan.ts';
import { extractInteractiveQuestions } from '../services/interactiveQuestions.ts';
import { computeSessionContext } from '../services/sessionContext.ts';
import { BrandOrbitalLogo } from './BrandOrbitalLogo.tsx';
import { QuotedSnippet, normalizeQuoteText } from '../services/messageQuotes.ts';
import { wsClient } from '../services/websocket.ts';
import { fetchSessionDraft, saveSessionDraft, buildConversationExportUrl, verifyQuestionCardApi } from '../services/api.ts';
import { GitChangesBar } from './GitChangesBar.tsx';

interface ChatAreaProps {
  project: Project | null;
  projects?: Project[];
  onSelectProject?: (id: string) => void;
  conversation: ConversationDetail | null;
  isLoadingConversation?: boolean;
  isRunning: boolean;
  onSendPrompt: (
    prompt: string,
    mode?: string,
    effort?: string,
    engine?: string,
    model?: string,
    secret?: SecretPayload | null,
    options?: { forceCurrentProject?: boolean }
  ) => void | Promise<boolean | void>;
  onStop: () => void;
  onNewConversation?: () => void;
  onOpenChatMode?: () => void;
  activeAssistantMessageId?: string | null;
  securityError?: string | null;
  onDismissSecurityError?: () => void;
  onOpenMobile?: () => void;
  onBackToSessions?: () => void;
  onOpenProjectFiles?: () => void;
  onMergeWorktree?: () => Promise<void>;
  onDiscardWorktree?: () => Promise<void>;
  onToggleTerminal?: () => void;
  isTerminalOpen?: boolean;
  onTogglePreview?: () => void;
  isPreviewOpen?: boolean;
  onOpenPm2Logs?: () => void;
  isChatMode?: boolean;
  isReadOnlyMode?: boolean;
  scrollTrigger?: string;
  availableEngines?: AIEngine[];
  selectedEngine?: string;
  selectedModel?: string;
  selectedPlannerModel?: string;
  selectedExecutorModel?: string;
  selectedMode?: string;
  selectedEffort?: string;
  onEngineChange?: (engineId: string) => void;
  onModelChange?: (modelId: string) => void;
  onPlannerModelChange?: (modelId: string) => void;
  onExecutorModelChange?: (modelId: string) => void;
  onModeChange?: (mode: string) => void;
  onEffortChange?: (effort: string) => void;
  onRefreshEngines?: () => void;
  isRefreshingEngines?: boolean;
  restoredDraft?: { id: number; text: string; mode?: 'replace' | 'append' } | null;
  queuedTurns?: QueuedTurn[];
  onRemoveQueuedTurn?: (itemId: string) => void;
  onEditQueuedTurn?: (item: QueuedTurn) => void;
  onMoveQueuedTurn?: (itemId: string, direction: 'up' | 'down' | 'top') => void;
  onClearQueue?: () => void;
  onRunNextQueuedTurn?: () => void;
  composerNotice?: { id: number; type: 'info' | 'success' | 'error'; text: string } | null;
  onDismissComposerNotice?: () => void;
  onOpenAdminAccounts?: () => void;
}

export const ChatArea: React.FC<ChatAreaProps> = ({
  project,
  projects,
  onSelectProject,
  conversation,
  isLoadingConversation = false,
  isRunning,
  onSendPrompt,
  onStop,
  onNewConversation,
  onOpenChatMode,
  activeAssistantMessageId,
  securityError,
  onDismissSecurityError,
  onOpenMobile,
  onBackToSessions,
  onOpenProjectFiles,
  onMergeWorktree,
  onDiscardWorktree,
  onToggleTerminal,
  isTerminalOpen,
  onTogglePreview,
  isPreviewOpen,
  onOpenPm2Logs,
  isChatMode,
  isReadOnlyMode = false,
  scrollTrigger = 'chat',
  availableEngines = [],
  selectedEngine = 'gemini',
  selectedModel = 'auto',
  selectedPlannerModel = 'auto',
  selectedExecutorModel = 'auto',
  selectedMode = 'auto',
  selectedEffort = 'high',
  onEngineChange,
  onModelChange,
  onPlannerModelChange,
  onExecutorModelChange,
  onModeChange,
  onEffortChange,
  onRefreshEngines,
  isRefreshingEngines = false,
  restoredDraft = null,
  queuedTurns = [],
  onRemoveQueuedTurn,
  onEditQueuedTurn,
  onMoveQueuedTurn,
  onClearQueue,
  onRunNextQueuedTurn,
  composerNotice = null,
  onDismissComposerNotice,
  onOpenAdminAccounts
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const messagesContentRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [hasNewWhileScrolled, setHasNewWhileScrolled] = useState(false);
  const [isMerging, setIsMerging] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [worktreeNotice, setWorktreeNotice] = useState<string | null>(null);
  const [quotes, setQuotes] = useState<QuotedSnippet[]>([]);
  const [focusComposerSignal, setFocusComposerSignal] = useState(0);
  const [syncedDraft, setSyncedDraft] = useState<{
    id: number;
    text: string;
    attachments?: DraftAttachmentMeta[];
  } | null>(null);
  const draftTextRef = useRef<string>('');
  const quotesRef = useRef<QuotedSnippet[]>([]);
  const draftAttachmentsRef = useRef<DraftAttachmentMeta[]>([]);
  const draftSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressDraftPushRef = useRef<boolean>(false);
  const lastDraftTimestampRef = useRef<number>(0);

  quotesRef.current = quotes;

  const pushDraftNow = useCallback(
    (
      convId: string | null | undefined,
      text: string,
      nextQuotes: QuotedSnippet[],
      nextAttachments: DraftAttachmentMeta[]
    ) => {
      if (!convId || suppressDraftPushRef.current) return;
      if (draftSyncTimerRef.current) {
        clearTimeout(draftSyncTimerRef.current);
        draftSyncTimerRef.current = null;
      }
      lastDraftTimestampRef.current = Date.now();
      const sentViaWs = wsClient.sendDraftUpdate(convId, text, nextQuotes, nextAttachments);
      if (!sentViaWs) {
        saveSessionDraft(convId, text, nextQuotes, wsClient.getTabId(), nextAttachments);
      }
    },
    []
  );

  const scheduleDraftPush = useCallback(
    (
      convId: string | null | undefined,
      text: string,
      nextQuotes: QuotedSnippet[],
      nextAttachments: DraftAttachmentMeta[] = draftAttachmentsRef.current
    ) => {
      if (!convId || suppressDraftPushRef.current) return;
      if (draftSyncTimerRef.current) {
        clearTimeout(draftSyncTimerRef.current);
      }
      draftSyncTimerRef.current = setTimeout(() => {
        draftSyncTimerRef.current = null;
        if (suppressDraftPushRef.current) return;
        lastDraftTimestampRef.current = Date.now();
        const sentViaWs = wsClient.sendDraftUpdate(convId, text, nextQuotes, nextAttachments);
        if (!sentViaWs) {
          saveSessionDraft(convId, text, nextQuotes, wsClient.getTabId(), nextAttachments);
        }
      }, 320);
    },
    []
  );

  const handleDraftTextChange = useCallback(
    (nextText: string) => {
      draftTextRef.current = nextText;
      if (conversation?.id) {
        scheduleDraftPush(conversation.id, nextText, quotesRef.current, draftAttachmentsRef.current);
      }
    },
    [conversation?.id, scheduleDraftPush]
  );

  const handleDraftAttachmentsChange = useCallback(
    (nextAttachments: DraftAttachmentMeta[]) => {
      draftAttachmentsRef.current = nextAttachments;
      if (conversation?.id) {
        // Persist attachment changes immediately (no debounce) so switching tabs right after attach never loses photos
        pushDraftNow(conversation.id, draftTextRef.current, quotesRef.current, nextAttachments);
      }
    },
    [conversation?.id, pushDraftNow]
  );

  const handleClearDraftImmediate = useCallback(() => {
    if (draftSyncTimerRef.current) {
      clearTimeout(draftSyncTimerRef.current);
      draftSyncTimerRef.current = null;
    }
    draftTextRef.current = '';
    draftAttachmentsRef.current = [];
    lastDraftTimestampRef.current = Date.now();
    const convId = conversation?.id;
    if (convId) {
      const sentViaWs = wsClient.sendDraftUpdate(convId, '', [], []);
      if (!sentViaWs) {
        saveSessionDraft(convId, '', [], wsClient.getTabId(), []);
      }
    }
  }, [conversation?.id]);
  const [selectionPopover, setSelectionPopover] = useState<{
    text: string;
    author: 'Агент' | 'Вы';
    messageId?: string;
    x: number;
    y: number;
  } | null>(null);

  const handleAddQuote = useCallback((rawText: string, author: 'Агент' | 'Вы', messageId?: string) => {
    const cleaned = normalizeQuoteText(rawText);
    if (!cleaned) return;
    setQuotes((prev) => [
      ...prev,
      {
        id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        text: cleaned,
        author,
        messageId,
        comment: '',
      },
    ]);
    setSelectionPopover(null);
    setFocusComposerSignal((n) => n + 1);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore
    }
  }, []);

  const handleUpdateQuoteComment = useCallback((id: string, comment: string) => {
    setQuotes((prev) => prev.map((q) => (q.id === id ? { ...q, comment } : q)));
  }, []);

  const handleRemoveQuote = useCallback((id: string) => {
    setQuotes((prev) => prev.filter((q) => q.id !== id));
  }, []);

  const handleClearQuotes = useCallback(() => {
    setQuotes([]);
  }, []);

  // Reset & hydrate synced cross-device draft when switching sessions
  useEffect(() => {
    if (draftSyncTimerRef.current) {
      clearTimeout(draftSyncTimerRef.current);
      draftSyncTimerRef.current = null;
    }
    setSelectionPopover(null);
    lastDraftTimestampRef.current = 0;
    const convId = conversation?.id;
    if (!convId) {
      draftTextRef.current = '';
      draftAttachmentsRef.current = [];
      setQuotes([]);
      setSyncedDraft({ id: Date.now(), text: '', attachments: [] });
      return;
    }

    let cancelled = false;
    suppressDraftPushRef.current = true;
    draftTextRef.current = '';
    draftAttachmentsRef.current = [];
    setQuotes([]);
    setSyncedDraft({ id: Date.now(), text: '', attachments: [] });

    fetchSessionDraft(convId).then((draft) => {
      if (cancelled) return;
      const incomingAtts = Array.isArray(draft?.attachments) ? draft.attachments : [];
      if (draft && (draft.text || (draft.quotes && draft.quotes.length > 0) || incomingAtts.length > 0)) {
        lastDraftTimestampRef.current = Number(draft.updatedAt || 0);
        draftTextRef.current = draft.text || '';
        draftAttachmentsRef.current = incomingAtts;
        setQuotes(Array.isArray(draft.quotes) ? draft.quotes : []);
        setSyncedDraft({ id: Date.now() + 1, text: draft.text || '', attachments: incomingAtts });
      }
      setTimeout(() => {
        suppressDraftPushRef.current = false;
      }, 80);
    });

    return () => {
      cancelled = true;
      suppressDraftPushRef.current = false;
    };
  }, [conversation?.id]);

  // Push quote changes to other devices
  useEffect(() => {
    if (!conversation?.id || suppressDraftPushRef.current) return;
    scheduleDraftPush(conversation.id, draftTextRef.current, quotes, draftAttachmentsRef.current);
  }, [quotes, conversation?.id, scheduleDraftPush]);

  // Flush any pending debounced draft when switching browser tabs or unmounting
  useEffect(() => {
    const convId = conversation?.id;
    if (!convId) return;
    const flushIfPending = () => {
      if (draftSyncTimerRef.current) {
        clearTimeout(draftSyncTimerRef.current);
        draftSyncTimerRef.current = null;
        lastDraftTimestampRef.current = Date.now();
        saveSessionDraft(convId, draftTextRef.current, quotesRef.current, wsClient.getTabId(), draftAttachmentsRef.current);
      }
    };
    const onVisChange = () => {
      if (document.visibilityState === 'hidden') flushIfPending();
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisChange);
      flushIfPending();
    };
  }, [conversation?.id]);

  // Listen for live cross-device draft updates from WebSocket
  useEffect(() => {
    const convId = conversation?.id;
    if (!convId) return;
    return wsClient.on('draft_synced', (data: any) => {
      if (!data || data.conversationId !== convId) return;
      if (data.senderTabId && data.senderTabId === wsClient.getTabId()) return;
      const incomingTs = Number(data.updatedAt || 0);
      const isReconnectSnapshot = !data.senderTabId && !data.clearedBySubmit;
      const hasLocalDraft = Boolean(
        draftTextRef.current.trim() || quotesRef.current.length > 0 || draftAttachmentsRef.current.length > 0
      );
      // Never let a stale WS reconnect snapshot overwrite newer local unsynced text/photos!
      if (!data.clearedBySubmit && incomingTs > 0 && incomingTs < lastDraftTimestampRef.current) {
        return;
      }
      if (isReconnectSnapshot && hasLocalDraft && incomingTs <= lastDraftTimestampRef.current) {
        return;
      }
      // Cancel any pending debounced local push immediately so stale text cannot bounce back!
      if (draftSyncTimerRef.current) {
        clearTimeout(draftSyncTimerRef.current);
        draftSyncTimerRef.current = null;
      }
      if (incomingTs > 0) {
        lastDraftTimestampRef.current = incomingTs;
      }
      suppressDraftPushRef.current = true;
      const incomingText = typeof data.text === 'string' ? data.text : '';
      const incomingQuotes = Array.isArray(data.quotes) ? data.quotes : [];
      const incomingAttachments: DraftAttachmentMeta[] = Array.isArray(data.attachments) ? data.attachments : [];
      draftTextRef.current = incomingText;
      draftAttachmentsRef.current = incomingAttachments;
      setQuotes(incomingQuotes);
      setSyncedDraft({
        id: Date.now() + Math.random(),
        text: incomingText,
        attachments: incomingAttachments,
      });
      setTimeout(() => {
        suppressDraftPushRef.current = false;
      }, 120);
    });
  }, [conversation?.id]);

  // Floating "Цитировать" button whenever user selects text inside any message card
  useEffect(() => {
    if (isReadOnlyMode) {
      setSelectionPopover(null);
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;

    const updateSelectionPopover = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setSelectionPopover(null);
        return;
      }

      const selectedText = sel.toString().trim();
      if (selectedText.length < 2) {
        setSelectionPopover(null);
        return;
      }

      const container = messagesContentRef.current;
      if (!container) {
        setSelectionPopover(null);
        return;
      }

      const anchorNode = sel.anchorNode;
      const focusNode = sel.focusNode;
      const anchorEl = anchorNode instanceof Element ? anchorNode : anchorNode?.parentElement;
      const focusEl = focusNode instanceof Element ? focusNode : focusNode?.parentElement;

      if (!anchorEl || !focusEl || !container.contains(anchorEl) || !container.contains(focusEl)) {
        setSelectionPopover(null);
        return;
      }

      const cardEl = anchorEl.closest('[data-message-card="true"]') as HTMLElement | null;
      if (!cardEl) {
        setSelectionPopover(null);
        return;
      }

      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        setSelectionPopover(null);
        return;
      }

      const role = cardEl.getAttribute('data-role');
      const author: 'Агент' | 'Вы' = role === 'user' ? 'Вы' : 'Агент';
      const messageId = cardEl.getAttribute('data-message-id') || undefined;

      // Clamp coordinates inside viewport with comfortable margins
      const x = Math.max(76, Math.min(window.innerWidth - 76, rect.left + rect.width / 2));
      const y = rect.top > 64 ? rect.top - 10 : rect.bottom + 36;

      setSelectionPopover({ text: selectedText, author, messageId, x, y });
    };

    const scheduleCheck = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(updateSelectionPopover, 40);
    };

    document.addEventListener('selectionchange', scheduleCheck);
    document.addEventListener('mouseup', scheduleCheck);
    document.addEventListener('touchend', scheduleCheck);

    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener('selectionchange', scheduleCheck);
      document.removeEventListener('mouseup', scheduleCheck);
      document.removeEventListener('touchend', scheduleCheck);
    };
  }, [isReadOnlyMode]);

  const snapToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el || el.clientHeight === 0) return;
    el.scrollTop = el.scrollHeight;
  }, []);

  // Track if user is reading previous messages so we don't yank their view
  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el || el.clientHeight === 0) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    const distanceFromBottom = scrollHeight - scrollTop - clientHeight;
    const isNear = distanceFromBottom < 120;
    isNearBottomRef.current = isNear;
    setShowScrollBottom(!isNear);
    if (isNear) {
      setHasNewWhileScrolled(false);
    }
  };

  // Always reset to bottom when entering a session or becoming visible (e.g. mobile inbox -> dialog)
  useLayoutEffect(() => {
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
    setHasNewWhileScrolled(false);

    snapToBottom();
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      snapToBottom();
      raf2 = requestAnimationFrame(() => {
        snapToBottom();
      });
    });

    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [conversation?.id, project?.id, scrollTrigger, snapToBottom]);

  // Smooth jitter-free auto scroll to bottom when new messages arrive and user is near bottom
  useEffect(() => {
    if (!scrollRef.current) return;

    if (isNearBottomRef.current) {
      const raf = requestAnimationFrame(() => {
        if (isNearBottomRef.current) {
          snapToBottom();
        }
      });
      return () => cancelAnimationFrame(raf);
    } else if (isRunning) {
      setHasNewWhileScrolled(true);
    }
  }, [conversation?.messages, isRunning, securityError, snapToBottom]);

  // Keep pinned to bottom when async content (images, markdown, code blocks) expands layout right after entering
  const hasMessages = Boolean(conversation?.messages?.length);
  useEffect(() => {
    const contentEl = messagesContentRef.current;
    if (!contentEl || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      if (isNearBottomRef.current) {
        snapToBottom();
      }
    });
    observer.observe(contentEl);
    return () => observer.disconnect();
  }, [conversation?.id, scrollTrigger, hasMessages, snapToBottom]);

  const scrollToBottom = () => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
      isNearBottomRef.current = true;
      setShowScrollBottom(false);
      setHasNewWhileScrolled(false);
    }
  };

  const activeEngineObj = availableEngines.find((e) => e.id === selectedEngine) || availableEngines[0];
  const activeModelObj =
    activeEngineObj?.models.find((m) => m.id === selectedModel) ||
    activeEngineObj?.models.find((m) => m.default) ||
    activeEngineObj?.models[0];
  const activeModelDisplayName = activeModelObj?.name || (selectedModel === 'auto' ? 'Auto' : selectedModel);

  const isChat = isChatMode || !!project?.isSystemChat;
  const messages = conversation?.messages || [];

  const activeMsg = useMemo(() => {
    if (!isRunning) return null;
    return (
      (activeAssistantMessageId
        ? messages.find((m) => m.id === activeAssistantMessageId)
        : null) ||
      [...messages].reverse().find((m) => m.role === 'assistant' && m.status === 'streaming') ||
      null
    );
  }, [isRunning, activeAssistantMessageId, messages]);

  const activePlan = useMemo(() => {
    if (!isRunning || !activeMsg) return null;
    return extractAgentPlan(activeMsg.steps);
  }, [isRunning, activeMsg]);

  const [rejectedQuestionMsgIds, setRejectedQuestionMsgIds] = useState<Set<string>>(() => new Set());
  const verifiedQuestionMsgIdsRef = useRef<Set<string>>(new Set());

  const rawQuestionDock = useMemo(() => {
    if (isRunning || messages.length === 0) return null;
    const lastMsg = messages[messages.length - 1];
    if (!lastMsg || lastMsg.role !== 'assistant' || lastMsg.status === 'streaming') return null;
    const extracted = extractInteractiveQuestions(lastMsg.content || '', lastMsg.steps);
    if (!extracted.length) return null;
    const rawLabel = lastMsg.model || (lastMsg.engine === 'claude' ? 'Claude' : lastMsg.engine === 'openai' ? 'OpenAI' : 'Агент');
    const cleanLabel = String(rawLabel).replace(/\s*\((?:Low|Medium|High|XHigh|Max)\)\s*$/i, '').trim() || 'Агент';
    return {
      messageId: lastMsg.id,
      rawContent: lastMsg.content || '',
      agentLabel: cleanLabel,
      projectId: project?.id || null,
      conversationId: conversation?.id || null,
      questions: extracted
    };
  }, [isRunning, messages, project?.id, conversation?.id]);

  // Stage-2 Re-ranking: verify borderline choice-block cards that have no explicit '?'
  useEffect(() => {
    if (!rawQuestionDock) return;
    const msgId = rawQuestionDock.messageId;
    if (verifiedQuestionMsgIdsRef.current.has(msgId)) return;
    const firstQ = rawQuestionDock.questions[0];
    const isBorderlineChoiceBlock =
      rawQuestionDock.questions.length === 1 &&
      firstQ?.sourceBranch === 'choice-block' &&
      !String(firstQ.prompt || '').includes('?') &&
      !rawQuestionDock.rawContent.slice(-260).includes('?');

    if (!isBorderlineChoiceBlock) return;
    verifiedQuestionMsgIdsRef.current.add(msgId);

    let cancelled = false;
    verifyQuestionCardApi({
      messageId: msgId,
      text: rawQuestionDock.rawContent.slice(-1400),
      extractedPrompt: firstQ.prompt || '',
      options: (firstQ.options || []).map((o) => o.title || o.cleanText || o.raw)
    }).then((res) => {
      if (!cancelled && res && res.isQuestion === false) {
        setRejectedQuestionMsgIds((prev) => {
          const next = new Set(prev);
          next.add(msgId);
          return next;
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [rawQuestionDock]);

  const activeQuestionDock = useMemo(() => {
    if (!rawQuestionDock) return null;
    if (rejectedQuestionMsgIds.has(rawQuestionDock.messageId)) return null;
    return rawQuestionDock;
  }, [rawQuestionDock, rejectedQuestionMsgIds]);

  const sessionContext = useMemo(
    () => computeSessionContext(conversation, selectedEngine, selectedModel, isChat),
    [conversation, selectedEngine, selectedModel, isChat]
  );

  if (!project) {
    return (
      <div className="flex-1 flex flex-col h-full min-h-0 bg-zinc-50 dark:bg-zinc-950 overflow-y-auto">
        {/* Top Header */}
        <header className="h-14 border-b border-zinc-200 dark:border-zinc-800 bg-white/95 dark:bg-zinc-950/95 px-3 sm:px-4 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <button
              onClick={onOpenMobile}
              data-testid="open-mobile-menu-btn"
              className="p-2 -ml-1 rounded-xl text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer md:hidden"
              title="Открыть меню проектов"
              aria-label="Открыть список проектов"
            >
              <Menu className="w-5 h-5" />
            </button>
            <BrandOrbitalLogo variant="badge" size="sm" />
            <span className="font-semibold text-xs text-zinc-800 dark:text-zinc-200 font-mono">AgentNexus Studio</span>
          </div>
          {onOpenChatMode ? (
            <button
              type="button"
              onClick={onOpenChatMode}
              data-testid="empty-state-chat-btn"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/30 text-indigo-700 dark:text-indigo-300 text-xs font-medium transition cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
              <span>AI Чат</span>
            </button>
          ) : (
            <span className="text-[11px] font-mono text-zinc-400">Проект не выбран</span>
          )}
        </header>

        {/* Hero Card & Project Grid */}
        <div className="flex-1 flex flex-col items-center justify-center p-4 sm:p-10 max-w-4xl mx-auto w-full text-center">
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800/60 flex items-center justify-center text-indigo-600 dark:text-indigo-400 mb-4 sm:mb-5 shadow-lg shadow-indigo-500/10">
            <FolderGit2 className="w-7 h-7 sm:w-8 sm:h-8" />
          </div>

          <h1 className="text-xl sm:text-3xl font-bold text-zinc-900 dark:text-zinc-100 mb-2 font-mono" data-testid="empty-project-heading">
            Выберите проект
          </h1>
          <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 max-w-lg mb-6 sm:mb-8 font-sans">
            Выберите проект из списка или откройте свободный AI Чат, чтобы начать работу с выбранной моделью.
          </p>

          {/* Quick Select Projects Grid */}
          {projects && projects.length > 0 && (
            <div className="w-full max-w-2xl grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3 text-left">
              {projects.map((p) => (
                <button
                  key={p.id}
                  onClick={() => onSelectProject?.(p.id)}
                  data-testid={`select-project-${p.id}`}
                  className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-indigo-400 dark:hover:border-indigo-500/50 hover:shadow-md transition-all group cursor-pointer flex flex-col justify-between active:scale-[0.99]"
                >
                  <div className="flex items-start gap-2.5 mb-2">
                    <div className="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-zinc-500 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 shrink-0 mt-0.5">
                      <FolderGit2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-zinc-900 dark:text-zinc-100 text-xs truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400">
                        {p.name}
                      </div>
                      <div className="text-[10px] text-zinc-400 font-mono truncate">
                        {p.path}
                      </div>
                    </div>
                  </div>

                  {p.gitBranch && (
                    <div className="flex items-center gap-1 text-[10px] text-zinc-500 font-mono">
                      <GitBranch className="w-3 h-3 text-zinc-400" />
                      <span className="truncate">{p.gitBranch}</span>
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Derive live running activity for the sticky status bar strictly above the prompt input
  const runningStatus: RunningStatusInfo | null = (() => {
    if (!isRunning) return null;

    const steps = activeMsg?.steps || [];
    const activeStep = [...steps].reverse().find((s) => s.status === 'active');
    const rawContent = activeMsg?.content || '';
    const hasThinking = /<(?:thought|thinking)>/i.test(rawContent);
    const cleanText = rawContent
      .replace(/<(?:thought|thinking)>[\s\S]*?(?:<\/(?:thought|thinking)>|$)/gi, '')
      .trim();

    let label = 'Агент выполняет задачу...';
    let detail: string | undefined;

    if (activeStep) {
      if (activeStep.toolName === 'update_steps' || activeStep.toolName === 'TodoWrite' || activeStep.toolName === 'todo_write') {
        label = 'Обновляет план...';
      } else {
        label = `Выполняет: ${activeStep.toolName || 'действие'}`;
      }
      const params = activeStep.toolParams;
      if (params && typeof params === 'object') {
        const hint =
          params.toolSummary ||
          params.CommandLine ||
          params.command ||
          params.Path ||
          params.path ||
          params.file_path ||
          params.query ||
          '';
        if (typeof hint === 'string' && hint.trim()) {
          detail = hint.trim().slice(0, 120);
        }
      }
      if (!detail && activePlan?.activeStep?.title) {
        detail = activePlan.activeStep.title;
      }
    } else if (cleanText.length > 0) {
      label = 'Генерирует ответ...';
    } else if (hasThinking) {
      label = 'Размышляет над задачей...';
    } else if (activePlan?.activeStep?.title) {
      detail = activePlan.activeStep.title;
    }

    const parsedStart =
      typeof activeMsg?.created_at === 'number'
        ? activeMsg.created_at
        : activeMsg?.created_at
        ? new Date(activeMsg.created_at).getTime()
        : null;

    return {
      label,
      detail,
      stepsCount: steps.length,
      startedAt: parsedStart && Number.isFinite(parsedStart) ? parsedStart : null,
      modelLabel: activeMsg?.model || activeModelDisplayName
    };
  })();

  const starterPrompts = [
    {
      title: 'Git статус & Diff',
      description: 'Показать измененные файлы и статус git ветки',
      prompt: 'Проверь git status и покажи текущие изменения в проекте',
      icon: <GitBranch className="w-4 h-4 text-emerald-500" />
    },
    {
      title: 'Запуск тестов',
      description: 'Запустить test suite и исправить ошибки при падении',
      prompt: 'Запусти тесты проекта и исправь ошибки, если они есть',
      icon: <Play className="w-4 h-4 text-amber-500" />
    },
    {
      title: 'Аудит архитектуры',
      description: 'Изучить модули, зависимости и структуру сервисов',
      prompt: 'Изучи архитектуру проекта и опиши ключевые модули и структуру',
      icon: <FileSearch className="w-4 h-4 text-sky-500" />
    },
    {
      title: 'Ревью безопасности',
      description: 'Поиск уязвимостей, секретов и потенциальных багов',
      prompt: 'Проверь код проекта на уязвимости, хардкод секретов и потенциальные баги',
      icon: <CheckCircle2 className="w-4 h-4 text-purple-500" />
    }
  ];

  const chatStarterPrompts = [
    {
      title: '⚡ Быстрый ответ и идеи',
      description: 'Мгновенный ответ на вопрос, брейншторминг или черновик текста',
      prompt: 'Помоги структурировать идеи и составь краткий план действий по моей задаче',
      icon: <Sparkles className="w-4 h-4 text-indigo-500" />
    },
    {
      title: '🧠 Глубокий анализ',
      description: 'Проработка архитектуры, алгоритмов и многошаговых решений',
      prompt: 'Спроектируй надежную архитектуру распределенной очереди сообщений с защитой от дубликатов (idempotency)',
      icon: <FileSearch className="w-4 h-4 text-emerald-500" />
    },
    {
      title: '💡 Оптимизация и алгоритмы',
      description: 'Советы по ускорению работы, чистоте кода и снижению задержек',
      prompt: 'Какие паттерны и практики позволяют снизить задержку стриминга в real-time веб-приложениях?',
      icon: <Play className="w-4 h-4 text-amber-500" />
    },
    {
      title: '📝 Спецификация и документация',
      description: 'Создание понятных руководств, API-спецификаций и README',
      prompt: 'Составь понятную структуру документации для REST и WebSocket API сервиса',
      icon: <CheckCircle2 className="w-4 h-4 text-purple-500" />
    }
  ];

  const activeStarters = isChat ? chatStarterPrompts : starterPrompts;

  return (
    <div className="flex-1 flex flex-col h-full min-h-0 bg-white dark:bg-[#090a10] min-w-0 transition-colors duration-200 overflow-hidden relative">
      {/* Sub-Header: Shown ONLY in Projects mode (AI Chat uses the clean single TopBar without duplicate headers!) */}
      {!isChat && (
      <header
        data-testid="project-chat-header"
        className="h-12 border-b border-zinc-200/80 dark:border-white/10 bg-white/95 dark:bg-[#090a10]/95 backdrop-blur px-2.5 sm:px-5 flex items-center justify-between shrink-0 z-20 sticky top-0 gap-1.5 sm:gap-2.5 overflow-hidden"
      >
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-hidden text-[13px]">
          {/* Mobile Back to Sessions Inbox button (matches Screenshot 2) */}
          {onBackToSessions && (
            <button
              type="button"
              data-testid="mobile-back-to-sessions-btn"
              onClick={onBackToSessions}
              className="md:hidden p-1.5 -ml-1 rounded-xl text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer shrink-0"
              title="Назад к списку сессий"
              aria-label="Назад к сессиям"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          {/* Project / Chat pill */}
          <span
            data-testid="header-project-title"
            className="inline-flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-zinc-100 min-w-0 flex-1 sm:flex-initial sm:shrink-0 overflow-hidden"
            title={isChat ? 'Свободный AI Чат' : project.path}
          >
            {isChat ? (
              <Sparkles className="w-4 h-4 text-indigo-500 shrink-0" />
            ) : (
              <FolderGit2 className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0 hidden xs:block sm:block" />
            )}
            <span className="truncate block min-w-0 sm:max-w-[210px]">
              {isChat ? 'AI Чат' : project.name}
            </span>
          </span>

          {/* Branch or Model badge */}
          {isChat ? (
            <span
              data-testid="chat-mode-model-badge"
              className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 font-mono text-[11.5px] shrink-0 max-w-[180px] truncate"
            >
              {activeModelDisplayName}
            </span>
          ) : (
            <>
              {project.gitBranch && (
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800/80 text-zinc-600 dark:text-zinc-400 font-mono text-[11.5px] shrink-0 max-w-[140px]">
                  <GitBranch className="w-3 h-3 shrink-0" />
                  <span className="truncate">{project.gitBranch}</span>
                </span>
              )}
              {conversation?.worktree_branch && (
                <span
                  data-testid="worktree-header-badge"
                  title={`Изолированный Git Worktree: ${conversation.worktree_branch}`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-mono text-[11.5px] shrink-0 max-w-[160px]"
                >
                  <GitBranch className="w-3 h-3 shrink-0" />
                  <span className="truncate">wt: {conversation.worktree_branch}</span>
                </span>
              )}
            </>
          )}

          {/* Conversation title breadcrumb */}
          {conversation?.title && (
            <>
              <span className="text-zinc-300 dark:text-zinc-700 hidden md:inline">/</span>
              <span className="text-zinc-600 dark:text-zinc-300 truncate hidden md:inline font-medium">
                {conversation.title}
              </span>
            </>
          )}
        </div>

        {/* Right: Minimal ghost workspace actions */}
        <div className="flex items-center gap-1 shrink-0">
          {!isChat && conversation?.worktree_branch && onMergeWorktree && (
            <button
              type="button"
              data-testid="merge-worktree-btn"
              disabled={isMerging || isRunning}
              onClick={async () => {
                if (!confirm(`Слить ветку "${conversation.worktree_branch}" в основную ветку проекта?`)) return;
                setIsMerging(true);
                try {
                  await onMergeWorktree();
                  setWorktreeNotice('Ветка успешно слита в основную!');
                  setTimeout(() => setWorktreeNotice(null), 4000);
                } catch (err: any) {
                  alert(err.message || 'Ошибка слияния');
                } finally {
                  setIsMerging(false);
                }
              }}
              className="flex items-center gap-1 p-1.5 sm:px-2 sm:py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 border border-emerald-300 dark:border-emerald-800 text-xs font-semibold text-emerald-700 dark:text-emerald-300 transition cursor-pointer disabled:opacity-50 shrink-0"
              title="Слить изменения из этого Worktree в основную ветку"
            >
              <GitMerge className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="hidden md:inline">{isMerging ? 'Слияние...' : 'Слить в main'}</span>
            </button>
          )}

          {!isChat && conversation?.worktree_branch && onDiscardWorktree && (
            <button
              type="button"
              data-testid="discard-worktree-btn"
              disabled={isDiscarding || isRunning}
              onClick={async () => {
                if (!confirm(`Удалить изолированный Worktree "${conversation.worktree_branch}"? Все незакоммиченные изменения будут удалены!`)) return;
                setIsDiscarding(true);
                try {
                  await onDiscardWorktree();
                  setWorktreeNotice('Изолированная ветка удалена.');
                  setTimeout(() => setWorktreeNotice(null), 4000);
                } catch (err: any) {
                  alert(err.message || 'Ошибка удаления worktree');
                } finally {
                  setIsDiscarding(false);
                }
              }}
              className="flex items-center gap-1 p-1.5 sm:px-1.5 sm:py-1 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs text-rose-600 dark:text-rose-400 transition cursor-pointer disabled:opacity-50 shrink-0"
              title="Удалить изолированный Worktree"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden lg:inline">{isDiscarding ? 'Удаление...' : 'Удалить'}</span>
            </button>
          )}

          {!isChat && (onOpenProjectFiles || onToggleTerminal || onTogglePreview) && (
            <div className="flex items-center gap-0.5 p-0.5 rounded-xl bg-zinc-100/80 dark:bg-zinc-900/80 border border-zinc-200/70 dark:border-white/5 shrink-0">
              {onOpenProjectFiles && (
                <button
                  type="button"
                  data-testid="open-files-btn"
                  onClick={onOpenProjectFiles}
                  className="flex items-center justify-center gap-1.5 p-1.5 sm:px-2 sm:py-1 rounded-lg hover:bg-white dark:hover:bg-zinc-800 text-xs font-medium text-zinc-600 dark:text-zinc-300 transition cursor-pointer shrink-0 active:scale-95"
                  title="Файлы проекта и Git Diff"
                  aria-label="Файлы и Git"
                >
                  <Files className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-indigo-500" />
                  <span className="hidden lg:inline">Файлы</span>
                </button>
              )}

              {onToggleTerminal && (
                <button
                  type="button"
                  data-testid="toggle-terminal-btn"
                  onClick={onToggleTerminal}
                  className={`flex items-center justify-center gap-1.5 p-1.5 sm:px-2 sm:py-1 rounded-lg text-xs font-medium transition cursor-pointer shrink-0 active:scale-95 ${
                    isTerminalOpen
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-2xs'
                      : 'hover:bg-white dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                  }`}
                  title="Встроенный терминал PTY (Ctrl+`)"
                  aria-label="Терминал"
                >
                  <Terminal className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${isTerminalOpen ? 'text-white' : 'text-emerald-500'}`} />
                  <span className="hidden lg:inline">Терминал</span>
                </button>
              )}

              {onTogglePreview && (
                <button
                  type="button"
                  data-testid="toggle-preview-btn"
                  onClick={onTogglePreview}
                  className={`flex items-center justify-center gap-1.5 p-1.5 sm:px-2 sm:py-1 rounded-lg text-xs font-medium transition cursor-pointer shrink-0 active:scale-95 ${
                    isPreviewOpen
                      ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-2xs'
                      : 'hover:bg-white dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                  }`}
                  title="Live Preview веб-приложения (Alt+P)"
                  aria-label="Предпросмотр"
                >
                  <Globe className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${isPreviewOpen ? 'text-white' : 'text-blue-500'}`} />
                  <span className="hidden lg:inline">Превью</span>
                </button>
              )}

              {onOpenPm2Logs && (
                <button
                  type="button"
                  data-testid="open-pm2-logs-btn"
                  onClick={onOpenPm2Logs}
                  className="flex items-center justify-center gap-1.5 p-1.5 sm:px-2 sm:py-1 rounded-lg hover:bg-white dark:hover:bg-zinc-800 text-xs font-medium text-zinc-600 dark:text-zinc-300 transition cursor-pointer shrink-0 active:scale-95"
                  title="Логи и процессы PM2 проекта"
                  aria-label="Логи PM2"
                >
                  <ScrollText className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-amber-500" />
                  <span className="hidden xl:inline">Логи</span>
                </button>
              )}
            </div>
          )}

          {conversation?.id && (
            <a
              href={buildConversationExportUrl(conversation.id)}
              download
              data-testid="export-conversation-btn"
              className="flex items-center justify-center p-1.5 rounded-lg text-zinc-500 hover:text-indigo-600 dark:text-zinc-400 dark:hover:text-indigo-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition cursor-pointer shrink-0 active:scale-95"
              title="Экспортировать диалог в Markdown (.md)"
              aria-label="Экспорт диалога в Markdown"
            >
              <Download className="w-4 h-4" />
            </a>
          )}

          {onNewConversation && (
            <button
              type="button"
              data-testid="header-new-chat-btn"
              onClick={onNewConversation}
              className="flex items-center justify-center p-1.5 rounded-lg text-zinc-500 hover:text-indigo-600 dark:text-zinc-400 dark:hover:text-indigo-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition cursor-pointer shrink-0 active:scale-95"
              title="Начать новый диалог (Ctrl+N)"
              aria-label="Новый диалог"
            >
              <MessageSquarePlus className="w-4 h-4" />
            </button>
          )}

          {isRunning && (
            <div className="hidden sm:flex items-center gap-1.5 shrink-0">
              <button
                onClick={onStop}
                className="flex items-center gap-1.5 p-2 sm:px-2.5 sm:py-1 rounded-xl sm:rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium transition shadow-sm cursor-pointer"
                title="Прервать выполнение"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin sm:hidden" />
                <Square className="w-3 h-3 fill-current hidden sm:inline" />
                <span className="hidden sm:inline">Прервать</span>
              </button>
            </div>
          )}
        </div>
      </header>
      )}

      {/* Worktree Action Feedback Banner */}
      {worktreeNotice && (
        <div className="px-3 sm:px-6 py-2 bg-emerald-500 text-white text-xs font-mono flex items-center justify-between shrink-0 shadow-inner">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{worktreeNotice}</span>
          </div>
          <button
            onClick={() => setWorktreeNotice(null)}
            className="p-1 hover:bg-emerald-600 rounded transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Messages Scroll Area - Scrollable middle */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        data-testid="messages-scroll-area"
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-3 sm:p-6 space-y-4 overscroll-contain relative"
      >
        {/* Security Warning Banner if Blocked */}
        {securityError && (
          <div className="max-w-4xl mx-auto p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/40 text-rose-800 dark:text-rose-200 text-xs flex items-start justify-between gap-3 shadow-sm">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold text-rose-800 dark:text-rose-300">
                  Система безопасности заблокировала запрос
                </div>
                <div className="text-rose-700 dark:text-rose-300/80 leading-relaxed font-mono text-[11px]">
                  {securityError}
                </div>
              </div>
            </div>
            {onDismissSecurityError && (
              <button
                onClick={onDismissSecurityError}
                className="text-rose-500 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-200 transition p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-900/40 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {isLoadingConversation && messages.length === 0 ? (
          <div
            data-testid="chat-messages-skeleton"
            className="max-w-3xl mx-auto w-full space-y-5 py-6 px-2 animate-in fade-in duration-150"
          >
            <div className="flex justify-end">
              <div className="w-2/3 sm:w-1/2 rounded-2xl bg-indigo-50/80 dark:bg-indigo-500/10 border border-indigo-100 dark:border-indigo-500/20 p-4 space-y-2 animate-pulse">
                <div className="h-3.5 rounded bg-indigo-200/70 dark:bg-indigo-400/20 w-4/5" />
                <div className="h-3.5 rounded bg-indigo-200/50 dark:bg-indigo-400/15 w-3/5" />
              </div>
            </div>
            <div className="space-y-2.5 animate-pulse">
              <div className="h-4 rounded bg-zinc-200/90 dark:bg-zinc-800/90 w-32" />
              <div className="h-3.5 rounded bg-zinc-200/80 dark:bg-zinc-800/80 w-full" />
              <div className="h-3.5 rounded bg-zinc-200/70 dark:bg-zinc-800/70 w-11/12" />
              <div className="h-3.5 rounded bg-zinc-200/60 dark:bg-zinc-800/60 w-3/4" />
            </div>
            <div className="flex justify-center pt-2">
              <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800/80 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                <BrandOrbitalLogo variant="loader" size="xs" animated />
                <span>Загрузка диалога...</span>
              </span>
            </div>
          </div>
        ) : messages.length === 0 ? (
          <div className="max-w-2xl mx-auto my-10 sm:my-14 text-center space-y-4 px-2">
            <div className="flex items-center justify-center mx-auto">
              <BrandOrbitalLogo variant="hero" size="lg" animated />
            </div>
            <h3 className="text-xl sm:text-2xl font-semibold text-zinc-900 dark:text-zinc-100 tracking-[-0.01em]" data-testid="chat-welcome-title">
              {isChat ? 'Чем могу помочь?' : `Рабочее пространство проекта ${project.name}`}
            </h3>
            <p className="text-sm text-zinc-500 dark:text-zinc-400 leading-relaxed max-w-md mx-auto">
              {isChat
                ? `Модель: ${activeModelDisplayName}. Задайте вопрос или прикрепите файлы.`
                : 'Задайте мульти-агентам задачу: выберите быстрый сценарий ниже или введите собственный промпт.'}
            </p>

            {/* Smart Starter Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left pt-3 max-w-xl mx-auto">
              {activeStarters.map((card, i) => (
                <button
                  key={i}
                  type="button"
                  data-testid={`starter-prompt-card-${i}`}
                  onClick={() => !isRunning && onSendPrompt(card.prompt)}
                  disabled={isRunning}
                  className="p-3.5 bg-white dark:bg-[#111420] hover:bg-zinc-50/90 dark:hover:bg-[#161a2a] border border-zinc-200/90 dark:border-white/10 hover:border-indigo-400 dark:hover:border-indigo-500/50 rounded-2xl text-sm transition-all group cursor-pointer shadow-xs hover:shadow-md hover:-translate-y-0.5 text-left flex items-start gap-3 active:scale-[0.99] disabled:opacity-50 disabled:pointer-events-none"
                >
                  <div className="p-2 rounded-xl bg-zinc-100/90 dark:bg-white/[0.06] border border-zinc-200/60 dark:border-white/[0.06] shrink-0 mt-0.5 group-hover:scale-105 transition-transform">
                    {card.icon}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-zinc-900 dark:text-zinc-100 mb-0.5 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 flex items-center justify-between text-[14px]">
                      <span>{card.title}</span>
                      <span className="text-xs text-indigo-500 opacity-0 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all">→</span>
                    </div>
                    <div className="text-[12.5px] text-zinc-500 dark:text-zinc-400 leading-snug font-sans">
                      {card.description}
                    </div>
                  </div>
                </button>
              ))}
            </div>

            {!isChat && (
              <div className="pt-3 max-w-lg mx-auto space-y-2">
                <div className="text-[11px] text-zinc-400 dark:text-zinc-500 font-mono truncate">
                  Директория: <code className="text-indigo-600 dark:text-indigo-400 font-semibold">{project.path}</code>
                </div>
                <div className="hidden sm:flex items-center justify-center gap-3 text-[11px] text-zinc-400 dark:text-zinc-500">
                  <span className="inline-flex items-center gap-1"><kbd className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 font-mono text-[10px]">Ctrl+K</kbd> поиск</span>
                  <span className="inline-flex items-center gap-1"><kbd className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 font-mono text-[10px]">Ctrl+N</kbd> новый диалог</span>
                  <span className="inline-flex items-center gap-1"><kbd className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 font-mono text-[10px]">Ctrl+`</kbd> терминал</span>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div
            ref={messagesContentRef}
            className={`max-w-3xl mx-auto w-full space-y-2 min-w-0 relative transition-opacity duration-150 ${
              isLoadingConversation ? 'opacity-60' : 'opacity-100'
            }`}
            data-testid="messages-column"
          >
            {isLoadingConversation && (
              <div
                data-testid="chat-switching-loader"
                className="sticky top-2 z-20 flex justify-center pointer-events-none"
              >
                <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/95 dark:bg-zinc-900/95 border border-indigo-200/80 dark:border-indigo-500/30 shadow-md text-xs font-medium text-indigo-700 dark:text-indigo-300 backdrop-blur-xs">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>Загрузка диалога...</span>
                </span>
              </div>
            )}
            {messages.map((msg, index) => {
              const subsequentMessages = messages.slice(index + 1);
              const isHistoric = subsequentMessages.length > 0;
              let prevUserPrompt = '';
              if (msg.role === 'assistant') {
                for (let j = index - 1; j >= 0; j -= 1) {
                  if (messages[j].role === 'user' && messages[j].content) {
                    prevUserPrompt = messages[j].content;
                    break;
                  }
                }
              }
              return (
                <MessageCard
                  key={msg.id}
                  message={msg}
                  isStreaming={isRunning && msg.id === activeAssistantMessageId}
                  disabled={isRunning}
                  isHistoric={isHistoric}
                  projects={projects}
                  currentProjectId={project?.id || null}
                  conversationId={conversation?.id || null}
                  onSwitchProject={onSelectProject}
                  onContinueInCurrentProject={
                    !isRunning && !isReadOnlyMode && !isHistoric
                      ? () =>
                          onSendPrompt(
                            'Продолжай выполнение в текущем проекте.',
                            undefined,
                            undefined,
                            undefined,
                            undefined,
                            null,
                            { forceCurrentProject: true }
                          )
                      : undefined
                  }
                  onOpenAccounts={onOpenAdminAccounts}
                  onRetry={
                    prevUserPrompt && !isRunning && !isReadOnlyMode
                      ? () => onSendPrompt(prevUserPrompt)
                      : undefined
                  }
                  suppressInteractiveQuestions={activeQuestionDock?.messageId === msg.id}
                  onQuote={!isReadOnlyMode ? handleAddQuote : undefined}
                  onSelectOption={(optionText) => {
                    if (!isRunning) {
                      onSendPrompt(optionText);
                    }
                  }}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Input area - Fixed / Sticky Bottom with smooth top fade & Scroll-to-Bottom button */}
      <div className="shrink-0 sticky bottom-0 z-30 w-full min-w-0 relative bg-white dark:bg-[#090a10]">
        <div
          data-testid="chat-bottom-fade"
          className={`pointer-events-none absolute inset-x-0 transition-opacity duration-200 ${
            showScrollBottom
              ? '-top-14 h-14 bg-gradient-to-t from-white via-white/85 to-transparent dark:from-[#090a10] dark:via-[#090a10]/85 dark:to-transparent opacity-100'
              : '-top-4 h-4 bg-gradient-to-t from-white to-transparent dark:from-[#090a10] dark:to-transparent opacity-100'
          }`}
          aria-hidden="true"
        />
        {showScrollBottom && (
          <div className="pointer-events-none absolute -top-10 inset-x-0 z-40 flex justify-center">
            <button
              type="button"
              onClick={scrollToBottom}
              data-testid="scroll-bottom-btn"
              className="pointer-events-auto relative flex items-center justify-center w-8 h-8 rounded-full bg-white dark:bg-[#161925] text-zinc-600 dark:text-zinc-200 border border-zinc-200/95 dark:border-white/15 shadow-[0_2px_10px_rgba(15,23,42,0.12)] dark:shadow-[0_4px_14px_rgba(0,0,0,0.45)] hover:text-zinc-900 dark:hover:text-white hover:border-zinc-300 dark:hover:border-white/25 hover:shadow-[0_4px_14px_rgba(15,23,42,0.16)] active:scale-95 transition-all cursor-pointer animate-in fade-in zoom-in-95 duration-150"
              title="Прокрутить к последнему сообщению"
              aria-label="Прокрутить вниз"
            >
              <ArrowDown className="w-4 h-4 stroke-[2]" />
              {hasNewWhileScrolled && (
                <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-indigo-500 ring-2 ring-white dark:ring-[#161925]" />
              )}
            </button>
          </div>
        )}
        {!isChat && (
          <GitChangesBar
            projectPath={conversation?.worktree_path || project?.path}
            isRunning={isRunning}
            isReadOnlyMode={isReadOnlyMode}
          />
        )}
        <PromptInput
          onSend={onSendPrompt}
          onStop={onStop}
          onNewConversation={onNewConversation}
          sessionContext={sessionContext}
          isRunning={isRunning}
          runningStatus={runningStatus}
          activePlan={activePlan}
          activeQuestionDock={activeQuestionDock}
          onAnswerQuestion={(answerText) => {
            if (!isRunning) {
              onSendPrompt(answerText);
            }
          }}
          isChatMode={isChat}
          isReadOnlyMode={isReadOnlyMode}
          projectName={!isChat ? project?.name : undefined}
          projectPath={!isChat ? project?.path : undefined}
          projects={!isChat ? projects : []}
          selectedProjectId={!isChat ? project?.id : null}
          onSelectProject={!isChat ? onSelectProject : undefined}
          restoredDraft={restoredDraft}
          queuedTurns={queuedTurns}
          onRemoveQueuedTurn={onRemoveQueuedTurn}
          onEditQueuedTurn={onEditQueuedTurn}
          onMoveQueuedTurn={onMoveQueuedTurn}
          onClearQueue={onClearQueue}
          onRunNextQueuedTurn={onRunNextQueuedTurn}
          composerNotice={composerNotice}
          onDismissComposerNotice={onDismissComposerNotice}
          availableEngines={availableEngines}
          engine={selectedEngine}
          model={selectedModel}
          plannerModel={selectedPlannerModel}
          executorModel={selectedExecutorModel}
          mode={selectedMode}
          effort={selectedEffort}
          onEngineChange={onEngineChange}
          onModelChange={onModelChange}
          onPlannerModelChange={onPlannerModelChange}
          onExecutorModelChange={onExecutorModelChange}
          onModeChange={onModeChange}
          onEffortChange={onEffortChange}
          onRefreshEngines={onRefreshEngines}
          isRefreshingEngines={isRefreshingEngines}
          quotes={quotes}
          onUpdateQuoteComment={handleUpdateQuoteComment}
          onRemoveQuote={handleRemoveQuote}
          onClearQuotes={handleClearQuotes}
          focusSignal={focusComposerSignal}
          syncedDraft={syncedDraft}
          onDraftTextChange={handleDraftTextChange}
          onDraftAttachmentsChange={handleDraftAttachmentsChange}
          onClearDraftImmediate={handleClearDraftImmediate}
        />
      </div>

      {/* Floating Selection Quote Popover */}
      {selectionPopover && !isReadOnlyMode && (
        <button
          type="button"
          data-testid="floating-quote-btn"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            handleAddQuote(selectionPopover.text, selectionPopover.author, selectionPopover.messageId);
          }}
          style={{
            left: `${selectionPopover.x}px`,
            top: `${selectionPopover.y}px`,
          }}
          className="fixed z-50 -translate-x-1/2 -translate-y-full inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 text-xs font-semibold shadow-xl border border-white/15 dark:border-zinc-200 hover:scale-105 active:scale-95 transition cursor-pointer animate-in fade-in zoom-in-95 duration-100"
          title="Добавить выделенный фрагмент в цитаты"
        >
          <Quote className="w-3.5 h-3.5 text-sky-400 dark:text-indigo-600 shrink-0" />
          <span>Цитировать</span>
        </button>
      )}
    </div>
  );
};
