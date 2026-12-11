import { describe, expect, it } from 'vitest';
import { htmlToSnippet, sanitizeEmailHtml } from '../../../src/modules/campaigns/sanitize.js';

describe('sanitizeEmailHtml', () => {
  it('keeps the formatting the editor produces', () => {
    const html =
      '<h2 style="text-align: center">Hi</h2><p style="font-size: 18px; line-height: 1.5; padding-left: 24px">' +
      '<strong>B</strong> <em>I</em> <u>U</u> <s>S</s></p><ul><li>one</li></ul><ol><li>two</li></ol>' +
      '<blockquote>q</blockquote>';
    expect(sanitizeEmailHtml(html)).toBe(
      '<h2 style="text-align:center">Hi</h2><p style="font-size:18px;line-height:1.5;padding-left:24px">' +
        '<strong>B</strong> <em>I</em> <u>U</u> <s>S</s></p><ul><li>one</li></ul><ol><li>two</li></ol>' +
        '<blockquote>q</blockquote>',
    );
  });

  it('removes scripts, iframes, styles blocks and event handlers', () => {
    const out = sanitizeEmailHtml(
      '<p onclick="steal()">x</p><script>alert(1)</script><iframe src="https://evil.test"></iframe>' +
        '<style>p{}</style><img src=x onerror=alert(1)>',
    );
    expect(out).toBe('<p>x</p>');
  });

  it('drops javascript: and data: links but keeps http(s) and mailto, forcing safe rel/target', () => {
    expect(sanitizeEmailHtml('<a href="javascript:alert(1)">a</a>')).toBe(
      '<a rel="noopener noreferrer" target="_blank">a</a>',
    );
    expect(sanitizeEmailHtml('<a href="data:text/html,x">a</a>')).toBe(
      '<a rel="noopener noreferrer" target="_blank">a</a>',
    );
    expect(sanitizeEmailHtml('<a href="https://ok.test/x">a</a>')).toBe(
      '<a href="https://ok.test/x" rel="noopener noreferrer" target="_blank">a</a>',
    );
    expect(sanitizeEmailHtml('<a href="mailto:a@b.test">a</a>')).toContain(
      'href="mailto:a@b.test"',
    );
  });

  it('drops style properties and values outside the allowlist', () => {
    expect(
      sanitizeEmailHtml(
        '<p style="position: fixed; background-image: url(https://evil.test/t.png); text-align: left">x</p>',
      ),
    ).toBe('<p style="text-align:left">x</p>');
    expect(sanitizeEmailHtml('<p style="font-size: expression(alert(1))">x</p>')).toBe('<p>x</p>');
  });
});

describe('htmlToSnippet', () => {
  it('strips tags, decodes entities, collapses whitespace and separates blocks', () => {
    expect(htmlToSnippet('<p>Hello&nbsp;<b>world</b></p><p>Tom &amp; Jerry &lt;3</p>', 100)).toBe(
      'Hello world Tom & Jerry <3',
    );
  });

  it('truncates with an ellipsis', () => {
    expect(htmlToSnippet(`<p>${'word '.repeat(50)}</p>`, 20)).toBe('word word word word…');
  });
});
