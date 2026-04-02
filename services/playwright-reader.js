/**
 * Playwright-based chapter reader for web novels (CB_ prefix books).
 * These books use a signed WASM API that cannot be called from Node directly.
 * We launch a headless Chrome, navigate to the WeRead reader, intercept
 * canvas.fillText calls, then isolate the target chapter by its Y range.
 */
const { chromium } = require('playwright-core');
const fs = require('fs');

const WEREAD_READER_BASE = 'https://weread.qq.com/web/reader/';
// Font-measurement test string emitted by WeRead to calibrate glyph widths
const PROBE_STRING = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * Find Chrome/Chromium executable across platforms.
 * Checks CHROME_PATH env var first, then common install locations.
 */
function findChrome() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates =
    process.platform === 'win32' ? [
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
    ] : process.platform === 'darwin' ? [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ] : [
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium',
    ];
  const found = candidates.find(p => fs.existsSync(p));
  if (!found) throw new Error(`Chrome not found. Install Chrome or set CHROME_PATH env var.\nSearched: ${candidates.join(', ')}`);
  return found;
}

let _browser = null;

async function getBrowser() {
  if (_browser && _browser.isConnected()) return _browser;
  _browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });
  return _browser;
}

/**
 * Read a chapter via Playwright canvas text interception.
 * @param {string} encodeId    WeRead reader URL ID (from bookInfo.encodeId)
 * @param {number} chapterUid
 * @param {string} chapterTitle  Used to locate the chapter's Y range on canvas
 * @param {string} cookies     WeRead session cookies
 * @returns {Promise<string>} HTML string with chapter text, or '' on failure
 */
async function readChapter(encodeId, chapterUid, chapterTitle, cookies, nextChapterTitles) {
  const browser = await getBrowser();
  const context = await browser.newContext();

  const cookieList = cookies.split(';').map(c => {
    const eq = c.indexOf('=');
    if (eq === -1) return null;
    const name = c.slice(0, eq).trim();
    // __Host- and __Secure- prefixed cookies have strict constraints;
    // they're not WeRead session cookies so skip them.
    if (name.startsWith('__Host-') || name.startsWith('__Secure-')) return null;
    return { name, value: c.slice(eq + 1).trim(), domain: '.weread.qq.com', path: '/' };
  }).filter(Boolean);
  await context.addCookies(cookieList);

  const page = await context.newPage();

  // Inject fillText interceptor before any page script runs
  await page.addInitScript(() => {
    window.__wrText = [];
    const orig = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(text, x, y) {
      if (text) window.__wrText.push({ text, x: Math.round(x), y: Math.round(y) });
      return orig.apply(this, arguments);
    };
  });

  const url = `${WEREAD_READER_BASE}${encodeId}`;
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 20000 });
  } catch (_) { /* continue on timeout */ }
  await page.waitForTimeout(1500);

  // Navigate to the specific chapter via the TOC panel.
  // WeRead SPA ignores ?chapterUid= in the URL — it restores the last-read position.
  // The only reliable approach is to open the TOC and click the target chapter.
  let navigated = false;
  try {
    const tocBtn = page.getByRole('button', { name: '目录' });
    await tocBtn.click({ timeout: 5000 });
    await page.waitForTimeout(800);

    // Use Playwright's native locator click — element.click() in evaluate() doesn't
    // trigger Vue's pointer event listeners needed for SPA navigation.
    const chapterLocator = page.locator(
      'li.readerCatalog_list_item .readerCatalog_list_item_title_text',
      { hasText: chapterTitle }
    ).first();
    const visible = await chapterLocator.isVisible({ timeout: 3000 });
    if (visible) {
      // Clear the buffer BEFORE clicking so we only capture the new chapter's render
      await page.evaluate(() => { window.__wrText = []; });
      await chapterLocator.click({ timeout: 5000 });
      await page.waitForTimeout(2000);
      navigated = true;
    }
  } catch (_) { /* fall back to extractChapter heuristic */ }

  if (!navigated) {
    // No TOC navigation; give initial render more time
    await page.waitForTimeout(2000);
  }

  // Paginate: capture each page's canvas draws independently, then advance.
  // Clear buffer per page to avoid noise-segment misalignment in DRM filtering.
  const MAX_PAGES = 80;
  const allPageChars = [];
  // Capture the first page (already rendered)
  allPageChars.push(await page.evaluate(() => window.__wrText));

  // Titles to detect chapter boundary (array of upcoming chapter titles)
  const titlesToCheck = (nextChapterTitles || []).filter(t => t && t.length >= 2);

  for (let pg = 0; pg < MAX_PAGES; pg++) {
    // Clear buffer, flip page, wait for render
    await page.evaluate(() => { window.__wrText = []; });
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(800);
    const pageChars = await page.evaluate(() => window.__wrText);
    if (!pageChars || pageChars.length === 0) break;
    console.log(`[playwright] page ${pg + 1}: ${pageChars.length} chars`);
    // Check if this page contains any upcoming chapter's title → stop
    if (titlesToCheck.length > 0) {
      const real = stripDrmFake(pageChars);
      if (real.length > 10) {
        const hit = titlesToCheck.find(t => findTitleY(real, t) !== null);
        if (hit) break;
      }
    }
    allPageChars.push(pageChars);
  }
  await context.close();

  console.log(`[playwright] captured ${allPageChars.length} pages total`);

  // Process each page: strip DRM fake text, keep only real text
  const allReal = [];
  for (let pi = 0; pi < allPageChars.length; pi++) {
    const pageChars = allPageChars[pi];
    if (!pageChars || pageChars.length === 0) continue;
    const real = stripDrmFake(pageChars);
    const firstText = real.slice(0, 5).map(c => c.text).join('');
    const lastText = real.slice(-5).map(c => c.text).join('');
    console.log(`[playwright] page ${pi}: ${pageChars.length} raw → ${real.length} real | "${firstText}…${lastText}"`);
    if (real.length > 0) allReal.push(real);
  }
  if (allReal.length === 0) return '';

  // First page: find the chapter title to trim preceding content
  const firstPage = allReal[0];
  const titleY = findTitleY(firstPage, chapterTitle);
  if (titleY !== null) {
    allReal[0] = firstPage.filter(c => c.y >= titleY - 5);
  }

  // Offset each page's Y coordinates so pages don't overlap when combined.
  // Each canvas page renders in the same Y range (~100-500), so we shift each
  // page's chars down by (pageIndex * PAGE_HEIGHT) to create continuous flow.
  const PAGE_HEIGHT = 600; // generous spacing between pages
  const combined = [];
  for (let p = 0; p < allReal.length; p++) {
    for (const c of allReal[p]) {
      combined.push({ ...c, y: c.y + p * PAGE_HEIGHT });
    }
  }
  return reconstructHtml(combined);
}

/**
 * Strip DRM decoy text from a single page's canvas draws.
 * Real text is drawn first (Y monotonically increasing), then decoy text
 * resets Y back to the top. We find the first Y-reset and keep only chars before it.
 */
function stripDrmFake(chars) {
  const filtered = chars.filter(c => !c.text.includes(PROBE_STRING.slice(0, 10)));
  if (filtered.length === 0) return filtered;
  let maxY = 0;
  for (let i = 0; i < filtered.length; i++) {
    if (filtered[i].y < maxY - 50) {
      const real = filtered.slice(0, i);
      // Safety: if we'd discard >80% of chars, the Y-reset is likely a false
      // positive (e.g. bibliography pages with irregular layout). Keep all.
      if (real.length < filtered.length * 0.2) return filtered;
      return real;
    }
    if (filtered[i].y > maxY) maxY = filtered[i].y;
  }
  return filtered; // No DRM detected on this page
}

function findTitleY(chars, title) {
  if (!title || title.length === 0) return null;
  // Look for a run of characters that spell the title with consistent Y
  const titleChars = Array.from(title);
  for (let i = 0; i < chars.length - titleChars.length; i++) {
    const base = chars[i];
    if (base.text !== titleChars[0]) continue;
    let match = true;
    let j = i + 1;
    for (let k = 1; k < titleChars.length && j < chars.length; k++) {
      // Skip non-title characters at the same Y (font probes, punctuation)
      while (j < chars.length && chars[j].text !== titleChars[k] && Math.abs(chars[j].y - base.y) <= 4) j++;
      if (j >= chars.length || chars[j].text !== titleChars[k] || Math.abs(chars[j].y - base.y) > 4) {
        match = false; break;
      }
      j++;
    }
    if (match) return base.y;
  }
  return null;
}

function reconstructHtml(chars) {
  if (!chars || chars.length === 0) return '';

  // Remove pure ASCII probe strings
  const raw = chars.filter(c => !/^[a-zA-Z`~!@#$%^&*()_+=\[\]{}|;:'",.<>?\/\\-]{3,}$/.test(c.text));

  // Deduplicate exact (text, x, y) tuples — WeRead draws each glyph on two canvas layers
  const seen = new Set();
  const content = raw.filter(c => {
    const key = `${c.text}\x00${c.x}\x00${c.y}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Group by Y coordinate (±2px tolerance for same line)
  const lines = [];
  for (const c of content) {
    const existing = lines.find(l => Math.abs(l.y - c.y) <= 2);
    if (existing) {
      existing.chars.push(c);
    } else {
      lines.push({ y: c.y, chars: [c] });
    }
  }

  lines.sort((a, b) => a.y - b.y);
  for (const l of lines) l.chars.sort((a, b) => a.x - b.x);

  // Build paragraphs separated by Y gaps > 45px (line-wrap gap ≈35px, paragraph gap ≈53px+)
  const lineTexts = lines.map(l => l.chars.map(c => c.text).join(''));
  const paragraphs = [];
  let current = [];
  for (let i = 0; i < lines.length; i++) {
    current.push(lineTexts[i]);
    const gap = i + 1 < lines.length ? lines[i + 1].y - lines[i].y : 999;
    if (gap > 45) {
      paragraphs.push(current.join(''));
      current = [];
    }
  }
  if (current.length) paragraphs.push(current.join(''));

  return paragraphs
    .filter(p => p.trim())
    .map(p => `<p>${escHtml(p)}</p>`)
    .join('\n');
}

function escHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function closeBrowser() {
  if (_browser) { await _browser.close(); _browser = null; }
}

module.exports = { readChapter, closeBrowser, findChrome };
