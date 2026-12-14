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
  Check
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

export const VoiceInputButton: React.FC<VoiceInputButtonProps> = ({ disabled, onTranscript }) => {
  const [status, setStatus] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const cancelledRef = useRef<boolean>(false);
  const timerRef = useRef<number | null>(null);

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

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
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

  if (!supportsMediaRecorder) return null;

  const showTempError = (msg: string) => {
    setVoiceError(msg);
    window.setTimeout(() => {
      setVoiceError((cur) => (cur === msg ? null : cur));
    }, 3500);
  };

  const startRecording = async () => {
    if (disabled || status !== 'idle') return;
    setVoiceError(null);
    cancelledRef.current = false;
    chunksRef.current = [];

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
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

        if (wasCancelled || chunks.length === 0) {
          setStatus('idle');
          setElapsedSec(0);
          return;
        }

        const effectiveMime = recorder.mimeType || mime || 'audio/webm';
        const blob = new Blob(chunks, { type: effectiveMime });
        if (blob.size < 256) {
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
          const res = await transcribeVoiceAudioApi(dataUrl, effectiveMime);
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

      recorder.start(250);
      setElapsedSec(0);
      setStatus('recording');
      timerRef.current = window.setInterval(() => {
        setElapsedSec((prev) => {
          // Auto-stop at 3 minutes to stay well under upload/timeout limits
          if (prev >= 179) {
            try {
              if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
                mediaRecorderRef.current.stop();
              }
            } catch {
              // ignore
            }
          }
          return prev + 1;
        });
      }, 1000);
    } catch (err: any) {
      stopTracksAndTimer();
      setStatus('idle');
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        showTempError('Доступ к микрофону запрещён');
      } else {
        showTempError('Микрофон недоступен');
      }
    }
  };

  const stopAndTranscribe = () => {
    if (status !== 'recording') return;
    cancelledRef.current = false;
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    } catch {
      stopTracksAndTimer();
      setStatus('idle');
    }
  };

  const cancelRecording = () => {
    if (status !== 'recording') return;
    cancelledRef.current = true;
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    } catch {
      stopTracksAndTimer();
      setStatus('idle');
      setElapsedSec(0);
    }
  };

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

      {status === 'recording' ? (
        <div
          data-testid="voice-recording-pill"
          className="h-9 sm:h-10 pl-2.5 pr-1.5 rounded-full bg-rose-50 dark:bg-rose-500/15 border border-rose-300/80 dark:border-rose-500/40 flex items-center gap-1.5 text-xs font-mono text-rose-700 dark:text-rose-300"
        >
          <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
          <span className="tabular-nums font-semibold">{formatRecSeconds(elapsedSec)}</span>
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
            title="Остановить и расшифровать через Hydrogen"
            aria-label="Остановить и расшифровать"
            className="w-7 h-7 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center transition cursor-pointer shadow-xs"
          >
            <Square className="w-3 h-3 fill-current" />
          </button>
        </div>
      ) : status === 'transcribing' ? (
        <div
          data-testid="voice-transcribing-pill"
          className="h-9 sm:h-10 px-3 rounded-full bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-300/70 dark:border-indigo-500/35 flex items-center gap-1.5 text-xs font-medium text-indigo-700 dark:text-indigo-300"
          title="Расшифровка речи моделью Hydrogen..."
        >
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span className="hidden sm:inline">Расшифровка...</span>
        </div>
      ) : (
        <button
          type="button"
          data-testid="voice-input-btn"
          disabled={disabled}
          onClick={startRecording}
          title="Голосовой ввод (транскрибация через Hydrogen)"
          aria-label="Голосовой ввод"
          className="w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center transition cursor-pointer shrink-0 active:scale-95 disabled:opacity-40 border border-zinc-200/90 dark:border-white/12 bg-zinc-50/90 dark:bg-white/[0.04] hover:bg-zinc-100 dark:hover:bg-white/[0.08] text-zinc-600 dark:text-zinc-300"
        >
          <Mic className="w-4 h-4" />
        </button>
      )}
    </div>
  );
};
