const express = require('express');
const router = express.Router();
const cfg = require('../config');
const { page, nav, escHtml } = require('../views/layout');
const cookieAuth = require('../services/cookie-auth');

// GET /settings
router.get('/', (req, res) => {
  const { cookies, prefs } = cfg.load();

  const body = `
${nav([
  { href: '/', label: '书架' },
  { href: '/settings', label: '设置', disabled: true },
])}
<h1>设置</h1>
<div style="text-align:center;margin:16px 0">
  <a href="/settings/login" style="display:inline-block;padding:12px 32px;background:#07c160;color:#fff;border-radius:6px;text-decoration:none;font-size:16px">微信扫码登录</a>
</div>
<p class="info" style="font-size:0.85em;color:#999">
  或手动粘贴 Cookie：电脑浏览器打开 weread.qq.com → F12 → Application → Cookies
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

// ---------- QR Login ----------

// GET /settings/login — start login session and show QR code page
router.get('/login', async (req, res) => {
  const { prefs } = cfg.load();
  try {
    await cookieAuth.startLogin();
  } catch (e) {
    const body = `${nav([
      { href: '/', label: '书架' },
      { href: '/settings', label: '设置' },
    ])}<h1>扫码登录</h1>
    <p class="error">启动浏览器失败: ${escHtml(e.message)}</p>
    <p><a href="/settings">返回设置</a></p>`;
    return res.send(page('登录失败', body, prefs));
  }

  // Brief wait for QR code to render
  await new Promise(r => setTimeout(r, 500));

  const body = `${nav([
    { href: '/', label: '书架' },
    { href: '/settings', label: '设置' },
  ])}<h1>扫码登录</h1>
  <p class="info">请用微信扫描下方二维码登录微信读书</p>
  <div style="text-align:center;margin:20px 0">
    <img id="qr" src="/settings/login/qr.png?t=${Date.now()}" alt="二维码"
         style="max-width:300px;border:1px solid #ccc;padding:8px;background:#fff">
  </div>
  <p id="status" style="text-align:center;color:#888">等待扫码…</p>
  <p style="text-align:center"><a href="/settings/login">刷新二维码</a> | <a href="/settings">取消</a></p>
  <script>
  (function poll() {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', '/settings/login/status');
    xhr.onload = function() {
      try {
        var r = JSON.parse(xhr.responseText);
        if (r.status === 'done') {
          document.getElementById('status').textContent = '登录成功！正在跳转…';
          document.getElementById('status').style.color = 'green';
          setTimeout(function(){ location.href = '/'; }, 1000);
          return;
        }
      } catch(e) {}
      setTimeout(poll, 3000);
    };
    xhr.onerror = function() { setTimeout(poll, 5000); };
    xhr.send();
  })();
  </script>
  <noscript><meta http-equiv="refresh" content="5;url=/settings/login/check"></noscript>`;

  res.send(page('扫码登录 — WeRead Kindle', body, prefs));
});

// GET /settings/login/qr.png — serve QR code screenshot
router.get('/login/qr.png', async (req, res) => {
  const png = await cookieAuth.getQrScreenshot();
  if (!png) {
    res.status(404).send('QR code not available');
    return;
  }
  res.set('Content-Type', 'image/png');
  res.set('Cache-Control', 'no-store');
  res.send(png);
});

// GET /settings/login/status — JSON poll endpoint
router.get('/login/status', async (req, res) => {
  const result = await cookieAuth.pollStatus();
  res.json(result);
});

// GET /settings/login/check — noscript fallback: poll and redirect
router.get('/login/check', async (req, res) => {
  const result = await cookieAuth.pollStatus();
  if (result.status === 'done') {
    res.redirect('/');
  } else {
    res.redirect('/settings/login');
  }
});

// POST /settings/login/cancel — cancel active login
router.post('/login/cancel', async (req, res) => {
  await cookieAuth.cancelLogin();
  res.redirect('/settings');
});

module.exports = router;
