import React from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  RotateCw,
  Server,
  Cpu,
  Activity,
  HardDrive,
  ArrowDownUp,
  Clock,
  Layers,
  Terminal as TerminalIcon
} from 'lucide-react';
import { SystemMetrics } from '../types.ts';

interface ServerMetricsModalProps {
  isOpen: boolean;
  onClose: () => void;
  metrics: SystemMetrics | null;
  onRefresh: () => void;
  isLoading: boolean;
}

export const ServerMetricsModal: React.FC<ServerMetricsModalProps> = ({
  isOpen,
  onClose,
  metrics,
  onRefresh,
  isLoading
}) => {
  if (!isOpen || !metrics) return null;

  const getMetricColor = (percent: number) => {
    if (percent >= 85) return 'text-rose-500 bg-rose-500/10 border-rose-500/30';
    if (percent >= 65) return 'text-amber-500 bg-amber-500/10 border-amber-500/30';
    return 'text-emerald-500 bg-emerald-500/10 border-emerald-500/30';
  };

  const getBarColor = (percent: number) => {
    if (percent >= 85) return 'bg-rose-500';
    if (percent >= 65) return 'bg-amber-500';
    return 'bg-emerald-500';
  };

  return createPortal(
    <div
      data-testid="metrics-details-modal"
      className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden text-zinc-900 dark:text-zinc-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between shrink-0 bg-zinc-50/50 dark:bg-zinc-950/50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-600/20 border border-indigo-200 dark:border-indigo-500/30 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
              <Server className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-semibold text-sm tracking-tight flex items-center gap-2">
                Диагностика сервера (MobaXterm Monitor)
              </h2>
              <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 mt-0.5">
                {metrics.os.hostname} • {metrics.os.distro}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={onRefresh}
              disabled={isLoading}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
              title="Обновить показатели"
            >
              <RotateCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-indigo-500' : ''}`} />
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
              title="Закрыть"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-4 space-y-4 overflow-y-auto font-mono text-xs">
          {/* System Host Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-zinc-50 dark:bg-zinc-950 p-3 rounded-xl border border-zinc-200/80 dark:border-zinc-800">
            <div>
              <div className="text-[10px] text-zinc-400 uppercase">ОС / Платформа</div>
              <div className="font-semibold text-zinc-800 dark:text-zinc-200 text-[11px] truncate" title={metrics.os.distro}>
                {metrics.os.distro}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-zinc-400 uppercase">Ядро (Kernel)</div>
              <div className="font-semibold text-zinc-800 dark:text-zinc-200 text-[11px] truncate" title={metrics.os.kernel}>
                {metrics.os.kernel} ({metrics.os.arch})
              </div>
            </div>
            <div>
              <div className="text-[10px] text-zinc-400 uppercase">Время работы</div>
              <div className="font-semibold text-amber-600 dark:text-amber-400 text-[11px] flex items-center gap-1">
                <Clock className="w-3 h-3 shrink-0" />
                {metrics.os.formattedUptime}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-zinc-400 uppercase">Load Average</div>
              <div className="font-semibold text-indigo-600 dark:text-indigo-400 text-[11px]">
                {metrics.cpu.loadAvg.join(', ')}
              </div>
            </div>
          </div>

          {/* Core Hardware Metrics Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* CPU Card */}
            <div className="p-3 bg-zinc-50 dark:bg-zinc-950 rounded-xl border border-zinc-200/80 dark:border-zinc-800 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-indigo-500" />
                  <span className="font-semibold text-xs text-zinc-800 dark:text-zinc-200">Процессор (CPU)</span>
                </div>
                <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${getMetricColor(metrics.cpu.usagePercent)}`}>
                  {metrics.cpu.usagePercent}%
                </span>
              </div>
              <div className="text-[11px] text-zinc-500 truncate" title={metrics.cpu.model}>
                {metrics.cpu.model} ({metrics.cpu.cores} ядра)
              </div>
              <div className="w-full h-2 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${getBarColor(metrics.cpu.usagePercent)}`}
                  style={{ width: `${Math.min(100, metrics.cpu.usagePercent)}%` }}
                />
              </div>
            </div>

            {/* RAM & Swap Card */}
            <div className="p-3 bg-zinc-50 dark:bg-zinc-950 rounded-xl border border-zinc-200/80 dark:border-zinc-800 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Activity className="w-4 h-4 text-emerald-500" />
                  <span className="font-semibold text-xs text-zinc-800 dark:text-zinc-200">Память (RAM)</span>
                </div>
                <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${getMetricColor(metrics.memory.usagePercent)}`}>
                  {metrics.memory.usagePercent}%
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-zinc-500">
                <span>Использовано: {metrics.memory.formattedUsed}</span>
                <span>Всего: {metrics.memory.formattedTotal}</span>
              </div>
              <div className="w-full h-2 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${getBarColor(metrics.memory.usagePercent)}`}
                  style={{ width: `${Math.min(100, metrics.memory.usagePercent)}%` }}
                />
              </div>
              {metrics.memory.swapTotalBytes > 0 && (
                <div className="pt-1.5 border-t border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between text-[10px] text-zinc-400">
                  <span>Swap: {metrics.memory.formattedSwapUsed} / {metrics.memory.formattedSwapTotal}</span>
                  <span className="font-semibold">{metrics.memory.swapUsagePercent}%</span>
                </div>
              )}
            </div>

            {/* Disk Card */}
            <div className="p-3 bg-zinc-50 dark:bg-zinc-950 rounded-xl border border-zinc-200/80 dark:border-zinc-800 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <HardDrive className="w-4 h-4 text-amber-500" />
                  <span className="font-semibold text-xs text-zinc-800 dark:text-zinc-200">Диск ({metrics.disk.mount})</span>
                </div>
                <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${getMetricColor(metrics.disk.usagePercent)}`}>
                  {metrics.disk.usagePercent}%
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-zinc-500">
                <span>Занято: {metrics.disk.formattedUsed}</span>
                <span>Свободно: {metrics.disk.formattedAvailable}</span>
              </div>
              <div className="w-full h-2 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${getBarColor(metrics.disk.usagePercent)}`}
                  style={{ width: `${Math.min(100, metrics.disk.usagePercent)}%` }}
                />
              </div>
            </div>

            {/* Network Traffic Card */}
            <div className="p-3 bg-zinc-50 dark:bg-zinc-950 rounded-xl border border-zinc-200/80 dark:border-zinc-800 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <ArrowDownUp className="w-4 h-4 text-cyan-500" />
                  <span className="font-semibold text-xs text-zinc-800 dark:text-zinc-200">Сетевой трафик (I/O)</span>
                </div>
                <span className="text-[10px] text-zinc-400">Текущая скорость</span>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                <div className="bg-white dark:bg-zinc-900 p-2 rounded-lg border border-zinc-200/60 dark:border-zinc-800">
                  <div className="text-[10px] text-zinc-400">Входящий (Download)</div>
                  <div className="font-semibold text-emerald-600 dark:text-emerald-400 text-sm mt-0.5">
                    ↓ {metrics.network.formattedRxSpeed}
                  </div>
                </div>
                <div className="bg-white dark:bg-zinc-900 p-2 rounded-lg border border-zinc-200/60 dark:border-zinc-800">
                  <div className="text-[10px] text-zinc-400">Исходящий (Upload)</div>
                  <div className="font-semibold text-indigo-600 dark:text-indigo-400 text-sm mt-0.5">
                    ↑ {metrics.network.formattedTxSpeed}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Top Processes Table */}
          {metrics.topProcesses && metrics.topProcesses.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-zinc-500 font-semibold px-1">
                <span className="flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-zinc-400" />
                  Активные процессы (Top CPU/RAM)
                </span>
                <span className="text-[10px] font-normal text-zinc-400">Обновляется в реальном времени</span>
              </div>
              <div className="overflow-x-auto rounded-xl border border-zinc-200/80 dark:border-zinc-800">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-zinc-100/80 dark:bg-zinc-800/60 text-zinc-500 text-[10px] uppercase">
                    <tr>
                      <th className="py-1.5 px-3">PID</th>
                      <th className="py-1.5 px-3">Пользователь</th>
                      <th className="py-1.5 px-3">CPU %</th>
                      <th className="py-1.5 px-3">RAM %</th>
                      <th className="py-1.5 px-3">Команда</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/60 dark:divide-zinc-800/60 bg-white dark:bg-zinc-950">
                    {metrics.topProcesses.map((proc) => (
                      <tr key={proc.pid} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/60 transition">
                        <td className="py-1.5 px-3 font-semibold text-zinc-400">{proc.pid}</td>
                        <td className="py-1.5 px-3 text-zinc-600 dark:text-zinc-300">{proc.user}</td>
                        <td className={`py-1.5 px-3 font-semibold ${proc.cpu > 20 ? 'text-rose-500' : 'text-zinc-700 dark:text-zinc-200'}`}>
                          {proc.cpu}%
                        </td>
                        <td className="py-1.5 px-3 text-zinc-600 dark:text-zinc-300">{proc.mem}%</td>
                        <td className="py-1.5 px-3 text-indigo-600 dark:text-indigo-400 truncate max-w-[240px]" title={proc.command}>
                          {proc.command}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
