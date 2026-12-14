import React, { useEffect, useState, useMemo } from 'react';
import { marked } from 'marked';
import { sanitizeHtml } from '../services/sanitizeHtml.ts';
import {
  X,
  FileText,
  Copy,
  Check,
  Download,
  Code2,
  Eye,
  Loader2,
  AlertCircle
} from 'lucide-react';
import { fetchFileContent, getAuthToken } from '../services/api.ts';

interface MarkdownViewerModalProps {
  isOpen: boolean;
  source: string | null; // either absolute filesystem path (/home/...) or /api/chats/uploads/...
  title?: string;
  onClose: () => void;
}

export const MarkdownViewerModal: React.FC<MarkdownViewerModalProps> = ({
  isOpen,
  source,
  title,
  onClose
}) => {
  const [content, setContent] = useState<string>('');
  const [fileName, setFileName] = useState<string>(title || 'document.md');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'rendered' | 'raw'>('rendered');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen || !source) return;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setError(null);
      setViewMode('rendered');

      try {
        const cleanSrc = source.split('#')[0].split('?')[0];
        const fallbackName = cleanSrc.split('/').pop() || title || 'document.md';
        setFileName(fallbackName);

        if (cleanSrc.startsWith('/api/chats/uploads/') || cleanSrc.startsWith('/api/chats/user-files/')) {
          const token = getAuthToken();
          const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
          const res = await fetch(cleanSrc, { headers, credentials: 'include' });
          if (!res.ok) {
            throw new Error(`Не удалось загрузить файл (${res.status})`);
          }
          const txt = await res.text();
          if (!cancelled) setContent(txt);
        } else {
          const data = await fetchFileContent(cleanSrc);
          if (!cancelled) {
            setFileName(data.name || fallbackName);
            setContent(data.content || '');
          }
        }
      } catch (err: any) {
        if (!cancelled) {
          setError(err.message || 'Не удалось открыть Markdown-файл');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [isOpen, source, title]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const renderedHtml = useMemo(() => {
    if (!content) return '';
    try {
      return sanitizeHtml(marked.parse(content) as string);
    } catch {
      return sanitizeHtml(content);
    }
  }, [content]);

  if (!isOpen) return null;

  const handleCopy = () => {
    navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName.endsWith('.md') ? fileName : `${fileName}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/65 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-5"
      onClick={onClose}
    >
      <div
        data-testid="markdown-viewer-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[88dvh] flex flex-col rounded-2xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-[#11131d] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-zinc-200 dark:border-white/10 flex items-center justify-between gap-2 shrink-0 bg-zinc-50/80 dark:bg-[#0d0f16]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3
                data-testid="markdown-viewer-title"
                className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate font-mono"
              >
                {fileName}
              </h3>
              {source && (
                <p className="text-[10.5px] text-zinc-400 dark:text-zinc-500 truncate font-mono">
                  {source.split('#')[0]}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <div className="flex items-center p-0.5 rounded-lg bg-zinc-200/70 dark:bg-zinc-800/90 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode('rendered')}
                className={`px-2 py-1 rounded-md flex items-center gap-1 cursor-pointer transition ${
                  viewMode === 'rendered'
                    ? 'bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-2xs font-medium'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
                title="Просмотр Markdown"
              >
                <Eye className="w-3 h-3" />
                <span className="hidden sm:inline">Просмотр</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('raw')}
                className={`px-2 py-1 rounded-md flex items-center gap-1 cursor-pointer transition ${
                  viewMode === 'raw'
                    ? 'bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-2xs font-medium'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
                title="Исходный текст"
              >
                <Code2 className="w-3 h-3" />
                <span className="hidden sm:inline">Исходник</span>
              </button>
            </div>

            {content && (
              <>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition cursor-pointer"
                  title="Копировать Markdown"
                >
                  {copied ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition cursor-pointer"
                  title="Скачать .md файл"
                >
                  <Download className="w-4 h-4" />
                </button>
              </>
            )}

            <button
              type="button"
              data-testid="markdown-viewer-close-btn"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition cursor-pointer"
              title="Закрыть"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-zinc-400 gap-2 text-xs">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
              <span>Загрузка документа...</span>
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-300 text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          ) : viewMode === 'raw' ? (
            <pre
              data-testid="markdown-viewer-raw"
              className="text-xs font-mono leading-relaxed whitespace-pre-wrap break-words text-zinc-800 dark:text-zinc-200 bg-zinc-50 dark:bg-zinc-950/60 p-4 rounded-xl border border-zinc-200 dark:border-white/10"
            >
              {content}
            </pre>
          ) : (
            <div
              data-testid="markdown-viewer-content"
              className="markdown-body max-w-none"
              dangerouslySetInnerHTML={{ __html: renderedHtml }}
            />
          )}
        </div>
      </div>
    </div>
  );
};
