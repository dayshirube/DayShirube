// Run with tests/code-viewer-server.py (same arguments as chat-places.browser.cjs).
// A new conversation starts in the folder of the conversation being read, not in the folder picked last.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let sessions = [];
    const sent = [];
    const agents = [{ id: 'claude', label: 'Claude Code', ok: true, models: [['', '既定']], modes: [['safe', '編集だけ']] }];
    await page.route(url => url.pathname === '/api/chat', route => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        if (body.message !== undefined) { sent.push(body); return route.fulfill({ json: { job: 'job-1' } }); }
        return route.fulfill({ json: { ok: true } });
      }
      const q = new URL(req.url()).searchParams;
      if (q.has('job')) return route.fulfill({ json: { events: [], next: 0, done: true } });
      if (q.has('session')) return route.fulfill({ json: { history: [{ role: 'assistant', text: '履歴 ' + q.get('session') }] } });
      if (q.has('bot_requests')) return route.fulfill({ json: { sessions: {} } });
      return route.fulfill({ json: { sessions, running: [], agents, cli: true, development_project: 'misc' } });
    });
    await page.route(url => url.pathname === '/api/chat/stream', route => route.fulfill({
      contentType: 'text/event-stream', body: 'data: {"events":[],"next":0,"done":true}\n\n',
    }));
    await page.goto(origin + '/#/chat', { timeout: 30000 });
    await page.locator('.chat-input').first().waitFor();

    // Two folders in one project, so the second one has to be told apart from the first.
    const root = await page.evaluate(() => {
      const pid = PROJECTS.find(p => p.id === 'misc').id;
      D.folders = [...(D.folders || []).filter(f => f.project !== pid),
        { path: '/example/app', project: pid, role: '' }, { path: '/example/site', project: pid, role: '' }];
      return D.root;
    });
    sessions = [['ws', root], ['app', '/example/app'], ['site', '/example/site'], ['sub', '/example/app/lib'], ['free', '/example/Scratch'],
      ['tree', '/example/app/.claude/worktrees/fix-1'], ['copy', root + '/.bridge/chat-worktrees/c1'], ['inner', root + '/.bridge/bots/b1']]
      .map(([id, cwd], i) => ({ id, cwd, title: '会話 ' + id, agent: 'claude', updated: `2026-12-16T1${i}:00:00` }));
    await page.evaluate(() => loadChat(true));

    const folder = () => page.evaluate(() => ({ proj: CH.proj || '', place: CH.place || '', cwd: chatCwd(CH.panes[CH.ap]) }));
    const start = async id => {
      await page.evaluate(sid => chatOpen(sid), id);
      await page.locator('[data-chat-new]').first().click();
      await page.waitForFunction(() => !CH.cur);
      return folder();
    };
    assert.deepEqual(await start('app'), { proj: 'misc', place: '', cwd: '/example/app' });
    assert.deepEqual(await start('site'), { proj: 'misc', place: '/example/site', cwd: '/example/site' });
    assert.deepEqual(await start('sub'), { proj: '', place: '/example/app/lib', cwd: '/example/app/lib' });
    assert.deepEqual(await start('free'), { proj: '', place: '/example/Scratch', cwd: '/example/Scratch' });
    assert.equal((await page.locator('.proj-pick .chat-pick-btn b').innerText()).trim(), 'Scratch');
    assert.equal((await start('tree')).cwd, '/example/app', 'a temporary worktree leads back to its folder');
    assert.equal((await start('copy')).cwd, '/example/app', 'a dedicated branch leads back to the development folder');
    assert.equal((await start('inner')).cwd, root);
    assert.deepEqual(await start('ws'), { proj: '', place: '', cwd: root });

    // Without a conversation, the folder picked on the new screen stays.
    await page.evaluate(() => chatSetPlace('/example/Scratch'));
    await page.locator('[data-chat-new]').first().click();
    assert.equal((await folder()).cwd, '/example/Scratch');

    // The + of a group always means that group, even after another folder was picked.
    await page.locator(`[data-chat-new-in="${root}"]`).click();
    await page.waitForFunction(() => !CH.place);
    assert.equal((await folder()).cwd, root);
    await page.locator('[data-chat-new-in="/example/site"]').click();
    await page.waitForFunction(() => CH.place === '/example/site');

    // Unsent text goes back to the folder it was written for.
    await page.locator('.chat-input').first().fill('サイトの相談');
    assert.equal((await start('ws')).cwd, '/example/site');
    assert.equal(await page.locator('.chat-input').first().inputValue(), 'サイトの相談');
    await page.locator('[data-chat-send]').first().click();
    for (let i = 0; i < 50 && !sent.length; i++) await page.waitForTimeout(100);
    assert.equal(sent[0].cwd, '/example/site');

    // A window added beside a conversation follows it too.
    await page.evaluate(() => chatOpen('free'));
    const before = await page.evaluate(() => CH.panes.length);
    await page.locator('[data-chat-panel]').first().click();
    await page.locator('#drawer [data-chat-split]').click();
    await page.waitForFunction(n => CH.panes.length === n + 1, before);
    assert.equal((await folder()).cwd, '/example/Scratch');
    assert.deepEqual(errors, []);
    console.log('ok chat-new-folder');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
