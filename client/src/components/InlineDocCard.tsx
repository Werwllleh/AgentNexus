import React, { useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import { sanitizeHtml } from '../services/sanitizeHtml.ts';
import {
  FileText,
  Cloud,
  Check,
  Loader2,
  Undo2,
  Redo2,
  FileOutput,
  ChevronDown,
  Download,
  Printer,
  Maximize2,
  Minimize2,
  Eye,
  Pencil,
  Moon,
  Sun
} from 'lucide-react';
import { downloadExportedSandboxFile } from './DocumentStudioModal.tsx';

function getAuthHeaders(): Record<string, string> {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('pm_token') : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

interface InlineDocCardProps {
  src: string;
  filename: string;
}

export const InlineDocCard: React.FC<InlineDocCardProps> = ({ src, filename }) => {
  const cleanFilename = filename.split('/').pop() || filename;
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [darkCanvas, setDarkCanvas] = useState(false);

  const [past, setPast] = useState<string[]>([]);
  const [future, setFuture] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const exportMenuRef = useRef<HTMLDivElement>(null);
  const autoSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
        setContent(text);
        setPast([]);
        setFuture([]);
        setDirty(false);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Ошибка загрузки документа');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [src]);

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

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

  useEffect(() => {
    return () => {
      if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
    };
  }, []);

  const persistDoc = async (textToSave: string): Promise<boolean> => {
    setSaving(true);
    try {
      const res = await fetch(`/api/chats/user-files/${encodeURIComponent(cleanFilename)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ content: textToSave })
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

  const handleChange = (nextText: string) => {
    setPast((p) => [...p.slice(-24), content]);
    setFuture([]);
    setContent(nextText);
    setDirty(true);
    if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
    autoSaveRef.current = setTimeout(() => persistDoc(nextText), 1200);
  };

  const handleUndo = () => {
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [content, ...f.slice(0, 24)]);
    setContent(prev);
    setDirty(true);
    if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
    autoSaveRef.current = setTimeout(() => persistDoc(prev), 800);
  };

  const handleRedo = () => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p.slice(-24), content]);
    setContent(next);
    setDirty(true);
    if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
    autoSaveRef.current = setTimeout(() => persistDoc(next), 800);
  };

  const handleExportDocx = async () => {
    if (exporting) return;
    setExportMenuOpen(false);
    setExporting(true);
    try {
      if (dirty) await persistDoc(content);
      await downloadExportedSandboxFile(cleanFilename, 'docx');
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadMd = () => {
    setExportMenuOpen(false);
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = cleanFilename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const renderedHtml = useMemo(() => {
    try {
      return sanitizeHtml(marked.parse(content || '') as string);
    } catch {
      return sanitizeHtml(content || '');
    }
  }, [content]);

  const docTitle = useMemo(() => {
    const h1 = content.match(/^#\s+(.+)$/m);
    return h1 ? h1[1].replace(/\*\*/g, '').trim() : cleanFilename.replace(/\.[^.]+$/, '');
  }, [content, cleanFilename]);

  if (loading) {
    return (
      <div className="mt-3 p-5 rounded-3xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#12141e] flex items-center justify-center gap-2 text-xs text-zinc-500">
        <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
        <span>Загрузка документа…</span>
      </div>
    );
  }

  if (error) return null;

  return (
    <div
      data-testid={isFullscreen ? 'inline-doc-fullscreen' : 'inline-doc-card'}
      className={
        isFullscreen
          ? 'fixed inset-0 z-[130] bg-white dark:bg-[#0b0d14] flex flex-col overflow-hidden'
          : 'mt-3 rounded-3xl border border-zinc-200/90 dark:border-white/12 bg-white dark:bg-[#12141e] shadow-sm overflow-visible'
      }
    >
      {/* Top Toolbar */}
      <div className="px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 dark:border-white/8 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <FileText className="w-4 h-4 text-blue-500 shrink-0 hidden sm:block" />
          <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
            {docTitle}
          </span>
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              data-testid="inline-doc-save-status"
              onClick={() => persistDoc(content)}
              title={saving ? 'Сохранение…' : dirty ? 'Сохранить изменения' : 'Все изменения сохранены'}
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
              onClick={handleUndo}
              disabled={past.length === 0}
              title="Отменить"
              className="p-1.5 rounded-xl text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-30 transition cursor-pointer"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={future.length === 0}
              title="Повторить"
              className="p-1.5 rounded-xl text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-30 transition cursor-pointer"
            >
              <Redo2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              data-testid="inline-doc-export-btn"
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
              <div className="absolute right-0 mt-1.5 w-52 rounded-2xl border border-zinc-200/90 dark:border-white/15 bg-white dark:bg-[#161822] shadow-xl py-1.5 z-50">
                <button
                  type="button"
                  data-testid="inline-doc-export-docx-btn"
                  onClick={handleExportDocx}
                  className="w-full px-3 py-2 text-left text-xs font-medium text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-blue-500" />
                  <span>Скачать Word (.docx)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExportMenuOpen(false);
                    window.print();
                  }}
                  className="w-full px-3 py-2 text-left text-xs text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Печать / Сохранить PDF</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadMd}
                  className="w-full px-3 py-2 text-left text-xs text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Скачать Markdown (.md)</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            data-testid="inline-doc-fullscreen-btn"
            onClick={() => setIsFullscreen((v) => !v)}
            title={isFullscreen ? 'Свернуть (Esc)' : 'На весь экран'}
            className="p-1.5 rounded-xl text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/10 transition cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Sub-bar: Preview/Edit pill + Dark/Light page toggle */}
      <div className="px-4 sm:px-6 pt-3 pb-2 flex items-center justify-between gap-2 shrink-0">
        <div className="inline-flex items-center rounded-full bg-zinc-100/90 dark:bg-white/8 p-0.5 text-xs font-medium">
          <button
            type="button"
            data-testid="inline-doc-mode-preview"
            onClick={() => setMode('preview')}
            className={`px-3 py-1 rounded-full inline-flex items-center gap-1.5 cursor-pointer transition ${
              mode === 'preview'
                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Просмотр</span>
          </button>
          <button
            type="button"
            data-testid="inline-doc-mode-edit"
            onClick={() => setMode('edit')}
            className={`px-3 py-1 rounded-full inline-flex items-center gap-1.5 cursor-pointer transition ${
              mode === 'edit'
                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>Редактор</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setDarkCanvas((v) => !v)}
          title={darkCanvas ? 'Светлый лист' : 'Тёмный лист'}
          className="w-8 h-8 rounded-full border border-zinc-200/80 dark:border-white/15 bg-white dark:bg-zinc-900 shadow-2xs flex items-center justify-center text-zinc-600 dark:text-zinc-300 hover:text-indigo-600 cursor-pointer transition"
        >
          {darkCanvas ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Document Page Canvas */}
      <div
        className={
          isFullscreen
            ? 'flex-1 min-h-0 overflow-y-auto px-4 sm:px-10 pb-8 flex justify-center'
            : 'px-4 sm:px-6 pb-5'
        }
      >
        <div
          data-testid="inline-doc-stage"
          className={`w-full rounded-xl border shadow-md transition-colors overflow-hidden ${
            isFullscreen ? 'max-w-4xl min-h-[75vh] my-1' : 'max-h-[380px] overflow-y-auto'
          } ${
            darkCanvas
              ? 'bg-[#0B1221] border-white/10 text-slate-100'
              : 'bg-white border-zinc-200/90 text-slate-900'
          }`}
        >
          {mode === 'edit' ? (
            <textarea
              data-testid="inline-doc-textarea"
              value={content}
              onChange={(e) => handleChange(e.target.value)}
              className={`w-full p-5 sm:p-8 bg-transparent font-mono text-xs sm:text-sm focus:outline-none resize-none ${
                isFullscreen ? 'min-h-[72vh]' : 'min-h-[300px]'
              } ${darkCanvas ? 'text-slate-100' : 'text-slate-900'}`}
            />
          ) : (
            <div
              data-testid="inline-doc-preview"
              onDoubleClick={() => setMode('edit')}
              title="Двойной клик — перейти в режим редактирования"
              className={`p-6 sm:p-10 markdown-body max-w-none ${
                darkCanvas ? 'text-slate-100' : 'text-slate-900'
              }`}
              dangerouslySetInnerHTML={{ __html: renderedHtml }}
            />
          )}
        </div>
      </div>
    </div>
  );
};
