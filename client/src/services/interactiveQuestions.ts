import type { Step } from '../types.ts';

export interface InteractiveOption {
  raw: string;
  cleanText: string;
  number: string | null;
  title: string;
  description: string | null;
  isRecommended: boolean;
  sendValue: string;
}

export interface ExtractedQuestion {
  id: string;
  shortTitle?: string;
  question: string;
  options: InteractiveOption[];
  isMultiSelect: boolean;
  allowCustomInput: boolean;
  source: 'tool' | 'markdown';
}

function stripMarkdown(str: string): string {
  return str
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
}

/**
 * Parses an individual option string into structured display and submission tokens.
 */
export function parseOptionItem(optionStr: string): InteractiveOption {
  const isRecommended = /(?:\(recommended\)|\(рекомендуется\)|\(рекомендую\))/i.test(optionStr);

  let clean = optionStr
    .replace(/\(recommended\)/gi, '')
    .replace(/\(рекомендуется\)/gi, '')
    .replace(/\(рекомендую\)/gi, '')
    .trim();

  // Strip leading list bullet if present: "- ", "* ", "- [ ] "
  clean = clean.replace(/^[-*•]\s+(?:\[[\sx]\]\s*)?/, '').trim();

  // Check if starts with a number or letter like "1. ", "1) ", "a) "
  const numMatch = clean.match(/^(\d+|[a-zа-я])[\.\)]\s*(.+)$/i);
  const number = numMatch ? numMatch[1] : null;
  const contentAfterNum = stripMarkdown(numMatch ? numMatch[2].trim() : clean);

  // Split title and description if separated by " — " or ": " (never inside URLs like https:// or file://)
  let title = contentAfterNum;
  let description: string | null = null;

  const sepMatch = contentAfterNum.match(/^(.+?)(?:\s+—\s+|\s*:\s+)(.+)$/);
  if (
    sepMatch &&
    sepMatch[1].length < 65 &&
    !sepMatch[1].includes('://') &&
    !/(?:https?|file|mailto)$/i.test(sepMatch[1].trim())
  ) {
    title = sepMatch[1].trim();
    description = sepMatch[2].trim();
  }

  let cleanTitle = stripMarkdown(title).replace(/\*\*/g, '').replace(/[\?:.]+$/, '').trim();
  let cleanDescription = description ? stripMarkdown(description).replace(/\*\*/g, '').replace(/[\?:.]+$/, '').trim() : null;

  const sendValue = cleanDescription ? `${cleanTitle} — ${cleanDescription}` : cleanTitle;

  return {
    raw: optionStr,
    cleanText: cleanTitle,
    number,
    title: cleanTitle,
    description: cleanDescription,
    isRecommended,
    sendValue: sendValue.trim()
  };
}

/**
 * Checks whether a line serves as an explicit choice or decision header.
 */
export function isChoiceHeader(line: string): boolean {
  const clean = stripMarkdown(line).replace(/^[#*>\-\s]+/, '').trim();
  if (clean.length > 160) return false;
  if (isReportOrPlanHeader(clean)) return false;
  return /(?:выберите|варианты|вариант\s*:|как поступим|что делаем|что выберем|какой вариант|куда дальше|как продолжить|хотите ли|подтвердите выбор|дальнейшие действия|choose|select|which option|what should we|how should we proceed|next step)/i.test(clean);
}

/**
 * Checks whether a line is a report/changelog/status/implementation-plan heading
 * whose bullets are summary points or sequential steps of ONE plan (NOT mutually exclusive options).
 */
export function isReportOrPlanHeader(line: string): boolean {
  const clean = stripMarkdown(line).replace(/^[#*>\-\d.)\s]+/, '').trim();
  if (!clean) return false;
  // Completion / status report sentences ("Готово — реализовал Вариант Б...") are NEVER choice headers
  // even when they mention a selected variant name in past tense.
  if (
    /^(?:готово|сделано|выполнено|реализовал[аи]?|исправил[аи]?|добавил[аи]?|обновил[аи]?|перен[ёе]с(?:ла|ли)?|убрал[аи]?|закоммитил[аи]?|запушил[аи]?|done|completed|implemented|fixed|updated)(?=\s|[:—–.,!-]|$)/i.test(
      clean
    ) &&
    !clean.includes('?')
  ) {
    return true;
  }
  // Exception: explicit "Варианты" / "Как исправить (варианты)" headers are choice headers, not reports
  if (/(?:варианты|options?|choose|выберите)/i.test(clean)) return false;
  return /^(?:проверк[аи]|что\s+(?:изменено|сделано|реализовано|добавлено|исправлено|проверить|предлагаю|мы\s+можем|можно\s+поправить|осталось|именно)|текущее\s+состояние|изменения|результат|итог|как\s+(?:можно\s+сделать|лучше\s+(?:сделать|реализовать)|это\s+можно\s+реализовать|предлагаю\s+реализовать)|если\s+(?:хотите|хочешь|да[её]шь|добавить)|осталось\s+только|по\s+коду\s+предлагаю|summary|changes|verification|what\s+changed)/i.test(clean);
}

/**
 * Checks whether a trailing question genuinely asks the user to pick ONE option
 * from the immediately preceding list (rather than a Yes/No confirmation or its own "A или B").
 */
function isSelectionQuestion(line: string): boolean {
  const clean = stripMarkdown(line).trim();
  if (!clean) return false;
  if (/(?:какой\s+(?:из\s+)?вариант|какой\s+вариант|какой\s+из\s+них|какое\s+направление|какой\s+подход|какой\s+способ|с\s+каким\s+именно|какую\s+из|какие\s+из|выберите\s+вариант|выберем\s+вариант|что\s+выбираем|что\s+выберем|which\s+option|which\s+one|which\s+approach)/i.test(clean)) {
    return true;
  }
  if (/\(\s*1\s*[,–—-]\s*2/.test(clean)) {
    return true;
  }
  return false;
}

/**
 * Strips quoted examples («...», "...", `...`) so quoted questions inside
 * changelog/documentation bullets never false-trigger the Question Wizard.
 */
function stripQuotedExamples(str: string): string {
  return str
    .replace(/`[^`]*`/g, '')
    .replace(/«[^»]*»/g, '')
    .replace(/"[^"]*"/g, '')
    .replace(/'[^']*'/g, '');
}

/**
 * Checks whether a line looks like a real user-prompting questions section header
 * (and NOT a changelog/report heading like "Улучшен визуальный проход по вопросам").
 */
export function isQuestionSectionHeader(line: string): boolean {
  const clean = stripMarkdown(line).replace(/^[#*>\-\d.)\s]+/, '').trim();
  if (!clean || clean.length > 160) return false;
  // Reject report / changelog / past-tense summary headings
  if (/(?:улучшен|реализован|добавлен|исправлен|обновл[её]н|убран|скрыт|исправлена|добавлена|выполнено|что сделано|почему раньше)/i.test(clean)) {
    return false;
  }
  return /(?:вопросы\s+(?:для|к|перед|на)|уточни|уточнения|согласован|ответь\s+на|нужно\s+(?:решить|уточнить|согласовать)|перед\s+стартом|questions|clarif|please\s+(?:specify|confirm))/i.test(clean);
}

/**
 * Checks whether a list item is genuinely an interrogative question directed at the user
 * (NOT a statement containing a quoted example with '?').
 */
export function isItemAQuestion(text: string): boolean {
  const withoutQuotes = stripQuotedExamples(stripMarkdown(text))
    .replace(/\([^)]*\)\s*$/, '') // ignore trailing parenthetical side note after '?'
    .trim();
  if (!withoutQuotes) return false;
  // Strong signal: sentence genuinely ends with '?' outside of quotes
  if (withoutQuotes.endsWith('?')) return true;
  // Or contains an unquoted '?' followed only by a short parenthetical/clarification
  const qIdx = withoutQuotes.lastIndexOf('?');
  if (qIdx >= 6 && withoutQuotes.length - qIdx <= 45) return true;
  return false;
}

/**
 * Checks whether a list item looks like a file path or terminal command rather than a choice/question.
 */
export function isPathOrCommand(text: string): boolean {
  const clean = text.replace(/[`*]/g, '').trim();
  if (/^[\w\-\.\/]+\.(?:ts|tsx|js|jsx|json|md|py|css|html|yml|yaml|sql|sh)$/i.test(clean)) return true;
  if (/^(?:npm|pnpm|yarn|docker|docker-compose|git|cd|cat|ls|rm|mkdir|curl|bash|node)\s+/i.test(clean)) return true;
  return false;
}

/**
 * Splits a string by a top-level delimiter (ignoring occurrences inside parentheses).
 */
function splitOutsideParens(text: string, delimiterRegex: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let lastIdx = 0;
  const globalRe = new RegExp(
    delimiterRegex.source,
    delimiterRegex.flags.includes('g') ? delimiterRegex.flags : delimiterRegex.flags + 'g'
  );

  const depths = new Int32Array(text.length);
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    depths[i] = depth;
    if (text[i] === ')' && depth > 0) depth--;
  }

  let match: RegExpExecArray | null;
  while ((match = globalRe.exec(text)) !== null) {
    if (depths[match.index] === 0) {
      parts.push(text.slice(lastIdx, match.index).trim());
      lastIdx = match.index + match[0].length;
    }
  }
  parts.push(text.slice(lastIdx).trim());
  return parts.filter(Boolean);
}

function findFirstTopLevelComma(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && depth > 0) depth--;
    else if (text[i] === ',' && depth === 0) return i;
  }
  return -1;
}

/**
 * Finds named option definitions earlier in the message:
 * - "- **Вариант А (описание):** ..."
 * - "### Вариант 1. Название..."
 * - "## Вариант 2 — Название..."
 * - "**Вариант 3. Название...**"
 * - "### Option 1: ..."
 */
function findNamedVariantDefinitions(fullContent: string): InteractiveOption[] {
  const found: InteractiveOption[] = [];
  const seen = new Set<string>();
  const lines = fullContent.split('\n');
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Strip leading markdown heading markers (#, ##, ###), bullet markers (-, *, •), or numbered list markers (1., 2))
    const unprefixed = trimmed
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[-*•]\s+/, '')
      .replace(/^\d+[\.\)]\s+/, '')
      .trim();

    // Strip markdown bold/code formatting so both "**Вариант 1. ...**" and "Вариант 1. ..." match uniformly
    const plain = stripMarkdown(unprefixed);

    const m = plain.match(/^((?:Вариант|Option)\s+[А-ЯA-Z0-9]+)(?:\s*\(([^)]+)\))?(?:\s*[:.\—–-]\s*(.*))?$/i);
    if (!m) continue;

    const title = m[1].trim();
    const parenDesc = (m[2] || '').trim();
    const tailDesc = (m[3] || '').trim();
    // Avoid false positives on ordinary prose sentences mentioning "Вариант 1" without heading/list framing
    const looksLikeHeadingOrBold =
      /^#{1,6}\s+/.test(trimmed) ||
      /^[-*•]\s+\*\*/.test(trimmed) ||
      /^\d+[\.\)]\s+\*\*/.test(trimmed) ||
      /^\*\*/.test(unprefixed);
    if (!looksLikeHeadingOrBold) continue;

    const isRecommended = /рекомендуется|рекомендую|recommended/i.test(trimmed);
    const parenIsOnlyRec = /^(?:рекомендуется|рекомендую|recommended)$/i.test(parenDesc);
    const rawDesc = (parenIsOnlyRec ? tailDesc : parenDesc || tailDesc) || '';
    const desc = rawDesc ? rawDesc.replace(/[.:\s]+$/, '').trim() : null;
    const key = title.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      found.push({
        raw: trimmed,
        cleanText: title,
        number: null,
        title,
        description: desc,
        isRecommended,
        sendValue: desc ? `${title} — ${desc}` : title
      });
    }
  }
  return found;
}

/**
 * Smartly infers clickable options from a natural-language question item
 * when no explicit sub-options were provided.
 */
function inferOptionsFromQuestionText(
  questionBody: string,
  fullRawText = '',
  fullMessageContent = ''
): {
  options: InteractiveOption[];
  isMultiSelect: boolean;
} {
  const cleaned = stripMarkdown(questionBody)
    .replace(/\*\([^)]*\)\*/g, '')
    .replace(/\([^)]*в любом случае[^)]*\)/gi, '')
    .trim();
  const fullCleaned = stripMarkdown(fullRawText || questionBody).trim();

  // Case 0: Question references "Вариант А или Б" / "А или Б" defined earlier in the message!
  if (
    fullMessageContent &&
    /(?:какой\s+вариант|вариант\w*\s+[аa]\s+или\s+[бb]|[«"]?[аa][»"]?\s+или\s+[«"]?[бb][»"]?)/i.test(fullCleaned)
  ) {
    const namedVariants = findNamedVariantDefinitions(fullMessageContent);
    if (namedVariants.length >= 2) {
      return { options: namedVariants, isMultiSelect: false };
    }
  }

  // Case 1: "Какие из ... (например: A, B, C, D)?" -> multi-select from parenthetical list
  const exampleListMatch = fullCleaned.match(/\((?:например|включая|e\.g\.|for example)[\s:]+([^)]+)\)/i);
  if (
    exampleListMatch &&
    /(?:какие|выбери|выберем|включим|бер[её]м|нужны|which|what features)/i.test(fullCleaned)
  ) {
    const rawItems = exampleListMatch[1]
      .split(/,|;/)
      .map((s) => s.trim().replace(/^и\s+/i, '').replace(/\.$/, ''))
      .filter((s) => s.length >= 3 && s.length <= 75);
    if (rawItems.length >= 2) {
      const opts = [
        parseOptionItem('Всё перечисленное'),
        ...rawItems.map((item) => parseOptionItem(item.charAt(0).toUpperCase() + item.slice(1)))
      ];
      return { options: opts, isMultiSelect: true };
    }
  }

  // Case 2: Binary / multi alternative separated by top-level " или " / " or "
  const mainSentence = cleaned.split('?')[0].trim();
  const orParts = splitOutsideParens(mainSentence, /\s+(?:или|or)\s+/i);
  if (orParts.length >= 2 && orParts.length <= 3) {
    const formattedParts = orParts.map((part, idx) => {
      let p = part.trim();
      if (idx === 0) {
        // Trim framing prefix before ":" like "Какой вариант вам удобнее: сделать через ..."
        const colonIdx = p.indexOf(':');
        if (colonIdx > 5 && colonIdx < p.length - 8) {
          p = p.slice(colonIdx + 1).trim();
        }
        // Trim framing prefix before " — " like "Какой вариант делаем — А"
        const dashMatch = p.match(/^.+?\s+[—–-]\s+(.+)$/);
        if (dashMatch && dashMatch[1].trim().length >= 1) {
          p = dashMatch[1].trim();
        }
        // Only trim leading condition clause at a TOP-LEVEL comma (never inside parentheses!)
        const commaIdx = findFirstTopLevelComma(p);
        if (commaIdx > 10 && commaIdx < p.length - 12) {
          const afterComma = p.slice(commaIdx + 1).trim();
          if (afterComma.length >= 8) {
            p = afterComma;
          }
        }
        p = p.replace(/^(?:должны ли они|нужно ли|стоит ли|хотите ли|разрешить|выбрать|использовать)\s+/i, '');
      }
      p = p.replace(/^[«"'–—-]+|[»"'.,;:!?]+$/g, '').trim();
      if (p.length > 0) {
        p = p.charAt(0).toUpperCase() + p.slice(1);
      }
      return p;
    });

    if (formattedParts.every((p) => p.length >= 1 && p.length <= 140)) {
      return {
        options: formattedParts.map((p) => parseOptionItem(p)),
        isMultiSelect: false
      };
    }
  }

  // Case 3: Parenthetical choice list like "формат (настенный, настольный) нужен календарь?"
  // Only trigger when the question asks for a choice/format (NOT a Yes/No question with explanatory parentheses!)
  const isYesNoPhrasing =
    /(?:верно\s+ли|нужно\s+ли|стоит\s+ли|хотите\s+ли|хочешь|можно\s+ли|должн\w*\s+ли|делаем|сделаем|делать|переделать|переделаем|переделываем|приступаем|приступать|приступим|начинаем|начинать|начн[её]м|продолжаем|продолжить|продолжим|переходим|перейд[её]м|запускаем|запускать|запустить|запустим|завершить|завершать|применить|применять|применяем|применим|обновить|обновлять|обновляем|обновим|исправить|исправим|поправить|поправим|внести|вносим|зафиксиру\w*|выкатыва\w*|выкатить|закоммит\w*|оставить|оставим|добавить|добавляем|добавим|включить|подключить|подтвердить|согласн|убрать|убираем|убер[её]м|удалить|удалим|внедрить|внедрим|перезапустить|перезапустим|задеплоить|сохранить|сохраним|проверить|проверим|подходит|готов[аы]?|погнали|дальше\s*[—–-]|is\s+it|should\s+we|shall\s+we|do\s+you\s+want|would\s+you\s+like|go\s+ahead|proceed)/i.test(mainSentence);

  const parenChoicesMatch = mainSentence.match(/\(([^()]{4,80})\)/);
  if (
    parenChoicesMatch &&
    !isYesNoPhrasing &&
    /(?:какой|какая|какие|какую|формат|вариант|стиль|тип|режим|which|what\s+(?:format|type|style|mode))/i.test(mainSentence)
  ) {
    const rawChoices = parenChoicesMatch[1]
      .split(/,|\/|;|\s+или\s+/i)
      .map((s) => s.trim().replace(/^(?:например|и)[:\s]+/i, ''))
      .filter((s) => s.length >= 2 && s.length <= 45);
    if (rawChoices.length >= 2 && rawChoices.length <= 5) {
      return {
        options: rawChoices.map((c) => parseOptionItem(c.charAt(0).toUpperCase() + c.slice(1))),
        isMultiSelect: false
      };
    }
  }

  // Case 4: Yes / No question (only when phrasing actually invites Yes/No, NOT open-ended "на какой год?" / "с какого этапа?")
  const isOpenEnded = /(?:^|[,—–:]\s*)(?:на\s+какой|с\s+какого|какой|какая|какие|какую|каким|сколько|где|когда|куда|почему|зачем|как\s+назвать|кто|что\s+именно|what|which|when|where|how\s+many|who|why)(?=[\s,?]|$)/i.test(mainSentence);
  if (!isOpenEnded && isYesNoPhrasing) {
    return {
      options: [parseOptionItem('Да'), parseOptionItem('Нет')],
      isMultiSelect: false
    };
  }

  return { options: [], isMultiSelect: false };
}

/**
 * Extracts structured questions from a Markdown message containing a numbered/bulleted
 * list of questions (e.g. "Вопросы для согласования: 1. ...? 2. ...?").
 */
function extractMarkdownQuestionWizard(content: string): ExtractedQuestion[] {
  const rawLines = content.trim().split('\n');

  interface ParsedQItem {
    num: string | null;
    rawText: string;
    subOptions: string[];
  }

  // Scan from bottom, allowing up to 3 trailing closing sentences (like "Как только согласуем...")
  let endIdx = rawLines.length - 1;
  let skippedNonList = 0;
  while (endIdx >= 0) {
    const line = rawLines[endIdx].trim();
    if (!line) {
      endIdx--;
      continue;
    }
    const isListLine = /^(\d+)[\.\)]\s+.+$/.test(line) || /^[\-\*•]\s+.+$/.test(line);
    if (isListLine) break;
    skippedNonList++;
    if (skippedNonList > 3) return [];
    endIdx--;
  }

  if (endIdx < 0) return [];

  const blockLines: { indent: number; raw: string; trimmed: string }[] = [];
  let headerLine = '';

  for (let i = endIdx; i >= 0; i--) {
    const raw = rawLines[i];
    const trimmed = raw.trim();
    if (!trimmed) {
      if (blockLines.length > 0) continue;
      continue;
    }
    const indent = raw.length - raw.trimStart().length;
    const isNumbered = /^(\d+)[\.\)]\s+(.+)$/.test(trimmed);
    const isBullet = /^[\-\*•]\s+(?:\[[\sx]\]\s*)?(.+)$/.test(trimmed);

    if (isNumbered || isBullet) {
      blockLines.unshift({ indent, raw, trimmed });
    } else {
      headerLine = trimmed;
      break;
    }
  }

  if (blockLines.length < 2) return [];

  const hasNumbered = blockLines.some((l) => /^\d+[\.\)]\s+/.test(l.trimmed));
  const items: ParsedQItem[] = [];

  for (const bl of blockLines) {
    const numMatch = bl.trimmed.match(/^(\d+)[\.\)]\s+(.+)$/);
    const bulletMatch = bl.trimmed.match(/^[\-\*•]\s+(?:\[[\sx]\]\s*)?(.+)$/);

    if (hasNumbered && bulletMatch && items.length > 0 && bl.indent >= 2) {
      items[items.length - 1].subOptions.push(bulletMatch[1].trim());
    } else if (numMatch) {
      items.push({ num: numMatch[1], rawText: numMatch[2].trim(), subOptions: [] });
    } else if (bulletMatch && !hasNumbered) {
      items.push({ num: null, rawText: bulletMatch[1].trim(), subOptions: [] });
    }
  }

  if (items.length < 2 || items.length > 12) return [];
  if (items.some((it) => isPathOrCommand(it.rawText))) return [];

  const questionItems = items.filter((it) => isItemAQuestion(it.rawText));
  const questionCount = questionItems.length;
  const hasQHeader = isQuestionSectionHeader(headerLine);

  // Strict threshold: at least 2 real questions (and >= 75% of the list), or explicit question header with >= 60% real questions
  const isQuestionList =
    (questionCount >= 2 && questionCount >= Math.ceil(items.length * 0.75)) ||
    (hasQHeader && questionCount >= 2 && questionCount >= Math.ceil(items.length * 0.6));

  if (!isQuestionList) return [];

  // Only include actual questions (never sweep unrelated changelog bullets into the wizard)
  return questionItems.map((it, idx) => {
    let shortTitle: string | undefined;
    let body = it.rawText;

    const boldTitleMatch = it.rawText.match(/^\*\*([^*]{2,70})\*\*[:\—\-]?\s*(.+)$/);
    if (boldTitleMatch) {
      shortTitle = stripMarkdown(boldTitleMatch[1]).replace(/[:\—\-]+$/, '').trim();
      body = boldTitleMatch[2].trim();
    } else {
      const colonMatch = it.rawText.match(/^([^:?]{3,55}):\s+(.+)$/);
      if (colonMatch) {
        shortTitle = stripMarkdown(colonMatch[1]).trim();
        body = colonMatch[2].trim();
      }
    }

    const cleanBody = stripMarkdown(body);

    let options: InteractiveOption[] = [];
    let isMultiSelect = false;

    if (it.subOptions.length >= 2) {
      options = it.subOptions.map((s) => parseOptionItem(s)).filter((o) => o.title.length > 0);
    } else {
      const inferred = inferOptionsFromQuestionText(body, it.rawText, content);
      options = inferred.options;
      isMultiSelect = inferred.isMultiSelect;
    }

    return {
      id: `md-q-${idx + 1}`,
      shortTitle,
      question: cleanBody,
      options,
      isMultiSelect,
      allowCustomInput: true,
      source: 'markdown' as const
    };
  });
}

/**
 * Splits a plain-text paragraph into sentences while respecting quotes/backticks
 * and NEVER splitting on dots inside domains/URLs/filenames (e.g. qa.vagclub21.ru).
 */
function splitSentencesPreservingQuotes(plainText: string): { text: string; endsWithUnquotedQuestion: boolean }[] {
  const sentences: { text: string; endsWithUnquotedQuestion: boolean }[] = [];
  let inBacktick = false;
  let inDoubleQuote = false;
  let guillemetDepth = 0;
  let start = 0;

  for (let i = 0; i < plainText.length; i++) {
    const ch = plainText[i];
    if (ch === '`') {
      inBacktick = !inBacktick;
      continue;
    }
    if (inBacktick) continue;
    if (ch === '«') {
      guillemetDepth++;
      continue;
    }
    if (ch === '»' && guillemetDepth > 0) {
      guillemetDepth--;
      continue;
    }
    if (ch === '"') {
      inDoubleQuote = !inDoubleQuote;
      continue;
    }

    const inQuotes = inDoubleQuote || guillemetDepth > 0;
    if (inQuotes) continue;

    const next = plainText[i + 1] || '';
    const isEndOrSpace = next === '' || /\s/.test(next) || (next === ')' && (!plainText[i + 2] || /\s/.test(plainText[i + 2])));

    if (ch === '?' && isEndOrSpace) {
      const endPos = next === ')' ? i + 2 : i + 1;
      const seg = plainText.slice(start, endPos).trim();
      if (seg) sentences.push({ text: seg, endsWithUnquotedQuestion: true });
      start = endPos;
      if (next === ')') i++;
    } else if ((ch === '.' || ch === '!') && (next === '' || /\s/.test(next))) {
      // Avoid splitting on common abbreviations like "п. 4" or "т.д." or single-letter initials
      const prev2 = plainText.slice(Math.max(0, i - 2), i);
      if (ch === '.' && /(?:^|\s)[а-яa-z]$/i.test(prev2)) continue;
      const seg = plainText.slice(start, i + 1).trim();
      if (seg) sentences.push({ text: seg, endsWithUnquotedQuestion: false });
      start = i + 1;
    }
  }

  const tail = plainText.slice(start).trim();
  if (tail) {
    sentences.push({ text: tail, endsWithUnquotedQuestion: false });
  }
  return sentences;
}

/**
 * Extracts standalone trailing question(s) from the final paragraph of an assistant message
 * (e.g. "Какой вариант делаем — А или Б?" or "Какой вариант вам удобнее...? И на какой год...?").
 */
function extractTrailingParagraphQuestions(content: string): ExtractedQuestion[] {
  // Ignore code fences at the end
  const withoutTrailingFences = content.trim();
  if (withoutTrailingFences.endsWith('```')) return [];

  // Split into non-empty paragraphs separated by blank lines
  const paragraphs = withoutTrailingFences
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (paragraphs.length === 0) return [];

  const lastPara = paragraphs[paragraphs.length - 1];
  // Skip headings, code blocks, tables, or bullet/numbered report lists
  if (/^(?:#{1,6}\s|```|\||[-*•]\s|\d+[.)]\s)/.test(lastPara)) return [];

  // Join soft line breaks inside last paragraph
  const joined = lastPara.replace(/\n+/g, ' ').trim();
  const plainJoined = stripMarkdown(joined);
  const unquotedJoined = stripQuotedExamples(plainJoined);
  if (!unquotedJoined.includes('?')) return [];

  // Split into sentences preserving quotes & domains (never breaks on qa.vagclub21.ru or deletes «...»)
  const sentences = splitSentencesPreservingQuotes(plainJoined);
  const questionMatches = sentences
    .filter((s) => s.endsWithUnquotedQuestion)
    .map((s) => s.text.replace(/^\(\s*/, '').replace(/\s*\)$/, '').trim())
    .filter((q) => {
      if (q.length < 6 || q.length > 320) return false;
      if (/https?:\/\/\S*\?/.test(q) || /\/api\/\S*\?/.test(q)) return false;
      return true;
    });

  if (questionMatches.length === 0 || questionMatches.length > 5) return [];

  // Ensure the last question is genuinely at the tail of the message (not followed by a long explanation answering it)
  const lastQIdx = unquotedJoined.lastIndexOf('?');
  const tailAfterLastQ = unquotedJoined.slice(lastQIdx + 1).trim();
  if (tailAfterLastQ.length > 140) return [];

  return questionMatches.map((qText, idx) => {
    const inferred = inferOptionsFromQuestionText(qText, qText, content);
    return {
      id: `md-tail-q-${idx + 1}`,
      question: qText,
      options: inferred.options,
      isMultiSelect: inferred.isMultiSelect,
      allowCustomInput: true,
      source: 'markdown' as const
    };
  });
}

/**
 * Extracts interactive questions either from tool executions (e.g. `ask_question`),
 * from Markdown multi-question lists (Claude-style wizard),
 * from Markdown choice blocks, or from standalone trailing question(s) at the end of a message.
 */
export function extractInteractiveQuestions(
  content: string,
  steps?: Step[]
): ExtractedQuestion[] {
  // 1. Tool-based question (highest priority and most explicit)
  if (steps && steps.length > 0) {
    for (const step of steps) {
      const toolName = step.toolName || (step as any).tool_name;
      const params = step.toolParams || (step as any).tool_params;
      if (toolName === 'ask_question' && params) {
        if (Array.isArray(params.questions) && params.questions.length > 0) {
          return params.questions.map((q: any, idx: number) => ({
            id: `tool-${step.id || idx}-${idx}`,
            question: q.question || 'Выберите вариант ответа:',
            options: (q.options || [])
              .map((o: any) => parseOptionItem(String(o)))
              .filter((o: InteractiveOption) => o.title.length > 0),
            isMultiSelect: !!q.is_multi_select,
            allowCustomInput: true,
            source: 'tool' as const
          }));
        }
        if (Array.isArray(params.options) && params.options.length > 0) {
          return [{
            id: `tool-${step.id || '0'}`,
            question: params.question || 'Выберите вариант ответа:',
            options: params.options
              .map((o: any) => parseOptionItem(String(o)))
              .filter((o: InteractiveOption) => o.title.length > 0),
            isMultiSelect: !!params.is_multi_select,
            allowCustomInput: true,
            source: 'tool' as const
          }];
        }
      }
    }
  }

  if (!content || typeof content !== 'string') return [];

  // 2. Markdown multi-question wizard (e.g. numbered 1..N questions to confirm)
  const wizardQuestions = extractMarkdownQuestionWizard(content);
  if (wizardQuestions.length > 0) {
    return wizardQuestions;
  }

  // 3. Classic Markdown single choice block (explicit decision header + non-question options)
  const lines = content.trim().split('\n');
  const rawListItems: { num: string | null; rawText: string; fullLine: string; indent: number }[] = [];
  let questionHeader = '';
  let rawHeaderAboveList = '';
  let trailingQuestionLine = '';
  let inList = false;
  let trailingNonListLines = 0;

  for (let i = lines.length - 1; i >= 0; i--) {
    const rawLine = lines[i];
    const line = rawLine.trim();
    if (!line) {
      if (inList) continue;
      continue;
    }

    const indent = (rawLine.match(/^(\s*)/)?.[1] || '').length;
    const numMatch = line.match(/^(\d+)[\.\)]\s+(.+)$/);
    const bulletMatch = line.match(/^[\-\*•]\s+(?:\[[\sx]\]\s*)?(.+)$/);

    if (numMatch || bulletMatch) {
      const text = numMatch ? numMatch[2].trim() : bulletMatch![1].trim();
      const num = numMatch ? numMatch[1] : null;
      rawListItems.unshift({ num, rawText: text, fullLine: line, indent });
      inList = true;
    } else if (!inList) {
      // Never jump over a section heading, horizontal rule, or long prose block to grab an unrelated earlier list
      if (/^(?:#{1,6}\s|---+|\*\*\*+|```)/.test(line)) {
        break;
      }
      trailingNonListLines++;
      if (trailingNonListLines > 2) {
        break;
      }
      if (isItemAQuestion(line) && !trailingQuestionLine) {
        trailingQuestionLine = stripMarkdown(line).replace(/^[#*>\-\s]+/, '').trim();
      }
    } else if (inList) {
      rawHeaderAboveList = line;
      if (isChoiceHeader(line)) {
        questionHeader = stripMarkdown(line).replace(/^[#*>\-\s]+/, '').trim();
      }
      break;
    }
  }

  // Group nested sub-bullets as informative descriptions under their parent top-level option
  const minIndent = rawListItems.length > 0 ? Math.min(...rawListItems.map((it) => it.indent)) : 0;
  const listItems: { num: string | null; rawText: string; fullLine: string; subNotes: string[] }[] = [];
  for (const item of rawListItems) {
    if (item.indent === minIndent) {
      listItems.push({ num: item.num, rawText: item.rawText, fullLine: item.fullLine, subNotes: [] });
    } else if (listItems.length > 0) {
      const note = stripMarkdown(item.rawText).replace(/[\s]+/g, ' ').trim();
      if (note) {
        listItems[listItems.length - 1].subNotes.push(note);
      }
    }
  }

  const headerIsSingleVariant =
    Boolean(rawHeaderAboveList) &&
    /^(?:#{1,6}\s+)?(?:\*\*)?(?:Вариант|Option)\s+[А-ЯA-Z0-9]+(?:\b|[\s:.\—–(-])/i.test(
      stripMarkdown(rawHeaderAboveList).trim()
    );
  const headerIsReport = Boolean(rawHeaderAboveList) && isReportOrPlanHeader(rawHeaderAboveList);
  const trailingAsksSelection = Boolean(trailingQuestionLine) && isSelectionQuestion(trailingQuestionLine);
  const trailingHasMultipleQuestions =
    trailingQuestionLine ? (stripQuotedExamples(trailingQuestionLine).match(/\?/g) || []).length >= 2 : false;
  const trailingIsIndependentChoice =
    Boolean(trailingQuestionLine) &&
    !trailingAsksSelection &&
    /\s+(?:или|or)\s+/i.test(stripQuotedExamples(trailingQuestionLine));

  const allowChoiceBlock =
    !headerIsReport &&
    !headerIsSingleVariant &&
    !trailingIsIndependentChoice &&
    ((Boolean(questionHeader) && !trailingHasMultipleQuestions) ||
      (trailingAsksSelection && !trailingHasMultipleQuestions));

  // If the list immediately above is just properties/pros/cons of ONE variant ("### Вариант 2: ...")
  // or no valid top-level choice list was found, extract the named variant headings ("### Вариант 1", "### Вариант 2", ...)
  if (trailingAsksSelection && !trailingHasMultipleQuestions && (headerIsSingleVariant || !allowChoiceBlock || listItems.length < 2)) {
    const namedVariants = findNamedVariantDefinitions(content);
    if (namedVariants.length >= 2) {
      return [{
        id: 'md-question',
        question: trailingQuestionLine,
        options: namedVariants,
        isMultiSelect: false,
        allowCustomInput: true,
        source: 'markdown' as const
      }];
    }
  }

  if (allowChoiceBlock && listItems.length >= 2 && listItems.length <= 6) {
    if (!listItems.some((item) => isItemAQuestion(item.rawText)) && !listItems.some((item) => isPathOrCommand(item.rawText))) {
      const options = listItems
        .map((item) => {
          const optionStr = item.num ? `${item.num}. ${item.rawText}` : item.rawText;
          const parsed = parseOptionItem(optionStr);
          if (item.subNotes.length > 0) {
            const subSummary = item.subNotes.join(' ');
            const combinedDesc = parsed.description
              ? `${parsed.description}. ${subSummary}`
              : subSummary;
            parsed.description =
              combinedDesc.length > 210 ? `${combinedDesc.slice(0, 207).trim()}…` : combinedDesc;
          }
          return parsed;
        })
        .filter((o) => o.title.length > 0);

      if (options.length >= 2) {
        return [{
          id: 'md-question',
          question: trailingQuestionLine || questionHeader,
          options,
          isMultiSelect: false,
          allowCustomInput: true,
          source: 'markdown' as const
        }];
      }
    }
  }

  // 4. Standalone trailing question(s) in the last paragraph (e.g. "Какой вариант делаем — А или Б?" or multi-question paragraph)
  const trailingQuestions = extractTrailingParagraphQuestions(content);
  if (trailingQuestions.length > 0) {
    return trailingQuestions;
  }

  return [];
}

export interface StructuredAnswerItem {
  number: number;
  question: string;
  answer: string;
}

export interface ParsedStructuredAnswers {
  items: StructuredAnswerItem[];
  extraComment: string | null;
}

/**
 * Formats wizard / quick-tab answers into a clean, agent-readable Q&A payload
 * that MessageCard renders as a structured "Question -> Bold Answer" card.
 */
export function formatStructuredAnswers(
  items: StructuredAnswerItem[],
  extraComment?: string
): string {
  const blocks = items
    .filter((item) => item.answer.trim().length > 0)
    .map((item) => {
      const qClean = item.question.replace(/\s+/g, ' ').trim();
      const aClean = item.answer.trim();
      return `${item.number}. ${qClean}\nОтвет: ${aClean}`;
    });

  const comment = (extraComment || '').trim();
  if (comment) {
    blocks.push(`Дополнительно: ${comment}`);
  }

  return blocks.join('\n\n').trim();
}

/**
 * Parses a structured Q&A user message produced by formatStructuredAnswers.
 * Returns null for ordinary free-form user prompts.
 */
export function parseStructuredAnswers(content: string): ParsedStructuredAnswers | null {
  if (!content || typeof content !== 'string') return null;
  const trimmed = content.trim();
  if (!trimmed.includes('\nОтвет:')) return null;

  const blocks = trimmed.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  if (blocks.length === 0) return null;

  const items: StructuredAnswerItem[] = [];
  let extraComment: string | null = null;

  for (const block of blocks) {
    const extraMatch = block.match(/^Дополнительно:\s*([\s\S]+)$/);
    if (extraMatch && items.length > 0) {
      extraComment = extraMatch[1].trim();
      continue;
    }

    const qaMatch = block.match(/^(\d+)\.\s+([^\n]+)\nОтвет:\s*([\s\S]+)$/);
    if (!qaMatch) {
      return null;
    }

    items.push({
      number: Number(qaMatch[1]),
      question: qaMatch[2].trim(),
      answer: qaMatch[3].trim()
    });
  }

  if (items.length === 0) return null;
  return { items, extraComment };
}
