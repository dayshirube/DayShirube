// A finished block becomes a preview while the rest of the reply is still arriving; the one being written waits.
// Usage: node tests/chat-preview-live.browser.cjs <playwright-core module> [chromium executable or -] [url]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');
const fence = (lang, body) => '```' + lang + '\n' + body + '\n```';
const diagram = 'title 構成案\nlayout flow\n入口 : 基本手順・本人確認\n入力 : 明細の取り込み\n計算 : 専用プログラム\n入口 -> 入力 -> 計算';
const compare = JSON.stringify({ title: 'Plans', items: [{ name: 'A', good: ['fast'], pick: true }, { name: 'B', bad: ['slow'] }] });

async function check(origin, mobile) {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage(mobile
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' }
      : { viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const session = { id: 'live', title: 'Live', cwd: '/example', agent: 'claude' };
    await page.addInitScript(() => {
      if (window !== top) return;   // the sandboxed widget has no storage
      localStorage.setItem('focus-tour-off', '1');
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: 'live', agent: 'claude' }]));
      localStorage.setItem('m-tab', 'chat');
      localStorage.setItem('m-chat', JSON.stringify({ sid: 'live', agent: 'claude' }));
    });
    await page.route(url => url.pathname === '/api/chat', route => route.fulfill({
      json: new URL(route.request().url()).searchParams.has('session')
        ? { history: [{ role: 'user', text: 'Draw it' }, { role: 'assistant', text: 'Earlier reply' }, { role: 'user', text: 'Again' }] }
        : { sessions: [session], running: [], cli: true },
    }));
    const data = { ui: { language: 'ja' }, projects: [] };
    if (mobile) {
      await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = ' + JSON.stringify(data) }));
      await page.route('**/api/data', route => route.fulfill({ json: { data } }));
    }
    await page.goto(origin + (mobile ? '/m.html' : '/#/chat'), { waitUntil: 'domcontentloaded' });
    const log = page.locator(mobile ? '#m-chat-log' : '.chat-log').first();
    await log.getByText('Earlier reply').waitFor();
    if (mobile) await page.waitForFunction(() => M.freshD && M.histSid === 'live' && !M.loadingSid);

    // Paint and look at once: a preview must not wait for a pause in the stream.
    const show = (text, live = true) => page.evaluate(({ text, live, mobile }) => {
      const msgs = mobile ? M.msgs : CH.panes[0].msgs;
      let m = msgs.at(-1);
      if (m.role !== 'assistant') {
        msgs.push(m = { role: 'assistant', live: true, text: '' });
        if (!mobile) CH.runs.job = { job: 'job', sid: 'live', msgs, started: Date.now(), phase: 'write', noStream: true };
      }
      m.text = text;
      if (!live) { delete m.live; if (!mobile) delete CH.runs.job; }
      if (mobile) paintLog(); else chatPaintLog(0);
      const root = [...document.querySelectorAll(mobile ? '#m-chat-log .m-msg.ai' : '.chat-log .chat-msg.ai')].at(-1);
      const fig = root.querySelector('ds-diagram');
      const same = !!fig && fig === window.keptFigure;
      window.keptFigure = fig;
      return {
        cards: root.querySelectorAll('.dg-card').length, errors: root.querySelectorAll('.dg-error, .cpv-err').length, same,
        compare: root.querySelectorAll('.cw-compare').length, pick: root.querySelectorAll('.cw-act button').length,
        frames: root.querySelectorAll('iframe').length,
      };
    }, { text, live, mobile });

    const open = 'Here it is\n\n```diagram\n' + diagram;
    let now = await show(open.slice(0, -8));
    assert.deepEqual([now.cards, now.errors], [0, 0], 'a half-written diagram shows no error');
    now = await show(open + '\n```');
    assert.deepEqual([now.cards, now.errors], [3, 0], 'a finished diagram is drawn at once');
    const head = open + '\n```\n\n';
    now = await show(head + 'More words');
    assert.deepEqual([now.cards, now.same], [3, true], 'later words keep the same figure');
    now = await show(head + '```compare\n' + compare.slice(0, 40));
    assert.deepEqual([now.cards, now.compare, now.errors], [3, 0, 0], 'only the block being written waits');
    const both = head + fence('compare', compare);
    now = await show(both + '\n\n' + fence('widget', '<p>hi</p>') + '\n\nand');
    assert.deepEqual([now.compare, now.pick, now.frames], [1, 0, 0], 'choices and frames wait for the end of the reply');
    now = await show(both + '\n\n' + fence('widget', '<p>hi</p>') + '\n\nand done.', false);
    assert.deepEqual([now.cards, now.compare, now.pick, now.frames, now.errors], [3, 1, 2, 1, 0], 'the whole reply is shown at the end');
    if (process.env.PREVIEW_SHOTS) {
      await page.waitForTimeout(500);
      await page.locator('ds-diagram').last().evaluate(el => el.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${process.env.PREVIEW_SHOTS}/live-${mobile ? 'mobile' : 'pc'}.png` });
    }

    assert.deepEqual(await page.evaluate(() => [
      '```js\na', '```js\na\n```', '````md\n```js\n```', '~~~\n```\n~~~', '```js\na\n``', 'plain `code`', '- x\n  ```js\n  a\n  ```',
    ].map(cwFenceOpen)), [true, false, true, false, true, false, false]);
    assert.deepEqual(errors, []);
    console.log(mobile ? 'ok mobile' : 'ok PC');
  } finally {
    await browser.close();
  }
}

(async () => {
  const origin = process.argv[4] || 'http://127.0.0.1:8976';
  const failures = [];
  for (const mobile of [false, true]) await check(origin, mobile).catch(error => failures.push(error));
  if (failures.length) { failures.forEach(error => console.error(error.stack)); process.exitCode = 1; }
})();
