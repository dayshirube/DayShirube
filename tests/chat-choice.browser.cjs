// Run against tests/code-viewer-server.py with the usual browser arguments.
// The effort picked for a conversation survives switching away, reloading, another window and the phone screen.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const errors = [], sent = [];
    let started = null;   // the ID of the new conversation, once the "AI" has one
    const agents = [{ id: 'claude', label: 'Claude', ok: true, models: [['', 'Default'], ['opus', 'Opus']], modes: [['safe', 'Ask']],
      efforts: [['', 'Default'], ['low', 'low'], ['high', 'high'], ['max', 'max']] }];
    const sessions = ['A', 'B', 'C'].map(id => ({ id, title: 'Session ' + id, cwd: '/example/Workspace', agent: 'claude' }));
    await context.route(url => url.pathname.startsWith('/api/chat'), async route => {
      const url = new URL(route.request().url()), q = url.searchParams;
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        if (!body?.message) return route.fulfill({ json: {} });
        sent.push(body);
        return route.fulfill({ json: { job: 'job-new' } });
      }
      if (url.pathname.endsWith('/stream')) return route.fulfill({ status: 404, json: {} });
      if (q.has('job')) return route.fulfill({ json: started
        ? { events: [{ k: 'init', session: started }, { k: 'done', ok: true }].slice(+q.get('since')), next: 2, done: true, session: started }
        : { events: [], next: 0, done: false } });
      if (q.has('session')) return route.fulfill({ json: { history: [{ role: 'assistant', text: 'History ' + q.get('session') }] } });
      return route.fulfill({ json: { sessions, agents, running: [], cli: true } });
    });
    const base = process.argv[4] || 'http://127.0.0.1:8976';
    const visit = async path => {
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      page.on('pageerror', error => { errors.push(error.message); console.error(error.stack); });
      await page.goto(base + path);
      return page;
    };
    const desk = async () => {
      const page = await visit('/#/chat');
      await page.waitForFunction(() => CH.restored);
      return page;
    };
    const open = (page, id) => page.evaluate(sid => chatOpen(sid), id);
    const pick = (page, effort) => page.evaluate(v => { CH.effort = v; chatSavePanes(); }, effort);
    const effort = page => page.evaluate(() => CH.effort);

    const page = await desk();
    // Sent, then moved to another conversation before the new one had an ID
    await pick(page, 'high');
    await page.locator('.chat-input').fill('Question');
    await page.locator('[data-chat-send]').click();
    await page.waitForFunction(() => CH.runs['job-new']);
    assert.equal(sent[0].effort, 'high');
    await open(page, 'A');
    assert.equal(await effort(page), '');
    started = 'N';
    sessions.push({ id: 'N', title: 'New one', cwd: '/example/Workspace', agent: 'claude' });
    await page.waitForFunction(() => !CH.runs['job-new']);
    await open(page, 'N');
    assert.equal(await effort(page), 'high');

    // Two windows: the older copy of one window must not erase the pick of the other
    const other = await desk();
    await open(page, 'B'); await pick(page, 'max');
    await open(other, 'C'); await pick(other, 'low');
    await open(other, 'B');
    assert.equal(await effort(other), 'max');
    await other.close();
    await page.reload();
    await page.waitForFunction(() => CH.restored);
    await open(page, 'C'); assert.equal(await effort(page), 'low');
    await open(page, 'B'); assert.equal(await effort(page), 'max');

    // Sent from another device: the newer pick wins, an older one or one for another AI does not
    const list = async (id, choice) => { sessions.find(s => s.id === id).choice = { model: '', speed: '', agent: 'claude', ...choice }; await page.evaluate(() => loadChat(true)); };
    await list('C', { effort: 'high', at: Date.now() + 1000 });
    await open(page, 'C'); assert.equal(await effort(page), 'high');
    await list('B', { effort: 'low', at: 1000 });
    await open(page, 'B'); assert.equal(await effort(page), 'max');
    await list('A', { effort: 'low', agent: 'codex', at: Date.now() + 1000 });
    await open(page, 'A'); assert.equal(await effort(page), '');
    await page.close();

    // Phone: switching conversations used to clear the pick every time
    const phone = await visit('/m.html');
    await phone.evaluate(() => mSwitchTab('chat'));
    await phone.waitForFunction(() => M.sessions?.length && M.agents?.length);
    const go = async id => { await phone.evaluate(sid => openSession(sid), id); return phone.evaluate(() => M.chat.effort); };
    assert.equal(await go('B'), 'max');
    await phone.locator('#m-effort').selectOption('low');
    assert.equal(await go('A'), '');
    assert.equal(await go('B'), 'low');
    assert.deepEqual(errors, []);
    console.log('ok chat-choice');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
