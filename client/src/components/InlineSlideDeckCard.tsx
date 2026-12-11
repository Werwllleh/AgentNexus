import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Undo2,
  Redo2,
  Cloud,
  Check,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  Sun,
  Download,
  FileOutput,
  Plus,
  Trash2,
  Presentation
} from 'lucide-react';
import {
  DeckData,
  SlideItem,
  downloadExportedSandboxFile
} from './DocumentStudioModal.tsx';

interface MetricItem {
  value: string;
  label?: string;
  description?: string;
}

interface RichSlideItem extends SlideItem {
  metrics?: MetricItem[];
}

interface RichDeckData extends Omit<DeckData, 'slides'> {
  slides: RichSlideItem[];
}

function getAuthHeaders(): Record<string, string> {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('pm_token') : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

interface InlineSlideDeckCardProps {
  src: string;
  filename: string;
  onOpenFullscreen?: () => void;
}

export const InlineSlideDeckCard: React.FC<InlineSlideDeckCardProps> = ({
  src,
  filename
}) => {
  const cleanFilename = filename.split('/').pop() || filename;
  const [deck, setDeck] = useState<RichDeckData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const [darkCanvas, setDarkCanvas] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Undo / Redo stacks
  const [past, setPast] = useState<RichDeckData[]>([]);
  const [future, setFuture] = useState<RichDeckData[]>([]);

  // Save & Export states
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const exportMenuRef = useRef<HTMLDivElement>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(src, { headers: getAuthHeaders() })
      .then((res) => {
        if (!res.ok) throw new Error(`Ошибка загрузки (${res.status})`);
        return res.text();
      })
      .then((text) => {
        if (cancelled) return;
        const parsed = JSON.parse(text);
        const slides: RichSlideItem[] = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.slides)
            ? parsed.slides
            : [];
        const initialDeck: RichDeckData = {
          title: parsed?.title || slides[0]?.title || cleanFilename.replace(/\.slides\.json$/i, ''),
          subtitle: parsed?.subtitle || '',
          theme: (['indigo', 'emerald', 'slate', 'dark'].includes(parsed?.theme) ? parsed.theme : 'dark') as DeckData['theme'],
          slides: slides.length > 0 ? slides : [{ layout: 'title', title: cleanFilename, subtitle: '' }]
        };
        setDeck(initialDeck);
        setDarkCanvas(initialDeck.theme === 'dark' || initialDeck.theme === 'indigo');
        setActiveIdx(0);
        setPast([]);
        setFuture([]);
        setDirty(false);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Не удалось загрузить презентацию');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [src, cleanFilename]);

  // Close export dropdown on outside click
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [exportMenuOpen]);

  const persistDeck = async (deckToSave: RichDeckData): Promise<boolean> => {
    setSaving(true);
    try {
      const res = await fetch(`/api/chats/user-files/${encodeURIComponent(cleanFilename)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ content: JSON.stringify(deckToSave, null, 2) })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setDirty(false);
      return true;
    } catch {
      return false;
    } finally {
      setSaving(false);
    }
  };

  const commitDeckChange = (updater: (prev: RichDeckData) => RichDeckData) => {
    setDeck((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      setPast((p) => [...p.slice(-24), prev]);
      setFuture([]);
      setDirty(true);
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = setTimeout(() => {
        persistDeck(next);
      }, 1200);
      return next;
    });
  };

  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, []);

  // Keyboard shortcuts in fullscreen (Esc to exit, Left/Right to navigate when not typing)
  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreen(false);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowLeft') setActiveIdx((i) => Math.max(0, i - 1));
      if (e.key === 'ArrowRight' && deck) setActiveIdx((i) => Math.min(deck.slides.length - 1, i + 1));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, deck]);

  const addSlide = () => {
    commitDeckChange((prev) => {
      const nextSlides: RichSlideItem[] = [
        ...prev.slides,
        { layout: 'bullets', title: `Слайд ${prev.slides.length + 1}`, bullets: ['Новый пункт'] }
      ];
      setActiveIdx(nextSlides.length - 1);
      return { ...prev, slides: nextSlides };
    });
  };

  const deleteCurrentSlide = () => {
    if (!deck || deck.slides.length <= 1) return;
    const idxToRemove = Math.min(activeIdx, deck.slides.length - 1);
    commitDeckChange((prev) => {
      const nextSlides = prev.slides.filter((_, i) => i !== idxToRemove);
      setActiveIdx(Math.max(0, Math.min(idxToRemove, nextSlides.length - 1)));
      return { ...prev, slides: nextSlides };
    });
  };

  const handleUndo = () => {
    if (past.length === 0 || !deck) return;
    const previous = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [deck, ...f.slice(0, 24)]);
    setDeck(previous);
    setDirty(true);
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => persistDeck(previous), 800);
  };

  const handleRedo = () => {
    if (future.length === 0 || !deck) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p.slice(-24), deck]);
    setDeck(next);
    setDirty(true);
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => persistDeck(next), 800);
  };

  const updateSlide = (idx: number, patch: Partial<RichSlideItem>) => {
    commitDeckChange((prev) => ({
      ...prev,
      slides: prev.slides.map((s, i) => (i === idx ? { ...s, ...patch } : s))
    }));
  };

  const handleExportPptx = async () => {
    if (!deck || exporting) return;
    setExportMenuOpen(false);
    setExporting(true);
    try {
      if (dirty) {
        await persistDeck(deck);
      }
      await downloadExportedSandboxFile(cleanFilename, 'pptx');
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadJson = () => {
    if (!deck) return;
    setExportMenuOpen(false);
    const blob = new Blob([JSON.stringify(deck, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = cleanFilename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (loading) {
    return (
      <div
        data-testid="inline-slide-deck-loading"
        className="mt-3 p-6 rounded-3xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#12141e] flex items-center justify-center gap-2 text-xs text-zinc-500"
      >
        <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
        <span>Загрузка презентации…</span>
      </div>
    );
  }

  if (error || !deck || deck.slides.length === 0) {
    return null;
  }

  const total = deck.slides.length;
  const safeIdx = Math.min(activeIdx, total - 1);
  const slide = deck.slides[safeIdx];
  const isTitleSlide =
    slide.layout === 'title' ||
    (safeIdx === 0 && !slide.bullets?.length && !slide.columns?.length && !slide.metrics?.length);

  const stageBgClass = darkCanvas
    ? 'bg-[#0B1221] text-white'
    : 'bg-[#F8FAFC] text-slate-900 border border-slate-200/90';

  const cardSurfaceClass = darkCanvas
    ? 'bg-white/[0.05] border-white/10 text-slate-100'
    : 'bg-white border-slate-200/90 text-slate-800 shadow-2xs';

  return (
    <div
      data-testid={isFullscreen ? 'inline-slide-deck-fullscreen' : 'inline-slide-deck-card'}
      className={
        isFullscreen
          ? 'fixed inset-0 z-[130] bg-white dark:bg-[#0b0d14] flex flex-col overflow-hidden'
          : 'mt-3 rounded-3xl border border-zinc-200/90 dark:border-white/12 bg-white dark:bg-[#12141e] shadow-sm overflow-visible'
      }
    >
      {/* Top Toolbar (Reference Gemini Canvas style) */}
      <div className="px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 dark:border-white/8 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Presentation className="w-4 h-4 text-indigo-500 shrink-0 hidden sm:block" />
          <input
            type="text"
            data-testid="inline-deck-title-input"
            value={deck.title}
            onChange={(e) => commitDeckChange((prev) => ({ ...prev, title: e.target.value }))}
            className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 bg-transparent focus:outline-none focus:ring-1 focus:ring-indigo-400/50 rounded px-1 -mx-1 truncate min-w-0 max-w-md"
            title="Название презентации (кликните для редактирования)"
          />
          {/* Cloud save + Undo/Redo right beside title in fullscreen (like reference) */}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              data-testid="inline-deck-save-status"
              onClick={() => deck && persistDeck(deck)}
              title={saving ? 'Сохранение…' : dirty ? 'Есть несохранённые правки — нажмите чтобы сохранить' : 'Все изменения сохранены'}
              className="p-1.5 rounded-xl text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/10 transition cursor-pointer relative"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
              ) : (
                <span className="relative inline-flex items-center justify-center">
                  <Cloud className={`w-4 h-4 ${dirty ? 'text-amber-500' : 'text-zinc-500 dark:text-zinc-400'}`} />
                  {!dirty && <Check className="w-2.5 h-2.5 text-emerald-500 absolute -bottom-0.5 -right-0.5" />}
                </span>
              )}
            </button>
            <button
              type="button"
              data-testid="inline-deck-undo-btn"
              onClick={handleUndo}
              disabled={past.length === 0}
              title="Отменить (Undo)"
              className="p-1.5 rounded-xl text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-30 transition cursor-pointer"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              data-testid="inline-deck-redo-btn"
              onClick={handleRedo}
              disabled={future.length === 0}
              title="Повторить (Redo)"
              className="p-1.5 rounded-xl text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-30 transition cursor-pointer"
            >
              <Redo2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Export Dropdown Pill */}
          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              data-testid="inline-deck-export-btn"
              onClick={() => setExportMenuOpen((v) => !v)}
              disabled={exporting}
              className="px-3.5 py-1.5 rounded-full bg-zinc-100 hover:bg-zinc-200/80 dark:bg-white/10 dark:hover:bg-white/15 text-zinc-800 dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              {exporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" />
              ) : (
                <FileOutput className="w-3.5 h-3.5 text-zinc-600 dark:text-zinc-300" />
              )}
              <span>Экспортировать</span>
              <ChevronDown className="w-3.5 h-3.5 opacity-70" />
            </button>

            {exportMenuOpen && (
              <div
                data-testid="inline-deck-export-menu"
                className="absolute right-0 mt-1.5 w-52 rounded-2xl border border-zinc-200/90 dark:border-white/15 bg-white dark:bg-[#161822] shadow-xl py-1.5 z-50"
              >
                <button
                  type="button"
                  data-testid="inline-deck-export-pptx-btn"
                  onClick={handleExportPptx}
                  className="w-full px-3 py-2 text-left text-xs font-medium text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-indigo-500" />
                  <span>Скачать PowerPoint (.pptx)</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadJson}
                  className="w-full px-3 py-2 text-left text-xs text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Скачать исходник (.json)</span>
                </button>
              </div>
            )}
          </div>

          {/* Toggle True Fullscreen Canvas */}
          <button
            type="button"
            data-testid="inline-deck-fullscreen-btn"
            onClick={() => setIsFullscreen((v) => !v)}
            title={isFullscreen ? 'Свернуть (Esc)' : 'На весь экран'}
            className="p-1.5 rounded-xl text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/10 transition cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Controls Strip: "< 1 из 5 >" + Add/Delete slide (fullscreen) + Dark/Light Slide Canvas Toggle */}
      <div className="px-4 sm:px-6 pt-3 pb-2 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1 rounded-full bg-zinc-100/90 dark:bg-white/8 px-1.5 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-200">
            <button
              type="button"
              data-testid="inline-deck-prev-btn"
              disabled={safeIdx <= 0}
              onClick={() => setActiveIdx((i) => Math.max(0, i - 1))}
              className="p-1 rounded-full hover:bg-white dark:hover:bg-white/10 disabled:opacity-30 cursor-pointer transition"
              aria-label="Предыдущий слайд"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span data-testid="inline-deck-counter" className="px-1.5 tabular-nums select-none">
              {safeIdx + 1} из {total}
            </span>
            <button
              type="button"
              data-testid="inline-deck-next-btn"
              disabled={safeIdx >= total - 1}
              onClick={() => setActiveIdx((i) => Math.min(total - 1, i + 1))}
              className="p-1 rounded-full hover:bg-white dark:hover:bg-white/10 disabled:opacity-30 cursor-pointer transition"
              aria-label="Следующий слайд"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {isFullscreen && (
            <>
              <button
                type="button"
                data-testid="inline-deck-add-slide-btn"
                onClick={addSlide}
                className="px-2.5 py-1 rounded-full border border-zinc-200 dark:border-white/15 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10 inline-flex items-center gap-1 cursor-pointer transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Слайд</span>
              </button>
              {total > 1 && (
                <button
                  type="button"
                  onClick={deleteCurrentSlide}
                  className="p-1.5 rounded-full text-zinc-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer transition"
                  title="Удалить текущий слайд"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          )}
        </div>

        <button
          type="button"
          data-testid="inline-deck-theme-toggle"
          onClick={() => {
            const nextDark = !darkCanvas;
            setDarkCanvas(nextDark);
            commitDeckChange((prev) => ({ ...prev, theme: nextDark ? 'dark' : 'slate' }));
          }}
          title={darkCanvas ? 'Светлая тема слайдов' : 'Тёмная тема слайдов'}
          className="w-8 h-8 rounded-full border border-zinc-200/80 dark:border-white/15 bg-white dark:bg-zinc-900 shadow-2xs flex items-center justify-center text-zinc-600 dark:text-zinc-300 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer transition"
        >
          {darkCanvas ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* 16:9 Interactive Editable Slide Stage */}
      <div
        className={
          isFullscreen
            ? 'flex-1 min-h-0 flex items-center justify-center px-4 sm:px-10 pb-6 overflow-auto'
            : 'px-4 sm:px-6 pb-5'
        }
      >
        <div
          data-testid="inline-slide-stage"
          className={`w-full aspect-[16/9] rounded-xl shadow-2xl px-6 sm:px-14 py-6 sm:py-11 flex flex-col justify-center relative overflow-hidden transition-colors ${stageBgClass} ${
            isFullscreen ? 'max-w-[1160px] max-h-full' : ''
          }`}
        >
          {isTitleSlide ? (
            <div className="space-y-3 max-w-2xl">
              <input
                type="text"
                data-testid="inline-slide-badge-input"
                value={slide.badge || ''}
                placeholder="МЕТКА СЛАЙДА"
                onChange={(e) => updateSlide(safeIdx, { badge: e.target.value })}
                className="w-full bg-transparent text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.14em] text-amber-500 placeholder:text-amber-500/35 focus:outline-none focus:ring-1 focus:ring-amber-400/40 rounded px-1 -mx-1"
              />
              <input
                type="text"
                data-testid="inline-slide-title-input"
                value={slide.title || ''}
                placeholder="Заголовок презентации"
                onChange={(e) => updateSlide(safeIdx, { title: e.target.value })}
                className="w-full bg-transparent text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight focus:outline-none focus:ring-1 focus:ring-indigo-400/50 rounded px-1 -mx-1"
              />
              <textarea
                rows={2}
                data-testid="inline-slide-subtitle-input"
                value={slide.subtitle || ''}
                placeholder="Подзаголовок слайда…"
                onChange={(e) => updateSlide(safeIdx, { subtitle: e.target.value })}
                className="w-full bg-transparent text-xs sm:text-base opacity-75 leading-relaxed resize-none focus:outline-none focus:ring-1 focus:ring-indigo-400/50 rounded px-1 -mx-1"
              />
              <div className="pt-1">
                <div className="w-10 h-0.5 rounded-full bg-indigo-500" />
              </div>
            </div>
          ) : (
            <div className="flex flex-col h-full justify-between min-h-0">
              <div className="space-y-1.5 shrink-0">
                {slide.badge !== undefined && (
                  <input
                    type="text"
                    value={slide.badge}
                    placeholder="РАЗДЕЛ"
                    onChange={(e) => updateSlide(safeIdx, { badge: e.target.value })}
                    className="w-full bg-transparent text-[10px] font-bold uppercase tracking-[0.14em] text-amber-500 focus:outline-none rounded px-1 -mx-1"
                  />
                )}
                <input
                  type="text"
                  data-testid="inline-slide-title-input"
                  value={slide.title || ''}
                  placeholder="Заголовок слайда"
                  onChange={(e) => updateSlide(safeIdx, { title: e.target.value })}
                  className="w-full bg-transparent text-lg sm:text-2xl font-bold tracking-tight focus:outline-none focus:ring-1 focus:ring-indigo-400/50 rounded px-1 -mx-1"
                />
                {slide.subtitle && (
                  <input
                    type="text"
                    value={slide.subtitle}
                    onChange={(e) => updateSlide(safeIdx, { subtitle: e.target.value })}
                    className="w-full bg-transparent text-xs sm:text-sm opacity-70 focus:outline-none rounded px-1 -mx-1"
                  />
                )}
              </div>

              {/* Slide Body: Metrics / Columns / Bullets */}
              <div className="flex-1 min-h-0 overflow-y-auto mt-3 sm:mt-4">
                {Array.isArray(slide.metrics) && slide.metrics.length > 0 ? (
                  <div
                    className={`grid gap-2.5 sm:gap-3.5 ${
                      slide.metrics.length === 2 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'
                    }`}
                  >
                    {slide.metrics.map((m, mIdx) => (
                      <div key={mIdx} className={`p-3 sm:p-4 rounded-xl border ${cardSurfaceClass} space-y-1`}>
                        <input
                          type="text"
                          value={m.value}
                          onChange={(e) => {
                            const next = slide.metrics!.map((it, i) =>
                              i === mIdx ? { ...it, value: e.target.value } : it
                            );
                            updateSlide(safeIdx, { metrics: next });
                          }}
                          className="w-full bg-transparent text-xl sm:text-3xl font-extrabold text-indigo-400 focus:outline-none rounded px-0.5"
                        />
                        <input
                          type="text"
                          value={m.label || ''}
                          onChange={(e) => {
                            const next = slide.metrics!.map((it, i) =>
                              i === mIdx ? { ...it, label: e.target.value } : it
                            );
                            updateSlide(safeIdx, { metrics: next });
                          }}
                          className="w-full bg-transparent text-xs sm:text-sm font-semibold focus:outline-none rounded px-0.5"
                        />
                        {m.description !== undefined && (
                          <input
                            type="text"
                            value={m.description}
                            onChange={(e) => {
                              const next = slide.metrics!.map((it, i) =>
                                i === mIdx ? { ...it, description: e.target.value } : it
                              );
                              updateSlide(safeIdx, { metrics: next });
                            }}
                            className="w-full bg-transparent text-[11px] opacity-65 focus:outline-none rounded px-0.5"
                          />
                        )}
                      </div>
                    ))}
                  </div>
                ) : Array.isArray(slide.columns) && slide.columns.length >= 2 ? (
                  <div
                    className={`grid gap-2.5 sm:gap-3.5 ${
                      slide.columns.length >= 3 ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2'
                    }`}
                  >
                    {slide.columns.map((col, cIdx) => (
                      <div key={cIdx} className={`p-3 sm:p-4 rounded-xl border ${cardSurfaceClass} space-y-1.5`}>
                        <input
                          type="text"
                          value={col.title || ''}
                          onChange={(e) => {
                            const next = slide.columns!.map((it, i) =>
                              i === cIdx ? { ...it, title: e.target.value } : it
                            );
                            updateSlide(safeIdx, { columns: next });
                          }}
                          className="w-full bg-transparent text-xs sm:text-sm font-bold focus:outline-none rounded px-0.5"
                        />
                        {(col.bullets || (col.body ? [col.body] : [])).map((b, bIdx) => (
                          <input
                            key={bIdx}
                            type="text"
                            value={b}
                            onChange={(e) => {
                              const baseBullets = col.bullets || (col.body ? [col.body] : []);
                              const nextBullets = baseBullets.map((x, j) => (j === bIdx ? e.target.value : x));
                              const next = slide.columns!.map((it, i) =>
                                i === cIdx ? { ...it, bullets: nextBullets, body: undefined } : it
                              );
                              updateSlide(safeIdx, { columns: next });
                            }}
                            className="w-full bg-transparent text-[11px] sm:text-xs opacity-80 focus:outline-none rounded px-0.5"
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {(slide.bullets || []).map((b, bIdx) => (
                      <div key={bIdx} className="flex items-center gap-2 group">
                        <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 shrink-0" />
                        <input
                          type="text"
                          value={b}
                          onChange={(e) => {
                            const next = (slide.bullets || []).map((x, i) => (i === bIdx ? e.target.value : x));
                            updateSlide(safeIdx, { bullets: next });
                          }}
                          className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm opacity-90 focus:outline-none focus:ring-1 focus:ring-indigo-400/50 rounded px-1 py-0.5"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = (slide.bullets || []).filter((_, i) => i !== bIdx);
                            updateSlide(safeIdx, { bullets: next });
                          }}
                          className="opacity-0 group-hover:opacity-100 p-0.5 text-zinc-400 hover:text-rose-400 cursor-pointer"
                          title="Удалить пункт"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        updateSlide(safeIdx, { bullets: [...(slide.bullets || []), 'Новый пункт'] })
                      }
                      className="text-[11px] font-medium text-indigo-400 hover:text-indigo-300 inline-flex items-center gap-1 pt-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Добавить пункт</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
