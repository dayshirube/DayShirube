// Usage: node tests/mobile-chat-where.browser.cjs <playwright-core module> [chromium executable or -] [url] [folder for pictures]
// The phone chat always says which AI and which computer it runs on, and the name is not drawn twice while a reply runs.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  let browser;
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8765', shots = process.argv[5];
    for (const [os, scheme, label, width, speeds] of [['Mac', 'light', 'Codex', 360, true], ['Windows', 'dark', 'Claude Code', 360, false], ['Windows', 'light', 'Claude Code', 390, true]]) {
      browser = await launchChromium();   // one per look: the single-process Chromium on macOS ends when contexts change
      const page = await browser.newPage({ viewport: { width, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: scheme });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        localStorage.setItem('m-tab', 'chat');
        localStorage.setItem('m-chat', JSON.stringify({ sid: 's1', agent: 'codex' }));
      });
      const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
      const history = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `メッセージ ${i}\n\n${'長い本文。'.repeat(20)}` }));
      await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = { ui: { language: "ja" }, projects: [] };' }));
      await page.route('**/api/data', route => route.fulfill(json({ data: { ui: { language: 'ja' }, projects: [] } })));
      await page.route('**/api/chat?**', route => route.fulfill(json(new URL(route.request().url()).searchParams.get('session') ? { history } : {})));
      await page.route('**/api/chat', route => route.fulfill(json({ agents: [{ id: 'codex', label, ok: true, default_model: 'a',
        models: [['', 'モデル: 既定'], ['a', 'A'], ['b', 'B']], efforts: [['', '既定'], ['high', 'high']], ...(speeds ? { speeds: [['', '標準'], ['fast', '高速']] } : {}) }], sessions: [{ id: 's1', cwd: '/w', title: 't', agent: 'codex' }], running: [] })));
      await page.route('**/api/status', route => route.fulfill(json({})));
      // The computer's answer comes after the chat is drawn
      await page.route('**/api/mobile-connection', async route => { await new Promise(r => setTimeout(r, 500)); await route.fulfill(json({ computer: 'my-pc', os, registered: true })); });
      await page.goto(`${origin}/m.html`);
      await page.locator('.m-msg', { hasText: 'メッセージ 19' }).waitFor();
      await page.waitForFunction((os) => document.querySelector('#m-agent-pc')?.textContent === os, os);
      const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${os}-${width}-${name}.png` }); };
      const opacity = (s) => page.evaluate((s) => +getComputedStyle(document.querySelector(s)).opacity, s);

      await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(500);
      await page.evaluate(() => scrollTo(0, 900)); await page.waitForTimeout(500);
      assert.equal(await opacity('.m-chat-head'), 0);
      assert.equal(await opacity('#m-chat-where'), 1, 'the tag stays while the header is away');
      assert.equal(await page.locator('#m-chat-where').textContent(), `${label}・${os}`);
      const tag = await page.locator('#m-chat-where').boundingBox();
      assert.ok(tag.y >= 0 && tag.y < 20 && Math.abs(tag.x + tag.width / 2 - width / 2) < 2, JSON.stringify(tag));
      await shot('down');

      await page.evaluate(() => scrollBy(0, -300)); await page.waitForTimeout(500);
      assert.equal(await opacity('.m-chat-head'), 1);
      assert.equal(await opacity('#m-chat-where'), 0);
      await shot('up');
      assert.equal(await page.locator('#m-speed').count(), speeds ? 1 : 0);
      const fits = await page.evaluate(() => ['.m-agent-name b', '#m-agent-pc'].map((s) => { const e = document.querySelector(s); return [e.scrollWidth, e.clientWidth]; }));
      for (const [need, has] of fits) assert.ok(need <= has, `not cut off: ${JSON.stringify(fits)}`);
      assert.ok(await page.evaluate(() => { const h = document.querySelector('.m-chat-head'); return h.scrollWidth <= h.clientWidth; }), 'the header fits');

      await page.evaluate(() => { document.querySelector('#m-agent').disabled = true; });   // as while a reply runs
      assert.equal(await opacity('#m-agent'), 0, 'the select over the name stays invisible');
      await shot('running');
      assert.deepEqual(errors, []);
      await browser.close();
    }
    console.log('mobile-chat-where: ok');
  } finally { await browser?.close(); }
})().catch(error => { console.error(error); process.exit(1); });
