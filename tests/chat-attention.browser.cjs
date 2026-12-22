// Seconds spent in each chat (app/js/features/chat-attention.js) with a clock the test moves: reading, writing, idling,
// leaving, changing chats, a new chat that gets its id late, and the question about work elsewhere. Off: nothing is sent.
// Run with tests/code-viewer-server.py: node tests/chat-attention.browser.cjs <playwright-core> [chromium|-] [URL] [screenshot]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const errors = [];
    // One page for everything: the sandboxed single-process browser cannot open a second one
    const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
    const open = async () => {
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.clock.install({ time: new Date('2026-12-22T09:00:00') });
      await page.addInitScript(() => {
        localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: 'chat-a', agent: 'codex' }]));
        window.__front = true;
        document.hasFocus = () => window.__front;
      });
      const history = [{ role: 'user', text: 'まとめて' }, { role: 'assistant', text: '終わりました。' }];
      await page.route((url) => url.pathname === '/api/chat', (route) => route.fulfill({
        json: new URL(route.request().url()).searchParams.has('session') ? { history } : {
          sessions: ['chat-a', 'chat-b'].map((id) => ({ id, cwd: '/tmp', agent: 'codex', title: id })),
          agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', '既定']], modes: [['auto', 'おまかせ']] }], cli: true,
        } }));
      await page.goto(origin + '/#/chat');
      await ready();
    };
    const pauses = [10, 20, 40];
    const ready = async () => {
      await page.locator('.chat-input[data-pane="0"]').waitFor();
      await page.locator('.chat-msg.ai').first().waitFor();
      await page.clock.pauseAt(new Date(`2026-12-22T09:${pauses.shift()}:00`));   // from here only the test moves time
    };
    const turnOn = async () => {
      const beats = [];
      const questions = new Map();
      await page.route((url) => url.pathname === '/api/attention', (route) => {
        const body = route.request().postDataJSON();
        beats.push(body);
        const ask = !body.left && questions.get(body.chat);
        return route.fulfill({ json: ask ? { enabled: true, ask, away: 91 } : { enabled: true, ask: null } });
      });
      await page.reload();
      await ready();
      return { beats, asks: (job, chat = 'chat-a') => questions.set(chat, job) };
    };
    const settle = () => new Promise((ok) => setTimeout(ok, 120));   // reports reach the test a moment later
    // A second at a time: every timer fires, without drawing sixty frames for each second
    const run = async (ms) => { for (let left = ms; left > 0; left -= 1000) await page.clock.fastForward(Math.min(left, 1000)); await settle(); };
    const total = (beats, key, chat, cap = 1) => beats.filter((b) => b[key] && b.chat === chat).reduce((n, b) => n + b[key][cap], 0);
    const near = (value, want, note) => assert.ok(Math.abs(value - want) <= 1.6, `${note}: ${value} ≠ ${want}`);

    // Off (the real endpoint in an ordinary workspace): one question at the start, then silence
    {
      await open();
      const sent = [];
      page.on('request', (r) => { if (new URL(r.url()).pathname === '/api/attention') sent.push(r.postData()); });
      assert.deepEqual(await page.evaluate(() => fetch('/api/attention', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Focus': '1' }, body: '{}' }).then((r) => r.json())), { enabled: false });
      sent.length = 0;
      await page.locator('.chat-input').click();
      await run(17000);
      assert.deepEqual(sent, []);
    }

    const { beats, asks } = await turnOn();
    const input = page.locator('.chat-input[data-pane="0"]');
    const leave = async (front) => { await page.evaluate((f) => { window.__front = f; window.dispatchEvent(new Event(f ? 'focus' : 'blur')); }, front); await settle(); };
    const wheel = async () => { await page.mouse.move(500, 300); await page.mouse.wheel(0, 40); await settle(); };

    // Reading with a scroll every 20 seconds counts in full
    await leave(false); beats.length = 0;
    await leave(true);
    for (let n = 0; n < 3; n++) { await run(20000); await wheel(); }
    await leave(false);
    near(total(beats, 'read', 'chat-a'), 60, 'reading');
    assert.equal(total(beats, 'compose', 'chat-a'), 0);
    assert.equal(beats.at(-1).left, true);
    assert.ok(beats.some((b) => b.engaged));

    // Away: nothing is sent. Back at an idle screen: each limit stops at its own time, then silence
    beats.length = 0;
    await page.clock.fastForward(300000); await settle();
    assert.equal(beats.length, 0);
    await leave(true);
    await run(135000);
    for (const [cap, want] of [[0, 30], [1, 60], [2, 120]]) near(total(beats, 'read', 'chat-a', cap), want, `idle limit ${want}`);
    assert.equal(beats.some((b) => b.engaged), false);
    assert.ok(beats.at(-1).op_ago >= 120, 'the last report says the person stopped long ago');
    // The first action after that starts a new stretch, so the absence stays visible
    beats.length = 0;
    await wheel(); await run(16000);
    assert.ok(beats[0].start_ago < 20 && beats[0].engaged, JSON.stringify(beats[0]));

    // Writing is counted apart from reading, and never the text
    await leave(false); await leave(true); beats.length = 0;
    await run(5000);
    await input.click(); await page.keyboard.type('ひ');
    for (let n = 0; n < 2; n++) { await run(10000); await page.keyboard.type('みつ'); }
    await leave(false);
    near(total(beats, 'read', 'chat-a'), 5, 'before the first letter');
    near(total(beats, 'compose', 'chat-a'), 20, 'writing');
    assert.equal(JSON.stringify(beats).includes('ひ'), false);
    await leave(true); await input.fill('');

    // Another chat, then another screen: seconds go where the person was
    await run(2000); beats.length = 0;
    await page.evaluate(() => openChatSession('chat-b'));
    await run(1000); await wheel(); await run(10000); await wheel();
    await page.evaluate(() => { location.hash = '#/today'; });
    await run(1000); await wheel(); await run(10000);
    await leave(false);
    near(total(beats, 'read', 'chat-b'), 11, 'second chat');
    assert.equal(beats.at(-1).chat, null);
    assert.equal(beats.filter((b) => b.chat === null).some((b) => b.read.some(Boolean)), false);

    // A new chat: the seconds wait for its id, even when the person left first
    await page.evaluate(() => { location.hash = '#/chat'; });
    await page.evaluate(() => { const p = CH.panes[CH.ap]; p.cur = null; p.msgs = []; p.draft = ''; render(false); });
    await leave(true); await run(1000); beats.length = 0;
    await input.click(); await page.keyboard.type('新しい依頼');
    await run(8000); await page.keyboard.type('。');
    await page.evaluate(() => { const p = CH.panes[CH.ap]; p.msgs.push({ role: 'user', text: 'x' }); chatTa().value = ''; p.draft = ''; });
    await run(1000); await leave(false);
    assert.equal(beats.some((b) => b.wrote), false);
    await page.evaluate(() => { CH.panes[CH.ap].cur = 'chat-new'; });
    await run(1500);
    const wrote = beats.filter((b) => b.wrote);
    assert.equal(wrote.length, 1);
    assert.equal(wrote[0].chat, 'chat-new');
    near(wrote[0].wrote[1], 8, 'first message');

    // Actions made by a script (the AI operating the screen) are not the person's
    await page.evaluate(() => openChatSession('chat-a')); await leave(true); await run(1000); beats.length = 0;
    await page.evaluate(() => { for (const e of [new KeyboardEvent('keydown', { key: 'a', bubbles: true }), new PointerEvent('pointerdown', { bubbles: true }), new WheelEvent('wheel', { bubbles: true })]) document.body.dispatchEvent(e); });
    await run(16000);
    assert.equal(beats.some((b) => b.engaged), false);

    // Repeated reports keep the same controls and focus.
    asks('job-1'); await wheel(); await run(16000);
    const card = page.locator('.chat-att');
    const fiveMinutes = card.locator('[data-att="300"]');
    await card.waitFor();
    assert.match(await card.innerText(), /約2分チャットを離れていました/);
    assert.deepEqual(await card.locator('[data-att]').allTextContents(), ['していない', '約1分', '約5分', '10分以上']);
    await fiveMinutes.focus();
    await fiveMinutes.evaluate((button) => { window.__questionButton = button; });
    await run(16000);
    assert.ok(await fiveMinutes.evaluate((button) => button === window.__questionButton && button === document.activeElement));
    await page.evaluate(() => render(false)); await run(1000);
    assert.equal(await card.count(), 1);
    assert.ok(await card.evaluate((box) => box.nextElementSibling.matches('.chat-status')));

    // A reply for another chat stays with that chat, even in a reused pane.
    await page.evaluate(() => openChatSession('chat-b'));
    await run(1000);
    assert.equal(await card.count(), 0);
    asks('job-b', 'chat-b'); await wheel(); await run(16000);
    await card.waitFor();
    await page.evaluate(() => openChatSession('chat-a'));
    await run(1000);
    await card.waitFor();
    assert.ok(await fiveMinutes.evaluate((button) => button === window.__questionButton));

    await page.setViewportSize({ width: 390, height: 700 });
    await run(1000);
    assert.ok(await card.evaluate((box) => {
      const text = box.querySelector('span').getBoundingClientRect();
      return box.scrollWidth <= box.clientWidth && [...box.querySelectorAll('button')].every((button) => {
        const b = button.getBoundingClientRect();
        return text.right <= b.left || b.right <= text.left || text.bottom <= b.top || b.bottom <= text.top;
      });
    }));
    if (process.argv[5]) await page.screenshot({ path: process.argv[5] });

    beats.length = 0;
    await fiveMinutes.click();
    assert.equal(await card.count(), 0);
    await settle();
    assert.ok(beats.some((b) => b.answer === 300 && b.job === 'job-1'));
    await wheel(); await run(16000);
    assert.equal(await card.count(), 0);

    await page.setViewportSize({ width: 1100, height: 700 });
    await page.evaluate(() => openChatSession('chat-b'));
    await card.waitFor();
    await card.getByRole('button', { name: '閉じる' }).click();
    assert.equal(await card.count(), 0);
    await wheel(); await run(16000);
    assert.ok(beats.some((b) => b.close === true && b.job === 'job-b' && !('answer' in b)));
    assert.equal(await card.count(), 0);

    asks('job-2', 'chat-b'); await wheel(); await run(16000);
    await card.waitFor();
    asks('job-3', 'chat-b'); await wheel(); await run(16000);
    assert.equal(await card.count(), 1);
    await page.evaluate(() => {
      CH.panes[CH.ap].submitChat = () => new Promise(() => {});
      void chatSend('Next request');
    });
    assert.equal(await card.count(), 0);
    await wheel(); await run(16000);
    assert.equal(await card.count(), 0);

    // A fresh page displays a still-pending question supplied by the server.
    asks('job-after-reload');
    await page.reload();
    await ready();
    await wheel(); await run(16000);
    await card.waitFor();
    await card.locator('[data-att="0"]').click();
    await settle();
    assert.ok(beats.some((b) => b.answer === 0 && b.job === 'job-after-reload'));

    assert.deepEqual(errors, []);
    console.log('chat-attention: ok');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
