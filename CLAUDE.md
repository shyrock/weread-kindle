# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm start          # Run server (default port 3000)
npm run dev        # Run with auto-reload (node --watch)
PORT=8080 npm start  # Custom port
```

No test or lint tooling is configured.

## Architecture

Express proxy server that fetches content from WeRead (`i.weread.qq.com`) and renders Kindle-friendly HTML. Single-user, no authentication layer — anyone on the network can use it.

**Request flow:**
```
Kindle browser → Express routes → services/weread.js (axios) → WeRead API
                                       ↕
                                  config.json (cookies + display prefs)
                                       ↕
                              views/layout.js (HTML/CSS render)
```

**Routes → Services pattern:**
- `routes/shelf.js` — scrapes SSR HTML from `weread.qq.com/web/shelf`, extracts `window.__INITIAL_STATE__` via Node `vm` module
- `routes/reader.js` — fetches book info, chapter list, chapter content via JSON APIs; sanitizes HTML before rendering
- `routes/settings.js` — GET/POST form to save cookies and display preferences to `config.json`
- `services/weread.js` — all WeRead API calls; handles inconsistent response shapes with fallbacks
- `views/layout.js` — generates full HTML pages with dynamic CSS (theme, font size, line height, margins)

## Key Design Decisions

**Cookie auth:** WeRead session cookies are stored in `config.json` and sent with every request via `buildHeaders()` with a Chrome User-Agent. Two ways to obtain cookies: (1) **QR scan login** — `/settings/login` launches headless Chrome via Playwright, screenshots the WeRead QR code, user scans with WeChat, cookies are extracted and saved automatically; (2) manual paste from browser DevTools on the settings page.

**Content sanitization:** `sanitizeContent()` in `reader.js` strips `<script>`, `<style>`, `<iframe>`, inline event handlers, and inline styles from WeRead HTML — it is not a full sanitizer. `escHtml()` in `layout.js` handles HTML escaping.

**Kindle CSS:** `kindleCSS()` in `layout.js` generates all CSS dynamically from stored prefs. Targets Kindle WebKit: avoids complex JS, caps max-width at 680px, uses simple flexbox.

**config.json schema:**
```json
{
  "cookies": "wr_vid=...; wr_skey=...; wr_token=...",
  "prefs": {
    "fontSize": 20,
    "lineHeight": 1.9,
    "margin": 16,
    "fontFamily": "\"Georgia\",\"Noto Serif SC\",serif",
    "theme": "light"
  }
}
```
Valid theme values: `light`, `sepia`, `dark`. Font size range: 12–36. Line height: 1.2–3.0.

**Playwright fallback for EPUB DRM:** When the `readChapter` API returns -2012 (login expired or DRM-protected content), `services/playwright-reader.js` launches headless Chrome to capture canvas `fillText` draws. WeRead renders EPUB text via canvas with a DRM scheme that draws real text first, then decoy text in a second pass. `stripDrmFake()` detects the Y-coordinate reset between passes and discards the decoy chars. Requires Chrome/Chromium installed on the system — auto-detected via `findChrome()`, or override with `CHROME_PATH` env var.

**CommonJS only** — no ES modules (`require`/`module.exports` throughout).

**UI language:** All user-facing strings are Simplified Chinese.
