export interface QuotedSnippet {
  id: string;
  text: string;
  author: 'Агент' | 'Вы';
  messageId?: string;
  comment?: string;
}

export interface ParsedMessageQuote {
  author: string;
  text: string;
  comment?: string;
}

/**
 * Нормализует выделенный фрагмент для цитаты: убирает лишние пустые края и ограничивает длину.
 */
export function normalizeQuoteText(raw: string, maxLen = 900): string {
  const cleaned = raw
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen).trimEnd()}…`;
}

/**
 * Форматирует 1..N цитат (с необязательным персональным комментарием к каждой) + общий текст
 * в единый markdown-промпт, понятный любой LLM и красиво отображаемый в MessageCard.
 */
export function formatQuotedPrompt(quotes: QuotedSnippet[], userText: string): string {
  const validQuotes = quotes
    .map((q) => ({
      ...q,
      text: normalizeQuoteText(q.text),
      comment: (q.comment || '').replace(/\r\n/g, '\n').trim(),
    }))
    .filter((q) => q.text.length > 0);

  if (validQuotes.length === 0) return userText;

  const quoteBlocks = validQuotes.map((q) => {
    const lines = q.text.split('\n').map((line) => (line.trim() ? `> ${line}` : '>'));
    const base = `> **Цитата (${q.author}):**\n${lines.join('\n')}`;
    if (q.comment) {
      return `${base}\nКомментарий: ${q.comment}`;
    }
    return base;
  });

  const body = userText.trim();
  return body ? `${quoteBlocks.join('\n\n')}\n\n${body}` : quoteBlocks.join('\n\n');
}

/**
 * Извлекает ведущие блоки `> **Цитата (...):**` (и привязанные к ним строки `Комментарий: ...`)
 * из сообщения пользователя для рендера связанными карточками в истории чата.
 */
export function parseQuotedUserMessage(rawText: string): {
  quotes: ParsedMessageQuote[];
  body: string;
} {
  if (!rawText || !rawText.trimStart().startsWith('> **Цитата (')) {
    return { quotes: [], body: rawText };
  }

  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const quotes: ParsedMessageQuote[] = [];
  let i = 0;

  while (i < lines.length) {
    while (i < lines.length && lines[i].trim() === '') {
      i += 1;
    }
    if (i >= lines.length) break;

    const headerMatch = lines[i].match(/^>\s*\*\*Цитата \(([^)]+)\):\*\*\s*$/);
    if (!headerMatch) break;

    const author = headerMatch[1].trim();
    i += 1;
    const contentLines: string[] = [];
    while (i < lines.length && lines[i].startsWith('>')) {
      contentLines.push(lines[i].replace(/^>\s?/, ''));
      i += 1;
    }

    // Необязательный персональный комментарий сразу после блока цитаты
    let comment: string | undefined;
    if (i < lines.length && /^Комментарий:\s*/.test(lines[i])) {
      const commentLines = [lines[i].replace(/^Комментарий:\s*/, '')];
      i += 1;
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !/^>\s*\*\*Цитата \(([^)]+)\):\*\*\s*$/.test(lines[i])
      ) {
        commentLines.push(lines[i]);
        i += 1;
      }
      const joined = commentLines.join('\n').trim();
      if (joined) comment = joined;
    }

    const text = contentLines.join('\n').trim();
    if (text) {
      quotes.push({ author, text, comment });
    }
  }

  while (i < lines.length && lines[i].trim() === '') {
    i += 1;
  }

  const body = lines.slice(i).join('\n');
  return { quotes, body };
}
