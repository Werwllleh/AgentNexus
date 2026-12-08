import React from 'react';
import { RefreshCw, X } from 'lucide-react';

interface UpdateReloadToastProps {
  visible: boolean;
  isRunning?: boolean;
  onReload: () => void;
  onDismiss: () => void;
}

export const UpdateReloadToast: React.FC<UpdateReloadToastProps> = ({
  visible,
  isRunning = false,
  onReload,
  onDismiss
}) => {
  if (!visible) return null;

  return (
    <div
      data-testid="update-reload-toast"
      role="status"
      aria-live="polite"
      className="fixed top-[calc(3.5rem+env(safe-area-inset-top,0px)+0.75rem)] left-1/2 -translate-x-1/2 z-[95] w-[calc(100vw-1.5rem)] max-w-md pointer-events-auto animate-in fade-in slide-in-from-top-2 duration-200"
    >
      <div className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-2xl bg-white/95 dark:bg-[#151928]/95 backdrop-blur-md border border-indigo-200/90 dark:border-indigo-500/35 shadow-xl shadow-indigo-500/10">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200/70 dark:border-indigo-500/25 flex items-center justify-center shrink-0">
            <RefreshCw className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 leading-tight truncate">
              Панель обновлена
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-tight mt-0.5 truncate">
              {isRunning ? 'Задача на сервере не прервётся' : 'Доступна новая версия интерфейса'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="reload-tab-btn"
            onClick={onReload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition shadow-sm cursor-pointer active:scale-95 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Обновить вкладку</span>
          </button>
          <button
            type="button"
            data-testid="dismiss-reload-toast-btn"
            onClick={onDismiss}
            aria-label="Скрыть уведомление"
            title="Скрыть"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/10 transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
