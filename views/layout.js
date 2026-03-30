/**
 * HTML layout helpers — returns complete HTML strings for Kindle rendering.
 * The Kindle browser is limited WebKit; keep JS minimal and CSS simple.
 */

function kindleCSS(prefs) {
  const { fontSize, lineHeight, margin, fontFamily, theme } = prefs;

  const themes = {
    light: { bg: '#ffffff', fg: '#1a1a1a', link: '#0055aa', border: '#cccccc', nav: '#f0f0f0', muted: '#888888', disabledBg: '#f8f8f8' },
    sepia: { bg: '#f4ecd8', fg: '#2c2008', link: '#7a4f00', border: '#c8b090', nav: '#e8dcc8', muted: '#8a7550', disabledBg: '#ede0c4' },
    dark:  { bg: '#1a1a1a', fg: '#d0d0d0', link: '#88bbff', border: '#444444', nav: '#2a2a2a', muted: '#888888', disabledBg: '#2a2a2a' },
  };

  const c = themes[theme] || themes.light;

  return `
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: ${c.bg};
      color: ${c.fg};
      font-family: ${fontFamily};
      font-size: ${fontSize}px;
      line-height: ${lineHeight};
      padding: ${margin}px;
      max-width: 680px;
      margin: 0 auto;
      word-wrap: break-word;
      -webkit-text-size-adjust: 100%;
    }
    a { color: ${c.link}; text-decoration: none; }
    a:active { background: ${c.link}; color: ${c.bg}; }
    h1 { font-size: ${Math.round(fontSize * 1.4)}px; margin: 0.6em 0 0.4em; }
    h2 { font-size: ${Math.round(fontSize * 1.2)}px; margin: 0.6em 0 0.3em; }
    h3 { font-size: ${Math.round(fontSize * 1.05)}px; margin: 0.5em 0 0.3em; }
    p  { margin-bottom: 0.9em; }
    img { max-width: 100%; height: auto; display: block; margin: 0.5em auto; }
    .nav {
      background: ${c.nav};
      border: 1px solid ${c.border};
      padding: 10px 8px;
      margin-bottom: 16px;
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      align-items: center;
    }
    .nav a, .nav span {
      display: inline-block;
      padding: 8px 14px;
      border: 1px solid ${c.border};
      border-radius: 4px;
      font-size: ${Math.max(fontSize - 2, 14)}px;
      background: ${c.bg};
    }
    .nav a:active { background: ${c.link}; color: ${c.bg}; border-color: ${c.link}; }
    .nav .disabled { color: ${c.muted}; border-color: ${c.border}; background: ${c.disabledBg}; }
    .chapter-content { padding: 4px 0; }
    .chapter-content p { text-indent: 2em; }
    .settings-form label { display: block; margin: 10px 0 4px; font-weight: bold; }
    .settings-form input, .settings-form select, .settings-form textarea {
      width: 100%; padding: 8px; font-size: ${fontSize}px;
      border: 1px solid ${c.border}; border-radius: 4px; background: ${c.bg}; color: ${c.fg};
    }
    .settings-form button {
      margin-top: 14px; padding: 10px 20px; font-size: ${fontSize}px;
      background: ${c.link}; color: #fff; border: none; border-radius: 4px; cursor: pointer;
    }
    .book-list { list-style: none; }
    .book-list li {
      padding: 12px 8px;
      border-bottom: 1px solid ${c.border};
    }
    .book-list li a { font-size: ${fontSize}px; }
    .book-meta { font-size: ${Math.max(fontSize - 3, 12)}px; color: ${c.muted}; margin-top: 4px; }
    .chapter-list { list-style: none; }
    .chapter-list li {
      padding: 10px 8px;
      border-bottom: 1px solid ${c.border};
    }
    .error { color: #cc0000; padding: 12px; border: 1px solid #cc0000; border-radius: 4px; }
    .info  { padding: 12px; border: 1px solid ${c.border}; border-radius: 4px; margin-bottom: 12px; }
  `.trim();
}

function page(title, bodyContent, prefs) {
  const css = kindleCSS(prefs);
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=2.0">
  <title>${escHtml(title)}</title>
  <style>${css}</style>
</head>
<body>
${bodyContent}
</body>
</html>`;
}

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function nav(links) {
  const parts = links.map(({ href, label, disabled }) => {
    if (disabled) return `<span class="disabled">${escHtml(label)}</span>`;
    return `<a href="${escHtml(href)}">${escHtml(label)}</a>`;
  });
  return `<div class="nav">${parts.join('\n')}</div>`;
}

module.exports = { page, nav, escHtml, kindleCSS };
