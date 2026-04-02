/**
 * Cookie auto-configuration via WeRead QR code login.
 *
 * Flow:
 *   1. startLogin()  → launches headless Chrome (or reuses existing), navigates to WeRead
 *   2. getQrScreenshot() → screenshots the QR code area, auto-refreshes if expired
 *   3. pollStatus()  → checks if login succeeded (wr_skey cookie present)
 *   4. On success: extracts cookies string, saves to config.json, closes context
 *
 * Only one login session is active at a time. Browser is reused across refreshes.
 */
const { chromium } = require('playwright-core');
const cfg = require('../config');

const { findChrome } = require('./playwright-reader');

let _browser = null;
let _session = null; // { context, page, status, cookies }

async function ensureBrowser() {
  if (_browser && _browser.isConnected()) return _browser;
  _browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });
  return _browser;
}

async function startLogin() {
  // Close previous context but keep browser alive
  if (_session) {
    try { await _session.context.close(); } catch (_) {}
    _session = null;
  }

  const browser = await ensureBrowser();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  const page = await context.newPage();

  _session = { context, page, status: 'waiting', cookies: null };

  try {
    await page.goto('https://weread.qq.com/#login', {
      waitUntil: 'networkidle',
      timeout: 20000,
    });
  } catch (_) {}
  await page.waitForTimeout(1500);

  return { status: 'waiting' };
}

async function getQrScreenshot() {
  if (!_session || !_session.page) return null;
  try {
    // Auto-refresh expired QR codes
    const expired = _session.page.locator('text=点击刷新二维码, text=二维码已失效, .qrcode-refresh, [class*="refresh"]').first();
    const isExpired = await expired.isVisible({ timeout: 800 }).catch(() => false);
    if (isExpired) {
      await expired.click().catch(() => {});
      await _session.page.waitForTimeout(1500);
    }
  } catch (_) {}
  // Try to screenshot just the QR dialog for a larger image
  try {
    const selectors = [
      '.login__qrcode_wrap',
      '.login__qrcode',
      '[class*="loginDialog"]',
      '[class*="login-dialog"]',
      '[class*="qrcode_wrap"]',
    ];
    for (const sel of selectors) {
      const el = _session.page.locator(sel).first();
      if (await el.isVisible({ timeout: 300 }).catch(() => false)) {
        return await el.screenshot({ type: 'png' });
      }
    }
  } catch (_) {}
  // Fallback: clip center area
  try {
    return await _session.page.screenshot({
      type: 'png',
      clip: { x: 340, y: 100, width: 600, height: 600 },
    });
  } catch (_) {
    return null;
  }
}

async function pollStatus() {
  if (!_session) return { status: 'idle' };
  if (_session.status === 'done') {
    return { status: 'done', cookies: _session.cookies };
  }

  try {
    const browserCookies = await _session.context.cookies('https://weread.qq.com');
    const skeyEntry = browserCookies.find(c => c.name === 'wr_skey');
    if (skeyEntry && skeyEntry.value) {
      const cookieStr = browserCookies
        .filter(c => c.name.startsWith('wr_'))
        .map(c => `${c.name}=${c.value}`)
        .join('; ');

      const { prefs } = cfg.load();
      cfg.save({ cookies: cookieStr, prefs });

      _session.status = 'done';
      _session.cookies = cookieStr;

      // Clean up context (keep browser for future logins)
      setTimeout(async () => {
        if (_session) {
          try { await _session.context.close(); } catch (_) {}
          _session = null;
        }
      }, 3000);

      return { status: 'done', cookies: cookieStr };
    }
  } catch (_) {}

  return { status: 'waiting' };
}

async function cancelLogin() {
  if (_session) {
    try { await _session.context.close(); } catch (_) {}
    _session = null;
  }
}

function isActive() {
  return _session !== null && _session.status === 'waiting';
}

module.exports = { startLogin, getQrScreenshot, pollStatus, cancelLogin, isActive };
