import React, { useState, useEffect } from 'react';
import {
  FileText,
  Folder,
  FolderGit2,
  GitBranch,
  X,
  FileCode,
  CheckCircle2,
  AlertCircle,
  FileDiff,
  Loader2,
  ArrowUp,
  ArrowLeft,
  ChevronRight,
  GitCommit,
  UploadCloud,
  RotateCcw,
  RotateCw,
  Trash2,
  Check
} from 'lucide-react';
import { Project, FsBrowseResponse, FileContentResponse, GitStatusResponse } from '../types.ts';
import {
  browseFs,
  fetchFileContent,
  fetchGitStatus,
  gitCommit,
  gitPush,
  gitDiscard
} from '../services/api.ts';

interface ProjectFileExplorerModalProps {
  project: Project | null;
  worktreePath?: string | null;
  worktreeBranch?: string | null;
  isOpen: boolean;
  onClose: () => void;
}

export const ProjectFileExplorerModal: React.FC<ProjectFileExplorerModalProps> = ({
  project,
  worktreePath,
  worktreeBranch,
  isOpen,
  onClose
}) => {
  const [activeTab, setActiveTab] = useState<'files' | 'git'>('files');
  const [currentPath, setCurrentPath] = useState<string>('');
  const [browseData, setBrowseData] = useState<FsBrowseResponse | null>(null);
  const [selectedFile, setSelectedFile] = useState<FileContentResponse | null>(null);
  const [gitStatus, setGitStatus] = useState<GitStatusResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState('');
  const [stageAll, setStageAll] = useState(true);
  const [isActionLoading, setIsActionLoading] = useState(false);
  const [gitNotice, setGitNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    if (isOpen && project) {
      const initialPath = (worktreePath && worktreePath.trim()) || project.path;
      setCurrentPath(initialPath);
      loadFolder(initialPath);
      loadGit(initialPath);
    }
  }, [isOpen, project, worktreePath]);

  const loadFolder = async (folderPath: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await browseFs(folderPath);
      setBrowseData(res);
      setCurrentPath(res.currentPath);
    } catch (err: any) {
      setError(err.message || 'Ошибка чтения файлов');
    } finally {
      setIsLoading(false);
    }
  };

  const loadGit = async (projPath: string) => {
    try {
      const res = await fetchGitStatus(projPath);
      setGitStatus(res);
    } catch { /* ignore git status errors */ }
  };

  const handleOpenFile = async (filePath: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const file = await fetchFileContent(filePath);
      setSelectedFile(file);
    } catch (err: any) {
      setError(err.message || 'Не удалось прочитать файл');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCommit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commitMessage.trim()) return;
    setIsActionLoading(true);
    setGitNotice(null);
    try {
      const res = await gitCommit(currentPath, commitMessage.trim(), stageAll);
      setCommitMessage('');
      setGitNotice({ type: 'success', message: 'Коммит успешно создан: ' + res.output.split('\n')[0] });
      await loadGit(currentPath);
      await loadFolder(currentPath);
    } catch (err: any) {
      setGitNotice({ type: 'error', message: err.message || 'Ошибка создания коммита' });
    } finally {
      setIsActionLoading(false);
    }
  };

  const handlePush = async () => {
    setIsActionLoading(true);
    setGitNotice(null);
    try {
      const res = await gitPush(currentPath);
      setGitNotice({ type: 'success', message: `Успешный push в origin/${res.branch}` });
      await loadGit(currentPath);
    } catch (err: any) {
      setGitNotice({ type: 'error', message: err.message || 'Ошибка git push' });
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleDiscard = async () => {
    if (!confirm('Вы уверены, что хотите отменить ВСЕ незакоммиченные изменения? Это действие необратимо.')) {
      return;
    }
    setIsActionLoading(true);
    setGitNotice(null);
    try {
      await gitDiscard(currentPath);
      setGitNotice({ type: 'success', message: 'Все незакоммиченные изменения отменены (рабочая копия очищена)' });
      await loadGit(currentPath);
      await loadFolder(currentPath);
    } catch (err: any) {
      setGitNotice({ type: 'error', message: err.message || 'Ошибка отмены изменений' });
    } finally {
      setIsActionLoading(false);
    }
  };

  if (!isOpen || !project) return null;

  return (
    <div
      data-testid="project-files-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/70 backdrop-blur-xs animate-in fade-in duration-200"
    >
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl max-w-4xl w-full shadow-2xl overflow-hidden flex flex-col h-[90dvh] sm:h-[85vh]">
        {/* Header toolbar */}
        <div className="px-3 sm:px-5 py-2.5 sm:py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between shrink-0 bg-zinc-50/50 dark:bg-zinc-950/40 gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-indigo-50 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <FolderGit2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <h3 className="font-semibold text-xs sm:text-sm text-zinc-900 dark:text-zinc-100 truncate">
                  {project.name}
                </h3>
                {project.gitBranch && (
                  <span className="hidden xs:flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.2 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 shrink-0">
                    <GitBranch className="w-2.5 h-2.5" />
                    {project.gitBranch}
                  </span>
                )}
                {worktreeBranch && (
                  <span className="flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.2 rounded bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 shrink-0">
                    <GitBranch className="w-2.5 h-2.5 text-emerald-500" />
                    <span className="hidden sm:inline">Worktree: </span>{worktreeBranch}
                  </span>
                )}
              </div>
              <p className="text-[10px] sm:text-[11px] text-zinc-500 dark:text-zinc-400 font-mono truncate max-w-[140px] xs:max-w-xs sm:max-w-md">
                {project.path}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Tabs */}
            <div className="flex rounded-lg p-0.5 bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700/60 text-xs">
              <button
                data-testid="tab-files"
                onClick={() => { setActiveTab('files'); setSelectedFile(null); }}
                className={`px-2.5 sm:px-3 py-1 rounded-md font-medium transition cursor-pointer ${
                  activeTab === 'files'
                    ? 'bg-white dark:bg-zinc-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                Файлы
              </button>
              <button
                data-testid="tab-git"
                onClick={() => setActiveTab('git')}
                className={`px-2.5 sm:px-3 py-1 rounded-md font-medium transition cursor-pointer flex items-center gap-1 ${
                  activeTab === 'git'
                    ? 'bg-white dark:bg-zinc-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                <span className="hidden sm:inline">Git Diff</span>
                <span className="sm:hidden">Git Diff</span>
                {gitStatus && !gitStatus.isClean && (
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                )}
              </button>
            </div>

            <button
              onClick={onClose}
              data-testid="close-files-modal-btn"
              className="p-1 rounded-lg text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 transition cursor-pointer shrink-0"
              title="Закрыть (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab 1: File Explorer and Code Preview (Master-Detail on mobile, Split Pane on md+) */}
        {activeTab === 'files' && (
          <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
            {/* Left Column: Directory items (hidden on mobile while viewing a file) */}
            <div
              className={`${
                selectedFile ? 'hidden md:flex' : 'flex flex-1 md:flex-none'
              } w-full md:w-72 md:border-r border-zinc-200 dark:border-zinc-800 flex-col bg-zinc-50/60 dark:bg-zinc-950/40 min-h-0 shrink-0`}
            >
              <div className="p-2 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between text-xs shrink-0">
                <button
                  onClick={() => browseData?.parentPath && loadFolder(browseData.parentPath)}
                  disabled={!browseData?.parentPath || !browseData.parentPath.startsWith(project.path)}
                  className="p-1.5 sm:p-1 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                  title="На уровень выше"
                >
                  <ArrowUp className="w-3.5 h-3.5 text-zinc-600 dark:text-zinc-400" />
                </button>
                <span className="text-[10px] font-mono text-zinc-500 truncate max-w-[200px]">
                  {currentPath.replace(project.path, '') || '/'}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-2 space-y-0.5 font-mono text-xs overscroll-contain">
                {isLoading && !selectedFile && (
                  <div className="p-4 text-center text-xs text-zinc-400">
                    <Loader2 className="w-4 h-4 animate-spin mx-auto mb-1 text-indigo-500" />
                    Загрузка...
                  </div>
                )}

                {browseData?.items.map((item) => (
                  <button
                    key={item.path}
                    onClick={() => item.isDirectory ? loadFolder(item.path) : handleOpenFile(item.path)}
                    className="w-full text-left px-2.5 py-2 sm:px-2 sm:py-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition flex items-center gap-2 group cursor-pointer"
                  >
                    {item.isDirectory ? (
                      <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                    ) : (
                      <FileCode className="w-4 h-4 text-zinc-400 group-hover:text-indigo-500 shrink-0" />
                    )}
                    <span className="truncate flex-1 text-zinc-800 dark:text-zinc-200">
                      {item.name}
                    </span>
                    {item.isDirectory && (
                      <ChevronRight className="w-3.5 h-3.5 text-zinc-400 md:opacity-0 md:group-hover:opacity-100 shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            </div>

            {/* Right Column: File Content Viewer (full height on mobile when a file is open) */}
            <div
              className={`${
                selectedFile ? 'flex' : 'hidden md:flex'
              } flex-1 flex-col min-h-0 bg-white dark:bg-zinc-950 overflow-hidden`}
            >
              {selectedFile ? (
                <>
                  <div className="px-3 sm:px-4 py-2 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 flex items-center justify-between gap-2 text-xs font-mono text-zinc-600 dark:text-zinc-400 shrink-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        data-testid="mobile-back-to-files-btn"
                        onClick={() => setSelectedFile(null)}
                        className="md:hidden flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-200/80 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 text-[11px] font-sans font-medium cursor-pointer shrink-0"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Файлы</span>
                      </button>
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {selectedFile.name}
                      </span>
                    </div>
                    <span className="shrink-0">{(selectedFile.size / 1024).toFixed(1)} KB</span>
                  </div>
                  <pre className="flex-1 overflow-auto p-3 sm:p-4 text-xs font-mono text-zinc-800 dark:text-zinc-200 leading-relaxed whitespace-pre-wrap select-text bg-white dark:bg-zinc-950">
                    {selectedFile.content}
                  </pre>
                </>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-xs text-zinc-400 font-mono">
                  <FileText className="w-8 h-8 text-zinc-300 dark:text-zinc-700 mb-2" />
                  Выберите файл в левой колонке для просмотра содержимого.
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab 2: Git Status and Diff */}
        {activeTab === 'git' && (
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {!gitStatus?.isGitRepo ? (
              <div className="p-8 text-center text-xs text-zinc-400 font-mono">
                Директория проекта не является Git-репозиторием.
              </div>
            ) : (
              <>
                {/* Git Toolbar Header */}
                <div className="flex flex-wrap items-center justify-between p-3 rounded-xl bg-zinc-100/80 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-700/60 gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-mono font-semibold bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200">
                      <GitBranch className="w-3.5 h-3.5 text-indigo-500" />
                      <span className="text-zinc-400 font-normal">Ветка:</span>
                      <span>{gitStatus.branch || 'HEAD'}</span>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-medium ${
                        gitStatus.isClean
                          ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {gitStatus.isClean ? 'Чисто' : `Изменено файлов: ${gitStatus.changedFiles.length}`}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="git-refresh-btn"
                      onClick={() => loadGit(currentPath)}
                      disabled={isActionLoading}
                      className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition cursor-pointer"
                      title="Обновить статус Git"
                    >
                      <RotateCw className={`w-3.5 h-3.5 ${isActionLoading ? 'animate-spin' : ''}`} />
                    </button>

                    <button
                      type="button"
                      data-testid="git-push-btn"
                      onClick={handlePush}
                      disabled={isActionLoading}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50 transition shadow-xs"
                      title="Отправить коммиты в удаленный репозиторий"
                    >
                      <UploadCloud className="w-3.5 h-3.5" />
                      <span>{isActionLoading ? 'Выполняется...' : 'Git Push'}</span>
                    </button>
                  </div>
                </div>

                {/* Status Notice Alert */}
                {gitNotice && (
                  <div
                    className={`p-3 rounded-xl border text-xs flex items-center justify-between ${
                      gitNotice.type === 'success'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-300'
                        : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-300'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {gitNotice.type === 'success' ? (
                        <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      )}
                      <span className="font-mono">{gitNotice.message}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setGitNotice(null)}
                      className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Commit & Discard Card (When there are changes) */}
                {!gitStatus.isClean ? (
                  <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950/60 shadow-xs space-y-3">
                    <form onSubmit={handleCommit} className="space-y-3">
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <div className="flex-1 flex items-center bg-zinc-50 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg px-3 py-1.5 focus-within:ring-2 focus-within:ring-emerald-500 focus-within:border-transparent">
                          <GitCommit className="w-4 h-4 text-zinc-400 mr-2 shrink-0" />
                          <input
                            type="text"
                            data-testid="git-commit-input"
                            value={commitMessage}
                            onChange={(e) => setCommitMessage(e.target.value)}
                            placeholder="Сообщение коммита (например: feat: implement new feature)..."
                            className="w-full text-xs font-mono bg-transparent text-zinc-800 dark:text-zinc-200 outline-none"
                          />
                        </div>

                        <button
                          type="submit"
                          data-testid="git-commit-btn"
                          disabled={!commitMessage.trim() || isActionLoading}
                          className="flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50 transition shadow-xs shrink-0"
                        >
                          <GitCommit className="w-3.5 h-3.5" />
                          <span>Закоммитить</span>
                        </button>
                      </div>

                      <div className="flex items-center justify-between text-xs pt-1">
                        <label className="flex items-center gap-2 cursor-pointer text-zinc-600 dark:text-zinc-400 font-mono text-[11px]">
                          <input
                            type="checkbox"
                            checked={stageAll}
                            onChange={(e) => setStageAll(e.target.checked)}
                            className="w-3.5 h-3.5 text-emerald-600 rounded border-zinc-300 focus:ring-emerald-500 cursor-pointer"
                          />
                          <span>Добавить все измененные файлы (git add -A)</span>
                        </label>

                        <button
                          type="button"
                          data-testid="git-discard-btn"
                          onClick={handleDiscard}
                          disabled={isActionLoading}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-medium cursor-pointer transition shrink-0"
                          title="Отменить все незакоммиченные изменения в рабочей директории"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Отменить изменения (Discard)</span>
                        </button>
                      </div>
                    </form>
                  </div>
                ) : (
                  <div className="p-8 text-center space-y-2 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-zinc-50/50 dark:bg-zinc-950/40">
                    <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
                    <h4 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                      Рабочая ветка чиста
                    </h4>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">
                      В ветке <span className="text-indigo-500 font-semibold">{gitStatus.branch}</span> нет незакоммиченных изменений.
                    </p>
                  </div>
                )}

                {/* Changed files list */}
                {gitStatus.changedFiles.length > 0 && (
                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden font-mono text-xs">
                    <div className="bg-zinc-100 dark:bg-zinc-800/60 px-3 py-2 font-semibold text-zinc-700 dark:text-zinc-300 text-[11px] uppercase tracking-wider">
                      Измененные файлы ({gitStatus.changedFiles.length})
                    </div>
                    <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                      {gitStatus.changedFiles.map((item, idx) => (
                        <div key={idx} className="px-3 py-2 flex items-center justify-between hover:bg-zinc-50 dark:hover:bg-zinc-900/50">
                          <span className="text-zinc-800 dark:text-zinc-200">{item.file}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              item.status === 'M'
                                ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                                : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                            }`}
                          >
                            {item.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Diff summary */}
                {gitStatus.diffSummary && (
                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-3 bg-zinc-950 font-mono text-xs text-emerald-400 whitespace-pre-wrap">
                    {gitStatus.diffSummary}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
