import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  FileText,
  Folder,
  FolderOpen,
  FolderGit2,
  GitBranch,
  X,
  FileCode,
  Image as ImageIcon,
  Film,
  Music,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowUp,
  ArrowLeft,
  ChevronRight,
  GitCommit,
  UploadCloud,
  Upload,
  Download,
  RotateCw,
  Trash2,
  Check,
  MoreVertical,
  MessageSquarePlus,
  Sparkles,
  Copy,
  Clipboard,
  Eye,
  FilePlus,
  FolderPlus,
  Pencil,
  Save,
  Search
} from 'lucide-react';
import { Project, FsBrowseResponse, FileContentResponse, GitStatusResponse } from '../types.ts';
import {
  browseFs,
  fetchFileContent,
  uploadProjectFile,
  moveProjectEntry,
  deleteProjectFile,
  saveProjectFile,
  createProjectEntry,
  renameProjectEntry,
  searchProjectFilesApi,
  grepProjectCodeApi,
  ProjectSearchFileItem,
  ProjectGrepMatch,
  buildRawProjectFileUrl,
  fetchGitStatus,
  gitCommit,
  gitPush,
  gitDiscard
} from '../services/api.ts';
import { BottomSheet } from './BottomSheet.tsx';

const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'jfif',
  'webp',
  'gif',
  'svg',
  'bmp',
  'ico',
  'avif'
]);

const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus']);

const getExt = (file: { extension?: string; name: string }): string =>
  (file.extension || file.name.split('.').pop() || '').replace(/^\./, '').toLowerCase();

const isImageFile = (file: FileContentResponse): boolean =>
  Boolean(file.isImage) || IMAGE_EXTENSIONS.has(getExt(file));

const isVideoFile = (file: FileContentResponse): boolean =>
  Boolean(file.isVideo) || VIDEO_EXTENSIONS.has(getExt(file));

const isAudioFile = (file: FileContentResponse): boolean =>
  Boolean(file.isAudio) || AUDIO_EXTENSIONS.has(getExt(file));

const isPdfFile = (file: FileContentResponse): boolean =>
  Boolean(file.isPdf) || getExt(file) === 'pdf';

const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

interface ProjectFileExplorerModalProps {
  project: Project | null;
  worktreePath?: string | null;
  worktreeBranch?: string | null;
  isOpen: boolean;
  onClose: () => void;
  onInsertIntoComposer?: (snippet: string) => void;
}

interface FsItemContextMenuState {
  item: { name: string; path: string; isDirectory: boolean };
  x: number;
  y: number;
}

const isImageName = (name: string): boolean => {
  const ext = (name.split('.').pop() || '').toLowerCase();
  return IMAGE_EXTENSIONS.has(ext);
};

export const ProjectFileExplorerModal: React.FC<ProjectFileExplorerModalProps> = ({
  project,
  worktreePath,
  worktreeBranch,
  isOpen,
  onClose,
  onInsertIntoComposer
}) => {
  const serverId = project?.serverId || 'local';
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
  const [isUploading, setIsUploading] = useState(false);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [gitNotice, setGitNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [fsNotice, setFsNotice] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<FsItemContextMenuState | null>(null);
  const [draggedItem, setDraggedItem] = useState<{ name: string; path: string; isDirectory: boolean } | null>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const [isExternalDragOver, setIsExternalDragOver] = useState(false);
  const externalDragDepthRef = useRef(0);
  const [createMode, setCreateMode] = useState<'file' | 'folder' | null>(null);
  const [createName, setCreateName] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editContent, setEditContent] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMode, setSearchMode] = useState<'files' | 'grep'>('files');
  const [fileSearchResults, setFileSearchResults] = useState<ProjectSearchFileItem[]>([]);
  const [grepResults, setGrepResults] = useState<ProjectGrepMatch[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);

  const projectRoot = (worktreePath && worktreePath.trim()) || project?.path || '';

  useEffect(() => {
    const onResize = () => setIsMobileViewport(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!contextMenu || isMobileViewport) return;
    const handleOutside = (e: MouseEvent) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setContextMenu(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [contextMenu, isMobileViewport]);

  const getRelativePath = (fullPath: string): string => {
    const baseRoot = (worktreePath && worktreePath.trim()) || project?.path || '';
    if (baseRoot && fullPath.startsWith(baseRoot)) {
      const rel = fullPath.slice(baseRoot.length).replace(/^\/+/, '');
      return rel || '.';
    }
    return fullPath;
  };

  const showTempNotice = (msg: string) => {
    setFsNotice(msg);
    window.setTimeout(() => {
      setFsNotice((cur) => (cur === msg ? null : cur));
    }, 2200);
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showTempNotice(label);
    } catch {
      showTempNotice('Не удалось скопировать');
    }
  };

  const openItemContextMenu = (
    e: React.MouseEvent,
    item: { name: string; path: string; isDirectory: boolean },
    fromButton = false
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 232;
    const menuHeight = item.isDirectory ? 260 : 340;
    let x = e.clientX;
    let y = e.clientY;
    if (fromButton && e.currentTarget instanceof HTMLElement) {
      const rect = e.currentTarget.getBoundingClientRect();
      x = rect.right - menuWidth;
      y = rect.bottom + 6;
    }
    const clampedX = Math.max(8, Math.min(x, window.innerWidth - menuWidth - 8));
    const clampedY = Math.max(8, Math.min(y, window.innerHeight - menuHeight - 8));
    setContextMenu({ item, x: clampedX, y: clampedY });
  };

  useEffect(() => {
    if (isOpen && project) {
      const initialPath = (worktreePath && worktreePath.trim()) || project.path;
      setCurrentPath(initialPath);
      setSelectedFile(null);
      setIsEditing(false);
      setEditContent('');
      setCreateMode(null);
      setCreateName('');
      setSearchQuery('');
      setFileSearchResults([]);
      setGrepResults([]);
      setError(null);
      loadFolder(initialPath);
      loadGit(initialPath);
    }
  }, [isOpen, project, worktreePath]);

  useEffect(() => {
    if (!isOpen || !projectRoot) return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setFileSearchResults([]);
      setGrepResults([]);
      setIsSearching(false);
      return;
    }
    if (searchMode === 'grep' && trimmed.length < 2) {
      setGrepResults([]);
      setIsSearching(false);
      return;
    }
    let cancelled = false;
    setIsSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        if (searchMode === 'files') {
          const items = await searchProjectFilesApi(projectRoot, trimmed, 50, serverId);
          if (!cancelled) setFileSearchResults(items);
        } else {
          const matches = await grepProjectCodeApi(projectRoot, trimmed, 60, serverId);
          if (!cancelled) setGrepResults(matches);
        }
      } finally {
        if (!cancelled) setIsSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, projectRoot, searchQuery, searchMode]);

  const loadFolder = async (folderPath: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await browseFs(folderPath, serverId);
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
      const res = await fetchGitStatus(projPath, serverId);
      setGitStatus(res);
    } catch { /* ignore git status errors */ }
  };

  const handleOpenFile = async (filePath: string, startEditing = false) => {
    setIsLoading(true);
    setError(null);
    try {
      const file = await fetchFileContent(filePath, serverId);
      setSelectedFile(file);
      const editable =
        !isImageFile(file) &&
        !isVideoFile(file) &&
        !isAudioFile(file) &&
        !isPdfFile(file) &&
        !file.isBinary;
      if (startEditing && editable) {
        setEditContent(file.content || '');
        setIsEditing(true);
      } else {
        setIsEditing(false);
        setEditContent('');
      }
    } catch (err: any) {
      setError(err.message || 'Не удалось прочитать файл');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSaveFile = async () => {
    if (!selectedFile || isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      const res = await saveProjectFile(selectedFile.path, editContent, serverId);
      setSelectedFile((prev) =>
        prev
          ? {
              ...prev,
              content: editContent,
              size: typeof res.size === 'number' ? res.size : prev.size
            }
          : prev
      );
      setIsEditing(false);
      showTempNotice('Файл сохранён');
    } catch (err: any) {
      setError(err.message || 'Не удалось сохранить файл');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = createName.trim();
    if (!createMode || !trimmed || !currentPath || isCreating) return;
    const isDirectory = createMode === 'folder';
    setIsCreating(true);
    setError(null);
    try {
      const created = await createProjectEntry(currentPath, trimmed, isDirectory, serverId);
      setCreateMode(null);
      setCreateName('');
      setSearchQuery('');
      const refreshed = await browseFs(currentPath, serverId);
      setBrowseData(refreshed);
      setCurrentPath(refreshed.currentPath);
      if (isDirectory) {
        showTempNotice(`Папка ${created.name} создана`);
      } else {
        await handleOpenFile(created.path, true);
        showTempNotice(`Файл ${created.name} создан`);
      }
    } catch (err: any) {
      setError(err.message || 'Не удалось создать элемент');
    } finally {
      setIsCreating(false);
    }
  };

  const handleRenameItem = async (item: { name: string; path: string; isDirectory: boolean }) => {
    const nextName = window.prompt('Новое имя:', item.name);
    if (nextName === null) return;
    const trimmed = nextName.trim();
    if (!trimmed || trimmed === item.name) return;
    setError(null);
    try {
      const res = await renameProjectEntry(item.path, trimmed, serverId);
      const refreshed = await browseFs(currentPath, serverId);
      setBrowseData(refreshed);
      setCurrentPath(refreshed.currentPath);
      if (selectedFile) {
        if (selectedFile.path === item.path) {
          setSelectedFile((prev) => (prev ? { ...prev, path: res.to, name: res.name } : prev));
        } else if (item.isDirectory && selectedFile.path.startsWith(`${item.path}/`)) {
          const suffix = selectedFile.path.slice(item.path.length);
          setSelectedFile((prev) => (prev ? { ...prev, path: `${res.to}${suffix}` } : prev));
        }
      }
      showTempNotice(`Переименовано: ${item.name} → ${res.name}`);
    } catch (err: any) {
      setError(err.message || 'Не удалось переименовать');
    }
  };

  const readFileAsDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error(`Не удалось прочитать файл ${file.name}`));
      reader.readAsDataURL(file);
    });

  const uploadFilesToTargetDir = async (files: File[], targetDir: string) => {
    if (files.length === 0 || !targetDir) return;
    setIsUploading(true);
    setError(null);
    try {
      for (const file of files) {
        const dataUrl = await readFileAsDataUrl(file);
        const commaIdx = dataUrl.indexOf(',');
        const dataBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
        await uploadProjectFile(targetDir, file.name, dataBase64, serverId);
      }
      const res = await browseFs(currentPath, serverId);
      setBrowseData(res);
      setCurrentPath(res.currentPath);
      const relTarget = getRelativePath(targetDir);
      showTempNotice(
        files.length === 1
          ? `Загружен файл ${files[0].name}${relTarget !== '.' ? ` в ${relTarget}` : ''}`
          : `Загружено файлов: ${files.length}`
      );
    } catch (err: any) {
      setError(err.message || 'Ошибка загрузки файла');
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    await uploadFilesToTargetDir(files, currentPath);
  };

  const handleMoveItem = async (
    item: { name: string; path: string; isDirectory: boolean },
    targetDirPath: string
  ) => {
    if (!item.path || !targetDirPath || item.path === targetDirPath) return;
    setError(null);
    try {
      const res = await moveProjectEntry(item.path, targetDirPath, serverId);
      if (res.moved) {
        if (selectedFile?.path === item.path) {
          setSelectedFile(null);
          setIsEditing(false);
        }
        const refreshed = await browseFs(currentPath, serverId);
        setBrowseData(refreshed);
        setCurrentPath(refreshed.currentPath);
        const targetLabel = getRelativePath(targetDirPath);
        showTempNotice(`Перемещено: ${item.name} → ${targetLabel === '.' ? '/' : targetLabel}`);
      }
    } catch (err: any) {
      setError(err.message || 'Не удалось переместить файл');
    }
  };

  const hasExternalFiles = (dt: DataTransfer | null): boolean => {
    if (!dt) return false;
    return Array.from(dt.types || []).includes('Files') && !draggedItem;
  };

  const handleContainerDragEnter = (e: React.DragEvent) => {
    if (!hasExternalFiles(e.dataTransfer)) return;
    e.preventDefault();
    externalDragDepthRef.current += 1;
    setIsExternalDragOver(true);
  };

  const handleContainerDragOver = (e: React.DragEvent) => {
    if (!hasExternalFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleContainerDragLeave = (e: React.DragEvent) => {
    if (!hasExternalFiles(e.dataTransfer)) return;
    e.preventDefault();
    externalDragDepthRef.current = Math.max(0, externalDragDepthRef.current - 1);
    if (externalDragDepthRef.current === 0) {
      setIsExternalDragOver(false);
      setDropTargetPath(null);
    }
  };

  const handleContainerDrop = async (e: React.DragEvent) => {
    externalDragDepthRef.current = 0;
    setIsExternalDragOver(false);
    setDropTargetPath(null);
    if (!hasExternalFiles(e.dataTransfer)) return;
    e.preventDefault();
    const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
    if (files.length > 0 && currentPath) {
      await uploadFilesToTargetDir(files, currentPath);
    }
  };

  const handleDeleteFile = async (item: { name: string; path: string }) => {
    if (!window.confirm(`Удалить файл "${item.name}"?`)) {
      return;
    }
    setDeletingPath(item.path);
    setError(null);
    try {
      await deleteProjectFile(item.path, serverId);
      if (selectedFile?.path === item.path) {
        setSelectedFile(null);
        setIsEditing(false);
      }
      const res = await browseFs(currentPath, serverId);
      setBrowseData(res);
      setCurrentPath(res.currentPath);
    } catch (err: any) {
      setError(err.message || 'Не удалось удалить файл');
    } finally {
      setDeletingPath(null);
    }
  };

  const handleCommit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commitMessage.trim()) return;
    setIsActionLoading(true);
    setGitNotice(null);
    try {
      const res = await gitCommit(currentPath, commitMessage.trim(), stageAll, serverId);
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
      const res = await gitPush(currentPath, 'origin', serverId);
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
      await gitDiscard(currentPath, serverId);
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
                onClick={() => { setActiveTab('files'); setSelectedFile(null); setIsEditing(false); }}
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
          <div
            onDragEnter={handleContainerDragEnter}
            onDragOver={handleContainerDragOver}
            onDragLeave={handleContainerDragLeave}
            onDrop={handleContainerDrop}
            className="relative flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden"
          >
            {/* External OS Drag-and-Drop Overlay */}
            {isExternalDragOver && (
              <div
                data-testid="fs-drop-overlay"
                className="pointer-events-none absolute inset-2 z-30 rounded-xl border-2 border-dashed border-indigo-500 bg-indigo-500/10 dark:bg-indigo-500/15 backdrop-blur-[1px] flex flex-col items-center justify-center gap-2 text-indigo-700 dark:text-indigo-200 animate-in fade-in duration-100"
              >
                <div className="w-12 h-12 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-lg">
                  <Upload className="w-6 h-6" />
                </div>
                <p className="text-sm font-semibold">Отпустите файлы для загрузки</p>
                <p className="text-xs font-mono opacity-80">
                  {dropTargetPath
                    ? `В папку: /${getRelativePath(dropTargetPath)}`
                    : `В текущую папку: ${currentPath.replace(project.path, '') || '/'}`}
                </p>
              </div>
            )}

            {/* Left Column: Directory items (hidden on mobile while viewing a file) */}
            <div
              className={`${
                selectedFile ? 'hidden md:flex' : 'flex flex-1 md:flex-none'
              } w-full md:w-72 md:border-r border-zinc-200 dark:border-zinc-800 flex-col bg-zinc-50/60 dark:bg-zinc-950/40 min-h-0 shrink-0`}
            >
              <div className="p-2 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2 text-xs shrink-0">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <button
                    type="button"
                    data-testid="fs-parent-dir-btn"
                    onClick={() => browseData?.parentPath && loadFolder(browseData.parentPath)}
                    onDragOver={(e) => {
                      const parent = browseData?.parentPath;
                      if (!parent || !parent.startsWith(project.path) || !draggedItem) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      setDropTargetPath(parent);
                    }}
                    onDragLeave={() => {
                      if (dropTargetPath === browseData?.parentPath) setDropTargetPath(null);
                    }}
                    onDrop={async (e) => {
                      const parent = browseData?.parentPath;
                      if (!parent || !parent.startsWith(project.path) || !draggedItem) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const moving = draggedItem;
                      setDraggedItem(null);
                      setDropTargetPath(null);
                      await handleMoveItem(moving, parent);
                    }}
                    disabled={!browseData?.parentPath || !browseData.parentPath.startsWith(project.path)}
                    className={`p-1.5 sm:p-1 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer shrink-0 transition ${
                      dropTargetPath && dropTargetPath === browseData?.parentPath
                        ? 'ring-2 ring-indigo-500 bg-indigo-100 dark:bg-indigo-500/25 text-indigo-600 dark:text-indigo-300'
                        : ''
                    }`}
                    title={draggedItem ? 'Отпустите, чтобы переместить на уровень выше' : 'На уровень выше'}
                  >
                    <ArrowUp className="w-3.5 h-3.5 text-zinc-600 dark:text-zinc-400" />
                  </button>
                  <span className="text-[10px] font-mono text-zinc-500 truncate">
                    {currentPath.replace(project.path, '') || '/'}
                  </span>
                </div>

                <input
                  ref={uploadInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={handleFileUpload}
                />
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    data-testid="fs-new-file-btn"
                    onClick={() => {
                      setCreateMode((prev) => (prev === 'file' ? null : 'file'));
                      setCreateName('');
                    }}
                    disabled={!currentPath}
                    className={`p-1 rounded-md border transition cursor-pointer disabled:opacity-40 ${
                      createMode === 'file'
                        ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300'
                        : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                    }`}
                    title="Новый файл"
                  >
                    <FilePlus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="fs-new-folder-btn"
                    onClick={() => {
                      setCreateMode((prev) => (prev === 'folder' ? null : 'folder'));
                      setCreateName('');
                    }}
                    disabled={!currentPath}
                    className={`p-1 rounded-md border transition cursor-pointer disabled:opacity-40 ${
                      createMode === 'folder'
                        ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300'
                        : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                    }`}
                    title="Новая папка"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="fs-upload-btn"
                    onClick={() => uploadInputRef.current?.click()}
                    disabled={isUploading || !currentPath}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-[11px] font-sans font-medium cursor-pointer shrink-0 transition"
                    title="Загрузить файлы в текущую директорию"
                  >
                    {isUploading ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Upload className="w-3 h-3" />
                    )}
                    <span>{isUploading ? 'Загрузка...' : 'Загрузить'}</span>
                  </button>
                </div>
              </div>

              {createMode && (
                <form
                  data-testid="fs-create-form"
                  onSubmit={handleCreateSubmit}
                  className="p-2 border-b border-zinc-200 dark:border-zinc-800 bg-indigo-50/50 dark:bg-indigo-950/20 space-y-1.5 shrink-0"
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      data-testid="fs-create-input"
                      autoFocus
                      value={createName}
                      onChange={(e) => setCreateName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.stopPropagation();
                          setCreateMode(null);
                          setCreateName('');
                        }
                      }}
                      placeholder={createMode === 'folder' ? 'Имя папки...' : 'Имя файла (напр. index.ts)...'}
                      className="flex-1 min-w-0 px-2 py-1 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-mono text-zinc-900 dark:text-zinc-100 outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      data-testid="fs-create-cancel-btn"
                      onClick={() => {
                        setCreateMode(null);
                        setCreateName('');
                      }}
                      className="px-2 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 text-[11px] hover:bg-zinc-100 dark:hover:bg-zinc-700 cursor-pointer transition"
                    >
                      Отмена
                    </button>
                    <button
                      type="submit"
                      data-testid="fs-create-submit-btn"
                      disabled={!createName.trim() || isCreating}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-[11px] font-medium cursor-pointer transition"
                    >
                      {isCreating && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>Создать</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Search files & grep toolbar */}
              <div className="p-2 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/40 space-y-1.5 shrink-0">
                <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-900 focus-within:ring-2 focus-within:ring-indigo-500">
                  <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <input
                    type="text"
                    data-testid="fs-search-input"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Поиск файлов или кода..."
                    className="flex-1 min-w-0 bg-transparent text-[11px] font-sans text-zinc-800 dark:text-zinc-200 placeholder:text-zinc-400 outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 cursor-pointer shrink-0"
                      title="Очистить поиск"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1 text-[10px] font-sans">
                  <button
                    type="button"
                    data-testid="fs-search-mode-files"
                    onClick={() => setSearchMode('files')}
                    className={`flex-1 py-0.5 px-2 rounded-md font-medium transition cursor-pointer ${
                      searchMode === 'files'
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'bg-zinc-200/70 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    Файлы
                  </button>
                  <button
                    type="button"
                    data-testid="fs-search-mode-grep"
                    onClick={() => setSearchMode('grep')}
                    className={`flex-1 py-0.5 px-2 rounded-md font-medium transition cursor-pointer ${
                      searchMode === 'grep'
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'bg-zinc-200/70 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    Код
                  </button>
                </div>
              </div>

              {error && (!selectedFile || !isMobileViewport) && (
                <div
                  data-testid="fs-error-banner"
                  className="mx-2 mt-2 p-2 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[11px] flex items-start justify-between gap-2 shrink-0"
                >
                  <div className="flex items-start gap-1.5 min-w-0">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span className="break-words">{error}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setError(null)}
                    className="text-rose-400 hover:text-rose-600 dark:hover:text-rose-200 cursor-pointer shrink-0"
                    title="Скрыть ошибку"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-2 space-y-0.5 font-mono text-xs overscroll-contain">
                {searchQuery.trim() ? (
                  isSearching ? (
                    <div className="p-4 text-center text-xs text-zinc-400 font-sans">
                      <Loader2 className="w-4 h-4 animate-spin mx-auto mb-1 text-indigo-500" />
                      Поиск...
                    </div>
                  ) : searchMode === 'files' ? (
                    fileSearchResults.length === 0 ? (
                      <div className="p-4 text-center text-[11px] text-zinc-400 font-sans">
                        Файлы не найдены
                      </div>
                    ) : (
                      fileSearchResults.map((item) => (
                        <button
                          key={item.path}
                          type="button"
                          data-testid="fs-search-file-item"
                          onClick={() => {
                            if (item.isDirectory) {
                              setSearchQuery('');
                              loadFolder(item.path);
                            } else {
                              handleOpenFile(item.path);
                            }
                          }}
                          className={`w-full px-2 py-1.5 rounded-lg text-left transition flex items-start gap-2 cursor-pointer ${
                            selectedFile?.path === item.path
                              ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                              : 'hover:bg-zinc-100 dark:hover:bg-zinc-800/80'
                          }`}
                        >
                          {item.isDirectory ? (
                            <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                          ) : (
                            <FileCode className="w-3.5 h-3.5 text-zinc-400 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-zinc-800 dark:text-zinc-200 font-medium">
                              {item.name}
                            </div>
                            <div className="truncate text-[10px] text-zinc-400">
                              {item.relativePath}
                            </div>
                          </div>
                        </button>
                      ))
                    )
                  ) : searchQuery.trim().length < 2 ? (
                    <div className="p-4 text-center text-[11px] text-zinc-400 font-sans">
                      Введите минимум 2 символа для поиска по коду
                    </div>
                  ) : grepResults.length === 0 ? (
                    <div className="p-4 text-center text-[11px] text-zinc-400 font-sans">
                      Совпадений в коде не найдено
                    </div>
                  ) : (
                    grepResults.map((match, idx) => (
                      <button
                        key={`${match.path}:${match.line}:${idx}`}
                        type="button"
                        data-testid="fs-grep-match-item"
                        onClick={() => handleOpenFile(match.path)}
                        className={`w-full px-2 py-1.5 rounded-lg text-left transition block cursor-pointer ${
                          selectedFile?.path === match.path
                            ? 'bg-indigo-50 dark:bg-indigo-950/40'
                            : 'hover:bg-zinc-100 dark:hover:bg-zinc-800/80'
                        }`}
                      >
                        <div className="truncate text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold">
                          {match.relativePath}:{match.line}
                        </div>
                        <div className="truncate text-[10px] text-zinc-600 dark:text-zinc-400 mt-0.5">
                          {match.preview}
                        </div>
                      </button>
                    ))
                  )
                ) : (
                  <>
                    {isLoading && !selectedFile && (
                      <div className="p-4 text-center text-xs text-zinc-400">
                        <Loader2 className="w-4 h-4 animate-spin mx-auto mb-1 text-indigo-500" />
                        Загрузка...
                      </div>
                    )}

                    {browseData?.items.map((item) => {
                  const isSelected = selectedFile?.path === item.path;
                  const isDeleting = deletingPath === item.path;
                  const isMenuOpenForRow = contextMenu?.item.path === item.path;
                  const isImg = !item.isDirectory && isImageName(item.name);
                  const itemExt = (item.name.split('.').pop() || '').toLowerCase();
                  const isVid = !item.isDirectory && VIDEO_EXTENSIONS.has(itemExt);
                  const isAud = !item.isDirectory && AUDIO_EXTENSIONS.has(itemExt);
                  const isPdf = !item.isDirectory && itemExt === 'pdf';
                  const isDraggingThis = draggedItem?.path === item.path;
                  const isDropTargetThis = item.isDirectory && dropTargetPath === item.path;
                  return (
                    <div
                      key={item.path}
                      data-testid="fs-item-row"
                      draggable
                      onDragStart={(e) => {
                        setDraggedItem({ name: item.name, path: item.path, isDirectory: item.isDirectory });
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('application/x-agentnexus-fs-path', item.path);
                        e.dataTransfer.setData('text/plain', getRelativePath(item.path));
                      }}
                      onDragEnd={() => {
                        setDraggedItem(null);
                        setDropTargetPath(null);
                      }}
                      onDragOver={(e) => {
                        if (!item.isDirectory) return;
                        if (draggedItem && draggedItem.path !== item.path) {
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = 'move';
                          setDropTargetPath(item.path);
                        } else if (hasExternalFiles(e.dataTransfer)) {
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = 'copy';
                          setDropTargetPath(item.path);
                        }
                      }}
                      onDragLeave={(e) => {
                        if (!item.isDirectory) return;
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dropTargetPath === item.path) {
                          setDropTargetPath(null);
                        }
                      }}
                      onDrop={async (e) => {
                        if (!item.isDirectory) return;
                        e.preventDefault();
                        e.stopPropagation();
                        externalDragDepthRef.current = 0;
                        setIsExternalDragOver(false);
                        setDropTargetPath(null);

                        if (draggedItem && draggedItem.path !== item.path) {
                          const moving = draggedItem;
                          setDraggedItem(null);
                          await handleMoveItem(moving, item.path);
                          return;
                        }
                        const droppedFiles = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
                        if (droppedFiles.length > 0) {
                          await uploadFilesToTargetDir(droppedFiles, item.path);
                        }
                      }}
                      onContextMenu={(e) => openItemContextMenu(e, item, false)}
                      className={`w-full px-2 py-1.5 sm:py-1 rounded-lg transition flex items-center gap-1.5 group ${
                        isDropTargetThis
                          ? 'ring-2 ring-indigo-500 bg-indigo-100/80 dark:bg-indigo-500/25 text-indigo-700 dark:text-indigo-200'
                          : isSelected || isMenuOpenForRow
                            ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                            : 'hover:bg-zinc-100 dark:hover:bg-zinc-800/80'
                      } ${isDraggingThis ? 'opacity-45' : ''}`}
                    >
                      <button
                        type="button"
                        onClick={() => (item.isDirectory ? loadFolder(item.path) : handleOpenFile(item.path))}
                        className="flex-1 min-w-0 text-left flex items-center gap-2 py-0.5 cursor-pointer"
                      >
                        {item.isDirectory ? (
                          <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                        ) : isImg ? (
                          <ImageIcon
                            className={`w-4 h-4 shrink-0 ${
                              isSelected ? 'text-indigo-500' : 'text-sky-500/85 group-hover:text-indigo-500'
                            }`}
                          />
                        ) : isVid ? (
                          <Film className="w-4 h-4 shrink-0 text-violet-500/85" />
                        ) : isAud ? (
                          <Music className="w-4 h-4 shrink-0 text-emerald-500/85" />
                        ) : isPdf ? (
                          <FileText className="w-4 h-4 shrink-0 text-rose-500/85" />
                        ) : (
                          <FileCode
                            className={`w-4 h-4 shrink-0 ${
                              isSelected ? 'text-indigo-500' : 'text-zinc-400 group-hover:text-indigo-500'
                            }`}
                          />
                        )}
                        <span className="truncate flex-1 text-zinc-800 dark:text-zinc-200">
                          {item.name}
                        </span>
                        {item.isDirectory && (
                          <ChevronRight className="w-3.5 h-3.5 text-zinc-400 md:opacity-0 md:group-hover:opacity-100 shrink-0" />
                        )}
                      </button>

                      <button
                        type="button"
                        data-testid="fs-item-menu-btn"
                        onClick={(e) => openItemContextMenu(e, item, true)}
                        disabled={isDeleting}
                        className={`p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-700/70 transition cursor-pointer shrink-0 disabled:opacity-50 ${
                          isMenuOpenForRow
                            ? 'opacity-100 bg-indigo-100/70 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300'
                            : 'md:opacity-45 md:group-hover:opacity-100 focus:opacity-100'
                        }`}
                        title={`Действия для ${item.name}`}
                        aria-label={`Действия для ${item.name}`}
                      >
                        {isDeleting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-500" />
                        ) : (
                          <MoreVertical className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  );
                })}
                  </>
                )}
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
                        onClick={() => {
                          setSelectedFile(null);
                          setIsEditing(false);
                        }}
                        className="md:hidden flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-200/80 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 text-[11px] font-sans font-medium cursor-pointer shrink-0"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Файлы</span>
                      </button>
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {selectedFile.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span>{formatFileSize(selectedFile.size)}</span>
                      {!isImageFile(selectedFile) &&
                        !isVideoFile(selectedFile) &&
                        !isAudioFile(selectedFile) &&
                        !isPdfFile(selectedFile) &&
                        !selectedFile.isBinary &&
                        (isEditing ? (
                          <>
                            <button
                              type="button"
                              data-testid="fs-save-file-btn"
                              onClick={handleSaveFile}
                              disabled={isSaving}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-sans text-[11px] font-medium transition cursor-pointer"
                              title="Сохранить (Ctrl+S)"
                            >
                              {isSaving ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Save className="w-3 h-3" />
                              )}
                              <span>{isSaving ? 'Сохранение...' : 'Сохранить'}</span>
                            </button>
                            <button
                              type="button"
                              data-testid="fs-cancel-edit-btn"
                              onClick={() => {
                                setIsEditing(false);
                                setEditContent(selectedFile.content || '');
                              }}
                              disabled={isSaving}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 font-sans text-[11px] font-medium transition cursor-pointer disabled:opacity-50"
                            >
                              <span>Отмена</span>
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            data-testid="fs-edit-file-btn"
                            onClick={() => {
                              setEditContent(selectedFile.content || '');
                              setIsEditing(true);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 font-sans text-[11px] font-medium transition cursor-pointer"
                            title="Редактировать файл"
                          >
                            <Pencil className="w-3 h-3" />
                            <span className="hidden sm:inline">Редактировать</span>
                          </button>
                        ))}
                      {onInsertIntoComposer && (
                        <button
                          type="button"
                          data-testid="fs-preview-insert-path-btn"
                          onClick={() => onInsertIntoComposer(getRelativePath(selectedFile.path))}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-indigo-200 dark:border-indigo-700/60 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 font-sans text-[11px] font-medium transition cursor-pointer"
                          title="Вставить путь к файлу в поле ввода"
                        >
                          <MessageSquarePlus className="w-3 h-3" />
                          <span className="hidden sm:inline">В чат</span>
                        </button>
                      )}
                      <a
                        href={buildRawProjectFileUrl(selectedFile.path, true, serverId)}
                        download={selectedFile.name}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 font-sans text-[11px] font-medium transition"
                        title="Скачать файл"
                      >
                        <Download className="w-3 h-3" />
                        <span className="hidden sm:inline">Скачать</span>
                      </a>
                    </div>
                  </div>
                  {error && isMobileViewport && (
                    <div
                      data-testid="fs-error-banner"
                      className="mx-3 mt-2 p-2 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[11px] flex items-start justify-between gap-2 shrink-0"
                    >
                      <div className="flex items-start gap-1.5 min-w-0">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span className="break-words">{error}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setError(null)}
                        className="text-rose-400 hover:text-rose-600 dark:hover:text-rose-200 cursor-pointer shrink-0"
                        title="Скрыть ошибку"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                  {isImageFile(selectedFile) ? (
                    <div className="flex-1 overflow-auto p-4 sm:p-6 flex flex-col items-center justify-center gap-4 bg-zinc-50/50 dark:bg-zinc-950">
                      <img
                        src={buildRawProjectFileUrl(selectedFile.path, false, serverId)}
                        alt={selectedFile.name}
                        data-testid="fs-image-preview"
                        className="max-w-full max-h-[65vh] object-contain rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100/50 dark:bg-zinc-900/50"
                      />
                      <div className="flex items-center gap-2">
                        <a
                          href={buildRawProjectFileUrl(selectedFile.path, false, serverId)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-xs font-sans font-medium transition"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Открыть</span>
                        </a>
                        <a
                          href={buildRawProjectFileUrl(selectedFile.path, true, serverId)}
                          download={selectedFile.name}
                          data-testid="fs-download-btn"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-sans font-medium transition shadow-xs"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Скачать</span>
                        </a>
                      </div>
                    </div>
                  ) : isVideoFile(selectedFile) ? (
                    <div className="flex-1 overflow-auto p-4 sm:p-6 flex flex-col items-center justify-center gap-4 bg-zinc-50/50 dark:bg-zinc-950">
                      <video
                        controls
                        playsInline
                        src={buildRawProjectFileUrl(selectedFile.path, false, serverId)}
                        data-testid="fs-video-preview"
                        className="max-w-full max-h-[65vh] rounded-lg border border-zinc-200 dark:border-zinc-800 bg-black"
                      />
                      <a
                        href={buildRawProjectFileUrl(selectedFile.path, true, serverId)}
                        download={selectedFile.name}
                        data-testid="fs-download-btn"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-sans font-medium transition shadow-xs"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Скачать видео</span>
                      </a>
                    </div>
                  ) : isAudioFile(selectedFile) ? (
                    <div className="flex-1 overflow-auto p-6 flex items-center justify-center bg-zinc-50/50 dark:bg-zinc-950">
                      <div className="max-w-md w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 text-center space-y-4 shadow-xs">
                        <div className="w-12 h-12 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                          <Music className="w-6 h-6" />
                        </div>
                        <p className="font-mono text-sm font-semibold text-zinc-900 dark:text-zinc-100 break-all">
                          {selectedFile.name}
                        </p>
                        <audio
                          controls
                          src={buildRawProjectFileUrl(selectedFile.path, false, serverId)}
                          data-testid="fs-audio-preview"
                          className="w-full"
                        />
                        <a
                          href={buildRawProjectFileUrl(selectedFile.path, true, serverId)}
                          download={selectedFile.name}
                          data-testid="fs-download-btn"
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-sans font-medium transition shadow-xs"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Скачать аудио</span>
                        </a>
                      </div>
                    </div>
                  ) : isPdfFile(selectedFile) ? (
                    <div className="flex-1 flex flex-col min-h-0 bg-zinc-100 dark:bg-zinc-950">
                      <iframe
                        src={buildRawProjectFileUrl(selectedFile.path, false, serverId)}
                        title={selectedFile.name}
                        data-testid="fs-pdf-preview"
                        className="w-full flex-1 border-0 bg-white"
                      />
                    </div>
                  ) : selectedFile.isBinary ? (
                    <div className="flex-1 overflow-auto p-6 flex items-center justify-center bg-zinc-50/50 dark:bg-zinc-950">
                      <div
                        data-testid="fs-binary-card"
                        className="max-w-sm w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 text-center space-y-4 shadow-xs"
                      >
                        <div className="w-12 h-12 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 flex items-center justify-center mx-auto">
                          <FileText className="w-6 h-6" />
                        </div>
                        <div className="space-y-1 min-w-0">
                          <p className="font-mono text-sm font-semibold text-zinc-900 dark:text-zinc-100 break-all">
                            {selectedFile.name}
                          </p>
                          <div className="flex items-center justify-center gap-2 text-xs font-mono text-zinc-500 dark:text-zinc-400">
                            {selectedFile.extension && (
                              <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 uppercase text-[10px]">
                                .{selectedFile.extension.replace(/^\./, '')}
                              </span>
                            )}
                            <span>{formatFileSize(selectedFile.size)}</span>
                          </div>
                        </div>
                        <a
                          href={buildRawProjectFileUrl(selectedFile.path, true, serverId)}
                          download={selectedFile.name}
                          data-testid="fs-download-btn"
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-sans font-medium transition shadow-xs"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Скачать файл</span>
                        </a>
                      </div>
                    </div>
                  ) : isEditing ? (
                    <textarea
                      data-testid="fs-code-editor"
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                          e.preventDefault();
                          void handleSaveFile();
                        }
                      }}
                      spellCheck={false}
                      className="flex-1 w-full h-full resize-none p-3 sm:p-4 text-xs font-mono text-zinc-800 dark:text-zinc-200 leading-relaxed bg-white dark:bg-zinc-950 outline-none border-0"
                    />
                  ) : (
                    <pre className="flex-1 overflow-auto p-3 sm:p-4 text-xs font-mono text-zinc-800 dark:text-zinc-200 leading-relaxed whitespace-pre-wrap select-text bg-white dark:bg-zinc-950">
                      {selectedFile.content}
                    </pre>
                  )}
                </>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-xs text-zinc-400 font-mono">
                  <FileText className="w-8 h-8 text-zinc-300 dark:text-zinc-700 mb-2" />
                  Выберите файл в левой колонке для просмотра содержимого.
                </div>
              )}
            </div>

            {fsNotice && (
              <div
                data-testid="fs-notice-banner"
                className="pointer-events-none absolute bottom-3 right-3 z-40 px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/95 dark:bg-emerald-950/90 text-emerald-700 dark:text-emerald-200 text-xs font-medium shadow-lg backdrop-blur-xs flex items-center gap-1.5 animate-in fade-in duration-150"
              >
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate max-w-[260px]">{fsNotice}</span>
              </div>
            )}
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

      {/* Desktop Context Menu (Right-click or 3-dots) */}
      {contextMenu && !isMobileViewport && typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={contextMenuRef}
            data-testid="fs-context-menu"
            role="menu"
            style={{ top: contextMenu.y, left: contextMenu.x }}
            className="fixed z-[160] w-58 rounded-xl border border-zinc-200 dark:border-white/12 bg-white dark:bg-[#141722] shadow-2xl py-1.5 text-xs font-sans text-zinc-700 dark:text-zinc-200 animate-in fade-in zoom-in-95 duration-100"
          >
            <div className="px-3 py-1.5 border-b border-zinc-100 dark:border-white/[0.07] mb-1">
              <div className="font-mono text-[11px] font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                {contextMenu.item.name}
              </div>
              <div className="font-mono text-[10px] text-zinc-400 truncate">
                {getRelativePath(contextMenu.item.path)}
              </div>
            </div>

            {onInsertIntoComposer && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="fs-ctx-insert-path"
                  onClick={() => {
                    const rel = getRelativePath(contextMenu.item.path);
                    setContextMenu(null);
                    onInsertIntoComposer(rel);
                  }}
                  className="w-full px-3 py-2 text-left flex items-center gap-2.5 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 hover:text-indigo-700 dark:hover:text-indigo-300 transition cursor-pointer"
                >
                  <MessageSquarePlus className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  <span>Вставить путь в чат</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="fs-ctx-ask-agent"
                  onClick={() => {
                    const rel = getRelativePath(contextMenu.item.path);
                    const prefix = contextMenu.item.isDirectory ? 'Изучи папку' : 'Изучи файл';
                    setContextMenu(null);
                    onInsertIntoComposer(`${prefix} \`${rel}\` `);
                  }}
                  className="w-full px-3 py-2 text-left flex items-center gap-2.5 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 hover:text-indigo-700 dark:hover:text-indigo-300 transition cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                  <span>Попросить агента изучить</span>
                </button>
                <div className="my-1 border-t border-zinc-100 dark:border-white/[0.07]" />
              </>
            )}

            <button
              type="button"
              role="menuitem"
              data-testid="fs-ctx-open"
              onClick={() => {
                const target = contextMenu.item;
                setContextMenu(null);
                if (target.isDirectory) loadFolder(target.path);
                else handleOpenFile(target.path);
              }}
              className="w-full px-3 py-2 text-left flex items-center gap-2.5 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition cursor-pointer"
            >
              {contextMenu.item.isDirectory ? (
                <FolderOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              ) : (
                <Eye className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              )}
              <span>{contextMenu.item.isDirectory ? 'Открыть папку' : 'Открыть предпросмотр'}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              data-testid="fs-ctx-rename"
              onClick={() => {
                const target = contextMenu.item;
                setContextMenu(null);
                void handleRenameItem(target);
              }}
              className="w-full px-3 py-2 text-left flex items-center gap-2.5 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span>Переименовать</span>
            </button>

            <button
              type="button"
              role="menuitem"
              data-testid="fs-ctx-copy-rel"
              onClick={() => {
                const rel = getRelativePath(contextMenu.item.path);
                setContextMenu(null);
                handleCopyText(rel, `Скопирован путь: ${rel}`);
              }}
              className="w-full px-3 py-2 text-left flex items-center gap-2.5 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span>Скопировать путь</span>
            </button>

            <button
              type="button"
              role="menuitem"
              data-testid="fs-ctx-copy-abs"
              onClick={() => {
                const abs = contextMenu.item.path;
                setContextMenu(null);
                handleCopyText(abs, 'Полный путь скопирован');
              }}
              className="w-full px-3 py-2 text-left flex items-center gap-2.5 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition cursor-pointer"
            >
              <Clipboard className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span>Скопировать полный путь</span>
            </button>

            {!contextMenu.item.isDirectory && (
              <>
                <a
                  role="menuitem"
                  data-testid="fs-ctx-download"
                  href={buildRawProjectFileUrl(contextMenu.item.path, true, serverId)}
                  download={contextMenu.item.name}
                  onClick={() => setContextMenu(null)}
                  className="w-full px-3 py-2 text-left flex items-center gap-2.5 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <span>Скачать файл</span>
                </a>
                <div className="my-1 border-t border-zinc-100 dark:border-white/[0.07]" />
                <button
                  type="button"
                  role="menuitem"
                  data-testid="fs-ctx-delete"
                  onClick={() => {
                    const target = contextMenu.item;
                    setContextMenu(null);
                    handleDeleteFile(target);
                  }}
                  className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Удалить файл</span>
                </button>
              </>
            )}
          </div>,
          document.body
        )}

      {/* Mobile Native BottomSheet Context Menu */}
      {isMobileViewport && (
        <BottomSheet
          isOpen={Boolean(contextMenu)}
          onClose={() => setContextMenu(null)}
          title={contextMenu?.item.name || ''}
          subtitle={contextMenu ? getRelativePath(contextMenu.item.path) : undefined}
          testId="fs-context-menu-mobile"
          zIndexClass="z-[160]"
        >
          {contextMenu && (
            <div className="space-y-1.5 text-[13.5px] font-sans">
              {onInsertIntoComposer && (
                <>
                  <button
                    type="button"
                    data-testid="fs-ctx-insert-path"
                    onClick={() => {
                      const rel = getRelativePath(contextMenu.item.path);
                      setContextMenu(null);
                      onInsertIntoComposer(rel);
                    }}
                    className="w-full px-3.5 py-3 rounded-xl bg-white dark:bg-white/[0.05] border border-zinc-200/80 dark:border-white/[0.08] flex items-center gap-3 text-left text-zinc-900 dark:text-zinc-100 active:scale-[0.99] transition cursor-pointer"
                  >
                    <MessageSquarePlus className="w-4 h-4 text-indigo-500 shrink-0" />
                    <span className="font-medium">Вставить путь в чат</span>
                  </button>
                  <button
                    type="button"
                    data-testid="fs-ctx-ask-agent"
                    onClick={() => {
                      const rel = getRelativePath(contextMenu.item.path);
                      const prefix = contextMenu.item.isDirectory ? 'Изучи папку' : 'Изучи файл';
                      setContextMenu(null);
                      onInsertIntoComposer(`${prefix} \`${rel}\` `);
                    }}
                    className="w-full px-3.5 py-3 rounded-xl bg-white dark:bg-white/[0.05] border border-zinc-200/80 dark:border-white/[0.08] flex items-center gap-3 text-left text-zinc-900 dark:text-zinc-100 active:scale-[0.99] transition cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4 text-violet-500 shrink-0" />
                    <span className="font-medium">Попросить агента изучить</span>
                  </button>
                </>
              )}

              <button
                type="button"
                data-testid="fs-ctx-rename"
                onClick={() => {
                  const target = contextMenu.item;
                  setContextMenu(null);
                  void handleRenameItem(target);
                }}
                className="w-full px-3.5 py-3 rounded-xl bg-white dark:bg-white/[0.05] border border-zinc-200/80 dark:border-white/[0.08] flex items-center gap-3 text-left text-zinc-800 dark:text-zinc-200 active:scale-[0.99] transition cursor-pointer"
              >
                <Pencil className="w-4 h-4 text-zinc-400 shrink-0" />
                <span>Переименовать</span>
              </button>

              <button
                type="button"
                data-testid="fs-ctx-copy-rel"
                onClick={() => {
                  const rel = getRelativePath(contextMenu.item.path);
                  setContextMenu(null);
                  handleCopyText(rel, `Скопирован путь: ${rel}`);
                }}
                className="w-full px-3.5 py-3 rounded-xl bg-white dark:bg-white/[0.05] border border-zinc-200/80 dark:border-white/[0.08] flex items-center gap-3 text-left text-zinc-800 dark:text-zinc-200 active:scale-[0.99] transition cursor-pointer"
              >
                <Copy className="w-4 h-4 text-zinc-400 shrink-0" />
                <span>Скопировать путь</span>
              </button>

              <button
                type="button"
                data-testid="fs-ctx-copy-abs"
                onClick={() => {
                  const abs = contextMenu.item.path;
                  setContextMenu(null);
                  handleCopyText(abs, 'Полный путь скопирован');
                }}
                className="w-full px-3.5 py-3 rounded-xl bg-white dark:bg-white/[0.05] border border-zinc-200/80 dark:border-white/[0.08] flex items-center gap-3 text-left text-zinc-800 dark:text-zinc-200 active:scale-[0.99] transition cursor-pointer"
              >
                <Clipboard className="w-4 h-4 text-zinc-400 shrink-0" />
                <span>Скопировать полный путь</span>
              </button>

              {!contextMenu.item.isDirectory && (
                <>
                  <a
                    data-testid="fs-ctx-download"
                    href={buildRawProjectFileUrl(contextMenu.item.path, true, serverId)}
                    download={contextMenu.item.name}
                    onClick={() => setContextMenu(null)}
                    className="w-full px-3.5 py-3 rounded-xl bg-white dark:bg-white/[0.05] border border-zinc-200/80 dark:border-white/[0.08] flex items-center gap-3 text-left text-zinc-800 dark:text-zinc-200 active:scale-[0.99] transition cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-zinc-400 shrink-0" />
                    <span>Скачать файл</span>
                  </a>
                  <button
                    type="button"
                    data-testid="fs-ctx-delete"
                    onClick={() => {
                      const target = contextMenu.item;
                      setContextMenu(null);
                      handleDeleteFile(target);
                    }}
                    className="w-full px-3.5 py-3 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center gap-3 text-left text-rose-600 dark:text-rose-400 font-medium active:scale-[0.99] transition cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4 shrink-0" />
                    <span>Удалить файл</span>
                  </button>
                </>
              )}
            </div>
          )}
        </BottomSheet>
      )}
    </div>
  );
};
