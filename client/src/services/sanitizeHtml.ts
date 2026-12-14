/**
 * Lightweight, zero-dependency DOM-based HTML sanitizer for rendered Markdown.
 * Strips dangerous tags (<script>, <iframe>, <object>, <embed>, <form>, <style>, <meta>, <base>),
 * all inline event handlers (on*), and unsafe URL schemes (javascript:, vbscript:, data:text/html),
 * while preserving safe Markdown formatting, tables, images, links, and Highlight.js spans.
 */

const BLOCKED_TAGS = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'applet',
  'form',
  'input',
  'textarea',
  'select',
  'option',
  'style',
  'link',
  'meta',
  'base',
  'noscript',
  'template',
  'math',
  'foreignobject',
  'animate',
  'animatemotion',
  'animatetransform',
  'set',
]);

const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'action', 'formaction', 'poster']);

function isUnsafeUrl(value: string): boolean {
  const normalized = value.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  return (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('data:text/html') ||
    normalized.startsWith('data:application/xhtml')
  );
}

export function sanitizeHtml(dirtyHtml: string): string {
  if (!dirtyHtml) return '';
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return dirtyHtml.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '');
  }

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(dirtyHtml, 'text/html');

    const walk = (node: Node) => {
      const children = Array.from(node.childNodes);
      for (const child of children) {
        if (child.nodeType === Node.ELEMENT_NODE) {
          const el = child as Element;
          const tag = el.tagName.toLowerCase();
          if (BLOCKED_TAGS.has(tag)) {
            el.remove();
            continue;
          }

          for (const attr of Array.from(el.attributes)) {
            const name = attr.name.toLowerCase();
            if (name.startsWith('on') || name === 'srcdoc') {
              el.removeAttribute(attr.name);
              continue;
            }
            if (URL_ATTRS.has(name) && isUnsafeUrl(attr.value)) {
              el.removeAttribute(attr.name);
            }
          }

          if (tag === 'a' && el.getAttribute('target') === '_blank') {
            const rel = (el.getAttribute('rel') || '').toLowerCase();
            if (!rel.includes('noopener')) {
              el.setAttribute('rel', 'noopener noreferrer');
            }
          }

          walk(el);
        } else if (child.nodeType === Node.COMMENT_NODE) {
          child.remove();
        }
      }
    };

    walk(doc.body);
    return doc.body.innerHTML;
  } catch {
    return dirtyHtml.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '');
  }
}
