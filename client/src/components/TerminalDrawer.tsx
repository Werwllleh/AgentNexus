import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Terminal as TerminalIcon,
  X,
  RotateCw,
  Maximize2,
  Minimize2,
  Trash2,
  ChevronDown
} from 'lucide-react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { wsClient } from '../services/websocket.ts';
import { Theme } from '../services/theme.ts';

interface TerminalDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  cwd?: string | null;
  projectName?: string;
  theme?: Theme;
}

export const TerminalDrawer: React.FC<TerminalDrawerProps> = ({
  isOpen,
  onClose,
  cwd,
  projectName,
  theme = 'dark'
}) => {
  const terminalRef = useRef<HTMLDivElement>(null);
  const termInstanceRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const [terminalId] = useState(() => `term-${Date.now().toString(36)}`);
  const [isMaximized, setIsMaximized] = useState(false);
  const [status, setStatus] = useState<'connecting' | 'connected' | 'exited'>('connecting');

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

    // Initialize terminal session on backend
    wsClient.send({
      type: 'terminal_init',
      terminalId,
      cwd: cwd || '/home/alex',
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
  }, [terminalId, cwd, theme]);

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
      className={`fixed bottom-0 left-0 md:left-72 right-0 z-40 bg-white dark:bg-zinc-950 border-t border-zinc-200 dark:border-zinc-800 shadow-2xl flex flex-col transition-all duration-200 ${
        isMaximized ? 'h-[75vh]' : 'h-[320px] sm:h-[360px]'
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
            <span className="text-[11px] text-zinc-500 font-mono truncate max-w-[150px] sm:max-w-[240px]">
              • {projectName}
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

      {/* Terminal Screen Container */}
      <div
        ref={terminalRef}
        data-testid="terminal-container"
        className="flex-1 min-h-0 w-full overflow-hidden p-2 bg-white dark:bg-zinc-950 font-mono text-xs"
      />
    </div>
  );
};
