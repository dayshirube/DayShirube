// Footnotes (app/js/core/md-footnotes.js) and copying drawn formulas (app/js/core/math.js).
// With the fixture server: node tests/md-footnotes.browser.cjs <playwright-core> [chromium|-] [URL]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => typeof mathDraw === 'function' && typeof MDFN === 'object');

  const out = await page.evaluate(() => {
    const html = (md) => DOMPurify.sanitize(marked.parse(md, { gfm: true, breaks: true }));
    const doc = (md) => { const t = document.createElement('template'); t.innerHTML = html(md); return t.content; };
    const a = doc('First[^b] and second[^a], again[^b].\n\n[^a]: Note **A**\n[^b]: Note B\n  continued\n\n[^unused]: never shown');
    const missing = doc('No note[^x] here.');
    const sameIds = html('x[^1]\n\n[^1]: y') === html('x[^1]\n\n[^1]: y');
    const otherIds = doc('z[^1]\n\n[^1]: w').querySelector('li').id !== doc('x[^1]\n\n[^1]: y').querySelector('li').id;
    return {
      refs: [...a.querySelectorAll('.md-fn-ref a')].map((x) => x.textContent),
      notes: [...a.querySelectorAll('.md-fns li')].map((x) => x.textContent.replace('↩', '').trim()),
      bold: !!a.querySelector('.md-fns li strong'),
      linked: [...a.querySelectorAll('.md-fn-ref a')].every((x) => a.querySelector(x.getAttribute('href'))),
      missing: missing.textContent.trim(), missingLinks: missing.querySelectorAll('a').length,
      code: doc('`[^1]`\n\n[^1]: y').querySelectorAll('.md-fn-ref').length,
      sameIds, otherIds,
    };
  });
  assert.deepEqual(out, {
    refs: ['1', '2', '1'], notes: ['Note Bcontinued', 'Note A'], bold: true, linked: true,
    missing: 'No note[^x] here.', missingLinks: 0, code: 0, sameIds: true, otherIds: true,
  });

  // The memo editor writes footnotes back as they were typed (third_party/toastui-editor/editor/src/utils/common.ts)
  const back = await page.evaluate(() => {
    const el = document.createElement('div'); document.body.append(el);
    const ed = new toastui.Editor({ el, initialEditType: 'wysiwyg', usageStatistics: false });
    ed.setMarkdown('Text[^1] and [link](http://a).\n\n[^1]: Note $x$ [b]'); const md = ed.getMarkdown(); ed.destroy(); el.remove(); return md;
  });
  assert.equal(back, 'Text[^1] and [link](http://a).\n\n[^1]: Note $x$ [b]');

  // Jumping to a note keeps the screen's address
  await page.evaluate(() => {
    const box = document.createElement('div'); box.id = 'fn'; box.className = 'md-body';
    box.style.cssText = 'position:fixed;inset:0;z-index:9999;overflow:auto;padding:24px;background:var(--page)';
    box.innerHTML = DOMPurify.sanitize(marked.parse('Mass $E = mc^2$ here[^1].\n\n$$\na^2 + b^2\n$$\n\nAfter $\\frac{1$ end.' + '\n\nfill'.repeat(80) + '\n\n[^1]: The note'));
    document.body.append(box);
  });
  const hash = await page.evaluate(() => location.hash);
  await page.click('#fn .md-fn-ref a');
  assert.equal(await page.evaluate(() => location.hash), hash);
  await page.waitForFunction(() => document.querySelector('#fn .md-fns li').classList.contains('md-fn-hit'));

  // Drawn once, a broken formula says why, and copying gives the source
  await page.waitForFunction(() => document.querySelectorAll('#fn .katex').length === 2);
  const math = await page.evaluate(() => {
    const raw = document.querySelector('#fn .md-math-raw');
    const before = mathDrawn.size;
    const again = document.createElement('div'); again.innerHTML = '<span class="md-math">E = mc^2</span>'; document.body.append(again);
    mathDraw(again.firstChild); const reused = mathDrawn.size === before && !!again.querySelector('.katex'); again.remove();
    const copy = (node) => {
      const r = document.createRange(); r.selectNodeContents(node); getSelection().removeAllRanges(); getSelection().addRange(r);
      const data = new DataTransfer(); document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
      return [data.getData('text/plain'), data.getData('text/html')];
    };
    const ps = document.querySelectorAll('#fn > p');
    const [line, lineHtml] = copy(ps[0]);
    // A selection that starts inside a formula takes the whole formula
    const r = document.createRange(); r.setStart(document.querySelector('#fn .katex-html .katex-base'), 0); r.setEnd(document.querySelector('#fn .md-math').nextSibling, 0);
    getSelection().removeAllRanges(); getSelection().addRange(r);
    const data = new DataTransfer(); document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
    const r2 = document.createRange(); r2.setStartBefore(ps[0]); r2.setEndAfter(document.querySelector('#fn .md-math-block'));
    getSelection().removeAllRanges(); getSelection().addRange(r2);
    const both = new DataTransfer(); document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: both, bubbles: true, cancelable: true }));
    return { title: raw.title, reused, line, mathml: /<math/.test(lineHtml) && !/katex-html/.test(lineHtml), partial: data.getData('text/plain'), both: both.getData('text/plain') };
  });
  assert.match(math.title, /\S/);
  assert.equal(math.reused, true);
  assert.equal(math.line, 'Mass $E = mc^2$ here1.');   // 1 is the footnote mark
  assert.equal(math.mathml, true);
  assert.equal(math.partial, '$E = mc^2$');
  assert.equal(math.both, 'Mass $E = mc^2$ here1.\n\n$$\na^2 + b^2\n$$');
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('md-footnotes: ok');
})().catch((e) => { console.error(e); process.exit(1); });
