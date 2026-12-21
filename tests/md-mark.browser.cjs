// Highlights ==text== (app/js/core/md-mark.js): rendered Markdown, the memo editor and the Word export.
// With the fixture server: node tests/md-mark.browser.cjs <playwright-core> [chromium|-] [URL] [screenshot]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => typeof markEditPlugin === 'function' && typeof memoNew === 'function');

  const cases = {
    'これは==大事==です': 'これは<mark>大事</mark>です',
    '==**太字の**マーカー==': '<mark><strong>太字の</strong>マーカー</mark>',
    '==「重要」==と==二つ目==': '<mark>「重要」</mark>と<mark>二つ目</mark>',
    'a === b': 'a === b',
    'a == b == c': 'a == b == c',
    'x ==> y': 'x ==&gt; y',
    '`==code==`': '<code>==code==</code>',
    '\\==not\\==': '==not==',
    '====': '====',
    '=={green}緑== =={blue}青==': '<mark class="mk-green">緑</mark> <mark class="mk-blue">青</mark>',
    '=={yellow}黄==': '<mark>黄</mark>',
    '=={red}不明==': '<mark>{red}不明</mark>',
  };
  const shown = await page.evaluate((cs) => Object.fromEntries(Object.keys(cs).map((md) => [md, marked.parse(md).trim().replace(/^<p>|<\/p>$/g, '')])), cases);
  assert.deepEqual(shown, cases);
  assert.equal(await page.evaluate(() => DOMPurify.sanitize(marked.parse('==x==')).includes('<mark>x</mark>')), true);
  assert.equal(await page.evaluate(() => DOMPurify.sanitize(marked.parse('=={pink}x==')).includes('<mark class="mk-pink">x</mark>')), true);

  // Memo editor: highlighted, == hidden until the cursor touches it, and the text kept as written
  await page.evaluate(() => memoNew());
  await page.waitForFunction(() => MEMO.ed && document.querySelector('.memo-ed .ProseMirror'));
  const md = 'これは==大事な点==です。`==code==` もある。';
  await page.evaluate((text) => MEMO.ed.setMarkdown(text), md);
  const look = () => page.evaluate(() => ({
    marked: [...document.querySelectorAll('.ProseMirror .md-mark')].map((x) => x.textContent),
    hidden: document.querySelectorAll('.ProseMirror .md-mark-hide').length,
    text: MEMO.ed.getMarkdown(),
  }));
  await page.evaluate(() => { const v = MEMO.ed.wwEditor.view; v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.atEnd(v.state.doc))); });
  assert.deepEqual(await look(), { marked: ['大事な点'], hidden: 2, text: md });
  if (process.argv[5]) await page.locator('.memo-ed').screenshot({ path: process.argv[5] });
  await page.evaluate(() => {
    const v = MEMO.ed.wwEditor.view; let at = -1;
    v.state.doc.descendants((n, pos) => { if (n.isText && at < 0) { const i = n.text.indexOf('大事'); if (i >= 0) at = pos + i + 1; } });
    v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.create(v.state.doc, at)));
  });
  assert.deepEqual(await look(), { marked: ['大事な点'], hidden: 0, text: md });

  // The "/" menu inserts the marks and leaves the cursor between them
  await page.evaluate(() => MEMO.ed.setMarkdown(''));
  await page.click('.memo-ed .toastui-editor-ww-container .ProseMirror');
  await page.keyboard.type('前 /まーかー');
  await page.locator('.mdb-menu:not([hidden]) button.on').waitFor();
  assert.equal(await page.locator('.mdb-menu:not([hidden]) button.on').textContent(), 'マーカー');
  await page.keyboard.press('Enter');
  await page.keyboard.type('要点');
  assert.equal(await page.evaluate(() => MEMO.ed.getMarkdown()), '前 ==要点==');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.ProseMirror .md-mark')].map((x) => x.textContent)), ['要点']);

  // Toolbar button: wraps the selection (spaces stay outside), then takes the == off again
  await page.evaluate(() => MEMO.ed.setMarkdown('今日は **締切** と 大事な点 がある'));
  const pick = (word, pad = 0) => page.evaluate(([w, p]) => {
    const v = MEMO.ed.wwEditor.view; let at = -1;
    v.state.doc.descendants((n, pos) => { if (n.isText && at < 0) { const i = n.text.indexOf(w); if (i >= 0) at = pos + i; } });
    v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.create(v.state.doc, at - p, at + w.length + p)));
  }, [word, pad]);
  const button = page.locator('.memo-ed .toastui-editor-toolbar button.mark');
  assert.equal(await button.getAttribute('aria-label'), 'マーカー');
  const choose = async (color) => { await button.click(); await page.locator(`.mk-pal [data-mk="${color}"]`).click(); assert.equal(await page.locator('.mk-pal').count(), 0); };
  await pick('大事な点', 1); await choose('yellow');
  assert.equal(await page.evaluate(() => MEMO.ed.getMarkdown()), '今日は **締切** と ==大事な点== がある');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.ProseMirror .md-mark')].map((x) => x.textContent)), ['大事な点']);
  assert.equal(await page.evaluate(() => { const v = MEMO.ed.wwEditor.view; return v.state.doc.textBetween(v.state.selection.from, v.state.selection.to); }), '大事な点');
  await page.keyboard.type('要点');   // the selection stays on the text, so typing replaces it inside the marks
  assert.equal(await page.evaluate(() => MEMO.ed.getMarkdown()), '今日は **締切** と ==要点== がある');
  await pick('要'); await choose('blue');   // a color inside a highlight changes it
  assert.equal(await page.evaluate(() => MEMO.ed.getMarkdown()), '今日は **締切** と =={blue}要点== がある');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.ProseMirror .md-mark.mk-blue')].map((x) => x.textContent)), ['要点']);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.ProseMirror .md-mark-hide')].map((x) => x.textContent).join('')), '');   // the cursor is on it: {blue} shows
  await pick('要'); await choose('none');   // [外す] takes it off, {blue} too
  assert.equal(await page.evaluate(() => MEMO.ed.getMarkdown()), '今日は **締切** と 要点 がある');
  await button.click(); await page.keyboard.press('Escape'); assert.equal(await page.locator('.mk-pal').count(), 0);
  await pick('締切'); await choose('yellow');   // next to bold: the == are plain text, outside the bold
  assert.match(await page.evaluate(() => MEMO.ed.getMarkdown()), /==\*\*締切\*\*==|\*\*==締切==\*\*/);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.ProseMirror .md-mark')].map((x) => x.textContent).join('')), '締切');

  // The palette in the Markdown (textarea) mode of the memo
  await page.evaluate(() => { const ta = document.createElement('textarea'); ta.id = 'memoText'; ta.value = 'a 大事 b'; document.body.append(ta); ta.setSelectionRange(2, 4); });
  await page.evaluate(() => memoFmt('mark', document.querySelector('#memoText')));
  await page.locator('.mk-pal [data-mk="pink"]').click();
  assert.equal(await page.evaluate(() => document.querySelector('#memoText').value), 'a =={pink}大事== b');
  await page.evaluate(() => document.querySelector('#memoText').remove());

  // Word export: a yellow highlight, and shading for the other colors
  const xml = await page.evaluate(async () => {
    const box = document.createElement('div'); box.className = 'md-body'; box.innerHTML = DOMPurify.sanitize(marked.parse('前==マーカー==後=={green}緑色=='));
    const D = await loadDocx(); const doc = new D.Document({ sections: [{ children: await wordBlocks(D, box) }] });
    const s = document.createElement('script'); s.src = 'vendor/jszip.min.js'; document.head.append(s); await new Promise((r) => (s.onload = r));
    return (await JSZip.loadAsync(await D.Packer.toBlob(doc))).file('word/document.xml').async('string');
  });
  assert.match(xml, /<w:highlight w:val="yellow"\/>.*?<w:t[^>]*>マーカー<\/w:t>/s);
  assert.match(xml, /<w:shd [^>]*w:fill="B2F2BB"[^>]*\/>.*?<w:t[^>]*>緑色<\/w:t>/s);
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('md-mark: ok');
})().catch((e) => { console.error(e); process.exit(1); });
