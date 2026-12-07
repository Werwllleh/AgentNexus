import React, { useEffect } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  FolderGit2,
  X,
  CheckCircle2,
  ShieldAlert
} from 'lucide-react';
import { ProjectMismatchInfo } from '../types.ts';

interface ProjectMismatchModalProps {
  mismatch: ProjectMismatchInfo | null;
  promptPreview: string;
  onSwitchAndSend: () => void;
  onForceCurrent: () => void;
  onCancel: () => void;
}

export const ProjectMismatchModal: React.FC<ProjectMismatchModalProps> = ({
  mismatch,
  promptPreview,
  onSwitchAndSend,
  onForceCurrent,
  onCancel
}) => {
  useEffect(() => {
    if (!mismatch) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mismatch, onCancel]);

  if (!mismatch) return null;

  const { currentProject, suggestedProject, matchedSignals, reason } = mismatch;
  const trimmedPreview = promptPreview.trim();
  const shortPreview =
    trimmedPreview.length > 180 ? `${trimmedPreview.slice(0, 180)}…` : trimmedPreview;

  return (
    <div
      data-testid="project-mismatch-modal-backdrop"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-2.5 sm:p-4 animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-mismatch-title"
        data-testid="project-mismatch-modal"
        className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#11131d] border border-amber-300/80 dark:border-amber-500/35 shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-4 sm:px-5 pt-4 pb-3 border-b border-zinc-200/80 dark:border-white/10 bg-amber-50/70 dark:bg-amber-500/10">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 mt-0.5">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="project-mismatch-title"
                className="text-sm sm:text-base font-semibold text-zinc-900 dark:text-zinc-100 leading-snug"
              >
                Выполнение остановлено: другой проект
              </h2>
              <p className="text-xs text-zinc-600 dark:text-zinc-300 mt-0.5 leading-relaxed">
                {reason}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            data-testid="mismatch-close-btn"
            aria-label="Закрыть"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/60 dark:hover:bg-white/10 transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-4 sm:px-5 py-4 space-y-3.5 overflow-y-auto">
          {/* Current vs Suggested comparison */}
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-stretch gap-2">
            <div
              data-testid="mismatch-current-project-card"
              className="p-3 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.03] min-w-0"
            >
              <div className="text-[10.5px] uppercase tracking-wider font-semibold text-zinc-500 dark:text-zinc-400 mb-1">
                Сейчас открыт
              </div>
              <div className="flex items-center gap-1.5 font-semibold text-xs sm:text-sm text-zinc-800 dark:text-zinc-200 truncate">
                <FolderGit2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                <span className="truncate">{currentProject.name}</span>
              </div>
              <div
                className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 truncate mt-1"
                title={currentProject.path}
              >
                {currentProject.path}
              </div>
            </div>

            <div className="hidden sm:flex items-center justify-center text-amber-500">
              <ArrowRight className="w-4 h-4" />
            </div>

            <div
              data-testid="mismatch-suggested-project-card"
              className="p-3 rounded-xl border border-indigo-300 dark:border-indigo-500/45 bg-indigo-50/70 dark:bg-indigo-500/10 min-w-0"
            >
              <div className="text-[10.5px] uppercase tracking-wider font-semibold text-indigo-600 dark:text-indigo-400 mb-1 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3 shrink-0" />
                <span>Нужный проект</span>
              </div>
              <div className="flex items-center gap-1.5 font-semibold text-xs sm:text-sm text-indigo-950 dark:text-indigo-100 truncate">
                <FolderGit2 className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span className="truncate">{suggestedProject.name}</span>
              </div>
              <div
                className="text-[11px] font-mono text-indigo-700/80 dark:text-indigo-300/80 truncate mt-1"
                title={suggestedProject.path}
              >
                {suggestedProject.path}
              </div>
            </div>
          </div>

          {/* Matched signals */}
          {Array.isArray(matchedSignals) && matchedSignals.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                Обнаруженные маркеры в промпте:
              </div>
              <div className="flex flex-wrap gap-1.5" data-testid="mismatch-signals-list">
                {matchedSignals.map((sig) => (
                  <span
                    key={sig}
                    className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-amber-100/80 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-300/60 dark:border-amber-500/30"
                  >
                    {sig}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Prompt snippet */}
          {shortPreview && (
            <div className="p-2.5 rounded-xl bg-zinc-100/80 dark:bg-white/[0.04] border border-zinc-200/80 dark:border-white/10">
              <div className="text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                Ваш промпт:
              </div>
              <div className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed break-words">
                {shortPreview}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-5 py-3.5 border-t border-zinc-200/80 dark:border-white/10 bg-zinc-50/70 dark:bg-white/[0.02] flex flex-col gap-2">
          <button
            type="button"
            data-testid="mismatch-switch-and-send-btn"
            onClick={onSwitchAndSend}
            className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer shadow-sm active:scale-[0.99]"
          >
            <span>Перейти в «{suggestedProject.name}» и отправить</span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="mismatch-force-current-btn"
              onClick={onForceCurrent}
              className="py-2 px-3 rounded-xl border border-zinc-300 dark:border-white/15 bg-white dark:bg-white/[0.04] hover:bg-zinc-100 dark:hover:bg-white/[0.08] text-zinc-700 dark:text-zinc-200 text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <ShieldAlert className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="truncate">Всё равно в «{currentProject.name}»</span>
            </button>
            <button
              type="button"
              data-testid="mismatch-cancel-btn"
              onClick={onCancel}
              className="py-2 px-3 rounded-xl border border-zinc-200 dark:border-white/10 bg-transparent hover:bg-zinc-100 dark:hover:bg-white/[0.06] text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 text-xs font-medium transition cursor-pointer"
            >
              Отмена (вернуть в поле ввода)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
