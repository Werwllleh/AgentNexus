import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  RotateCw,
  RefreshCw,
  Sparkles,
  ChevronDown,
  ChevronRight,
  Server,
  Terminal,
  AlertCircle,
  CheckCircle2,
  Loader2
} from 'lucide-react';
import {
  Pm2ProcessInfo,
  fetchPm2Processes,
  fetchPm2Logs,
  restartPm2ProcessApi
} from '../services/api.ts';

interface Pm2LogsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  projectId?: string | null;
  projectName?: string;
  serverId?: string | null;
  serverName?: string | null;
  onSendErrorToAgent?: (snippet: string) => void;
}

type LogStream = 'err' | 'out';

function getStatusDotClass(status: string): string {
  const s = (status || '').toLowerCase();
  if (s === 'online') return 'bg-emerald-500';
  if (s === 'errored' || s === 'stopped') return 'bg-rose-500';
  return 'bg-amber-500';
}

function formatMemoryMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export const Pm2LogsDrawer: React.FC<Pm2LogsDrawerProps> = ({
  isOpen,
  onClose,
  projectId,
  projectName,
  serverId,
  serverName,
  onSendErrorToAgent
}) => {
  const [processes, setProcesses] = useState<Pm2ProcessInfo[]>([]);
  const [isLoadingProcesses, setIsLoadingProcesses] = useState(false);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [otherExpandedToggle, setOtherExpandedToggle] = useState<boolean | null>(null);

  const [logStream, setLogStream] = useState<LogStream>('err');
  const [outLines, setOutLines] = useState<string[]>([]);
  const [errLines, setErrLines] = useState<string[]>([]);
  const [logStatus, setLogStatus] = useState<string>('');
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);

  const [isRestarting, setIsRestarting] = useState(false);
  const [actionBanner, setActionBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const logContainerRef = useRef<HTMLDivElement>(null);

  const projectProcesses = processes.filter((p) => p.belongsToProject);
  const otherProcesses = processes.filter((p) => !p.belongsToProject);
  const isOtherExpanded =
    otherExpandedToggle !== null ? otherExpandedToggle : projectProcesses.length === 0;

  const selectedProcess = processes.find((p) => p.name === selectedName) || null;
  const isSelfHost = selectedProcess?.name === 'gemini-hub';

  const loadProcesses = useCallback(async () => {
    setIsLoadingProcesses(true);
    try {
      const list = await fetchPm2Processes(projectId, serverId);
      setProcesses(list);
      setSelectedName((prev) => {
        if (prev && list.some((p) => p.name === prev)) return prev;
        const firstProjectProc = list.find((p) => p.belongsToProject);
        return firstProjectProc?.name ?? list[0]?.name ?? null;
      });
    } finally {
      setIsLoadingProcesses(false);
    }
  }, [projectId, serverId]);

  const loadLogs = useCallback(async (name: string) => {
    setIsLoadingLogs(true);
    setLogsError(null);
    try {
      const data = await fetchPm2Logs(name, 150, serverId);
      setOutLines(Array.isArray(data.outLines) ? data.outLines : []);
      setErrLines(Array.isArray(data.errLines) ? data.errLines : []);
      setLogStatus(data.status || '');
    } catch (err) {
      setLogsError(err instanceof Error ? err.message : 'Не удалось загрузить логи');
      setOutLines([]);
      setErrLines([]);
    } finally {
      setIsLoadingLogs(false);
    }
  }, [serverId]);

  useEffect(() => {
    if (!isOpen) return;
    setActionBanner(null);
    setOtherExpandedToggle(null);
    void loadProcesses();
  }, [isOpen, loadProcesses]);

  useEffect(() => {
    if (!isOpen || !selectedName) return;
    void loadLogs(selectedName);
  }, [isOpen, selectedName, loadLogs]);

  // Auto-scroll terminal logs to the bottom
  useEffect(() => {
    const el = logContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [outLines, errLines, logStream, selectedName, isOpen]);

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const handleRefresh = () => {
    setActionBanner(null);
    void loadProcesses();
    if (selectedName) {
      void loadLogs(selectedName);
    }
  };

  const handleRestart = async () => {
    if (!selectedProcess || isSelfHost || isRestarting) return;
    setIsRestarting(true);
    setActionBanner(null);
    try {
      const res = await restartPm2ProcessApi(selectedProcess.name, serverId);
      if (res.success) {
        setActionBanner({
          type: 'success',
          text: `Процесс «${selectedProcess.name}» перезапущен`
        });
        await loadProcesses();
        await loadLogs(selectedProcess.name);
      } else {
        setActionBanner({
          type: 'error',
          text: res.error || 'Не удалось перезапустить процесс'
        });
      }
    } catch (err) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Ошибка при перезапуске процесса'
      });
    } finally {
      setIsRestarting(false);
    }
  };

  const handleSendErrorToAgent = () => {
    if (!selectedProcess || !onSendErrorToAgent) return;
    const activeLines =
      logStream === 'err'
        ? errLines.length > 0
          ? errLines
          : outLines
        : outLines.length > 0
          ? outLines
          : errLines;
    if (activeLines.length === 0) return;

    const streamLabel =
      logStream === 'err' && errLines.length > 0
        ? 'stderr'
        : logStream === 'out' && outLines.length > 0
          ? 'stdout'
          : errLines.length > 0
            ? 'stderr'
            : 'stdout';

    const tail = activeLines.slice(-30).join('\n');
    const snippet = `Логи PM2 процесса «${selectedProcess.name}» (${streamLabel}, последние ${Math.min(activeLines.length, 30)} строк):\n\`\`\`\n${tail}\n\`\`\``;
    onSendErrorToAgent(snippet);
    onClose();
  };

  if (!isOpen) return null;

  const displayedLines = logStream === 'err' ? errLines : outLines;
  const hasAnyLogs = errLines.length > 0 || outLines.length > 0;

  const renderProcessItem = (proc: Pm2ProcessInfo) => {
    const isSelected = proc.name === selectedName;
    const cpuLabel = `${Number.isFinite(proc.cpu) ? Math.round(proc.cpu) : 0}%`;
    const ramLabel = formatMemoryMb(proc.memoryBytes);

    return (
      <button
        key={`${proc.id}-${proc.name}`}
        type="button"
        onClick={() => {
          setActionBanner(null);
          setSelectedName(proc.name);
        }}
        className={`w-full text-left px-2.5 py-2 rounded-xl transition cursor-pointer border ${
          isSelected
            ? 'bg-indigo-50/90 dark:bg-indigo-500/15 border-indigo-300/80 dark:border-indigo-500/40 text-zinc-900 dark:text-zinc-100'
            : 'border-transparent hover:bg-zinc-100 dark:hover:bg-zinc-800/70 text-zinc-700 dark:text-zinc-300'
        }`}
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${getStatusDotClass(proc.status)}`}
              title={proc.status}
            />
            <span className="font-mono text-xs font-semibold truncate">{proc.name}</span>
          </div>
          {proc.name === 'gemini-hub' && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-200/80 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 shrink-0">
              self
            </span>
          )}
        </div>
        <div className="mt-1 flex items-center gap-2.5 text-[11px] font-mono text-zinc-500 dark:text-zinc-400 pl-4">
          <span>CPU {cpuLabel}</span>
          <span>RAM {ramLabel}</span>
          <span title="Число рестартов">↻ {proc.restarts ?? 0}</span>
        </div>
      </button>
    );
  };

  return (
    <div
      data-testid="pm2-logs-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[110] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
    >
      <div className="max-w-5xl w-full h-[88dvh] bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl flex flex-col overflow-hidden text-zinc-900 dark:text-zinc-100">
        {/* Top Modal Header */}
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-950/60 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-600/20 border border-indigo-200 dark:border-indigo-500/30 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
              <Server className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold tracking-tight flex items-center gap-2 truncate">
                <span>Процессы и логи PM2</span>
                {projectName && (
                  <span className="text-[11px] font-mono font-normal px-2 py-0.5 rounded-md bg-zinc-200/70 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 truncate max-w-[200px]">
                    {projectName}
                  </span>
                )}
                {serverName && serverId && serverId !== 'local' && (
                  <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-700 dark:text-sky-300 shrink-0">
                    Anxdevkit · {serverName}
                  </span>
                )}
              </h2>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                Мониторинг процессов, просмотр stderr/stdout и отправка ошибок агенту
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition cursor-pointer shrink-0"
            title="Закрыть"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Main Body: Sidebar Processes + Log Viewer */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Left / Top Process List */}
          <div className="w-full md:w-72 lg:w-80 shrink-0 max-h-[34%] md:max-h-none border-b md:border-b-0 md:border-r border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-950/30 overflow-y-auto p-2.5 space-y-3">
            {isLoadingProcesses && processes.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-zinc-500">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                <span>Загрузка процессов...</span>
              </div>
            ) : processes.length === 0 ? (
              <div className="py-8 px-3 text-center text-xs text-zinc-500 dark:text-zinc-400">
                PM2 процессы не найдены
              </div>
            ) : (
              <>
                {/* Project Processes */}
                <div className="space-y-1">
                  <div className="px-2 py-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    <span>Процессы проекта</span>
                    <span className="font-mono text-[10px]">{projectProcesses.length}</span>
                  </div>
                  {projectProcesses.length > 0 ? (
                    <div className="space-y-1">{projectProcesses.map(renderProcessItem)}</div>
                  ) : (
                    <div className="px-2.5 py-2 rounded-lg text-xs text-zinc-400 dark:text-zinc-500 bg-zinc-100/70 dark:bg-zinc-900/60">
                      Нет привязанных процессов
                    </div>
                  )}
                </div>

                {/* Other Server Processes (Collapsible) */}
                {otherProcesses.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-zinc-200/70 dark:border-zinc-800/80">
                    <button
                      type="button"
                      onClick={() => setOtherExpandedToggle(!isOtherExpanded)}
                      className="w-full px-2 py-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 transition cursor-pointer"
                    >
                      <span className="flex items-center gap-1 min-w-0">
                        {isOtherExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span className="truncate">Другие процессы сервера</span>
                      </span>
                      <span className="font-mono text-[10px] shrink-0">{otherProcesses.length}</span>
                    </button>
                    {isOtherExpanded && (
                      <div className="space-y-1">{otherProcesses.map(renderProcessItem)}</div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Right Log Panel */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-white dark:bg-zinc-900">
            {selectedProcess ? (
              <>
                {/* Selected Process Header */}
                <div className="px-3 sm:px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-zinc-50/40 dark:bg-zinc-900">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${getStatusDotClass(
                        logStatus || selectedProcess.status
                      )}`}
                    />
                    <span className="font-mono text-xs sm:text-sm font-semibold truncate">
                      {selectedProcess.name}
                    </span>

                    {/* Stderr / Stdout Switcher */}
                    <div className="flex items-center bg-zinc-200/70 dark:bg-zinc-800 p-0.5 rounded-lg ml-1">
                      <button
                        type="button"
                        onClick={() => setLogStream('err')}
                        className={`px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer ${
                          logStream === 'err'
                            ? 'bg-white dark:bg-zinc-900 text-rose-600 dark:text-rose-400 shadow-xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                        }`}
                      >
                        Stderr (ошибки)
                        {errLines.length > 0 && (
                          <span className="ml-1 font-mono text-[10px] opacity-80">
                            {errLines.length}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setLogStream('out')}
                        className={`px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer ${
                          logStream === 'out'
                            ? 'bg-white dark:bg-zinc-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                        }`}
                      >
                        Stdout
                        {outLines.length > 0 && (
                          <span className="ml-1 font-mono text-[10px] opacity-80">
                            {outLines.length}
                          </span>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={handleRefresh}
                      disabled={isLoadingLogs || isLoadingProcesses}
                      className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
                      title="Обновить логи"
                    >
                      <RotateCw className={`w-3.5 h-3.5 ${isLoadingLogs ? 'animate-spin' : ''}`} />
                      <span>Обновить</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleRestart}
                      disabled={isSelfHost || isRestarting}
                      title={
                        isSelfHost
                          ? 'Self-host процесс gemini-hub нельзя перезапускать из UI'
                          : 'Перезапустить процесс PM2'
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isRestarting ? 'animate-spin' : ''}`} />
                      <span>Перезапустить</span>
                    </button>

                    <button
                      type="button"
                      data-testid="pm2-send-error-btn"
                      onClick={handleSendErrorToAgent}
                      disabled={!onSendErrorToAgent || !hasAnyLogs}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center gap-1.5 shadow-xs"
                      title="Отправить последние 30 строк лога в чат агенту"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Отправить ошибку агенту</span>
                    </button>
                  </div>
                </div>

                {/* Self-host or Action Notice */}
                {(isSelfHost || actionBanner || logsError) && (
                  <div className="px-3 sm:px-4 py-2 border-b border-zinc-200 dark:border-zinc-800 space-y-1 shrink-0 bg-zinc-50/70 dark:bg-zinc-950/40 text-xs">
                    {isSelfHost && (
                      <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Процесс <code className="font-mono">gemini-hub</code> обслуживает текущий интерфейс — перезапуск из UI заблокирован.
                        </span>
                      </div>
                    )}
                    {actionBanner && (
                      <div
                        className={`flex items-center gap-2 ${
                          actionBanner.type === 'success'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {actionBanner.type === 'success' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{actionBanner.text}</span>
                      </div>
                    )}
                    {logsError && (
                      <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{logsError}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Terminal Logs Body */}
                <div
                  ref={logContainerRef}
                  className="flex-1 min-h-0 bg-zinc-950 text-zinc-100 font-mono text-xs overflow-auto p-3 leading-relaxed whitespace-pre-wrap break-words"
                >
                  {isLoadingLogs && displayedLines.length === 0 ? (
                    <div className="h-full flex items-center justify-center gap-2 text-zinc-400">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Загрузка логов...</span>
                    </div>
                  ) : displayedLines.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center gap-2 text-zinc-500">
                      <Terminal className="w-5 h-5 opacity-60" />
                      <span>
                        {logStream === 'err'
                          ? 'Ошибок в stderr не найдено'
                          : 'Вывод stdout пуст'}
                      </span>
                    </div>
                  ) : (
                    displayedLines.map((line, idx) => (
                      <div
                        key={idx}
                        className={
                          logStream === 'err'
                            ? 'text-rose-200/95 hover:bg-white/5 px-1 rounded'
                            : 'text-zinc-100 hover:bg-white/5 px-1 rounded'
                        }
                      >
                        {line}
                      </div>
                    ))
                  )}
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 p-6">
                <Terminal className="w-6 h-6 opacity-50" />
                <span>Выберите процесс PM2 для просмотра логов</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
