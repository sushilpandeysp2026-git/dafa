import { Marked } from 'marked';
import { devaToNum } from './markdownUtils';

export function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeHtmlAttr(value: string): string {
  return escapeHtml(value)
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripControlChars(raw: string): string {
  // Remove ASCII control characters and whitespace tricks that can obscure schemes
  return raw.replace(/[\u0000-\u001F\u007F]+/g, '').trim();
}

export function isSafeExternalHttpUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  const cleaned = stripControlChars(String(rawUrl));
  if (!cleaned) return false;
  try {
    const parsed = new URL(cleaned);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeHref(
  rawUrl: string | null | undefined,
  options?: { allowSync?: boolean }
): string {
  if (!rawUrl) return '#';
  const cleaned = stripControlChars(String(rawUrl));
  if (!cleaned) return '#';

  // Safe internal hash fragment
  if (cleaned.startsWith('#')) {
    return cleaned;
  }

  // Safe same-origin relative path (reject protocol-relative //example.com)
  if (cleaned.startsWith('/') && !cleaned.startsWith('//')) {
    return cleaned;
  }

  // Optional custom sync:// page-jump links for MarkdownPdfSyncView
  if (options?.allowSync && /^sync:\/\//i.test(cleaned)) {
    return cleaned;
  }

  // Allow only http: and https: absolute URLs
  if (isSafeExternalHttpUrl(cleaned)) {
    return cleaned;
  }

  return '#';
}

export interface SafeMarkdownOptions {
  allowInternalAnchors?: boolean;
  allowSyncLinks?: boolean;
  openLinksInNewTab?: boolean;
}

export function renderSafeLegalMarkdown(
  markdownText: string,
  options: SafeMarkdownOptions = {}
): string {
  const {
    allowInternalAnchors = false,
    allowSyncLinks = false,
    openLinksInNewTab = false,
  } = options;

  let openSafeAnchorCount = 0;

  const instance = new Marked({
    gfm: true,
    breaks: true,
    renderer: {
      html(token) {
        const raw = typeof token === 'string' ? token : token.raw || token.text || '';
        const trimmed = raw.trim();
        if (allowInternalAnchors) {
          const fullMatch = trimmed.match(/^<a\s+id="((?:sec|sch)-\d+)"><\/a>$/);
          if (fullMatch) {
            return `<a id="${fullMatch[1]}"></a>`;
          }
          const openMatch = trimmed.match(/^<a\s+id="((?:sec|sch)-\d+)">$/);
          if (openMatch) {
            openSafeAnchorCount += 1;
            return `<a id="${openMatch[1]}">`;
          }
          if (trimmed === '</a>' && openSafeAnchorCount > 0) {
            openSafeAnchorCount -= 1;
            return '</a>';
          }
        }
        return escapeHtml(raw);
      },

      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens);
        const safeUrl = sanitizeHref(href, { allowSync: allowSyncLinks });
        const titleAttr = title ? ` title="${escapeHtmlAttr(String(title))}"` : '';

        if (allowSyncLinks && /^sync:\/\//i.test(safeUrl)) {
          const targetStr = safeUrl.replace(/^sync:\/\//i, '');
          const qIndex = targetStr.indexOf('?');
          const rawPagePart = qIndex >= 0 ? targetStr.slice(0, qIndex) : targetStr;
          const queryPart = qIndex >= 0 ? targetStr.slice(qIndex + 1) : '';
          let decodedPage = rawPagePart || '1';
          try {
            decodedPage = decodeURIComponent(decodedPage);
          } catch {
            // keep raw page part if malformed percent-encoding
          }
          const normalizedPage = String(devaToNum(decodedPage));
          let hint = '';
          if (queryPart) {
            try {
              const params = new URLSearchParams(queryPart);
              hint = params.get('q') || '';
            } catch {
              hint = '';
            }
          }
          return `<a href="#sync-page" data-sync-page="${escapeHtmlAttr(normalizedPage)}" data-sync-query="${escapeHtmlAttr(hint)}" class="sync-page-btn"${titleAttr}>${text}</a>`;
        }

        const isExternal = /^https?:\/\//i.test(safeUrl);
        const newTabAttrs =
          openLinksInNewTab && isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';

        return `<a href="${escapeHtmlAttr(safeUrl)}"${titleAttr}${newTabAttrs}>${text}</a>`;
      },

      image({ text }) {
        // Render image alt text safely without loading arbitrary external tracking/XSS images
        return `<span>${escapeHtml(text || '')}</span>`;
      },
    },
  });

  return instance.parse(String(markdownText || '')) as string;
}
