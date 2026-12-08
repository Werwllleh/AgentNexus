import type { ConversationDetail, Message } from '../types.ts';

export interface SessionContextInfo {
  usedTokens: number;
  maxTokens: number;
  percent: number;
  isExact: boolean;
  tone: 'ok' | 'warn' | 'danger';
  advice: string;
}

/**
 * Returns the context window size (in tokens) for a given engine + model.
 */
export function getModelContextLimit(engine?: string | null, model?: string | null): number {
  const eng = (engine || 'gemini').toLowerCase();
  const mdl = (model || '').toLowerCase();

  if (mdl.includes('1m')) return 1_000_000;

  if (eng === 'claude' || mdl.includes('claude') || mdl === 'sonnet' || mdl === 'opus' || mdl === 'haiku') {
    return 200_000;
  }

  if (eng === 'openai' || mdl.startsWith('gpt-') || mdl.startsWith('o1') || mdl.startsWith('o3') || mdl.startsWith('o4')) {
    if (mdl.startsWith('gpt-5')) return 400_000;
    if (mdl.startsWith('o1') || mdl.startsWith('o3') || mdl.startsWith('o4')) return 200_000;
    return 128_000;
  }

  // Gemini / Antigravity default context window
  return 1_000_000;
}

/**
 * Estimates token count from text (accounts for Cyrillic + code density ~3.2 chars/token).
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 3.2);
}

/**
 * Estimates total session context tokens from messages, tool steps, and system overhead.
 */
export function estimateConversationTokens(messages: Message[] = [], isChatMode = false): number {
  if (!messages.length) return 0;

  // Base system instructions + project scope / tools schema overhead
  let total = isChatMode ? 600 : 3200;

  for (const msg of messages) {
    total += 24; // role + framing overhead
    if (msg.content) {
      total += estimateTextTokens(msg.content);
    }
    if (Array.isArray(msg.steps)) {
      for (const step of msg.steps) {
        total += 40;
        if (step.toolParams) {
          try {
            const raw = typeof step.toolParams === 'string' ? step.toolParams : JSON.stringify(step.toolParams);
            total += estimateTextTokens(raw);
          } catch {
            // ignore serialization errors
          }
        }
        if (step.toolOutput) {
          // Tool outputs are often truncated in model context if huge; cap per-step estimate at 40k chars
          const sample = step.toolOutput.length > 40_000 ? step.toolOutput.slice(0, 40_000) : step.toolOutput;
          total += estimateTextTokens(sample);
        }
      }
    }
  }

  return total;
}

/**
 * Computes unified SessionContextInfo combining exact server-reported usage (when available)
 * with a live client-side estimate.
 */
export function computeSessionContext(
  conversation: ConversationDetail | null | undefined,
  engine?: string | null,
  model?: string | null,
  isChatMode = false
): SessionContextInfo {
  const maxTokens = getModelContextLimit(engine || conversation?.engine, model || conversation?.model);
  const messages = conversation?.messages || [];
  const estimated = estimateConversationTokens(messages, isChatMode);
  const reported =
    typeof conversation?.context_tokens === 'number' && conversation.context_tokens > 0
      ? conversation.context_tokens
      : 0;

  // Prefer server-reported exact usage when present and at least as large as recent turn estimate,
  // otherwise use live estimate so the indicator stays responsive during streaming.
  const isExact = reported > 0 && reported >= estimated * 0.6;
  const usedTokens = isExact ? reported : Math.max(reported, estimated);
  const rawPercent = maxTokens > 0 ? (usedTokens / maxTokens) * 100 : 0;
  const percent = usedTokens > 0 ? Math.min(100, Math.max(1, Math.round(rawPercent))) : 0;

  let tone: 'ok' | 'warn' | 'danger' = 'ok';
  let advice = 'Места достаточно. Для новой темы лучше начать новую сессию.';

  if (percent >= 85) {
    tone = 'danger';
    advice = 'Контекст почти заполнен — модель может терять ранние детали. Лучше начать новую сессию.';
  } else if (percent >= 60) {
    tone = 'warn';
    advice = 'Контекст постепенно заполняется. Для следующей крупной задачи лучше открыть новую сессию.';
  }

  return {
    usedTokens,
    maxTokens,
    percent,
    isExact,
    tone,
    advice
  };
}

/**
 * Formats token counts in concise Russian style: "0", "850", "12 тыс.", "253 тыс.", "1,0 млн".
 */
export function formatTokensRu(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0';
  if (tokens >= 1_000_000) {
    const m = (tokens / 1_000_000).toFixed(1).replace('.', ',');
    return `${m} млн`;
  }
  if (tokens >= 10_000) {
    return `${Math.round(tokens / 1000)} тыс.`;
  }
  if (tokens >= 1_000) {
    const k = (tokens / 1000).toFixed(1).replace('.', ',');
    return `${k} тыс.`;
  }
  return String(Math.round(tokens));
}
