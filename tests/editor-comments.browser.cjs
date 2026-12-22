// HTML comments inside a paragraph, unclosed comments and broken tags open in the rich text view and are saved as written.
// They used to throw, which left the previous memo in the shared editor. When loading fails for any other reason,
// the memo, document and phone screens must not show the previous text (memo.js, doc-edit.js, mobile/memo.js).
// Run against the fixture server: node tests/editor-comments.browser.cjs <playwright-core> [chromium|-] [URL]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

const SAME = [   // saved exactly as written
  'text <!-- note --> more', 'text <!-- a * b_c [x] --> more', '**bold <!-- x --> text**', 'one <!-- a --><!-- b --> two',
  'text <!-- first\nsecond --> more', '**bold <!-- first\nsecond --> text**', '# Title <!-- x -->', '* item <!-- x -->',
  '> quote <!-- first\n> second --> more', '| a | b |\n| --- | --- |\n| <!-- x --> 1 | 2 <!-- y --> |', '[link <!-- x -->](https://example.com)',
  '<!-- closed -->', 'a\n\n<!-- open', '<!-- open\n\nstill open', '<!-- a --!> b', '<?php echo 1; ?>', '<!DOCTYPE html>', 'text <?x y?> more',
  '<div class="never closed', 'a \\<!-- shown --> b',
  '* <!-- a -->', '1. <!-- a --> b', '* a\n* <!-- open', '* <!-- a\n    b -->', '* a\n\n    <!-- b\n    c -->', '> <!-- open\n> b', '> <!-- a\n> b -->',
];

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  let browser = await launchChromium();
  let page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => window.toastui?.Editor && typeof memoMountEditor === 'function');

  const got = await page.evaluate((list) => {
    const el = document.createElement('div'); document.body.append(el);
    const ed = new toastui.Editor({ el, initialEditType: 'wysiwyg', usageStatistics: false, autofocus: false });
    const out = list.map((md) => {
      ed.setMarkdown('previous');
      try { ed.setMarkdown(md); } catch (e) { return String(e); }
      const once = ed.getMarkdown(); ed.setMarkdown(once); ed.setMarkdown(ed.getMarkdown());   // a third save shows an indent that grows
      return once === ed.getMarkdown() ? once : `not stable: ${once} -> ${ed.getMarkdown()}`;
    });
    // Text typed after a comment is ordinary text again
    ed.setMarkdown('a <!-- x -->'); ed.moveCursorToEnd(); ed.insertText(' <b>');
    const typed = ed.getMarkdown();
    // Nothing in a comment runs or becomes an element
    ed.setMarkdown('a <!-- <img src=x onerror="window.__ran=1"> --> b\n\n<!-- open <img src=x onerror="window.__ran=1">');
    const made = el.querySelectorAll('.ProseMirror img:not(.ProseMirror-separator)').length;
    ed.destroy();
    const auto = new toastui.Editor({ el, initialEditType: 'markdown', previewStyle: 'vertical', usageStatistics: false, autofocus: false, extendedAutolinks: true });
    const links = ['www.example.com/a', 'see https://example.com/?a=1.', 'http://a.co', 'wwwhat is this', 'www or not', 'https:// foo bar'].map((md) => {
      auto.setMarkdown(md); const h = document.createElement('div'); h.innerHTML = auto.getHTML(); return h.querySelector('a')?.getAttribute('href') || null;
    });
    auto.destroy(); el.remove();
    return { out, typed, made, links };
  }, SAME);
  assert.deepEqual(got.out.map((md) => md.trimEnd()), SAME);   // the editor ends a table with a newline
  assert.equal(got.typed, 'a <!-- x --> \\<b>');
  assert.equal(got.made, 0);
  assert.deepEqual(got.links, ['http://www.example.com/a', 'https://example.com/?a=1', 'http://a.co', null, null, null]);

  // The memo screen: a failed load shows a message, not the previous memo, and the next memo opens and saves
  const memo = await page.evaluate(async () => {
    const wait = async (ok) => { for (let i = 0; i < 100 && !ok(); i += 1) await new Promise((r) => setTimeout(r, 50)); };
    const open = async (text) => { memoNew(); await wait(() => document.querySelector('#memoEdHost .memo-ed')); MEMO.cur.text = text; await memoMountEditor(); };
    const host = () => document.querySelector('#memoEdHost');
    await open('first memo');
    const real = MEMO.ed.setMarkdown;
    MEMO.ed.setMarkdown = () => { throw new Error('broken'); };
    MEMO.cur = { ...MEMO.cur, text: 'second memo' }; await memoMountEditor();
    const failed = { text: host().textContent, editor: !!host().querySelector('.memo-ed'), kept: MEMO.cur.text };
    MEMO.ed.setMarkdown = real;
    MEMO.cur = { ...MEMO.cur, text: 'third memo' }; await memoMountEditor();
    MEMO.ed.moveCursorToEnd(); MEMO.ed.insertText('!'); await wait(() => MEMO.cur.text.endsWith('!'));
    return { failed, next: host().querySelector('.ProseMirror')?.textContent, saved: MEMO.cur.text };
  });
  assert.equal(memo.failed.editor, false);
  assert.match(memo.failed.text, /broken/);
  assert.doesNotMatch(memo.failed.text, /first memo/);
  assert.equal(memo.failed.kept, 'second memo');
  assert.equal(memo.saved.trim(), 'third memo!');

  // The document editor: a failed load goes back to the document instead of leaving an empty editor open
  const doc = await page.evaluate(async () => {
    const real = [toastui.Editor.prototype.setMarkdown, window.openDoc, DOCS.cur], opened = [];
    drawer.insertAdjacentHTML('beforeend', '<div class="mdoc" id="probe"><div class="mdoc-main"></div></div>');
    window.openDoc = (path) => { opened.push(path); };
    toastui.Editor.prototype.setMarkdown = function (md, ...rest) { if (md === 'text') throw new Error('broken'); return real[0].call(this, md, ...rest); };
    DOCS.cur = { path: 'a.md', text: 'text' };
    try { await docEditStart(); return { opened, editor: DOCED.ed, editing: !!drawer.querySelector('.mdoc.editing') }; }
    finally { [toastui.Editor.prototype.setMarkdown, window.openDoc, DOCS.cur] = real; drawer.querySelector('#probe').remove(); }
  });
  assert.deepEqual(doc, { opened: ['a.md'], editor: null, editing: false });
  assert.deepEqual(errors, []);
  await browser.close();

  // The phone falls back to the plain text field with the text that could not be opened
  browser = await launchChromium();
  page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  await page.goto(`${base}/m.html#memo`);
  await page.waitForFunction(() => typeof memoLoadEditor === 'function');
  const phone = await page.evaluate(async () => {
    const host = document.createElement('div'); host.id = 'm-memo-host';
    if (!document.querySelector('#m-memo-host')) document.body.append(host);
    M.memoText = 'first'; await memoLoadEditor();
    MED.mt.load = () => { throw new Error('broken'); };
    M.memoText = 'second'; memoMount(false);
    return { fail: M.memoEdFail, mute: MED.mute, text: M.memoText };
  });
  assert.deepEqual(phone, { fail: true, mute: false, text: 'second' });
  await browser.close();
  console.log('editor-comments: ok');
})().catch((e) => { console.error(e); process.exit(1); });
