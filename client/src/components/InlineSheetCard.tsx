import React, { useEffect, useRef, useState } from 'react';
import {
  Table2,
  Cloud,
  Check,
  Loader2,
  Undo2,
  Redo2,
  FileOutput,
  ChevronDown,
  Download,
  Maximize2,
  Minimize2,
  Plus,
  Moon,
  Sun
} from 'lucide-react';
import { downloadExportedSandboxFile } from './DocumentStudioModal.tsx';

function getAuthHeaders(): Record<string, string> {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('pm_token') : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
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

interface InlineSheetCardProps {
  src: string;
  filename: string;
}

export const InlineSheetCard: React.FC<InlineSheetCardProps> = ({ src, filename }) => {
  const cleanFilename = filename.split('/').pop() || filename;
  const [matrix, setMatrix] = useState<string[][]>([['Колонка 1', 'Колонка 2'], ['', '']]);
  const [isJsonSheet, setIsJsonSheet] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [darkCanvas, setDarkCanvas] = useState(false);

  const [past, setPast] = useState<string[][][]>([]);
  const [future, setFuture] = useState<string[][][]>([]);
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
        if (cleanFilename.toLowerCase().endsWith('.json')) {
          try {
            const parsed = JSON.parse(text);
            setIsJsonSheet(true);
            if (parsed?.sheets?.[0]) {
              const sh = parsed.sheets[0];
              const m: string[][] = [];
              if (Array.isArray(sh.headers)) m.push(sh.headers.map(String));
              if (Array.isArray(sh.rows)) m.push(...sh.rows.map((r: unknown[]) => r.map((c) => String(c ?? ''))));
              setMatrix(m.length > 0 ? m : [['Колонка 1', 'Колонка 2'], ['', '']]);
            } else if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === 'object') {
              const headers = Object.keys(parsed[0]);
              setMatrix([headers, ...parsed.map((o: Record<string, unknown>) => headers.map((h) => String(o?.[h] ?? '')))]);
            } else {
              setMatrix(parseCsvToMatrix(text));
            }
          } catch {
            setMatrix(parseCsvToMatrix(text));
          }
        } else {
          setIsJsonSheet(false);
          setMatrix(parseCsvToMatrix(text));
        }
        setPast([]);
        setFuture([]);
        setDirty(false);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Ошибка загрузки таблицы');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [src, cleanFilename]);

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

  const serialize = (m: string[][]) =>
    isJsonSheet
      ? JSON.stringify({ sheets: [{ name: 'Лист 1', headers: m[0] || [], rows: m.slice(1) }] }, null, 2)
      : serializeMatrixToCsv(m);

  const persistMatrix = async (m: string[][]): Promise<boolean> => {
    setSaving(true);
    try {
      const res = await fetch(`/api/chats/user-files/${encodeURIComponent(cleanFilename)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ content: serialize(m) })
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

  const commitMatrix = (next: string[][]) => {
    setPast((p) => [...p.slice(-24), matrix]);
    setFuture([]);
    setMatrix(next);
    setDirty(true);
    if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
    autoSaveRef.current = setTimeout(() => persistMatrix(next), 1200);
  };

  const handleUndo = () => {
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [matrix, ...f.slice(0, 24)]);
    setMatrix(prev);
    setDirty(true);
    if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
    autoSaveRef.current = setTimeout(() => persistMatrix(prev), 800);
  };

  const handleRedo = () => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p.slice(-24), matrix]);
    setMatrix(next);
    setDirty(true);
    if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
    autoSaveRef.current = setTimeout(() => persistMatrix(next), 800);
  };

  const handleExportXlsx = async () => {
    if (exporting) return;
    setExportMenuOpen(false);
    setExporting(true);
    try {
      if (dirty) await persistMatrix(matrix);
      await downloadExportedSandboxFile(cleanFilename, 'xlsx');
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadCsv = () => {
    setExportMenuOpen(false);
    const blob = new Blob([serializeMatrixToCsv(matrix)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = cleanFilename.replace(/\.json$/i, '.csv');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (loading) {
    return (
      <div className="mt-3 p-5 rounded-3xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#12141e] flex items-center justify-center gap-2 text-xs text-zinc-500">
        <Loader2 className="w-4 h-4 animate-spin text-emerald-500" />
        <span>Загрузка таблицы…</span>
      </div>
    );
  }

  if (error) return null;

  const sheetTitle = cleanFilename.replace(/\.(?:sheet\.json|csv|json)$/i, '');

  return (
    <div
      data-testid={isFullscreen ? 'inline-sheet-fullscreen' : 'inline-sheet-card'}
      className={
        isFullscreen
          ? 'fixed inset-0 z-[130] bg-white dark:bg-[#0b0d14] flex flex-col overflow-hidden'
          : 'mt-3 rounded-3xl border border-zinc-200/90 dark:border-white/12 bg-white dark:bg-[#12141e] shadow-sm overflow-visible'
      }
    >
      {/* Top Toolbar */}
      <div className="px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 dark:border-white/8 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Table2 className="w-4 h-4 text-emerald-500 shrink-0 hidden sm:block" />
          <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
            {sheetTitle}
          </span>
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              data-testid="inline-sheet-save-status"
              onClick={() => persistMatrix(matrix)}
              title={saving ? 'Сохранение…' : dirty ? 'Сохранить таблицу' : 'Все изменения сохранены'}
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
              data-testid="inline-sheet-export-btn"
              onClick={() => setExportMenuOpen((v) => !v)}
              disabled={exporting}
              className="px-3.5 py-1.5 rounded-full bg-zinc-100 hover:bg-zinc-200/80 dark:bg-white/10 dark:hover:bg-white/15 text-zinc-800 dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              {exporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500" />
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
                  data-testid="inline-sheet-export-xlsx-btn"
                  onClick={handleExportXlsx}
                  className="w-full px-3 py-2 text-left text-xs font-medium text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Скачать Excel (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadCsv}
                  className="w-full px-3 py-2 text-left text-xs text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Скачать CSV (.csv)</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            data-testid="inline-sheet-fullscreen-btn"
            onClick={() => setIsFullscreen((v) => !v)}
            title={isFullscreen ? 'Свернуть (Esc)' : 'На весь экран'}
            className="p-1.5 rounded-xl text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/10 transition cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Sub-bar: + Строка / + Столбец + Dark/Light toggle */}
      <div className="px-4 sm:px-6 pt-3 pb-2 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="inline-sheet-add-row-btn"
            onClick={() => {
              const cols = Math.max(1, matrix[0]?.length || 2);
              commitMatrix([...matrix, Array(cols).fill('')]);
            }}
            className="px-2.5 py-1 rounded-full bg-zinc-100/90 dark:bg-white/8 hover:bg-zinc-200/80 dark:hover:bg-white/15 text-xs font-medium text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-1 cursor-pointer transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Строка</span>
          </button>
          <button
            type="button"
            data-testid="inline-sheet-add-col-btn"
            onClick={() => {
              commitMatrix(matrix.map((r, rIdx) => [...r, rIdx === 0 ? `Колонка ${r.length + 1}` : '']));
            }}
            className="px-2.5 py-1 rounded-full bg-zinc-100/90 dark:bg-white/8 hover:bg-zinc-200/80 dark:hover:bg-white/15 text-xs font-medium text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-1 cursor-pointer transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Столбец</span>
          </button>
          <span className="text-[11px] font-mono text-zinc-400 pl-1">
            {matrix.length} × {matrix[0]?.length || 0}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setDarkCanvas((v) => !v)}
          title={darkCanvas ? 'Светлая таблица' : 'Тёмная таблица'}
          className="w-8 h-8 rounded-full border border-zinc-200/80 dark:border-white/15 bg-white dark:bg-zinc-900 shadow-2xs flex items-center justify-center text-zinc-600 dark:text-zinc-300 hover:text-emerald-600 cursor-pointer transition"
        >
          {darkCanvas ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Editable Spreadsheet Grid */}
      <div
        className={
          isFullscreen
            ? 'flex-1 min-h-0 overflow-auto px-4 sm:px-8 pb-6'
            : 'px-4 sm:px-6 pb-5'
        }
      >
        <div
          data-testid="inline-sheet-stage"
          className={`w-full rounded-xl border shadow-md overflow-auto ${
            isFullscreen ? 'max-w-6xl mx-auto max-h-full' : 'max-h-[340px]'
          } ${
            darkCanvas
              ? 'bg-[#0B1221] border-white/10 text-slate-100'
              : 'bg-white border-zinc-200/90 text-slate-900'
          }`}
        >
          <table className="w-full border-collapse text-xs">
            <tbody>
              {matrix.map((row, rIdx) => (
                <tr
                  key={rIdx}
                  className={
                    rIdx === 0
                      ? darkCanvas
                        ? 'bg-white/[0.06] font-semibold'
                        : 'bg-indigo-50/80 font-semibold'
                      : darkCanvas
                        ? 'border-t border-white/10'
                        : 'border-t border-zinc-200/70'
                  }
                >
                  <td
                    className={`px-2 py-2 text-[10px] font-mono opacity-45 w-8 text-center border-r ${
                      darkCanvas ? 'border-white/10' : 'border-zinc-200/70'
                    }`}
                  >
                    {rIdx + 1}
                  </td>
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className={`p-0 min-w-[110px] border-r last:border-r-0 ${
                        darkCanvas ? 'border-white/10' : 'border-zinc-200/70'
                      }`}
                    >
                      <input
                        type="text"
                        value={cell}
                        onChange={(e) => {
                          const next = matrix.map((r, ri) =>
                            ri === rIdx ? r.map((c, ci) => (ci === cIdx ? e.target.value : c)) : r
                          );
                          commitMatrix(next);
                        }}
                        className="w-full px-3 py-2 bg-transparent focus:outline-none focus:bg-indigo-500/10"
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
