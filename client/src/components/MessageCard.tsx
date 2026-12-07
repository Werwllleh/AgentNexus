import React, { useMemo, useState } from 'react';
import { marked } from 'marked';
import hljs from 'highlight.js';
import 'highlight.js/styles/github-dark.css';
import {
  Copy,
  Check,
  AlertCircle,
  Loader2,
  Clock,
  Brain,
  Sparkles,
  ChevronDown,
  ChevronRight,
  Terminal,
  CheckCircle2,
  FileText,
  Download,
  ExternalLink,
  Image as ImageIcon,
  FolderGit2,
  ArrowRight
} from 'lucide-react';
import { Message, Project } from '../types.ts';
import { ToolAccordion } from './ToolAccordion.tsx';
import { InteractiveQuestionsCard } from './InteractiveQuestionsCard.tsx';
import { MarkdownViewerModal } from './MarkdownViewerModal.tsx';
import { extractInteractiveQuestions } from '../services/interactiveQuestions.ts';

const MARKDOWN_EXTS = new Set(['md', 'markdown', 'mdx']);
const MEDIA_AND_DOC_EXTS = new Set([
  // Media
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'ico', 'avif',
  'mp4', 'mov', 'webm', 'mkv', 'avi',
  'mp3', 'wav', 'ogg', 'm4a', 'flac',
  // Documents & Archives
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  'csv', 'txt', 'rtf', 'odt', 'ods', 'odp', 'epub',
  'zip', 'tar', 'gz', 'tgz', '7z', 'rar', 'apk'
]);

function extractHrefExtension(href: string): string {
  const clean = (href || '').split('#')[0].split('?')[0];
  const lastDot = clean.lastIndexOf('.');
  if (lastDot < 0) return '';
  const slashIdx = clean.lastIndexOf('/');
  if (lastDot < slashIdx) return '';
  return clean.slice(lastDot + 1).toLowerCase();
}

function escapeHtmlAttr(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

interface MessageCardProps {
  message: Message;
  isStreaming?: boolean;
  disabled?: boolean;
  isHistoric?: boolean;
  onSelectOption?: (optionText: string) => void;
  projects?: Project[];
  currentProjectId?: string | null;
  onSwitchProject?: (projectId: string) => void;
}

// Grammatically correct step counts in Russian
function formatStepsCount(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod100 >= 11 && mod100 <= 19) return `${count} действий`;
  if (mod10 === 1) return `${count} действие`;
  if (mod10 >= 2 && mod10 <= 4) return `${count} действия`;
  return `${count} действий`;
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
    },
    image({ href, title, text }: { href: string; title?: string | null; text: string }) {
      let src = href || '';
      if (src.includes('/server/data/chats/uploads/')) {
        const fn = src.split('/server/data/chats/uploads/').pop();
        src = `/api/chats/uploads/${fn}`;
      } else if (src.startsWith('file:///')) {
        const fn = src.split('/').pop();
        src = `/api/chats/uploads/${fn}`;
      }

      const alt = text || title || 'Изображение';
      const downloadUrl = `${src}${src.includes('?') ? '&' : '?'}download=true`;

      return `<div class="chat-image-card my-3 p-2 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#121520] max-w-xl shadow-xs">
  <div class="relative group rounded-xl overflow-hidden bg-black/10 dark:bg-black/30 flex items-center justify-center">
    <img src="${src}" alt="${alt}" class="w-full h-auto max-h-96 object-contain rounded-xl transition duration-200" loading="lazy" />
    <div class="absolute top-2 right-2 flex items-center gap-1.5 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity bg-black/75 backdrop-blur-md px-2.5 py-1 rounded-lg text-white text-xs">
      <a href="${src}" target="_blank" rel="noopener noreferrer" class="hover:text-indigo-300 text-[11px]" title="Открыть изображение">
        Открыть
      </a>
      <span class="text-zinc-500">•</span>
      <a href="${downloadUrl}" download class="hover:text-emerald-300 text-[11px] font-medium" title="Скачать файл">
        Скачать
      </a>
    </div>
  </div>
  ${alt ? `<div class="mt-1.5 px-1 flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400 font-mono">
    <span class="truncate">${alt}</span>
    <a href="${downloadUrl}" download class="text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 shrink-0 ml-2">
      ↓ Скачать
    </a>
  </div>` : ''}
</div>`;
    },
    link({ href, title, text }: { href: string; title?: string | null; text: string }) {
      const rawHref = (href || '').trim();
      const ext = extractHrefExtension(rawHref);
      const isMarkdownFile = MARKDOWN_EXTS.has(ext);
      const isMediaOrDoc = MEDIA_AND_DOC_EXTS.has(ext);

      // 1. Markdown files (.md/.markdown/.mdx) -> open built-in Markdown viewer modal on click (never download badge!)
      if (
        isMarkdownFile &&
        (rawHref.startsWith('file:///') ||
          rawHref.startsWith('/api/chats/uploads/') ||
          rawHref.startsWith('/api/chats/user-files/') ||
          rawHref.startsWith('/home/'))
      ) {
        let viewerSrc = rawHref;
        if (viewerSrc.includes('/server/data/chats/uploads/')) {
          const fn = viewerSrc.split('/server/data/chats/uploads/').pop()?.split('#')[0];
          viewerSrc = `/api/chats/uploads/${fn}`;
        } else if (viewerSrc.includes('/server/data/chats/users/')) {
          const fn = viewerSrc.split('/').pop()?.split('#')[0];
          viewerSrc = `/api/chats/user-files/${fn}`;
        } else if (viewerSrc.startsWith('file:///')) {
          viewerSrc = decodeURIComponent(viewerSrc.slice('file://'.length));
        }
        const safeSrc = escapeHtmlAttr(encodeURIComponent(viewerSrc));
        const safeLabel = escapeHtmlAttr(encodeURIComponent(text.replace(/<[^>]+>/g, '').trim() || 'document.md'));
        return `<a href="#md-view" data-md-viewer-src="${safeSrc}" data-md-viewer-name="${safeLabel}" class="md-viewer-link inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20 font-mono text-xs transition cursor-pointer no-underline">
          <span>${text}</span>
          <span class="text-[10px] font-sans opacity-75">Просмотр</span>
        </a>`;
      }

      // 2. Uploaded chat media/documents & personal sandbox generated files -> downloadable with "↓ Скачать"
      let finalHref = rawHref;
      if (finalHref.includes('/server/data/chats/uploads/')) {
        const fn = finalHref.split('/server/data/chats/uploads/').pop();
        finalHref = `/api/chats/uploads/${fn}`;
      } else if (finalHref.includes('/server/data/chats/users/')) {
        const fn = finalHref.split('/').pop();
        finalHref = `/api/chats/user-files/${fn}`;
      }

      const isUploadUrl = finalHref.startsWith('/api/chats/uploads/');
      const isUserSandboxFile = finalHref.startsWith('/api/chats/user-files/');
      const isDownloadableUserFile = isUserSandboxFile && (isMediaOrDoc || ext === 'html' || ext === 'htm' || ext === 'json');
      if ((isUploadUrl && isMediaOrDoc) || isDownloadableUserFile) {
        const dlHref = `${finalHref}${finalHref.includes('?') ? '&' : '?'}download=true`;
        return `<a href="${escapeHtmlAttr(dlHref)}" download target="_blank" rel="noopener noreferrer" class="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 font-mono text-xs">
          ${text}
          <span class="text-[10px] text-indigo-400 font-sans">↓ Скачать</span>
        </a>`;
      }

      // 3. Local code/config file references (file:///... or /home/...) -> clean code chip, NEVER "↓ Скачать"!
      if (finalHref.startsWith('file:///') || finalHref.startsWith('/home/')) {
        const cleanPath = finalHref.startsWith('file:///') ? decodeURIComponent(finalHref.slice('file://'.length)) : finalHref;
        return `<span title="${escapeHtmlAttr(title || cleanPath)}" class="inline-flex items-center px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800/90 text-zinc-800 dark:text-zinc-200 border border-zinc-200/80 dark:border-zinc-700/70 font-mono text-[11.5px]">${text}</span>`;
      }

      // 4. External HTTP(S) links -> show "↓ Скачать" ONLY if direct media/document URL
      const showDownload = isMediaOrDoc && /^https?:\/\//i.test(finalHref);
      const downloadAttr = showDownload ? 'download' : '';
      return `<a href="${escapeHtmlAttr(finalHref)}" ${downloadAttr} target="_blank" rel="noopener noreferrer" class="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 text-xs sm:text-[13px]">
        ${text}
        ${showDownload ? '<span class="text-[10px] text-indigo-400 font-sans">↓ Скачать</span>' : ''}
      </a>`;
    }
  }
});

// Normalize local file:/// and server upload/sandbox paths in markdown
function normalizeChatFileUrls(text: string): string {
  if (!text) return '';
  return text
    .replace(
      /file:\/\/\/[^\s'")]+?\/server\/data\/chats\/uploads\/([a-zA-Z0-9._-]+)/g,
      '/api/chats/uploads/$1'
    )
    .replace(
      /(?:file:\/\/\/)?\/[^\s'")]+?\/server\/data\/chats\/uploads\/([a-zA-Z0-9._-]+)/g,
      '/api/chats/uploads/$1'
    )
    .replace(
      /(?:file:\/\/\/)?\/[^\s'")]+?\/server\/data\/chats\/users\/[^/\s'")]+?\/([a-zA-Z0-9._-]+)/g,
      '/api/chats/user-files/$1'
    );
}

const SWITCH_PROJECT_MARKER_RE = /\[\[SWITCH_PROJECT:([^|\]]+)\|([^\]]+)\]\]/g;

export const MessageCard: React.FC<MessageCardProps> = ({
  message,
  isStreaming,
  disabled,
  isHistoric = false,
  onSelectOption,
  projects = [],
  currentProjectId = null,
  onSwitchProject
}) => {
  const [copied, setCopied] = useState(false);
  const [mdViewer, setMdViewer] = useState<{ src: string; name?: string } | null>(null);

  const isUser = message.role === 'user';
  const relativeTime = useMemo(() => formatRelativeTime(message.created_at), [message.created_at]);

  // Extract reasoning/thinking block & any [[SWITCH_PROJECT:id|name]] markers
  const { thinkingText, cleanContent, switchProjectTargets } = useMemo(() => {
    if (isUser || !message.content) {
      return { thinkingText: null, cleanContent: message.content || '', switchProjectTargets: [] as Array<{ id: string; name: string }> };
    }

    let thinking: string | null = null;
    let body = message.content;

    // Match completed <thought>...</thought> or <thinking>...</thinking>
    const fullMatch = body.match(/<(?:thought|thinking)>([\s\S]*?)<\/(?:thought|thinking)>/i);
    if (fullMatch) {
      thinking = fullMatch[1].trim();
      body = body.replace(/<(?:thought|thinking)>[\s\S]*?<\/(?:thought|thinking)>/gi, '').trim();
    } else {
      // Match streaming unclosed <thought> or <thinking>
      const streamMatch = body.match(/<(?:thought|thinking)>([\s\S]*)$/i);
      if (streamMatch) {
        thinking = streamMatch[1].trim();
        body = body.replace(/<(?:thought|thinking)>[\s\S]*$/gi, '').trim();
      }
    }

    const targets: Array<{ id: string; name: string }> = [];
    const seenIds = new Set<string>();
    for (const match of body.matchAll(SWITCH_PROJECT_MARKER_RE)) {
      const id = (match[1] || '').trim();
      const name = (match[2] || '').trim();
      if (id && !seenIds.has(id)) {
        seenIds.add(id);
        targets.push({ id, name: name || id });
      }
    }
    const clean = body.replace(SWITCH_PROJECT_MARKER_RE, '').trim();

    return { thinkingText: thinking, cleanContent: clean, switchProjectTargets: targets };
  }, [message.content, isUser]);

  // Collapsible unified process block state - collapsed by default as requested
  const [isProcessExpanded, setIsProcessExpanded] = useState(false);

  const isMessageActive = Boolean(isStreaming || message.status === 'streaming');
  const activeStep = useMemo(() => {
    return isMessageActive ? message.steps?.find((s) => s.status === 'active') : null;
  }, [message.steps, isMessageActive]);

  const totalDuration = useMemo(() => {
    if (!message.steps) return 0;
    return message.steps.reduce((acc, s) => acc + (s.durationSeconds || 0), 0);
  }, [message.steps]);

  const stepsCount = message.steps?.length || 0;
  const hasThinking = Boolean(thinkingText);
  const hasSteps = stepsCount > 0;
  const isProcessActive = Boolean(isMessageActive && (activeStep || hasThinking || !cleanContent));
  const hasProcess = Boolean(hasThinking || hasSteps || (isStreaming && !cleanContent));

  const htmlContent = useMemo(() => {
    if (isUser) return '';
    try {
      const normalized = normalizeChatFileUrls(cleanContent || '');
      const raw = marked.parse(normalized) as string;
      return raw;
    } catch {
      return cleanContent || '';
    }
  }, [cleanContent, isUser]);

  // Extract attached files mentioned in user prompt
  const userAttachments = useMemo(() => {
    if (!isUser || !message.content) return [];
    const matches = Array.from(
      message.content.matchAll(/### (?:📄|📎) Прикрепленный файл: `([^`]+)` \(([^)]+)\)(?:[\s\S]*?Путь[^:]*:\s*`?([^\s`\n]+)`?)?/g)
    );
    return matches.map((m) => {
      const name = m[1];
      const sizeStr = m[2];
      const rawPath = m[3] || '';
      const filename = rawPath.split('/').pop() || name;
      const isImg = /\.(jpg|jpeg|png|webp|gif|svg)$/i.test(name);
      const ext = extractHrefExtension(name);
      const isMd = MARKDOWN_EXTS.has(ext);
      const isDownloadableDoc = MEDIA_AND_DOC_EXTS.has(ext);
      return {
        name,
        sizeStr,
        filename,
        isImg,
        isMd,
        isDownloadableDoc,
        url: `/api/chats/uploads/${filename}`
      };
    });
  }, [message.content, isUser]);

  // Clean prompt text without the raw path headers
  const cleanUserPrompt = useMemo(() => {
    if (!isUser || !message.content) return message.content;
    const idx1 = message.content.indexOf('### 📄 Прикрепленный файл:');
    const idx2 = message.content.indexOf('### 📎 Прикрепленный файл:');
    const cutIdx = idx1 >= 0 && idx2 >= 0 ? Math.min(idx1, idx2) : (idx1 >= 0 ? idx1 : idx2);
    if (cutIdx >= 0) {
      return message.content.slice(0, cutIdx).trim() || 'Прикрепленный файл:';
    }
    return message.content;
  }, [message.content, isUser]);

  // Extract any questions (from ask_question tool or markdown text choices; never on stopped/truncated messages)
  const interactiveQuestions = useMemo(() => {
    if (isUser || message.status === 'stopped') return [];
    return extractInteractiveQuestions(cleanContent || '', message.steps);
  }, [cleanContent, message.steps, message.status, isUser]);

  const handleCopyMessage = () => {
    navigator.clipboard.writeText(cleanContent || message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Delegated click handler for code block copy buttons & .md file viewer links
  const handleCardClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const mdLink = (e.target as HTMLElement).closest('.md-viewer-link') as HTMLElement | null;
    if (mdLink) {
      e.preventDefault();
      e.stopPropagation();
      const rawSrc = mdLink.dataset.mdViewerSrc ? decodeURIComponent(mdLink.dataset.mdViewerSrc) : '';
      const rawName = mdLink.dataset.mdViewerName ? decodeURIComponent(mdLink.dataset.mdViewerName) : undefined;
      if (rawSrc) {
        setMdViewer({ src: rawSrc, name: rawName });
      }
      return;
    }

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
      <div data-testid="user-card" data-message-card="true" data-role="user" className="flex flex-col items-end my-4 w-full group">
        <div className="flex items-center gap-2 mb-1 px-1">
          <button
            type="button"
            onClick={handleCopyMessage}
            className="opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity flex items-center gap-1 text-[10.5px] text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 px-1.5 py-0.5 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800/80 cursor-pointer"
            title="Скопировать запрос"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? 'Скопировано' : 'Копировать'}</span>
          </button>
          {relativeTime && (
            <span className="text-[10.5px] text-zinc-400 dark:text-zinc-500 select-none">
              {relativeTime}
            </span>
          )}
        </div>
        <div className="max-w-[88%] sm:max-w-[78%] bg-indigo-50/85 dark:bg-indigo-500/15 border border-indigo-200/70 dark:border-indigo-400/20 text-zinc-900 dark:text-zinc-100 px-4 py-3 rounded-2xl rounded-tr-sm text-[15.5px] sm:text-base leading-relaxed whitespace-pre-wrap font-sans break-words overflow-hidden relative shadow-2xs">
          <div className="text-zinc-900 dark:text-zinc-100 font-sans">{cleanUserPrompt}</div>

          {/* User attached files tray */}
          {userAttachments.length > 0 && (
            <div data-testid="user-attachments-tray" className="mt-2 pt-2 border-t border-zinc-200/80 dark:border-zinc-700/60 flex flex-wrap gap-2">
              {userAttachments.map((att, i) => (
                <div key={i} className="rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-700 bg-white/80 dark:bg-zinc-900/70 text-xs">
                  {att.isImg ? (
                    <div className="relative group max-w-[220px]">
                      <img
                        src={att.url}
                        alt={att.name}
                        className="w-full h-auto max-h-40 object-cover"
                        loading="lazy"
                      />
                      <div className="p-1.5 flex items-center justify-between text-[10px] text-zinc-600 dark:text-zinc-300 bg-zinc-100/90 dark:bg-black/60">
                        <span className="truncate max-w-[120px] font-mono" title={att.name}>{att.name}</span>
                        <a href={`${att.url}?download=true`} download className="text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 ml-1 font-medium">
                          Скачать
                        </a>
                      </div>
                    </div>
                  ) : (
                    <div className="p-2 flex items-center gap-2 text-zinc-700 dark:text-zinc-200 font-mono text-[11px]">
                      <FileText className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                      <div className="min-w-0">
                        <div className="truncate max-w-[160px] font-medium">{att.name}</div>
                        <div className="text-[10px] text-zinc-400">{att.sizeStr}</div>
                      </div>
                      {att.isMd ? (
                        <button
                          type="button"
                          onClick={() => setMdViewer({ src: att.url, name: att.name })}
                          className="ml-2 px-1.5 py-0.5 rounded bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 text-[10px] font-medium shrink-0 cursor-pointer"
                        >
                          Просмотр
                        </button>
                      ) : att.isDownloadableDoc ? (
                        <a href={`${att.url}?download=true`} download className="ml-2 px-1.5 py-0.5 rounded bg-zinc-200/80 dark:bg-zinc-700 hover:bg-zinc-300 dark:hover:bg-zinc-600 text-zinc-800 dark:text-zinc-100 text-[10px] font-medium shrink-0">
                          Скачать
                        </a>
                      ) : null}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
        <MarkdownViewerModal
          isOpen={Boolean(mdViewer)}
          source={mdViewer?.src || null}
          title={mdViewer?.name}
          onClose={() => setMdViewer(null)}
        />
      </div>
    );
  }

  return (
    <div
      data-testid="assistant-card"
      data-message-card="true"
      data-role="assistant"
      onClick={handleCardClick}
      className="my-4 w-full min-w-0 group"
    >
      <div className="w-full min-w-0 py-1 relative transition-all">
        {/* Subtle minimal header row */}
        <div className="flex items-center justify-between gap-2 mb-2 text-[11px] text-zinc-400 dark:text-zinc-500">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            {message.model && (
              <span
                data-testid="message-model-badge"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-100/90 dark:bg-white/[0.06] border border-zinc-200/70 dark:border-white/[0.08] font-mono text-[10.5px] font-medium text-zinc-600 dark:text-zinc-300 max-w-[200px] truncate"
                title={message.engine ? `${message.engine}: ${message.model}` : message.model}
              >
                <Sparkles className="w-2.5 h-2.5 text-indigo-500 shrink-0" />
                <span className="truncate">{message.model}</span>
              </span>
            )}
            {isStreaming && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-indigo-500" />
                </span>
                <span>генерация...</span>
              </span>
            )}
            {message.status === 'stopped' && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300">
                остановлено
              </span>
            )}
            {message.status === 'error' && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300">
                <AlertCircle className="w-3 h-3" />
                ошибка
              </span>
            )}
            {relativeTime && (
              <span className="text-[10.5px] text-zinc-400 dark:text-zinc-500 hidden sm:inline">
                {relativeTime}
              </span>
            )}
          </div>

          <button
            onClick={handleCopyMessage}
            className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex items-center gap-1 text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 px-1.5 py-0.5 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800/80 cursor-pointer"
            title="Скопировать ответ"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            <span className="text-[10.5px]">{copied ? 'Скопировано' : 'Копировать'}</span>
          </button>
        </div>

        {/* Unified Foldable Process & Reasoning Block - Collapsed by default */}
        {hasProcess && (
          <div
            data-testid="process-collapse-block"
            className={`mb-3 rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-zinc-50/75 dark:bg-[#12151f] overflow-hidden text-xs transition-all shadow-2xs ${
              isProcessActive ? 'border-l-2 border-l-indigo-500' : ''
            }`}
          >
            <button
              type="button"
              data-testid="process-collapse-header"
              onClick={() => setIsProcessExpanded(!isProcessExpanded)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-zinc-100/70 dark:hover:bg-white/5 transition select-none cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
                {/* Blinking / pulsing indicator when active, checkmark when done */}
                {isProcessActive ? (
                  <span className="relative flex h-2.5 w-2.5 shrink-0" title="Процесс выполняется">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 dark:bg-indigo-300 opacity-75" />
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-indigo-600 dark:bg-indigo-400 shadow-xs shadow-indigo-500/50" />
                  </span>
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                )}

                {/* Process title & dynamic state */}
                <div className="flex items-center gap-2 min-w-0 flex-1 truncate">
                  <span className="font-semibold text-zinc-800 dark:text-zinc-200 font-mono text-[11px] tracking-wide shrink-0">
                    {isProcessActive
                      ? activeStep
                        ? `Выполняется: ${activeStep.toolName || 'действие'}`
                        : hasThinking
                        ? 'Размышляет над задачей...'
                        : 'Выполнение процессов...'
                      : 'Ход работы и процессы'}
                  </span>

                  {/* Summary / step count */}
                  <span className="text-[10px] text-zinc-500 dark:text-zinc-400 font-mono truncate">
                    {isProcessActive ? (
                      stepsCount > 0 ? (
                        `(${formatStepsCount(stepsCount)})`
                      ) : hasThinking ? (
                        `(~${Math.ceil(thinkingText!.length / 4)} токенов)`
                      ) : null
                    ) : (
                      [
                        stepsCount > 0 ? formatStepsCount(stepsCount) : null,
                        hasThinking ? `~${Math.ceil(thinkingText!.length / 4)} токенов мыслей` : null,
                        totalDuration > 0 ? `${totalDuration.toFixed(1)}s` : null
                      ]
                        .filter(Boolean)
                        .join(' • ')
                    )}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {isProcessActive ? (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30 font-mono">
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                    <span>в процессе</span>
                  </span>
                ) : (
                  <span className="text-[10px] text-zinc-400 dark:text-zinc-500 font-mono hidden sm:inline-block">
                    {isProcessExpanded ? 'свернуть' : 'подробнее'}
                  </span>
                )}

                {isProcessExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                )}
              </div>
            </button>

            {/* Collapsible Content: reasoning & steps rendered inside */}
            <div
              data-testid="process-collapse-content"
              className={isProcessExpanded ? 'border-t border-zinc-200 dark:border-zinc-800/80 p-3.5 space-y-3 bg-zinc-50/50 dark:bg-black/30' : 'hidden'}
            >
              {/* Reasoning Sub-block */}
              {thinkingText && (
                <div
                  data-testid="reasoning-block"
                  className="rounded-xl border border-purple-500/20 bg-purple-950/10 dark:bg-purple-950/20 p-3 text-xs"
                >
                  <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-purple-500/15">
                    <div className="flex items-center gap-1.5 font-semibold text-purple-700 dark:text-purple-300 font-mono text-[11px]">
                      <Brain className="w-3.5 h-3.5 text-purple-500" />
                      <span>Рассуждения модели</span>
                    </div>
                    <span className="text-[10px] font-mono text-purple-400/80">
                      ~{Math.ceil(thinkingText.length / 4)} токенов
                    </span>
                  </div>
                  <div className="text-zinc-600 dark:text-zinc-300 font-mono text-[11px] leading-relaxed whitespace-pre-wrap max-h-60 overflow-y-auto">
                    {thinkingText}
                  </div>
                </div>
              )}

              {/* Steps Sub-block */}
              {hasSteps && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 uppercase tracking-wider mb-1 flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-indigo-500" />
                    <span>Действия и скрипты ({stepsCount}):</span>
                  </div>
                  {message.steps!.map((step, idx) => (
                    <ToolAccordion key={step.id || idx} step={step} />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Clean Final Result / Message Output */}
        {cleanContent ? (
          <div
            data-testid="message-result-content"
            className="markdown-body overflow-x-hidden break-words max-w-full text-sm leading-relaxed"
            dangerouslySetInnerHTML={{ __html: htmlContent }}
          />
        ) : isProcessActive ? null : hasSteps ? (
          <div className="text-zinc-500 dark:text-zinc-400 text-xs font-mono py-1">
            Действия успешно выполнены.
          </div>
        ) : (
          <div className="text-zinc-400 dark:text-zinc-500 text-xs italic font-mono py-1">
            Сессия была завершена без текстового вывода.
          </div>
        )}

        {isProcessActive && cleanContent && (
          <span className="streaming-cursor" />
        )}

        {/* One-Click Switch Project Action Card (emitted by Project Scope Guard or agent directive) */}
        {switchProjectTargets.length > 0 && onSwitchProject && (
          <div className="mt-3 space-y-2" data-testid="switch-project-action-container">
            {switchProjectTargets.map((target) => {
              const matchedProj = projects.find((p) => p.id === target.id);
              const displayName = matchedProj?.name || target.name;
              const isAlreadyCurrent = currentProjectId === target.id;
              return (
                <div
                  key={target.id}
                  data-testid="switch-project-action-card"
                  className="p-3 rounded-xl border border-indigo-200 dark:border-indigo-500/35 bg-indigo-50/70 dark:bg-indigo-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                      <FolderGit2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-indigo-950 dark:text-indigo-100 truncate">
                        Рекомендуемый проект: {displayName}
                      </div>
                      {matchedProj?.path && (
                        <div className="text-[11px] font-mono text-indigo-700/75 dark:text-indigo-300/75 truncate">
                          {matchedProj.path}
                        </div>
                      )}
                    </div>
                  </div>
                  {isAlreadyCurrent ? (
                    <span className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 shrink-0 self-start sm:self-center">
                      Уже открыт
                    </span>
                  ) : (
                    <button
                      type="button"
                      data-testid="switch-project-action-btn"
                      onClick={() => onSwitchProject(target.id)}
                      className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer shrink-0 shadow-xs active:scale-[0.98]"
                    >
                      <span>Перейти в «{displayName}»</span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Interactive Questions & Options Card */}
        {interactiveQuestions.length > 0 && (
          <InteractiveQuestionsCard
            questions={interactiveQuestions}
            isStreaming={isStreaming}
            disabled={disabled}
            isHistoric={isHistoric}
            onSelectOption={onSelectOption}
          />
        )}
      </div>

      <MarkdownViewerModal
        isOpen={Boolean(mdViewer)}
        source={mdViewer?.src || null}
        title={mdViewer?.name}
        onClose={() => setMdViewer(null)}
      />
    </div>
  );
};
