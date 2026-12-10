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
  Maximize2
} from 'lucide-react';
import { AIEngine, Project, QueuedTurn, SecretPayload } from '../types.ts';
import { uploadChatFiles } from '../services/api.ts';
import { AgentPlan } from '../services/agentPlan.ts';
import { AgentPlanCard } from './AgentPlanCard.tsx';
import { ExtractedQuestion } from '../services/interactiveQuestions.ts';
import { InteractiveQuestionsCard } from './InteractiveQuestionsCard.tsx';
import { SessionContextInfo, formatTokensRu } from '../services/sessionContext.ts';
import { getActiveJokes, loadServerJokes, pickNextJokeIndex } from '../services/agentHumor.ts';

interface LocalAttachment {
  id: string;
  name: string;
  size: number;
  type: string;
  base64: string;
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
  restoredDraft?: { id: number; text: string } | null;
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
  isRefreshingEngines = false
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
  const [isDragOver, setIsDragOver] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isEnqueueing, setIsEnqueueing] = useState(false);
  const [emptyQueueHint, setEmptyQueueHint] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isQueueCollapsed, setIsQueueCollapsed] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [jokesList, setJokesList] = useState<string[]>(() => getActiveJokes());
  const [jokeIndex, setJokeIndex] = useState<number>(() => Math.floor(Math.random() * getActiveJokes().length));
  const [showContextPopover, setShowContextPopover] = useState(false);
  const [isComposerExpanded, setIsComposerExpanded] = useState(false);
  const emptyQueueHintTimerRef = useRef<number | null>(null);
  const runningStartedAtRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const contextPopoverRef = useRef<HTMLDivElement>(null);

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

  // Rotate humorous working phrases continuously while agent is running (always on in all modes)
  useEffect(() => {
    if (!isRunning) return;
    setJokeIndex((prev) => pickNextJokeIndex(prev, jokesList.length));
    const jokeTimer = window.setInterval(() => {
      setJokeIndex((prev) => pickNextJokeIndex(prev, jokesList.length));
    }, 5500);
    return () => window.clearInterval(jokeTimer);
  }, [isRunning, jokesList.length]);

  // Close session context popover on outside click or Escape
  useEffect(() => {
    if (!showContextPopover) return;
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
  }, [showContextPopover]);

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
    setHistoryIndex(-1);
    setAttachments((prev) => {
      const next = prev.filter((a) => presentIds.has(a.id));
      return next.length === prev.length ? prev : next;
    });
  };

  // Restore prompt text synchronously before paint if user cancelled a mismatch confirmation
  const lastRestoredDraftIdRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (
      restoredDraft &&
      typeof restoredDraft.text === 'string' &&
      restoredDraft.id !== lastRestoredDraftIdRef.current
    ) {
      lastRestoredDraftIdRef.current = restoredDraft.id;
      setEditorPlainText(restoredDraft.text);
      setTimeout(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
        }
      }, 20);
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

  // Close options popup on outside click or Escape
  useEffect(() => {
    if (!showOptions) return;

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
  }, [showOptions]);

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

  const insertInlineChipNode = (att: LocalAttachment) => {
    const el = textareaRef.current;
    if (!el) return;

    const chip = document.createElement('span');
    chip.setAttribute('contenteditable', 'false');
    chip.setAttribute('data-inline-attachment-id', att.id);
    chip.setAttribute('data-testid', `attachment-chip-${att.id}`);
    chip.className = 'inline-attach-chip';

    const ext = att.name.split('.').pop()?.toLowerCase() || '';
    const isImage = att.type?.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(ext);

    if (isImage) {
      const img = document.createElement('img');
      img.src = att.base64;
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
    sizeSpan.textContent = formatFileSize(att.size);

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

    const spacer = document.createTextNode(' ');

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(spacer);
      range.insertNode(chip);
      range.setStartAfter(spacer);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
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
    el.focus();
  };

  const handleProcessFiles = async (files: FileList | File[]) => {
    const fileList = Array.from(files);
    if (fileList.length === 0) return;

    const newAttachments: LocalAttachment[] = [];
    for (const f of fileList) {
      if (f.size > 25 * 1024 * 1024) {
        setLocalError(`Файл «${f.name}» превышает лимит 25 MB`);
        continue;
      }
      const base64 = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.readAsDataURL(f);
      });
      const att: LocalAttachment = {
        id: crypto.randomUUID(),
        name: f.name || 'image.png',
        size: f.size,
        type: f.type,
        base64
      };
      newAttachments.push(att);
      insertInlineChipNode(att);
    }
    setAttachments((prev) => [...prev, ...newAttachments]);
  };

  const handleRemoveAttachment = (id: string) => {
    const el = textareaRef.current;
    if (el) {
      const chip = el.querySelector(`[data-inline-attachment-id="${CSS.escape(id)}"]`);
      if (chip) chip.remove();
    }
    setAttachments((prev) => prev.filter((a) => a.id !== id));
    syncEditorState();
  };

  const handleSubmit = async (): Promise<boolean> => {
    const { withSlots, plainText, presentIds } = serializeEditor(textareaRef.current);
    const trimmed = plainText.trim();
    const activeAttachments = attachments.filter((a) => presentIds.has(a.id));
    const hasSecret = !isChatMode && secretValue.length > 0;
    // Allow submitting while isRunning — server enqueues the prompt in FIFO order
    if ((!trimmed && activeAttachments.length === 0 && !hasSecret) || disabled || isUploading || isEnqueueing) {
      return false;
    }

    setLocalError(null);
    setEmptyQueueHint(false);
    let promptToSend = withSlots.trim();

    if (activeAttachments.length > 0) {
      setIsUploading(true);
      try {
        const payload = activeAttachments.map((a) => ({
          name: a.name,
          type: a.type,
          size: a.size,
          data: a.base64
        }));
        const uploadRes = await uploadChatFiles(payload);
        if (uploadRes.success && uploadRes.files) {
          // Replace inline [[FILE_SLOT:<id>]] markers with [[INLINE_ATTACH:<1-based-idx>|<name>]]
          let inlinedText = promptToSend;
          activeAttachments.forEach((att, idx) => {
            const uploaded = uploadRes.files?.[idx];
            const safeName = (uploaded?.name || att.name).replace(/\|/g, '_');
            inlinedText = inlinedText.replace(
              `[[FILE_SLOT:${att.id}]]`,
              `\n[[INLINE_ATTACH:${idx + 1}|${safeName}]]\n`
            );
          });
          inlinedText = inlinedText.replace(/\n{3,}/g, '\n\n').trim();

          const fileDescriptions = uploadRes.files
            .map((f) => {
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
      } catch (err: any) {
        console.error('Failed to upload files:', err);
        setLocalError('Не удалось загрузить файлы: ' + (err.message || 'Ошибка сети'));
        setIsUploading(false);
        return false;
      } finally {
        setIsUploading(false);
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

    setHistoryIndex(-1);
    tempDraftRef.current = '';
    setShowOptions(false);
    const sendPromise = onSend(promptToSend, mode, effort, engine, model, secretPayload);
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
    prompt.trim() || attachments.length > 0 || (!isChatMode && secretValue.length > 0)
  );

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
    <div className="bg-white/95 dark:bg-[#090a10]/95 backdrop-blur-xl px-3 pt-1.5 sm:px-6 sm:pt-2 pb-safe-composer transition-colors">
      {/* Mobile Backdrop for Model Bottom Sheet */}
      {showOptions && (
        <div
          onClick={() => setShowOptions(false)}
          className="fixed inset-0 bg-black/50 backdrop-blur-xs z-40 sm:hidden"
          aria-hidden="true"
        />
      )}

      {/* Centered container matching exact response width (max-w-3xl) */}
      <div className="max-w-3xl mx-auto w-full space-y-2" data-testid="prompt-input-container">
      {/* Airy Minimalist Live Running Status Line (strictly above plan / prompt input) */}
      {isRunning && (
        <div
          data-testid="agent-running-status-bar"
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-3 px-1.5 py-1"
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {/* Animated living AI sparkle orb */}
            <span
              data-testid="agent-running-sparkle-orb"
              className="relative flex items-center justify-center w-7 h-7 shrink-0"
              aria-hidden="true"
            >
              <span className="agent-orb-aura absolute inset-0.5 rounded-full" />
              <svg
                viewBox="0 0 28 28"
                className="relative w-6 h-6 overflow-visible drop-shadow-[0_0_6px_rgba(168,85,247,0.45)]"
                fill="none"
              >
                <defs>
                  <linearGradient id="agentSparkleGrad" x1="4" y1="4" x2="24" y2="24" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#ec4899" />
                    <stop offset="50%" stopColor="#8b5cf6" />
                    <stop offset="100%" stopColor="#3b82f6" />
                  </linearGradient>
                  <linearGradient id="agentTwinkleGrad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#f472b6" />
                    <stop offset="100%" stopColor="#6366f1" />
                  </linearGradient>
                </defs>
                {/* Main 4-point Gemini-style breathing & rotating star */}
                <path
                  className="agent-star-main"
                  d="M14 4.2C14.7 9.6 18.4 13.3 23.8 14C18.4 14.7 14.7 18.4 14 23.8C13.3 18.4 9.6 14.7 4.2 14C9.6 13.3 13.3 9.6 14 4.2Z"
                  fill="url(#agentSparkleGrad)"
                />
                {/* Top-right micro-sparkle */}
                <path
                  className="agent-star-twinkle-a"
                  d="M22.2 2.5C22.45 4.4 23.6 5.55 25.5 5.8C23.6 6.05 22.45 7.2 22.2 9.1C21.95 7.2 20.8 6.05 18.9 5.8C20.8 5.55 21.95 4.4 22.2 2.5Z"
                  fill="url(#agentTwinkleGrad)"
                />
                {/* Bottom-left micro-sparkle */}
                <path
                  className="agent-star-twinkle-b"
                  d="M5.6 19.6C5.8 21.1 6.7 22 8.2 22.2C6.7 22.4 5.8 23.3 5.6 24.8C5.4 23.3 4.5 22.4 3 22.2C4.5 22 5.4 21.1 5.6 19.6Z"
                  fill="url(#agentTwinkleGrad)"
                />
              </svg>
            </span>

            <div className="min-w-0 flex-1">
              <span
                key={jokeIndex}
                data-testid="agent-running-joke"
                className="block text-[13.5px] font-medium tracking-[-0.01em] text-zinc-800 dark:text-zinc-100 leading-snug break-words animate-in fade-in duration-300"
                title={
                  runningStatus?.detail
                    ? `${runningStatus.label} · ${runningStatus.detail}`
                    : runningStatus?.label || jokesList[jokeIndex % jokesList.length]
                }
              >
                {jokesList[jokeIndex % jokesList.length]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0 text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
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
            className={`rich-prompt-editor block w-full bg-transparent text-zinc-900 dark:text-zinc-100 text-base pl-4 pr-14 pt-3.5 pb-1.5 min-h-[58px] overflow-y-auto focus:outline-hidden leading-relaxed font-sans ${
              isComposerExpanded ? 'max-h-[420px]' : 'max-h-[196px]'
            } ${disabled || isUploading ? 'opacity-60 pointer-events-none' : ''}`}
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
          {/* Engine/Model selector pill + Attach button */}
          <div ref={optionsContainerRef} className="relative flex items-center gap-2 min-w-0">
            <button
              type="button"
              data-testid="engine-selector-btn"
              onClick={() => setShowOptions((prev) => !prev)}
              className={`flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-2 rounded-full border border-zinc-200/90 dark:border-white/12 bg-zinc-50/90 dark:bg-white/[0.04] hover:bg-zinc-100 dark:hover:bg-white/[0.08] text-[13px] sm:text-sm text-zinc-800 dark:text-zinc-100 transition cursor-pointer font-medium min-w-0 active:scale-[0.98] ${
                isRunning
                  ? 'max-w-[96px] sm:max-w-[280px]'
                  : hasCustomOrchestratorPair
                  ? 'max-w-[210px] sm:max-w-[390px]'
                  : 'max-w-[210px] sm:max-w-[320px]'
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

            {/* Paperclip button to attach files */}
            <button
              type="button"
              data-testid="attach-file-btn"
              onClick={() => fileInputRef.current?.click()}
              disabled={disabled || isUploading}
              className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-50/80 dark:bg-white/[0.03] hover:bg-zinc-200/70 dark:hover:bg-white/10 text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white transition cursor-pointer disabled:opacity-40 shrink-0 active:scale-95"
              title="Прикрепить файл (код, документ, изображение или лог)"
              aria-label="Прикрепить файл"
            >
              <Paperclip className="w-[18px] h-[18px] sm:w-[19px] sm:h-[19px]" />
            </button>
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

            {/* Secret input toggle button (Projects mode only — hidden in AI Chat) */}
            {!isChatMode && (
              <button
                type="button"
                data-testid="toggle-secret-input-btn"
                onClick={() => {
                  setShowSecretField((prev) => {
                    const next = !prev;
                    if (next) {
                      setTimeout(() => secretInputRef.current?.focus(), 30);
                    }
                    return next;
                  });
                }}
                disabled={disabled || isUploading}
                className={`h-9 w-9 sm:w-auto sm:h-10 sm:px-3 flex items-center justify-center gap-1.5 rounded-full text-[13px] font-medium transition cursor-pointer disabled:opacity-40 shrink-0 active:scale-95 ${
                  showSecretField || secretValue.length > 0
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-400/40'
                    : 'border border-zinc-200/80 dark:border-white/10 bg-zinc-50/80 dark:bg-white/[0.03] hover:bg-zinc-200/70 dark:hover:bg-white/10 text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                }`}
                title="Передать секрет (пароль, токен или ключ) через защищённое поле"
                aria-label="Передать секрет"
              >
                <KeyRound className="w-[18px] h-[18px]" />
                <span className="hidden sm:inline">Секрет</span>
              </button>
            )}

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

            {/* Responsive Engine & Model Picker: Mobile Bottom Sheet (< sm) / Desktop Popover (sm+) */}
            {showOptions && (
              <div
                data-testid="engine-options-popup"
                className="fixed inset-x-2.5 bottom-2.5 sm:inset-auto sm:absolute sm:bottom-full sm:mb-3 sm:left-0 z-50 flex flex-col gap-3 text-xs bg-white dark:bg-[#12141e] border border-zinc-200 dark:border-white/10 p-3.5 sm:p-3.5 rounded-2xl shadow-2xl sm:w-[350px] max-h-[82dvh] overflow-y-auto pb-safe sm:pb-3.5 animate-in fade-in duration-150"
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
                      {currentEngineObj.models.map((m) => {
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
                <div ref={contextPopoverRef} className="relative">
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

                  {showContextPopover && (
                    <div
                      data-testid="session-context-popover"
                      className="fixed inset-x-3 bottom-24 sm:inset-auto sm:absolute sm:bottom-full sm:right-0 sm:mb-2.5 z-50 sm:w-[310px] rounded-2xl bg-white dark:bg-[#141724] border border-zinc-200/90 dark:border-white/12 shadow-2xl p-4 text-left animate-in fade-in duration-150"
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
                      <span className="sm:hidden">Очередь</span>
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
    </div>
  );
};
