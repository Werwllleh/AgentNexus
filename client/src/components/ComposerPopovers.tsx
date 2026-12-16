import React, { useState, useEffect, useRef } from 'react';
import {
  FileCode,
  Folder,
  Sparkles,
  Plus,
  Trash2,
  Mic,
  Square,
  Loader2,
  X,
  Check,
  Lock,
  ChevronUp
} from 'lucide-react';
import {
  ProjectSearchFileItem,
  SavedPromptTemplate,
  searchProjectFilesApi,
  fetchSavedPrompts,
  savePromptTemplate,
  deletePromptTemplate,
  transcribeVoiceAudioApi
} from '../services/api.ts';

export const BUILTIN_SLASH_TEMPLATES: Array<{
  id: string;
  slashCommand: string;
  title: string;
  content: string;
  builtin: true;
}> = [
  {
    id: 'builtin-commit',
    slashCommand: 'commit',
    title: 'Коммит и пуш',
    content: 'Сделай коммит и пуш всех текущих изменений, предварительно проверь отсутствие секретов',
    builtin: true,
  },
  {
    id: 'builtin-audit',
    slashCommand: 'audit',
    title: 'Аудит безопасности и ошибок',
    content: 'Проведи общий аудит кода на ошибки, уязвимости безопасности и утечки секретов, поправь сразу',
    builtin: true,
  },
  {
    id: 'builtin-review',
    slashCommand: 'review',
    title: 'Ревью текущих изменений',
    content: 'Сделай подробное код-ревью текущих незакоммиченных изменений (git diff), без правок кода',
    builtin: true,
  },
  {
    id: 'builtin-mobile',
    slashCommand: 'mobile',
    title: 'Проверка мобильной вёрстки',
    content: 'Проверь текущие изменения в Playwright на мобильном (390x844) и десктопе (1280x800)',
    builtin: true,
  },
  {
    id: 'builtin-explain',
    slashCommand: 'explain',
    title: 'Объяснить без правок',
    content: 'Объясни, как устроен этот модуль и какие есть риски, не внося изменений в код',
    builtin: true,
  },
];

interface AtMentionPopupProps {
  projectPath?: string;
  query: string | null; // null = closed
  onSelect: (relativePath: string) => void;
  onClose: () => void;
}

export const AtMentionPopup: React.FC<AtMentionPopupProps> = ({
  projectPath,
  query,
  onSelect,
  onClose,
}) => {
  const [items, setItems] = useState<ProjectSearchFileItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (query === null || !projectPath) {
      setItems([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      searchProjectFilesApi(projectPath, query, 12).then((res) => {
        if (cancelled) return;
        setItems(res);
        setActiveIndex(0);
        setLoading(false);
      });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [projectPath, query]);

  useEffect(() => {
    if (query === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown' && items.length > 0) {
        e.preventDefault();
        setActiveIndex((i) => (i + 1) % items.length);
      } else if (e.key === 'ArrowUp' && items.length > 0) {
        e.preventDefault();
        setActiveIndex((i) => (i - 1 + items.length) % items.length);
      } else if ((e.key === 'Enter' || e.key === 'Tab') && items[activeIndex]) {
        e.preventDefault();
        e.stopPropagation();
        onSelect(items[activeIndex].relativePath);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [query, items, activeIndex, onSelect, onClose]);

  if (query === null || !projectPath) return null;

  return (
    <div
      data-testid="at-mention-popup"
      className="absolute bottom-full left-3 right-3 sm:right-auto sm:w-[420px] mb-2 z-50 rounded-2xl border border-zinc-200 dark:border-white/12 bg-white dark:bg-[#141722] shadow-2xl overflow-hidden animate-in fade-in slide-in-from-bottom-1 duration-120"
    >
      <div className="px-3 py-2 border-b border-zinc-100 dark:border-white/[0.07] flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
        <span>Упомянуть файл проекта (@{query})</span>
        {loading && <Loader2 className="w-3 h-3 animate-spin text-indigo-500" />}
      </div>
      <div className="max-h-56 overflow-y-auto py-1">
        {items.length === 0 && !loading ? (
          <div className="px-3 py-4 text-center text-xs text-zinc-400">Файлы не найдены</div>
        ) : (
          items.map((item, idx) => (
            <button
              key={item.path}
              type="button"
              data-testid="at-mention-item"
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(item.relativePath);
              }}
              className={`w-full px-3 py-2 text-left flex items-center gap-2 text-xs transition cursor-pointer ${
                idx === activeIndex
                  ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                  : 'text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
              }`}
            >
              {item.isDirectory ? (
                <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              ) : (
                <FileCode className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              )}
              <span className="font-mono truncate flex-1">{item.relativePath}</span>
            </button>
          ))
        )}
      </div>
    </div>
  );
};

interface SlashTemplatesPopupProps {
  isOpen: boolean;
  filterQuery: string;
  onSelect: (content: string) => void;
  onClose: () => void;
}

export const SlashTemplatesPopup: React.FC<SlashTemplatesPopupProps> = ({
  isOpen,
  filterQuery,
  onSelect,
  onClose,
}) => {
  const [customPrompts, setCustomPrompts] = useState<SavedPromptTemplate[]>([]);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSlash, setNewSlash] = useState('');
  const [newContent, setNewContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!isOpen) {
      setCreating(false);
      return;
    }
    fetchSavedPrompts().then(setCustomPrompts);
  }, [isOpen]);

  const q = filterQuery.trim().toLowerCase();
  const combined = [
    ...customPrompts.map((p) => ({ ...p, builtin: false as const })),
    ...BUILTIN_SLASH_TEMPLATES,
  ].filter(
    (p) =>
      !q ||
      p.slashCommand.toLowerCase().includes(q) ||
      p.title.toLowerCase().includes(q) ||
      p.content.toLowerCase().includes(q)
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [filterQuery, isOpen]);

  useEffect(() => {
    if (!isOpen || creating) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown' && combined.length > 0) {
        e.preventDefault();
        setActiveIndex((i) => (i + 1) % combined.length);
      } else if (e.key === 'ArrowUp' && combined.length > 0) {
        e.preventDefault();
        setActiveIndex((i) => (i - 1 + combined.length) % combined.length);
      } else if ((e.key === 'Enter' || e.key === 'Tab') && combined[activeIndex]) {
        e.preventDefault();
        e.stopPropagation();
        onSelect(combined[activeIndex].content);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, creating, combined, activeIndex, onSelect, onClose]);

  if (!isOpen) return null;

  const handleSaveNew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newContent.trim() || saving) return;
    setSaving(true);
    try {
      const res = await savePromptTemplate({
        title: newTitle.trim(),
        slashCommand: newSlash.trim(),
        content: newContent.trim(),
      });
      if (res.success && res.prompt) {
        setCustomPrompts((prev) => [res.prompt, ...prev]);
        setNewTitle('');
        setNewSlash('');
        setNewContent('');
        setCreating(false);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCustom = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    await deletePromptTemplate(id);
    setCustomPrompts((prev) => prev.filter((p) => p.id !== id));
  };

  return (
    <div
      data-testid="slash-templates-popup"
      className="absolute bottom-full left-3 right-3 sm:right-auto sm:w-[440px] mb-2 z-50 rounded-2xl border border-zinc-200 dark:border-white/12 bg-white dark:bg-[#141722] shadow-2xl overflow-hidden animate-in fade-in slide-in-from-bottom-1 duration-120"
    >
      <div className="px-3 py-2 border-b border-zinc-100 dark:border-white/[0.07] flex items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-zinc-700 dark:text-zinc-200 flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
          <span>Слэш-команды и шаблоны</span>
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="slash-new-template-btn"
            onClick={() => setCreating((v) => !v)}
            className="px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-[11px] font-medium inline-flex items-center gap-1 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 transition cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>{creating ? 'Список' : 'Свой шаблон'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
            aria-label="Закрыть"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {creating ? (
        <form onSubmit={handleSaveNew} className="p-3 space-y-2 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              data-testid="slash-template-title-input"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Название шаблона"
              required
              className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-white/12 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 focus:outline-hidden focus:border-indigo-500"
            />
            <input
              type="text"
              data-testid="slash-template-cmd-input"
              value={newSlash}
              onChange={(e) => setNewSlash(e.target.value)}
              placeholder="Команда (напр. deploy)"
              className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-white/12 bg-zinc-50 dark:bg-zinc-900 font-mono text-zinc-900 dark:text-zinc-100 focus:outline-hidden focus:border-indigo-500"
            />
          </div>
          <textarea
            data-testid="slash-template-content-input"
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            placeholder="Текст промпта..."
            rows={3}
            required
            className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-white/12 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 focus:outline-hidden focus:border-indigo-500 resize-none"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-white/12 text-zinc-600 dark:text-zinc-300 cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="submit"
              data-testid="slash-template-save-btn"
              disabled={saving}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Сохранить</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="max-h-64 overflow-y-auto py-1">
          {combined.length === 0 ? (
            <div className="px-3 py-4 text-center text-xs text-zinc-400">Ничего не найдено</div>
          ) : (
            combined.map((item, idx) => (
              <div
                key={item.id}
                data-testid="slash-template-item"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelect(item.content);
                }}
                className={`px-3 py-2 flex items-start justify-between gap-2 text-xs transition cursor-pointer ${
                  idx === activeIndex
                    ? 'bg-indigo-50 dark:bg-indigo-500/15'
                    : 'hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {item.slashCommand && (
                      <span className="font-mono text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                        /{item.slashCommand}
                      </span>
                    )}
                    <span className="font-medium text-zinc-800 dark:text-zinc-100 truncate">
                      {item.title}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                    {item.content}
                  </p>
                </div>
                {!item.builtin && (
                  <button
                    type="button"
                    onMouseDown={(e) => handleDeleteCustom(e, item.id)}
                    className="p-1 rounded text-zinc-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer shrink-0"
                    title="Удалить шаблон"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

interface VoiceInputButtonProps {
  disabled?: boolean;
  onTranscript: (text: string) => void;
  onStatusChange?: (status: 'idle' | 'recording' | 'transcribing') => void;
}

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'audio/webm';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

function formatRecSeconds(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const VoiceInputButton: React.FC<VoiceInputButtonProps> = ({ disabled, onTranscript, onStatusChange }) => {
  const [status, setStatus] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [isLocked, setIsLocked] = useState(false);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [elapsedSec, setElapsedSec] = useState(0);
  const [livePreview, setLivePreview] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);

  useEffect(() => {
    onStatusChange?.(status);
  }, [status, onStatusChange]);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const speechRecRef = useRef<any>(null);
  const activeModeRef = useRef<'speech' | 'recorder' | null>(null);
  const speechUnavailableRef = useRef<boolean>(false);
  const speechFinalRef = useRef<string>('');
  const speechInterimRef = useRef<string>('');
  const stoppingRef = useRef<boolean>(false);
  const cancelledRef = useRef<boolean>(false);
  const timerRef = useRef<number | null>(null);
  const startingRef = useRef<boolean>(false);
  const isLockedRef = useRef<boolean>(false);
  const pointerDownRef = useRef<{ pointerId: number; startX: number; startY: number; startedAt: number } | null>(null);
  const releasedBeforeStartRef = useRef<boolean>(false);

  const LOCK_SLIDE_Y = 48;
  const CANCEL_SLIDE_X = 72;
  const QUICK_TAP_MS = 280;

  const getSpeechRecognitionCtor = (): any => {
    if (typeof window === 'undefined') return null;
    return (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null;
  };

  const supportsSpeechApi = Boolean(getSpeechRecognitionCtor());
  const supportsMediaRecorder =
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined';

  const stopTracksAndTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
  };

  const startElapsedTimer = (onAutoStop: () => void) => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
    }
    setElapsedSec(0);
    timerRef.current = window.setInterval(() => {
      setElapsedSec((prev) => {
        if (prev >= 179) {
          onAutoStop();
        }
        return prev + 1;
      });
    }, 1000);
  };

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      stoppingRef.current = true;
      try {
        if (speechRecRef.current) {
          speechRecRef.current.abort();
          speechRecRef.current = null;
        }
      } catch {
        // ignore
      }
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {
        // ignore
      }
      stopTracksAndTimer();
    };
  }, []);

  if (!supportsSpeechApi && !supportsMediaRecorder) return null;

  const showTempError = (msg: string) => {
    setVoiceError(msg);
    window.setTimeout(() => {
      setVoiceError((cur) => (cur === msg ? null : cur));
    }, 3500);
  };

  const resetGestureState = () => {
    pointerDownRef.current = null;
    releasedBeforeStartRef.current = false;
    isLockedRef.current = false;
    setIsLocked(false);
    setDragOffset({ x: 0, y: 0 });
  };

  const lockRecording = () => {
    if (isLockedRef.current) return;
    isLockedRef.current = true;
    setIsLocked(true);
    setDragOffset({ x: 0, y: 0 });
    pointerDownRef.current = null;
    try {
      navigator.vibrate?.(15);
    } catch {
      // ignore
    }
  };

  const finishSpeechSession = () => {
    stopTracksAndTimer();
    const combined = `${speechFinalRef.current} ${speechInterimRef.current}`.replace(/\s+/g, ' ').trim();
    speechFinalRef.current = '';
    speechInterimRef.current = '';
    speechRecRef.current = null;
    activeModeRef.current = null;
    stoppingRef.current = false;
    setLivePreview('');
    resetGestureState();
    setStatus('idle');
    setElapsedSec(0);

    if (cancelledRef.current) return;
    if (combined) {
      onTranscript(combined);
    } else {
      showTempError('Речь не распознана');
    }
  };

  const startSpeechRecognition = (initialLocked = false): boolean => {
    const SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor || speechUnavailableRef.current) return false;

    try {
      const rec = new SpeechCtor();
      rec.lang = 'ru-RU';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      speechFinalRef.current = '';
      speechInterimRef.current = '';
      stoppingRef.current = false;
      cancelledRef.current = false;
      activeModeRef.current = 'speech';
      speechRecRef.current = rec;
      setLivePreview('');

      rec.onresult = (event: any) => {
        if (cancelledRef.current) return;
        let sessionFinal = '';
        let interim = '';
        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          const text = String(result?.[0]?.transcript || '');
          if (result.isFinal) {
            sessionFinal += (sessionFinal ? ' ' : '') + text.trim();
          } else {
            interim += (interim ? ' ' : '') + text.trim();
          }
        }
        // Keep previously committed finals across mobile auto-restarts
        const base = speechFinalRef.current;
        const mergedFinal = sessionFinal
          ? base && !sessionFinal.startsWith(base)
            ? `${base} ${sessionFinal}`.trim()
            : sessionFinal
          : base;
        if (sessionFinal) {
          speechFinalRef.current = mergedFinal;
        }
        speechInterimRef.current = interim;
        setLivePreview(`${speechFinalRef.current} ${interim}`.replace(/\s+/g, ' ').trim());
      };

      rec.onerror = (event: any) => {
        const code = String(event?.error || '');
        if (cancelledRef.current) return;

        // If browser's speech service is unavailable, silently fall back to MediaRecorder + Hydrogen
        if (
          (code === 'service-not-allowed' || code === 'network' || code === 'language-not-supported') &&
          supportsMediaRecorder
        ) {
          speechUnavailableRef.current = true;
          try {
            rec.abort();
          } catch {}
          speechRecRef.current = null;
          activeModeRef.current = null;
          stopTracksAndTimer();
          setLivePreview('');
          setStatus('idle');
          startMediaRecorderRecording(isLockedRef.current);
          return;
        }

        if (code === 'not-allowed' || code === 'audio-capture') {
          cancelledRef.current = true;
          stopTracksAndTimer();
          speechRecRef.current = null;
          activeModeRef.current = null;
          setLivePreview('');
          resetGestureState();
          setStatus('idle');
          showTempError(code === 'audio-capture' ? 'Микрофон недоступен' : 'Доступ к микрофону запрещён');
          return;
        }
        // 'no-speech' and 'aborted' are handled cleanly in onend
      };

      rec.onend = () => {
        if (activeModeRef.current !== 'speech') return;
        // On Android Chrome, SpeechRecognition may auto-stop after a brief pause while user is still recording:
        // seamlessly restart if user hasn't released/stopped yet!
        if (!stoppingRef.current && !cancelledRef.current) {
          try {
            rec.start();
            return;
          } catch {
            // If restart fails, finalize whatever text was captured
          }
        }
        finishSpeechSession();
      };

      rec.start();
      isLockedRef.current = initialLocked;
      setIsLocked(initialLocked);
      setStatus('recording');
      startElapsedTimer(() => stopAndTranscribe());
      return true;
    } catch {
      speechRecRef.current = null;
      activeModeRef.current = null;
      return false;
    }
  };

  const stopAndTranscribe = () => {
    if (status !== 'recording' && !mediaRecorderRef.current && !speechRecRef.current) return;
    cancelledRef.current = false;
    stoppingRef.current = true;
    resetGestureState();

    if (activeModeRef.current === 'speech' && speechRecRef.current) {
      setStatus('transcribing');
      const rec = speechRecRef.current;
      // Short 220ms tail so the last syllable of a 1-second phrase ("запуш") is captured cleanly
      window.setTimeout(() => {
        try {
          rec.stop();
        } catch {
          finishSpeechSession();
        }
      }, 220);
      return;
    }

    // MediaRecorder fallback path: 350ms tail grace so Opus frame flushes cleanly
    setStatus('transcribing');
    window.setTimeout(() => {
      try {
        const rec = mediaRecorderRef.current;
        if (rec && rec.state !== 'inactive') {
          try {
            rec.requestData();
          } catch {
            // requestData is optional on some implementations
          }
          rec.stop();
        }
      } catch {
        stopTracksAndTimer();
        setStatus('idle');
        setElapsedSec(0);
      }
    }, 350);
  };

  const cancelRecording = () => {
    cancelledRef.current = true;
    stoppingRef.current = true;
    setLivePreview('');
    resetGestureState();
    try {
      navigator.vibrate?.(10);
    } catch {
      // ignore
    }

    if (activeModeRef.current === 'speech' && speechRecRef.current) {
      try {
        speechRecRef.current.abort();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
      activeModeRef.current = null;
      speechFinalRef.current = '';
      speechInterimRef.current = '';
      stopTracksAndTimer();
      setStatus('idle');
      setElapsedSec(0);
      return;
    }

    try {
      const rec = mediaRecorderRef.current;
      if (rec && rec.state !== 'inactive') {
        rec.stop();
      } else {
        stopTracksAndTimer();
        setStatus('idle');
        setElapsedSec(0);
      }
    } catch {
      stopTracksAndTimer();
      setStatus('idle');
      setElapsedSec(0);
    }
  };

  const startMediaRecorderRecording = async (initialLocked = false) => {
    if (disabled || startingRef.current) return;
    startingRef.current = true;
    setVoiceError(null);
    cancelledRef.current = false;
    stoppingRef.current = false;
    chunksRef.current = [];
    activeModeRef.current = 'recorder';
    isLockedRef.current = initialLocked;
    setIsLocked(initialLocked);

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }

      if (cancelledRef.current) {
        stream.getTracks().forEach((t) => {
          try { t.stop(); } catch {}
        });
        startingRef.current = false;
        activeModeRef.current = null;
        resetGestureState();
        setStatus('idle');
        return;
      }

      streamRef.current = stream;
      const mime = pickSupportedAudioMime();
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.onstop = async () => {
        stopTracksAndTimer();
        const wasCancelled = cancelledRef.current;
        const chunks = chunksRef.current;
        chunksRef.current = [];
        mediaRecorderRef.current = null;
        activeModeRef.current = null;
        resetGestureState();

        if (wasCancelled) {
          setStatus('idle');
          setElapsedSec(0);
          return;
        }

        if (chunks.length === 0) {
          setStatus('idle');
          setElapsedSec(0);
          showTempError('Нет данных с микрофона — попробуйте ещё раз');
          return;
        }

        const effectiveMime = recorder.mimeType || mime || 'audio/webm';
        const blob = new Blob(chunks, { type: effectiveMime });
        if (blob.size < 32) {
          setStatus('idle');
          setElapsedSec(0);
          showTempError('Запись слишком короткая');
          return;
        }

        setStatus('transcribing');
        try {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Ошибка чтения аудио'));
            reader.readAsDataURL(blob);
          });
          const rawBase64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl;
          const res = await transcribeVoiceAudioApi(rawBase64, effectiveMime);
          if (res?.text) {
            onTranscript(res.text);
          } else {
            showTempError('Речь не распознана');
          }
        } catch (err: any) {
          showTempError(err?.message || 'Ошибка транскрибации');
        } finally {
          setStatus('idle');
          setElapsedSec(0);
        }
      };

      recorder.start();
      setStatus('recording');
      startingRef.current = false;

      if (releasedBeforeStartRef.current && !isLockedRef.current) {
        releasedBeforeStartRef.current = false;
        lockRecording();
      }

      startElapsedTimer(() => {
        try {
          if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            mediaRecorderRef.current.stop();
          }
        } catch {
          // ignore
        }
      });
    } catch (err: any) {
      startingRef.current = false;
      activeModeRef.current = null;
      stopTracksAndTimer();
      resetGestureState();
      setStatus('idle');
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        showTempError('Доступ к микрофону запрещён');
      } else {
        showTempError('Микрофон недоступен');
      }
    }
  };

  const startRecording = (initialLocked = false) => {
    if (disabled || status !== 'idle' || startingRef.current) return;
    setVoiceError(null);
    // Prefer native browser Web Speech API (instant, zero hallucinations on short Russian commands),
    // automatically falling back to MediaRecorder + Hydrogen where unavailable.
    if (startSpeechRecognition(initialLocked)) {
      return;
    }
    if (supportsMediaRecorder) {
      startMediaRecorderRecording(initialLocked);
    }
  };

  const handleMicPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || status !== 'idle' || startingRef.current) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unsupported
    }
    releasedBeforeStartRef.current = false;
    pointerDownRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startedAt: Date.now()
    };
    setDragOffset({ x: 0, y: 0 });
    startRecording(false);
  };

  const handleMicPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const down = pointerDownRef.current;
    if (!down || down.pointerId !== e.pointerId || isLockedRef.current) return;
    const dx = Math.min(0, e.clientX - down.startX);
    const dy = Math.min(0, e.clientY - down.startY);
    setDragOffset({ x: dx, y: dy });

    if (Math.abs(dy) >= LOCK_SLIDE_Y && Math.abs(dy) > Math.abs(dx)) {
      lockRecording();
      return;
    }
    if (Math.abs(dx) >= CANCEL_SLIDE_X && Math.abs(dx) > Math.abs(dy)) {
      cancelRecording();
    }
  };

  const handleMicPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const down = pointerDownRef.current;
    if (!down || down.pointerId !== e.pointerId) return;
    const heldMs = Date.now() - down.startedAt;
    pointerDownRef.current = null;
    setDragOffset({ x: 0, y: 0 });

    if (isLockedRef.current) return;

    if (startingRef.current) {
      releasedBeforeStartRef.current = true;
      return;
    }

    if (heldMs < QUICK_TAP_MS) {
      lockRecording();
    } else {
      stopAndTranscribe();
    }
  };

  const handleMicPointerCancel = (e: React.PointerEvent<HTMLButtonElement>) => {
    const down = pointerDownRef.current;
    if (!down || down.pointerId !== e.pointerId || isLockedRef.current) return;
    pointerDownRef.current = null;
    setDragOffset({ x: 0, y: 0 });
    if (status === 'recording') {
      lockRecording();
    }
  };

  const lockProgress = Math.min(1, Math.abs(dragOffset.y) / LOCK_SLIDE_Y);
  const cancelProgress = Math.min(1, Math.abs(dragOffset.x) / CANCEL_SLIDE_X);
  const isHoldingActive = status === 'recording' && !isLocked;

  return (
    <div className="relative flex items-center shrink-0">
      {voiceError && (
        <div
          data-testid="voice-error-toast"
          className="absolute bottom-full right-0 mb-2 px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-medium whitespace-nowrap shadow-lg z-50 animate-in fade-in duration-120"
        >
          {voiceError}
        </div>
      )}

      {/* Live Web Speech interim transcript preview bubble */}
      {status === 'recording' && livePreview && (
        <div
          data-testid="voice-live-preview"
          className={`pointer-events-none absolute bottom-full ${
            isHoldingActive ? 'right-12' : 'right-0'
          } mb-2.5 max-w-[220px] sm:max-w-[340px] px-3 py-1.5 rounded-xl bg-zinc-900/90 dark:bg-zinc-100/95 text-white dark:text-zinc-900 text-xs shadow-lg z-50 truncate`}
        >
          {livePreview}
        </div>
      )}

      {/* Telegram-style slide-up Lock indicator while holding mic */}
      {isHoldingActive && (
        <div
          data-testid="voice-lock-indicator"
          style={{ transform: `translateY(${Math.max(-20, dragOffset.y * 0.35)}px)` }}
          className={`pointer-events-none absolute bottom-full right-0.5 mb-3 z-50 flex flex-col items-center gap-1 px-2 py-2 rounded-full border shadow-lg transition-colors ${
            lockProgress >= 0.7
              ? 'bg-indigo-600 text-white border-indigo-500'
              : 'bg-white dark:bg-[#161925] text-zinc-600 dark:text-zinc-200 border-zinc-200 dark:border-white/15'
          }`}
        >
          <Lock className="w-3.5 h-3.5" />
          <ChevronUp className="w-3 h-3 animate-bounce" />
        </div>
      )}

      {status === 'recording' && isLocked ? (
        <div
          data-testid="voice-recording-pill"
          className="h-9 sm:h-10 pl-2.5 pr-1.5 rounded-full bg-rose-50 dark:bg-rose-500/15 border border-rose-300/80 dark:border-rose-500/40 flex items-center gap-1.5 text-xs font-mono text-rose-700 dark:text-rose-300"
        >
          <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
          <span className="tabular-nums font-semibold">{formatRecSeconds(elapsedSec)}</span>
          <Lock className="w-3 h-3 opacity-60 shrink-0" aria-hidden="true" />
          <button
            type="button"
            data-testid="voice-cancel-btn"
            onClick={cancelRecording}
            title="Отменить запись"
            aria-label="Отменить запись"
            className="w-6 h-6 rounded-full hover:bg-rose-200/70 dark:hover:bg-rose-500/25 flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid="voice-stop-btn"
            onClick={stopAndTranscribe}
            title="Остановить и вставить текст"
            aria-label="Остановить и вставить текст"
            className="w-7 h-7 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center transition cursor-pointer shadow-xs"
          >
            <Square className="w-3 h-3 fill-current" />
          </button>
        </div>
      ) : status === 'transcribing' ? (
        <div
          data-testid="voice-transcribing-pill"
          className="h-9 sm:h-10 px-3 rounded-full bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-300/70 dark:border-indigo-500/35 flex items-center gap-1.5 text-xs font-medium text-indigo-700 dark:text-indigo-300"
          title="Завершение распознавания речи..."
        >
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span className="hidden sm:inline">Расшифровка...</span>
        </div>
      ) : (
        <div className="flex items-center gap-1.5">
          {isHoldingActive && (
            <div
              data-testid="voice-hold-pill"
              style={{ opacity: Math.max(0.35, 1 - cancelProgress * 0.65) }}
              className="h-9 sm:h-10 px-2.5 rounded-full bg-rose-50 dark:bg-rose-500/15 border border-rose-300/80 dark:border-rose-500/40 flex items-center gap-1.5 text-xs font-mono text-rose-700 dark:text-rose-300 select-none"
            >
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
              <span className="tabular-nums font-semibold">{formatRecSeconds(elapsedSec)}</span>
              <span className="text-[10.5px] font-sans opacity-75 whitespace-nowrap">
                {cancelProgress >= 0.6 ? 'Отмена' : '← отмена · ↑ 🔒'}
              </span>
            </div>
          )}
          <button
            type="button"
            data-testid="voice-input-btn"
            disabled={disabled}
            onPointerDown={handleMicPointerDown}
            onPointerMove={handleMicPointerMove}
            onPointerUp={handleMicPointerUp}
            onPointerCancel={handleMicPointerCancel}
            onContextMenu={(e) => e.preventDefault()}
            title="Удерживайте для записи (свайп ↑ для фиксации, ← для отмены) или нажмите для записи без удержания"
            aria-label="Голосовой ввод"
            className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center transition cursor-pointer shrink-0 touch-none select-none disabled:opacity-40 border ${
              isHoldingActive
                ? 'bg-rose-600 border-rose-500 text-white scale-110 shadow-md shadow-rose-500/30'
                : 'border-zinc-200/90 dark:border-white/12 bg-zinc-50/90 dark:bg-white/[0.04] hover:bg-zinc-100 dark:hover:bg-white/[0.08] text-zinc-600 dark:text-zinc-300 active:scale-95'
            }`}
          >
            <Mic className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
