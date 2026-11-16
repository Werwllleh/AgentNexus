import React, { useRef, useEffect, useState } from 'react';
import {
  FolderGit2,
  GitBranch,
  Terminal,
  Globe,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  Loader2,
  Square,
  X,
  Menu,
  Files,
  ChevronDown,
  Play,
  FileSearch,
  CheckCircle2,
  GitMerge,
  Trash2
} from 'lucide-react';
import { Project, ConversationDetail, Message } from '../types.ts';
import { MessageCard } from './MessageCard.tsx';
import { PromptInput } from './PromptInput.tsx';

interface ChatAreaProps {
  project: Project | null;
  projects?: Project[];
  onSelectProject?: (id: string) => void;
  conversation: ConversationDetail | null;
  isRunning: boolean;
  onSendPrompt: (prompt: string, mode: string, effort: string, engine?: string, model?: string) => void;
  onStop: () => void;
  activeAssistantMessageId?: string | null;
  securityError?: string | null;
  onDismissSecurityError?: () => void;
  onOpenMobile?: () => void;
  onOpenProjectFiles?: () => void;
  onMergeWorktree?: () => Promise<void>;
  onDiscardWorktree?: () => Promise<void>;
  onToggleTerminal?: () => void;
  isTerminalOpen?: boolean;
  onTogglePreview?: () => void;
  isPreviewOpen?: boolean;
}

export const ChatArea: React.FC<ChatAreaProps> = ({
  project,
  projects,
  onSelectProject,
  conversation,
  isRunning,
  onSendPrompt,
  onStop,
  activeAssistantMessageId,
  securityError,
  onDismissSecurityError,
  onOpenMobile,
  onOpenProjectFiles,
  onMergeWorktree,
  onDiscardWorktree,
  onToggleTerminal,
  isTerminalOpen,
  onTogglePreview,
  isPreviewOpen
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [hasNewWhileScrolled, setHasNewWhileScrolled] = useState(false);
  const [isMerging, setIsMerging] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [worktreeNotice, setWorktreeNotice] = useState<string | null>(null);

  // Track if user is reading previous messages so we don't yank their view
  const handleScroll = () => {
    if (!scrollRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollRef.current;
    const distanceFromBottom = scrollHeight - scrollTop - clientHeight;
    const isNear = distanceFromBottom < 120;
    isNearBottomRef.current = isNear;
    setShowScrollBottom(!isNear);
    if (isNear) {
      setHasNewWhileScrolled(false);
    }
  };

  // Smooth jitter-free auto scroll to bottom only when user is near bottom
  useEffect(() => {
    if (!scrollRef.current) return;

    if (isNearBottomRef.current) {
      requestAnimationFrame(() => {
        if (scrollRef.current && isNearBottomRef.current) {
          scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        }
      });
    } else if (isRunning) {
      setHasNewWhileScrolled(true);
    }
  }, [conversation?.messages, isRunning, securityError]);

  const scrollToBottom = () => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
      isNearBottomRef.current = true;
      setShowScrollBottom(false);
      setHasNewWhileScrolled(false);
    }
  };

  if (!project) {
    return (
      <div className="flex-1 flex flex-col h-full min-h-0 bg-zinc-50 dark:bg-zinc-950 overflow-y-auto">
        {/* Top Header */}
        <header className="h-14 border-b border-zinc-200 dark:border-zinc-800 bg-white/95 dark:bg-zinc-950/95 px-4 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <button
              onClick={onOpenMobile}
              data-testid="open-mobile-menu-btn"
              className="p-1.5 -ml-1 rounded-lg text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer md:hidden"
              title="Открыть меню проектов"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="font-semibold text-xs text-zinc-800 dark:text-zinc-200 font-mono">AgentNexus Studio</span>
          </div>
          <span className="text-[11px] font-mono text-zinc-400">Проект не выбран</span>
        </header>

        {/* Hero Card & Project Grid */}
        <div className="flex-1 flex flex-col items-center justify-center p-6 sm:p-10 max-w-4xl mx-auto w-full text-center">
          <div className="w-16 h-16 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800/60 flex items-center justify-center text-indigo-600 dark:text-indigo-400 mb-5 shadow-lg shadow-indigo-500/10">
            <FolderGit2 className="w-8 h-8" />
          </div>

          <h1 className="text-2xl sm:text-3xl font-bold text-zinc-900 dark:text-zinc-100 mb-2 font-mono" data-testid="empty-project-heading">
            Выберите проект
          </h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 max-w-lg mb-8 font-sans">
            Выберите проект из списка слева или кликните по одной из карточек ниже, чтобы начать диалог с AI-ассистентом.
          </p>

          {/* Quick Select Projects Grid */}
          {projects && projects.length > 0 && (
            <div className="w-full max-w-2xl grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
              {projects.map((p) => (
                <button
                  key={p.id}
                  onClick={() => onSelectProject?.(p.id)}
                  data-testid={`select-project-${p.id}`}
                  className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-indigo-400 dark:hover:border-indigo-500/50 hover:shadow-md transition-all group cursor-pointer flex flex-col justify-between"
                >
                  <div className="flex items-start gap-2.5 mb-2">
                    <div className="w-7 h-7 rounded-lg bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-zinc-500 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 shrink-0 mt-0.5">
                      <FolderGit2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-zinc-900 dark:text-zinc-100 text-xs truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400">
                        {p.name}
                      </div>
                      <div className="text-[10px] text-zinc-400 font-mono truncate">
                        {p.path}
                      </div>
                    </div>
                  </div>

                  {p.gitBranch && (
                    <div className="flex items-center gap-1 text-[10px] text-zinc-500 font-mono">
                      <GitBranch className="w-3 h-3 text-zinc-400" />
                      <span className="truncate">{p.gitBranch}</span>
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  const messages = conversation?.messages || [];

  const starterPrompts = [
    {
      title: 'Git статус & Diff',
      description: 'Показать измененные файлы и статус git ветки',
      prompt: 'Проверь git status и покажи текущие изменения в проекте',
      icon: <GitBranch className="w-4 h-4 text-emerald-500" />
    },
    {
      title: 'Запуск тестов',
      description: 'Запустить test suite и исправить ошибки при падении',
      prompt: 'Запусти тесты проекта и исправь ошибки, если они есть',
      icon: <Play className="w-4 h-4 text-amber-500" />
    },
    {
      title: 'Аудит архитектуры',
      description: 'Изучить модули, зависимости и структуру сервисов',
      prompt: 'Изучи архитектуру проекта и опиши ключевые модули и структуру',
      icon: <FileSearch className="w-4 h-4 text-sky-500" />
    },
    {
      title: 'Ревью безопасности',
      description: 'Поиск уязвимостей, секретов и потенциальных багов',
      prompt: 'Проверь код проекта на уязвимости, хардкод секретов и потенциальные баги',
      icon: <CheckCircle2 className="w-4 h-4 text-purple-500" />
    }
  ];

  return (
    <div className="flex-1 flex flex-col h-full min-h-0 bg-zinc-50/60 dark:bg-[#090a10] min-w-0 transition-colors duration-200 overflow-hidden relative">
      {/* Top Header - Fixed / Sticky */}
      <header className="h-14 border-b border-zinc-200 dark:border-white/10 bg-white/95 dark:bg-[#0c0d14]/95 backdrop-blur px-3 sm:px-6 flex items-center justify-between shrink-0 z-20 sticky top-0">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 mr-2 sm:mr-4">
          {/* Mobile hamburger menu toggle */}
          <button
            onClick={onOpenMobile}
            data-testid="open-mobile-menu-btn"
            className="md:hidden p-1.5 -ml-1 rounded-lg text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition shrink-0 cursor-pointer"
            title="Открыть список проектов"
            aria-label="Открыть список проектов"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
            <FolderGit2 className="w-4 h-4" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate font-mono">
                {project.name}
              </h2>
              {project.gitBranch && (
                <span
                  title={`Ветка: ${project.gitBranch}`}
                  className={`items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 font-mono shrink-0 max-w-[90px] sm:max-w-[140px] ${
                    conversation?.worktree_branch ? 'hidden sm:inline-flex' : 'inline-flex'
                  }`}
                >
                  <GitBranch className="w-2.5 h-2.5 text-zinc-400 dark:text-zinc-500 shrink-0" />
                  <span className="truncate">{project.gitBranch}</span>
                </span>
              )}
              {conversation?.worktree_branch && (
                <span
                  data-testid="worktree-header-badge"
                  title={`Изолированный Git Worktree: ${conversation.worktree_branch}`}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-mono shrink-0 max-w-[100px] sm:max-w-[160px]"
                >
                  <GitBranch className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate">wt: {conversation.worktree_branch}</span>
                </span>
              )}
            </div>
            <p className="text-[10px] sm:text-[11px] text-zinc-500 dark:text-zinc-400 font-mono truncate hidden xs:block">
              {project.path}
            </p>
          </div>
        </div>

        {/* Status, Worktree Actions, File Explorer & Stop button */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {conversation?.worktree_branch && onMergeWorktree && (
            <button
              type="button"
              data-testid="merge-worktree-btn"
              disabled={isMerging || isRunning}
              onClick={async () => {
                if (!confirm(`Слить ветку "${conversation.worktree_branch}" в основную ветку проекта?`)) return;
                setIsMerging(true);
                try {
                  await onMergeWorktree();
                  setWorktreeNotice('Ветка успешно слита в основную!');
                  setTimeout(() => setWorktreeNotice(null), 4000);
                } catch (err: any) {
                  alert(err.message || 'Ошибка слияния');
                } finally {
                  setIsMerging(false);
                }
              }}
              className="flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 border border-emerald-300 dark:border-emerald-800 text-xs font-semibold text-emerald-700 dark:text-emerald-300 transition cursor-pointer disabled:opacity-50 shrink-0"
              title="Слить изменения из этого Worktree в основную ветку"
            >
              <GitMerge className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="hidden md:inline">{isMerging ? 'Слияние...' : 'Слить в main'}</span>
            </button>
          )}

          {conversation?.worktree_branch && onDiscardWorktree && (
            <button
              type="button"
              data-testid="discard-worktree-btn"
              disabled={isDiscarding || isRunning}
              onClick={async () => {
                if (!confirm(`Удалить изолированный Worktree "${conversation.worktree_branch}"? Все незакоммиченные изменения будут удалены!`)) return;
                setIsDiscarding(true);
                try {
                  await onDiscardWorktree();
                  setWorktreeNotice('Изолированная ветка удалена.');
                  setTimeout(() => setWorktreeNotice(null), 4000);
                } catch (err: any) {
                  alert(err.message || 'Ошибка удаления worktree');
                } finally {
                  setIsDiscarding(false);
                }
              }}
              className="flex items-center gap-1 px-1.5 py-1 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs text-rose-600 dark:text-rose-400 transition cursor-pointer disabled:opacity-50 shrink-0"
              title="Удалить изолированный Worktree"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden lg:inline">{isDiscarding ? 'Удаление...' : 'Удалить'}</span>
            </button>
          )}

          {onToggleTerminal && (
            <button
              type="button"
              data-testid="toggle-terminal-btn"
              onClick={onToggleTerminal}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer shrink-0 ${
                isTerminalOpen
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs'
                  : 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300'
              }`}
              title="Открыть встроенный веб-терминал PTY"
            >
              <Terminal className={`w-3.5 h-3.5 ${isTerminalOpen ? 'text-white' : 'text-emerald-500'}`} />
              <span className="hidden sm:inline">Терминал</span>
            </button>
          )}

          {onTogglePreview && (
            <button
              type="button"
              data-testid="toggle-preview-btn"
              onClick={onTogglePreview}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer shrink-0 ${
                isPreviewOpen
                  ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-xs'
                  : 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300'
              }`}
              title="Открыть встроенный Live Preview веб-приложения"
            >
              <Globe className={`w-3.5 h-3.5 ${isPreviewOpen ? 'text-white' : 'text-blue-500'}`} />
              <span className="hidden sm:inline">Предпросмотр</span>
            </button>
          )}

          {onOpenProjectFiles && (
            <button
              type="button"
              data-testid="open-files-btn"
              onClick={onOpenProjectFiles}
              className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 transition cursor-pointer shrink-0"
              title="Просмотр файлов проекта и Git Diff"
            >
              <Files className="w-3.5 h-3.5 text-indigo-500" />
              <span>Файлы и Git</span>
            </button>
          )}

          {isRunning ? (
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <div className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-full text-xs bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/20 font-mono">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600 dark:text-indigo-400" />
                <span className="hidden sm:inline">Выполняется в фоне</span>
                <span className="sm:hidden text-[11px]">В фоне</span>
              </div>
              <button
                onClick={onStop}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium transition shadow-sm cursor-pointer"
                title="Прервать выполнение"
              >
                <Square className="w-3 h-3 fill-current" />
                <span className="hidden sm:inline">Прервать</span>
              </button>
            </div>
          ) : (
            <div className={`items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-full text-xs bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border border-zinc-200 dark:border-zinc-800 font-mono shrink-0 ${
              conversation?.worktree_branch ? 'hidden xs:flex' : 'flex'
            }`}>
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              <span className="hidden sm:inline">Ожидание задач</span>
              <span className="sm:hidden text-[11px]">Готов</span>
            </div>
          )}
        </div>
      </header>

      {/* Worktree Action Feedback Banner */}
      {worktreeNotice && (
        <div className="px-3 sm:px-6 py-2 bg-emerald-500 text-white text-xs font-mono flex items-center justify-between shrink-0 shadow-inner">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{worktreeNotice}</span>
          </div>
          <button
            onClick={() => setWorktreeNotice(null)}
            className="p-1 hover:bg-emerald-600 rounded transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Security & Resilience Banner */}
      <div className="px-3 sm:px-6 py-1 bg-zinc-100/60 dark:bg-[#0c0d14]/60 border-b border-zinc-200 dark:border-white/5 text-[11px] text-zinc-500 dark:text-zinc-400 font-mono flex items-center justify-between shrink-0">
        <div className="flex items-center gap-1.5 min-w-0 truncate">
          <ShieldCheck className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <span className="truncate">Сессия в фоне: вкладку браузера можно закрывать в любой момент.</span>
        </div>
      </div>

      {/* Messages Scroll Area - Scrollable middle */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-3 sm:p-6 space-y-4 overscroll-contain relative"
      >
        {/* Security Warning Banner if Blocked */}
        {securityError && (
          <div className="max-w-4xl mx-auto p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/40 text-rose-800 dark:text-rose-200 text-xs flex items-start justify-between gap-3 shadow-sm">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold text-rose-800 dark:text-rose-300">
                  Система безопасности заблокировала запрос
                </div>
                <div className="text-rose-700 dark:text-rose-300/80 leading-relaxed font-mono text-[11px]">
                  {securityError}
                </div>
              </div>
            </div>
            {onDismissSecurityError && (
              <button
                onClick={onDismissSecurityError}
                className="text-rose-500 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-200 transition p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-900/40 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {messages.length === 0 ? (
          <div className="max-w-2xl mx-auto my-8 sm:my-12 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-600/10 border border-indigo-200 dark:border-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto shadow-xs">
              <Sparkles className="w-6 h-6" />
            </div>
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-200">
              Рабочее пространство проекта {project.name}
            </h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-md mx-auto">
              Задайте мульти-агентам задачу: выберите быстрый сценарий ниже или введите собственный промпт в поле ввода.
            </p>

            {/* Smart Starter Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left pt-2 max-w-xl mx-auto">
              {starterPrompts.map((card, i) => (
                <button
                  key={i}
                  type="button"
                  data-testid={`starter-prompt-card-${i}`}
                  onClick={() => !isRunning && onSendPrompt(card.prompt, 'auto', 'high')}
                  disabled={isRunning}
                  className="p-3 bg-white dark:bg-[#0e1019] hover:bg-zinc-50 dark:hover:bg-[#131624] border border-zinc-200 dark:border-white/10 hover:border-indigo-400 dark:hover:border-indigo-500/50 rounded-xl text-xs transition-all group cursor-pointer shadow-xs text-left flex items-start gap-2.5"
                >
                  <div className="p-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 shrink-0 mt-0.5">
                    {card.icon}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-zinc-900 dark:text-zinc-200 mb-0.5 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 flex items-center justify-between">
                      <span>{card.title}</span>
                      <span className="text-[10px] text-indigo-500 opacity-0 group-hover:opacity-100 transition-opacity">Запустить →</span>
                    </div>
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug font-sans">
                      {card.description}
                    </div>
                  </div>
                </button>
              ))}
            </div>

            <div className="pt-3 max-w-md mx-auto text-[11px] text-zinc-400 dark:text-zinc-500 font-mono">
              Директория проекта: <code className="text-indigo-600 dark:text-indigo-400 font-semibold">{project.path}</code>
            </div>
          </div>
        ) : (
          <div className="max-w-4xl mx-auto w-full space-y-2 min-w-0">
            {messages.map((msg, index) => {
              const subsequentMessages = messages.slice(index + 1);
              const isHistoric = subsequentMessages.length > 0;
              return (
                <MessageCard
                  key={msg.id}
                  message={msg}
                  isStreaming={isRunning && msg.id === activeAssistantMessageId}
                  disabled={isRunning}
                  isHistoric={isHistoric}
                  onSelectOption={(optionText) => {
                    if (!isRunning) {
                      onSendPrompt(optionText, 'auto', 'high');
                    }
                  }}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Floating Scroll to Bottom Button */}
      {showScrollBottom && (
        <button
          type="button"
          onClick={scrollToBottom}
          data-testid="scroll-bottom-btn"
          className="absolute bottom-28 right-4 sm:right-8 z-30 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 border border-zinc-300 dark:border-zinc-700 shadow-xl hover:shadow-2xl text-xs font-medium hover:border-indigo-500 transition-all cursor-pointer animate-in fade-in duration-150"
          title="Прокрутить к последнему сообщению"
        >
          <ChevronDown className="w-3.5 h-3.5" />
          <span>Вниз</span>
          {hasNewWhileScrolled && (
            <span className="w-2 h-2 rounded-full bg-indigo-500 animate-ping" />
          )}
        </button>
      )}

      {/* Input area - Fixed / Sticky Bottom */}
      <div className="shrink-0 sticky bottom-0 z-30 w-full min-w-0">
        <PromptInput
          onSend={onSendPrompt}
          onStop={onStop}
          isRunning={isRunning}
        />
      </div>
    </div>
  );
};
