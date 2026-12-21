// Bold and italics next to Japanese text (app/js/core/md-cjk.js and the memo editor), memo line breaks on the phone,
// and table alignment in headings. With the fixture server:
//   node tests/md-cjk.browser.cjs <playwright-core> [chromium|-] [URL]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => window.marked && window.toastui && typeof memoNew === 'function');

  const cases = {
    '**「重要」**です': '<strong>「重要」</strong>です',
    'これは**「重要」**です': 'これは<strong>「重要」</strong>です',
    '**重要。**次へ': '<strong>重要。</strong>次へ',
    '**100%**の割合': '<strong>100%</strong>の割合',
    '*「強調」*です': '<em>「強調」</em>です',
    '***「両方」***です': '<strong><em>「両方」</em></strong>です',
    '**「a `b**c` d」**です': '<strong>「a <code>b**c</code> d」</strong>です',
    'これは**重要**です': 'これは<strong>重要</strong>です',
    // unchanged: English, spaces, code and escapes
    '**bold** text': '<strong>bold</strong> text',
    'a ** b ** c': 'a ** b ** c',
    '2 * 3 * 4': '2 * 3 * 4',
    '`**「x」**です`': '<code>**「x」**です</code>',
    '\\*\\*「x」\\*\\*です': '**「x」**です',
    'snake_case_name': 'snake_case_name',
    '**「a」\n\n」**です': '**「a」</p>\n<p>」**です',
  };
  const shown = await page.evaluate((cs) => Object.fromEntries(Object.keys(cs).map((md) => [md, marked.parse(md).trim().replace(/^<p>|<\/p>$/g, '')])), cases);
  assert.deepEqual(shown, cases);

  // The memo editor reads them too, and bold made with the button survives saving and opening again
  const editor = await page.evaluate(() => {
    const el = document.createElement('div'); document.body.append(el);
    const ed = new toastui.Editor({ el, initialEditType: 'wysiwyg', usageStatistics: false });
    ed.setMarkdown('**「重要」**です、これは**100%**の話');
    const loaded = el.querySelectorAll('.ProseMirror strong').length;
    ed.setMarkdown('「重要」です'); ed.setSelection(1, 5); ed.exec('bold');
    const md = ed.getMarkdown(); ed.setMarkdown(md);
    const again = [...el.querySelectorAll('.ProseMirror strong')].map((x) => x.textContent);
    ed.setMarkdown('a ** b ** c and snake_case_name');
    const plain = el.querySelectorAll('.ProseMirror strong, .ProseMirror em').length;
    ed.destroy(); el.remove();
    return { loaded, md, again, plain };
  });
  assert.deepEqual(editor, { loaded: 2, md: '**「重要」**です', again: ['「重要」'], plain: 0 });

  // Table headings follow |-:| and |:-:|
  const align = await page.evaluate(() => {
    const d = document.createElement('div'); d.className = 'md-body';
    d.innerHTML = DOMPurify.sanitize(marked.parse('| 項目 | 金額 | 区分 |\n|:-|-:|:-:|\n| A | 1,000 | x |')); document.body.append(d);
    const out = [...d.querySelectorAll('th')].map((x) => getComputedStyle(x).textAlign); d.remove(); return out;
  });
  assert.deepEqual(align, ['left', 'right', 'center']);

  // The phone memo sheet breaks lines as the PC memo screen does
  await page.goto(`${base}/m.html`);
  await page.waitForFunction(() => typeof paintMemoSheet === 'function');
  const src = await page.evaluate(() => paintMemoSheet.toString());
  assert.match(src, /marked\.parse\(j\.text \|\| "", \{ gfm: true, breaks: true \}\)/);
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('md-cjk: ok');
})().catch((e) => { console.error(e); process.exit(1); });
