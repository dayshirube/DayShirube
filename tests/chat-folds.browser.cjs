// Usage: node tests/chat-folds.browser.cjs <playwright-core module> [chromium executable or -] [url]
// The rows inside a closed fold (tool calls, edits, changed files) are only made when it opens, and repaints keep what is open.
const assert = require('node:assert/strict');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');
const shot = async (page, name) => { if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, name + '.png') }); };

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const errors = [];
    const edit = (n) => ({ role: 'tool', name: 'Edit', text: `file-${n}.md`, path: `/example/work/file-${n}.md`, add: 200, del: 1,
      hunks: [{ old: `前の行 ${n}`, new: Array.from({ length: 200 }, (_, i) => `新しい行 ${n}-${i}`).join('\n') }] });
    const history = [{ role: 'user', text: '直して' }, { role: 'assistant', text: '直します。' },
      { role: 'tool', name: 'Bash', say: '場所を調べる', cmd: 'ls <b>' }, edit(1), edit(2),
      { role: 'assistant', text: '次を直します。' }, edit(3), { role: 'tool', name: 'Bash', say: '確かめる', cmd: 'true' },
      { role: 'assistant', text: '3つのファイルを直しました。' }];
    const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, reducedMotion: 'reduce', locale: 'ja-JP' });
    page.on('pageerror', error => errors.push(error.message));
    await page.route(url => url.pathname === '/api/chat', route => route.fulfill({ json: new URL(route.request().url()).searchParams.has('session')
      ? { history } : { sessions: [{ id: 's1', title: '直す相談', cwd: '/example/work', agent: 'claude' }], running: [], cli: true } }));
    await page.goto(origin + '/#/chat');
    await page.locator('[data-chat-open="s1"]').click();
    const log = page.locator('.chat-log'), progress = log.locator('.chat-progress');
    await log.getByText('3つのファイルを直しました。').waitFor();
    const made = () => log.evaluate(el => ['.chat-tool', '.chat-diff', '.chat-file-row'].map(s => el.querySelectorAll(s).length));
    assert.deepEqual(await made(), [0, 0, 0], 'nothing inside closed folds');

    // Opening makes the rows of that fold only
    const group = progress.locator('.chat-progress-body > .chat-tools');
    const edits = log.locator('.chat-edit');
    await progress.locator('> summary').click();
    assert.deepEqual(await made(), [0, 0, 0]);
    await group.first().locator('> summary').click();
    assert.deepEqual(await made(), [3, 0, 0]);
    assert.equal(await log.locator('.cmd-say code').textContent(), 'ls <b>');
    await edits.nth(1).locator('> summary').focus();
    await page.keyboard.press('Enter');
    await log.getByText('+ 新しい行 2-199').waitFor();
    assert.equal(await log.locator('.chat-diff .add').count(), 200);
    assert.equal(await log.locator('.chat-diff .del').textContent(), '- 前の行 2');
    await log.locator('.chat-files > summary').click();
    assert.equal(await log.locator('.chat-file-row [data-chat-diff]').count(), 3);
    await shot(page, 'folds-open');

    // Repaints of the log and of the whole view keep the same folds open, with their rows
    const open = () => log.evaluate(el => [...el.querySelectorAll('details[open]')].map(d => d.querySelector('summary').textContent.trim().replace(/\s+/g, ' ')));
    const before = await open();
    assert.equal(before.length, 4);
    await page.evaluate(() => { document.querySelector('.chat-log')._items = []; chatPaintLog(0); });
    assert.deepEqual([await open(), await made()], [before, [3, 1, 3]]);
    await page.evaluate(() => render(false));
    assert.deepEqual([await open(), await made()], [before, [3, 1, 3]]);

    // An open fold follows its message; a closed one is read again when it opens
    await page.evaluate(() => {
      const msgs = CH.panes[0].msgs;
      msgs[4].hunks = [{ old: '', new: '書き直した行' }]; msgs[3].hunks = [{ old: '', new: '閉じている間の行' }];
      chatPaintLog(0);
    });
    assert.equal(await log.locator('.chat-diff').textContent(), '+ 書き直した行');
    await edits.first().locator('> summary').click();
    assert.equal(await log.locator('.chat-diff').first().textContent(), '+ 閉じている間の行');

    // While a reply runs its rows are there. An edit opened in it stays open as rows arrive, and after the group closed.
    await page.evaluate(() => {
      const pane = CH.panes[0];
      pane.msgs.push({ role: 'user', text: '続けて' });
      CH.runs.job = { job: 'job', sid: pane.cur, msgs: pane.msgs, since: 0, started: Date.now() };
      render(false);
    });
    const send = (events, done = false) => page.evaluate(([events, done]) => chatApply(CH.runs.job, { events, next: 0, done }), [events, done]);
    const call = (n) => { const { role, ...rest } = edit(n); return { k: 'tool', ...rest }; };
    await send([call(7), call(8)]);
    const live = log.locator('.chat-tools.live');
    await live.locator('.chat-edit').first().locator('> summary').click();
    await live.getByText('+ 新しい行 7-0', { exact: true }).waitFor();
    await send([call(9)]);
    assert.equal(await live.locator('.chat-edit').count(), 3);
    assert.equal(await live.locator('.chat-diff').count(), 1);
    await send([{ k: 'text', id: 'a', text: '終わりました。' }, { k: 'done', ok: true, ms: 1000 }], true);
    await live.waitFor({ state: 'detached' });
    const last = log.locator(':scope > .chat-tools').last();
    assert.equal(await last.evaluate(el => el.open), false);
    assert.equal(await last.locator('.chat-tool').count(), 0);
    await last.locator('> summary').click();
    assert.equal(await last.locator('.chat-edit').count(), 3);
    await last.getByText('+ 新しい行 7-0', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log('ok chat-folds');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
