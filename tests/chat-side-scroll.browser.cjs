const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 540 }, reducedMotion: 'reduce' });
    const sessions = Array.from({ length: 20 }, (_, i) => ({
      id: 'session-' + i, title: 'Session ' + i, cwd: '/example/Workspace', agent: 'claude',
    }));
    const history = Array.from({ length: 50 }, (_, i) => ({
      role: i % 2 ? 'assistant' : 'user', text: 'Message ' + i,
    }));
    let finish = false;
    await page.route(url => url.pathname === '/api/chat', route => {
      const query = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: query.has('session') ? { history } : {
        sessions: finish ? [sessions[18], ...sessions.slice(0, 18), sessions[19]] : sessions,
        running: [], cli: true,
      } });
    });
    await page.goto((process.argv[4] || 'http://127.0.0.1:8976') + '/#/chat');
    const list = page.locator('.chat-side-list');
    await list.locator('.chat-more').click();
    const row = id => list.locator(`[data-chat-open="session-${id}"]`);
    await row(8).evaluate(el => el.scrollIntoView({ block: 'center' }));
    const position = () => list.evaluate(el => el.scrollTop);
    const before = await position();
    assert.ok(before > 100);
    await row(8).click();
    await page.locator('.chat-log').getByText('Message 49', { exact: true }).waitFor();
    const afterSelection = await position();

    // Complete a visible reply while the list is scrolled down.
    await list.evaluate((el, top) => { el.scrollTop = top; }, before);
    finish = true;
    await page.evaluate(() => {
      const pane = CH.panes[CH.ap];
      const run = CH.runs['test-job'] = { job: 'test-job', sid: pane.cur, msgs: pane.msgs };
      chatApply(run, { done: true, events: [{ k: 'done', ok: true }] });
    });
    await list.locator('[data-chat-open]').first().and(row(18)).waitFor();
    const afterCompletion = await position();
    assert.deepEqual({ selection: afterSelection, completion: afterCompletion }, { selection: before, completion: before });
    console.log('ok chat-side-scroll');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
