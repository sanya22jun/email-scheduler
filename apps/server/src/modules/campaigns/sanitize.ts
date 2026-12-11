import sanitizeHtml from 'sanitize-html';

/**
 * Server-side allowlist for campaign bodies (plan §6.1 step 3). Keeps the formatting the
 * compose editor produces; drops scripts, iframes, event handlers and non-http(s)/mailto links.
 */
const LENGTH = /^\d+(\.\d+)?(px|em|rem|%)$/;
const ALLOWED_STYLES = {
  'text-align': [/^(left|right|center|justify)$/],
  'font-size': [LENGTH],
  'line-height': [/^\d+(\.\d+)?$/, LENGTH],
  'padding-left': [LENGTH],
};
const BLOCKS = ['p', 'h1', 'h2', 'h3', 'li', 'blockquote', 'span', 'div'];

const options: sanitizeHtml.IOptions = {
  allowedTags: [
    'p',
    'br',
    'strong',
    'b',
    'em',
    'i',
    'u',
    's',
    'strike',
    'del',
    'h1',
    'h2',
    'h3',
    'ul',
    'ol',
    'li',
    'blockquote',
    'a',
    'span',
    'div',
    'hr',
    'code',
    'pre',
  ],
  allowedAttributes: {
    a: ['href', 'target', 'rel'],
    ...Object.fromEntries(BLOCKS.map((tag) => [tag, ['style']])),
  },
  allowedStyles: Object.fromEntries(BLOCKS.map((tag) => [tag, ALLOWED_STYLES])),
  allowedSchemes: ['http', 'https', 'mailto'],
  allowProtocolRelative: false,
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer', target: '_blank' }),
  },
};

export function sanitizeEmailHtml(html: string): string {
  return sanitizeHtml(html, options);
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};

/** HTML body → plain text: block boundaries become spaces, entities decoded, whitespace collapsed. */
export function htmlToText(html: string): string {
  return sanitizeHtml(html.replace(/<\/(p|div|li|h[1-6]|blockquote)>|<br\s*\/?>/gi, ' $&'), {
    allowedTags: [],
    allowedAttributes: {},
  })
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}

/** Plain-text preview of an HTML body for list rows. */
export function htmlToSnippet(html: string, maxLength: number): string {
  const text = htmlToText(html);
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text;
}
