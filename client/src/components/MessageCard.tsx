import React, { useMemo, useState, useEffect } from 'react';
import { marked } from 'marked';
import hljs from 'highlight.js';
import 'highlight.js/styles/github-dark.css';
import { Copy, Check, AlertCircle, Loader2, Clock, Brain, Sparkles, ChevronDown, ChevronRight } from 'lucide-react';
import { Message } from '../types.ts';
import { ToolAccordion } from './ToolAccordion.tsx';
import { InteractiveQuestionsCard } from './InteractiveQuestionsCard.tsx';
import { extractInteractiveQuestions } from '../services/interactiveQuestions.ts';

interface MessageCardProps {
  message: Message;
  isStreaming?: boolean;
  disabled?: boolean;
  onSelectOption?: (optionText: string) => void;
}

// Format relative timestamp nicely
function formatRelativeTime(timestamp?: number | string): string {
  if (!timestamp) return '';
  const ts = typeof timestamp === 'string' ? new Date(timestamp).getTime() : timestamp;
  if (!ts || isNaN(ts)) return '';

  const now = Date.now();
  const diffSec = Math.floor((now - ts) / 1000);

  if (diffSec < 45) return 'только что';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} мин назад`;

  const date = new Date(ts);
  const hours = date.getHours().toString().padStart(2, '0');
  const minutes = date.getMinutes().toString().padStart(2, '0');

  if (diffSec < 86400) return `сегодня в ${hours}:${minutes}`;
  if (diffSec < 172800) return `вчера в ${hours}:${minutes}`;
  return `${date.toLocaleDateString([], { day: '2-digit', month: '2-digit' })} в ${hours}:${minutes}`;
}

// Configure marked with syntax highlighting, language headers, copy buttons and callouts
marked.use({
  breaks: true,
  gfm: true,
  renderer: {
    code({ text, lang }: { text: string; lang?: string }) {
      const language = (lang || '').trim().toLowerCase();
      const validLang = hljs.getLanguage(language) ? language : '';
      let highlighted = '';
      try {
        if (validLang) {
          highlighted = hljs.highlight(text, { language: validLang, ignoreIllegals: true }).value;
        } else {
          highlighted = hljs.highlightAuto(text).value;
        }
      } catch {
        highlighted = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      }
      const displayLang = (language || 'code').toUpperCase();
      const encoded = encodeURIComponent(text);

      return `<div class="code-block-wrapper my-3 rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-[#0d1117] text-zinc-100 shadow-xs">
  <div class="code-block-header flex items-center justify-between px-3.5 py-1.5 bg-[#161b22] border-b border-zinc-800 text-[11px] font-mono text-zinc-400 select-none">
    <div class="flex items-center gap-2">
      <span class="inline-block w-2.5 h-2.5 rounded-full bg-zinc-700/60"></span>
      <span class="font-semibold text-zinc-300 tracking-wider">${displayLang}</span>
    </div>
    <button type="button" class="copy-code-btn flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 transition cursor-pointer" data-code="${encoded}" title="Скопировать код">
      <svg class="w-3 h-3 copy-icon pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
      <span class="copy-label pointer-events-none">Копировать</span>
    </button>
  </div>
  <pre class="p-3.5 overflow-x-auto text-[13px] font-mono leading-relaxed m-0 bg-transparent"><code class="hljs ${validLang || ''}">${highlighted}</code></pre>
</div>`;
    },
    blockquote({ text }: { text: string }) {
      const trimmed = text.trim();
      const match = trimmed.match(/^(?:<p>)?\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s*<br\s*\/?>)?([\s\S]*?)(?:<\/p>)?$/i);
      if (match) {
        const type = match[1].toUpperCase();
        const content = match[2].trim();
        const config: Record<string, { title: string; color: string; border: string; bg: string }> = {
          NOTE: {
            title: 'Примечание',
            color: 'text-indigo-600 dark:text-indigo-400',
            border: 'border-indigo-500/50 dark:border-indigo-500/40',
            bg: 'bg-indigo-50/50 dark:bg-indigo-950/20'
          },
          TIP: {
            title: 'Совет',
            color: 'text-emerald-600 dark:text-emerald-400',
            border: 'border-emerald-500/50 dark:border-emerald-500/40',
            bg: 'bg-emerald-50/50 dark:bg-emerald-950/20'
          },
          IMPORTANT: {
            title: 'Важно',
            color: 'text-purple-600 dark:text-purple-400',
            border: 'border-purple-500/50 dark:border-purple-500/40',
            bg: 'bg-purple-50/50 dark:bg-purple-950/20'
          },
          WARNING: {
            title: 'Предупреждение',
            color: 'text-amber-600 dark:text-amber-400',
            border: 'border-amber-500/50 dark:border-amber-500/40',
            bg: 'bg-amber-50/50 dark:bg-amber-950/20'
          },
          CAUTION: {
            title: 'Внимание',
            color: 'text-rose-600 dark:text-rose-400',
            border: 'border-rose-500/50 dark:border-rose-500/40',
            bg: 'bg-rose-50/50 dark:bg-rose-950/20'
          }
        };
        const c = config[type] || config.NOTE;
        return `<div class="callout callout-${type.toLowerCase()} my-3 p-3.5 rounded-xl border ${c.border} ${c.bg} text-xs leading-relaxed">
  <div class="flex items-center gap-1.5 font-semibold text-[11px] mb-1.5 uppercase tracking-wider ${c.color}">
    <span>${c.title} (${type})</span>
  </div>
  <div class="callout-content text-zinc-700 dark:text-zinc-300 font-sans">${content}</div>
</div>`;
      }
      return `<blockquote>${text}</blockquote>`;
    }
  }
});

export const MessageCard: React.FC<MessageCardProps> = ({
  message,
  isStreaming,
  disabled,
  onSelectOption
}) => {
  const [copied, setCopied] = useState(false);

  const isUser = message.role === 'user';
  const relativeTime = useMemo(() => formatRelativeTime(message.created_at), [message.created_at]);

  // Extract reasoning/thinking block if present (Strata AI thought tiering)
  const { thinkingText, cleanContent } = useMemo(() => {
    if (isUser || !message.content) {
      return { thinkingText: null, cleanContent: message.content || '' };
    }

    // Match completed <thought>...</thought> or <thinking>...</thinking>
    const fullMatch = message.content.match(/<(?:thought|thinking)>([\s\S]*?)<\/(?:thought|thinking)>/i);
    if (fullMatch) {
      const thinking = fullMatch[1].trim();
      const clean = message.content.replace(/<(?:thought|thinking)>[\s\S]*?<\/(?:thought|thinking)>/gi, '').trim();
      return { thinkingText: thinking, cleanContent: clean };
    }

    // Match streaming unclosed <thought> or <thinking>
    const streamMatch = message.content.match(/<(?:thought|thinking)>([\s\S]*)$/i);
    if (streamMatch) {
      const thinking = streamMatch[1].trim();
      const clean = message.content.replace(/<(?:thought|thinking)>[\s\S]*$/gi, '').trim();
      return { thinkingText: thinking, cleanContent: clean };
    }

    return { thinkingText: null, cleanContent: message.content };
  }, [message.content, isUser]);

  const [isThinkingExpanded, setIsThinkingExpanded] = useState(Boolean(isStreaming));

  useEffect(() => {
    if (isStreaming && thinkingText) {
      setIsThinkingExpanded(true);
    }
  }, [isStreaming, thinkingText]);

  const htmlContent = useMemo(() => {
    if (isUser) return '';
    try {
      const raw = marked.parse(cleanContent || '') as string;
      return raw;
    } catch {
      return cleanContent || '';
    }
  }, [cleanContent, isUser]);

  // Extract any questions (from ask_question tool or markdown text choices)
  const interactiveQuestions = useMemo(() => {
    if (isUser) return [];
    return extractInteractiveQuestions(cleanContent || '', message.steps);
  }, [cleanContent, message.steps, isUser]);

  const handleCopyMessage = () => {
    navigator.clipboard.writeText(cleanContent || message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Delegated click handler for code block snippet copy buttons
  const handleCardClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = (e.target as HTMLElement).closest('.copy-code-btn') as HTMLButtonElement | null;
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();

    const code = decodeURIComponent(target.dataset.code || '');
    if (!code) return;

    navigator.clipboard.writeText(code).then(() => {
      const label = target.querySelector('.copy-label');
      if (label) {
        const origText = label.textContent;
        label.textContent = 'Скопировано!';
        target.classList.add('text-emerald-400');
        setTimeout(() => {
          label.textContent = origText;
          target.classList.remove('text-emerald-400');
        }, 2000);
      }
    });
  };

  if (isUser) {
    return (
      <div data-testid="user-card" data-message-card="true" data-role="user" className="flex flex-col items-end my-3 w-full">
        <div className="max-w-[90%] sm:max-w-[80%] bg-gradient-to-br from-indigo-950/90 via-zinc-900 to-purple-950/80 text-zinc-100 px-4 py-3 rounded-2xl rounded-tr-xs shadow-md border border-indigo-500/30 text-sm leading-relaxed whitespace-pre-wrap font-sans break-words overflow-hidden relative group">
          <div className="flex items-center justify-between gap-3 mb-1.5 text-[10px] font-mono text-indigo-400/80 pb-1 border-b border-indigo-500/15 select-none">
            <span className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 shadow-xs shadow-indigo-400" />
              Промпт
            </span>
            {relativeTime && <span className="text-zinc-400">{relativeTime}</span>}
          </div>
          <div className="text-zinc-100 font-sans">{message.content}</div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="assistant-card"
      data-message-card="true"
      data-role="assistant"
      onClick={handleCardClick}
      className="my-3 w-full min-w-0 group"
    >
      <div className="w-full min-w-0 bg-white dark:bg-[#0e1017] border border-zinc-200 dark:border-white/10 hover:dark:border-indigo-500/30 rounded-2xl p-4 sm:p-5 relative shadow-xs transition-all overflow-hidden">
        {/* Header toolbar */}
        <div className="flex items-center justify-between mb-3 text-xs text-zinc-500 dark:text-zinc-400 pb-2 border-b border-zinc-100 dark:border-zinc-800/60">
          <div className="flex items-center gap-2">
            <div className="w-5 h-5 rounded-md bg-gradient-to-br from-indigo-500/20 to-purple-500/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400 shrink-0">
              <Sparkles className="w-3 h-3" />
            </div>
            <span className="font-semibold text-zinc-900 dark:text-zinc-200 flex items-center gap-1.5 font-mono text-xs">
              AgentNexus
              <span className="text-[9px] font-mono font-medium px-1.5 py-0.2 rounded bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                Strata AI
              </span>
              {isStreaming && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30">
                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-600 dark:bg-indigo-400 animate-ping" />
                  генерация...
                </span>
              )}
              {message.status === 'stopped' && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-amber-50 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30">
                  остановлено
                </span>
              )}
              {message.status === 'error' && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-rose-50 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30">
                  <AlertCircle className="w-3 h-3" />
                  ошибка
                </span>
              )}
            </span>

            {relativeTime && (
              <span className="text-[10px] text-zinc-400 font-mono hidden sm:inline-flex items-center gap-1">
                • {relativeTime}
              </span>
            )}
          </div>

          <button
            onClick={handleCopyMessage}
            className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex items-center gap-1 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 px-2 py-1 rounded bg-zinc-100 dark:bg-zinc-800/60 hover:bg-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
            title="Скопировать весь ответ"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            <span className="text-[11px]">{copied ? 'Скопировано' : 'Копировать'}</span>
          </button>
        </div>

        {/* Strata-style Foldable Reasoning / Thinking Module */}
        {thinkingText && (
          <div data-testid="reasoning-block" className="mb-4 rounded-xl border border-purple-500/20 bg-purple-950/10 dark:bg-black/30 overflow-hidden text-xs transition-all">
            <button
              type="button"
              onClick={() => setIsThinkingExpanded(!isThinkingExpanded)}
              className="w-full px-3.5 py-2 flex items-center justify-between text-left hover:bg-purple-500/5 transition select-none cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <div className="w-5 h-5 rounded-md bg-purple-500/10 border border-purple-500/25 flex items-center justify-center text-purple-400">
                  <Brain className="w-3.5 h-3.5" />
                </div>
                <span className="font-semibold text-zinc-800 dark:text-zinc-200 font-mono text-[11px] tracking-wide flex items-center gap-1.5">
                  Ход мыслей модели
                  {isStreaming && (
                    <span className="inline-flex items-center gap-1 text-[10px] text-purple-400 font-normal">
                      <span className="w-1.5 h-1.5 rounded-full bg-purple-400 animate-ping" />
                      размышляет...
                    </span>
                  )}
                </span>
              </div>
              <div className="flex items-center gap-2 text-zinc-400">
                <span className="text-[10px] font-mono text-zinc-500">
                  {Math.ceil(thinkingText.length / 4)} токенов
                </span>
                {isThinkingExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                )}
              </div>
            </button>

            {isThinkingExpanded && (
              <div className="px-3.5 py-2.5 border-t border-purple-500/15 bg-black/30 text-zinc-400 font-mono text-[11px] leading-relaxed whitespace-pre-wrap max-h-60 overflow-y-auto">
                {thinkingText}
              </div>
            )}
          </div>
        )}

        {/* Steps / Tool executions */}
        {message.steps && message.steps.length > 0 && (
          <div className="mb-4 space-y-1">
            <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1 flex items-center gap-1.5">
              <span>Действия агента:</span>
              <span className="text-zinc-400 dark:text-zinc-500">({message.steps.length})</span>
            </div>
            {message.steps.map((step, idx) => (
              <ToolAccordion key={step.id || idx} step={step} />
            ))}
          </div>
        )}

        {/* Main message text or Live Status */}
        {message.content ? (
          <div
            className="markdown-body overflow-x-hidden break-words max-w-full"
            dangerouslySetInnerHTML={{ __html: htmlContent }}
          />
        ) : isStreaming || message.status === 'streaming' ? (
          <div className="flex items-center gap-2.5 text-zinc-600 dark:text-zinc-400 text-xs sm:text-sm py-2 px-3 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/20 border border-indigo-100 dark:border-indigo-900/40 font-mono">
            <Loader2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 animate-spin shrink-0" />
            <span>
              {(() => {
                const activeStep = message.steps?.find((s) => s.status === 'active');
                if (activeStep) {
                  return `Выполняю: ${activeStep.toolName || 'действие'}...`;
                }
                return 'Агент выполняет задачу...';
              })()}
            </span>
          </div>
        ) : message.steps && message.steps.length > 0 ? (
          <div className="text-zinc-500 dark:text-zinc-400 text-xs font-mono py-1">
            Действия успешно выполнены.
          </div>
        ) : (
          <div className="text-zinc-400 dark:text-zinc-500 text-xs italic font-mono py-1">
            Сессия была завершена без текстового вывода.
          </div>
        )}

        {(isStreaming || message.status === 'streaming') && message.content && (
          <span className="streaming-cursor" />
        )}

        {/* Interactive Questions & Options Card */}
        {interactiveQuestions.length > 0 && (
          <InteractiveQuestionsCard
            questions={interactiveQuestions}
            isStreaming={isStreaming}
            disabled={disabled}
            onSelectOption={onSelectOption}
          />
        )}
      </div>
    </div>
  );
};
