import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THEME_LS_KEY,
  DEFAULT_THEME_ID,
  THEME_IDS,
  THEME_LIST,
  normalizeThemeId,
  getThemeMeta,
  loadSavedTheme,
  saveTheme,
} from './themes.js';

test('defines 4 curated themes with valid metadata and 3 swatches each', () => {
  assert.equal(THEME_LIST.length, 4);
  assert.deepEqual(
    THEME_LIST.map((t) => t.id),
    [THEME_IDS.PAPER, THEME_IDS.MIST, THEME_IDS.SAGE, THEME_IDS.MIDNIGHT]
  );
  for (const item of THEME_LIST) {
    assert.ok(item.name && item.desc);
    assert.match(item.pageBgColor, /^#[0-9a-f]{6}$/i);
    assert.equal(item.swatches.length, 3);
  }
});

test('normalizeThemeId migrates legacy aurora to mist and falls back safely', () => {
  assert.equal(normalizeThemeId('aurora'), THEME_IDS.MIST);
  assert.equal(normalizeThemeId(' AURORA '), THEME_IDS.MIST);
  assert.equal(normalizeThemeId('sage'), THEME_IDS.SAGE);
  assert.equal(normalizeThemeId('midnight'), THEME_IDS.MIDNIGHT);
  assert.equal(normalizeThemeId('unknown-theme'), DEFAULT_THEME_ID);
  assert.equal(normalizeThemeId(null), DEFAULT_THEME_ID);
});

test('getThemeMeta returns matched theme metadata or default fallback', () => {
  assert.equal(getThemeMeta('aurora').id, THEME_IDS.MIST);
  assert.equal(getThemeMeta('midnight').pageBgColor, '#0B1220');
  assert.equal(getThemeMeta('bad').id, DEFAULT_THEME_ID);
});

test('loadSavedTheme and saveTheme handle storage reads, writes, and errors gracefully', () => {
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v),
  };

  assert.equal(loadSavedTheme(storage), DEFAULT_THEME_ID);
  mem.set(THEME_LS_KEY, 'aurora');
  assert.equal(loadSavedTheme(storage), THEME_IDS.MIST);

  saveTheme(storage, 'sage');
  assert.equal(mem.get(THEME_LS_KEY), THEME_IDS.SAGE);
  assert.equal(loadSavedTheme(storage), THEME_IDS.SAGE);

  saveTheme(storage, 'invalid');
  assert.equal(mem.get(THEME_LS_KEY), DEFAULT_THEME_ID);

  const broken = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('quota'); },
  };
  assert.equal(loadSavedTheme(broken), DEFAULT_THEME_ID);
  assert.doesNotThrow(() => saveTheme(broken, 'midnight'));
});
