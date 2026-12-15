// tests/code-viewer-server.py で起動した試験サーバーで、PC の会話一覧の開閉と上部の検索を確認する。
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const cwd = '/example/DayShirube';
    const sessions = Array.from({ length: 35 }, (_, i) => ({
      id: `session-${i + 1}`, title: `試験の会話 ${i + 1}`, cwd, agent: 'claude',
    }));
    sessions[32].running = true;            // デスクトップで進行中
    sessions[34].parent = sessions[33].id;  // DayShirube で進行中の子会話
    sessions.push(...Array.from({ length: 24 }, (_, i) => ({
      id: `other-${i + 1}`, title: `別フォルダの会話 ${i + 1}`, cwd: '/example/Other', agent: 'claude',
    })));
    await page.addInitScript(() => {
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: 'session-31', agent: 'claude' }]));
      localStorage.setItem('focus-chat-unread', JSON.stringify(['session-32']));
    });
    const agents = [{ id: 'claude', label: 'Claude Code', ok: true, models: [['', '既定']], modes: [['safe', '編集だけ']] }];
    let runningJobs = [
      { job: 'running-child', session: 'session-35', agent: 'claude' },
      { job: 'waiting-job', session: 'session-29', agent: 'claude' },
    ];
    await page.route(url => url.pathname === '/api/chat', route => {
      const q = new URL(route.request().url()).searchParams;
      if (q.has('job')) return route.fulfill({ json: { events: [], next: 0, done: false } });
      if (q.has('session')) return route.fulfill({ json: { history: [{ role: 'assistant', text: `履歴 ${q.get('session')}` }] } });
      if (q.has('bot_requests')) return route.fulfill({ json: { sessions: {} } });
      return route.fulfill({ json: { sessions, running: runningJobs, agents, cli: true } });
    });
    await page.route(url => url.pathname === '/api/chat/stream', route => route.fulfill({
      contentType: 'text/event-stream', body: 'data: {"events":[],"next":0,"done":false}\n\n',
    }));
    await page.goto(origin + '/#/chat', { timeout: 30000 });
    const group = page.locator(`[data-grp="${cwd}"]`);
    const other = page.locator('[data-grp="/example/Other"]');
    const ids = locator => locator.locator('[data-chat-open]').evaluateAll(rows => rows.map(row => row.dataset.chatOpen));
    const priority = ['session-29', 'session-31', 'session-32', 'session-33', 'session-34', 'session-35'];
    const top = n => Array.from({ length: n }, (_, i) => `session-${i + 1}`);
    const waiting = group.locator('[data-chat-open="session-29"]');
    await waiting.locator('.chat-spin').waitFor();
    await group.locator('[data-chat-open="session-35"].running').waitFor();
    assert.deepEqual(await ids(group), [...top(4), ...priority]);
    assert.equal((await ids(other)).length, 4);
    assert.ok(await group.locator('[data-chat-open="session-34"] + [data-chat-open="session-35"].chat-child').isVisible());

    assert.equal(await page.locator('.chat-side-list').getByRole('button', { name: '会話を検索' }).count(), 0);
    const more = group.getByRole('button', { name: '以前の会話' });
    assert.equal(await more.getAttribute('aria-expanded'), 'false');
    await more.press('Enter');
    const close = group.getByRole('button', { name: 'たたむ', exact: true });
    assert.equal(await close.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(await ids(group), [...top(10), ...priority]);
    assert.equal((await ids(other)).length, 4, '展開するのは選んだフォルダだけ');
    await close.and(page.locator(':focus')).waitFor();
    await close.press('Enter');
    assert.deepEqual(await ids(group), [...top(4), ...priority]);

    await page.evaluate(() => {
      chatApply(CH.runs['waiting-job'], {
        events: [{ k: 'approve', id: 'request', name: 'Bash', text: 'Run a local check' }],
      });
    });
    await waiting.getByText('許可待ち', { exact: false }).waitFor();

    const heading = group.locator('.chat-grp-toggle');
    const running = group.locator('[data-chat-running-only]');
    await heading.click();
    assert.deepEqual(await ids(group), []);
    await running.click();
    assert.deepEqual(await ids(group), ['session-29', 'session-32', 'session-35']);
    assert.equal(await running.getAttribute('aria-pressed'), 'true');
    assert.equal(await more.count(), 0);
    assert.equal((await ids(other)).length, 4);
    await running.press('Enter');
    assert.deepEqual(await ids(group), []);
    await running.press('Enter');
    await heading.click();
    assert.deepEqual(await ids(group), [...top(4), ...priority]);

    const search = page.locator('#search');
    await search.fill('試験の会話');
    const older = group.locator('[data-chat-open="session-30"]');
    await older.waitFor();
    assert.equal((await ids(group)).length, 35, '検索中は件数で絞らず、一致する会話をすべて表示する');
    await older.click();
    await page.locator('.chat-log').getByText('履歴 session-30').waitFor();
    await search.fill('');
    await more.waitFor();
    assert.ok(await older.isVisible(), '検索を終えても、開いている古い会話を左の一覧に残す');
    await running.click();
    runningJobs = runningJobs.filter(job => job.job !== 'running-child');
    await page.evaluate(() => {
      const run = CH.runs['running-child'];
      chatApply(run, { done: true, events: [{ k: 'done', ok: true }] });
    });
    const completed = group.locator('[data-chat-open="session-35"]');
    await completed.getByText('新着', { exact: true }).waitFor();
    assert.equal(await running.getByText('新着 2', { exact: true }).count(), 1);
    assert.deepEqual(await ids(group), ['session-29', 'session-32', 'session-35']);
    await running.click();
    assert.equal(await running.getAttribute('aria-pressed'), 'false');
    await running.click();
    assert.deepEqual(await ids(group), ['session-29', 'session-32', 'session-35']);
    await completed.click();
    await page.locator('.chat-log').getByText('履歴 session-35').waitFor();
    assert.deepEqual(await ids(group), ['session-29', 'session-32', 'session-35'], 'the opened conversation stays until another one is opened');
    assert.equal(await completed.getByText('新着', { exact: true }).count(), 0);
    await group.locator('[data-chat-open="session-32"]').click();
    await page.locator('.chat-log').getByText('履歴 session-32').waitFor();
    assert.deepEqual(await ids(group), ['session-29', 'session-32']);
    assert.equal(await running.innerText(), '1');
    assert.equal(await running.locator('.chat-spin').count(), 0);
    assert.equal(await running.locator('.chat-approval-mark').count(), 1);
    assert.match(await running.getAttribute('aria-label'), /許可待ち 1件/);
    await running.click();
    await running.click();
    assert.deepEqual(await ids(group), ['session-29', 'session-32']);
    await page.evaluate(() => {
      chatApply(CH.runs['waiting-job'], {
        events: [{ k: 'approved', id: 'request', allow: true }],
      });
    });
    await waiting.locator('.chat-spin').waitFor();
    assert.equal(await running.locator('.chat-approval-mark').count(), 0);
    assert.equal(await running.locator('.chat-spin').count(), 1);
    assert.deepEqual(await ids(group), ['session-29', 'session-32']);
    await running.click();
    assert.ok(await group.locator('[data-chat-open="session-32"]').isVisible());
    assert.deepEqual(errors, []);
    console.log('ok chat-list');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
