import DOMPurify from 'dompurify';

/**
 * Second line of defence for showing an email body in the page (the API already sanitized it
 * on create): DOMPurify with HTML only, and every link opening in a new tab without a referrer.
 * Browser only: DOMPurify needs a DOM.
 */
export function sanitizeBody(html: string): string {
  const purify = DOMPurify(window);
  purify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
  return purify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'img'],
    FORBID_ATTR: ['id', 'class'],
  });
}
