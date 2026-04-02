/**
 * Book reader routes.
 *
 * GET /book/:bookId          → chapter list
 * GET /book/:bookId/:chIdx   → read chapter (chIdx = 0-based index into chapter array)
 */
const express = require('express');
const router = express.Router();
const cfg = require('../config');
const weread = require('../services/weread');
const playwrightReader = require('../services/playwright-reader');
const { page, nav, escHtml } = require('../views/layout');

// In-memory cache for async Playwright chapter loading
// Key: "bookId:chIdx", Value: { status: 'loading'|'done'|'error', content, error, startedAt }
const _chapterCache = new Map();
const CACHE_TTL = 10 * 60 * 1000; // 10 minutes


// ---------- Chapter list ----------
router.get('/:bookId', async (req, res) => {
  const { cookies, prefs } = cfg.load();
  const { bookId } = req.params;

  let bookInfo = null;
  let chapters = [];
  let error = null;

  try {
    [bookInfo, chapters] = await Promise.all([
      weread.getBookInfo(bookId, cookies),
      weread.getChapters(bookId, cookies),
    ]);
  } catch (e) {
    error = formatError(e);
  }

  const chapterList =
    chapters?.data?.[0]?.updated ??
    chapters?.chapters ??
    chapters?.data ??
    [];

  const topNav = nav([
    { href: '/', label: '书架' },
    { href: '/settings', label: '设置' },
  ]);

  const title = bookInfo?.title ?? bookId;
  let body = `${topNav}<h1>${escHtml(title)}</h1>`;
  if (bookInfo?.author) body += `<p class="book-meta">${escHtml(bookInfo.author)}</p>`;

  if (error) {
    body += errorHtml(error);
  } else if (chapterList.length === 0) {
    body += `<p class="info">没有找到章节信息。</p>`;
  } else {
    body += `<ul class="chapter-list">`;
    const totalChapters = chapterList.length;
    const encodedTitle = encodeURIComponent(title);
    chapterList.forEach((ch, idx) => {
      const label = ch.title ?? `第 ${idx + 1} 章`;
      body += `<li><a href="/book/${encodeURIComponent(bookId)}/${idx}?n=${totalChapters}&t=${encodedTitle}">${escHtml(label)}</a></li>`;
    });
    body += `</ul>`;
  }

  res.send(page(`${title} — WeRead Kindle`, body, prefs));
});

// ---------- Read chapter ----------
router.get('/:bookId/:chIdx', async (req, res) => {
  const { cookies, prefs } = cfg.load();
  const { bookId } = req.params;
  const chIdx = parseInt(req.params.chIdx) || 0;
  // Accept cached title/total from chapter-list links to skip getBookInfo call
  const cachedTitle = req.query.t ? decodeURIComponent(req.query.t) : null;
  const cachedTotal = req.query.n ? parseInt(req.query.n) : null;

  let bookInfo = null;
  let chapterList = [];
  let content = '';
  let error = null;

  try {
    if (cachedTitle) {
      const chapData = await weread.getChapters(bookId, cookies);
      chapterList =
        chapData?.data?.[0]?.updated ??
        chapData?.chapters ??
        chapData?.data ??
        [];
    } else {
      const [info, chapData] = await Promise.all([
        weread.getBookInfo(bookId, cookies),
        weread.getChapters(bookId, cookies),
      ]);
      bookInfo = info;
      chapterList =
        chapData?.data?.[0]?.updated ??
        chapData?.chapters ??
        chapData?.data ??
        [];
    }
  } catch (e) {
    error = formatError(e);
  }

  const chapter = chapterList[chIdx];
  if (!error && chapter) {
    try {
      // Primary: fetch from CDN tar (no auth required)
      if (chapter.tar && chapter.files?.[0]) {
        content = await weread.readChapterFromTar(chapter.tar, chapter.files[0], cookies);
      }
      // Fallback: read API
      if (!content) {
        try {
          const readData = await weread.readChapter(bookId, chapter.chapterUid, cookies);
          content =
            readData?.data?.content ??
            readData?.content ??
            readData?.chapterContent ??
            '';
        } catch (e) {
          // txt-format books (web novels) use signed WASM API — fall back to Playwright
          if (e.wereadErrCode === -2012 || e.response?.data?.errcode === -2012) {
            // bookInfo may be null when cachedTitle was provided — fetch it lazily
            if (!bookInfo) {
              try { bookInfo = await weread.getBookInfo(bookId, cookies); } catch (_) {}
            }
            if (bookInfo?.encodeId) {
              const cacheKey = `${bookId}:${chIdx}`;
              const cached = _chapterCache.get(cacheKey);

              if (cached && cached.status === 'done') {
                content = cached.content;
              } else if (cached && cached.status === 'loading') {
                // Already loading — show loading page
                return sendLoadingPage(res, req, bookId, chIdx, cachedTitle ?? bookInfo?.title ?? bookId, cachedTotal ?? chapterList.length, prefs, cached.startedAt);
              } else {
                // Start async loading
                const entry = { status: 'loading', content: null, error: null, startedAt: Date.now() };
                _chapterCache.set(cacheKey, entry);

                const nextTitles = chapterList.slice(chIdx + 1, chIdx + 6).map(c => c.title).filter(Boolean);
                playwrightReader.readChapter(bookInfo.encodeId, chapter.chapterUid, chapter.title ?? '', cookies, nextTitles)
                  .then(html => {
                    entry.status = 'done';
                    entry.content = html ? '__PLAYWRIGHT__' + html : '';
                    setTimeout(() => _chapterCache.delete(cacheKey), CACHE_TTL);
                  })
                  .catch(err => {
                    entry.status = 'error';
                    entry.error = err.message;
                    setTimeout(() => _chapterCache.delete(cacheKey), 30000);
                  });

                return sendLoadingPage(res, req, bookId, chIdx, cachedTitle ?? bookInfo?.title ?? bookId, cachedTotal ?? chapterList.length, prefs, entry.startedAt);
              }
            } else {
              throw e;
            }
          } else {
            throw e;
          }
        }
      }
    } catch (e) {
      error = formatError(e);
    }
  }

  const bookTitle = cachedTitle ?? bookInfo?.title ?? bookId;
  const chTitle = chapter?.title ?? `章节 ${chIdx + 1}`;
  const total = cachedTotal ?? chapterList.length;
  const bid = encodeURIComponent(bookId);
  const navParams = `?n=${total}&t=${encodeURIComponent(bookTitle)}`;

  const topNav = nav([
    { href: '/', label: '书架' },
    { href: `/book/${bid}`, label: '目录' },
    ...(chIdx > 0
      ? [{ href: `/book/${bid}/${chIdx - 1}${navParams}`, label: '← 上一章' }]
      : [{ href: '#', label: '← 上一章', disabled: true }]),
    ...(chIdx < total - 1
      ? [{ href: `/book/${bid}/${chIdx + 1}${navParams}`, label: '下一章 →' }]
      : [{ href: '#', label: '下一章 →', disabled: true }]),
    { href: '/settings', label: '⚙' },
  ]);

  let body = `${topNav}<h2>${escHtml(chTitle)}</h2>`;

  if (error) {
    body += errorHtml(error);
  } else if (!content) {
    body += `<p class="info">内容为空，可能需要先在微信读书 App 中解锁此章节。</p>`;
  } else {
    // Playwright-extracted content is already clean HTML; skip sanitizer
    const cleaned = content.startsWith('__PLAYWRIGHT__')
      ? content.slice('__PLAYWRIGHT__'.length)
      : sanitizeContent(content);
    body += `<div class="chapter-content">${cleaned}</div>`;
  }

  // Bottom navigation (repeat for convenience)
  body += topNav;

  res.send(page(`${chTitle} · ${bookTitle}`, body, prefs));
});

function formatError(e) {
  const bodyCode = e.response?.data?.errcode ?? e.response?.data?.errCode;
  if (e.wereadErrCode === -2012 || bodyCode === -2012) return '__AUTH__';
  if (e.response) return `API 错误 ${e.response.status}: ${JSON.stringify(e.response.data).slice(0, 200)}`;
  return `请求失败: ${e.message}`;
}

function errorHtml(err) {
  if (err === '__AUTH__') {
    return `<p class="error">Cookie 已过期，请 <a href="/settings">重新配置</a>。</p>`;
  }
  return `<p class="error">${escHtml(err)}</p>`;
}

/**
 * Basic sanitiser: strip scripts/styles/iframes, keep text formatting tags.
 * Full sanitisation library is overkill for a personal-use proxy.
 */
function sanitizeContent(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/on\w+="[^"]*"/gi, '')
    .replace(/on\w+='[^']*'/gi, '')
    // WeRead wraps content in spans with inline styles; strip inline styles for our own CSS
    .replace(/\s*style="[^"]*"/gi, '')
    .replace(/\s*class="[^"]*"/gi, '')
    // Convert <br> clusters to paragraph breaks
    .replace(/(<br\s*\/?>\s*){2,}/gi, '</p><p>')
    .trim();
}

// ---------- Async loading ----------

// GET /book/:bookId/:chIdx/status — poll for Playwright chapter readiness
router.get('/:bookId/:chIdx/status', (req, res) => {
  const { bookId } = req.params;
  const chIdx = parseInt(req.params.chIdx) || 0;
  const cacheKey = `${bookId}:${chIdx}`;
  const cached = _chapterCache.get(cacheKey);
  if (!cached) return res.json({ status: 'idle' });
  const elapsed = Math.round((Date.now() - cached.startedAt) / 1000);
  if (cached.status === 'error') return res.json({ status: 'error', error: cached.error, elapsed });
  res.json({ status: cached.status, elapsed });
});

function sendLoadingPage(res, req, bookId, chIdx, bookTitle, total, prefs, startedAt) {
  const bid = encodeURIComponent(bookId);
  const navParams = `?n=${total}&t=${encodeURIComponent(bookTitle)}`;
  const selfUrl = `/book/${bid}/${chIdx}${navParams}`;
  const statusUrl = `/book/${bid}/${chIdx}/status`;
  const elapsed = Math.round((Date.now() - startedAt) / 1000);

  const topNav = nav([
    { href: '/', label: '书架' },
    { href: `/book/${bid}`, label: '目录' },
    { href: '/settings', label: '⚙' },
  ]);

  const body = `${topNav}
  <h2>正在加载章节…</h2>
  <p class="info">此章节需要通过浏览器渲染获取内容，请耐心等待。</p>
  <div style="text-align:center;margin:30px 0">
    <div id="spinner" style="font-size:32px">⏳</div>
    <p id="timer" style="color:#888;margin-top:12px">已等待 ${elapsed} 秒</p>
  </div>
  <script>
  var start = ${startedAt};
  function update() {
    var s = Math.round((Date.now() - start) / 1000);
    document.getElementById('timer').textContent = '已等待 ' + s + ' 秒';
  }
  setInterval(update, 1000);
  (function poll() {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', '${statusUrl}');
    xhr.onload = function() {
      try {
        var r = JSON.parse(xhr.responseText);
        if (r.status === 'done') {
          document.getElementById('spinner').textContent = '✅';
          document.getElementById('timer').textContent = '加载完成，正在跳转…';
          location.href = '${selfUrl}';
          return;
        }
        if (r.status === 'error') {
          document.getElementById('spinner').textContent = '❌';
          document.getElementById('timer').textContent = '加载失败: ' + r.error;
          return;
        }
      } catch(e) {}
      setTimeout(poll, 3000);
    };
    xhr.onerror = function() { setTimeout(poll, 5000); };
    xhr.send();
  })();
  </script>
  <noscript><meta http-equiv="refresh" content="8;url=${selfUrl}"></noscript>`;

  res.send(page('加载中…', body, prefs));
}

module.exports = router;
