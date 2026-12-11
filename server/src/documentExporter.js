import PptxGenJS from 'pptxgenjs';
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  Table,
  TableRow,
  TableCell,
  WidthType,
  BorderStyle,
  AlignmentType
} from 'docx';
import * as XLSX from 'xlsx';

const SLIDE_THEMES = {
  indigo: {
    bg: 'F8FAFC',
    titleBg: '1E1B4B',
    titleText: 'FFFFFF',
    titleSub: 'C7D2FE',
    heading: '1E1B4B',
    body: '334155',
    accent: '4F46E5',
    cardBg: 'FFFFFF',
    muted: '64748B'
  },
  emerald: {
    bg: 'F8FAF9',
    titleBg: '064E3B',
    titleText: 'FFFFFF',
    titleSub: 'A7F3D0',
    heading: '064E3B',
    body: '1F2937',
    accent: '059669',
    cardBg: 'FFFFFF',
    muted: '6B7280'
  },
  slate: {
    bg: 'FFFFFF',
    titleBg: '0F172A',
    titleText: 'F8FAFC',
    titleSub: 'CBD5E1',
    heading: '0F172A',
    body: '334155',
    accent: '2563EB',
    cardBg: 'F8FAFC',
    muted: '64748B'
  },
  dark: {
    bg: '0F172A',
    titleBg: '020617',
    titleText: 'F8FAFC',
    titleSub: '94A3B8',
    heading: 'F8FAFC',
    body: 'CBD5E1',
    accent: '818CF8',
    cardBg: '1E293B',
    muted: '94A3B8'
  }
};

function stripHtmlTags(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Parses a presentation source (.slides.json, .json, .md, or .html) into a normalized deck object.
 */
export function parseDeckSource(rawContent, filename = '') {
  const lower = String(filename || '').toLowerCase();
  const text = String(rawContent || '').trim();

  // 1. JSON deck
  if (lower.endsWith('.json') || text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return { title: 'Презентация', theme: 'indigo', slides: parsed };
      }
      if (parsed && Array.isArray(parsed.slides)) {
        return {
          title: parsed.title || parsed.slides[0]?.title || 'Презентация',
          subtitle: parsed.subtitle || '',
          theme: parsed.theme || 'indigo',
          slides: parsed.slides
        };
      }
    } catch {
      // fall through to markdown/html parsing
    }
  }

  // 2. HTML presentation fallback (<section> blocks)
  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    const sections = text.match(/<section[\s\S]*?<\/section>/gi) || [];
    if (sections.length > 0) {
      const slides = sections.map((sec, idx) => {
        const hMatch = sec.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
        const title = hMatch ? stripHtmlTags(hMatch[1]) : `Слайд ${idx + 1}`;
        const liMatches = Array.from(sec.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi))
          .map((m) => stripHtmlTags(m[1]))
          .filter(Boolean);
        const pMatches = Array.from(sec.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi))
          .map((m) => stripHtmlTags(m[1]))
          .filter(Boolean);
        return {
          layout: idx === 0 ? 'title' : 'bullets',
          title,
          subtitle: idx === 0 ? (pMatches[0] || '') : '',
          bullets: liMatches.length > 0 ? liMatches : (idx === 0 ? pMatches.slice(1) : pMatches)
        };
      });
      return { title: slides[0]?.title || 'Презентация', theme: 'indigo', slides };
    }
  }

  // 3. Markdown slides (split by --- or ## headings)
  const chunks = text.includes('\n---\n')
    ? text.split(/\n---+\n/).map((c) => c.trim()).filter(Boolean)
    : text.split(/(?=^#{1,2}\s+)/m).map((c) => c.trim()).filter(Boolean);

  const slides = chunks.map((chunk, idx) => {
    const lines = chunk.split('\n').map((l) => l.trim()).filter(Boolean);
    let title = `Слайд ${idx + 1}`;
    let subtitle = '';
    const bullets = [];
    const bodyLines = [];

    for (const line of lines) {
      if (/^#{1,3}\s+/.test(line)) {
        const clean = line.replace(/^#{1,3}\s+/, '').replace(/\*\*/g, '').trim();
        if (title === `Слайд ${idx + 1}`) title = clean;
        else if (!subtitle) subtitle = clean;
      } else if (/^[-*•]\s+/.test(line) || /^\d+[.)]\s+/.test(line)) {
        bullets.push(line.replace(/^(?:[-*•]|\d+[.)])\s+/, '').replace(/\*\*/g, '').trim());
      } else {
        bodyLines.push(line.replace(/\*\*/g, '').trim());
      }
    }

    return {
      layout: idx === 0 && bullets.length === 0 ? 'title' : 'bullets',
      title,
      subtitle: subtitle || (idx === 0 ? bodyLines[0] || '' : ''),
      bullets: bullets.length > 0 ? bullets : (idx === 0 ? bodyLines.slice(1) : bodyLines)
    };
  });

  return {
    title: slides[0]?.title || 'Презентация',
    theme: 'indigo',
    slides: slides.length > 0 ? slides : [{ layout: 'title', title: 'Презентация', subtitle: text.slice(0, 200), bullets: [] }]
  };
}

/**
 * Generates a real .pptx Buffer compatible with PowerPoint & Google Slides.
 */
export async function exportToPptx(rawContent, filename = 'presentation.slides.json') {
  const deck = parseDeckSource(rawContent, filename);
  const theme = SLIDE_THEMES[deck.theme] || SLIDE_THEMES.indigo;

  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9';
  pptx.title = deck.title || 'Презентация';
  pptx.author = 'AgentNexus Studio';

  const slides = Array.isArray(deck.slides) ? deck.slides : [];
  const total = slides.length;

  slides.forEach((s, idx) => {
    const slide = pptx.addSlide();
    const isTitle = s.layout === 'title' || (idx === 0 && (!s.bullets || s.bullets.length === 0) && !s.columns);

    if (isTitle) {
      slide.background = { color: theme.titleBg };
      // Accent bar
      slide.addShape(pptx.ShapeType.rect, {
        x: 0.7,
        y: 1.5,
        w: 0.9,
        h: 0.08,
        fill: { color: theme.accent }
      });
      if (s.badge) {
        slide.addText(String(s.badge).toUpperCase(), {
          x: 0.7,
          y: 1.05,
          w: 8.5,
          h: 0.35,
          fontSize: 11,
          bold: true,
          color: theme.titleSub,
          fontFace: 'Arial'
        });
      }
      slide.addText(String(s.title || deck.title || 'Презентация'), {
        x: 0.7,
        y: 1.75,
        w: 8.6,
        h: 1.7,
        fontSize: 34,
        bold: true,
        color: theme.titleText,
        fontFace: 'Arial',
        valign: 'middle'
      });
      if (s.subtitle || deck.subtitle) {
        slide.addText(String(s.subtitle || deck.subtitle), {
          x: 0.7,
          y: 3.55,
          w: 8.4,
          h: 1.1,
          fontSize: 17,
          color: theme.titleSub,
          fontFace: 'Arial'
        });
      }
    } else {
      slide.background = { color: theme.bg };
      // Top accent strip
      slide.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: 0,
        w: 10,
        h: 0.08,
        fill: { color: theme.accent }
      });

      if (s.badge) {
        slide.addText(String(s.badge).toUpperCase(), {
          x: 0.6,
          y: 0.28,
          w: 6,
          h: 0.25,
          fontSize: 10,
          bold: true,
          color: theme.accent,
          fontFace: 'Arial'
        });
      }

      slide.addText(String(s.title || `Слайд ${idx + 1}`), {
        x: 0.6,
        y: s.badge ? 0.52 : 0.35,
        w: 8.8,
        h: 0.65,
        fontSize: 24,
        bold: true,
        color: theme.heading,
        fontFace: 'Arial'
      });

      const contentTop = s.subtitle ? 1.55 : 1.25;
      if (s.subtitle) {
        slide.addText(String(s.subtitle), {
          x: 0.6,
          y: 1.15,
          w: 8.8,
          h: 0.35,
          fontSize: 13,
          color: theme.muted,
          fontFace: 'Arial'
        });
      }

      if (Array.isArray(s.metrics) && s.metrics.length >= 1) {
        const items = s.metrics.slice(0, 4);
        const gap = 0.25;
        const totalW = 8.8;
        const cardW = (totalW - gap * (items.length - 1)) / items.length;
        items.forEach((m, mIdx) => {
          const x = 0.6 + mIdx * (cardW + gap);
          slide.addShape(pptx.ShapeType.roundRect, {
            x,
            y: contentTop + 0.15,
            w: cardW,
            h: 2.8,
            fill: { color: theme.cardBg },
            line: { color: 'E2E8F0', pt: 1 }
          });
          slide.addText(String(m.value ?? ''), {
            x: x + 0.18,
            y: contentTop + 0.45,
            w: cardW - 0.36,
            h: 0.75,
            fontSize: 28,
            bold: true,
            color: theme.accent,
            fontFace: 'Arial'
          });
          if (m.label) {
            slide.addText(String(m.label), {
              x: x + 0.18,
              y: contentTop + 1.25,
              w: cardW - 0.36,
              h: 0.45,
              fontSize: 14,
              bold: true,
              color: theme.heading,
              fontFace: 'Arial'
            });
          }
          if (m.description) {
            slide.addText(String(m.description), {
              x: x + 0.18,
              y: contentTop + 1.75,
              w: cardW - 0.36,
              h: 0.95,
              fontSize: 11.5,
              color: theme.muted,
              fontFace: 'Arial',
              valign: 'top'
            });
          }
        });
      } else if (Array.isArray(s.columns) && s.columns.length >= 2) {
        const cols = s.columns.slice(0, 3);
        const gap = 0.28;
        const totalW = 8.8;
        const colW = (totalW - gap * (cols.length - 1)) / cols.length;
        cols.forEach((col, cIdx) => {
          const x = 0.6 + cIdx * (colW + gap);
          slide.addShape(pptx.ShapeType.roundRect, {
            x,
            y: contentTop,
            w: colW,
            h: 3.6,
            fill: { color: theme.cardBg },
            line: { color: 'E2E8F0', pt: 1 }
          });
          if (col.title) {
            slide.addText(String(col.title), {
              x: x + 0.2,
              y: contentTop + 0.18,
              w: colW - 0.4,
              h: 0.4,
              fontSize: 15,
              bold: true,
              color: theme.heading,
              fontFace: 'Arial'
            });
          }
          const colBullets = Array.isArray(col.bullets)
            ? col.bullets
            : col.body
              ? [String(col.body)]
              : [];
          if (colBullets.length > 0) {
            slide.addText(
              colBullets.map((b) => ({
                text: String(b),
                options: { bullet: true, breakLine: true, paraSpaceAfter: 6 }
              })),
              {
                x: x + 0.2,
                y: contentTop + 0.65,
                w: colW - 0.4,
                h: 2.8,
                fontSize: 13,
                color: theme.body,
                fontFace: 'Arial',
                valign: 'top'
              }
            );
          }
        });
      } else {
        const bullets = Array.isArray(s.bullets) ? s.bullets.filter(Boolean) : [];
        if (bullets.length > 0) {
          slide.addText(
            bullets.map((b) => ({
              text: String(b),
              options: { bullet: true, breakLine: true, paraSpaceAfter: 8 }
            })),
            {
              x: 0.65,
              y: contentTop,
              w: 8.7,
              h: 3.85,
              fontSize: 15,
              color: theme.body,
              fontFace: 'Arial',
              valign: 'top'
            }
          );
        } else if (s.body) {
          slide.addText(String(s.body), {
            x: 0.65,
            y: contentTop,
            w: 8.7,
            h: 3.85,
            fontSize: 15,
            color: theme.body,
            fontFace: 'Arial',
            valign: 'top'
          });
        }
      }

      // Slide footer / number
      slide.addText(`${idx + 1} / ${total}`, {
        x: 8.6,
        y: 5.2,
        w: 0.9,
        h: 0.28,
        fontSize: 10,
        color: theme.muted,
        align: 'right',
        fontFace: 'Arial'
      });
    }

    if (s.notes) {
      slide.addNotes(String(s.notes));
    }
  });

  const buffer = await pptx.write({ outputType: 'nodebuffer' });
  return Buffer.from(buffer);
}

/**
 * Parses inline markdown bold/italic into docx TextRun array.
 */
function parseInlineRuns(text) {
  const runs = [];
  const tokenRe = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let lastIdx = 0;
  let match;
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      runs.push(new TextRun({ text: text.slice(lastIdx, match.index) }));
    }
    const tok = match[0];
    if (tok.startsWith('**')) {
      runs.push(new TextRun({ text: tok.slice(2, -2), bold: true }));
    } else if (tok.startsWith('*')) {
      runs.push(new TextRun({ text: tok.slice(1, -1), italics: true }));
    } else if (tok.startsWith('`')) {
      runs.push(new TextRun({ text: tok.slice(1, -1), font: 'Consolas' }));
    }
    lastIdx = match.index + tok.length;
  }
  if (lastIdx < text.length) {
    runs.push(new TextRun({ text: text.slice(lastIdx) }));
  }
  return runs.length > 0 ? runs : [new TextRun({ text })];
}

/**
 * Generates a real .docx Word Buffer from Markdown, plain text, or HTML.
 */
export async function exportToDocx(rawContent, filename = 'document.md') {
  const lower = String(filename || '').toLowerCase();
  const text = lower.endsWith('.html') || lower.endsWith('.htm')
    ? stripHtmlTags(rawContent)
    : String(rawContent || '');

  const lines = text.split(/\r?\n/);
  const children = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Markdown table block
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const tableLines = [];
      while (i < lines.length && lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|')) {
        tableLines.push(lines[i].trim());
        i++;
      }
      const dataRows = tableLines.filter((tl) => !/^\|[\s:|-]+\|$/.test(tl));
      if (dataRows.length > 0) {
        const rows = dataRows.map((rowStr, rIdx) => {
          const cells = rowStr
            .slice(1, -1)
            .split('|')
            .map((c) => c.trim());
          return new TableRow({
            children: cells.map(
              (cellText) =>
                new TableCell({
                  children: [
                    new Paragraph({
                      children: rIdx === 0
                        ? [new TextRun({ text: cellText.replace(/\*\*/g, ''), bold: true })]
                        : parseInlineRuns(cellText)
                    })
                  ],
                  shading: rIdx === 0 ? { fill: 'EEF2FF' } : undefined
                })
            )
          });
        });
        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: {
              top: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
              bottom: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
              left: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
              right: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
              insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' },
              insideVertical: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' }
            },
            rows
          })
        );
        children.push(new Paragraph({ text: '' }));
      }
      continue;
    }

    // Headings
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const headingMap = {
        1: HeadingLevel.HEADING_1,
        2: HeadingLevel.HEADING_2,
        3: HeadingLevel.HEADING_3,
        4: HeadingLevel.HEADING_4
      };
      children.push(
        new Paragraph({
          heading: headingMap[level] || HeadingLevel.HEADING_2,
          children: parseInlineRuns(hMatch[2].trim()),
          spacing: { before: level === 1 ? 240 : 180, after: 100 }
        })
      );
      i++;
      continue;
    }

    // Horizontal rule
    if (/^[-*_]{3,}$/.test(trimmed)) {
      children.push(new Paragraph({ text: '', spacing: { before: 80, after: 80 } }));
      i++;
      continue;
    }

    // Bullet list
    const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      children.push(
        new Paragraph({
          bullet: { level: 0 },
          children: parseInlineRuns(bulletMatch[1].trim()),
          spacing: { after: 60 }
        })
      );
      i++;
      continue;
    }

    // Numbered list
    const numMatch = trimmed.match(/^(\d+)[.)]\s+(.+)$/);
    if (numMatch) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: `${numMatch[1]}. `, bold: true }), ...parseInlineRuns(numMatch[2].trim())],
          indent: { left: 360 },
          spacing: { after: 60 }
        })
      );
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      children.push(
        new Paragraph({
          children: parseInlineRuns(trimmed.replace(/^>\s*/, '')),
          indent: { left: 480 },
          spacing: { before: 80, after: 80 },
          alignment: AlignmentType.LEFT
        })
      );
      i++;
      continue;
    }

    // Normal paragraph
    children.push(
      new Paragraph({
        children: parseInlineRuns(trimmed),
        spacing: { after: 120 }
      })
    );
    i++;
  }

  if (children.length === 0) {
    children.push(new Paragraph({ text: '' }));
  }

  const doc = new Document({
    creator: 'AgentNexus Studio',
    sections: [{ children }]
  });

  return Packer.toBuffer(doc);
}

/**
 * Parses CSV text (auto-detecting comma or semicolon delimiter, handling quotes).
 */
export function parseCsvMatrix(csvText) {
  const raw = String(csvText || '').replace(/^\uFEFF/, '').trim();
  if (!raw) return [[]];
  const firstLine = raw.split(/\r?\n/)[0] || '';
  const semiCount = (firstLine.match(/;/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const delim = semiCount > commaCount ? ';' : ',';

  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delim) {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && next === '\n') i++;
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows.length > 0 ? rows : [[]];
}

/**
 * Generates a real .xlsx Excel Buffer from CSV, JSON sheet, or Markdown table.
 */
export function exportToXlsx(rawContent, filename = 'table.csv') {
  const lower = String(filename || '').toLowerCase();
  const text = String(rawContent || '').trim();
  const wb = XLSX.utils.book_new();

  const appendMatrixSheet = (matrix, sheetName = 'Лист 1') => {
    const safeName = String(sheetName || 'Лист 1').replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Лист 1';
    const ws = XLSX.utils.aoa_to_sheet(matrix);
    // Auto column widths
    const colCount = matrix.reduce((m, r) => Math.max(m, r.length), 0);
    ws['!cols'] = Array.from({ length: colCount }, (_, cIdx) => {
      const maxLen = matrix.reduce((acc, r) => Math.max(acc, String(r[cIdx] ?? '').length), 8);
      return { wch: Math.min(maxLen + 3, 45) };
    });
    XLSX.utils.book_append_sheet(wb, ws, safeName);
  };

  if (lower.endsWith('.json') || text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && Array.isArray(parsed.sheets) && parsed.sheets.length > 0) {
        for (const sh of parsed.sheets) {
          const matrix = [];
          if (Array.isArray(sh.headers) && sh.headers.length > 0) matrix.push(sh.headers);
          if (Array.isArray(sh.rows)) matrix.push(...sh.rows);
          appendMatrixSheet(matrix.length > 0 ? matrix : [['']], sh.name || 'Лист');
        }
        return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      }
      if (Array.isArray(parsed) && parsed.length > 0) {
        if (Array.isArray(parsed[0])) {
          appendMatrixSheet(parsed, 'Данные');
        } else if (typeof parsed[0] === 'object' && parsed[0] !== null) {
          const headers = Array.from(new Set(parsed.flatMap((o) => Object.keys(o || {}))));
          const matrix = [headers, ...parsed.map((o) => headers.map((h) => o?.[h] ?? ''))];
          appendMatrixSheet(matrix, 'Данные');
        }
        return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      }
    } catch {
      // fall back to CSV
    }
  }

  // CSV or Markdown table
  if (text.includes('|') && /^\s*\|.+\|\s*$/m.test(text)) {
    const mdRows = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith('|') && l.endsWith('|') && !/^\|[\s:|-]+\|$/.test(l))
      .map((l) => l.slice(1, -1).split('|').map((c) => c.trim().replace(/\*\*/g, '')));
    if (mdRows.length > 0) {
      appendMatrixSheet(mdRows, 'Таблица');
      return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    }
  }

  const matrix = parseCsvMatrix(text);
  appendMatrixSheet(matrix, 'Таблица');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
