// Usage: node tests/chat-progress.browser.cjs <playwright-core module> [chromium executable or -] [url]
// While a reply runs, notes written between tool calls are dimmed. Once it ends they fold into one row and the result stays.
const assert = require('node:assert/strict');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

const RESULT = '比べた結果、2題材とも作れました。文章の長さは同じくらいで、図は片方だけに入っています。次は図の入れ方をそろえると比べやすくなります。設計メモも今の作りに合わせて直してあります。';
const NOTES = ['比較の道具で選べるようにして、これで試します。', '記録用のフォルダに書き込めず止まりました。許可をもらって続けます。', 'つながりました。2題材を実際に作ります。'];
const shot = async (page, name) => { if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, name + '.png') }); };

(async () => {
  let browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const errors = [];
    const work = NOTES.flatMap((text, i) => [{ role: 'assistant', text }, ...Array.from({ length: i + 2 }, (_, n) => ({ role: 'tool', name: 'Bash', say: `確かめる ${i}-${n}`, cmd: 'true' }))]);
    const history = [...Array.from({ length: 12 }, (_, i) => [{ role: 'user', text: `前の質問 ${i}` }, { role: 'assistant', text: `前の返事 ${i}` }]).flat(),
      { role: 'user', text: '2題材で比べて' }, ...work, { role: 'assistant', text: RESULT }];
    const session = { id: 's1', title: '比較の相談', cwd: '/example/work', agent: 'claude' };

    const page = await browser.newPage({ viewport: { width: 1180, height: 760 }, reducedMotion: 'reduce', locale: 'ja-JP' });
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route(url => url.pathname === '/api/chat', route => {
      const query = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: query.has('session') ? { history } : { sessions: [session], running: [], cli: true } });
    });
    await page.goto(origin + '/#/chat');
    await page.locator('[data-chat-open="s1"]').click();
    const log = page.locator('.chat-log'), fold = log.locator('.chat-progress'), notes = log.locator('.chat-msg.ai.note');

    // Opened again from the history: one closed row with the number of tool calls, then the result.
    await log.getByText(RESULT).waitFor();
    assert.equal(await fold.count(), 1);
    assert.equal((await fold.locator('> summary').textContent()).trim(), '途中経過ツール 9回');
    assert.equal(await notes.first().isVisible(), false);
    await shot(page, 'progress-folded');
    await fold.locator('> summary').click();
    assert.deepEqual(await notes.locator('.chat-md').allTextContents().then(all => all.map(t => t.trim())), NOTES);
    assert.equal(await fold.locator('.chat-tools').count(), 3);
    assert.equal(await notes.locator('.ct-acts').count(), 0, 'notes have no reply buttons');
    await shot(page, 'progress-open');
    // An unrelated repaint keeps it open.
    await page.evaluate(() => render(false));
    assert.equal(await fold.evaluate(el => el.open), true);
    await fold.locator('> summary').click();

    // A new reply: notes stay readable but dim as soon as more work follows them.
    const start = () => page.evaluate(() => {
      const pane = CH.panes[CH.ap];
      pane.msgs.push({ role: 'user', text: '続けて' });
      CH.runs.job = { job: 'job', sid: pane.cur, msgs: pane.msgs, since: 0, started: Date.now() };
      render(false); chatScroll(CH.ap);
    });
    const send = (events, done = false) => page.evaluate(([events, done]) => chatApply(CH.runs.job, { events, next: 0, done }), [events, done]);
    const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const tools = (n, tag) => Array.from({ length: n }, (_, i) => ({ k: 'tool', name: 'Bash', say: `作業 ${tag}-${i}`, cmd: 'true' }));
    await start();
    await send([{ k: 'text', id: 'a', text: NOTES[0] }]);
    const running = log.locator('.chat-msg.ai', { hasText: NOTES[0] }).last();
    await running.waitFor();
    assert.equal(await running.evaluate(el => el.classList.contains('note')), false, 'the newest words may be the reply');
    await send(tools(3, 'a'));
    assert.equal(await running.evaluate(el => el.classList.contains('note')), true);
    assert.equal(await running.isVisible(), true);
    await send([{ k: 'text', id: 'b', text: NOTES[1] }, ...tools(30, 'b'), { k: 'text', id: 'c', text: RESULT }]);
    await settle();
    await shot(page, 'progress-running');
    assert.equal(await fold.count(), 1, 'nothing folds while the reply runs');

    // Finished while following: only the row and the result are left, still at the bottom.
    await send([{ k: 'done', ok: true, ms: 1000 }], true);
    await settle();
    assert.equal(await fold.count(), 2);
    assert.equal(await fold.last().evaluate(el => el.open), false);
    assert.equal(await log.getByText(RESULT).last().isVisible(), true);
    assert.ok(await log.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight < 2), 'stays at the bottom');

    // Finished while reading a note above: the fold opens and the line does not move.
    await start();
    await send([{ k: 'text', id: 'd', text: NOTES[0] }, ...tools(2, 'd'), { k: 'text', id: 'e', text: NOTES[2] }, ...tools(40, 'e'), { k: 'text', id: 'f', text: Array(12).fill(RESULT).join('\n\n') }]);
    await settle();
    const line = log.locator('.chat-msg.ai', { hasText: NOTES[2] }).last();
    await page.evaluate(() => {
      const log = document.querySelector('.chat-log');
      chatScrollToMessage(log, [...log.querySelectorAll('.chat-msg.ai.note')].at(-1));
    });
    await settle();
    assert.equal(await log.evaluate(el => chatPinned(el.dataset.pane)), false);
    const before = (await line.boundingBox()).y;
    await send([{ k: 'done', ok: true, ms: 1000 }], true);
    await settle(); await settle();
    assert.equal(await fold.last().evaluate(el => el.open), true);
    assert.ok(Math.abs((await line.boundingBox()).y - before) < 2, 'the line being read stays in place');

    // The phone uses the same rules.
    await browser.close();   // the sandboxed browser cannot hold two contexts
    browser = await launchChromium();
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ja-JP' });
    phone.setDefaultTimeout(8000);
    phone.on('pageerror', error => errors.push(error.message));
    await phone.addInitScript(() => {
      if (window !== top) return;
      localStorage.setItem('m-tab', 'chat');
      localStorage.setItem('m-chat', JSON.stringify({ sid: 's1', agent: 'claude' }));
    });
    const data = { ui: { language: 'ja' }, projects: [] };
    await phone.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = ' + JSON.stringify(data) + ';' }));
    await phone.route('**/api/data', route => route.fulfill({ json: { data } }));
    await phone.route('**/api/status', route => route.fulfill({ json: {} }));
    await phone.route(url => url.pathname === '/api/chat', route => route.fulfill({ json: new URL(route.request().url()).searchParams.has('session') ? { history }
      : { agents: [{ id: 'claude', label: 'Claude', ok: true, models: [['', 'モデル: 既定']] }], sessions: [session], running: [] } }));
    await phone.goto(origin + '/m.html');
    await phone.locator('.m-msg.ai', { hasText: RESULT }).waitFor();
    const row = phone.locator('.chat-progress');
    assert.equal(await row.count(), 1);
    assert.equal(await phone.locator('.m-msg.ai.note').first().isVisible(), false);
    await shot(phone, 'progress-phone');
    await row.locator('> summary').click();
    assert.equal(await phone.locator('.m-msg.ai.note').first().isVisible(), true);
    await phone.evaluate(() => { render(); });
    assert.equal(await row.evaluate(el => el.open), true, 'drawing the screen again keeps it open');
    await phone.evaluate(() => { document.querySelector('.chat-progress').scrollIntoView(); });
    await shot(phone, 'progress-phone-open');
    assert.deepEqual(errors, []);
    console.log('ok chat-progress');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
