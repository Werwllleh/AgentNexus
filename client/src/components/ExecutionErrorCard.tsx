import React, { useState } from 'react';
import {
  Gauge,
  ShieldAlert,
  WifiOff,
  ServerCrash,
  AlertTriangle,
  Clock,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  UserCog,
  Copy,
  Check
} from 'lucide-react';
import type { ParsedExecutionError } from '../services/executionError.ts';

interface ExecutionErrorCardProps {
  error: ParsedExecutionError;
  disabled?: boolean;
  onRetry?: () => void;
  onOpenAccounts?: () => void;
}

export const ExecutionErrorCard: React.FC<ExecutionErrorCardProps> = ({
  error,
  disabled = false,
  onRetry,
  onOpenAccounts
}) => {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [copiedDetails, setCopiedDetails] = useState(false);

  const isAmber = error.kind === 'quota' || error.kind === 'unavailable';

  const Icon =
    error.kind === 'quota'
      ? Gauge
      : error.kind === 'auth'
      ? ShieldAlert
      : error.kind === 'timeout'
      ? WifiOff
      : error.kind === 'unavailable'
      ? ServerCrash
      : AlertTriangle;

  const statusChipText = (() => {
    if (error.httpCode && error.apiStatus) {
      return `${error.httpCode} · ${error.apiStatus}`;
    }
    if (error.httpCode) {
      return `HTTP ${error.httpCode}`;
    }
    if (error.apiStatus) {
      return error.apiStatus;
    }
    if (error.exitCode !== null) {
      return `код ${error.exitCode}`;
    }
    if (error.engineLabel) {
      return error.engineLabel;
    }
    return null;
  })();

  const showSwitchAccount =
    Boolean(onOpenAccounts) && (error.kind === 'quota' || error.kind === 'auth');

  const detailsText = error.structuredJson || error.rawDetails;

  const handleCopyErrorId = () => {
    if (!error.errorId) return;
    navigator.clipboard?.writeText(error.errorId).then(() => {
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    });
  };

  const handleCopyDetails = () => {
    if (!detailsText) return;
    navigator.clipboard?.writeText(detailsText).then(() => {
      setCopiedDetails(true);
      setTimeout(() => setCopiedDetails(false), 1800);
    });
  };

  const containerClasses = isAmber
    ? 'border-amber-200/90 dark:border-amber-500/30 bg-gradient-to-br from-amber-50/90 via-white to-orange-50/50 dark:from-amber-950/35 dark:via-[#16151c] dark:to-orange-950/20'
    : 'border-rose-200/90 dark:border-rose-500/30 bg-gradient-to-br from-rose-50/90 via-white to-red-50/50 dark:from-rose-950/35 dark:via-[#17131a] dark:to-red-950/20';

  const iconTileClasses = isAmber
    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/20'
    : 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/20';

  const chipClasses = isAmber
    ? 'bg-amber-100/90 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/25'
    : 'bg-rose-100/90 dark:bg-rose-500/15 text-rose-800 dark:text-rose-300 border-rose-200/80 dark:border-rose-500/25';

  const footerBorderClasses = isAmber
    ? 'border-amber-200/70 dark:border-amber-500/20 bg-amber-50/40 dark:bg-black/20'
    : 'border-rose-200/70 dark:border-rose-500/20 bg-rose-50/40 dark:bg-black/20';

  const primaryActionClasses = isAmber
    ? 'bg-amber-600 hover:bg-amber-500 text-white shadow-xs'
    : 'bg-rose-600 hover:bg-rose-500 text-white shadow-xs';

  return (
    <div
      data-testid="execution-error-card"
      data-error-kind={error.kind}
      className={`my-1.5 rounded-2xl border overflow-hidden shadow-2xs transition-all min-w-0 max-w-full ${containerClasses}`}
    >
      {/* Main Body */}
      <div className="p-3.5 sm:p-4 flex items-start gap-3 min-w-0">
        <div
          className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${iconTileClasses}`}
        >
          <Icon className="w-4.5 h-4.5" />
        </div>

        <div className="flex-1 min-w-0 space-y-2">
          {/* Title + Compact Badges */}
          <div className="flex items-center flex-wrap gap-1.5 min-w-0">
            <h4
              data-testid="execution-error-title"
              className="text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100 leading-snug"
            >
              {error.title}
            </h4>

            {statusChipText && (
              <span
                data-testid="execution-error-status-chip"
                className={`inline-flex items-center px-2 py-0.5 rounded-full border font-mono text-[10.5px] font-medium max-w-full truncate ${chipClasses}`}
              >
                {statusChipText}
              </span>
            )}

            {error.retryable && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full border border-zinc-200/90 dark:border-white/10 bg-white/80 dark:bg-white/[0.06] text-[10.5px] font-medium text-zinc-600 dark:text-zinc-300">
                можно повторить
              </span>
            )}
          </div>

          {/* Human-readable description */}
          <p
            data-testid="execution-error-description"
            className="text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-300 break-words"
          >
            {error.description}
          </p>

          {/* Optional non-duplicate raw provider message */}
          {error.rawMessage && (
            <div className="rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-black/25 px-3 py-2 text-[12px] font-mono text-zinc-700 dark:text-zinc-300 break-words">
              {error.rawMessage}
            </div>
          )}

          {/* Reset countdown pill */}
          {(error.resetInFormatted || error.resetInRaw) && (
            <div
              data-testid="execution-error-reset-pill"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-[12px] font-medium ${chipClasses}`}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>
                Сброс лимита через {error.resetInFormatted || error.resetInRaw}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Footer Actions & Details Toggle */}
      <div
        className={`px-3.5 sm:px-4 py-2.5 border-t flex flex-wrap items-center justify-between gap-2 ${footerBorderClasses}`}
      >
        <div className="flex items-center flex-wrap gap-2">
          {showSwitchAccount && (
            <button
              type="button"
              data-testid="execution-error-switch-account-btn"
              onClick={onOpenAccounts}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer active:scale-[0.98] ${primaryActionClasses}`}
            >
              <UserCog className="w-3.5 h-3.5 shrink-0" />
              <span>Переключить аккаунт</span>
            </button>
          )}

          {onRetry && (
            <button
              type="button"
              data-testid="execution-error-retry-btn"
              disabled={disabled}
              onClick={onRetry}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98] ${
                showSwitchAccount
                  ? 'border-zinc-200 dark:border-white/15 bg-white/90 dark:bg-white/[0.06] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/10'
                  : primaryActionClasses
              }`}
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              <span>Повторить</span>
            </button>
          )}
        </div>

        <button
          type="button"
          data-testid="execution-error-details-toggle"
          onClick={() => setDetailsOpen((prev) => !prev)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11.5px] font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-black/5 dark:hover:bg-white/5 transition cursor-pointer ml-auto"
        >
          {detailsOpen ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>Технические детали</span>
        </button>
      </div>

      {/* Collapsible Technical Details */}
      {detailsOpen && (
        <div
          data-testid="execution-error-details"
          className="border-t border-zinc-200/80 dark:border-white/10 bg-zinc-950/[0.03] dark:bg-black/40 p-3.5 sm:p-4 space-y-2.5 text-xs min-w-0"
        >
          {/* Metadata pills */}
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-zinc-600 dark:text-zinc-400">
            {error.exitCode !== null && (
              <span className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/10">
                Код выхода: {error.exitCode}
              </span>
            )}
            {error.httpCode !== null && (
              <span className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/10">
                HTTP: {error.httpCode}
              </span>
            )}
            {error.apiStatus && (
              <span className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/10">
                Статус: {error.apiStatus}
              </span>
            )}
            {error.engineLabel && (
              <span className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/10">
                Движок: {error.engineLabel}
              </span>
            )}
            {error.errorId && (
              <button
                type="button"
                onClick={handleCopyErrorId}
                title="Скопировать ID ошибки"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/80 dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/10 hover:border-indigo-400 transition cursor-pointer max-w-full"
              >
                <span className="truncate max-w-[200px] sm:max-w-[280px]">
                  ID: {error.errorId}
                </span>
                {copiedId ? (
                  <Check className="w-3 h-3 text-emerald-500 shrink-0" />
                ) : (
                  <Copy className="w-3 h-3 shrink-0" />
                )}
              </button>
            )}
          </div>

          {/* Formatted JSON or raw log */}
          <div className="relative rounded-xl border border-zinc-200/80 dark:border-white/10 bg-zinc-900 text-zinc-100 overflow-hidden min-w-0">
            <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/10 text-[10.5px] font-mono text-zinc-400">
              <span>{error.structuredJson ? 'JSON-ответ провайдера' : 'Лог ошибки'}</span>
              <button
                type="button"
                onClick={handleCopyDetails}
                className="inline-flex items-center gap-1 text-zinc-300 hover:text-white transition cursor-pointer"
              >
                {copiedDetails ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" />
                    <span>Скопировано</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Копировать</span>
                  </>
                )}
              </button>
            </div>
            <pre className="p-3 text-[11px] leading-relaxed font-mono overflow-x-auto max-h-56 whitespace-pre-wrap break-all">
              {detailsText}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
