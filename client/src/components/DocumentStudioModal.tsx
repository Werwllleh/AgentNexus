import React, { useEffect, useMemo, useState } from 'react';
import { marked } from 'marked';
import { sanitizeHtml } from '../services/sanitizeHtml.ts';
import {
  X,
  Download,
  Save,
  Check,
  Loader2,
  Presentation,
  FileText,
  Table2,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  Eye,
  Pencil,
  Printer,
  AlertCircle
} from 'lucide-react';

export type StudioDocKind = 'slides' | 'doc' | 'sheet';

export interface SlideColumn {
  title?: string;
  bullets?: string[];
  body?: string;
}

export interface SlideItem {
  layout?: 'title' | 'bullets' | 'columns';
  badge?: string;
  title: string;
  subtitle?: string;
  bullets?: string[];
  body?: string;
  columns?: SlideColumn[];
  notes?: string;
}

export interface DeckData {
  title: string;
  subtitle?: string;
  theme: 'indigo' | 'emerald' | 'slate' | 'dark';
  slides: SlideItem[];
}

export function detectStudioDocKind(filename: string): StudioDocKind | null {
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.slides.json') || lower.endsWith('.deck.json')) return 'slides';
  if (lower.endsWith('.sheet.json') || lower.endsWith('.csv')) return 'sheet';
  if (lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt')) return 'doc';
  return null;
}

export function getExportFormatForKind(kind: StudioDocKind): 'pptx' | 'docx' | 'xlsx' {
  if (kind === 'slides') return 'pptx';
  if (kind === 'sheet') return 'xlsx';
  return 'docx';
}

function getAuthHeaders(): Record<string, string> {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('pm_token') : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function downloadExportedSandboxFile(filename: string, format: 'pptx' | 'docx' | 'xlsx'): Promise<void> {
  const cleanName = filename.split('/').pop() || filename;
  const res = await fetch(
    `/api/chats/user-files/${encodeURIComponent(cleanName)}/export?format=${encodeURIComponent(format)}`,
    { headers: getAuthHeaders() }
  );
  if (!res.ok) {
    throw new Error(`Ошибка экспорта (${res.status})`);
  }
  const blob = await res.blob();
  const stem = cleanName
    .replace(/\.(?:slides|deck|sheet|doc)\.json$/i, '')
    .replace(/\.[^.]+$/, '') || 'document';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${stem}.${format}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parseCsvToMatrix(csv: string): string[][] {
  const raw = String(csv || '').replace(/^\uFEFF/, '').trim();
  if (!raw) return [['Колонка 1', 'Колонка 2'], ['', '']];
  const firstLine = raw.split(/\r?\n/)[0] || '';
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i++;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows.length > 0 ? rows : [['Колонка 1', 'Колонка 2'], ['', '']];
}

function serializeMatrixToCsv(matrix: string[][]): string {
  return matrix
    .map((row) =>
      row
        .map((cell) => {
          const s = String(cell ?? '');
          return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(',')
    )
    .join('\n');
}

const THEME_PREVIEW_STYLES: Record<DeckData['theme'], { titleBg: string; slideBg: string; accent: string; titleText: string; bodyText: string }> = {
  indigo: {
    titleBg: 'bg-indigo-950 text-white',
    slideBg: 'bg-white text-slate-900',
    accent: 'bg-indigo-600',
    titleText: 'text-indigo-950',
    bodyText: 'text-slate-700'
  },
  emerald: {
    titleBg: 'bg-emerald-950 text-white',
    slideBg: 'bg-white text-slate-900',
    accent: 'bg-emerald-600',
    titleText: 'text-emerald-950',
    bodyText: 'text-slate-700'
  },
  slate: {
    titleBg: 'bg-slate-900 text-white',
    slideBg: 'bg-white text-slate-900',
    accent: 'bg-blue-600',
    titleText: 'text-slate-900',
    bodyText: 'text-slate-700'
  },
  dark: {
    titleBg: 'bg-slate-950 text-slate-50',
    slideBg: 'bg-slate-900 text-slate-100',
    accent: 'bg-indigo-400',
    titleText: 'text-slate-50',
    bodyText: 'text-slate-300'
  }
};

interface DocumentStudioModalProps {
  src: string;
  filename: string;
  kind: StudioDocKind;
  onClose: () => void;
}

export const DocumentStudioModal: React.FC<DocumentStudioModalProps> = ({
  src,
  filename,
  kind,
  onClose
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [dirty, setDirty] = useState(false);

  // Slides state
  const [deck, setDeck] = useState<DeckData | null>(null);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);

  // Word / Doc state
  const [docText, setDocText] = useState('');
  const [docMode, setDocMode] = useState<'preview' | 'edit'>('preview');

  // Sheet state
  const [sheetMatrix, setSheetMatrix] = useState<string[][]>([['Колонка 1', 'Колонка 2'], ['', '']]);
  const [isJsonSheet, setIsJsonSheet] = useState(false);

  const cleanFilename = useMemo(() => filename.split('/').pop() || filename, [filename]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(src, { headers: getAuthHeaders() })
      .then((res) => {
        if (!res.ok) throw new Error(`Не удалось загрузить файл (${res.status})`);
        return res.text();
      })
      .then((text) => {
        if (cancelled) return;
        if (kind === 'slides') {
          try {
            const parsed = JSON.parse(text);
            const slides: SlideItem[] = Array.isArray(parsed)
              ? parsed
              : Array.isArray(parsed?.slides)
                ? parsed.slides
                : [];
            setDeck({
              title: parsed?.title || slides[0]?.title || cleanFilename,
              subtitle: parsed?.subtitle || '',
              theme: (['indigo', 'emerald', 'slate', 'dark'].includes(parsed?.theme) ? parsed.theme : 'indigo') as DeckData['theme'],
              slides: slides.length > 0 ? slides : [{ layout: 'title', title: cleanFilename, subtitle: '', bullets: [] }]
            });
          } catch {
            setDeck({
              title: cleanFilename,
              theme: 'indigo',
              slides: [{ layout: 'bullets', title: cleanFilename, bullets: text.split('\n').filter(Boolean).slice(0, 8) }]
            });
          }
          setActiveSlideIdx(0);
        } else if (kind === 'sheet') {
          if (cleanFilename.toLowerCase().endsWith('.json')) {
            try {
              const parsed = JSON.parse(text);
              setIsJsonSheet(true);
              if (parsed?.sheets?.[0]) {
                const sh = parsed.sheets[0];
                const m: string[][] = [];
                if (Array.isArray(sh.headers)) m.push(sh.headers.map(String));
                if (Array.isArray(sh.rows)) m.push(...sh.rows.map((r: unknown[]) => r.map((c) => String(c ?? ''))));
                setSheetMatrix(m.length > 0 ? m : [['Колонка 1', 'Колонка 2'], ['', '']]);
              } else if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === 'object') {
                const headers = Object.keys(parsed[0]);
                const m = [headers, ...parsed.map((o: Record<string, unknown>) => headers.map((h) => String(o?.[h] ?? '')))];
                setSheetMatrix(m);
              } else {
                setSheetMatrix(parseCsvToMatrix(text));
              }
            } catch {
              setSheetMatrix(parseCsvToMatrix(text));
            }
          } else {
            setIsJsonSheet(false);
            setSheetMatrix(parseCsvToMatrix(text));
          }
        } else {
          setDocText(text);
        }
        setDirty(false);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Ошибка загрузки');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [src, kind, cleanFilename]);

  const serializeCurrentContent = (): string => {
    if (kind === 'slides' && deck) {
      return JSON.stringify(deck, null, 2);
    }
    if (kind === 'sheet') {
      if (isJsonSheet) {
        const headers = sheetMatrix[0] || [];
        const rows = sheetMatrix.slice(1);
        return JSON.stringify({ sheets: [{ name: 'Лист 1', headers, rows }] }, null, 2);
      }
      return serializeMatrixToCsv(sheetMatrix);
    }
    return docText;
  };

  const handleSave = async (): Promise<boolean> => {
    setSaving(true);
    setError(null);
    try {
      const content = serializeCurrentContent();
      const res = await fetch(`/api/chats/user-files/${encodeURIComponent(cleanFilename)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({ content })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Ошибка сохранения (${res.status})`);
      }
      setDirty(false);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1800);
      return true;
    } catch (err: any) {
      setError(err.message || 'Не удалось сохранить изменения');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async (format: 'pptx' | 'docx' | 'xlsx') => {
    if (exporting) return;
    setExporting(true);
    setError(null);
    try {
      if (dirty) {
        const ok = await handleSave();
        if (!ok) return;
      }
      await downloadExportedSandboxFile(cleanFilename, format);
    } catch (err: any) {
      setError(err.message || 'Ошибка экспорта');
    } finally {
      setExporting(false);
    }
  };

  const updateSlide = (idx: number, patch: Partial<SlideItem>) => {
    if (!deck) return;
    const nextSlides = deck.slides.map((s, i) => (i === idx ? { ...s, ...patch } : s));
    setDeck({ ...deck, slides: nextSlides });
    setDirty(true);
  };

  const addSlide = () => {
    if (!deck) return;
    const nextSlides: SlideItem[] = [
      ...deck.slides,
      { layout: 'bullets', title: `Слайд ${deck.slides.length + 1}`, bullets: ['Новый пункт'] }
    ];
    setDeck({ ...deck, slides: nextSlides });
    setActiveSlideIdx(nextSlides.length - 1);
    setDirty(true);
  };

  const deleteSlide = (idx: number) => {
    if (!deck || deck.slides.length <= 1) return;
    const nextSlides = deck.slides.filter((_, i) => i !== idx);
    setDeck({ ...deck, slides: nextSlides });
    setActiveSlideIdx(Math.max(0, Math.min(idx, nextSlides.length - 1)));
    setDirty(true);
  };

  const renderedDocHtml = useMemo(() => {
    if (kind !== 'doc') return '';
    try {
      return sanitizeHtml(marked.parse(docText || '') as string);
    } catch {
      return sanitizeHtml(docText || '');
    }
  }, [kind, docText]);

  const activeSlide = deck?.slides?.[activeSlideIdx] || null;
  const themeStyle = THEME_PREVIEW_STYLES[deck?.theme || 'indigo'];
  const primaryExportFormat = getExportFormatForKind(kind);

  return (
    <div
      data-testid="document-studio-modal"
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/55 backdrop-blur-xs p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl h-[90vh] sm:h-[86vh] rounded-2xl border border-zinc-200 dark:border-white/15 bg-white dark:bg-[#11131d] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Toolbar */}
        <div className="px-3 sm:px-4 py-2.5 border-b border-zinc-200/80 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 bg-zinc-50/90 dark:bg-[#151826] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              {kind === 'slides' ? (
                <Presentation className="w-4 h-4" />
              ) : kind === 'sheet' ? (
                <Table2 className="w-4 h-4" />
              ) : (
                <FileText className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                {cleanFilename}
              </div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {kind === 'slides'
                  ? `Презентация · ${deck?.slides.length || 0} сл.${dirty ? ' · не сохранено' : ''}`
                  : kind === 'sheet'
                    ? `Таблица · ${sheetMatrix.length} строк${dirty ? ' · не сохранено' : ''}`
                    : `Документ Word / Markdown${dirty ? ' · не сохранено' : ''}`}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {kind === 'slides' && deck && (
              <div className="flex items-center gap-1 mr-1">
                {(['indigo', 'emerald', 'slate', 'dark'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setDeck({ ...deck, theme: t });
                      setDirty(true);
                    }}
                    title={`Тема: ${t}`}
                    className={`w-5 h-5 rounded-full border-2 cursor-pointer transition ${
                      t === 'indigo'
                        ? 'bg-indigo-600'
                        : t === 'emerald'
                          ? 'bg-emerald-600'
                          : t === 'slate'
                            ? 'bg-slate-700'
                            : 'bg-zinc-950'
                    } ${deck.theme === t ? 'border-amber-400 scale-110' : 'border-white/70 dark:border-zinc-700'}`}
                  />
                ))}
              </div>
            )}

            {kind === 'doc' && (
              <div className="inline-flex rounded-xl bg-zinc-200/70 dark:bg-white/10 p-0.5 text-xs">
                <button
                  type="button"
                  data-testid="doc-mode-preview-btn"
                  onClick={() => setDocMode('preview')}
                  className={`px-2.5 py-1 rounded-lg inline-flex items-center gap-1 cursor-pointer transition ${
                    docMode === 'preview'
                      ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-medium shadow-2xs'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Просмотр</span>
                </button>
                <button
                  type="button"
                  data-testid="doc-mode-edit-btn"
                  onClick={() => setDocMode('edit')}
                  className={`px-2.5 py-1 rounded-lg inline-flex items-center gap-1 cursor-pointer transition ${
                    docMode === 'edit'
                      ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-medium shadow-2xs'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Редактор</span>
                </button>
              </div>
            )}

            <button
              type="button"
              data-testid="studio-save-btn"
              onClick={handleSave}
              disabled={saving || !dirty}
              className="px-3 py-1.5 rounded-xl border border-zinc-300 dark:border-white/15 bg-white dark:bg-white/5 hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-45 text-xs font-medium text-zinc-800 dark:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : savedNotice ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{savedNotice ? 'Сохранено' : 'Сохранить'}</span>
            </button>

            <button
              type="button"
              data-testid="studio-export-primary-btn"
              onClick={() => handleExport(primaryExportFormat)}
              disabled={exporting || loading}
              className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-xs transition"
            >
              {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>Скачать .{primaryExportFormat}</span>
            </button>

            {kind === 'doc' && (
              <button
                type="button"
                onClick={() => window.print()}
                className="hidden sm:inline-flex px-2.5 py-1.5 rounded-xl border border-zinc-300 dark:border-white/15 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10 items-center gap-1 cursor-pointer"
                title="Печать / Сохранить в PDF"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
            )}

            <button
              type="button"
              data-testid="studio-close-btn"
              onClick={onClose}
              className="p-1.5 rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-white/10 cursor-pointer"
              aria-label="Закрыть"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {error && (
          <div className="px-4 py-2 bg-rose-50 dark:bg-rose-500/15 border-b border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2 shrink-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Main Workspace */}
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col md:flex-row">
          {loading ? (
            <div className="flex-1 flex items-center justify-center gap-2 text-sm text-zinc-500">
              <Loader2 className="w-5 h-5 animate-spin text-indigo-500" />
              <span>Загрузка документа…</span>
            </div>
          ) : kind === 'slides' && deck && activeSlide ? (
            <>
              {/* Slide thumbnails rail */}
              <div className="md:w-52 shrink-0 border-b md:border-b-0 md:border-r border-zinc-200/80 dark:border-white/10 bg-zinc-50/70 dark:bg-[#0e1019] p-2 flex md:flex-col gap-2 overflow-x-auto md:overflow-y-auto">
                {deck.slides.map((s, idx) => (
                  <button
                    key={idx}
                    type="button"
                    data-testid={`studio-slide-thumb-${idx}`}
                    onClick={() => setActiveSlideIdx(idx)}
                    className={`shrink-0 w-36 md:w-full text-left p-2 rounded-xl border transition cursor-pointer ${
                      idx === activeSlideIdx
                        ? 'border-indigo-500 bg-indigo-50/80 dark:bg-indigo-500/15 shadow-xs'
                        : 'border-zinc-200 dark:border-white/10 bg-white dark:bg-white/[0.03] hover:border-zinc-300'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400 mb-1">
                      <span>Слайд {idx + 1}</span>
                      {deck.slides.length > 1 && idx === activeSlideIdx && (
                        <span
                          role="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteSlide(idx);
                          }}
                          className="text-rose-500 hover:text-rose-600 p-0.5"
                          title="Удалить слайд"
                        >
                          <Trash2 className="w-3 h-3" />
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200 line-clamp-2">
                      {s.title || `Слайд ${idx + 1}`}
                    </div>
                  </button>
                ))}
                <button
                  type="button"
                  data-testid="studio-add-slide-btn"
                  onClick={addSlide}
                  className="shrink-0 w-28 md:w-full py-2 px-3 rounded-xl border border-dashed border-zinc-300 dark:border-white/20 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:border-indigo-400 hover:text-indigo-600 inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Слайд</span>
                </button>
              </div>

              {/* Slide 16:9 Stage + Inline Editor */}
              <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-6 flex flex-col items-center gap-4 bg-zinc-100/70 dark:bg-[#090a10]">
                <div
                  data-testid="studio-slide-stage"
                  className={`w-full max-w-3xl aspect-[16/9] rounded-2xl shadow-xl border border-zinc-200/80 dark:border-white/10 p-5 sm:p-8 flex flex-col justify-between relative overflow-hidden ${
                    activeSlide.layout === 'title' || (activeSlideIdx === 0 && !(activeSlide.bullets?.length))
                      ? themeStyle.titleBg
                      : themeStyle.slideBg
                  }`}
                >
                  <div className={`absolute top-0 inset-x-0 h-1.5 ${themeStyle.accent}`} />

                  <div className="space-y-3 flex-1 flex flex-col min-h-0 overflow-y-auto pt-1">
                    {activeSlide.badge !== undefined && activeSlide.badge !== '' && (
                      <input
                        type="text"
                        value={activeSlide.badge}
                        onChange={(e) => updateSlide(activeSlideIdx, { badge: e.target.value })}
                        className="text-[11px] font-bold uppercase tracking-wider bg-transparent text-indigo-400 focus:outline-none w-full"
                      />
                    )}
                    <input
                      type="text"
                      data-testid="studio-slide-title-input"
                      value={activeSlide.title || ''}
                      onChange={(e) => updateSlide(activeSlideIdx, { title: e.target.value })}
                      placeholder="Заголовок слайда…"
                      className={`w-full bg-transparent font-bold focus:outline-none focus:ring-1 focus:ring-indigo-400/50 rounded px-1 -mx-1 ${
                        activeSlide.layout === 'title' || activeSlideIdx === 0
                          ? 'text-xl sm:text-3xl'
                          : `text-lg sm:text-2xl ${themeStyle.titleText}`
                      }`}
                    />
                    {(activeSlide.subtitle !== undefined || activeSlide.layout === 'title' || activeSlideIdx === 0) && (
                      <input
                        type="text"
                        value={activeSlide.subtitle || ''}
                        onChange={(e) => updateSlide(activeSlideIdx, { subtitle: e.target.value })}
                        placeholder="Подзаголовок…"
                        className="w-full bg-transparent text-xs sm:text-base opacity-80 focus:outline-none focus:ring-1 focus:ring-indigo-400/50 rounded px-1 -mx-1"
                      />
                    )}

                    {/* Bullets inline editor */}
                    <div className="space-y-1.5 pt-2 flex-1">
                      {(activeSlide.bullets || []).map((bullet, bIdx) => (
                        <div key={bIdx} className="flex items-start gap-2 group">
                          <span className="mt-2 w-1.5 h-1.5 rounded-full bg-indigo-500 shrink-0" />
                          <input
                            type="text"
                            value={bullet}
                            onChange={(e) => {
                              const nextBullets = [...(activeSlide.bullets || [])];
                              nextBullets[bIdx] = e.target.value;
                              updateSlide(activeSlideIdx, { bullets: nextBullets });
                            }}
                            className={`flex-1 min-w-0 bg-transparent text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-indigo-400/50 rounded px-1 py-0.5 ${
                              activeSlide.layout === 'title' ? 'text-white/90' : themeStyle.bodyText
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const nextBullets = (activeSlide.bullets || []).filter((_, i) => i !== bIdx);
                              updateSlide(activeSlideIdx, { bullets: nextBullets });
                            }}
                            className="opacity-0 group-hover:opacity-100 p-1 text-zinc-400 hover:text-rose-500 cursor-pointer"
                            title="Удалить пункт"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => updateSlide(activeSlideIdx, { bullets: [...(activeSlide.bullets || []), 'Новый пункт'] })}
                        className="text-[11px] font-medium text-indigo-500 hover:text-indigo-400 inline-flex items-center gap-1 pt-1 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Добавить пункт</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] opacity-60 pt-2">
                    <span>Кликните по тексту, чтобы отредактировать</span>
                    <span className="font-mono">
                      {activeSlideIdx + 1} / {deck.slides.length}
                    </span>
                  </div>
                </div>

                {/* Slide navigation controls */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={activeSlideIdx <= 0}
                    onClick={() => setActiveSlideIdx((i) => Math.max(0, i - 1))}
                    className="px-3 py-1.5 rounded-xl border border-zinc-200 dark:border-white/15 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Назад</span>
                  </button>
                  <span className="text-xs font-mono text-zinc-500 px-2">
                    {activeSlideIdx + 1} / {deck.slides.length}
                  </span>
                  <button
                    type="button"
                    disabled={activeSlideIdx >= deck.slides.length - 1}
                    onClick={() => setActiveSlideIdx((i) => Math.min(deck.slides.length - 1, i + 1))}
                    className="px-3 py-1.5 rounded-xl border border-zinc-200 dark:border-white/15 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Вперёд</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </>
          ) : kind === 'sheet' ? (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-zinc-50 dark:bg-[#0b0d14]">
              <div className="px-4 py-2 border-b border-zinc-200/80 dark:border-white/10 flex items-center gap-2 bg-white dark:bg-[#11131d] shrink-0">
                <button
                  type="button"
                  data-testid="studio-add-row-btn"
                  onClick={() => {
                    const colLen = Math.max(1, sheetMatrix[0]?.length || 2);
                    setSheetMatrix([...sheetMatrix, Array(colLen).fill('')]);
                    setDirty(true);
                  }}
                  className="px-2.5 py-1 rounded-lg border border-zinc-200 dark:border-white/15 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-white/10 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Строка</span>
                </button>
                <button
                  type="button"
                  data-testid="studio-add-col-btn"
                  onClick={() => {
                    setSheetMatrix(sheetMatrix.map((r, rIdx) => [...r, rIdx === 0 ? `Колонка ${r.length + 1}` : '']));
                    setDirty(true);
                  }}
                  className="px-2.5 py-1 rounded-lg border border-zinc-200 dark:border-white/15 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-white/10 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Столбец</span>
                </button>
              </div>
              <div className="flex-1 overflow-auto p-3">
                <table className="w-full border-collapse text-xs bg-white dark:bg-[#141724] rounded-xl overflow-hidden shadow-xs">
                  <tbody>
                    {sheetMatrix.map((row, rIdx) => (
                      <tr key={rIdx} className={rIdx === 0 ? 'bg-indigo-50/80 dark:bg-indigo-500/15 font-semibold' : 'border-t border-zinc-200/70 dark:border-white/10'}>
                        <td className="px-2 py-1.5 text-[10px] font-mono text-zinc-400 border-r border-zinc-200/70 dark:border-white/10 w-8 text-center">
                          {rIdx + 1}
                        </td>
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} className="border-r border-zinc-200/70 dark:border-white/10 p-0 min-w-[110px]">
                            <input
                              type="text"
                              value={cell}
                              onChange={(e) => {
                                const next = sheetMatrix.map((r, ri) =>
                                  ri === rIdx ? r.map((c, ci) => (ci === cIdx ? e.target.value : c)) : r
                                );
                                setSheetMatrix(next);
                                setDirty(true);
                              }}
                              className="w-full px-2.5 py-1.5 bg-transparent text-zinc-900 dark:text-zinc-100 focus:outline-none focus:bg-indigo-50/50 dark:focus:bg-indigo-500/10"
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            /* Word / Markdown document viewer & editor */
            <div className="flex-1 min-h-0 overflow-y-auto bg-zinc-100/70 dark:bg-[#090a10] p-3 sm:p-6 flex justify-center">
              {docMode === 'edit' ? (
                <textarea
                  data-testid="studio-doc-textarea"
                  value={docText}
                  onChange={(e) => {
                    setDocText(e.target.value);
                    setDirty(true);
                  }}
                  className="w-full max-w-3xl h-full min-h-[420px] p-5 rounded-2xl border border-zinc-200 dark:border-white/15 bg-white dark:bg-[#141724] text-sm font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/35 resize-none shadow-sm"
                />
              ) : (
                <div
                  data-testid="studio-doc-preview"
                  className="w-full max-w-3xl bg-white dark:bg-[#141724] rounded-2xl border border-zinc-200/80 dark:border-white/10 shadow-sm p-6 sm:p-10 prose prose-sm sm:prose dark:prose-invert max-w-none overflow-y-auto"
                  dangerouslySetInnerHTML={{ __html: renderedDocHtml }}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
