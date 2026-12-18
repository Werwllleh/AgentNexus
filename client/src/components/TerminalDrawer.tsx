import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Terminal as TerminalIcon,
  X,
  RotateCw,
  Maximize2,
  Minimize2,
  Trash2,
  Cpu,
  HardDrive,
  Activity,
  Server,
  Clock,
  ArrowDownUp,
  Info,
  Gauge
} from 'lucide-react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { wsClient } from '../services/websocket.ts';
import { Theme } from '../services/theme.ts';
import { fetchSystemMetrics } from '../services/api.ts';
import { SystemMetrics } from '../types.ts';
import { ServerMetricsModal } from './ServerMetricsModal.tsx';

interface TerminalDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  cwd?: string | null;
  projectName?: string;
  serverId?: string | null;
  serverName?: string | null;
  theme?: Theme;
}

function getUsageColor(percent: number): { text: string; bg: string; fill: string } {
  if (percent >= 85) {
    return {
      text: 'text-rose-500 dark:text-rose-400',
      bg: 'bg-rose-500/10 border-rose-500/30',
      fill: 'bg-rose-500'
    };
  }
  if (percent >= 65) {
    return {
      text: 'text-amber-500 dark:text-amber-400',
      bg: 'bg-amber-500/10 border-amber-500/30',
      fill: 'bg-amber-500'
    };
  }
  return {
    text: 'text-emerald-500 dark:text-emerald-400',
    bg: 'bg-emerald-500/10 border-emerald-500/30',
    fill: 'bg-emerald-500'
  };
}

export const TerminalDrawer: React.FC<TerminalDrawerProps> = ({
  isOpen,
  onClose,
  cwd,
  projectName,
  serverId,
  serverName,
  theme = 'dark'
}) => {
  const terminalRef = useRef<HTMLDivElement>(null);
  const termInstanceRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const [terminalId] = useState(() => `term-${Date.now().toString(36)}`);
  const [isMaximized, setIsMaximized] = useState(false);
  const [status, setStatus] = useState<'connecting' | 'connected' | 'exited'>('connecting');

  // MobaXterm-style remote server metrics
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [isMetricsLoading, setIsMetricsLoading] = useState(false);
  const [showMetrics, setShowMetrics] = useState<boolean>(() => {
    return localStorage.getItem('term_show_metrics') !== 'false';
  });
  const [showDetails, setShowDetails] = useState(false);

  // Dynamic visual viewport & virtual keyboard tracking (prevents mobile keyboard overlap)
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setKeyboardHeight(0);
      setViewportHeight(null);
      return;
    }

    const handleViewportChange = () => {
      if (window.visualViewport) {
        const vv = window.visualViewport;
        const kb = Math.max(0, window.innerHeight - vv.height - (vv.offsetTop || 0));
        setKeyboardHeight(kb);
        setViewportHeight(vv.height);

        // Immediate fit when virtual keyboard opens/closes
        requestAnimationFrame(() => {
          if (fitAddonRef.current && termInstanceRef.current) {
            try {
              fitAddonRef.current.fit();
              const cols = termInstanceRef.current.cols;
              const rows = termInstanceRef.current.rows;
              wsClient.send({
                type: 'terminal_resize',
                terminalId,
                cols,
                rows
              });
              termInstanceRef.current.scrollToBottom();
            } catch {}
          }
        });
      }
    };

    handleViewportChange();
    window.visualViewport?.addEventListener('resize', handleViewportChange);
    window.visualViewport?.addEventListener('scroll', handleViewportChange);
    window.addEventListener('resize', handleViewportChange);

    return () => {
      window.visualViewport?.removeEventListener('resize', handleViewportChange);
      window.visualViewport?.removeEventListener('scroll', handleViewportChange);
      window.removeEventListener('resize', handleViewportChange);
    };
  }, [isOpen, terminalId]);

  const sendKey = (key: string) => {
    if (termInstanceRef.current) {
      termInstanceRef.current.focus();
      wsClient.send({
        type: 'terminal_input',
        terminalId,
        data: key
      });
    }
  };

  const loadMetrics = useCallback(async (force = false) => {
    setIsMetricsLoading(true);
    try {
      const data = await fetchSystemMetrics(force, serverId);
      if (data) {
        setMetrics(data);
      }
    } finally {
      setIsMetricsLoading(false);
    }
  }, [serverId]);

  // Poll metrics while terminal is open
  useEffect(() => {
    if (!isOpen) return;
    loadMetrics();

    const interval = setInterval(() => {
      loadMetrics();
    }, 2500);

    return () => clearInterval(interval);
  }, [isOpen, loadMetrics]);

  const toggleShowMetrics = () => {
    setShowMetrics((prev) => {
      const next = !prev;
      localStorage.setItem('term_show_metrics', String(next));
      return next;
    });
  };

  const initTerminal = useCallback(() => {
    if (!terminalRef.current) return;

    // Clean previous instance if exists
    if (termInstanceRef.current) {
      termInstanceRef.current.dispose();
      termInstanceRef.current = null;
    }

    const isDark = theme === 'dark';
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
      fontSize: 13,
      lineHeight: 1.2,
      theme: isDark
        ? {
            background: '#09090b', // zinc-950
            foreground: '#f4f4f5', // zinc-100
            cursor: '#10b981',     // emerald-500
            selectionBackground: '#27272a',
            black: '#18181b',
            red: '#f43f5e',
            green: '#10b981',
            yellow: '#f59e0b',
            blue: '#6366f1',
            magenta: '#d946ef',
            cyan: '#06b6d4',
            white: '#f4f4f5'
          }
        : {
            background: '#ffffff',
            foreground: '#18181b',
            cursor: '#059669',
            selectionBackground: '#e4e4e7',
            black: '#09090b',
            red: '#e11d48',
            green: '#059669',
            yellow: '#d97706',
            blue: '#4f46e5',
            magenta: '#c026d3',
            cyan: '#0891b2',
            white: '#ffffff'
          }
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(terminalRef.current);

    termInstanceRef.current = term;
    fitAddonRef.current = fitAddon;

    try {
      fitAddon.fit();
    } catch {}

    const cols = term.cols || 80;
    const rows = term.rows || 24;

    // Initialize terminal session on backend (local or remote Anxdevkit signed PTY)
    wsClient.send({
      type: 'terminal_init',
      terminalId,
      cwd: cwd || undefined,
      ...(serverId && serverId !== 'local' ? { serverId } : {}),
      cols,
      rows
    });
    setStatus('connected');

    // Keystroke forwarding
    term.onData((data) => {
      wsClient.send({
        type: 'terminal_input',
        terminalId,
        data
      });
    });

    // Handle incoming output
    const offOutput = wsClient.on('terminal_output', (msg: any) => {
      if (msg.terminalId === terminalId && termInstanceRef.current) {
        termInstanceRef.current.write(msg.data);
      }
    });

    const offExit = wsClient.on('terminal_exit', (msg: any) => {
      if (msg.terminalId === terminalId) {
        setStatus('exited');
        termInstanceRef.current?.write(`\r\n\x1b[90m[Процесс оболочки завершен с кодом ${msg.code}]\x1b[0m\r\n`);
      }
    });

    return () => {
      offOutput();
      offExit();
    };
  }, [terminalId, cwd, serverId, theme]);

  // Mount/unmount terminal when drawer opens/closes
  useEffect(() => {
    if (!isOpen) return;

    const cleanup = initTerminal();

    // Resize observer
    const resizeObserver = new ResizeObserver(() => {
      requestAnimationFrame(() => {
        if (fitAddonRef.current && termInstanceRef.current) {
          try {
            fitAddonRef.current.fit();
            const cols = termInstanceRef.current.cols;
            const rows = termInstanceRef.current.rows;
            wsClient.send({
              type: 'terminal_resize',
              terminalId,
              cols,
              rows
            });
          } catch {}
        }
      });
    });

    if (terminalRef.current) {
      resizeObserver.observe(terminalRef.current);
    }

    return () => {
      resizeObserver.disconnect();
      if (cleanup) cleanup();
      wsClient.send({
        type: 'terminal_close',
        terminalId
      });
      if (termInstanceRef.current) {
        termInstanceRef.current.dispose();
        termInstanceRef.current = null;
      }
    };
  }, [isOpen, initTerminal, terminalId]);

  const handleClear = () => {
    termInstanceRef.current?.clear();
  };

  const handleRestart = () => {
    termInstanceRef.current?.clear();
    initTerminal();
  };

  if (!isOpen) return null;

  return (
    <div
      data-testid="terminal-drawer"
      style={{
        bottom: `${keyboardHeight}px`,
        ...(keyboardHeight > 0 && {
          height: isMaximized
            ? `${Math.floor((viewportHeight || window.innerHeight) * 0.85)}px`
            : `${Math.min(300, Math.floor((viewportHeight || window.innerHeight) * 0.58))}px`,
          maxHeight: `${Math.floor((viewportHeight || window.innerHeight) - 20)}px`
        })
      }}
      className={`fixed left-0 md:left-72 right-0 z-40 bg-white dark:bg-zinc-950 border-t border-zinc-200 dark:border-zinc-800 shadow-2xl flex flex-col transition-[bottom,height] duration-150 ${
        keyboardHeight > 0
          ? ''
          : isMaximized
          ? 'h-[75vh]'
          : 'h-[340px] sm:h-[380px]'
      }`}
    >
      {/* Header bar */}
      <div className="h-9 px-3 sm:px-4 bg-zinc-100/90 dark:bg-zinc-900/90 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between shrink-0 select-none">
        <div className="flex items-center gap-2 min-w-0">
          <TerminalIcon className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 font-mono">
            Терминал PTY
          </span>
          {projectName && (
            <span className="text-[11px] text-zinc-500 font-mono truncate max-w-[120px] sm:max-w-[200px]">
              • {projectName}
            </span>
          )}
          {serverName && serverId && serverId !== 'local' && (
            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 text-[10px] font-medium shrink-0">
              Anxdevkit · {serverName}
            </span>
          )}
          <div className="flex items-center gap-1.5 ml-2">
            <span
              className={`w-2 h-2 rounded-full ${
                status === 'connected'
                  ? 'bg-emerald-500 animate-pulse'
                  : status === 'connecting'
                  ? 'bg-amber-500 animate-pulse'
                  : 'bg-rose-500'
              }`}
            />
            <span className="text-[10px] text-zinc-400 font-mono hidden sm:inline">
              {status === 'connected' ? 'Активен' : status === 'connecting' ? 'Подключение' : 'Завершен'}
            </span>
          </div>
        </div>

        {/* Toolbar actions */}
        <div className="flex items-center gap-1">
          {/* MobaXterm Server Monitoring Toggle Button */}
          <button
            onClick={toggleShowMetrics}
            data-testid="toggle-metrics-btn"
            className={`p-1 rounded transition cursor-pointer flex items-center gap-1 text-[11px] font-mono ${
              showMetrics
                ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/20'
                : 'text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-800'
            }`}
            title={showMetrics ? 'Скрыть панель мониторинга сервера' : 'Показать мониторинг сервера (MobaXterm style)'}
          >
            <Gauge className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Монитор</span>
          </button>

          <button
            onClick={handleClear}
            className="p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition cursor-pointer"
            title="Очистить терминал"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleRestart}
            className="p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition cursor-pointer"
            title="Перезапустить оболочку"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setIsMaximized((prev) => !prev)}
            className="p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition cursor-pointer"
            title={isMaximized ? 'Восстановить высоту' : 'Развернуть на весь экран'}
          >
            {isMaximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={onClose}
            className="p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition cursor-pointer"
            title="Закрыть терминал"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Mobile Accessory Toolbar (ESC, TAB, Ctrl+C, arrows for mobile keyboards) */}
      <div
        data-testid="terminal-mobile-keys"
        className="flex items-center gap-1.5 px-2 py-1 bg-zinc-100/95 dark:bg-zinc-900/95 border-b border-zinc-200 dark:border-zinc-800/80 overflow-x-auto shrink-0 select-none sm:hidden"
      >
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => sendKey('\x1b')}
          className="px-2 py-0.5 text-[11px] font-mono font-medium bg-zinc-200/80 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 rounded active:scale-95 transition cursor-pointer"
        >
          ESC
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => sendKey('\t')}
          className="px-2 py-0.5 text-[11px] font-mono font-medium bg-zinc-200/80 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 rounded active:scale-95 transition cursor-pointer"
        >
          TAB
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => sendKey('\x03')}
          className="px-2 py-0.5 text-[11px] font-mono font-medium bg-rose-500/10 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30 rounded active:scale-95 transition cursor-pointer"
          title="SIGINT (Ctrl+C)"
        >
          ^C
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => sendKey('\x04')}
          className="px-2 py-0.5 text-[11px] font-mono font-medium bg-zinc-200/80 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 rounded active:scale-95 transition cursor-pointer"
          title="EOF (Ctrl+D)"
        >
          ^D
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => sendKey('\x1b[A')}
          className="px-2.5 py-0.5 text-[11px] font-mono font-medium bg-zinc-200/80 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 rounded active:scale-95 transition cursor-pointer"
          title="Стрелка вверх"
        >
          ↑
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => sendKey('\x1b[B')}
          className="px-2.5 py-0.5 text-[11px] font-mono font-medium bg-zinc-200/80 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 rounded active:scale-95 transition cursor-pointer"
          title="Стрелка вниз"
        >
          ↓
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => sendKey('|')}
          className="px-2 py-0.5 text-[11px] font-mono font-medium bg-zinc-200/80 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 rounded active:scale-95 transition cursor-pointer"
        >
          |
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => sendKey('~')}
          className="px-2 py-0.5 text-[11px] font-mono font-medium bg-zinc-200/80 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 rounded active:scale-95 transition cursor-pointer"
        >
          ~
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => sendKey('/')}
          className="px-2 py-0.5 text-[11px] font-mono font-medium bg-zinc-200/80 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 rounded active:scale-95 transition cursor-pointer"
        >
          /
        </button>
      </div>

      {/* Terminal Screen Container */}
      <div
        ref={terminalRef}
        data-testid="terminal-container"
        className="flex-1 min-h-0 w-full overflow-hidden p-2 bg-white dark:bg-zinc-950 font-mono text-xs"
      />

      {/* MobaXterm-style Server Monitoring Bar */}
      {showMetrics && metrics && (
        <div
          data-testid="terminal-server-metrics-bar"
          className="h-8 px-2.5 sm:px-3 bg-zinc-900 text-zinc-300 dark:bg-zinc-950 border-t border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between text-[11px] font-mono select-none overflow-x-auto gap-2.5 shrink-0"
        >
          {/* Left metrics strip */}
          <div className="flex items-center gap-2.5 sm:gap-3.5 shrink-0 min-w-0">
            {/* Host info */}
            <div
              className="flex items-center gap-1.5 shrink-0 text-zinc-400 hover:text-zinc-100 transition cursor-pointer"
              onClick={() => setShowDetails(true)}
              title={`${metrics.os.hostname} • ${metrics.os.distro} (${metrics.os.kernel})`}
            >
              <Server className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span className="font-semibold text-zinc-200 truncate max-w-[90px] sm:max-w-[130px]">
                {metrics.os.hostname.split('.')[0]}
              </span>
              <span className="text-[10px] text-zinc-500 hidden lg:inline">
                ({metrics.os.distro.replace(' LTS', '')})
              </span>
            </div>

            <span className="text-zinc-700 hidden sm:inline">|</span>

            {/* CPU Metric */}
            <div
              data-testid="metric-cpu"
              className="flex items-center gap-1.5 shrink-0 cursor-pointer hover:opacity-80 transition"
              onClick={() => setShowDetails(true)}
              title={`CPU: ${metrics.cpu.model} (${metrics.cpu.cores} ядер)\nLoad Avg: ${metrics.cpu.loadAvg.join(', ')}`}
            >
              <Cpu className="w-3.5 h-3.5 text-zinc-400" />
              <span className="text-zinc-400">CPU:</span>
              <span className={`font-semibold ${getUsageColor(metrics.cpu.usagePercent).text}`}>
                {metrics.cpu.usagePercent}%
              </span>
              <div className="w-10 sm:w-12 h-1.5 bg-zinc-800 rounded-full overflow-hidden hidden sm:flex">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${getUsageColor(metrics.cpu.usagePercent).fill}`}
                  style={{ width: `${Math.min(100, metrics.cpu.usagePercent)}%` }}
                />
              </div>
            </div>

            <span className="text-zinc-700 hidden sm:inline">|</span>

            {/* RAM Metric */}
            <div
              data-testid="metric-ram"
              className="flex items-center gap-1.5 shrink-0 cursor-pointer hover:opacity-80 transition"
              onClick={() => setShowDetails(true)}
              title={`RAM: ${metrics.memory.formattedUsed} / ${metrics.memory.formattedTotal} (${metrics.memory.usagePercent}%)\nSwap: ${metrics.memory.formattedSwapUsed} / ${metrics.memory.formattedSwapTotal}`}
            >
              <Activity className="w-3.5 h-3.5 text-zinc-400" />
              <span className="text-zinc-400">RAM:</span>
              <span className={`font-semibold ${getUsageColor(metrics.memory.usagePercent).text}`}>
                {metrics.memory.formattedUsed}
                <span className="text-zinc-500 hidden md:inline">/{metrics.memory.formattedTotal}</span>
                <span className="ml-1 text-[10px] hidden sm:inline">({metrics.memory.usagePercent}%)</span>
              </span>
              <div className="w-10 sm:w-12 h-1.5 bg-zinc-800 rounded-full overflow-hidden hidden sm:flex">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${getUsageColor(metrics.memory.usagePercent).fill}`}
                  style={{ width: `${Math.min(100, metrics.memory.usagePercent)}%` }}
                />
              </div>
            </div>

            <span className="text-zinc-700 hidden md:inline">|</span>

            {/* Disk Metric */}
            <div
              data-testid="metric-disk"
              className="flex items-center gap-1.5 shrink-0 cursor-pointer hover:opacity-80 transition"
              onClick={() => setShowDetails(true)}
              title={`Диск /: ${metrics.disk.formattedUsed} / ${metrics.disk.formattedTotal} (Свободно: ${metrics.disk.formattedAvailable})`}
            >
              <HardDrive className="w-3.5 h-3.5 text-zinc-400" />
              <span className="text-zinc-400">Disk:</span>
              <span className={`font-semibold ${getUsageColor(metrics.disk.usagePercent).text}`}>
                {metrics.disk.usagePercent}%
              </span>
            </div>

            <span className="text-zinc-700 hidden lg:inline">|</span>

            {/* Network Speeds */}
            <div
              data-testid="metric-net"
              className="items-center gap-1.5 shrink-0 text-zinc-400 hidden lg:flex"
              title="Скорость передачи данных по сети (Network I/O)"
            >
              <ArrowDownUp className="w-3.5 h-3.5 text-cyan-400" />
              <span>↓ {metrics.network.formattedRxSpeed}</span>
              <span className="text-zinc-600">/</span>
              <span>↑ {metrics.network.formattedTxSpeed}</span>
            </div>

            <span className="text-zinc-700 hidden xl:inline">|</span>

            {/* Uptime */}
            <div
              className="items-center gap-1.5 shrink-0 text-zinc-400 hidden xl:flex"
              title={`Время непрерывной работы: ${metrics.os.formattedUptime}`}
            >
              <Clock className="w-3.5 h-3.5 text-amber-400" />
              <span>Up: {metrics.os.formattedUptime}</span>
            </div>
          </div>

          {/* Right actions: Details modal trigger & refresh */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => setShowDetails(true)}
              data-testid="metrics-details-btn"
              className="px-1.5 py-0.5 rounded text-[10px] bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white transition cursor-pointer flex items-center gap-1"
              title="Открыть диагностику сервера и список процессов (MobaXterm Details)"
            >
              <Info className="w-3 h-3 text-indigo-400" />
              <span className="hidden sm:inline">Подробнее</span>
            </button>
            <button
              onClick={() => loadMetrics(true)}
              disabled={isMetricsLoading}
              className="p-1 rounded text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
              title="Обновить показатели сервера"
            >
              <RotateCw className={`w-3 h-3 ${isMetricsLoading ? 'animate-spin text-indigo-400' : ''}`} />
            </button>
          </div>
        </div>
      )}

      {/* Details & Diagnostics Modal */}
      <ServerMetricsModal
        isOpen={showDetails}
        onClose={() => setShowDetails(false)}
        metrics={metrics}
        onRefresh={() => loadMetrics(true)}
        isLoading={isMetricsLoading}
      />
    </div>
  );
};
