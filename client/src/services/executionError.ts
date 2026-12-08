import type { Message } from '../types.ts';

export type ExecutionErrorKind = 'quota' | 'auth' | 'timeout' | 'unavailable' | 'execution';

export interface ParsedExecutionError {
  kind: ExecutionErrorKind;
  title: string;
  description: string;
  rawMessage: string | null;
  leadingContent: string;
  resetInFormatted: string | null;
  resetInRaw: string | null;
  httpCode: number | null;
  apiStatus: string | null;
  exitCode: number | null;
  engineLabel: string | null;
  retryable: boolean;
  errorId: string | null;
  structuredJson: string | null;
  rawDetails: string;
}

interface AgyErrorPayload {
  short_error?: string;
  status?: string;
  error_code?: number;
  code_kind?: string;
  retryable?: boolean;
  error_id?: string;
  [key: string]: unknown;
}

const LINE_ERROR_START_RE =
  /^\s*(?:⚠️\s*(?:\*\*)?Ошибка выполнения(?:\*\*)?(?:\s*\(код\s*\d+\))?\s*(?::|\.|$)|⚠️\s*\*\*\[[^\]]+\]\*\*\s*:|AGY_ERROR:\s*\{)/;

/**
 * Finds the start index of a genuine block-level execution error marker.
 * Ignores inline mentions inside prose/backticks and fenced code blocks.
 */
function findBlockErrorMarkerIndex(text: string): number {
  const lines = text.split('\n');
  let offset = 0;
  let inFencedBlock = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^```/.test(trimmed)) {
      inFencedBlock = !inFencedBlock;
      offset += line.length + 1;
      continue;
    }

    if (!inFencedBlock && LINE_ERROR_START_RE.test(line)) {
      const prevLineBlank = i === 0 || lines[i - 1].trim() === '';
      if (prevLineBlank) {
        return offset;
      }
    }

    offset += line.length + 1;
  }

  return -1;
}

/**
 * Formats durations such as "1h38m31s", "45m", "2d3h15m", "30s" into clean Russian text.
 */
export function formatDurationRu(raw: string): string | null {
  const input = String(raw || '').trim();
  if (!input) return null;

  const daysMatch = input.match(/(\d+)\s*d/i);
  const hoursMatch = input.match(/(\d+)\s*h/i);
  const minsMatch = input.match(/(\d+)\s*m(?!s)/i);
  const secsMatch = input.match(/(\d+)\s*s/i);

  const days = daysMatch ? Number(daysMatch[1]) : 0;
  const hours = hoursMatch ? Number(hoursMatch[1]) : 0;
  const mins = minsMatch ? Number(minsMatch[1]) : 0;
  const secs = secsMatch ? Number(secsMatch[1]) : 0;

  if (!days && !hours && !mins && !secs) return null;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days} д`);
  if (hours > 0) parts.push(`${hours} ч`);
  if (mins > 0) parts.push(`${mins} мин`);
  if (secs > 0 && parts.length < 2 && days === 0 && hours === 0) {
    parts.push(`${secs} сек`);
  }

  return parts.length > 0 ? parts.slice(0, 2).join(' ') : null;
}

/**
 * Extracts a balanced JSON object starting after "AGY_ERROR:".
 */
function extractAgyErrorJson(text: string): { payload: AgyErrorPayload; prettyJson: string } | null {
  const markerIdx = text.indexOf('AGY_ERROR:');
  if (markerIdx < 0) return null;

  const braceStart = text.indexOf('{', markerIdx);
  if (braceStart < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  let braceEnd = -1;

  for (let i = braceStart; i < text.length; i += 1) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        braceEnd = i;
        break;
      }
    }
  }

  if (braceEnd < 0) return null;

  const rawJson = text.slice(braceStart, braceEnd + 1);
  try {
    const parsed = JSON.parse(rawJson) as AgyErrorPayload;
    if (parsed && typeof parsed === 'object') {
      return {
        payload: parsed,
        prettyJson: JSON.stringify(parsed, null, 2)
      };
    }
  } catch {
    return null;
  }
  return null;
}

function splitLeadingAndError(content: string): { leadingContent: string; rawError: string } {
  const idx = findBlockErrorMarkerIndex(content);
  if (idx < 0) {
    return { leadingContent: '', rawError: content.trim() };
  }
  return {
    leadingContent: content.slice(0, idx).trim(),
    rawError: content.slice(idx).trim()
  };
}

function stripPrefixes(text: string): string {
  return text
    .replace(/^⚠️\s*(?:\*\*)?Ошибка выполнения(?:\*\*)?(?:\s*\(код\s*\d+\))?\s*:?\s*/i, '')
    .replace(/^⚠️\s*\*\*\[[^\]]+\]\*\*\s*:?\s*/i, '')
    .replace(/AGY_ERROR:\s*\{[\s\S]*$/m, '')
    .replace(/^error:\s*/gim, '')
    .trim();
}

function normalizeCompare(str: string): string {
  return str
    .toLowerCase()
    .replace(/resource_exhausted\s*\(code\s*\d+\)\s*:?\s*/gi, '')
    .replace(/[^a-zа-яё0-9]+/gi, ' ')
    .trim();
}

function classifyError(
  combined: string,
  httpCode: number | null,
  apiStatus: string | null
): ExecutionErrorKind {
  const statusUpper = (apiStatus || '').toUpperCase();

  if (
    httpCode === 429 ||
    statusUpper === 'RESOURCE_EXHAUSTED' ||
    /individual quota reached|quota reached|rate.?limit|usage.?limit|limit.?reached|resource_exhausted|too many requests/i.test(
      combined
    )
  ) {
    return 'quota';
  }

  if (
    httpCode === 401 ||
    httpCode === 403 ||
    statusUpper === 'UNAUTHENTICATED' ||
    statusUpper === 'PERMISSION_DENIED' ||
    /account is on hold|claude\.ai\/restricted|account.*suspended|account.*disabled|unauthorized|invalid api key|not logged in|authentication failed/i.test(
      combined
    )
  ) {
    return 'auth';
  }

  if (
    httpCode === 408 ||
    statusUpper === 'DEADLINE_EXCEEDED' ||
    /timed?\s*out|etimedout|econnreset|econnrefused|fetch failed|network error/i.test(combined)
  ) {
    return 'timeout';
  }

  if (
    httpCode === 502 ||
    httpCode === 503 ||
    httpCode === 504 ||
    statusUpper === 'UNAVAILABLE' ||
    /service unavailable|overloaded|high demand|no capacity|bad gateway/i.test(combined)
  ) {
    return 'unavailable';
  }

  return 'execution';
}

/**
 * Parses assistant error messages (including AGY_ERROR JSON, exit codes, and engine errors)
 * into a structured presentation model for ExecutionErrorCard.
 */
export function parseExecutionError(
  content: string,
  status?: Message['status']
): ParsedExecutionError | null {
  const text = String(content || '').trim();
  if (!text) return null;

  const markerIdx = findBlockErrorMarkerIndex(text);
  if (status !== 'error') {
    if (markerIdx < 0) {
      return null;
    }
    const tail = text.slice(markerIdx);
    // Avoid false positives if a normal report cites an error example before markdown sections
    if (/\n#{1,4}\s+/.test(tail)) {
      return null;
    }
  }

  const { leadingContent, rawError } = splitLeadingAndError(text);
  if (!rawError) return null;

  const exitMatch = rawError.match(/Ошибка выполнения\s*\(код\s*(\d+)\)/i);
  const exitCode = exitMatch ? Number(exitMatch[1]) : null;

  const engineMatch = rawError.match(/⚠️\s*\*\*\[([^\]]+)\]\*\*\s*:/);
  const engineLabel = engineMatch ? engineMatch[1].trim() : null;

  const agy = extractAgyErrorJson(rawError);
  const agyPayload = agy?.payload || null;

  const httpCode =
    typeof agyPayload?.error_code === 'number'
      ? agyPayload.error_code
      : (() => {
          const m = rawError.match(/(?:code|HTTP|status)\s*[:=]?\s*(401|403|408|429|500|502|503|504)\b/i);
          return m ? Number(m[1]) : null;
        })();

  const apiStatus = typeof agyPayload?.status === 'string' ? agyPayload.status.trim() : null;
  const errorId = typeof agyPayload?.error_id === 'string' ? agyPayload.error_id.trim() : null;

  const shortError = typeof agyPayload?.short_error === 'string' ? agyPayload.short_error.trim() : '';
  const cleanedBody = stripPrefixes(rawError);
  const combined = `${cleanedBody}\n${shortError}\n${apiStatus || ''}`.trim();

  const resetMatch = combined.match(/(?:resets?\s+in|try\s+again\s+in)\s+([0-9dhms\s]+?)(?:\.|\n|$)/i);
  const resetInRaw = resetMatch ? resetMatch[1].replace(/\s+/g, '') : null;
  const resetInFormatted = resetInRaw ? formatDurationRu(resetInRaw) : null;

  const kind = classifyError(combined, httpCode, apiStatus);
  const retryable =
    typeof agyPayload?.retryable === 'boolean'
      ? agyPayload.retryable
      : kind === 'quota' || kind === 'timeout' || kind === 'unavailable';

  // Build deduplicated rawMessage
  let rawMessage: string | null = cleanedBody || shortError || null;
  if (rawMessage && shortError && normalizeCompare(rawMessage) === normalizeCompare(shortError)) {
    rawMessage = cleanedBody || shortError;
  }

  let title = 'Ошибка выполнения';
  let description = rawMessage || 'Во время выполнения запроса произошла непредвиденная ошибка.';

  if (kind === 'quota') {
    title = 'Лимит запросов исчерпан';
    const isThirdPartyQuota = /third-party quota reached/i.test(combined);
    description = isThirdPartyQuota
      ? 'Достигнута квота на сторонние модели для текущего аккаунта. Переключитесь на модели Gemini или выберите другой аккаунт.'
      : 'Достигнута квота активного аккаунта для выбранной модели. Переключите аккаунт в настройках или выберите другую модель.';
    if (
      rawMessage &&
      /individual quota reached|third-party quota reached|switch to gemini models|please upgrade your subscription|resets in/i.test(
        rawMessage
      )
    ) {
      rawMessage = null;
    }
  } else if (kind === 'auth') {
    const isRestricted = /on hold|restricted|suspended|disabled/i.test(combined);
    title = isRestricted ? 'Доступ к аккаунту ограничен' : 'Ошибка авторизации';
    description = isRestricted
      ? 'Выбранный аккаунт временно ограничен или приостановлен провайдером. Переключите аккаунт или проверьте его статус.'
      : 'Не удалось авторизоваться в движке. Проверьте учётные данные или переключите активный аккаунт.';
  } else if (kind === 'timeout') {
    title = 'Превышено время ожидания';
    description =
      'Провайдер или сеть не ответили вовремя. Повторите запрос через несколько секунд.';
  } else if (kind === 'unavailable') {
    title = 'Сервис временно недоступен';
    description =
      'Сервер модели перегружен или временно недоступен. Повторите попытку чуть позже или выберите другую модель.';
  } else {
    title = engineLabel ? `Ошибка движка ${engineLabel}` : 'Ошибка выполнения';
    if (rawMessage) {
      description = rawMessage;
      rawMessage = null;
    } else {
      description = 'Процесс завершился с ошибкой без подробного описания.';
    }
  }

  return {
    kind,
    title,
    description,
    rawMessage,
    leadingContent,
    resetInFormatted,
    resetInRaw,
    httpCode,
    apiStatus,
    exitCode,
    engineLabel,
    retryable,
    errorId,
    structuredJson: agy?.prettyJson || null,
    rawDetails: rawError
  };
}
