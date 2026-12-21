// Formulas in Markdown (app/js/core/math.js) and in the memo editor (third_party/toastui-editor).
// With the fixture server: node tests/math.browser.cjs <playwright-core> [chromium|-] [URL] [screenshot]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => typeof memoNew === 'function' && typeof mathDraw === 'function');

  const found = await page.evaluate(() => {
    const read = (md) => { const t = document.createElement('template'); t.innerHTML = DOMPurify.sanitize(marked.parse(md)); return [...t.content.querySelectorAll('.md-math')].map((x) => (x.matches('.md-math-block') ? 'block:' : '') + x.textContent); };
    return Object.fromEntries([
      'mass $E = mc^2$ here', '値は$x_1$です', '$$\na_1 + b_1\n$$', '\\(a_1\\) and\n\n\\[\nx^2\n\\]', '$$y^2$$', '$a < b$', '$\\{a\\}$',
      'It costs $5 and $10.', '$5, or $6.', '$HOME/$USER', 'US$100 to US$200', '`$x$`', '```\n$x$\n```', '\\(my_file\\) and \\[link\\]', '\\$x\\$', '$ x $',
    ].map((md) => [md, read(md)]));
  });
  assert.deepEqual(found, {
    'mass $E = mc^2$ here': ['E = mc^2'], '値は$x_1$です': ['x_1'], '$$\na_1 + b_1\n$$': ['block:a_1 + b_1'],
    '\\(a_1\\) and\n\n\\[\nx^2\n\\]': ['a_1', 'block:x^2'], '$$y^2$$': ['block:y^2'], '$a < b$': ['a < b'], '$\\{a\\}$': ['\\{a\\}'],
    'It costs $5 and $10.': [], '$5, or $6.': [], '$HOME/$USER': [], 'US$100 to US$200': [], '`$x$`': [], '```\n$x$\n```': [], '\\(my_file\\) and \\[link\\]': [], '\\$x\\$': [], '$ x $': [],
  });

  // Drawn once on the page, with unsafe commands refused and a broken formula left readable
  await page.evaluate(() => {
    const box = document.createElement('div'); box.id = 'mt'; box.className = 'md-body'; box.style.cssText = 'position:fixed;inset:0;z-index:9999;padding:32px;background:var(--page)';
    box.innerHTML = DOMPurify.sanitize(marked.parse('The root is $x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}$ when $a \\ne 0$.\n\n$$\n\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}\n$$\n\n$\\frac{1$ $\\href{javascript:alert(1)}{x}$'));
    document.body.append(box);
  });
  await page.waitForFunction(() => document.querySelectorAll('#mt .katex').length >= 3);
  assert.equal(await page.locator('#mt .md-math-raw').first().textContent(), '\\frac{1');
  assert.equal(await page.locator('#mt a').count(), 0);
  await page.evaluate(() => document.fonts.ready);
  if (process.argv[5]) await page.screenshot({ path: process.argv[5] });
  const portable = await page.evaluate(() => { const c = document.querySelector('#mt').cloneNode(true); mathPortable(c); return [c.querySelectorAll('math').length, c.querySelectorAll('.katex').length]; });
  assert.equal(portable[0] >= 3 && portable[1], 0);
  await page.evaluate(() => document.querySelector('#mt').remove());

  // The editor gives a formula back exactly as it was written
  await page.evaluate(() => { MEMO.mode = 'edit'; return memoNew(); });
  await page.waitForFunction(() => window.toastui?.Editor);
  const trips = await page.evaluate(() => {
    const el = document.createElement('div'); document.body.append(el);
    const ed = new toastui.Editor({ el, height: '300px', initialEditType: 'wysiwyg' });
    const trip = (md) => { ed.setMarkdown(md); const shown = el.querySelector('.toastui-editor-ww-container').querySelectorAll('.md-math-block').length; ed.insertText(''); return [ed.getMarkdown(), shown]; };
    const list = ['inline $a_1 * b_1 * c$ end', '$\\frac{a}{b}$', '$\\{x\\}$', '$$\na_1 \\\\\nb_{2}\n$$', 'before\n\n$$\nx\n$$\n\nafter', '$$\nnever closed\n\ntext', 'a \\*star\\* and $5 and $10', '* [ ] \n* [x] $y_1$'].map((md) => [md, ...trip(md)]);
    el.remove(); return list;
  });
  for (const [md, back, shown] of trips) {
    assert.equal(back.replace(/\[ \] ?$/m, '[ ] ').trimEnd(), md);   // a line to type on follows a block at the end
    assert.equal(shown, /\$\$\n[^$]+\n\$\$/.test(md) ? 1 : 0, md);
  }
  // A formula block is drawn in the memo and opens for editing with its pen
  await page.evaluate(() => MEMO.ed.setMarkdown('Area of a circle\n\n$$\nS = \\pi r^2\n$$\n\nand $r > 0$'));
  const block = page.locator('.memo-ed .toastui-editor-custom-block');
  await block.locator('.katex').waitFor();
  if (process.argv[5]) await page.screenshot({ path: process.argv[5].replace('.png', '-memo.png') });
  await block.locator('.md-math').dblclick();
  await block.locator('.toastui-editor-custom-block-editor .ProseMirror').click();
  await page.keyboard.press('End'); await page.keyboard.type(' + 1');
  await page.locator('.memo-ed .toastui-editor-ww-container .ProseMirror p').first().click();
  await page.waitForFunction(() => /S = \\pi r\^2 \+ 1/.test(MEMO.ed.getMarkdown()));
  await block.locator('.katex').waitFor();
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('Math: Markdown rules, drawing, safe commands, export copy, editor round trip.');
})().catch((e) => { console.error(e); process.exit(1); });
