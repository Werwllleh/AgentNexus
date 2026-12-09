import React, { useState } from 'react';
import {
  Cpu,
  Database,
  Sparkles,
  Layers,
  GitCompare,
  FolderGit2,
  BarChart3
} from 'lucide-react';
import type { TokenAnalyticsData } from '../types.ts';

export function formatCompactTokens(val: number | null | undefined): string {
  const n = Number(val) || 0;
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 1 : 2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}k`;
  return String(Math.round(n));
}

function cacheHitBadgeClass(rate: number): string {
  if (rate >= 95) {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25';
  }
  if (rate >= 85) {
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25';
  }
  return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/25';
}

interface TokenStatsPanelProps {
  tokens?: TokenAnalyticsData;
  projectNames?: Record<string, string>;
}

export const TokenStatsPanel: React.FC<TokenStatsPanelProps> = ({
  tokens,
  projectNames = {}
}) => {
  const [metricView, setMetricView] = useState<'per10' | 'perTurn'>('per10');

  if (!tokens) {
    return null;
  }

  const { summary, modeComparison, byModel, byProject, byDay } = tokens;
  const maxModelNonCached = Math.max(1, ...byModel.map((m) => m.nonCachedTokens));
  const maxDayNonCached = Math.max(1, ...byDay.map((d) => d.inputTokens + d.outputTokens));

  return (
    <div className="space-y-4" data-testid="token-stats-panel">
      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="token-kpi-grid">
        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-1.5 min-w-0">
          <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
            <span className="truncate">Uncached Input</span>
            <Cpu className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
          </div>
          <div className="text-lg sm:text-xl font-bold font-mono text-zinc-900 dark:text-zinc-100 truncate">
            {formatCompactTokens(summary.inputTokens)}
          </div>
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
            Свежие входные токены
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-1.5 min-w-0">
          <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
            <span className="truncate">Cache Read</span>
            <Database className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          </div>
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="text-lg sm:text-xl font-bold font-mono text-zinc-900 dark:text-zinc-100">
              {formatCompactTokens(summary.cacheReadTokens)}
            </span>
            <span
              className={`inline-flex items-center px-1.5 py-0.5 rounded-md border font-mono text-[10px] font-semibold ${cacheHitBadgeClass(summary.cacheHitRate)}`}
            >
              Hit {summary.cacheHitRate}%
            </span>
          </div>
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
            Чтение из prompt-кеша
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-1.5 min-w-0">
          <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
            <span className="truncate">Output</span>
            <Sparkles className="w-3.5 h-3.5 text-purple-500 shrink-0" />
          </div>
          <div className="text-lg sm:text-xl font-bold font-mono text-zinc-900 dark:text-zinc-100 truncate">
            {formatCompactTokens(summary.outputTokens)}
          </div>
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
            Сгенерировано моделями
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-1.5 min-w-0">
          <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
            <span className="truncate">Ходы / LLM-шаги</span>
            <Layers className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          </div>
          <div className="text-lg sm:text-xl font-bold font-mono text-zinc-900 dark:text-zinc-100 truncate">
            {summary.totalTurns} <span className="text-sm font-normal text-zinc-400">/ {summary.totalSteps}</span>
          </div>
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
            Рабочих ходов (≥3 ш.): {summary.workTurns}
          </div>
        </div>
      </div>

      {/* Mode Comparison: Single Model vs Orchestrator */}
      <div
        className="p-4 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-3"
        data-testid="token-mode-comparison"
      >
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="min-w-0">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-700 dark:text-zinc-200 flex items-center gap-1.5">
              <GitCompare className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              <span>Сравнение режимов (одна модель vs оркестратор)</span>
            </h3>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
              Только рабочие ходы (≥3 LLM-шагов) для честного сравнения эффективности и cache hit
            </p>
          </div>
          <div className="flex items-center gap-1 p-0.5 rounded-xl bg-zinc-100 dark:bg-white/[0.05] border border-zinc-200/80 dark:border-white/10 shrink-0">
            <button
              type="button"
              onClick={() => setMetricView('per10')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                metricView === 'per10'
                  ? 'bg-indigo-600 text-white'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              На 10 шагов
            </button>
            <button
              type="button"
              onClick={() => setMetricView('perTurn')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                metricView === 'perTurn'
                  ? 'bg-indigo-600 text-white'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              На 1 ход
            </button>
          </div>
        </div>

        {!modeComparison.length ? (
          <p className="text-xs text-zinc-400 py-4 text-center">
            Нет рабочих ходов за выбранный период
          </p>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-zinc-200/80 dark:border-white/10 text-[11px] text-zinc-500 dark:text-zinc-400">
                    <th className="py-2 pr-3 font-medium">Режим / Модель</th>
                    <th className="py-2 px-2 font-medium text-right">Ходов</th>
                    <th className="py-2 px-2 font-medium text-right">Ср. шагов</th>
                    <th className="py-2 px-2 font-medium text-right">Uncached In</th>
                    <th className="py-2 px-2 font-medium text-right">Cache Read</th>
                    <th className="py-2 px-2 font-medium text-right">Output</th>
                    <th className="py-2 pl-2 font-medium text-right">Cache Hit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
                  {modeComparison.map((row) => {
                    const inpVal = metricView === 'per10' ? row.inputPer10Steps : row.inputPerTurn;
                    const cacheVal = metricView === 'per10' ? row.cachePer10Steps : row.cachePerTurn;
                    const outVal = metricView === 'per10' ? row.outputPer10Steps : row.outputPerTurn;
                    return (
                      <React.Fragment key={row.modeKey}>
                        <tr className="hover:bg-zinc-50/80 dark:hover:bg-white/[0.02] transition-colors">
                          <td className="py-2.5 pr-3">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                                {row.label}
                              </span>
                              {row.isOrchestrator && (
                                <span className="px-1.5 py-0.5 rounded-md bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-500/25 text-[10px] font-semibold shrink-0">
                                  Оркестратор
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono text-zinc-700 dark:text-zinc-300">
                            {row.turns}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono text-zinc-500 dark:text-zinc-400">
                            {row.avgSteps}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                            {formatCompactTokens(inpVal)}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono text-zinc-600 dark:text-zinc-400">
                            {formatCompactTokens(cacheVal)}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono text-zinc-700 dark:text-zinc-300">
                            {formatCompactTokens(outVal)}
                          </td>
                          <td className="py-2.5 pl-2 text-right">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-full border font-mono text-[10.5px] font-semibold ${cacheHitBadgeClass(row.cacheHitRate)}`}
                            >
                              {row.cacheHitRate}%
                            </span>
                          </td>
                        </tr>
                        {row.isOrchestrator && row.modelBreakdown.length > 0 && (
                          <tr className="bg-zinc-50/60 dark:bg-white/[0.015]">
                            <td colSpan={7} className="py-1.5 px-3">
                              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                                {row.modelBreakdown.map((sub) => (
                                  <span key={sub.model} className="inline-flex items-center gap-1.5">
                                    <span className="text-zinc-700 dark:text-zinc-300 font-sans font-medium">
                                      ↳ {sub.label}:
                                    </span>
                                    <span>{sub.stepsPer10} ш/10</span>
                                    <span>· in {formatCompactTokens(sub.inputPer10)}</span>
                                    <span>· out {formatCompactTokens(sub.outputPer10)}</span>
                                    <span>· hit {sub.cacheHitRate}%</span>
                                  </span>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden space-y-2.5">
              {modeComparison.map((row) => {
                const inpVal = metricView === 'per10' ? row.inputPer10Steps : row.inputPerTurn;
                const cacheVal = metricView === 'per10' ? row.cachePer10Steps : row.cachePerTurn;
                const outVal = metricView === 'per10' ? row.outputPer10Steps : row.outputPerTurn;
                return (
                  <div
                    key={row.modeKey}
                    className="p-3 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50/70 dark:bg-white/[0.02] space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 break-words">
                          {row.label}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {row.turns} ходов · ср. {row.avgSteps} шагов
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full border font-mono text-[10.5px] font-semibold shrink-0 ${cacheHitBadgeClass(row.cacheHitRate)}`}
                      >
                        Hit {row.cacheHitRate}%
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                      <div className="p-1.5 rounded-lg bg-white dark:bg-black/25 border border-zinc-200/60 dark:border-white/10">
                        <div className="text-[10px] font-sans text-zinc-400">Uncached In</div>
                        <div className="font-semibold text-zinc-900 dark:text-zinc-100">{formatCompactTokens(inpVal)}</div>
                      </div>
                      <div className="p-1.5 rounded-lg bg-white dark:bg-black/25 border border-zinc-200/60 dark:border-white/10">
                        <div className="text-[10px] font-sans text-zinc-400">Cache Read</div>
                        <div className="text-zinc-700 dark:text-zinc-300">{formatCompactTokens(cacheVal)}</div>
                      </div>
                      <div className="p-1.5 rounded-lg bg-white dark:bg-black/25 border border-zinc-200/60 dark:border-white/10">
                        <div className="text-[10px] font-sans text-zinc-400">Output</div>
                        <div className="text-zinc-700 dark:text-zinc-300">{formatCompactTokens(outVal)}</div>
                      </div>
                    </div>
                    {row.isOrchestrator && row.modelBreakdown.length > 0 && (
                      <div className="pt-1 border-t border-zinc-200/70 dark:border-white/10 space-y-1 text-[10.5px] font-mono text-zinc-500 dark:text-zinc-400">
                        {row.modelBreakdown.map((sub) => (
                          <div key={sub.model} className="truncate">
                            ↳ {sub.label}: {sub.stepsPer10} ш · in {formatCompactTokens(sub.inputPer10)} · out {formatCompactTokens(sub.outputPer10)}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Per-Model Breakdown & Per-Project Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div
          className="p-4 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-3"
          data-testid="token-by-model"
        >
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            Токены по моделям (фактические шаги)
          </h3>
          {!byModel.length ? (
            <p className="text-xs text-zinc-400 py-4 text-center">Нет данных за период</p>
          ) : (
            <div className="space-y-3">
              {byModel.map((row) => {
                const widthPct = Math.max(4, Math.round((row.nonCachedTokens / maxModelNonCached) * 100));
                return (
                  <div key={row.model} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate">
                        {row.label}
                      </span>
                      <span
                        className={`inline-flex items-center px-1.5 py-0.5 rounded-md border font-mono text-[10px] font-semibold shrink-0 ${cacheHitBadgeClass(row.cacheHitRate)}`}
                      >
                        Hit {row.cacheHitRate}%
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-zinc-500 dark:text-zinc-400 flex-wrap">
                      <span>
                        in <strong className="text-zinc-800 dark:text-zinc-200">{formatCompactTokens(row.inputTokens)}</strong> · cache {formatCompactTokens(row.cacheReadTokens)} · out {formatCompactTokens(row.outputTokens)}
                      </span>
                      <span>{row.steps} ш.</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-purple-500"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-4">
          {/* Daily Activity Bar Chart */}
          {byDay.length > 0 && (
            <div
              className="p-4 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-3"
              data-testid="token-by-day"
            >
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                <BarChart3 className="w-3.5 h-3.5 text-indigo-500" />
                <span>Динамика некешированных токенов по дням</span>
              </h3>
              <div className="flex items-end gap-1.5 h-24 pt-2">
                {byDay.map((d) => {
                  const nonCached = d.inputTokens + d.outputTokens;
                  const heightPct = Math.max(8, Math.round((nonCached / maxDayNonCached) * 100));
                  return (
                    <div
                      key={d.date}
                      title={`${d.date}: in ${formatCompactTokens(d.inputTokens)} · cache ${formatCompactTokens(d.cacheReadTokens)} · out ${formatCompactTokens(d.outputTokens)} (${d.turns} ходов)`}
                      className="flex-1 flex flex-col items-center justify-end gap-1 h-full min-w-0 group"
                    >
                      <div className="w-full flex-1 flex items-end">
                        <div
                          className="w-full rounded-t-md bg-indigo-500/80 group-hover:bg-indigo-500 transition-all"
                          style={{ height: `${heightPct}%` }}
                        />
                      </div>
                      <span className="text-[9.5px] font-mono text-zinc-400 truncate max-w-full">
                        {d.date.slice(5)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Per-Project Token Breakdown */}
          <div
            className="p-4 rounded-2xl bg-white dark:bg-[#11131d] border border-zinc-200/80 dark:border-white/10 space-y-3"
            data-testid="token-by-project"
          >
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
              <FolderGit2 className="w-3.5 h-3.5 text-indigo-500" />
              <span>Токены по проектам</span>
            </h3>
            {!byProject.length ? (
              <p className="text-xs text-zinc-400 py-4 text-center">Нет данных за период</p>
            ) : (
              <div className="space-y-2">
                {byProject.slice(0, 8).map((row) => {
                  const displayName =
                    row.projectId === 'cli-external'
                      ? 'Внешние CLI-сессии (agy)'
                      : projectNames[row.projectId] || row.projectId;
                  return (
                    <div
                      key={row.projectId}
                      className="flex items-center justify-between gap-2 text-xs py-1 border-b border-zinc-100 dark:border-white/[0.05] last:border-b-0"
                    >
                      <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate">
                        {displayName}
                      </span>
                      <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
                        in <strong className="text-zinc-800 dark:text-zinc-200">{formatCompactTokens(row.inputTokens)}</strong> · out {formatCompactTokens(row.outputTokens)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
