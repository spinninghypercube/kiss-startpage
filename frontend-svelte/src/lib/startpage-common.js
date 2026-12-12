import { getButtonColorPair, normalizeTheme } from './theme.js';

const modeKey = 'homelabStartpageLinkMode';
const tabKey = 'homelabStartpageActiveTab';

function readPreference(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function savePreference(key, value) {
  try { localStorage.setItem(key, value); } catch { /* The active view retains the choice in memory. */ }
}

export const preferences = {
  getTab: () => readPreference(tabKey) || '',
  setTab: id => savePreference(tabKey, id),
  getMode: () => readPreference(modeKey) === 'internal' ? 'internal' : 'external',
  setMode: mode => savePreference(modeKey, mode)
};

export function resolveLink(value, mode = 'external') {
  const text = value?.trim() || '';
  if (!text || /^(javascript|data|vbscript):/i.test(text.replace(/\s/g, ''))) return '';
  if (/^(?:tel|sms|mailto):/i.test(text)) return text;
  const scheme = mode === 'internal' ? 'http' : 'https';
  let href = text;
  if (text.startsWith('//')) href = `${scheme}:${text}`;
  else if (/^(?:localhost|\[[\da-f:]+\]|[\w-]+(?:\.[\w-]+)+)(?::\d+)?(?:[/?#].*)?$/i.test(text)
    || /^[\w-]+:\d+(?:[/?#].*)?$/.test(text)
    || (mode === 'internal' && /^[\w-]+$/.test(text))) href = `${scheme}://${text}`;
  if (/^https?:/i.test(href)) {
    try { new URL(href); } catch { return ''; }
  }
  return href;
}

export function iconSource(buttonEntry) {
  if (buttonEntry && buttonEntry.iconData) return buttonEntry.iconData;
  if (buttonEntry && buttonEntry.icon) return 'icons/' + buttonEntry.icon;
  return '';
}

// Both launcher and editor derive presentation from the same configuration entries.
export function decorateGroups(dashboard, theme) {
  const themeSource = normalizeTheme({ ...dashboard, ...theme });
  let colorIndex = 0;
  return (Array.isArray(dashboard?.groups) ? dashboard.groups : []).map((group) => ({
    group,
    entries: (Array.isArray(group.entries) ? group.entries : []).map((entry) => {
      const color = getButtonColorPair(themeSource, group, colorIndex);
      colorIndex += 1;
      return { entry, color, iconSrc: iconSource(entry) };
    })
  }));
}

export function readFileAsDataUrl(file, signal) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const abort = () => reader.abort();
    signal.addEventListener('abort', abort);
    reader.onloadend = () => signal.removeEventListener('abort', abort);
    reader.onabort = () => reject(signal.reason);
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Unable to read icon file.'));
    reader.readAsDataURL(file);
  });
}
