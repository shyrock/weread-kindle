/**
 * Persistent config stored as JSON on disk.
 * Holds WeRead cookies + display preferences.
 */
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, 'config.json');

const DEFAULTS = {
  cookies: '',
  prefs: {
    fontSize: 20,
    lineHeight: 1.9,
    margin: 16,
    fontFamily: '"Georgia", "Noto Serif SC", serif',
    theme: 'light',   // light | sepia | dark
  },
};

function load() {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    const saved = JSON.parse(raw);
    return {
      cookies: saved.cookies ?? DEFAULTS.cookies,
      prefs: { ...DEFAULTS.prefs, ...(saved.prefs ?? {}) },
    };
  } catch {
    return { ...DEFAULTS, prefs: { ...DEFAULTS.prefs } };
  }
}

function save(data) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(data, null, 2), 'utf8');
}

module.exports = { load, save, DEFAULTS };
