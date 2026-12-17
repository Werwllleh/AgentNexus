import React, { useEffect, useMemo, useState } from 'react';
import { marked } from 'marked';
import hljs from 'highlight.js';
import { sanitizeHtml } from '../services/sanitizeHtml.ts';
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
  Film,
  Download,
  ExternalLink,
  Image as ImageIcon,
  FolderGit2,
  ArrowRight,
  Cpu,
  X,
  Presentation,
  Table2,
  Quote
} from 'lucide-react';
import { Message, Project } from '../types.ts';
import { ToolAccordion } from './ToolAccordion.tsx';
import { InteractiveQuestionsCard } from './InteractiveQuestionsCard.tsx';
import { MarkdownViewerModal } from './MarkdownViewerModal.tsx';
import {
  DocumentStudioModal,
  detectStudioDocKind,
  downloadExportedSandboxFile,
  getExportFormatForKind,
  StudioDocKind
} from './DocumentStudioModal.tsx';
import { InlineSlideDeckCard } from './InlineSlideDeckCard.tsx';
import { InlineDocCard } from './InlineDocCard.tsx';
import { InlineSheetCard } from './InlineSheetCard.tsx';
import { AgentPlanCard } from './AgentPlanCard.tsx';
import { ExecutionErrorCard } from './ExecutionErrorCard.tsx';
import { formatCompactTokens } from './TokenStatsPanel.tsx';
import { extractInteractiveQuestions, parseStructuredAnswers } from '../services/interactiveQuestions.ts';
import { BrandOrbitalLogo } from './BrandOrbitalLogo.tsx';
import { extractAgentPlan } from '../services/agentPlan.ts';
import { parseExecutionError } from '../services/executionError.ts';
import { reportUxTelemetry } from '../services/api.ts';
import { buildProcessSummary } from '../services/processSummary.ts';
import { parseQuotedUserMessage } from '../services/messageQuotes.ts';

const MARKDOWN_EXTS = new Set(['md', 'markdown', 'mdx']);
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'avif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv']);
const MEDIA_AND_DOC_EXTS = new Set([
  // Media
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'ico', 'avif',
  'mp4', 'mov', 'webm', 'm4v', 'ogv', 'mkv', 'avi',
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
  conversationId?: string | null;
  onSwitchProject?: (projectId: string) => void;
  onContinueInCurrentProject?: () => void;
  onRetry?: () => void;
  onOpenAccounts?: () => void;
  suppressInteractiveQuestions?: boolean;
  onQuote?: (text: string, author: 'Агент' | 'Вы', messageId: string) => void;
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
        const cleanPath = decodeURIComponent(src.slice('file://'.length)).split('#')[0];
        src = `/api/fs/raw?path=${encodeURIComponent(cleanPath)}`;
      } else if (src.startsWith('/home/')) {
        const cleanPath = src.split('#')[0];
        src = `/api/fs/raw?path=${encodeURIComponent(cleanPath)}`;
      }

      const alt = text || title || 'Изображение';
      const downloadUrl = `${src}${src.includes('?') ? '&download=1' : '?download=true'}`;

      return `<div class="chat-image-card my-3 p-2 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#121520] max-w-xl shadow-xs">
  <div class="relative group rounded-xl overflow-hidden bg-black/10 dark:bg-black/30 flex items-center justify-center">
    <img src="${src}" alt="${alt}" class="w-full h-auto max-h-96 object-contain rounded-xl transition duration-200 cursor-zoom-in" loading="lazy" />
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
      const isImageFile = IMAGE_EXTS.has(ext);
      const isVideoFile = VIDEO_EXTS.has(ext);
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

      // 1b. Local / uploaded image links (.png, .jpg, .webp, etc.) -> open built-in Lightbox viewer on click
      if (
        isImageFile &&
        (rawHref.startsWith('file:///') ||
          rawHref.startsWith('/api/chats/uploads/') ||
          rawHref.startsWith('/api/chats/user-files/') ||
          rawHref.startsWith('/home/'))
      ) {
        let imgUrl = rawHref;
        if (imgUrl.includes('/server/data/chats/uploads/')) {
          const fn = imgUrl.split('/server/data/chats/uploads/').pop()?.split('#')[0];
          imgUrl = `/api/chats/uploads/${fn}`;
        } else if (imgUrl.includes('/server/data/chats/users/')) {
          const fn = imgUrl.split('/').pop()?.split('#')[0];
          imgUrl = `/api/chats/user-files/${fn}`;
        } else if (imgUrl.startsWith('file:///')) {
          const cleanPath = decodeURIComponent(imgUrl.slice('file://'.length)).split('#')[0];
          imgUrl = `/api/fs/raw?path=${encodeURIComponent(cleanPath)}`;
        } else if (imgUrl.startsWith('/home/')) {
          const cleanPath = imgUrl.split('#')[0];
          imgUrl = `/api/fs/raw?path=${encodeURIComponent(cleanPath)}`;
        }
        const plainLabel = text.replace(/<[^>]+>/g, '').trim() || 'image.png';
        const safeUrl = escapeHtmlAttr(encodeURIComponent(imgUrl));
        const safeRawUrl = escapeHtmlAttr(imgUrl);
        const safeLabel = escapeHtmlAttr(encodeURIComponent(plainLabel));
        const safeAttrLabel = escapeHtmlAttr(plainLabel);
        return `<a href="#img-view" data-img-viewer-url="${safeUrl}" data-img-viewer-name="${safeLabel}" title="Открыть ${safeAttrLabel}" class="img-viewer-link group flex flex-col w-full min-w-0 rounded-xl overflow-hidden border border-zinc-200/90 dark:border-white/10 bg-zinc-50 dark:bg-[#141722] hover:border-indigo-400/70 dark:hover:border-indigo-400/50 shadow-2xs hover:shadow-md transition cursor-pointer no-underline">
          <span class="relative block w-full aspect-[4/3] bg-zinc-100 dark:bg-black/40 overflow-hidden">
            <img src="${safeRawUrl}" alt="${safeAttrLabel}" loading="lazy" class="w-full h-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.03]" />
          </span>
          <span class="px-1.5 py-1 flex items-center gap-1 text-[10px] font-mono text-zinc-700 dark:text-zinc-300 bg-white/90 dark:bg-[#141722] min-w-0">
            <span class="truncate">${text}</span>
          </span>
        </a>`;
      }

      // 1c. Local / uploaded video links (.mp4, .webm, .mov, .m4v, .ogv) -> inline HTML5 video player
      if (
        isVideoFile &&
        (rawHref.startsWith('file:///') ||
          rawHref.startsWith('/api/chats/uploads/') ||
          rawHref.startsWith('/api/chats/user-files/') ||
          rawHref.startsWith('/home/'))
      ) {
        let videoUrl = rawHref;
        if (videoUrl.includes('/server/data/chats/uploads/')) {
          const fn = videoUrl.split('/server/data/chats/uploads/').pop()?.split('#')[0];
          videoUrl = `/api/chats/uploads/${fn}`;
        } else if (videoUrl.includes('/server/data/chats/users/')) {
          const fn = videoUrl.split('/').pop()?.split('#')[0];
          videoUrl = `/api/chats/user-files/${fn}`;
        } else if (videoUrl.startsWith('file:///')) {
          const cleanPath = decodeURIComponent(videoUrl.slice('file://'.length)).split('#')[0];
          videoUrl = `/api/fs/raw?path=${encodeURIComponent(cleanPath)}`;
        } else if (videoUrl.startsWith('/home/')) {
          const cleanPath = videoUrl.split('#')[0];
          videoUrl = `/api/fs/raw?path=${encodeURIComponent(cleanPath)}`;
        }
        const plainLabel = text.replace(/<[^>]+>/g, '').trim() || 'video.mp4';
        const safeRawUrl = escapeHtmlAttr(videoUrl);
        const dlHref = escapeHtmlAttr(`${videoUrl}${videoUrl.includes('?') ? '&download=1' : '?download=true'}`);
        const safeAttrLabel = escapeHtmlAttr(plainLabel);
        return `<div data-testid="agent-video-card" class="chat-video-card my-3 rounded-2xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-zinc-950 max-w-lg w-full shadow-xs">
          <video controls playsinline preload="metadata" src="${safeRawUrl}" class="w-full max-h-80 bg-black block"></video>
          <div class="px-3 py-2 flex items-center justify-between gap-2 text-[11px] bg-zinc-50 dark:bg-[#121520] border-t border-zinc-200/80 dark:border-zinc-800 font-mono">
            <span class="truncate text-zinc-700 dark:text-zinc-300" title="${safeAttrLabel}">${text}</span>
            <a href="${dlHref}" download="${safeAttrLabel}" class="text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 font-sans font-medium no-underline">↓ Скачать</a>
          </div>
        </div>`;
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

// Group inline .img-viewer-link thumbnails into a clean responsive 3-col (mobile) / 4-5-col (desktop) grid
function groupImageThumbnails(html: string): string {
  if (!html || !html.includes('img-viewer-link') || typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return html;
  }
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const containers = new Set<Element>();
    doc.querySelectorAll('a.img-viewer-link').forEach((link) => {
      if (link.parentElement) containers.add(link.parentElement);
    });

    containers.forEach((parent) => {
      const directLinks = Array.from(parent.children).filter(
        (child) => child.tagName === 'A' && child.classList.contains('img-viewer-link')
      );
      if (directLinks.length === 0) return;

      const grid = doc.createElement('div');
      grid.setAttribute('data-testid', 'img-thumbs-grid');
      grid.className = 'img-thumbs-grid grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 gap-2 mt-2 mb-1';

      // Remove stray separator punctuation text nodes (commas, dots, semicolons, "и") adjacent to extracted links
      const firstLink = directLinks[0];
      let cursor: ChildNode | null = firstLink;
      while (cursor) {
        const next = cursor.nextSibling;
        if (cursor.nodeType === Node.ELEMENT_NODE && (cursor as Element).classList.contains('img-viewer-link')) {
          grid.appendChild(cursor);
        } else if (cursor.nodeType === Node.TEXT_NODE) {
          const t = (cursor.textContent || '').trim();
          if (!t || /^[,.;•·/\\|—–-]+$/.test(t) || t === 'и') {
            cursor.remove();
          } else {
            break;
          }
        } else {
          break;
        }
        cursor = next;
      }

      if (grid.children.length > 0) {
        parent.appendChild(grid);
      }
    });

    return doc.body.innerHTML;
  } catch {
    return html;
  }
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
  conversationId = null,
  onSwitchProject,
  onContinueInCurrentProject,
  onRetry,
  onOpenAccounts,
  suppressInteractiveQuestions = false,
  onQuote
}) => {
  const [copied, setCopied] = useState(false);
  const [tokenDetailsOpen, setTokenDetailsOpen] = useState(false);
  const [mdViewer, setMdViewer] = useState<{ src: string; name?: string } | null>(null);
  const [studioModal, setStudioModal] = useState<{ src: string; filename: string; kind: StudioDocKind } | null>(null);
  const [exportingDoc, setExportingDoc] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; name: string } | null>(null);

  useEffect(() => {
    if (!lightboxImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxImage(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxImage]);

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

  // Extract downloadable/editable sandbox studio documents referenced in the assistant message
  const studioDocs = useMemo(() => {
    if (isUser || !cleanContent) return [] as Array<{ filename: string; src: string; kind: StudioDocKind }>;
    const found: Array<{ filename: string; src: string; kind: StudioDocKind }> = [];
    const seen = new Set<string>();
    const re = /\/api\/chats\/user-files\/([a-zA-Z0-9_.\-%]+)/g;
    for (const m of cleanContent.matchAll(re)) {
      const rawName = decodeURIComponent(m[1] || '').split('?')[0];
      const kind = detectStudioDocKind(rawName);
      if (kind && !seen.has(rawName)) {
        seen.add(rawName);
        found.push({
          filename: rawName,
          src: `/api/chats/user-files/${encodeURIComponent(rawName)}`,
          kind
        });
      }
    }
    return found;
  }, [isUser, cleanContent]);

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

  const parsedError = useMemo(() => {
    if (isUser) return null;
    return parseExecutionError(cleanContent || '', message.status);
  }, [isUser, cleanContent, message.status]);

  const rawCleanContent = cleanContent;
  const effectiveContent =
    message.status === 'streaming' && rawCleanContent.trim() === 'Сессия была завершена или прервана.'
      ? ''
      : rawCleanContent;
  const markdownContent = parsedError ? parsedError.leadingContent : effectiveContent;

  const htmlContent = useMemo(() => {
    if (isUser) return '';
    try {
      const normalized = normalizeChatFileUrls(markdownContent || '');
      const raw = marked.parse(normalized) as string;
      return groupImageThumbnails(sanitizeHtml(raw));
    } catch {
      return markdownContent || '';
    }
  }, [markdownContent, isUser]);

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
      const isVideo = VIDEO_EXTS.has(ext);
      const isMd = MARKDOWN_EXTS.has(ext);
      const isDownloadableDoc = MEDIA_AND_DOC_EXTS.has(ext);
      return {
        name,
        sizeStr,
        filename,
        isImg,
        isVideo,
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

  const agentPlan = useMemo(() => {
    if (isUser) return null;
    return extractAgentPlan(message.steps);
  }, [isUser, message.steps]);

  const handleCopyMessage = () => {
    navigator.clipboard.writeText(cleanContent || message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Delegated click handler for code block copy buttons, .md file viewer links & image viewer links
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

    const imgLink = (e.target as HTMLElement).closest('.img-viewer-link') as HTMLElement | null;
    if (imgLink) {
      e.preventDefault();
      e.stopPropagation();
      const rawUrl = imgLink.dataset.imgViewerUrl ? decodeURIComponent(imgLink.dataset.imgViewerUrl) : '';
      const rawName = imgLink.dataset.imgViewerName ? decodeURIComponent(imgLink.dataset.imgViewerName) : 'Изображение';
      if (rawUrl) {
        setLightboxImage({ url: rawUrl, name: rawName });
      }
      return;
    }

    const cardImg = (e.target as HTMLElement).closest('.chat-image-card img') as HTMLImageElement | null;
    if (cardImg && cardImg.src) {
      e.preventDefault();
      e.stopPropagation();
      setLightboxImage({ url: cardImg.src, name: cardImg.alt || 'Изображение' });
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

  const processSummary = useMemo(
    () =>
      buildProcessSummary(
        message.steps || [],
        agentPlan,
        totalDuration,
        hasThinking,
        thinkingText?.length || 0
      ),
    [message.steps, agentPlan, totalDuration, hasThinking, thinkingText]
  );

  if (isUser) {
    const structuredAnswers = parseStructuredAnswers(cleanUserPrompt);
    const inlineTokenRe = /\[\[INLINE_ATTACH:(\d+)\|([^\]]+)\]\]/g;
    const inlineMatches = Array.from(cleanUserPrompt.matchAll(inlineTokenRe));
    const hasInlineAttachments = inlineMatches.length > 0;
    const usedInlineIndices = new Set<number>(inlineMatches.map((m) => Number(m[1]) - 1));
    const trailingAttachments = userAttachments.filter((_, idx) => !usedInlineIndices.has(idx));

    const renderAnswerTextWithLinks = (text: string) => {
      const parts = text.split(/(https?:\/\/[^\s)]+)/g);
      return parts.map((part, idx) =>
        /^https?:\/\//.test(part) ? (
          <a
            key={idx}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="text-indigo-700 dark:text-indigo-300 underline decoration-indigo-400/60 hover:decoration-indigo-600 break-all"
          >
            {part}
          </a>
        ) : (
          <React.Fragment key={idx}>{part}</React.Fragment>
        )
      );
    };

    const { quotes: userQuotes, body: userPromptBody } = parseQuotedUserMessage(cleanUserPrompt);

    const renderUserPromptWithInlineFiles = () => {
      if (!hasInlineAttachments) {
        return (
          <div className="space-y-2">
            {userQuotes.length > 0 && (
              <div data-testid="message-quotes-list" className="space-y-2">
                {userQuotes.map((q, qi) => (
                  <div
                    key={qi}
                    data-testid="message-quote-card"
                    className="rounded-xl bg-white/75 dark:bg-black/25 border border-indigo-200/70 dark:border-indigo-400/20 border-l-2 border-l-indigo-500 dark:border-l-sky-400 px-3 py-2 text-[12.5px] leading-snug text-zinc-700 dark:text-zinc-300"
                  >
                    <div className="flex items-center gap-1 text-[10.5px] font-semibold text-indigo-600 dark:text-sky-300 mb-0.5">
                      <Quote className="w-3 h-3 shrink-0" />
                      <span>{q.author}</span>
                    </div>
                    <div className="whitespace-pre-wrap break-words line-clamp-4">{q.text}</div>
                    {q.comment && (
                      <div
                        data-testid="message-quote-comment"
                        className="mt-2 pt-1.5 border-t border-indigo-200/60 dark:border-white/10 text-[13.5px] font-medium text-zinc-900 dark:text-zinc-50 whitespace-pre-wrap break-words"
                      >
                        {q.comment}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            {userPromptBody && (
              <div className="text-zinc-900 dark:text-zinc-100 font-sans">{userPromptBody}</div>
            )}
          </div>
        );
      }

      const nodes: React.ReactNode[] = [];
      let lastIndex = 0;
      inlineMatches.forEach((match, mIdx) => {
        const start = match.index ?? 0;
        if (start > lastIndex) {
          const textChunk = cleanUserPrompt.slice(lastIndex, start).replace(/^\n+|\n+$/g, (s) => (s.length > 1 ? '\n' : s));
          if (textChunk.trim() || textChunk === '\n') {
            nodes.push(
              <span key={`txt-${mIdx}`} className="text-zinc-900 dark:text-zinc-100 font-sans">
                {textChunk}
              </span>
            );
          }
        }
        const attIdx = Number(match[1]) - 1;
        const fallbackName = match[2];
        const att = userAttachments[attIdx];
        if (att && att.isImg) {
          nodes.push(
            <div key={`att-${mIdx}`} className="my-2">
              <button
                type="button"
                data-testid="inline-user-image-card"
                onClick={() => setLightboxImage({ url: att.url, name: att.name })}
                className="group relative block rounded-2xl overflow-hidden border border-zinc-200/90 dark:border-white/15 bg-zinc-200/75 dark:bg-zinc-900/80 shadow-xs max-w-[280px] w-full text-left cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-indigo-500"
                title={`Открыть ${att.name}`}
              >
                <img
                  src={att.url}
                  alt={att.name}
                  className="w-full h-[155px] object-contain bg-zinc-100/90 dark:bg-zinc-950/70 transition-transform duration-200 group-hover:scale-[1.02]"
                  loading="lazy"
                />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/70 via-black/30 to-transparent flex items-end px-3 pb-2">
                  <span className="text-xs font-medium text-white truncate drop-shadow-xs">
                    {att.name}
                  </span>
                </div>
              </button>
            </div>
          );
        } else if (att && att.isVideo) {
          nodes.push(
            <div key={`att-${mIdx}`} className="my-2 w-full max-w-[360px]">
              <div
                data-testid="inline-user-video-card"
                className="rounded-2xl overflow-hidden border border-zinc-200/90 dark:border-white/15 bg-zinc-950 shadow-xs w-full"
              >
                <video
                  controls
                  playsInline
                  preload="metadata"
                  src={att.url}
                  data-testid="inline-user-video-player"
                  className="w-full max-h-[240px] bg-black block"
                />
                <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] bg-white/95 dark:bg-zinc-900/95 border-t border-zinc-200/80 dark:border-white/10">
                  <div className="min-w-0 flex items-center gap-1.5 text-zinc-700 dark:text-zinc-200 font-mono">
                    <Film className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                    <span className="truncate font-medium" title={att.name}>{att.name}</span>
                    <span className="text-[10px] text-zinc-400 shrink-0">{att.sizeStr}</span>
                  </div>
                  <a
                    href={`${att.url}?download=true`}
                    download={att.name}
                    className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 font-sans font-medium"
                    title={`Скачать ${att.name}`}
                  >
                    <Download className="w-3 h-3" />
                    <span>Скачать</span>
                  </a>
                </div>
              </div>
            </div>
          );
        } else if (att) {
          nodes.push(
            <div
              key={`att-${mIdx}`}
              className="my-1.5 inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl border border-zinc-200 dark:border-white/15 bg-white/85 dark:bg-zinc-900/80 text-xs font-mono"
            >
              <FileText className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              <span className="truncate max-w-[200px] font-medium text-zinc-800 dark:text-zinc-200">{att.name}</span>
              <span className="text-[10px] text-zinc-400">{att.sizeStr}</span>
            </div>
          );
        } else {
          nodes.push(
            <span key={`att-${mIdx}`} className="inline-flex items-center px-2 py-0.5 mx-1 rounded-lg bg-white/70 dark:bg-zinc-800 text-xs font-mono text-zinc-600 dark:text-zinc-300">
              {fallbackName}
            </span>
          );
        }
        lastIndex = start + match[0].length;
      });

      if (lastIndex < cleanUserPrompt.length) {
        const tail = cleanUserPrompt.slice(lastIndex).replace(/^\n+/, '');
        if (tail.trim()) {
          nodes.push(
            <div key="txt-tail" className="text-zinc-900 dark:text-zinc-100 font-sans mt-1">
              {tail}
            </div>
          );
        }
      }

      return <div className="space-y-0.5">{nodes}</div>;
    };

    return (
      <div data-testid="user-card" data-message-card="true" data-message-id={message.id} data-role="user" className="flex flex-col items-end my-4 w-full group">
        <div className="flex items-center gap-1.5 mb-1 px-1">
          {onQuote && userPromptBody.trim() && (
            <button
              type="button"
              data-testid="quote-message-btn"
              onClick={() => onQuote(userPromptBody.trim(), 'Вы', message.id)}
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity flex items-center gap-1 text-[10.5px] text-zinc-400 hover:text-indigo-600 dark:hover:text-sky-300 px-1.5 py-0.5 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800/80 cursor-pointer"
              title="Цитировать сообщение"
            >
              <Quote className="w-3 h-3" />
              <span>Цитировать</span>
            </button>
          )}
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
        <div
          className={`${
            structuredAnswers || hasInlineAttachments ? 'w-full sm:max-w-[85%]' : 'max-w-[88%] sm:max-w-[78%]'
          } bg-indigo-50/85 dark:bg-indigo-500/15 border border-indigo-200/70 dark:border-indigo-400/20 text-zinc-900 dark:text-zinc-100 px-4 py-3 rounded-2xl rounded-tr-sm text-[15.5px] sm:text-base leading-relaxed whitespace-pre-wrap font-sans break-words overflow-hidden relative shadow-2xs`}
        >
          {structuredAnswers ? (
            <div
              data-testid="user-qa-answers-card"
              className="divide-y divide-indigo-200/70 dark:divide-indigo-400/20 -my-1 whitespace-normal"
            >
              {structuredAnswers.items.map((item) => (
                <div key={`${item.number}-${item.question}`} className="py-2.5 first:pt-1 last:pb-1 space-y-1">
                  <div className="text-[12.5px] leading-snug text-zinc-500 dark:text-zinc-400">
                    {item.number}. {item.question}
                  </div>
                  <div className="text-[14px] sm:text-[14.5px] font-semibold leading-snug text-zinc-900 dark:text-zinc-50 break-words">
                    {renderAnswerTextWithLinks(item.answer)}
                  </div>
                </div>
              ))}
              {structuredAnswers.extraComment && (
                <div className="py-2.5 last:pb-1 space-y-1">
                  <div className="text-[12px] leading-snug text-zinc-500 dark:text-zinc-400">
                    Дополнительно
                  </div>
                  <div className="text-[14px] font-medium leading-snug text-zinc-800 dark:text-zinc-100 break-words">
                    {renderAnswerTextWithLinks(structuredAnswers.extraComment)}
                  </div>
                </div>
              )}
            </div>
          ) : (
            renderUserPromptWithInlineFiles()
          )}

          {/* User attached files tray (only for non-inlined legacy attachments) */}
          {trailingAttachments.length > 0 && (
            <div data-testid="user-attachments-tray" className="mt-2 pt-2 border-t border-zinc-200/80 dark:border-zinc-700/60 flex flex-wrap gap-2">
              {trailingAttachments.map((att, i) => (
                <div key={i} className="rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-700 bg-white/80 dark:bg-zinc-900/70 text-xs">
                  {att.isImg ? (
                    <div className="relative group max-w-[220px]">
                      <button
                        type="button"
                        onClick={() => setLightboxImage({ url: att.url, name: att.name })}
                        className="block w-full cursor-pointer"
                        title={`Открыть ${att.name}`}
                      >
                        <img
                          src={att.url}
                          alt={att.name}
                          className="w-full h-auto max-h-40 object-cover transition-transform duration-150 group-hover:scale-[1.02]"
                          loading="lazy"
                        />
                      </button>
                      <div className="p-1.5 flex items-center justify-between text-[10px] text-zinc-600 dark:text-zinc-300 bg-zinc-100/90 dark:bg-black/60">
                        <span className="truncate max-w-[120px] font-mono" title={att.name}>{att.name}</span>
                        <a href={`${att.url}?download=true`} download className="text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 ml-1 font-medium">
                          Скачать
                        </a>
                      </div>
                    </div>
                  ) : att.isVideo ? (
                    <div data-testid="trailing-user-video-card" className="w-full max-w-[320px] bg-zinc-950">
                      <video
                        controls
                        playsInline
                        preload="metadata"
                        src={att.url}
                        data-testid="trailing-user-video-player"
                        className="w-full max-h-[220px] bg-black block"
                      />
                      <div className="px-2 py-1.5 flex items-center justify-between gap-2 text-[10.5px] text-zinc-600 dark:text-zinc-300 bg-zinc-100/95 dark:bg-zinc-900/95 border-t border-zinc-200/80 dark:border-zinc-800">
                        <div className="min-w-0 flex items-center gap-1.5 font-mono">
                          <Film className="w-3 h-3 text-indigo-500 shrink-0" />
                          <span className="truncate max-w-[145px]" title={att.name}>{att.name}</span>
                          <span className="text-[9.5px] text-zinc-400 shrink-0">{att.sizeStr}</span>
                        </div>
                        <a href={`${att.url}?download=true`} download={att.name} className="text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 font-sans font-medium">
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
        {lightboxImage && (
          <div
            data-testid="image-lightbox-modal"
            role="dialog"
            aria-modal="true"
            aria-label={lightboxImage.name}
            onClick={() => setLightboxImage(null)}
            className="fixed inset-0 z-[140] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-[92vw] max-h-[90vh] flex flex-col items-center gap-3"
            >
              <div className="w-full flex items-center justify-between gap-4 px-3 py-2 rounded-xl bg-zinc-900/90 border border-white/10 text-xs text-zinc-100">
                <span className="font-mono truncate max-w-[55vw]">{lightboxImage.name}</span>
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={lightboxImage.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-white/10 text-zinc-200 transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Открыть</span>
                  </a>
                  <a
                    href={`${lightboxImage.url}${lightboxImage.url.includes('?') ? '&download=1' : '?download=true'}`}
                    download
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-white/10 text-emerald-300 transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Скачать</span>
                  </a>
                  <button
                    type="button"
                    data-testid="image-lightbox-close"
                    onClick={() => setLightboxImage(null)}
                    className="p-1 rounded-lg hover:bg-white/15 text-zinc-300 hover:text-white transition cursor-pointer"
                    aria-label="Закрыть просмотр"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <img
                src={lightboxImage.url}
                alt={lightboxImage.name}
                className="max-w-[90vw] max-h-[78vh] object-contain rounded-xl shadow-2xl border border-white/10 bg-zinc-950"
              />
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="assistant-card"
      data-message-card="true"
      data-message-id={message.id}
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
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] ${
                  parsedError?.kind === 'quota' || parsedError?.kind === 'unavailable'
                    ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                }`}
              >
                <AlertCircle className="w-3 h-3" />
                {parsedError?.kind === 'quota' ? 'лимит' : 'ошибка'}
              </span>
            )}
            {relativeTime && (
              <span className="text-[10.5px] text-zinc-400 dark:text-zinc-500 hidden sm:inline">
                {relativeTime}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {onQuote && message.content?.trim() && (
              <button
                type="button"
                data-testid="quote-message-btn"
                onClick={() => {
                  const sel = typeof window !== 'undefined' ? window.getSelection()?.toString().trim() : '';
                  const snippet = sel && sel.length >= 2 ? sel : message.content.trim().slice(0, 320);
                  onQuote(snippet, 'Агент', message.id);
                }}
                className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex items-center gap-1 text-zinc-400 hover:text-indigo-600 dark:hover:text-sky-300 px-1.5 py-0.5 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800/80 cursor-pointer"
                title="Цитировать ответ (или выделенный текст)"
              >
                <Quote className="w-3 h-3" />
                <span className="text-[10.5px]">Цитировать</span>
              </button>
            )}
            <button
              onClick={handleCopyMessage}
              className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex items-center gap-1 text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 px-1.5 py-0.5 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800/80 cursor-pointer"
              title="Скопировать ответ"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
              <span className="text-[10.5px]">{copied ? 'Скопировано' : 'Копировать'}</span>
            </button>
          </div>
        </div>

        {/* Persistent Agent Plan Card (hidden while streaming because the live dock above PromptInput already displays it) */}
        {agentPlan && !isStreaming && (
          <AgentPlanCard
            plan={agentPlan}
            isRunning={isProcessActive}
            variant="message"
            defaultExpanded={!isProcessActive && !agentPlan.allCompleted}
            testId="message-agent-plan"
          />
        )}

        {/* Unified Foldable Process & Reasoning Block - Airy minimalist summary */}
        {hasProcess && (
          <div
            data-testid="process-collapse-block"
            className={`mb-2.5 rounded-xl overflow-hidden text-xs transition-all ${
              isProcessExpanded
                ? 'border border-zinc-200 dark:border-zinc-800/80 bg-zinc-50/75 dark:bg-[#12151f] shadow-2xs'
                : 'border border-transparent'
            }`}
          >
            <button
              type="button"
              data-testid="process-collapse-header"
              onClick={() => setIsProcessExpanded(!isProcessExpanded)}
              className={`w-full flex items-center justify-between text-left transition select-none cursor-pointer ${
                isProcessExpanded
                  ? 'px-3.5 py-2.5 hover:bg-zinc-100/70 dark:hover:bg-white/5'
                  : 'px-1 py-1.5 rounded-lg hover:bg-zinc-100/80 dark:hover:bg-white/[0.04]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0 flex-1 mr-2">
                {isProcessExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                )}

                <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap sm:flex-nowrap">
                  <span
                    data-testid="process-summary-text"
                    className="text-[12.5px] font-medium text-zinc-600 dark:text-zinc-400 truncate"
                    title={processSummary.text}
                  >
                    {processSummary.text}
                  </span>

                  {processSummary.nonZeroExitCount > 0 && (
                    <span
                      data-testid="process-nonzero-badge"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-100 dark:bg-zinc-800/90 border border-zinc-200/80 dark:border-zinc-700/80 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 shrink-0"
                    >
                      <AlertCircle className="w-3 h-3 text-zinc-500 dark:text-zinc-400 shrink-0" />
                      <span>
                        {processSummary.nonZeroExitCount}{' '}
                        {processSummary.nonZeroExitCount === 1
                          ? 'шаг с ненулевым кодом'
                          : processSummary.nonZeroExitCount >= 2 && processSummary.nonZeroExitCount <= 4
                          ? 'шага с ненулевым кодом'
                          : 'шагов с ненулевым кодом'}
                      </span>
                    </span>
                  )}
                </div>
              </div>

              {isProcessActive && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30 font-mono">
                    <BrandOrbitalLogo variant="loader" sizePx={14} animated />
                    <span>в процессе</span>
                  </span>
                </div>
              )}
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
        {markdownContent ? (
          <div
            data-testid="message-result-content"
            className="markdown-body overflow-x-hidden break-words max-w-full text-sm leading-relaxed"
            dangerouslySetInnerHTML={{ __html: htmlContent }}
          />
        ) : parsedError ? null : isProcessActive ? null : hasSteps ? (
          <div className="text-zinc-500 dark:text-zinc-400 text-xs font-mono py-1">
            Действия успешно выполнены.
          </div>
        ) : (
          <div className="text-zinc-400 dark:text-zinc-500 text-xs italic font-mono py-1">
            Сессия была завершена без текстового вывода.
          </div>
        )}

        {parsedError && (
          <ExecutionErrorCard
            error={parsedError}
            disabled={disabled}
            onRetry={onRetry}
            onOpenAccounts={onOpenAccounts}
          />
        )}

        {isProcessActive && markdownContent && (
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
                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
                      {onContinueInCurrentProject && (
                        <button
                          type="button"
                          data-testid="continue-current-project-btn"
                          onClick={() => {
                            reportUxTelemetry({
                              category: 'project_guard',
                              eventType: 'runtime_continue',
                              projectId: currentProjectId,
                              conversationId,
                              messageId: message.id,
                              sourceBranch: 'runtime_boundary',
                              details: {
                                suggestedProjectId: target.id,
                                suggestedProjectName: displayName
                              }
                            });
                            onContinueInCurrentProject();
                          }}
                          className="px-3 py-2 rounded-xl border border-indigo-300/80 dark:border-indigo-400/40 bg-white/85 dark:bg-slate-900/60 hover:bg-indigo-100/70 dark:hover:bg-indigo-500/20 text-indigo-800 dark:text-indigo-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer shrink-0 active:scale-[0.98]"
                        >
                          <span>Продолжить здесь</span>
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="switch-project-action-btn"
                        onClick={() => {
                          reportUxTelemetry({
                            category: 'project_guard',
                            eventType: 'runtime_switch',
                            projectId: currentProjectId,
                            conversationId,
                            messageId: message.id,
                            sourceBranch: 'runtime_boundary',
                            details: {
                              suggestedProjectId: target.id,
                              suggestedProjectName: displayName
                            }
                          });
                          onSwitchProject(target.id);
                        }}
                        className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer shrink-0 shadow-xs active:scale-[0.98]"
                      >
                        <span>Перейти в «{displayName}»</span>
                        <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Built-in Document Studio Cards (Inline + True-Fullscreen Canvas for Slides, Word, Excel) */}
        {studioDocs.length > 0 && (
          <div className="mt-3 space-y-3" data-testid="document-studio-cards">
            {studioDocs.map((doc) => {
              if (doc.kind === 'slides') {
                return (
                  <InlineSlideDeckCard
                    key={doc.filename}
                    src={doc.src}
                    filename={doc.filename}
                  />
                );
              }
              if (doc.kind === 'sheet') {
                return (
                  <InlineSheetCard
                    key={doc.filename}
                    src={doc.src}
                    filename={doc.filename}
                  />
                );
              }
              return (
                <InlineDocCard
                  key={doc.filename}
                  src={doc.src}
                  filename={doc.filename}
                />
              );
            })}
          </div>
        )}

        {/* Interactive Questions & Options Card (inline fallback when not docked above composer) */}
        {!suppressInteractiveQuestions && interactiveQuestions.length > 0 && (
          <InteractiveQuestionsCard
            questions={interactiveQuestions}
            isStreaming={isStreaming}
            disabled={disabled}
            isHistoric={isHistoric}
            onSelectOption={onSelectOption}
            telemetryContext={{
              projectId: currentProjectId,
              conversationId,
              messageId: message.id
            }}
          />
        )}

        {/* Compact Per-Turn Token Usage Badge */}
        {!isStreaming &&
          message.tokenUsage &&
          message.tokenUsage.inputTokens +
            message.tokenUsage.cacheReadTokens +
            message.tokenUsage.outputTokens >
            0 && (() => {
            const tu = message.tokenUsage;
            const denom = tu.inputTokens + tu.cacheReadTokens;
            const hitPct = denom > 0 ? Math.round((tu.cacheReadTokens / denom) * 100) : 0;
            const modelEntries = tu.models ? Object.entries(tu.models) : [];
            const hitColorClass =
              hitPct >= 95
                ? 'text-emerald-600 dark:text-emerald-400'
                : hitPct >= 85
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-rose-600 dark:text-rose-400';

            return (
              <div className="mt-2 pt-1.5" data-testid="message-token-usage-wrap">
                <button
                  type="button"
                  data-testid="message-token-usage"
                  onClick={() => setTokenDetailsOpen((v) => !v)}
                  title="Показать подробный расход токенов за этот ход"
                  className="inline-flex items-center flex-wrap gap-x-2 gap-y-0.5 px-2.5 py-1 rounded-xl border border-zinc-200/75 dark:border-white/[0.08] bg-zinc-50/80 dark:bg-white/[0.03] hover:bg-zinc-100/90 dark:hover:bg-white/[0.06] text-[11px] font-mono text-zinc-500 dark:text-zinc-400 transition cursor-pointer max-w-full"
                >
                  <Cpu className="w-3 h-3 text-indigo-500/80 shrink-0" />
                  <span>
                    in <strong className="text-zinc-700 dark:text-zinc-200 font-semibold">{formatCompactTokens(tu.inputTokens)}</strong>
                  </span>
                  <span className="text-zinc-300 dark:text-zinc-600">·</span>
                  <span>
                    cache {formatCompactTokens(tu.cacheReadTokens)}{' '}
                    <span className={`font-semibold ${hitColorClass}`}>({hitPct}%)</span>
                  </span>
                  <span className="text-zinc-300 dark:text-zinc-600">·</span>
                  <span>
                    out <strong className="text-zinc-700 dark:text-zinc-200 font-semibold">{formatCompactTokens(tu.outputTokens)}</strong>
                  </span>
                  {tu.stepsCount > 1 && (
                    <>
                      <span className="text-zinc-300 dark:text-zinc-600">·</span>
                      <span>{tu.stepsCount} ш.</span>
                    </>
                  )}
                  {tu.isOrchestrator && (
                    <span className="px-1.5 py-0.2 rounded bg-purple-500/15 text-purple-700 dark:text-purple-300 text-[10px] font-sans font-semibold">
                      орк.
                    </span>
                  )}
                  {tokenDetailsOpen ? (
                    <ChevronDown className="w-3 h-3 shrink-0 opacity-70" />
                  ) : (
                    <ChevronRight className="w-3 h-3 shrink-0 opacity-70" />
                  )}
                </button>

                {tokenDetailsOpen && (
                  <div
                    data-testid="message-token-usage-details"
                    className="mt-1.5 p-2.5 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50/90 dark:bg-black/30 text-[11px] font-mono text-zinc-600 dark:text-zinc-300 space-y-1.5 max-w-full overflow-x-auto"
                  >
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      <span>Uncached In: <strong>{tu.inputTokens.toLocaleString('ru-RU')}</strong></span>
                      <span>Cache Read: <strong>{tu.cacheReadTokens.toLocaleString('ru-RU')}</strong></span>
                      <span>Output: <strong>{tu.outputTokens.toLocaleString('ru-RU')}</strong></span>
                      <span>Шагов LLM: <strong>{tu.stepsCount}</strong></span>
                    </div>
                    {modelEntries.length > 0 && (
                      <div className="pt-1.5 border-t border-zinc-200/70 dark:border-white/10 space-y-1">
                        {modelEntries.map(([mId, ms]) => {
                          const mDenom = (ms.inputTokens || 0) + (ms.cacheReadTokens || 0);
                          const mHit = mDenom > 0 ? Math.round(((ms.cacheReadTokens || 0) / mDenom) * 100) : 0;
                          return (
                            <div key={mId} className="flex items-center justify-between flex-wrap gap-2 text-[10.5px]">
                              <span className="font-sans font-medium text-zinc-800 dark:text-zinc-200">
                                {ms.label || mId} ({ms.steps} ш.)
                              </span>
                              <span className="text-zinc-500 dark:text-zinc-400">
                                in {formatCompactTokens(ms.inputTokens)} · cache {formatCompactTokens(ms.cacheReadTokens)} ({mHit}%) · out {formatCompactTokens(ms.outputTokens)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
      </div>

      <MarkdownViewerModal
        isOpen={Boolean(mdViewer)}
        source={mdViewer?.src || null}
        title={mdViewer?.name}
        onClose={() => setMdViewer(null)}
      />

      {studioModal && (
        <DocumentStudioModal
          src={studioModal.src}
          filename={studioModal.filename}
          kind={studioModal.kind}
          onClose={() => setStudioModal(null)}
        />
      )}

      {lightboxImage && (
        <div
          data-testid="image-lightbox-modal"
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.name}
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-[120] bg-black/85 backdrop-blur-md flex flex-col items-center justify-center p-4 sm:p-8 animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-[92vw] max-h-[88vh] flex flex-col items-center"
          >
            <div className="w-full flex items-center justify-between gap-4 mb-3 text-white text-xs">
              <span className="font-mono truncate max-w-[55vw]">{lightboxImage.name}</span>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={lightboxImage.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 transition inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Открыть</span>
                </a>
                <a
                  href={`${lightboxImage.url}${lightboxImage.url.includes('?') ? '&download=1' : '?download=true'}`}
                  download
                  className="px-2.5 py-1.5 rounded-lg bg-indigo-500/80 hover:bg-indigo-500 transition inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Скачать</span>
                </a>
                <button
                  type="button"
                  data-testid="image-lightbox-close"
                  onClick={() => setLightboxImage(null)}
                  className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 transition cursor-pointer"
                  aria-label="Закрыть"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.name}
              className="max-w-[90vw] max-h-[78vh] w-auto h-auto object-contain rounded-xl shadow-2xl border border-white/10"
            />
          </div>
        </div>
      )}
    </div>
  );
};
