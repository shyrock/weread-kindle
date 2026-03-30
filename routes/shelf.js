const express = require('express');
const router = express.Router();
const cfg = require('../config');
const weread = require('../services/weread');
const { page, nav, escHtml } = require('../views/layout');

// GET /
router.get('/', async (req, res) => {
  const { cookies, prefs } = cfg.load();

  if (!cookies) {
    return res.redirect('/settings');
  }

  let books = [];
  let error = null;
  let apiExpired = false;

  // Shelf SSR can succeed even when the JSON API session is expired,
  // so fetch shelf first, then probe API with the first book in parallel would be ideal,
  // but shelf must finish first to get a bookId. Two-phase: shelf, then parallel probe.
  const shelfResult = await Promise.allSettled([weread.getShelf(cookies)]);

  if (shelfResult[0].status === 'fulfilled') {
    books = shelfResult[0].value.books ?? [];
  } else {
    const e = shelfResult[0].reason;
    error = e.response
      ? `API 错误 ${e.response.status}：${JSON.stringify(e.response.data).slice(0, 200)}`
      : `网络错误：${e.message}`;
  }

  if (books.length > 0) {
    const probeId = (books[0].book ?? books[0]).bookId;
    const [apiResult] = await Promise.allSettled([weread.getBookInfo(probeId, cookies)]);
    const r = apiResult.reason;
    const bodyCode = r?.response?.data?.errcode ?? r?.response?.data?.errCode;
    if (apiResult.status === 'rejected' && (r?.wereadErrCode === -2012 || bodyCode === -2012)) {
      apiExpired = true;
    }
  }

  const topNav = nav([
    { href: '/', label: '书架', disabled: true },
    { href: '/settings', label: '设置' },
  ]);

  let body = `${topNav}<h1>我的书架</h1>`;

  if (apiExpired) {
    body += `<p class="error">Cookie 已过期，点击书籍将无法加载内容。请 <a href="/settings">重新配置</a>。</p>`;
  }

  if (error) {
    body += `<p class="error">${escHtml(error)}<br><a href="/settings">重新配置 Cookie</a></p>`;
  } else if (books.length === 0) {
    body += `<p class="info">书架为空，或 Cookie 已失效。<a href="/settings">重新配置</a></p>`;
  } else {
    body += `<ul class="book-list">`;
    for (const item of books) {
      const b = item.book ?? item;
      const bid = encodeURIComponent(b.bookId);
      body += `
      <li>
        <a href="/book/${bid}">${escHtml(b.title ?? '未知书名')}</a>
        <div class="book-meta">${escHtml(b.author ?? '')}${b.category ? ' · ' + escHtml(b.category) : ''}</div>
      </li>`;
    }
    body += `</ul>`;
  }

  res.send(page('书架 — WeRead Kindle', body, prefs));
});

router.get('/_debug', async (req, res) => {
  const { cookies } = cfg.load();
  // Return full __INITIAL_STATE__ top-level keys + one full book object
  const res2 = await require('axios').get('https://weread.qq.com/web/shelf', {
    headers: { Cookie: cookies, 'User-Agent': 'Mozilla/5.0' },
    timeout: 15000, proxy: false,
  });
  const vm = require('vm');
  const marker = 'window.__INITIAL_STATE__=';
  const start = res2.data.indexOf(marker);
  const scriptTag = res2.data.slice(start).split('</script>')[0];
  const sandbox = { window: {} };
  try { vm.runInNewContext(scriptTag, sandbox, { timeout: 3000 }); } catch (_) {}
  const state = sandbox.window.__INITIAL_STATE__;
  const shelf = state?.shelf ?? {};
  const firstRaw = shelf.rawBooks?.[0];
  const firstProgress = shelf.bookProgress?.[Object.keys(shelf.bookProgress ?? {})[0]];
  res.json({
    rawBook0Keys: Object.keys(firstRaw ?? {}),
    rawBook0: firstRaw,
    progressKeys: Object.keys(shelf.bookProgress ?? {}),
    progress0: firstProgress,
  });
});

module.exports = router;
