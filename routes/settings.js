const express = require('express');
const router = express.Router();
const cfg = require('../config');
const { page, nav, escHtml } = require('../views/layout');

// GET /settings
router.get('/', (req, res) => {
  const { cookies, prefs } = cfg.load();

  const body = `
${nav([
  { href: '/', label: '书架' },
  { href: '/settings', label: '设置', disabled: true },
])}
<h1>设置</h1>
<p class="info">
  请在电脑浏览器打开 <strong>weread.qq.com</strong>，登录后按 F12 → Application → Cookies，
  复制所有 Cookie 值粘贴到下方。
</p>
<form class="settings-form" method="POST" action="/settings">
  <label>WeRead Cookie（登录凭证）</label>
  <textarea name="cookies" rows="5"
    placeholder="wr_vid=...; wr_skey=...; wr_token=..."
  >${escHtml(cookies)}</textarea>

  <label>字号（px）</label>
  <input type="number" name="fontSize" min="12" max="36" value="${prefs.fontSize}">

  <label>行高（倍数）</label>
  <input type="number" name="lineHeight" min="1.2" max="3.0" step="0.1" value="${prefs.lineHeight}">

  <label>页边距（px）</label>
  <input type="number" name="margin" min="4" max="60" value="${prefs.margin}">

  <label>字体</label>
  <select name="fontFamily">
    <option value='"Georgia","Noto Serif SC",serif'    ${prefs.fontFamily.includes('Georgia')  ? 'selected':''}>衬线体（Georgia）</option>
    <option value='"Arial","Noto Sans SC",sans-serif'  ${prefs.fontFamily.includes('Arial')    ? 'selected':''}>无衬线（Arial）</option>
    <option value='"Courier New",monospace'            ${prefs.fontFamily.includes('Courier')  ? 'selected':''}>等宽（Courier）</option>
    <option value='system-ui,sans-serif'               ${prefs.fontFamily.includes('system')   ? 'selected':''}>系统默认</option>
  </select>

  <label>主题</label>
  <select name="theme">
    <option value="light" ${prefs.theme === 'light' ? 'selected':''}>白色</option>
    <option value="sepia" ${prefs.theme === 'sepia' ? 'selected':''}>羊皮纸</option>
    <option value="dark"  ${prefs.theme === 'dark'  ? 'selected':''}>深色</option>
  </select>

  <button type="submit">保存设置</button>
</form>`;

  res.send(page('设置 — WeRead Kindle', body, prefs));
});

// POST /settings
router.post('/', (req, res) => {
  const { cookies, fontSize, lineHeight, margin, fontFamily, theme } = req.body;
  const data = {
    cookies: (cookies ?? '').trim(),
    prefs: {
      fontSize:   Math.max(12, Math.min(36, parseInt(fontSize) || 20)),
      lineHeight: Math.max(1.2, Math.min(3.0, parseFloat(lineHeight) || 1.9)),
      margin:     Math.max(4,  Math.min(60, parseInt(margin) || 16)),
      fontFamily: fontFamily || '"Georgia","Noto Serif SC",serif',
      theme:      ['light','sepia','dark'].includes(theme) ? theme : 'light',
    },
  };
  cfg.save(data);
  res.redirect('/');
});

module.exports = router;
