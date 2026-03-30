/**
 * WeRead API Client
 * Shelf data is parsed from SSR HTML (window.__INITIAL_STATE__).
 * Metadata endpoints (book info, chapters) use weread.qq.com/web/.
 * Reading content uses i.weread.qq.com/.
 */
const axios = require('axios');
const zlib = require('zlib');
const { promisify } = require('util');
const gunzip = promisify(zlib.gunzip);
const cfg = require('../config');

const BASE_WEB = 'https://weread.qq.com/web';
const BASE_API = 'https://i.weread.qq.com';

function buildHeaders(cookies) {
  return {
    Cookie: cookies,
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    Referer: 'https://weread.qq.com/',
    Origin: 'https://weread.qq.com',
    'X-Requested-With': 'XMLHttpRequest',
  };
}

// If the response rotated wr_skey (WeRead refreshes it on every API call),
// persist the new value back to config.json so subsequent requests stay valid.
function persistRotatedCookies(setCookieHeaders) {
  if (!setCookieHeaders) return;
  const headers = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
  const skeyMatch = headers.map(h => h.match(/wr_skey=([^;]+)/)).find(Boolean);
  if (!skeyMatch) return;
  const newSkey = skeyMatch[1];
  const { cookies, prefs } = cfg.load();
  const updated = cookies.replace(/wr_skey=[^;]+/, `wr_skey=${newSkey}`);
  if (updated !== cookies) {
    cfg.save({ cookies: updated, prefs });
    console.log('[weread] wr_skey rotated →', newSkey);
  }
}

function checkSoftError(data) {
  // WeRead returns errors in JSON body with HTTP 200
  const code = data?.errCode ?? data?.errcode;
  if (code) {
    const msg = data?.errMsg ?? data?.errmsg ?? 'unknown error';
    const err = new Error(`WeRead soft error ${code}: ${msg}`);
    err.wereadErrCode = code;
    throw err;
  }
}

async function get(base, path, params, cookies) {
  const url = `${base}${path}`;
  console.log('[weread] GET', url, params);
  const res = await axios.get(url, {
    params,
    headers: buildHeaders(cookies),
    timeout: 15000,
    proxy: false,
  });
  persistRotatedCookies(res.headers['set-cookie']);
  checkSoftError(res.data);
  return res.data;
}

async function post(base, path, data, cookies) {
  const url = `${base}${path}`;
  console.log('[weread] POST', url, data);
  const res = await axios.post(url, data, {
    headers: { ...buildHeaders(cookies), 'Content-Type': 'application/json' },
    timeout: 15000,
    proxy: false,
  });
  persistRotatedCookies(res.headers['set-cookie']);
  checkSoftError(res.data);
  return res.data;
}

// ---------- Shelf ----------
// WeRead SSR-renders the shelf into window.__INITIAL_STATE__.

async function getShelf(cookies) {
  const res = await axios.get('https://weread.qq.com/web/shelf', {
    headers: buildHeaders(cookies),
    timeout: 15000,
    proxy: false,
  });
  const html = res.data;
  const marker = 'window.__INITIAL_STATE__=';
  const start = html.indexOf(marker);
  if (start === -1) throw new Error('无法从页面中解析书架数据（__INITIAL_STATE__ 未找到）');
  const vm = require('vm');
  const scriptTag = html.slice(start).split('</script>')[0];
  const sandbox = { window: {} };
  try { vm.runInNewContext(scriptTag, sandbox, { timeout: 3000 }); } catch (_) { /* DOM calls will throw — that's fine */ }
  const state = sandbox.window.__INITIAL_STATE__;
  const books = state?.shelf?.booksAndArchives ?? [];
  return { books };
}

// ---------- Book ----------

async function getBookInfo(bookId, cookies) {
  return get(BASE_WEB, '/book/info', { bookId }, cookies);
}

async function getChapters(bookId, cookies) {
  // chapterInfos is a POST endpoint accepting a JSON body with a bookIds array
  return post(BASE_WEB, '/book/chapterInfos', { bookIds: [bookId] }, cookies);
}

// ---------- Reading ----------

/**
 * Fetch chapter content from the CDN tar archive.
 * The tar URL and target filename come from the chapterInfos response.
 * Returns the raw XHTML string, or null if not available.
 */
async function readChapterFromTar(tarUrl, targetFile, cookies) {
  const res = await axios.get(tarUrl, {
    responseType: 'arraybuffer',
    headers: buildHeaders(cookies),
    timeout: 30000,
    proxy: false,
  });
  let buf = Buffer.from(res.data);
  // Detect JSON error body (soft error from CDN)
  if (buf[0] === 0x7b) return null; // starts with '{', it's a JSON error
  // Decompress if gzip-compressed
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    buf = await gunzip(buf);
  }
  return extractFromTar(buf, targetFile);
}

function extractFromTar(buf, targetFile) {
  const normalizedTarget = targetFile.replace(/^\.?\//, '');
  let offset = 0;
  while (offset + 512 <= buf.length) {
    const header = buf.slice(offset, offset + 512);
    if (header.every(b => b === 0)) break;
    const name = header.slice(0, 100).toString('utf8').replace(/\0/g, '').trim();
    const size = parseInt(header.slice(124, 136).toString('utf8').trim(), 8) || 0;
    offset += 512;
    const normalizedName = name.replace(/^\.?\//, '');
    if (normalizedName === normalizedTarget || normalizedName.endsWith('/' + normalizedTarget)) {
      return buf.slice(offset, offset + size).toString('utf8');
    }
    offset += Math.ceil(size / 512) * 512;
  }
  return null;
}

async function readChapter(bookId, chapterUid, cookies) {
  return get(BASE_API, '/book/read', { bookId, chapterUid, readingTimesRange: '0,0' }, cookies);
}

// ---------- User info ----------

async function getUserInfo(cookies) {
  return get(BASE_WEB, '/user/profile', {}, cookies);
}

module.exports = { getShelf, getBookInfo, getChapters, readChapter, readChapterFromTar, getUserInfo };
