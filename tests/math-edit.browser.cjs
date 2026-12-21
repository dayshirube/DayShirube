// Formulas in a sentence of the memo editor (mathEditPlugin in app/js/core/math.js).
// With the fixture server: node tests/math-edit.browser.cjs <playwright-core> [chromium|-] [URL] [screenshot]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => typeof memoNew === 'function' && typeof mathEditPlugin === 'function');
  await page.evaluate(() => memoNew());
  await page.waitForFunction(() => MEMO.ed && document.querySelector('.memo-ed .ProseMirror'));
  const md = 'Area $S = \\pi r^2$ and $$a+b$$, price $5 and $10, code `$x$`, broken $\\frac{1$.';
  await page.evaluate((text) => { MEMO.ed.setMarkdown(text); MEMO.ed.blur?.(); }, md);
  // KaTeX loads on the first formula, then the editor draws again
  await page.waitForFunction(() => document.querySelectorAll('.ProseMirror .md-math-edit .katex').length === 2);
  const shown = await page.evaluate(() => ({
    drawn: [...document.querySelectorAll('.ProseMirror .md-math-edit')].map((x) => x.dataset.tex),
    hidden: [...document.querySelectorAll('.ProseMirror .md-math-src')].map((x) => x.textContent),
    raw: document.querySelector('.ProseMirror .md-math-bad')?.title || '',
    rawText: document.querySelector('.ProseMirror .md-math-bad')?.textContent,
    text: MEMO.ed.getMarkdown(),
  }));
  assert.deepEqual(shown.drawn, ['S = \\pi r^2', 'a+b']);
  assert.deepEqual(shown.hidden, ['$S = \\pi r^2$', '$$a+b$$']);
  assert.match(shown.raw, /\S/);
  assert.equal(shown.rawText, '$\\frac{1$');
  assert.equal(shown.text, md);

  // The cursor on a formula shows what was written, and typing changes the source
  const edited = await page.evaluate(() => {
    const v = MEMO.ed.wwEditor.view, TextSelection = v.state.selection.constructor;   // a text selection after setMarkdown
    let at = -1; v.state.doc.descendants((n, pos) => { if (n.isText && at < 0) { const i = n.text.indexOf('r^2'); if (i >= 0) at = pos + i + 3; } });
    v.focus(); v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, at)));
    const open = [...document.querySelectorAll('.ProseMirror .md-math-edit')].map((x) => x.dataset.tex);
    v.dispatch(v.state.tr.insertText('+1'));
    return { open, text: MEMO.ed.getMarkdown() };
  });
  assert.deepEqual(edited.open, ['a+b']);
  assert.equal(edited.text, md.replace('r^2', 'r^2+1'));
  // Moving away draws it again with the new source
  await page.evaluate(() => { const v = MEMO.ed.wwEditor.view; v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.atEnd(v.state.doc))); });
  assert.equal(await page.evaluate(() => document.querySelector('.ProseMirror .md-math-edit').dataset.tex), 'S = \\pi r^2+1');
  if (process.argv[5]) await page.locator('.memo-ed').screenshot({ path: process.argv[5] });
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('math-edit: ok');
})().catch((e) => { console.error(e); process.exit(1); });
