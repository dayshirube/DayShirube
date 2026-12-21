// Code colours in rendered Markdown (app/js/core/code-highlight.js).
// With the fixture server: node tests/code-highlight.browser.cjs <playwright-core> [chromium|-] [URL] [screenshot]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => typeof hlPaint === 'function' && window.marked);
  const md = [
    '```js\nconst a = "<script>alert(1)</script>"; // note\nfunction f(x) { return x + 1; }\n```',
    '```python\ndef f(x):\n    return 42\n```',
    '```powershell\nGet-ChildItem -Path C:\\ | Where-Object { $_.Length -gt 1 }\n```',
    '```\nplain text, no language\n```',
    '```nosuchlang\nkeep me\n```',
  ].join('\n\n');
  await page.evaluate((text) => {
    const box = document.createElement('div'); box.id = 'hl'; box.className = 'md-body';
    box.style.cssText = 'position:fixed;inset:0;z-index:9999;overflow:auto;padding:24px;background:var(--page);color:var(--ink)';
    box.innerHTML = DOMPurify.sanitize(marked.parse(text)); document.body.append(box);
    window.hlSource = [...box.querySelectorAll('pre > code')].map((c) => c.textContent);
  }, md);
  await page.waitForFunction(() => document.querySelectorAll('#hl code.hljs').length === 3);
  const r = await page.evaluate(() => {
    const codes = [...document.querySelectorAll('#hl pre > code')];
    return {
      coloured: codes.map((c) => c.classList.contains('hljs')),
      same: codes.map((c) => c.textContent).every((t, i) => t === hlSource[i]),
      scripts: document.querySelectorAll('#hl script').length,
      keyword: !!codes[0].querySelector('.hljs-keyword'), string: !!codes[0].querySelector('.hljs-string'), comment: !!codes[0].querySelector('.hljs-comment'),
      ps: !!codes[2].querySelector('.hljs-built_in, .hljs-keyword'),
      light: getComputedStyle(codes[0].querySelector('.hljs-keyword')).color,
    };
  });
  assert.deepEqual(r.coloured, [true, true, true, false, false]);
  assert.equal(r.same, true);
  assert.equal(r.scripts, 0);
  assert.deepEqual([r.keyword, r.string, r.comment, r.ps], [true, true, true, true]);

  // Painted again with new text (a streamed reply): coloured again before the next frame
  const again = await page.evaluate(() => {
    const code = document.querySelector('#hl pre > code');
    code.textContent = 'let b = 2;';
    return new Promise((res) => queueMicrotask(() => res([code.classList.contains('hljs') && !!code.querySelector('.hljs-keyword'), code.textContent])));
  });
  assert.deepEqual(again, [true, 'let b = 2;']);

  // Dark theme uses its own colours
  const dark = await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; return getComputedStyle(document.querySelector('#hl .hljs-keyword')).color; });
  assert.notEqual(dark, r.light);
  if (process.argv[5]) await page.screenshot({ path: process.argv[5] });

  // The memo editor's code blocks stay as they are
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; document.getElementById('hl').remove(); memoNew(); });
  await page.waitForFunction(() => MEMO.ed && document.querySelector('.memo-ed .ProseMirror'));
  await page.evaluate(() => MEMO.ed.setMarkdown('```js\nconst x = 1;\n```'));
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.querySelectorAll('.ProseMirror .hljs, .ProseMirror [class^="hljs-"]').length), 0);
  assert.equal(await page.evaluate(() => MEMO.ed.getMarkdown()), '```js\nconst x = 1;\n```');
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('code-highlight: ok');
})().catch((e) => { console.error(e); process.exit(1); });
