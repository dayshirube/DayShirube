// Stream complete rows and drawable diagram prefixes while keeping incomplete structures out of the reply.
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
    const summary = '部品の確認が終わりました。';
    const verdict = '告知の判定: [{"n":1,"verdict":"none","reason":"The example is not included in the app."}]';
    const reviewed = summary + '\n\n' + verdict;
    await page.route(url => url.pathname === '/api/chat', route => route.fulfill({
      json: new URL(route.request().url()).searchParams.has('session')
        ? { history: [{ role: 'user', text: 'Draw it' }, { role: 'assistant', text: reviewed }, { role: 'user', text: 'Again' }] }
        : { sessions: [session], running: [], cli: true },
    }));
    const data = { ui: { language: 'ja' }, projects: [] };
    if (mobile) {
      await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = ' + JSON.stringify(data) }));
      await page.route('**/api/data', route => route.fulfill({ json: { data } }));
    }
    await page.goto(origin + (mobile ? '/m.html' : '/#/chat'), { waitUntil: 'domcontentloaded' });
    const log = page.locator(mobile ? '#m-chat-log' : '.chat-log').first();
    await log.getByText(summary, { exact: false }).waitFor();
    if (mobile) await page.waitForFunction(() => M.freshD && M.histSid === 'live' && !M.loadingSid);

    // Paint and look at once: a preview must not wait for a pause in the stream.
    const show = (text, live = true) => page.evaluate(({ text, live, mobile }) => {
      const msgs = mobile ? M.msgs : CH.panes[0].msgs;
      let m = msgs.at(-1);
      if (m.role === 'user') msgs.push(m = { role: mobile ? 'ai' : 'assistant' });
      if (live && !m.live) {
        m.live = true;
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

    const reply = log.locator(mobile ? '.m-msg.ai' : '.chat-msg.ai').last();
    assert.equal((await reply.textContent()).trim(), summary, 'history hides the recording line');
    const examples = [verdict + '\nNext line', '告知の判定: [1]', '告知の判定: 確認済み', '~~~text\n' + verdict, fence('text', verdict)];
    assert.deepEqual(await page.evaluate(({ examples, verdict }) => [
      ...examples.map(text => chatReveal.textOf({ role: 'assistant', text })),
      chatReveal.textOf({ role: 'user', text: verdict }),
    ], { examples, verdict }), [...examples, verdict]);
    for (const tail of ['告知', '告知の判定: ', verdict.slice(0, 27), verdict]) {
      await show(summary + '\n\n' + tail);
      assert.equal((await reply.textContent()).trim(), summary, 'no partial verdict during streaming');
    }
    await show(reviewed, false);
    assert.equal((await reply.textContent()).trim(), summary);
    assert.equal(await page.evaluate(mobile => (mobile ? M.msgs : CH.panes[0].msgs).at(-1).text, mobile), reviewed);
    if (!mobile) assert.equal(await page.evaluate(() => chatTools.textOf(CH.panes[0].msgs.at(-1))), summary);
    if (process.env.ADVISORY_SHOTS) await page.screenshot({ path: process.env.ADVISORY_SHOTS + (mobile ? '/phone.png' : '/pc.png') });
    const header = '集計結果です。\n\n| 項目 | 件数 | 内容 |', divider = '\n| --- | ---: | --- |';
    const one = header + divider + '\n| 受信 | 12 | 確認済み |\n';
    for (const tail of ['', '\n', '\n| --- | --']) {
      await show(header + tail);
      assert.ok(!(await reply.innerText()).includes('|'), 'no raw header or divider');
    }
    await show(one + '| 対応 | 4 | 途');
    assert.equal(await reply.locator('tbody tr').count(), 1);
    const widths = () => reply.locator('th').evaluateAll(cells => cells.map(c => c.offsetWidth));
    const before = await widths();
    assert.equal(before.length, 3);
    await show(one + '| 対応 | 4 | 詳しい確認をしてからもう一度対応する予定です |');
    assert.equal(await reply.locator('tbody tr').count(), 2);
    assert.deepEqual(await widths(), before, 'a longer value does not move earlier columns');
    assert.ok(await reply.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    const wide = ['| ' + '見出し | '.repeat(12), '| ' + '--- | '.repeat(12), '| ' + '項目 | '.repeat(12)].join('\n');
    await show(wide);
    const scroller = reply.locator('.chat-table');
    const left = await scroller.evaluate(el => { el.scrollLeft = 80; return el.scrollLeft; });
    assert.ok(left > 0);
    await show(wide + '\n| ' + '追加 | '.repeat(12));
    assert.equal(await scroller.evaluate(el => el.scrollLeft), left);
    await show('表です。\n\n```csv\nName,Count\nA,10\nB,2');
    assert.deepEqual(await reply.locator('td').allTextContents(), ['A', '10']);
    await show('表です。\n\n```tsv\nName\tCount\nA\t10\nB\t2\n');
    assert.deepEqual(await reply.locator('td').allTextContents(), ['A', '10', 'B', '2']);
    await show('```mermaid\nflowchart LR\n A -->');
    assert.ok(!(await reply.innerText()).includes('flowchart'), 'no flash of incomplete Mermaid source');
    await show(fence('html', '<p>frame content</p>') + '\n\nMore');
    assert.equal(await reply.locator('iframe').count(), 0);
    assert.ok(!(await reply.innerText()).includes('frame content'));
    await show('Example\n\n```js\n| plain | code |');
    assert.ok((await reply.innerText()).includes('| plain | code |'));
    assert.equal(await page.evaluate(() => chatReveal.next('hello there', 0)), 11);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    assert.deepEqual(await page.evaluate(() => ['first word', '👨‍👩‍👦 👋'].map(s => s.slice(0, chatReveal.next(s, 0)))), ['first', '👨‍👩‍👦']);
    const block = fence('compare', compare);
    assert.equal(await page.evaluate(s => chatReveal.next(s + '\n\nMore text', 11), block), block.length);
    // Feed a single burst through the app's actual timer, including a complete table
    // followed by prose. Observe the visible intermediate states, not just the end.
    await show('');
    const burst = one + '\n後半の本文です。詳しい内訳を確認します。';
    await page.evaluate(({ mobile, burst }) => {
      const msg = (mobile ? M.msgs : CH.panes[0].msgs).at(-1);
      msg.role = mobile ? 'ai' : 'assistant';
      msg.text = burst;
      msg.shown = 0;
      const log = document.querySelector(mobile ? '#m-chat-log' : '.chat-log');
      window.paints = [];
      const observer = new MutationObserver(() => {
        const root = [...log.querySelectorAll(mobile ? '.m-msg.ai' : '.chat-msg.ai')].at(-1);
        window.paints.push({ text: root.innerText, fade: !!root.querySelector('.motion-ch'), row: !!root.querySelector('.chat-row-in') });
        if (msg.shown >= burst.length) observer.disconnect();
      });
      observer.observe(log, { childList: true, subtree: true });
      if (mobile) typeKick(); else chatTypeKick();
    }, { mobile, burst });
    await page.waitForFunction(() => window.paints.some(p => p.text.includes('内訳を確認します。')));
    const paints = await page.evaluate(mobile => {
      const msg = (mobile ? M.msgs : CH.panes[0].msgs).at(-1);
      msg.role = 'assistant';
      msg.shown = null;
      return window.paints;
    }, mobile);
    assert.ok(paints.some(p => p.fade) && paints.some(p => p.row), 'prose and newly appended rows animate separately');
    assert.ok(paints.every(p => !p.text.includes('|')), 'unexpected table markup: ' + JSON.stringify(paints.filter(p => p.text.includes('|'))));
    assert.ok(paints.some(p => p.text.includes('確認済み') && !p.text.includes('後半')), 'rows precede the following paragraph');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const open = 'Here it is\n\n```diagram\n' + diagram;
    let now = await show('Here it is\n\n```diagram\ntitle Draft\nA : ');
    assert.deepEqual([now.cards, now.errors], [0, 0], 'a half-written diagram shows no error');
    now = await show(open.slice(0, -8));
    assert.deepEqual([now.cards, now.errors], [3, 0], 'draw declared nodes before the edge finishes');
    const orientation = () => reply.locator('.dg-card').evaluateAll(cards => {
      const [a, b] = cards.map(card => card.getBoundingClientRect());
      return Math.abs(a.x - b.x) > Math.abs(a.y - b.y) ? 'row' : 'column';
    });
    assert.equal(await orientation(), mobile ? 'column' : 'row');
    now = await show(open + '\nscene "Next"\n  ');
    assert.deepEqual([now.cards, now.errors], [3, 0], 'an incomplete scene keeps the previous drawing');
    if (process.env.PREVIEW_SHOTS) {
      await show(one + '| 対応 | 4 | 担当者に確認中 |\n\n' + open + '\n');
      await reply.scrollIntoViewIfNeeded();
      await page.screenshot({ path: process.env.PREVIEW_SHOTS + '/draft-' + (mobile ? 'mobile' : 'pc') + '.png' });
    }
    now = await show(open + '\n```');
    assert.deepEqual([now.cards, now.errors], [3, 0], 'a finished diagram is drawn at once');
    assert.equal(await orientation(), mobile ? 'column' : 'row');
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
