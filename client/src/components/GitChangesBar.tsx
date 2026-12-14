import React, { useState, useEffect, useCallback } from 'react';
import { GitBranch, ChevronDown, ChevronUp, Eye, RotateCcw, Loader2, X } from 'lucide-react';
import { fetchGitStatus, fetchGitFileDiff, checkoutGitFile } from '../services/api.ts';

interface GitChangesBarProps {
  projectPath?: string;
  isRunning: boolean;
  isReadOnlyMode?: boolean;
}

export const GitChangesBar: React.FC<GitChangesBarProps> = ({
  projectPath,
  isRunning,
  isReadOnlyMode = false,
}) => {
  const [changedFiles, setChangedFiles] = useState<Array<{ file: string; status: string }>>([]);
  const [expanded, setExpanded] = useState(false);
  const [activeDiff, setActiveDiff] = useState<{ file: string; diff: string } | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [revertingFile, setRevertingFile] = useState<string | null>(null);

  const loadChanges = useCallback(async () => {
    if (!projectPath) {
      setChangedFiles([]);
      return;
    }
    try {
      const st = await fetchGitStatus(projectPath);
      if (st?.isGitRepo && Array.isArray(st.changedFiles)) {
        setChangedFiles(st.changedFiles);
      } else {
        setChangedFiles([]);
      }
    } catch {
      setChangedFiles([]);
    }
  }, [projectPath]);

  useEffect(() => {
    if (!isRunning) {
      loadChanges();
    }
  }, [projectPath, isRunning, loadChanges]);

  if (!projectPath || changedFiles.length === 0) return null;

  const handleViewDiff = async (file: string) => {
    if (activeDiff?.file === file) {
      setActiveDiff(null);
      return;
    }
    setLoadingDiff(true);
    try {
      const res = await fetchGitFileDiff(projectPath, file);
      setActiveDiff(res);
    } catch {
      setActiveDiff({ file, diff: 'Не удалось загрузить diff' });
    } finally {
      setLoadingDiff(false);
    }
  };

  const handleRevert = async (file: string) => {
    if (!window.confirm(`Откатить изменения в файле «${file}»?`)) return;
    setRevertingFile(file);
    try {
      await checkoutGitFile(projectPath, file);
      if (activeDiff?.file === file) setActiveDiff(null);
      await loadChanges();
    } finally {
      setRevertingFile(null);
    }
  };

  return (
    <div className="px-3 sm:px-6 mb-1.5">
    <div
      data-testid="git-changes-checkpoint-bar"
      className="max-w-3xl mx-auto w-full rounded-xl border border-amber-200/80 dark:border-amber-500/25 bg-amber-50/70 dark:bg-amber-950/25 text-xs overflow-hidden"
    >
      <button
        type="button"
        data-testid="git-changes-toggle-btn"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-amber-800 dark:text-amber-200 hover:bg-amber-100/60 dark:hover:bg-amber-500/10 transition cursor-pointer"
      >
        <span className="flex items-center gap-1.5 font-medium">
          <GitBranch className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>Изменено файлов: {changedFiles.length}</span>
        </span>
        <span className="flex items-center gap-1 text-[11px] opacity-80">
          <span>{expanded ? 'Свернуть' : 'Diff и откат'}</span>
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-amber-200/70 dark:border-amber-500/20 bg-white/80 dark:bg-zinc-950/60 max-h-64 overflow-y-auto divide-y divide-zinc-100 dark:divide-white/[0.06]">
          {changedFiles.slice(0, 25).map((item) => (
            <div key={item.file} className="px-3 py-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 shrink-0">
                  {item.status || 'M'}
                </span>
                <span className="font-mono text-[11.5px] text-zinc-800 dark:text-zinc-200 truncate">
                  {item.file}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  data-testid="git-checkpoint-diff-btn"
                  onClick={() => handleViewDiff(item.file)}
                  className="px-2 py-0.5 rounded-md border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Eye className="w-3 h-3" />
                  <span>Diff</span>
                </button>
                {!isReadOnlyMode && (
                  <button
                    type="button"
                    data-testid="git-checkpoint-revert-btn"
                    disabled={revertingFile === item.file}
                    onClick={() => handleRevert(item.file)}
                    className="px-2 py-0.5 rounded-md border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    title="Откатить изменения файла"
                  >
                    {revertingFile === item.file ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <RotateCcw className="w-3 h-3" />
                    )}
                    <span>Откатить</span>
                  </button>
                )}
              </div>
            </div>
          ))}

          {loadingDiff && (
            <div className="p-3 text-center text-zinc-400 flex items-center justify-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Загрузка diff...</span>
            </div>
          )}

          {activeDiff && !loadingDiff && (
            <div className="p-2.5 bg-zinc-950 text-zinc-100 font-mono text-[11px]">
              <div className="flex items-center justify-between mb-1.5 text-zinc-400">
                <span>{activeDiff.file}</span>
                <button
                  type="button"
                  onClick={() => setActiveDiff(null)}
                  className="p-0.5 rounded hover:bg-zinc-800 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <pre className="overflow-x-auto max-h-48 whitespace-pre leading-relaxed">
                {(activeDiff.diff || 'Нет текстового diff').split('\n').map((line, i) => (
                  <div
                    key={i}
                    className={
                      line.startsWith('+') && !line.startsWith('+++')
                        ? 'text-emerald-400'
                        : line.startsWith('-') && !line.startsWith('---')
                          ? 'text-rose-400'
                          : line.startsWith('@@')
                            ? 'text-sky-400'
                            : 'text-zinc-300'
                    }
                  >
                    {line}
                  </div>
                ))}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
    </div>
  );
};
