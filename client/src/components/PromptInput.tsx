import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import {
  ArrowUp,
  Square,
  SlidersHorizontal,
  Bot,
  Sparkles,
  Cpu,
  X,
  Paperclip,
  Upload,
  FileText,
  FileCode,
  Image,
  Loader2,
  RotateCw,
  Check,
  KeyRound,
  Eye,
  EyeOff,
  ShieldCheck,
  FolderGit2,
  ChevronDown,
  ListOrdered,
  Play,
  Pencil,
  Trash2,
  ChevronUp,
  CheckCircle2,
  AlertCircle,
  Info,
  Plus,
  Minimize2,
  Maximize2,
  Quote,
  Camera,
  FileUp,
  Scan
} from 'lucide-react';
import { AIEngine, Project, QueuedTurn, SecretPayload, DraftAttachmentMeta } from '../types.ts';
import { uploadChatFiles } from '../services/api.ts';
import { AgentPlan } from '../services/agentPlan.ts';
import { AgentPlanCard } from './AgentPlanCard.tsx';
import { ExtractedQuestion } from '../services/interactiveQuestions.ts';
import { InteractiveQuestionsCard } from './InteractiveQuestionsCard.tsx';
import { SessionContextInfo, formatTokensRu } from '../services/sessionContext.ts';
import { getActiveJokes, loadServerJokes, pickNextJokeIndex } from '../services/agentHumor.ts';
import { BrandOrbitalLogo } from './BrandOrbitalLogo.tsx';
import { AgentStatusWaveBg } from './AgentStatusWaveBg.tsx';
import { BottomSheet } from './BottomSheet.tsx';
import { AtMentionPopup, SlashTemplatesPopup, VoiceInputButton } from './ComposerPopovers.tsx';
import { QuotedSnippet, formatQuotedPrompt } from '../services/messageQuotes.ts';

interface LocalAttachment {
  id: string;
  name: string;
  size: number;
  type: string;
  base64: string;
  uploadedUrl?: string;
  serverPath?: string;
  isText?: boolean;
  preview?: string | null;
}

export interface RunningStatusInfo {
  label: string;
  detail?: string;
  stepsCount?: number;
  startedAt?: number | null;
  modelLabel?: string;
}

export interface ComposerNoticeInfo {
  id: number;
  type: 'info' | 'success' | 'error';
  text: string;
}

interface PromptInputProps {
  onSend: (
    prompt: string,
    mode?: string,
    effort?: string,
    engine?: string,
    model?: string,
    secret?: SecretPayload | null
  ) => void | Promise<boolean | void>;
  onStop: () => void;
  onNewConversation?: () => void;
  sessionContext?: SessionContextInfo | null;
  isRunning: boolean;
  runningStatus?: RunningStatusInfo | null;
  activePlan?: AgentPlan | null;
  activeQuestionDock?: {
    messageId: string;
    agentLabel: string;
    projectId?: string | null;
    conversationId?: string | null;
    questions: ExtractedQuestion[];
  } | null;
  onAnswerQuestion?: (answerText: string) => void;
  disabled?: boolean;
  isChatMode?: boolean;
  isReadOnlyMode?: boolean;
  projectName?: string;
  projectPath?: string;
  projects?: Project[];
  selectedProjectId?: string | null;
  onSelectProject?: (projectId: string) => void;
  restoredDraft?: { id: number; text: string; mode?: 'replace' | 'append' } | null;
  queuedTurns?: QueuedTurn[];
  onRemoveQueuedTurn?: (itemId: string) => void;
  onEditQueuedTurn?: (item: QueuedTurn) => void;
  onMoveQueuedTurn?: (itemId: string, direction: 'up' | 'down' | 'top') => void;
  onClearQueue?: () => void;
  onRunNextQueuedTurn?: () => void;
  composerNotice?: ComposerNoticeInfo | null;
  onDismissComposerNotice?: () => void;
  availableEngines?: AIEngine[];
  engine?: string;
  model?: string;
  plannerModel?: string;
  executorModel?: string;
  mode?: string;
  effort?: string;
  onEngineChange?: (engineId: string) => void;
  onModelChange?: (modelId: string) => void;
  onPlannerModelChange?: (modelId: string) => void;
  onExecutorModelChange?: (modelId: string) => void;
  onModeChange?: (mode: string) => void;
  onEffortChange?: (effort: string) => void;
  onRefreshEngines?: () => void;
  isRefreshingEngines?: boolean;
  quotes?: QuotedSnippet[];
  onUpdateQuoteComment?: (id: string, comment: string) => void;
  onRemoveQuote?: (id: string) => void;
  onClearQuotes?: () => void;
  focusSignal?: number;
  syncedDraft?: { id: number; text: string; attachments?: DraftAttachmentMeta[] } | null;
  onDraftTextChange?: (text: string) => void;
  onDraftAttachmentsChange?: (attachments: DraftAttachmentMeta[]) => void;
  onClearDraftImmediate?: () => void;
}

function getEngineBrandLabel(engId: string): string {
  switch (engId) {
    case 'openai':
      return 'OpenAI';
    case 'claude':
      return 'Claude Code';
    case 'gemini':
      return 'Gemini';
    default:
      return engId;
  }
}

function getCompactModelLabel(modelName: string, modelId: string, engineId?: string): string {
  if (modelId === 'auto') return 'Auto';
  const cleaned = modelName
    .replace(/^Orchestrator\s*\(/i, 'Orch (')
    .replace(/^Gemini\s+\d+(?:\.\d+)?\s+/i, '')
    .replace(/^Gemini\s+/i, '')
    .replace(/^Claude\s+/i, '')
    .replace(/\s*\(CLI по умолчанию\)/i, '')
    .replace(/\s*\(Medium\)/i, ' · Med')
    .replace(/\s*\(High\)/i, ' · High')
    .replace(/\s*\(Low\)/i, ' · Low')
    .replace(/\s*\(Minimal\)/i, ' · Min')
    .trim();
  const base = cleaned || modelName;
  if (engineId === 'claude') return `Claude Code · ${base}`;
  if (engineId === 'openai') return `OpenAI · ${base}`;
  return base;
}

export const PromptInput: React.FC<PromptInputProps> = ({
  onSend,
  onStop,
  onNewConversation,
  sessionContext = null,
  isRunning,
  runningStatus = null,
  activePlan = null,
  activeQuestionDock = null,
  onAnswerQuestion,
  disabled,
  isChatMode,
  isReadOnlyMode = false,
  projectName,
  projectPath,
  projects = [],
  selectedProjectId = null,
  onSelectProject,
  restoredDraft = null,
  queuedTurns = [],
  onRemoveQueuedTurn,
  onEditQueuedTurn,
  onMoveQueuedTurn,
  onClearQueue,
  onRunNextQueuedTurn,
  composerNotice = null,
  onDismissComposerNotice,
  availableEngines = [],
  engine = 'gemini',
  model = 'auto',
  plannerModel = 'auto',
  executorModel = 'auto',
  mode = 'auto',
  effort = 'high',
  onEngineChange,
  onModelChange,
  onPlannerModelChange,
  onExecutorModelChange,
  onModeChange,
  onEffortChange,
  onRefreshEngines,
  isRefreshingEngines = false,
  quotes = [],
  onUpdateQuoteComment,
  onRemoveQuote,
  onClearQuotes,
  focusSignal = 0,
  syncedDraft = null,
  onDraftTextChange,
  onDraftAttachmentsChange,
  onClearDraftImmediate
}) => {
  const [prompt, setPrompt] = useState('');
  const [showOptions, setShowOptions] = useState(false);
  const [showProjectSwitcher, setShowProjectSwitcher] = useState(false);
  const [showSecretField, setShowSecretField] = useState(false);
  const [secretLabel, setSecretLabel] = useState('');
  const [secretValue, setSecretValue] = useState('');
  const [revealSecret, setRevealSecret] = useState(false);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [attachments, setAttachments] = useState<LocalAttachment[]>([]);
  const attachmentsRef = useRef<LocalAttachment[]>([]);
  attachmentsRef.current = attachments;
  const [isDragOver, setIsDragOver] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isEnqueueing, setIsEnqueueing] = useState(false);
  const [emptyQueueHint, setEmptyQueueHint] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isQueueCollapsed, setIsQueueCollapsed] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [jokesList, setJokesList] = useState<string[]>(() => getActiveJokes());
  const [jokeIndex, setJokeIndex] = useState<number>(() => Math.floor(Math.random() * getActiveJokes().length));
  const [typedJokeText, setTypedJokeText] = useState<string>('');
  const [isJokeTyping, setIsJokeTyping] = useState<boolean>(false);
  const [showContextPopover, setShowContextPopover] = useState(false);
  const [atMentionQuery, setAtMentionQuery] = useState<string | null>(null);
  const [slashPopupOpen, setSlashPopupOpen] = useState(false);
  const [slashFilter, setSlashFilter] = useState('');
  const [showPlusMenu, setShowPlusMenu] = useState(false);
  const [sendOriginalPhoto, setSendOriginalPhoto] = useState(false);
  const [isComposerExpanded, setIsComposerExpanded] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const isVoiceActive = voiceStatus !== 'idle';
  const [previewAttachment, setPreviewAttachment] = useState<{ url: string; name: string; size: number } | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );

  useEffect(() => {
    if (!previewAttachment) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewAttachment(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewAttachment]);

  useEffect(() => {
    const onResize = () => setIsMobileViewport(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const emptyQueueHintTimerRef = useRef<number | null>(null);
  const runningStartedAtRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const contextPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showPlusMenu || isMobileViewport) return;
    const onOutside = (e: MouseEvent) => {
      if (plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
        const target = e.target as HTMLElement | null;
        if (target?.closest?.('[data-testid="composer-plus-sheet"]')) return;
        setShowPlusMenu(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowPlusMenu(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [showPlusMenu, isMobileViewport]);

  useEffect(() => {
    return () => {
      if (emptyQueueHintTimerRef.current) {
        window.clearTimeout(emptyQueueHintTimerRef.current);
      }
    };
  }, []);

  // Live ticking elapsed timer while agent is actively working
  useEffect(() => {
    if (!isRunning) {
      runningStartedAtRef.current = null;
      setElapsedSec(0);
      return;
    }
    const baseStart =
      runningStatus?.startedAt && Number.isFinite(runningStatus.startedAt)
        ? runningStatus.startedAt
        : runningStartedAtRef.current || Date.now();
    runningStartedAtRef.current = baseStart;

    const updateElapsed = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - baseStart) / 1000)));
    };
    updateElapsed();
    const timer = window.setInterval(updateElapsed, 1000);
    return () => window.clearInterval(timer);
  }, [isRunning, runningStatus?.startedAt]);

  // Hydrate jokes collection from server (auto-replenished every 3 days)
  useEffect(() => {
    let active = true;
    loadServerJokes().then((list) => {
      if (active && list.length > 0) {
        setJokesList(list);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Rotate humorous working phrases with smooth typewriter effect and calm ~11s reading pause
  useEffect(() => {
    if (!isRunning || jokesList.length === 0) {
      setTypedJokeText('');
      setIsJokeTyping(false);
      return;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let cancelled = false;
    let timerId: number | null = null;
    let currentIdx = pickNextJokeIndex(jokeIndex, jokesList.length);
    setJokeIndex(currentIdx);

    if (prefersReducedMotion) {
      setTypedJokeText(jokesList[currentIdx % jokesList.length] || '');
      setIsJokeTyping(false);
      timerId = window.setInterval(() => {
        if (cancelled) return;
        currentIdx = pickNextJokeIndex(currentIdx, jokesList.length);
        setJokeIndex(currentIdx);
        setTypedJokeText(jokesList[currentIdx % jokesList.length] || '');
      }, 12500);
      return () => {
        cancelled = true;
        if (timerId !== null) window.clearInterval(timerId);
      };
    }

    let phase: 'typing' | 'holding' | 'erasing' | 'pause' = 'typing';
    let charPos = 0;

    const tick = () => {
      if (cancelled) return;
      const fullPhrase = jokesList[currentIdx % jokesList.length] || '';

      if (phase === 'typing') {
        charPos += 1;
        setTypedJokeText(fullPhrase.slice(0, charPos));
        setIsJokeTyping(true);
        if (charPos >= fullPhrase.length) {
          phase = 'holding';
          // Hide caret shortly after finishing typing so reading is calm and distraction-free
          timerId = window.setTimeout(() => {
            if (!cancelled) setIsJokeTyping(false);
            timerId = window.setTimeout(() => {
              phase = 'erasing';
              tick();
            }, 10500);
          }, 600);
        } else {
          const ch = fullPhrase[charPos - 1];
          const delay = ch === ' ' ? 24 : ch === ',' || ch === '—' || ch === '…' ? 75 : 32;
          timerId = window.setTimeout(tick, delay);
        }
        return;
      }

      if (phase === 'erasing') {
        setIsJokeTyping(true);
        charPos = Math.max(0, charPos - 2);
        setTypedJokeText(fullPhrase.slice(0, charPos));
        if (charPos <= 0) {
          phase = 'pause';
          currentIdx = pickNextJokeIndex(currentIdx, jokesList.length);
          setJokeIndex(currentIdx);
          timerId = window.setTimeout(() => {
            phase = 'typing';
            charPos = 0;
            tick();
          }, 260);
        } else {
          timerId = window.setTimeout(tick, 18);
        }
      }
    };

    setTypedJokeText('');
    setIsJokeTyping(true);
    timerId = window.setTimeout(tick, 120);

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [isRunning, jokesList]);

  // Close session context popover on outside click or Escape (desktop popover only; mobile uses BottomSheet)
  useEffect(() => {
    if (!showContextPopover || isMobileViewport) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (contextPopoverRef.current && !contextPopoverRef.current.contains(e.target as Node)) {
        setShowContextPopover(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowContextPopover(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [showContextPopover, isMobileViewport]);

  const formatElapsed = (totalSeconds: number): string => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };
  const tempDraftRef = useRef<string>('');
  const textareaRef = useRef<HTMLDivElement>(null);
  const secretInputRef = useRef<HTMLInputElement>(null);
  const optionsContainerRef = useRef<HTMLDivElement>(null);
  const projectSwitcherRef = useRef<HTMLDivElement>(null);

  const setEditorPlainText = (text: string) => {
    const el = textareaRef.current;
    if (el) {
      el.textContent = text;
      if (text) {
        try {
          const range = document.createRange();
          range.selectNodeContents(el);
          range.collapse(false);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
        } catch {
          // ignore selection error
        }
      }
    }
    setPrompt(text);
  };

  const serializeEditor = (root: HTMLElement | null): { withSlots: string; plainText: string; presentIds: Set<string> } => {
    const presentIds = new Set<string>();
    if (!root) return { withSlots: '', plainText: '', presentIds };

    const walk = (node: Node, includeSlots: boolean): string => {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.textContent || '';
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const el = node as HTMLElement;
      const attachId = el.getAttribute('data-inline-attachment-id');
      if (attachId) {
        presentIds.add(attachId);
        return includeSlots ? `[[FILE_SLOT:${attachId}]]` : '';
      }
      if (el.tagName === 'BR') return '\n';
      let out = '';
      el.childNodes.forEach((child) => {
        out += walk(child, includeSlots);
      });
      if (el.tagName === 'DIV' || el.tagName === 'P') {
        return (out.startsWith('\n') ? '' : '\n') + out;
      }
      return out;
    };

    const rawSlots = Array.from(root.childNodes).map((n) => walk(n, true)).join('');
    const rawPlain = Array.from(root.childNodes).map((n) => walk(n, false)).join('');
    return {
      withSlots: rawSlots.replace(/\u00a0/g, ' ').replace(/^\n/, ''),
      plainText: rawPlain.replace(/\u00a0/g, ' ').replace(/^\n/, ''),
      presentIds
    };
  };

  const syncEditorState = () => {
    const el = textareaRef.current;
    if (!el) return;
    const { plainText, presentIds } = serializeEditor(el);
    // Clean stray single <br> when empty so placeholder shows cleanly
    if (!plainText && presentIds.size === 0 && el.innerHTML !== '') {
      el.innerHTML = '';
    }
    setPrompt(plainText);
    onDraftTextChange?.(plainText);
    setHistoryIndex(-1);
    setAttachments((prev) => {
      const next = prev.filter((a) => presentIds.has(a.id));
      return next.length === prev.length ? prev : next;
    });

    // Detect @file mention at end of text (in Projects mode)
    if (!isChatMode && projectPath) {
      const atMatch = plainText.match(/(?:^|\s)@([^\s@]{0,60})$/);
      if (atMatch) {
        setAtMentionQuery(atMatch[1] || '');
      } else {
        setAtMentionQuery(null);
      }
    } else {
      setAtMentionQuery(null);
    }

    // Detect /slash command at start of text
    const slashMatch = plainText.match(/^\/([^\s/]{0,32})$/);
    if (slashMatch) {
      setSlashPopupOpen(true);
      setSlashFilter(slashMatch[1] || '');
    } else if (slashPopupOpen && !plainText.startsWith('/')) {
      setSlashPopupOpen(false);
      setSlashFilter('');
    }
  };

  const handleSelectAtMention = (relativePath: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const { plainText } = serializeEditor(el);
    const replaced = plainText.replace(/(^|\s)@([^\s@]{0,60})$/, `$1${relativePath} `);
    setEditorPlainText(replaced);
    setAtMentionQuery(null);
    setTimeout(() => {
      el.focus();
      try {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      } catch {
        // ignore
      }
    }, 10);
  };

  const handleSelectSlashTemplate = (templateContent: string) => {
    const el = textareaRef.current;
    setSlashPopupOpen(false);
    setSlashFilter('');
    if (!el) return;
    setEditorPlainText(templateContent);
    setTimeout(() => {
      el.focus();
      try {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      } catch {
        // ignore
      }
    }, 10);
  };

  const handleVoiceTranscript = (transcript: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const { plainText } = serializeEditor(el);
    const needsSpace = plainText.length > 0 && !/\s$/.test(plainText);
    el.appendChild(document.createTextNode((needsSpace ? ' ' : '') + transcript));
    syncEditorState();
    el.focus();
  };

  // Restore or append prompt text synchronously before paint (e.g. mismatch cancel or insert file path from File Explorer)
  const lastRestoredDraftIdRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (
      restoredDraft &&
      typeof restoredDraft.text === 'string' &&
      restoredDraft.id !== lastRestoredDraftIdRef.current
    ) {
      lastRestoredDraftIdRef.current = restoredDraft.id;
      if (restoredDraft.mode === 'append' && textareaRef.current) {
        const el = textareaRef.current;
        const { plainText } = serializeEditor(el);
        const needsLeadingSpace = plainText.length > 0 && !/\s$/.test(plainText);
        const chunk = (needsLeadingSpace ? ' ' : '') + restoredDraft.text;
        el.appendChild(document.createTextNode(chunk));
        syncEditorState();
      } else {
        setEditorPlainText(restoredDraft.text);
      }
      setTimeout(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          try {
            const range = document.createRange();
            range.selectNodeContents(el);
            range.collapse(false);
            const sel = window.getSelection();
            sel?.removeAllRanges();
            sel?.addRange(range);
          } catch {
            // ignore
          }
        }
      }, 25);
    }
  }, [restoredDraft]);

  // Close project switcher popup on outside click or Escape
  useEffect(() => {
    if (!showProjectSwitcher) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (
        projectSwitcherRef.current &&
        !projectSwitcherRef.current.contains(e.target as Node)
      ) {
        setShowProjectSwitcher(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowProjectSwitcher(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [showProjectSwitcher]);

  // Close options popup on outside click or Escape (desktop popover only; mobile uses BottomSheet)
  useEffect(() => {
    if (!showOptions || isMobileViewport) return;

    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (
        optionsContainerRef.current &&
        !optionsContainerRef.current.contains(e.target as Node)
      ) {
        setShowOptions(false);
      }
    };

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowOptions(false);
      }
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [showOptions, isMobileViewport]);

  const getPromptHistory = (): string[] => {
    try {
      const raw = localStorage.getItem('nexus_prompt_history');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  };

  const savePromptToHistory = (text: string) => {
    try {
      const current = getPromptHistory();
      const filtered = [text, ...current.filter((item) => item !== text)].slice(0, 50);
      localStorage.setItem('nexus_prompt_history', JSON.stringify(filtered));
    } catch (err) {
      console.error('Failed to save prompt history:', err);
    }
  };

  // Clear & hide secret input when switching to AI Chat mode
  useEffect(() => {
    if (isChatMode) {
      setShowSecretField(false);
      setSecretValue('');
      setSecretLabel('');
      setRevealSecret(false);
    }
  }, [isChatMode]);

  const currentEngineObj = useMemo(
    () => availableEngines.find((e) => e.id === engine) || availableEngines[0],
    [availableEngines, engine]
  );

  // Guaranteed consistent effort ordering: minimal -> low -> medium -> high -> xhigh -> max
  const sortedCurrentModels = useMemo(() => {
    const models = currentEngineObj?.models ? [...currentEngineObj.models] : [];
    const EFFORT_RANK: Record<string, number> = {
      minimal: 1,
      low: 2,
      medium: 3,
      high: 4,
      xhigh: 5,
      max: 6,
    };
    const getFamily = (id: string) =>
      String(id || '').toLowerCase().replace(/-(?:minimal|low|medium|high|xhigh|max)$/, '');
    const getRank = (m: any) => {
      const e = m.bakedEffort || String(m.id || '').toLowerCase().match(/-(minimal|low|medium|high|xhigh|max)$/)?.[1];
      return e ? (EFFORT_RANK[e] || 99) : 0;
    };
    const famOrder = new Map<string, number>();
    models.forEach((m) => {
      const fam = getFamily(m.id);
      if (!famOrder.has(fam)) famOrder.set(fam, famOrder.size);
    });
    return models.sort((a, b) => {
      if (a.id === 'auto') return -1;
      if (b.id === 'auto') return 1;
      const fa = famOrder.get(getFamily(a.id)) ?? 999;
      const fb = famOrder.get(getFamily(b.id)) ?? 999;
      if (fa !== fb) return fa - fb;
      return getRank(a) - getRank(b);
    });
  }, [currentEngineObj]);

  const currentModelObj = useMemo(
    () =>
      currentEngineObj?.models.find((m) => m.id === model) ||
      currentEngineObj?.models.find((m) => m.default) ||
      currentEngineObj?.models[0],
    [currentEngineObj, model]
  );

  const compactModelLabel = useMemo(
    () => getCompactModelLabel(currentModelObj?.name || model, model, engine),
    [currentModelObj, model, engine]
  );

  const isOrchestratorSelected = engine === 'gemini' && Boolean(currentModelObj?.isOrchestrator);
  const orchestratorSubModels = useMemo(
    () => (currentEngineObj?.models || []).filter((m) => m.id !== 'auto' && !m.isOrchestrator),
    [currentEngineObj]
  );
  const orchDefaults = currentEngineObj?.orchestratorDefaults;
  const hasCustomPlanner = Boolean(isOrchestratorSelected && plannerModel && plannerModel !== 'auto');
  const hasCustomExecutor = Boolean(isOrchestratorSelected && executorModel && executorModel !== 'auto');
  const hasCustomOrchestratorPair = hasCustomPlanner || hasCustomExecutor;

  const selectedPlannerObj = useMemo(
    () => (hasCustomPlanner ? orchestratorSubModels.find((m) => m.id === plannerModel) : null),
    [hasCustomPlanner, orchestratorSubModels, plannerModel]
  );
  const selectedExecutorObj = useMemo(
    () => (hasCustomExecutor ? orchestratorSubModels.find((m) => m.id === executorModel) : null),
    [hasCustomExecutor, orchestratorSubModels, executorModel]
  );

  const orchestratorSummaryLabel = useMemo(() => {
    if (!hasCustomOrchestratorPair) return '';
    const pText = selectedPlannerObj ? getCompactModelLabel(selectedPlannerObj.name, selectedPlannerObj.id) : '';
    const eText = selectedExecutorObj ? getCompactModelLabel(selectedExecutorObj.name, selectedExecutorObj.id) : '';
    if (pText && eText) return `${pText} → ${eText}`;
    if (eText) return `→ ${eText}`;
    if (pText) return `${pText} →`;
    return '';
  }, [hasCustomOrchestratorPair, selectedPlannerObj, selectedExecutorObj]);

  const supportsMode = currentModelObj?.supportsMode !== false && engine !== 'openai';

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} Б`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
  };

  const insertInlineChipNode = (att: LocalAttachment, options?: { uploading?: boolean }) => {
    const el = textareaRef.current;
    if (!el) return;

    const ext = att.name.split('.').pop()?.toLowerCase() || '';
    const isImage = att.type?.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(ext);
    const isUploadingNow = Boolean(options?.uploading);

    const chip = document.createElement('span');
    chip.setAttribute('contenteditable', 'false');
    chip.setAttribute('data-inline-attachment-id', att.id);
    chip.setAttribute('data-testid', `attachment-chip-${att.id}`);
    chip.setAttribute('data-upload-status', isUploadingNow ? 'uploading' : 'uploaded');
    chip.className = [
      'inline-attach-chip',
      isImage ? 'inline-attach-chip--image' : '',
      isUploadingNow ? 'inline-attach-chip--uploading' : '',
    ]
      .filter(Boolean)
      .join(' ');
    if (isImage) {
      chip.title = `Нажмите, чтобы посмотреть ${att.name}`;
    }

    if (isImage) {
      const img = document.createElement('img');
      img.src = att.base64 || att.uploadedUrl || '';
      img.alt = att.name;
      img.className = 'inline-attach-thumb';
      chip.appendChild(img);
    } else {
      const badge = document.createElement('span');
      badge.className = 'inline-attach-file-badge';
      badge.textContent = (ext || 'FILE').slice(0, 4).toUpperCase();
      chip.appendChild(badge);
    }

    const meta = document.createElement('span');
    meta.className = 'inline-attach-meta';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'inline-attach-name';
    nameSpan.textContent = att.name;
    nameSpan.title = att.name;

    const sizeSpan = document.createElement('span');
    sizeSpan.className = 'inline-attach-size';
    sizeSpan.textContent = isUploadingNow ? 'Загрузка…' : formatFileSize(att.size);

    meta.appendChild(nameSpan);
    meta.appendChild(sizeSpan);
    chip.appendChild(meta);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.setAttribute('data-remove-attachment-id', att.id);
    removeBtn.setAttribute('aria-label', `Удалить ${att.name}`);
    removeBtn.title = 'Удалить файл';
    removeBtn.className = 'inline-attach-remove';
    removeBtn.textContent = '×';
    chip.appendChild(removeBtn);

    const insertAfterNode = (targetRange: Range | null) => {
      if (isImage) {
        const br1 = document.createElement('br');
        if (targetRange) {
          targetRange.deleteContents();
          targetRange.insertNode(br1);
          targetRange.insertNode(chip);
          // In contentEditable, if br1 is the very last node, browsers collapse it until a trailing <br> exists
          const hasNextSibling = Boolean(br1.nextSibling && (br1.nextSibling.nodeType !== Node.TEXT_NODE || br1.nextSibling.textContent));
          if (!hasNextSibling) {
            const brSentinel = document.createElement('br');
            br1.parentNode?.insertBefore(brSentinel, br1.nextSibling);
          }
          targetRange.setStartAfter(br1);
          targetRange.collapse(true);
          sel?.removeAllRanges();
          sel?.addRange(targetRange);
        } else {
          el.appendChild(chip);
          el.appendChild(br1);
          const brSentinel = document.createElement('br');
          el.appendChild(brSentinel);
          try {
            const range = document.createRange();
            range.setStartAfter(br1);
            range.collapse(true);
            sel?.removeAllRanges();
            sel?.addRange(range);
          } catch {
            // ignore
          }
        }
        return;
      }

      const spacer = document.createTextNode(' ');
      if (targetRange) {
        targetRange.deleteContents();
        targetRange.insertNode(spacer);
        targetRange.insertNode(chip);
        targetRange.setStartAfter(spacer);
        targetRange.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(targetRange);
      } else {
        el.appendChild(chip);
        el.appendChild(spacer);
        try {
          const range = document.createRange();
          range.setStartAfter(spacer);
          range.collapse(true);
          sel?.removeAllRanges();
          sel?.addRange(range);
        } catch {
          // ignore
        }
      }
    };

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
      insertAfterNode(sel.getRangeAt(0));
    } else {
      insertAfterNode(null);
    }
    el.focus();
  };

  const compressImageIfNeeded = async (file: File, base64: string): Promise<{ base64: string; size: number; type: string }> => {
    if (sendOriginalPhoto || !file.type.startsWith('image/') || file.type === 'image/gif' || file.type === 'image/svg+xml') {
      return { base64, size: file.size, type: file.type };
    }
    return new Promise((resolve) => {
      const img = new window.Image();
      img.onload = () => {
        const maxDim = 2560;
        if (img.width <= maxDim && img.height <= maxDim) {
          resolve({ base64, size: file.size, type: file.type });
          return;
        }
        const scale = Math.min(maxDim / img.width, maxDim / img.height);
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ base64, size: file.size, type: file.type });
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const outType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        const compressed = canvas.toDataURL(outType, 0.88);
        const approxBytes = Math.round((compressed.length * 3) / 4);
        resolve({ base64: compressed, size: approxBytes, type: outType });
      };
      img.onerror = () => resolve({ base64, size: file.size, type: file.type });
      img.src = base64;
    });
  };

  const toDraftAttachmentsMeta = (list: LocalAttachment[]): DraftAttachmentMeta[] =>
    list
      .filter((a) => Boolean(a.serverPath && a.uploadedUrl))
      .map((a) => {
        const ext = a.name.split('.').pop()?.toLowerCase() || '';
        const isImg = Boolean(a.type?.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(ext));
        return {
          id: a.id,
          name: a.name,
          size: a.size,
          isImage: isImg,
          isText: Boolean(a.isText),
          uploadedUrl: a.uploadedUrl || '',
          serverPath: a.serverPath || '',
          preview: a.preview ?? null,
          mimeType: a.type || '',
        };
      });

  const handleProcessFiles = async (files: FileList | File[]) => {
    const fileList = Array.from(files);
    if (fileList.length === 0) return;

    const newAttachments: LocalAttachment[] = [];
    for (const f of fileList) {
      if (f.size > 25 * 1024 * 1024) {
        setLocalError(`Файл «${f.name}» превышает лимит 25 MB`);
        continue;
      }
      const rawBase64 = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.readAsDataURL(f);
      });
      const processed = await compressImageIfNeeded(f, rawBase64);
      const att: LocalAttachment = {
        id: crypto.randomUUID(),
        name: f.name || 'image.png',
        size: processed.size,
        type: processed.type,
        base64: processed.base64
      };
      newAttachments.push(att);
      insertInlineChipNode(att, { uploading: true });
    }
    if (newAttachments.length === 0) return;
    const nextWithPending = [...attachmentsRef.current, ...newAttachments];
    attachmentsRef.current = nextWithPending;
    setAttachments(nextWithPending);

    const markChipsDone = (status: 'uploaded' | 'pending') => {
      const el = textareaRef.current;
      if (!el) return;
      newAttachments.forEach((att) => {
        const chip = el.querySelector(`[data-inline-attachment-id="${CSS.escape(att.id)}"]`) as HTMLElement | null;
        if (!chip) return;
        chip.classList.remove('inline-attach-chip--uploading');
        chip.setAttribute('data-upload-status', status);
        const sizeEl = chip.querySelector('.inline-attach-size');
        if (sizeEl) sizeEl.textContent = formatFileSize(att.size);
      });
    };

    // Eagerly upload files in background so draft sync works across tabs & devices immediately
    try {
      const payload = newAttachments.map((a) => ({
        name: a.name,
        type: a.type,
        size: a.size,
        data: a.base64,
      }));
      const uploadRes = await uploadChatFiles(payload);
      if (uploadRes.success && Array.isArray(uploadRes.files)) {
        const byId = new Map<string, { uploadedUrl: string; serverPath: string; isText: boolean; preview?: string }>();
        newAttachments.forEach((att, idx) => {
          const uploaded = uploadRes.files?.[idx];
          if (uploaded?.path) {
            const filename = uploaded.path.split('/').pop() || '';
            byId.set(att.id, {
              uploadedUrl: `/api/chats/uploads/${encodeURIComponent(filename)}`,
              serverPath: uploaded.path,
              isText: Boolean(uploaded.isText),
              preview: uploaded.preview,
            });
          }
        });
        const updated = attachmentsRef.current.map((item) => {
          const match = byId.get(item.id);
          return match ? { ...item, ...match } : item;
        });
        attachmentsRef.current = updated;
        setAttachments(updated);
        onDraftAttachmentsChange?.(toDraftAttachmentsMeta(updated));
        markChipsDone('uploaded');
      } else {
        markChipsDone('pending');
      }
    } catch (err) {
      console.warn('[PromptInput] Background draft file upload failed, will retry on submit:', err);
      markChipsDone('pending');
    }
  };

  const handleRemoveAttachment = (id: string) => {
    const el = textareaRef.current;
    if (el) {
      const chip = el.querySelector(`[data-inline-attachment-id="${CSS.escape(id)}"]`);
      if (chip) chip.remove();
    }
    const next = attachmentsRef.current.filter((a) => a.id !== id);
    attachmentsRef.current = next;
    setAttachments(next);
    onDraftAttachmentsChange?.(toDraftAttachmentsMeta(next));
    syncEditorState();
  };

  const handleSubmit = async (): Promise<boolean> => {
    const { withSlots, plainText, presentIds } = serializeEditor(textareaRef.current);
    const trimmed = plainText.trim();
    const activeAttachments = attachments.filter((a) => presentIds.has(a.id));
    const hasSecret = !isChatMode && secretValue.length > 0;
    const hasQuotes = quotes.length > 0;
    // Allow submitting while isRunning — server enqueues the prompt in FIFO order
    if ((!trimmed && activeAttachments.length === 0 && !hasSecret && !hasQuotes) || disabled || isUploading || isEnqueueing) {
      return false;
    }

    setLocalError(null);
    setEmptyQueueHint(false);
    let promptToSend = withSlots.trim();

    if (activeAttachments.length > 0) {
      const needsUpload = activeAttachments.filter((a) => !a.serverPath);
      const uploadedById = new Map<string, { name: string; size: number; path: string; isText: boolean; preview?: string | null }>();
      activeAttachments.forEach((a) => {
        if (a.serverPath) {
          uploadedById.set(a.id, {
            name: a.name,
            size: a.size,
            path: a.serverPath,
            isText: Boolean(a.isText),
            preview: a.preview ?? null,
          });
        }
      });

      if (needsUpload.length > 0) {
        setIsUploading(true);
        try {
          const payload = needsUpload.map((a) => ({
            name: a.name,
            type: a.type,
            size: a.size,
            data: a.base64
          }));
          const uploadRes = await uploadChatFiles(payload);
          if (uploadRes.success && uploadRes.files) {
            needsUpload.forEach((att, idx) => {
              const u = uploadRes.files?.[idx];
              if (u) {
                uploadedById.set(att.id, {
                  name: u.name || att.name,
                  size: u.size || att.size,
                  path: u.path,
                  isText: Boolean(u.isText),
                  preview: u.preview ?? null,
                });
              }
            });
          }
        } catch (err: any) {
          console.error('Failed to upload files:', err);
          setLocalError('Не удалось загрузить файлы: ' + (err.message || 'Ошибка сети'));
          setIsUploading(false);
          return false;
        } finally {
          setIsUploading(false);
        }
      }

      const resolvedFiles = activeAttachments
        .map((att) => ({ att, file: uploadedById.get(att.id) }))
        .filter((entry): entry is { att: LocalAttachment; file: { name: string; size: number; path: string; isText: boolean; preview?: string | null } } => Boolean(entry.file));

      if (resolvedFiles.length > 0) {
        let inlinedText = promptToSend;
        resolvedFiles.forEach(({ att, file }, idx) => {
          const safeName = (file.name || att.name).replace(/\|/g, '_');
          inlinedText = inlinedText.replace(
            `[[FILE_SLOT:${att.id}]]`,
            `\n[[INLINE_ATTACH:${idx + 1}|${safeName}]]\n`
          );
        });
        inlinedText = inlinedText.replace(/\n{3,}/g, '\n\n').trim();

        const fileDescriptions = resolvedFiles
          .map(({ file: f }) => {
            if (f.isText && f.preview) {
              return `\n\n### 📄 Прикрепленный файл: \`${f.name}\` (${(f.size / 1024).toFixed(1)} KB)\nПуть: \`${f.path}\`\n\`\`\`\n${f.preview}\n\`\`\``;
            }
            return `\n\n### 📎 Прикрепленный файл: \`${f.name}\` (${(f.size / 1024).toFixed(1)} KB)\nПуть на сервере: \`${f.path}\``;
          })
          .join('');

        promptToSend = inlinedText
          ? `${inlinedText}${fileDescriptions}`
          : `Пожалуйста, проанализируй прикрепленные файлы:${fileDescriptions}`;
      }
    }

    // Never save secret values to localStorage prompt history
    if (trimmed) {
      savePromptToHistory(trimmed);
    } else if (activeAttachments.length > 0) {
      savePromptToHistory('Анализ прикрепленных файлов');
    }

    const secretPayload: SecretPayload | null = hasSecret
      ? { label: secretLabel.trim() || undefined, value: secretValue }
      : null;

    if (quotes.length > 0) {
      promptToSend = formatQuotedPrompt(quotes, promptToSend);
    }

    setHistoryIndex(-1);
    tempDraftRef.current = '';
    setShowOptions(false);
    const sendPromise = onSend(promptToSend, mode, effort, engine, model, secretPayload);
    onClearQuotes?.();
    if (onClearDraftImmediate) {
      onClearDraftImmediate();
    } else {
      onDraftTextChange?.('');
    }
    setPrompt('');
    setAttachments([]);
    setSecretValue('');
    setSecretLabel('');
    setRevealSecret(false);
    setShowSecretField(false);
    if (textareaRef.current) {
      textareaRef.current.innerHTML = '';
    }
    if (sendPromise && typeof (sendPromise as Promise<boolean | void>).then === 'function') {
      const res = await sendPromise;
      return res !== false;
    }
    return true;
  };

  const hasDraftContent = Boolean(
    prompt.trim() || attachments.length > 0 || quotes.length > 0 || (!isChatMode && secretValue.length > 0)
  );

  const quoteCommentRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const lastAppliedSyncedDraftIdRef = useRef<number>(0);

  useEffect(() => {
    if (!syncedDraft || syncedDraft.id === lastAppliedSyncedDraftIdRef.current) return;
    lastAppliedSyncedDraftIdRef.current = syncedDraft.id;
    const prevById = new Map(attachmentsRef.current.map((a) => [a.id, a]));
    const incomingAtts: LocalAttachment[] = Array.isArray(syncedDraft.attachments)
      ? syncedDraft.attachments.map((a) => {
          const existing = prevById.get(a.id);
          return {
            id: a.id || crypto.randomUUID(),
            name: a.name,
            size: a.size,
            type: a.mimeType || existing?.type || (a.isImage ? 'image/png' : 'application/octet-stream'),
            base64: existing?.base64 || '',
            uploadedUrl: a.uploadedUrl || existing?.uploadedUrl,
            serverPath: a.serverPath || existing?.serverPath,
            isText: a.isText,
            preview: a.preview ?? existing?.preview ?? null,
          };
        })
      : [];

    const el = textareaRef.current;
    if (el) {
      const { plainText, presentIds } = serializeEditor(el);
      const sameAtts =
        incomingAtts.length === presentIds.size &&
        incomingAtts.every((a) => presentIds.has(a.id));
      if (plainText !== syncedDraft.text || !sameAtts) {
        el.innerHTML = '';
        if (syncedDraft.text) {
          el.appendChild(document.createTextNode(syncedDraft.text));
          if (incomingAtts.length > 0) {
            el.appendChild(document.createTextNode(' '));
          }
        }
        incomingAtts.forEach((att) => {
          insertInlineChipNode(att);
        });
      }
    }
    attachmentsRef.current = incomingAtts;
    setAttachments(incomingAtts);
    setPrompt(syncedDraft.text);
  }, [syncedDraft]);

  useEffect(() => {
    if (focusSignal <= 0) return;
    const lastQuote = quotes[quotes.length - 1];
    if (lastQuote && quoteCommentRefs.current[lastQuote.id]) {
      quoteCommentRefs.current[lastQuote.id]?.focus();
    } else if (textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [focusSignal]);

  const handleEnqueueClick = async () => {
    if (disabled || isUploading || isEnqueueing) return;
    if (!hasDraftContent) {
      setEmptyQueueHint(true);
      if (emptyQueueHintTimerRef.current) {
        window.clearTimeout(emptyQueueHintTimerRef.current);
      }
      emptyQueueHintTimerRef.current = window.setTimeout(() => {
        setEmptyQueueHint(false);
        emptyQueueHintTimerRef.current = null;
      }, 3200);
      textareaRef.current?.focus();
      return;
    }
    setIsEnqueueing(true);
    try {
      await handleSubmit();
    } finally {
      setIsEnqueueing(false);
    }
  };

  const isMobileKeyboard = () => {
    if (typeof window === 'undefined') return false;
    const coarse = window.matchMedia?.('(pointer: coarse)')?.matches;
    const mobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
    return Boolean(coarse || mobileUA || window.innerWidth < 768);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      if (showOptions) {
        setShowOptions(false);
      } else {
        textareaRef.current?.blur();
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSubmit();
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      // On mobile/touch keyboards, Enter inserts a newline instead of submitting
      if (isMobileKeyboard()) {
        return;
      }
      e.preventDefault();
      handleSubmit();
      return;
    }

    if (e.key === 'ArrowUp' && prompt === '' && attachments.length === 0) {
      const history = getPromptHistory();
      if (history.length > 0) {
        if (historyIndex === -1) {
          tempDraftRef.current = prompt;
        }
        const nextIdx = Math.min(historyIndex + 1, history.length - 1);
        setHistoryIndex(nextIdx);
        setEditorPlainText(history[nextIdx]);
        e.preventDefault();
      }
      return;
    }

    if (e.key === 'ArrowDown' && historyIndex >= 0) {
      const nextIdx = historyIndex - 1;
      setHistoryIndex(nextIdx);
      if (nextIdx === -1) {
        setEditorPlainText(tempDraftRef.current);
      } else {
        const history = getPromptHistory();
        setEditorPlainText(history[nextIdx]);
      }
      e.preventDefault();
      return;
    }
  };

  const handleClearPrompt = () => {
    setPrompt('');
    onDraftTextChange?.('');
    setAttachments([]);
    setHistoryIndex(-1);
    if (textareaRef.current) {
      textareaRef.current.innerHTML = '';
      textareaRef.current.focus();
    }
  };

  const getEngineIcon = (engId: string) => {
    switch (engId) {
      case 'claude':
        return <Bot className="w-[18px] h-[18px] text-amber-500 shrink-0" />;
      case 'openai':
        return <Cpu className="w-[18px] h-[18px] text-emerald-500 shrink-0" />;
      default:
        return <Sparkles className="w-[18px] h-[18px] text-indigo-500 shrink-0" />;
    }
  };

  const charCount = prompt.length;
  const estimatedTokens = Math.ceil(charCount / 4);

  return (
    <div className="bg-white dark:bg-[#090a10] px-3 pt-1.5 sm:px-6 sm:pt-2 pb-safe-composer transition-colors">
      {/* Centered container matching exact response width (max-w-3xl) */}
      <div className="max-w-3xl mx-auto w-full space-y-2" data-testid="prompt-input-container">
      {/* Live Running Status Line: organic ambient Canvas gradient glow snugly around the joke */}
      {isRunning && (
        <div
          data-testid="agent-running-status-bar"
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-3 px-1.5 py-1.5"
        >
          <div className="min-w-0 flex-1 flex items-center">
            <div
              data-testid="agent-running-joke-pill"
              className="relative inline-flex items-center gap-2.5 max-w-full px-2.5 py-1 rounded-2xl"
            >
              <AgentStatusWaveBg bleedX={52} bleedY={30} />

              {/* Signature AgentNexus animated orbital loader */}
              <span
                data-testid="agent-running-sparkle-orb"
                className="relative z-10 flex items-center justify-center w-7 h-7 shrink-0"
                aria-hidden="true"
              >
                <BrandOrbitalLogo variant="loader" size="sm" animated />
              </span>

              <span
                data-testid="agent-running-joke"
                className="relative z-10 block min-h-[1.35em] text-[13.5px] font-medium tracking-[-0.01em] text-zinc-900 dark:text-zinc-50 leading-snug break-words"
                title={
                  runningStatus?.detail
                    ? `${runningStatus.label} · ${runningStatus.detail}`
                    : runningStatus?.label || jokesList[jokeIndex % jokesList.length]
                }
              >
                <span>{typedJokeText}</span>
                <span
                  aria-hidden="true"
                  data-testid="agent-running-joke-caret"
                  className={`inline-block w-[1.5px] h-[1em] ml-[2px] rounded-full bg-indigo-500/80 dark:bg-indigo-400/85 align-[-0.14em] transition-opacity duration-300 ${
                    isJokeTyping ? 'opacity-100 animate-pulse' : 'opacity-0'
                  }`}
                />
              </span>
            </div>
          </div>

          <div className="relative z-10 flex items-center gap-2.5 shrink-0 text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
            {queuedTurns.length > 0 && (
              <span className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-indigo-500/12 text-indigo-600 dark:text-indigo-300 text-[11px] font-medium">
                <ListOrdered className="w-3 h-3" />
                <span>{queuedTurns.length}</span>
              </span>
            )}
            {typeof runningStatus?.stepsCount === 'number' && runningStatus.stepsCount > 0 && (
              <span className="hidden sm:inline">
                {runningStatus.stepsCount}{' '}
                {(() => {
                  const n = runningStatus.stepsCount;
                  const mod100 = n % 100;
                  const mod10 = n % 10;
                  if (mod100 >= 11 && mod100 <= 14) return 'шагов';
                  if (mod10 === 1) return 'шаг';
                  if (mod10 >= 2 && mod10 <= 4) return 'шага';
                  return 'шагов';
                })()}
              </span>
            )}
            <span data-testid="agent-running-status-timer" className="font-medium text-zinc-600 dark:text-zinc-300">
              {formatElapsed(elapsedSec)}
            </span>
          </div>
        </div>
      )}

      {/* Live Agent Plan Card (visible whenever active turn has update_steps / TodoWrite plan) */}
      {isRunning && activePlan && activePlan.steps.length > 0 && (
        <AgentPlanCard
          plan={activePlan}
          isRunning={isRunning}
          variant="dock"
          defaultExpanded={true}
          testId="live-agent-plan"
        />
      )}

      {/* Docked Interactive Question Card (pinned above input composer when agent awaits user choice) */}
      {!isRunning && activeQuestionDock && activeQuestionDock.questions.length > 0 && (
        <InteractiveQuestionsCard
          key={activeQuestionDock.messageId}
          questions={activeQuestionDock.questions}
          variant="dock"
          agentLabel={activeQuestionDock.agentLabel}
          disabled={isRunning || isReadOnlyMode}
          onSelectOption={onAnswerQuestion}
          telemetryContext={{
            projectId: activeQuestionDock.projectId || null,
            conversationId: activeQuestionDock.conversationId || null,
            messageId: activeQuestionDock.messageId
          }}
        />
      )}

      {/* Queued Prompts Panel (shown when 1+ tasks are queued for this conversation) */}
      {queuedTurns.length > 0 && (
        <div
          data-testid="prompt-queue-panel"
          className="rounded-2xl border border-indigo-200/80 dark:border-indigo-500/30 bg-white/95 dark:bg-[#121522]/95 shadow-sm overflow-hidden"
        >
          <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-indigo-200/60 dark:border-indigo-500/20 bg-indigo-50/75 dark:bg-indigo-500/10">
            <div className="flex items-center gap-2 min-w-0">
              <ListOrdered className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span className="text-xs font-semibold text-indigo-950 dark:text-indigo-100 shrink-0">
                В очереди ({queuedTurns.length})
              </span>
              <span className="text-[11px] text-indigo-700/75 dark:text-indigo-300/75 truncate hidden sm:inline">
                {isRunning
                  ? '— запустится автоматически после текущего ответа'
                  : '— приостановлено, можно запустить вручную'}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {queuedTurns.length > 2 && (
                <button
                  type="button"
                  data-testid="queue-collapse-toggle"
                  onClick={() => setIsQueueCollapsed((prev) => !prev)}
                  className="px-2 py-1 rounded-lg text-[11px] font-medium text-indigo-600 dark:text-indigo-300 hover:bg-white/80 dark:hover:bg-white/10 inline-flex items-center gap-1 transition cursor-pointer"
                  title={isQueueCollapsed ? 'Развернуть список очереди' : 'Свернуть список очереди'}
                >
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isQueueCollapsed ? '' : 'rotate-180'}`} />
                  <span className="hidden sm:inline">{isQueueCollapsed ? 'Показать' : 'Свернуть'}</span>
                </button>
              )}
              {!isRunning && onRunNextQueuedTurn && (
                <button
                  type="button"
                  data-testid="queue-run-next-btn"
                  onClick={onRunNextQueuedTurn}
                  className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer active:scale-95 shadow-2xs"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>Запустить</span>
                </button>
              )}
              {onClearQueue && (
                <button
                  type="button"
                  data-testid="queue-clear-btn"
                  onClick={onClearQueue}
                  className="px-2 py-1 rounded-lg text-[11px] font-medium text-zinc-500 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-white/80 dark:hover:bg-white/10 inline-flex items-center gap-1 transition cursor-pointer"
                  title="Очистить всю очередь"
                >
                  <Trash2 className="w-3 h-3" />
                  <span className="hidden sm:inline">Очистить</span>
                </button>
              )}
            </div>
          </div>

          {!isQueueCollapsed && (
            <div className="max-h-40 overflow-y-auto divide-y divide-indigo-200/40 dark:divide-white/[0.06]">
              {queuedTurns.map((item, idx) => (
                <div
                  key={item.id}
                  data-testid="queue-item"
                  className="queue-item-enter flex items-center justify-between gap-2 px-3.5 py-2 hover:bg-indigo-50/40 dark:hover:bg-white/[0.03] transition"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <span className="w-5 h-5 rounded-md bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[10.5px] font-mono font-semibold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    {item.hasSecret && (
                      <span
                        className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-mono shrink-0"
                        title="Содержит защищённый секрет"
                      >
                        <KeyRound className="w-2.5 h-2.5" />
                      </span>
                    )}
                    <span
                      className="text-xs text-zinc-800 dark:text-zinc-200 truncate"
                      title={item.displayPrompt}
                    >
                      {item.displayPrompt}
                    </span>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    {idx > 0 && onMoveQueuedTurn && (
                      <button
                        type="button"
                        data-testid={`queue-item-up-${idx}`}
                        onClick={() => onMoveQueuedTurn(item.id, 'up')}
                        className="p-1 rounded-md text-zinc-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-zinc-100 dark:hover:bg-white/10 transition cursor-pointer"
                        title="Поднять выше в очереди"
                        aria-label="Поднять выше"
                      >
                        <ChevronUp className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {idx < queuedTurns.length - 1 && onMoveQueuedTurn && (
                      <button
                        type="button"
                        data-testid={`queue-item-down-${idx}`}
                        onClick={() => onMoveQueuedTurn(item.id, 'down')}
                        className="p-1 rounded-md text-zinc-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-zinc-100 dark:hover:bg-white/10 transition cursor-pointer"
                        title="Опустить ниже в очереди"
                        aria-label="Опустить ниже"
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {onEditQueuedTurn && !item.hasSecret && (
                      <button
                        type="button"
                        data-testid={`queue-item-edit-${idx}`}
                        onClick={() => onEditQueuedTurn(item)}
                        className="p-1 rounded-md text-zinc-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-zinc-100 dark:hover:bg-white/10 transition cursor-pointer"
                        title="Вернуть в поле ввода для редактирования"
                        aria-label="Редактировать"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {onRemoveQueuedTurn && (
                      <button
                        type="button"
                        data-testid={`queue-item-remove-${idx}`}
                        onClick={() => onRemoveQueuedTurn(item.id)}
                        className="p-1 rounded-md text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition cursor-pointer"
                        title="Удалить из очереди"
                        aria-label="Удалить из очереди"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Inline Composer Notice Banner (replaces jarring alerts & guides empty queue clicks) */}
      {(localError || composerNotice || emptyQueueHint) && (() => {
        const noticeType = localError
          ? 'error'
          : emptyQueueHint
          ? 'info'
          : (composerNotice?.type || 'info');
        const noticeText = localError
          ? localError
          : emptyQueueHint
          ? 'Введите команду ниже и нажмите «В очередь» (или Enter)'
          : composerNotice?.text || '';
        const toneClasses =
          noticeType === 'error'
            ? 'bg-rose-50/95 dark:bg-rose-950/60 border-rose-200 dark:border-rose-500/35 text-rose-700 dark:text-rose-200'
            : noticeType === 'success'
            ? 'bg-emerald-50/95 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-500/35 text-emerald-700 dark:text-emerald-200'
            : 'bg-indigo-50/95 dark:bg-indigo-950/60 border-indigo-200 dark:border-indigo-500/35 text-indigo-700 dark:text-indigo-200';
        const Icon = noticeType === 'error' ? AlertCircle : noticeType === 'success' ? CheckCircle2 : Info;
        return (
          <div
            data-testid="composer-notice-banner"
            role="status"
            className={`queue-item-enter flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl border text-xs font-medium shadow-xs ${toneClasses}`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{noticeText}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setLocalError(null);
                setEmptyQueueHint(false);
                onDismissComposerNotice?.();
              }}
              className="p-0.5 rounded opacity-70 hover:opacity-100 transition cursor-pointer shrink-0"
              aria-label="Скрыть уведомление"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })()}

      {/* Multi-Quote Stack above composer */}
      {quotes.length > 0 && (
        <div
          data-testid="quoted-snippets-stack"
          className="queue-item-enter rounded-2xl border border-indigo-200/80 dark:border-indigo-400/25 bg-indigo-50/70 dark:bg-[#131726]/95 px-3 py-2 shadow-xs space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-indigo-700 dark:text-sky-300">
            <div className="flex items-center gap-1.5">
              <Quote className="w-3.5 h-3.5 shrink-0" />
              <span>{quotes.length === 1 ? 'Цитата' : `Цитаты (${quotes.length})`}</span>
            </div>
            {quotes.length > 1 && onClearQuotes && (
              <button
                type="button"
                data-testid="clear-all-quotes-btn"
                onClick={onClearQuotes}
                className="text-[11px] text-zinc-500 hover:text-rose-600 dark:text-zinc-400 dark:hover:text-rose-400 transition cursor-pointer"
              >
                Очистить все
              </button>
            )}
          </div>
          <div className="space-y-2 max-h-60 overflow-y-auto pr-0.5">
            {quotes.map((q, idx) => (
              <div
                key={q.id}
                data-testid="quoted-snippet-item"
                className="rounded-xl bg-white/95 dark:bg-white/[0.05] border border-indigo-200/70 dark:border-white/[0.09] border-l-2 border-l-indigo-500 dark:border-l-sky-400 px-2.5 py-2 text-xs space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-indigo-600 dark:text-sky-300">
                      {quotes.length > 1 ? `${idx + 1}. ${q.author}` : q.author}
                    </span>
                    <p className="text-[12px] leading-snug text-zinc-700 dark:text-zinc-200 line-clamp-2 break-words whitespace-pre-wrap">
                      {q.text}
                    </p>
                  </div>
                  {onRemoveQuote && (
                    <button
                      type="button"
                      data-testid="remove-quote-btn"
                      onClick={() => onRemoveQuote(q.id)}
                      className="p-0.5 rounded-md text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-zinc-100 dark:hover:bg-white/10 transition cursor-pointer shrink-0 mt-0.5"
                      title="Удалить цитату"
                      aria-label="Удалить цитату"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {onUpdateQuoteComment && (
                  <input
                    ref={(el) => {
                      quoteCommentRefs.current[q.id] = el;
                    }}
                    type="text"
                    data-testid="quote-comment-input"
                    value={q.comment || ''}
                    onChange={(e) => onUpdateQuoteComment(q.id, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        handleSubmit();
                      }
                    }}
                    placeholder="Ваш комментарий к этой цитате (необязательно)..."
                    className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-50/90 dark:bg-black/30 border border-zinc-200/80 dark:border-white/[0.08] focus:border-indigo-500/70 dark:focus:border-sky-400/70 focus:outline-hidden text-[12.5px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 transition"
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main input card */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDragOver(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDragOver(false);
        }}
        onDrop={async (e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDragOver(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            await handleProcessFiles(e.dataTransfer.files);
          }
        }}
        className={`relative border bg-white dark:bg-[#141722] rounded-[24px] shadow-[0_2px_18px_-4px_rgba(15,23,42,0.08)] dark:shadow-[0_4px_24px_-4px_rgba(0,0,0,0.45)] transition-all ${
          isDragOver
            ? 'border-2 border-dashed border-indigo-500 bg-indigo-50/30 dark:bg-indigo-950/30'
            : emptyQueueHint
            ? 'border-indigo-500 ring-2 ring-indigo-500/25 composer-guide-pulse'
            : !isChatMode && (showSecretField || secretValue.length > 0)
            ? 'border-amber-400/70 dark:border-amber-500/40 focus-within:border-amber-500 focus-within:ring-2 focus-within:ring-amber-500/15'
            : isRunning
            ? 'border-orange-300/90 dark:border-orange-400/45 focus-within:border-orange-400 dark:focus-within:border-orange-400/70'
            : 'border-zinc-200/90 dark:border-white/10 focus-within:border-indigo-500/70 focus-within:ring-2 focus-within:ring-indigo-500/15'
        }`}
      >
        {/* Subtle running shimmer beam along top border of composer */}
        {isRunning && (
          <div
            className="pointer-events-none absolute inset-x-5 -top-px h-[2px] overflow-hidden rounded-full z-20"
            aria-hidden="true"
          >
            <div className="h-full bg-gradient-to-r from-transparent via-indigo-500 to-transparent agent-status-progress-bar" />
          </div>
        )}
        {/* Drag & Drop Visual Overlay */}
        {isDragOver && (
          <div
            data-testid="drag-drop-overlay"
            className="absolute inset-0 z-30 flex items-center justify-center bg-indigo-50/90 dark:bg-indigo-950/90 border-2 border-dashed border-indigo-500 rounded-2xl backdrop-blur-xs text-sm font-semibold text-indigo-700 dark:text-indigo-300 gap-2 pointer-events-none"
          >
            <Upload className="w-5 h-5 animate-bounce" />
            <span>Перетащите файлы сюда для добавления в чат</span>
          </div>
        )}

        {/* Active Project Context Strip (Projects mode only — prevents typing into wrong project) */}
        {!isChatMode && projectName && (
          <div
            ref={projectSwitcherRef}
            className="relative flex items-center justify-between gap-2 px-3.5 py-1.5 border-b border-zinc-200/70 dark:border-white/[0.06] bg-zinc-100/50 dark:bg-white/[0.02] rounded-t-[23px]"
          >
            <button
              type="button"
              data-testid="active-project-composer-badge"
              disabled={isRunning || projects.length <= 1 || !onSelectProject}
              onClick={() => {
                if (projects.length > 1 && onSelectProject) {
                  setShowProjectSwitcher((prev) => !prev);
                }
              }}
              title={projectPath ? `Текущий проект: ${projectName} (${projectPath})` : `Текущий проект: ${projectName}`}
              className={`flex items-center gap-1.5 min-w-0 text-[11.5px] leading-none rounded-md px-1 -mx-1 py-0.5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-indigo-500/40 transition ${
                projects.length > 1 && onSelectProject && !isRunning
                  ? 'cursor-pointer hover:text-indigo-600 dark:hover:text-indigo-400'
                  : 'cursor-default'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-indigo-500 shrink-0" />
              <span className="text-zinc-500 dark:text-zinc-400 shrink-0">Проект:</span>
              <span className="font-semibold text-zinc-800 dark:text-zinc-100 truncate">
                {projectName}
              </span>
              {projects.length > 1 && onSelectProject && !isRunning && (
                <ChevronDown
                  className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform ${
                    showProjectSwitcher ? 'rotate-180' : ''
                  }`}
                />
              )}
            </button>
            {projectPath && (
              <span
                className="hidden sm:inline text-[10.5px] font-mono text-zinc-400 dark:text-zinc-500 truncate max-w-[260px]"
                title={projectPath}
              >
                {projectPath}
              </span>
            )}

            {/* Quick inline project switcher popover */}
            {showProjectSwitcher && projects.length > 1 && onSelectProject && (
              <div
                data-testid="composer-project-switcher"
                className="absolute left-2 bottom-full mb-2 z-50 w-[min(320px,calc(100vw-2rem))] rounded-2xl bg-white dark:bg-[#12141e] border border-zinc-200 dark:border-white/10 shadow-2xl p-2 max-h-72 overflow-y-auto animate-in fade-in duration-150"
              >
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                  Переключить проект
                </div>
                <div className="space-y-0.5 mt-0.5">
                  {projects.map((p) => {
                    const isCurrent = p.id === selectedProjectId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        data-testid={`composer-switch-project-${p.id}`}
                        onClick={() => {
                          setShowProjectSwitcher(false);
                          if (!isCurrent) {
                            onSelectProject(p.id);
                          }
                        }}
                        className={`w-full text-left px-2.5 py-2 rounded-xl text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                          isCurrent
                            ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-semibold'
                            : 'text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 truncate">
                            <FolderGit2 className="w-3.5 h-3.5 shrink-0 opacity-70" />
                            <span className="truncate">{p.name}</span>
                          </div>
                          <div className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500 truncate mt-0.5">
                            {p.path}
                          </div>
                        </div>
                        {isCurrent && <Check className="w-3.5 h-3.5 text-indigo-500 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Dedicated Secret Input Panel (Projects mode only) */}
        {!isChatMode && showSecretField && (
          <div
            data-testid="secret-input-panel"
            className="px-3 py-2.5 border-b border-amber-200/70 dark:border-amber-500/20 bg-amber-50/50 dark:bg-amber-950/20 rounded-t-2xl space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                <ShieldCheck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Передача секрета</span>
                <span className="hidden sm:inline text-[10px] font-normal text-amber-700/80 dark:text-amber-400/70">
                  — маскируется в истории чата и не сохраняется в БД
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSecretValue('');
                  setSecretLabel('');
                  setRevealSecret(false);
                  setShowSecretField(false);
                }}
                className="p-0.5 rounded text-amber-600/70 hover:text-amber-800 dark:text-amber-400/70 dark:hover:text-amber-200 transition cursor-pointer"
                title="Скрыть и очистить секрет"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="text"
                value={secretLabel}
                onChange={(e) => setSecretLabel(e.target.value)}
                disabled={disabled}
                placeholder="Имя (напр. API_KEY)"
                data-testid="secret-label-input"
                autoComplete="off"
                spellCheck={false}
                className="sm:w-44 px-2.5 py-1.5 rounded-lg text-xs font-mono bg-white dark:bg-zinc-900/90 border border-amber-200 dark:border-amber-500/30 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-hidden focus:border-amber-500"
              />
              <div className="relative flex-1">
                <input
                  ref={secretInputRef}
                  type={revealSecret ? 'text' : 'password'}
                  value={secretValue}
                  onChange={(e) => setSecretValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSubmit();
                    }
                  }}
                  disabled={disabled}
                  placeholder="Вставьте пароль, токен или ключ..."
                  data-testid="secret-value-input"
                  autoComplete="new-password"
                  spellCheck={false}
                  className="w-full pl-2.5 pr-8 py-1.5 rounded-lg text-xs font-mono bg-white dark:bg-zinc-900/90 border border-amber-200 dark:border-amber-500/30 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-hidden focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={() => setRevealSecret((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 cursor-pointer"
                  title={revealSecret ? 'Скрыть значение' : 'Показать значение'}
                >
                  {revealSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Rich Inline Editor row (supports inline image/file chips right at cursor position) */}
        <div className="relative w-full">
          <div
            ref={textareaRef}
            role="textbox"
            aria-multiline="true"
            aria-label="Поле ввода сообщения"
            contentEditable={!disabled && !isUploading}
            suppressContentEditableWarning
            data-testid="prompt-textarea"
            data-empty={prompt.length === 0 && attachments.length === 0 ? 'true' : 'false'}
            data-placeholder={
              isRunning
                ? isMobileKeyboard()
                  ? 'Добавить следующее в очередь...'
                  : projectName && !isChatMode
                  ? `Добавить следующее задание в очередь для «${projectName}»... (Enter — в очередь)`
                  : 'Добавить следующее сообщение в очередь... (Enter — в очередь)'
                : activeQuestionDock && activeQuestionDock.questions.length > 0
                ? 'Ответьте на вопрос агента выше — или напишите своё'
                : isMobileKeyboard()
                ? (projectName && !isChatMode ? `Задача для «${projectName}»...` : 'Сообщение...')
                : isChatMode
                ? `Спросите что-нибудь у ${currentModelObj?.name || 'AI'} или вставьте скриншот (Ctrl+V)...`
                : isReadOnlyMode
                ? `Режим наблюдателя (Plan Only) — вопрос по «${projectName || 'проекту'}»...`
                : projectName
                ? `Задача для «${projectName}» (${currentEngineObj?.name || 'агент'})... (Enter для отправки)`
                : `Задайте задачу для ${currentEngineObj?.name || 'агента'}... (Enter для отправки)`
            }
            onInput={syncEditorState}
            onKeyDown={handleKeyDown}
            onClick={(e) => {
              const target = e.target as HTMLElement | null;
              const removeBtn = target?.closest?.('[data-remove-attachment-id]') as HTMLElement | null;
              if (removeBtn) {
                e.preventDefault();
                e.stopPropagation();
                const attId = removeBtn.getAttribute('data-remove-attachment-id');
                if (attId) handleRemoveAttachment(attId);
                return;
              }
              const chipEl = target?.closest?.('[data-inline-attachment-id]') as HTMLElement | null;
              if (chipEl) {
                const attId = chipEl.getAttribute('data-inline-attachment-id');
                const att = attachmentsRef.current.find((a) => a.id === attId);
                if (att) {
                  const ext = att.name.split('.').pop()?.toLowerCase() || '';
                  const isImg = Boolean(att.type?.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(ext));
                  const previewUrl = att.base64 || att.uploadedUrl || '';
                  if (isImg && previewUrl) {
                    e.preventDefault();
                    e.stopPropagation();
                    setPreviewAttachment({ url: previewUrl, name: att.name, size: att.size });
                  }
                }
              }
            }}
            onPaste={async (e) => {
              if (e.clipboardData.files && e.clipboardData.files.length > 0) {
                e.preventDefault();
                await handleProcessFiles(e.clipboardData.files);
                return;
              }
              // Force plain-text paste so formatted HTML from websites/editors never pollutes the composer
              const text = e.clipboardData.getData('text/plain');
              if (text) {
                e.preventDefault();
                document.execCommand('insertText', false, text);
              }
            }}
            className={`rich-prompt-editor block w-full bg-transparent text-zinc-900 dark:text-zinc-100 text-base pl-4 pr-14 pt-3.5 pb-1.5 min-h-[58px] max-h-[196px] overflow-y-auto focus:outline-hidden leading-relaxed font-sans ${
              disabled || isUploading ? 'opacity-60 pointer-events-none' : ''
            }`}
          />

          {/* @-file Mentions & /Slash Templates Popovers */}
          <AtMentionPopup
            projectPath={!isChatMode ? projectPath : undefined}
            query={atMentionQuery}
            onSelect={handleSelectAtMention}
            onClose={() => setAtMentionQuery(null)}
          />
          <SlashTemplatesPopup
            isOpen={slashPopupOpen}
            filterQuery={slashFilter}
            onSelect={handleSelectSlashTemplate}
            onClose={() => {
              setSlashPopupOpen(false);
              setSlashFilter('');
            }}
          />

          {/* Top-right compact controls: expand height & clear */}
          <div className="absolute top-2.5 right-2.5 flex items-center gap-0.5">
            {(prompt.length > 0 || attachments.length > 0) && (
              <button
                type="button"
                onClick={handleClearPrompt}
                className="p-1.5 rounded-full text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition cursor-pointer"
                title="Очистить ввод"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              data-testid="expand-composer-btn"
              onClick={() => setIsComposerExpanded((v) => !v)}
              className="p-1.5 rounded-full text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition cursor-pointer"
              title={isComposerExpanded ? 'Свернуть поле ввода' : 'Развернуть поле ввода'}
              aria-label={isComposerExpanded ? 'Свернуть поле ввода' : 'Развернуть поле ввода'}
            >
              {isComposerExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Bottom controls toolbar in normal document flow below textarea */}
        <div
          data-testid="prompt-toolbar"
          className="px-3 sm:px-3.5 pb-3 pt-1.5 flex items-center justify-between gap-2 border-t border-transparent"
        >
          {/* Compact '+' menu button + Engine/Model selector pill */}
          <div ref={optionsContainerRef} className="relative flex items-center gap-2 min-w-0">
            {/* Unified '+' Menu Trigger */}
            <div ref={plusMenuRef} className="relative shrink-0">
              <button
                type="button"
                data-testid="composer-plus-btn"
                onClick={() => {
                  setShowOptions(false);
                  setShowPlusMenu((v) => !v);
                }}
                disabled={disabled || isUploading}
                className={`w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-full border transition cursor-pointer disabled:opacity-40 shrink-0 active:scale-95 ${
                  showPlusMenu || showSecretField || secretValue.length > 0
                    ? 'border-indigo-400/60 dark:border-indigo-400/50 bg-indigo-50/90 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                    : 'border-zinc-200/90 dark:border-white/12 bg-zinc-50/90 dark:bg-white/[0.04] hover:bg-zinc-100 dark:hover:bg-white/[0.08] text-zinc-700 dark:text-zinc-200'
                }`}
                title="Добавить файл, секрет или открыть действия"
                aria-label="Добавить к сообщению"
                aria-expanded={showPlusMenu}
              >
                <Plus className={`w-[19px] h-[19px] transition-transform duration-150 ${showPlusMenu ? 'rotate-45' : ''}`} />
              </button>

              {/* Hidden file / photo / camera inputs */}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                data-testid="file-upload-input"
                onChange={(e) => {
                  if (e.target.files) {
                    handleProcessFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) {
                    handleProcessFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) {
                    handleProcessFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />

              {/* Desktop Popover Menu (sm+) */}
              {showPlusMenu && (
                <div
                  data-testid="composer-plus-popover"
                  className="hidden sm:flex flex-col absolute bottom-full left-0 mb-2.5 w-[290px] rounded-2xl bg-white dark:bg-[#141724] border border-zinc-200/90 dark:border-white/12 shadow-2xl p-1.5 z-50 text-xs animate-in fade-in zoom-in-95 duration-120"
                >
                  <button
                    type="button"
                    data-testid="attach-file-btn"
                    onClick={() => {
                      setShowPlusMenu(false);
                      fileInputRef.current?.click();
                    }}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-white/[0.06] text-left transition cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5 font-medium text-zinc-800 dark:text-zinc-100">
                      <FileUp className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
                      <span>Файл или скриншот</span>
                    </span>
                    <span className="text-[11px] text-zinc-400 dark:text-zinc-500 shrink-0">до 25 МБ · Ctrl+V</span>
                  </button>

                  <button
                    type="button"
                    data-testid="toggle-original-photo-btn"
                    onClick={() => setSendOriginalPhoto((v) => !v)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-white/[0.06] text-left transition cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5 font-medium text-zinc-800 dark:text-zinc-100">
                      <Scan className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
                      <span>Оригинал фото</span>
                    </span>
                    <span className="flex items-center gap-1.5 text-[11px] text-zinc-400 dark:text-zinc-500 shrink-0">
                      <span>{sendOriginalPhoto ? 'вкл' : 'без сжатия'}</span>
                      {sendOriginalPhoto && <Check className="w-3.5 h-3.5 text-indigo-500" />}
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="open-slash-templates-btn"
                    onClick={() => {
                      setShowPlusMenu(false);
                      setSlashFilter('');
                      setSlashPopupOpen(true);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-white/[0.06] text-left transition cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5 font-medium text-zinc-800 dark:text-zinc-100">
                      <Sparkles className="w-4 h-4 text-indigo-500 shrink-0" />
                      <span>Шаблоны и команды</span>
                    </span>
                    <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500 shrink-0">/</span>
                  </button>

                  {!isChatMode && (
                    <button
                      type="button"
                      data-testid="toggle-secret-input-btn"
                      onClick={() => {
                        setShowPlusMenu(false);
                        setShowSecretField((prev) => {
                          const next = !prev;
                          if (next) setTimeout(() => secretInputRef.current?.focus(), 40);
                          return next;
                        });
                      }}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-white/[0.06] text-left transition cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5 font-medium text-zinc-800 dark:text-zinc-100">
                        <KeyRound className={`w-4 h-4 shrink-0 ${showSecretField || secretValue.length > 0 ? 'text-amber-500' : 'text-zinc-500 dark:text-zinc-400'}`} />
                        <span>Секрет</span>
                      </span>
                      <span className="text-[11px] text-zinc-400 dark:text-zinc-500 shrink-0">пароль, токен</span>
                    </button>
                  )}

                  <div className="my-1 border-t border-zinc-100 dark:border-white/[0.07]" />

                  <button
                    type="button"
                    onClick={() => {
                      setShowPlusMenu(false);
                      setIsComposerExpanded((v) => !v);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-white/[0.06] text-left transition cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5 font-medium text-zinc-800 dark:text-zinc-100">
                      {isComposerExpanded ? (
                        <Minimize2 className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
                      ) : (
                        <Maximize2 className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
                      )}
                      <span>{isComposerExpanded ? 'Обычный редактор' : 'Большой редактор'}</span>
                    </span>
                    <span className="text-[11px] text-zinc-400 dark:text-zinc-500 shrink-0">длинная задача</span>
                  </button>

                  {isRunning && (
                    <button
                      type="button"
                      disabled={!hasDraftContent || isUploading || isEnqueueing}
                      onClick={() => {
                        setShowPlusMenu(false);
                        handleSubmit();
                      }}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-45 text-left transition cursor-pointer disabled:cursor-not-allowed"
                    >
                      <span className="flex items-center gap-2.5 font-medium text-zinc-800 dark:text-zinc-100">
                        <ListOrdered className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
                        <span>В очередь</span>
                      </span>
                      <span className="text-[11px] text-zinc-400 dark:text-zinc-500 shrink-0">Enter</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              data-testid="engine-selector-btn"
              onClick={() => {
                setShowPlusMenu(false);
                setShowOptions((prev) => !prev);
              }}
              className={`${isVoiceActive ? 'hidden sm:flex' : 'flex'} items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-2 rounded-full border border-zinc-200/90 dark:border-white/12 bg-zinc-50/90 dark:bg-white/[0.04] hover:bg-zinc-100 dark:hover:bg-white/[0.08] text-[13px] sm:text-sm text-zinc-800 dark:text-zinc-100 transition cursor-pointer font-medium min-w-0 active:scale-[0.98] ${
                isRunning
                  ? 'max-w-[104px] sm:max-w-[280px]'
                  : hasCustomOrchestratorPair
                  ? 'max-w-[190px] sm:max-w-[390px]'
                  : 'max-w-[190px] sm:max-w-[320px]'
              }`}
              title={
                isOrchestratorSelected
                  ? `Движок: ${currentEngineObj?.name || engine} • Оркестратор: ${currentModelObj?.name || model} • Planner: ${selectedPlannerObj?.name || orchDefaults?.defaultPlanner || 'CLI'} • Executor: ${selectedExecutorObj?.name || orchDefaults?.defaultExecutor || 'CLI'}`
                  : `Движок: ${currentEngineObj?.name || engine} • Модель: ${currentModelObj?.name || model}`
              }
            >
              {getEngineIcon(engine)}
              <span className="truncate">
                {compactModelLabel}
              </span>
              {orchestratorSummaryLabel && (
                <span
                  data-testid="orchestrator-pill-summary"
                  className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md bg-indigo-500/12 dark:bg-indigo-400/15 text-indigo-700 dark:text-indigo-300 text-[10.5px] font-mono truncate max-w-[165px] shrink-0"
                >
                  {orchestratorSummaryLabel}
                </span>
              )}
              {!isChatMode && (mode === 'plan' || isReadOnlyMode) && supportsMode && (
                <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[10.5px] font-mono font-semibold shrink-0">
                  {isReadOnlyMode ? 'READ-ONLY' : 'PLAN'}
                </span>
              )}
              <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            </button>

            {/* Character & Token estimate */}
            {charCount > 0 && (
              <span
                data-testid="prompt-metrics"
                className="text-xs text-zinc-400 dark:text-zinc-500 font-mono hidden md:inline select-none shrink-0"
                title="Символов и примерный объем токенов"
              >
                {charCount} симв · ~{estimatedTokens} tok
              </span>
            )}

            {/* Responsive Engine & Model Picker: Desktop Popover (sm+) / Mobile BottomSheet (< sm) */}
            {showOptions && !isMobileViewport && (
              <div
                data-testid="engine-options-popup"
                className="absolute bottom-full mb-3 left-0 z-50 flex flex-col gap-3 text-xs bg-white dark:bg-[#12141e] border border-zinc-200 dark:border-white/10 p-3.5 rounded-2xl shadow-2xl w-[350px] max-h-[75dvh] overflow-y-auto animate-in fade-in zoom-in-95 duration-150"
              >
                {/* Mobile Drag Handle + Header */}
                <div className="flex flex-col gap-2">
                  <div className="w-10 h-1 rounded-full bg-zinc-300 dark:bg-zinc-700 mx-auto sm:hidden" />
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-zinc-800 dark:text-zinc-200 uppercase tracking-wider flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-500" />
                      Движок и модель
                    </span>
                    <div className="flex items-center gap-1">
                      {onRefreshEngines && (
                        <button
                          type="button"
                          data-testid="refresh-models-btn"
                          onClick={() => onRefreshEngines()}
                          disabled={isRefreshingEngines}
                          className="p-1.5 sm:p-1 rounded-lg text-zinc-500 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer disabled:opacity-50"
                          title="Обновить список моделей из CLI"
                        >
                          <RotateCw className={`w-3.5 h-3.5 ${isRefreshingEngines ? 'animate-spin text-indigo-500' : ''}`} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowOptions(false)}
                        className="p-1.5 sm:p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
                        title="Закрыть"
                      >
                        <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Engine Segmented Selector */}
                <div>
                  <label className="block text-[10px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1.5">
                    AI-Движок
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {availableEngines.map((eng) => {
                      const unavailable = eng.isAvailable === false;
                      const isActive = engine === eng.id;
                      return (
                        <button
                          key={eng.id}
                          type="button"
                          data-testid={`engine-option-${eng.id}`}
                          disabled={unavailable}
                          onClick={() => !unavailable && onEngineChange?.(eng.id)}
                          title={unavailable ? (eng.unavailableReason || 'Движок недоступен') : eng.name}
                          className={`px-2 py-2 sm:py-1.5 rounded-xl border text-xs font-medium flex flex-col items-center justify-center gap-0.5 transition ${
                            unavailable
                              ? 'bg-zinc-100/70 dark:bg-zinc-900/50 border-zinc-200/70 dark:border-zinc-800 text-zinc-400 dark:text-zinc-600 cursor-not-allowed opacity-70'
                              : isActive
                              ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-500 text-indigo-700 dark:text-indigo-300 shadow-2xs cursor-pointer'
                              : 'bg-zinc-50 dark:bg-zinc-800/50 border-zinc-200 dark:border-zinc-700/60 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer'
                          }`}
                        >
                          <div className="flex items-center gap-1 min-w-0 max-w-full">
                            {getEngineIcon(eng.id)}
                            <span className="truncate">{getEngineBrandLabel(eng.id)}</span>
                          </div>
                          {unavailable && (
                            <span className="text-[9px] font-mono text-zinc-400 dark:text-zinc-500 leading-none">
                              {eng.id === 'openai' ? 'нет ключа' : 'недоступен'}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Model Selector: Thumb-friendly Quick-Tap Model Cards */}
                {currentEngineObj && currentEngineObj.models.length > 0 && (
                  <div className="space-y-1.5">
                    <label className="block text-[10px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                      Модель ({currentEngineObj.models.length})
                    </label>

                    <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
                      {sortedCurrentModels.map((m) => {
                        const isSelected = m.id === model;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            data-testid={`model-card-${m.id}`}
                            data-model-id={m.id}
                            data-selected={isSelected ? 'true' : 'false'}
                            aria-pressed={isSelected}
                            onClick={() => onModelChange?.(m.id)}
                            className={`w-full text-left px-2.5 py-2 sm:py-1.5 rounded-xl border transition flex items-center justify-between gap-2 cursor-pointer focus:outline-hidden ${
                              isSelected
                                ? 'bg-indigo-50/90 dark:bg-indigo-950/50 border-indigo-400 dark:border-indigo-500/70 text-indigo-900 dark:text-indigo-200 shadow-2xs'
                                : 'bg-zinc-50/70 dark:bg-zinc-900/50 border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/70'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-medium truncate">{m.name}</div>
                              {m.description && (
                                <div className="text-[10px] text-zinc-400 dark:text-zinc-500 truncate">
                                  {m.description}
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {m.badge && (
                                <span
                                  className={`text-[9px] font-mono px-1.5 py-0.5 rounded-md border ${
                                    isSelected
                                      ? 'bg-indigo-100 dark:bg-indigo-500/20 border-indigo-300 dark:border-indigo-500/40 text-indigo-700 dark:text-indigo-300'
                                      : 'bg-zinc-100 dark:bg-zinc-800 border-zinc-200 dark:border-zinc-700 text-zinc-500 dark:text-zinc-400'
                                  }`}
                                >
                                  {m.badge}
                                </span>
                              )}
                              {isSelected && <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Orchestrator Planner + Executor Pair (shown when an Orchestrator model is active) */}
                {isOrchestratorSelected && orchestratorSubModels.length > 0 && (
                  <div
                    data-testid="orchestrator-pair-section"
                    className="p-2.5 rounded-xl border border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/60 dark:bg-indigo-950/30 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
                        <Sparkles className="w-3 h-3 text-indigo-500 shrink-0" />
                        <span>Связка оркестратора</span>
                      </span>
                      {hasCustomOrchestratorPair && (
                        <button
                          type="button"
                          data-testid="orchestrator-reset-btn"
                          onClick={() => {
                            onPlannerModelChange?.('auto');
                            onExecutorModelChange?.('auto');
                          }}
                          className="text-[10px] font-medium text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
                        >
                          Сбросить
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-1.5">
                      <div>
                        <label className="block text-[10px] font-medium text-zinc-600 dark:text-zinc-400 mb-0.5">
                          Планировщик (Planner)
                        </label>
                        <select
                          data-testid="orchestrator-planner-select"
                          value={plannerModel}
                          onChange={(e) => onPlannerModelChange?.(e.target.value)}
                          className="w-full bg-white dark:bg-[#0e1019] text-zinc-900 dark:text-zinc-100 text-[11px] rounded-lg px-2 py-1.5 border border-indigo-200/80 dark:border-indigo-500/30 focus:outline-hidden focus:border-indigo-500"
                        >
                          <option value="auto">
                            {orchDefaults?.defaultPlanner
                              ? `По умолчанию (${getCompactModelLabel(orchDefaults.defaultPlanner, '')})`
                              : 'По умолчанию (CLI)'}
                          </option>
                          {orchestratorSubModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] font-medium text-zinc-600 dark:text-zinc-400 mb-0.5">
                          Исполнитель (Executor)
                        </label>
                        <select
                          data-testid="orchestrator-executor-select"
                          value={executorModel}
                          onChange={(e) => onExecutorModelChange?.(e.target.value)}
                          className="w-full bg-white dark:bg-[#0e1019] text-zinc-900 dark:text-zinc-100 text-[11px] rounded-lg px-2 py-1.5 border border-indigo-200/80 dark:border-indigo-500/30 focus:outline-hidden focus:border-indigo-500"
                        >
                          <option value="auto">
                            {orchDefaults?.defaultExecutor
                              ? `По умолчанию (${getCompactModelLabel(orchDefaults.defaultExecutor, '')})`
                              : 'По умолчанию (CLI)'}
                          </option>
                          {orchestratorSubModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                )}

                {/* Execution Mode (shown only in Projects mode where plan / accept-edits applies) */}
                {!isChatMode && supportsMode && (
                  <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800">
                    <label className="block text-[10px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">
                      Режим работы агента
                    </label>
                    <select
                      data-testid="mode-select"
                      value={isReadOnlyMode ? 'plan' : mode}
                      disabled={isReadOnlyMode}
                      onChange={(e) => !isReadOnlyMode && onModeChange?.(e.target.value)}
                      className="w-full bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-200 text-[11px] rounded-lg px-2 py-1.5 border border-zinc-200 dark:border-zinc-700 focus:outline-hidden disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <option value="auto">Auto</option>
                      <option value="accept-edits">Accept Edits</option>
                      <option value="plan">Plan Only</option>
                    </select>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Action button(s): Session Context pill + Send / Stop + Queue */}
          <div className="shrink-0 flex items-center gap-1.5">
            {sessionContext && (() => {
              const radius = 6.5;
              const circumference = 2 * Math.PI * radius;
              const dashOffset = circumference - (Math.min(100, Math.max(0, sessionContext.percent)) / 100) * circumference;
              const ringStroke =
                sessionContext.tone === 'danger'
                  ? 'stroke-rose-500 dark:stroke-rose-400'
                  : sessionContext.tone === 'warn'
                  ? 'stroke-amber-500 dark:stroke-amber-400'
                  : 'stroke-indigo-600 dark:stroke-indigo-400';
              const barFill =
                sessionContext.tone === 'danger'
                  ? 'bg-rose-500'
                  : sessionContext.tone === 'warn'
                  ? 'bg-amber-500'
                  : 'bg-indigo-600 dark:bg-indigo-500';
              const pctText =
                sessionContext.tone === 'danger'
                  ? 'text-rose-600 dark:text-rose-400'
                  : sessionContext.tone === 'warn'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-indigo-600 dark:text-indigo-400';

              return (
                <div
                  ref={contextPopoverRef}
                  className={`relative shrink-0 ${isRunning || isVoiceActive ? 'hidden sm:block' : ''}`}
                >
                  <button
                    type="button"
                    data-testid="session-context-btn"
                    onClick={() => setShowContextPopover((prev) => !prev)}
                    className={`h-9 sm:h-10 px-2.5 sm:px-3 rounded-full border text-xs font-semibold tabular-nums flex items-center gap-1.5 transition cursor-pointer active:scale-95 ${
                      showContextPopover
                        ? 'border-indigo-400 dark:border-indigo-500/60 bg-indigo-50/90 dark:bg-indigo-500/15 text-zinc-900 dark:text-zinc-100'
                        : 'border-zinc-200/90 dark:border-white/12 bg-zinc-50/90 dark:bg-white/[0.04] hover:bg-zinc-100 dark:hover:bg-white/[0.08] text-zinc-700 dark:text-zinc-200'
                    }`}
                    title={`Контекст сессии: ${sessionContext.percent}% (${formatTokensRu(sessionContext.usedTokens)} / ${formatTokensRu(sessionContext.maxTokens)} токенов)`}
                    aria-label="Контекст сессии"
                    aria-expanded={showContextPopover}
                  >
                    <svg className="w-4 h-4 -rotate-90 shrink-0" viewBox="0 0 18 18" aria-hidden="true">
                      <circle
                        cx="9"
                        cy="9"
                        r={radius}
                        fill="none"
                        strokeWidth="2.2"
                        className="stroke-zinc-200 dark:stroke-zinc-700"
                      />
                      <circle
                        cx="9"
                        cy="9"
                        r={radius}
                        fill="none"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeDasharray={circumference}
                        strokeDashoffset={dashOffset}
                        className={`${ringStroke} transition-all duration-300`}
                      />
                    </svg>
                    <span>{sessionContext.percent}%</span>
                  </button>

                  {showContextPopover && !isMobileViewport && (
                    <div
                      data-testid="session-context-popover"
                      className="absolute bottom-full right-0 mb-2.5 z-50 w-[310px] rounded-2xl bg-white dark:bg-[#141724] border border-zinc-200/90 dark:border-white/12 shadow-2xl p-4 text-left animate-in fade-in zoom-in-95 duration-150"
                    >
                      <div className="flex items-center justify-between gap-2 mb-2.5">
                        <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          Контекст сессии
                        </span>
                        <span className={`text-sm font-bold tabular-nums ${pctText}`}>
                          {sessionContext.percent}%
                        </span>
                      </div>

                      {/* Horizontal progress bar */}
                      <div className="w-full h-1.5 rounded-full bg-zinc-200/80 dark:bg-zinc-800 overflow-hidden mb-2">
                        <div
                          className={`h-full rounded-full ${barFill} transition-all duration-300`}
                          style={{ width: `${Math.min(100, Math.max(sessionContext.percent > 0 ? 2 : 0, sessionContext.percent))}%` }}
                        />
                      </div>

                      <div
                        data-testid="session-context-tokens"
                        className="text-xs font-medium text-zinc-600 dark:text-zinc-300 tabular-nums mb-3"
                      >
                        {sessionContext.isExact ? '' : '~'}
                        {formatTokensRu(sessionContext.usedTokens)} / {formatTokensRu(sessionContext.maxTokens)} токенов
                      </div>

                      <p className="text-xs text-zinc-700 dark:text-zinc-200 leading-relaxed mb-2">
                        {sessionContext.advice}
                      </p>

                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed mb-3.5">
                        Агент сжимает контекст автоматически; для новой темы начните новую сессию.
                      </p>

                      <div className="flex flex-wrap items-center gap-2">
                        {onNewConversation && (
                          <button
                            type="button"
                            data-testid="context-new-session-btn"
                            onClick={() => {
                              setShowContextPopover(false);
                              onNewConversation();
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-200 dark:border-white/15 bg-zinc-50 hover:bg-zinc-100 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] text-xs font-medium text-zinc-800 dark:text-zinc-100 transition cursor-pointer active:scale-95"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Новая сессия</span>
                          </button>
                        )}
                        {!isChatMode && !isReadOnlyMode && (engine === 'gemini' || engine === 'claude') && (
                          <button
                            type="button"
                            data-testid="context-compact-btn"
                            disabled={Boolean(isRunning || disabled || sessionContext.usedTokens === 0)}
                            onClick={() => {
                              setShowContextPopover(false);
                              onSend('/compact', mode, effort, engine, model);
                            }}
                            title={
                              isRunning
                                ? 'Дождитесь завершения текущего шага'
                                : sessionContext.usedTokens === 0
                                ? 'Контекст пока пуст'
                                : 'Отправить /compact — сжать историю сессии для экономии токенов'
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/60 text-xs font-medium text-indigo-700 dark:text-indigo-300 transition cursor-pointer active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Minimize2 className="w-3.5 h-3.5" />
                            <span>Сжать контекст</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
            <VoiceInputButton
              disabled={disabled || isUploading}
              onTranscript={handleVoiceTranscript}
              onStatusChange={setVoiceStatus}
            />
            {isRunning ? (() => {
              const isBusy = Boolean(disabled || isUploading || isEnqueueing);
              return (
              <>
                <button
                  type="button"
                  data-testid="enqueue-prompt-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleEnqueueClick}
                  disabled={isBusy}
                  className={`h-9 sm:h-10 px-2.5 sm:px-3.5 rounded-full text-xs sm:text-[13px] font-semibold transition-all flex items-center justify-center gap-1.5 shrink-0 ${
                    isBusy
                      ? 'bg-zinc-200/90 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-500 cursor-not-allowed'
                      : hasDraftContent
                      ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm shadow-indigo-500/25 ring-1 ring-indigo-400/40 cursor-pointer active:scale-95'
                      : 'bg-indigo-50/90 dark:bg-indigo-500/12 border border-indigo-300/75 dark:border-indigo-400/35 text-indigo-700 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 cursor-pointer active:scale-95'
                  }`}
                  title={
                    isUploading || isEnqueueing
                      ? 'Добавление в очередь...'
                      : hasDraftContent
                      ? 'Добавить команду в очередь (Enter)'
                      : 'Нажмите, чтобы ввести команду в очередь'
                  }
                  aria-label="Добавить в очередь"
                >
                  {isUploading || isEnqueueing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <ListOrdered className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                      {!isVoiceActive && <span className="sm:hidden">Очередь</span>}
                      <span className="hidden sm:inline">В очередь</span>
                      {queuedTurns.length > 0 && (
                        <span
                          className={`hidden sm:inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10.5px] font-mono ${
                            hasDraftContent
                              ? 'bg-white/20 text-white'
                              : 'bg-indigo-600/15 dark:bg-indigo-400/20 text-indigo-700 dark:text-indigo-200'
                          }`}
                        >
                          {queuedTurns.length}
                        </span>
                      )}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  data-testid="stop-generation-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onStop}
                  className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-zinc-900 dark:bg-zinc-100 hover:bg-rose-600 dark:hover:bg-rose-500 hover:text-white text-white dark:text-zinc-900 transition flex items-center justify-center cursor-pointer active:scale-95 shrink-0"
                  title="Остановить выполнение"
                  aria-label="Стоп"
                >
                  <Square className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-current" />
                </button>
              </>
              );
            })() : (
              <button
                type="button"
                data-testid="send-prompt-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleSubmit}
                disabled={!hasDraftContent || disabled || isUploading}
                className="w-10 h-10 rounded-full bg-zinc-900 dark:bg-zinc-100 hover:opacity-90 disabled:bg-zinc-200 dark:disabled:bg-zinc-800 disabled:text-zinc-400 dark:disabled:text-zinc-600 text-white dark:text-zinc-900 transition-all flex items-center justify-center cursor-pointer disabled:cursor-not-allowed active:scale-95"
                title={isUploading ? 'Загрузка файлов...' : 'Отправить (Enter)'}
              >
                {isUploading ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <ArrowUp className="w-5 h-5" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
      </div>

      {/* Mobile Native Bottom Sheet for '+' Menu (< sm) */}
      {isMobileViewport && (
        <BottomSheet
          isOpen={showPlusMenu}
          onClose={() => setShowPlusMenu(false)}
          title="Добавить к сообщению"
          testId="composer-plus-sheet"
        >
          <div className="space-y-4">
            {/* 3 Quick Media Tiles: Камера / Фото / Файл */}
            <div className="grid grid-cols-3 gap-2.5">
              <button
                type="button"
                data-testid="sheet-camera-btn"
                onClick={() => {
                  setShowPlusMenu(false);
                  cameraInputRef.current?.click();
                }}
                className="flex flex-col items-center justify-center gap-2 py-4 px-2 rounded-2xl bg-white dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/[0.08] active:scale-95 transition cursor-pointer shadow-2xs"
              >
                <Camera className="w-6 h-6 text-indigo-600 dark:text-sky-400" />
                <span className="text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">Камера</span>
              </button>
              <button
                type="button"
                data-testid="sheet-photo-btn"
                onClick={() => {
                  setShowPlusMenu(false);
                  photoInputRef.current?.click();
                }}
                className="flex flex-col items-center justify-center gap-2 py-4 px-2 rounded-2xl bg-white dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/[0.08] active:scale-95 transition cursor-pointer shadow-2xs"
              >
                <Image className="w-6 h-6 text-indigo-600 dark:text-sky-400" />
                <span className="text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">Фото</span>
              </button>
              <button
                type="button"
                data-testid="sheet-file-btn"
                onClick={() => {
                  setShowPlusMenu(false);
                  fileInputRef.current?.click();
                }}
                className="flex flex-col items-center justify-center gap-2 py-4 px-2 rounded-2xl bg-white dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/[0.08] active:scale-95 transition cursor-pointer shadow-2xs"
              >
                <FileText className="w-6 h-6 text-indigo-600 dark:text-sky-400" />
                <span className="text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">Файл</span>
              </button>
            </div>

            {/* Original photo checkbox */}
            <label className="flex items-start gap-3 px-1 cursor-pointer select-none">
              <input
                type="checkbox"
                data-testid="sheet-original-photo-checkbox"
                checked={sendOriginalPhoto}
                onChange={(e) => setSendOriginalPhoto(e.target.checked)}
                className="mt-0.5 w-4.5 h-4.5 rounded border-zinc-300 dark:border-zinc-600 accent-indigo-600 cursor-pointer shrink-0"
              />
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
                  Фото в оригинале
                </div>
                <div className="text-[12px] text-zinc-500 dark:text-zinc-400 leading-snug mt-0.5">
                  Большие фото уменьшаются до 2560 px — быстрее, модели хватает
                </div>
              </div>
            </label>

            {/* Actions Card */}
            <div className="rounded-2xl bg-white dark:bg-white/[0.05] border border-zinc-200/80 dark:border-white/[0.08] divide-y divide-zinc-100 dark:divide-white/[0.07] overflow-hidden">
              {!isChatMode && (
                <button
                  type="button"
                  data-testid="sheet-secret-btn"
                  onClick={() => {
                    setShowPlusMenu(false);
                    setShowSecretField((prev) => {
                      const next = !prev;
                      if (next) setTimeout(() => secretInputRef.current?.focus(), 60);
                      return next;
                    });
                  }}
                  className="w-full flex items-center gap-3.5 px-4 py-3.5 text-left active:bg-zinc-50 dark:active:bg-white/[0.05] transition cursor-pointer"
                >
                  <KeyRound className={`w-5 h-5 shrink-0 ${showSecretField || secretValue.length > 0 ? 'text-amber-500' : 'text-indigo-600 dark:text-sky-400'}`} />
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-100">Секрет</div>
                    <div className="text-[12px] text-zinc-500 dark:text-zinc-400">
                      Пароль или токен — модель увидит только имя
                    </div>
                  </div>
                </button>
              )}

              {isRunning && (
                <button
                  type="button"
                  disabled={!hasDraftContent || isUploading || isEnqueueing}
                  onClick={() => {
                    setShowPlusMenu(false);
                    handleSubmit();
                  }}
                  className="w-full flex items-center gap-3.5 px-4 py-3.5 text-left active:bg-zinc-50 dark:active:bg-white/[0.05] disabled:opacity-45 transition cursor-pointer"
                >
                  <ListOrdered className="w-5 h-5 text-indigo-600 dark:text-sky-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-100">В очередь</div>
                    <div className="text-[12px] text-zinc-500 dark:text-zinc-400">
                      Выполнится автоматически после текущего шага
                    </div>
                  </div>
                </button>
              )}

              <button
                type="button"
                data-testid="sheet-expand-editor-btn"
                onClick={() => {
                  setShowPlusMenu(false);
                  setIsComposerExpanded((v) => !v);
                }}
                className="w-full flex items-center gap-3.5 px-4 py-3.5 text-left active:bg-zinc-50 dark:active:bg-white/[0.05] transition cursor-pointer"
              >
                {isComposerExpanded ? (
                  <Minimize2 className="w-5 h-5 text-indigo-600 dark:text-sky-400 shrink-0" />
                ) : (
                  <Maximize2 className="w-5 h-5 text-indigo-600 dark:text-sky-400 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-100">
                    {isComposerExpanded ? 'Обычный редактор' : 'Большой редактор'}
                  </div>
                  <div className="text-[12px] text-zinc-500 dark:text-zinc-400">
                    Для длинной постановки задачи
                  </div>
                </div>
              </button>
            </div>
          </div>
        </BottomSheet>
      )}

      {/* Expanded Big Editor Modal (Desktop centered modal / Mobile BottomSheet) */}
      <BottomSheet
        isOpen={isComposerExpanded}
        onClose={() => setIsComposerExpanded(false)}
        title="Большой редактор"
        subtitle={projectName && !isChatMode ? `Проект: ${projectName}` : undefined}
        maxWidthClass="sm:max-w-2xl"
        testId="expanded-editor-modal"
      >
        <div className="space-y-3">
          <textarea
            data-testid="expanded-editor-textarea"
            value={prompt}
            onChange={(e) => {
              const nextVal = e.target.value;
              setPrompt(nextVal);
              if (textareaRef.current && attachments.length === 0) {
                textareaRef.current.textContent = nextVal;
              }
              onDraftTextChange?.(nextVal);
            }}
            placeholder="Подробно опишите задачу, требования или вставьте текст..."
            autoFocus
            rows={10}
            className="w-full min-h-[240px] sm:min-h-[320px] p-3.5 rounded-2xl bg-white dark:bg-[#0d101a] border border-zinc-200 dark:border-white/10 focus:border-indigo-500/70 focus:outline-hidden text-sm sm:text-[15px] leading-relaxed text-zinc-900 dark:text-zinc-100 resize-y font-sans"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-mono text-zinc-400">
              {prompt.length} симв · ~{Math.ceil(prompt.length / 4)} tok
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsComposerExpanded(false)}
                className="px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-white/12 bg-white dark:bg-white/[0.05] hover:bg-zinc-50 dark:hover:bg-white/[0.08] text-xs font-medium text-zinc-700 dark:text-zinc-200 transition cursor-pointer"
              >
                Готово
              </button>
              <button
                type="button"
                data-testid="expanded-editor-send-btn"
                disabled={!hasDraftContent || disabled || isUploading}
                onClick={async () => {
                  setIsComposerExpanded(false);
                  await handleSubmit();
                }}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-white text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
              >
                <ArrowUp className="w-3.5 h-3.5" />
                <span>{isRunning ? 'В очередь' : 'Отправить'}</span>
              </button>
            </div>
          </div>
        </div>
      </BottomSheet>

      {/* Mobile Native BottomSheet for Engine & Model Picker (< sm) */}
      {isMobileViewport && (
        <BottomSheet
          isOpen={showOptions}
          onClose={() => setShowOptions(false)}
          title="Движок и модель"
          headerRight={
            onRefreshEngines ? (
              <button
                type="button"
                onClick={() => onRefreshEngines()}
                disabled={isRefreshingEngines}
                className="w-8 h-8 rounded-full bg-zinc-200/80 dark:bg-white/[0.08] text-zinc-600 dark:text-zinc-300 flex items-center justify-center transition cursor-pointer disabled:opacity-50"
                title="Обновить список моделей"
              >
                <RotateCw className={`w-3.5 h-3.5 ${isRefreshingEngines ? 'animate-spin text-indigo-500' : ''}`} />
              </button>
            ) : undefined
          }
          testId="engine-options-popup"
        >
          <div className="space-y-4 text-xs">
            {/* Engines */}
            {availableEngines.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider px-0.5">
                  Движок
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {availableEngines.map((eng) => {
                    const isSelected = eng.id === engine;
                    return (
                      <button
                        key={eng.id}
                        type="button"
                        disabled={!eng.isAvailable}
                        onClick={() => eng.isAvailable && onEngineChange?.(eng.id)}
                        className={`flex flex-col items-center gap-1.5 py-2.5 px-2 rounded-2xl border transition cursor-pointer ${
                          isSelected
                            ? 'bg-indigo-50 dark:bg-indigo-500/20 border-indigo-400 dark:border-indigo-400/60 text-indigo-700 dark:text-indigo-200 font-semibold'
                            : 'bg-white dark:bg-white/[0.05] border-zinc-200/80 dark:border-white/[0.08] text-zinc-700 dark:text-zinc-300'
                        } ${!eng.isAvailable ? 'opacity-40 cursor-not-allowed' : ''}`}
                      >
                        {getEngineIcon(eng.id)}
                        <span className="truncate max-w-full text-[11.5px]">{getEngineBrandLabel(eng.id)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Models (sorted minimal -> low -> medium -> high -> xhigh -> max) */}
            {sortedCurrentModels.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider px-0.5">
                  Модель ({sortedCurrentModels.length})
                </div>
                <div className="rounded-2xl bg-white dark:bg-white/[0.05] border border-zinc-200/80 dark:border-white/[0.08] divide-y divide-zinc-100 dark:divide-white/[0.06] overflow-hidden">
                  {sortedCurrentModels.map((m) => {
                    const isSelected = m.id === model;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          onModelChange?.(m.id);
                          setShowOptions(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-3.5 py-3 text-left transition cursor-pointer ${
                          isSelected
                            ? 'bg-indigo-50/80 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 font-semibold'
                            : 'text-zinc-800 dark:text-zinc-200 active:bg-zinc-50 dark:active:bg-white/[0.04]'
                        }`}
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="truncate text-[13.5px]">{m.name}</span>
                          {m.badge && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-zinc-100 dark:bg-white/[0.08] text-zinc-500 dark:text-zinc-400 shrink-0">
                              {m.badge}
                            </span>
                          )}
                        </div>
                        {isSelected && <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Execution mode (Projects mode) */}
            {!isChatMode && supportsMode && (
              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider px-0.5">
                  Режим работы агента
                </label>
                <select
                  value={isReadOnlyMode ? 'plan' : mode}
                  disabled={isReadOnlyMode}
                  onChange={(e) => !isReadOnlyMode && onModeChange?.(e.target.value)}
                  className="w-full bg-white dark:bg-white/[0.06] text-zinc-900 dark:text-zinc-100 text-sm rounded-xl px-3 py-2.5 border border-zinc-200 dark:border-white/10 focus:outline-hidden disabled:opacity-50"
                >
                  <option value="auto">Auto</option>
                  <option value="accept-edits">Accept Edits</option>
                  <option value="plan">Plan Only</option>
                </select>
              </div>
            )}
          </div>
        </BottomSheet>
      )}

      {/* Mobile Native BottomSheet for Session Context (< sm) */}
      {isMobileViewport && sessionContext && (
        <BottomSheet
          isOpen={showContextPopover}
          onClose={() => setShowContextPopover(false)}
          title="Контекст сессии"
          testId="session-context-popover"
        >
          <div className="space-y-3.5 text-left">
            <div className="rounded-2xl bg-white dark:bg-white/[0.05] border border-zinc-200/80 dark:border-white/[0.08] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-sm font-semibold">
                <span className="text-zinc-700 dark:text-zinc-200">Заполненность</span>
                <span className="font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                  {sessionContext.percent}%
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-zinc-200/80 dark:bg-zinc-800 overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    sessionContext.tone === 'danger'
                      ? 'bg-rose-500'
                      : sessionContext.tone === 'warn'
                      ? 'bg-amber-500'
                      : 'bg-indigo-600 dark:bg-indigo-500'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(sessionContext.percent > 0 ? 2 : 0, sessionContext.percent))}%` }}
                />
              </div>
              <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400 tabular-nums">
                {sessionContext.isExact ? '' : '~'}
                {formatTokensRu(sessionContext.usedTokens)} / {formatTokensRu(sessionContext.maxTokens)} токенов
              </div>
              <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
                {sessionContext.advice}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {onNewConversation && (
                <button
                  type="button"
                  onClick={() => {
                    setShowContextPopover(false);
                    onNewConversation();
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-zinc-200 dark:border-white/12 bg-white dark:bg-white/[0.06] text-xs font-semibold text-zinc-800 dark:text-zinc-100 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Новая сессия</span>
                </button>
              )}
              {!isChatMode && !isReadOnlyMode && (engine === 'gemini' || engine === 'claude') && (
                <button
                  type="button"
                  disabled={Boolean(isRunning || disabled || sessionContext.usedTokens === 0)}
                  onClick={() => {
                    setShowContextPopover(false);
                    onSend('/compact', mode, effort, engine, model);
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-45"
                >
                  <Minimize2 className="w-4 h-4" />
                  <span>Сжать контекст</span>
                </button>
              )}
            </div>
          </div>
        </BottomSheet>
      )}

      {/* Composer Attached Image Preview Lightbox */}
      {previewAttachment && (
        <div
          data-testid="composer-image-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={previewAttachment.name}
          onClick={() => setPreviewAttachment(null)}
          className="fixed inset-0 z-[120] bg-black/85 backdrop-blur-md flex flex-col items-center justify-center p-4 sm:p-8 animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-[92vw] max-h-[88vh] flex flex-col items-center"
          >
            <div className="w-full flex items-center justify-between gap-4 mb-3 text-white text-xs">
              <div className="min-w-0">
                <div className="font-mono truncate max-w-[60vw]">{previewAttachment.name}</div>
                <div className="text-[10.5px] text-white/60 font-mono">{formatFileSize(previewAttachment.size)}</div>
              </div>
              <button
                type="button"
                data-testid="composer-image-lightbox-close"
                onClick={() => setPreviewAttachment(null)}
                className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 transition cursor-pointer shrink-0"
                aria-label="Закрыть просмотр"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={previewAttachment.url}
              alt={previewAttachment.name}
              className="max-w-[90vw] max-h-[78vh] w-auto h-auto object-contain rounded-xl shadow-2xl border border-white/10"
            />
          </div>
        </div>
      )}
    </div>
  );
};
