import React, { useState, useEffect } from 'react';
import {
  Check,
  PauseCircle,
  XCircle,
  MinusCircle,
  ChevronDown,
  ChevronRight
} from 'lucide-react';
import { AgentPlan } from '../services/agentPlan.ts';

interface AgentPlanCardProps {
  plan: AgentPlan;
  isRunning?: boolean;
  variant: 'dock' | 'message';
  defaultExpanded?: boolean;
  testId?: string;
}

export const AgentPlanCard: React.FC<AgentPlanCardProps> = ({
  plan,
  isRunning = false,
  variant,
  defaultExpanded = true,
  testId = 'agent-plan-card'
}) => {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);

  useEffect(() => {
    if (variant === 'message' && !isRunning && !plan.allCompleted) {
      setIsExpanded(true);
    }
  }, [variant, isRunning, plan.allCompleted]);

  const isDock = variant === 'dock';
  const summaryTitle =
    plan.activeStep?.title ||
    (plan.allCompleted ? 'Все шаги выполнены' : plan.steps.find((s) => s.status === 'pending')?.title || '');

  return (
    <div
      data-testid={testId}
      className={
        isDock
          ? 'rounded-2xl border border-zinc-200/90 dark:border-white/10 bg-white dark:bg-[#141722] text-zinc-900 dark:text-zinc-100 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.08)] dark:shadow-[0_4px_20px_-4px_rgba(0,0,0,0.4)] overflow-hidden transition-all'
          : 'mb-3 rounded-2xl border border-zinc-200/90 dark:border-white/10 bg-white/95 dark:bg-[#141722] text-zinc-900 dark:text-zinc-100 overflow-hidden text-xs shadow-2xs transition-all'
      }
    >
      {/* Minimalist Header: compact progress pill + "План X из Y" + active step title + chevron */}
      <button
        type="button"
        data-testid={`${testId}-toggle`}
        onClick={() => setIsExpanded((prev) => !prev)}
        className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-zinc-50/80 dark:hover:bg-white/[0.03] transition cursor-pointer select-none"
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {/* Compact inline progress pill */}
          <div className="w-10 h-1.5 rounded-full bg-zinc-200/90 dark:bg-zinc-800 overflow-hidden shrink-0">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                plan.allCompleted ? 'bg-emerald-500' : 'bg-indigo-600 dark:bg-indigo-400'
              }`}
              style={{
                width: `${
                  plan.completedCount > 0
                    ? Math.min(100, Math.max(12, plan.progressPercent))
                    : 0
                }%`
              }}
            />
          </div>

          <span
            data-testid={`${testId}-counter`}
            className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 tabular-nums shrink-0"
          >
            План {plan.completedCount} из {plan.totalCount}
          </span>

          {summaryTitle && (
            <span
              className="text-[13px] text-zinc-500 dark:text-zinc-400 truncate min-w-0"
              title={summaryTitle}
            >
              {summaryTitle}
            </span>
          )}
        </div>

        <span className="text-zinc-400 dark:text-zinc-500 shrink-0">
          {isExpanded ? (
            <ChevronDown className="w-4 h-4" />
          ) : (
            <ChevronRight className="w-4 h-4" />
          )}
        </span>
      </button>

      {/* Clean minimalist checklist */}
      {isExpanded && (
        <div
          data-testid={`${testId}-list`}
          className={`px-4 pb-3 pt-0.5 space-y-2 overflow-y-auto ${
            isDock ? 'max-h-40 sm:max-h-52' : 'max-h-64'
          }`}
        >
          {plan.steps.map((step, idx) => {
            const isActive = step.status === 'in_progress';
            const isDone = step.status === 'done';
            const isFailed = step.status === 'failed';
            const isSkipped = step.status === 'skipped';

            return (
              <div
                key={`${idx}-${step.title}`}
                data-testid="plan-step-item"
                data-step-status={step.status}
                data-step-active={isActive ? 'true' : 'false'}
                className="flex items-center justify-between gap-2.5 text-[13px] leading-snug"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {isDone ? (
                    <span className="w-[18px] h-[18px] rounded-full bg-emerald-500 text-white flex items-center justify-center shrink-0">
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                  ) : isActive ? (
                    isRunning ? (
                      <span
                        data-testid="plan-active-step-badge"
                        className="relative flex items-center justify-center w-[18px] h-[18px] shrink-0"
                        title="Текущий шаг"
                      >
                        <span className="animate-ping absolute inline-flex h-4 w-4 rounded-full bg-indigo-400/50" />
                        <span className="relative inline-flex w-[15px] h-[15px] rounded-full border-2 border-indigo-500 dark:border-indigo-400 bg-white dark:bg-[#141722] shadow-[0_0_8px_rgba(99,102,241,0.5)]" />
                      </span>
                    ) : (
                      <PauseCircle className="w-[18px] h-[18px] text-amber-500 shrink-0" />
                    )
                  ) : isFailed ? (
                    <XCircle className="w-[18px] h-[18px] text-rose-500 shrink-0" />
                  ) : isSkipped ? (
                    <MinusCircle className="w-[18px] h-[18px] text-zinc-400 shrink-0" />
                  ) : (
                    <span className="w-[17px] h-[17px] rounded-full border-[1.5px] border-zinc-300 dark:border-zinc-600 shrink-0" />
                  )}

                  <span
                    className={`truncate ${
                      isActive
                        ? 'font-semibold text-zinc-900 dark:text-zinc-100'
                        : isDone
                        ? 'line-through text-zinc-400 dark:text-zinc-500'
                        : isFailed
                        ? 'text-rose-600 dark:text-rose-400 font-medium'
                        : isSkipped
                        ? 'italic text-zinc-400 dark:text-zinc-500'
                        : 'text-zinc-600 dark:text-zinc-400'
                    }`}
                    title={step.title}
                  >
                    {step.title}
                  </span>
                </div>

                {isFailed && (
                  <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-400 text-[10px] font-mono font-semibold shrink-0">
                    Ошибка
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
