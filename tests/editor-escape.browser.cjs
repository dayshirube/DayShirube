// Saving a memo escapes text that looks like an HTML tag. A "<" that is never closed must not freeze the editor
// (third_party/toastui-editor/editor/src/utils/common.ts, reEscapeHTML).
// Run against the fixture server: node tests/editor-escape.browser.cjs <playwright-core> [chromium|-] [URL]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => window.toastui?.Editor);

  const result = await page.evaluate(() => {
    const el = document.createElement('div'); document.body.append(el);
    const ed = new toastui.Editor({ el, initialEditType: 'wysiwyg', usageStatistics: false, autofocus: false });
    const save = (text) => {
      ed.setMarkdown(''); ed.insertText(text);
      const from = performance.now(); const md = ed.getMarkdown();
      return { md, ms: performance.now() - from };
    };
    // 26 words froze the page for about 30 seconds before the fix, and every 2 more words took 4 times as long
    const words = Array(26).fill('word').join(' ');
    const slow = { space: save(`when x <y ${words}`), wide: save(`x <y ${words.replaceAll(' ', '\u3000')}`) };
    const tags = Object.fromEntries(['a <b> c', 'a <br/> c', 'a <i class="x y"> c', 'a </b > c', 'a <x:y> c', 'x < y', 'x <y and z']
      .map((text) => [text, save(text).md]));
    ed.destroy(); el.remove();
    return { slow, tags };
  });
  for (const [name, { md, ms }] of Object.entries(result.slow)) {
    assert.ok(md.includes('<y') && md.endsWith('word'), `${name}: the text changed: ${md}`);
    assert.ok(ms < 1000, `${name}: saving took ${Math.round(ms)} ms`);
  }
  assert.deepEqual(result.tags, {
    'a <b> c': 'a \\<b> c',
    'a <br/> c': 'a \\<br/> c',
    'a <i class="x y"> c': 'a \\<i class="x y"> c',
    'a </b > c': 'a \\</b > c',
    'a <x:y> c': 'a \\<x:y> c',
    'x < y': 'x < y',
    'x <y and z': 'x <y and z',
  });
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('editor-escape: ok');
})().catch((e) => { console.error(e); process.exit(1); });
