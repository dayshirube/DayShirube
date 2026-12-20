// The memo and document editor sanitizes HTML with the page's DOMPurify, not with a copy of its own (tools/deps.py, _shared_purify).
// Pasted Word lists are parsed in an inert document.
// Run against the fixture server: node tests/editor-sanitizer.browser.cjs <playwright-core> [chromium|-] [URL]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

const HOSTILE = [
  '<img src=x onerror="window.__ran=1">',
  '<div><img src=x onerror="window.__ran=1"><script>window.__ran=1</script></div>',
  '<a href="javascript:window.__ran=1">link</a>',
  '[link](javascript:window.__ran=1)',
  '<svg><style><img src=x onerror=window.__ran=1></style></svg>',
  '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=x onerror=window.__ran=1&gt;">',
  '<form><math><mtext></form><form><mglyph><style></math><img src onerror=window.__ran=1>',
  '<svg></p><style><a id="</style><img src=1 onerror=window.__ran=1>">',
  '<noscript><p title="</noscript><img src=x onerror=window.__ran=1>"></noscript>',
  '<iframe srcdoc="<script>parent.__ran=1</script>"></iframe>',
  '<details open ontoggle="window.__ran=1"><summary>x</summary></details>',
  '<p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><img src=x onerror="window.__ran=1">a</p>',
  '| a |\n| --- |\n| <img src=x onerror=window.__ran=1> |',
];
const PLAIN = '# Title\n\nText **bold** *it* ~~no~~ [site](https://example.com/?a=1&b=2)\n\n* one\n* [ ] task\n* [x] done\n\n| a | b |\n| --- | --- |\n| 1 | x<br>y |\n\n```js\nlet a = "<b>";\n```\n\n> quote';

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  for (const [name, size, open] of [['pc', { width: 1280, height: 900 }, '/#/memo'], ['mobile', { width: 390, height: 800 }, '/m.html']]) {
    const browser = await launchChromium();   // one per page: the single-process shell ends with its first page
    try {
      const page = await browser.newPage({ viewport: size });
      const errors = [];
      // The editor has always thrown this when a pasted table has no rows. Nothing is inserted.
      page.on('pageerror', (e) => { if (!/reading 'type'/.test(e)) errors.push(String(e)); });
      await page.goto(base + open);
      await page.waitForFunction(() => window.DOMPurify?.isSupported);
      const run = (args) => page.evaluate(async ({ hostile, plain }) => {
        if (!window.toastui?.Editor) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'vendor/toastui-editor-all.min.js'; s.onload = ok; s.onerror = no; document.head.append(s); });
        // A Markdown link keeps its address in the rich text view, where a click only moves the cursor.
        let calls = 0; const real = DOMPurify.sanitize;
        DOMPurify.sanitize = function (...a) { calls += 1; return real.apply(this, a); };
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const left = [];
        const look = (where, el, source) => {
          for (const n of el.querySelectorAll('*')) {
            const bad = /^(script|form|base|object)$/i.test(n.nodeName) || [...n.attributes].some((a) => /^on|^srcdoc$/i.test(a.name) || (where !== 'wysiwyg' && /^(href|src|xlink:href)$/i.test(a.name) && /^\s*javascript:/i.test(a.value)));
            if (bad) left.push(`${where}: ${source} -> ${n.outerHTML.slice(0, 160)}`);
          }
        };
        const make = (type) => { const el = document.createElement('div'); document.body.append(el); return [el, new toastui.Editor({ el, height: '400px', initialEditType: type, previewStyle: 'vertical', usageStatistics: false, autofocus: false })]; };
        for (const type of ['wysiwyg', 'markdown']) {
          const [el, ed] = make(type);
          for (const source of hostile) {
            ed.setMarkdown(source); await wait(60);
            el.querySelectorAll('.ProseMirror, .toastui-editor-md-preview').forEach((x) => look(type, x, source));
            ed.setMarkdown('');
            if (type === 'wysiwyg') {   // pasted from another page
              const data = new DataTransfer(); data.setData('text/html', source); data.setData('text/plain', 'x');
              const ww = el.querySelector('.toastui-editor-ww-container .ProseMirror');
              ww.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); await wait(60);
              look('paste', ww, source);
            }
          }
          ed.destroy(); el.remove();
        }
        const [el, ed] = make('wysiwyg');
        ed.setMarkdown(plain); const kept = ed.getMarkdown();
        const ww = el.querySelector('.toastui-editor-ww-container .ProseMirror');
        const seen = Object.fromEntries(['h1', 'strong', 'em', 'del', 'a[href^="https://example.com/"]', 'table td', 'pre', 'blockquote'].map((q) => [q, ww.querySelectorAll(q).length]));
        ed.destroy(); el.remove(); DOMPurify.sanitize = real;
        return { left, calls, ran: window.__ran, kept, seen };
      }, args);
      const got = await run({ hostile: HOSTILE, plain: PLAIN });
      if (process.env.SHOW) console.log(JSON.stringify(got, null, 1));
      assert.deepEqual(got.left, [], name);
      assert.equal(got.ran, undefined, name);
      assert.ok(got.calls > 20, `${name}: the editor goes through the page's sanitizer (${got.calls})`);
      assert.equal(got.kept, PLAIN, name);
      for (const [q, n] of Object.entries(got.seen)) assert.ok(n > 0, `${name}: ${q}`);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  }
  console.log('editor-sanitizer: ok');
})().catch((e) => { console.error(e); process.exit(1); });
