const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    const session = { id: 'reading', title: 'Reading position', cwd: '/example/Workspace', agent: 'claude' };
    const history = [
      { role: 'user', text: 'Earlier question' },
      ...Array.from({ length: 100 }, (_, i) => ({ role: 'tool', name: 'Read', text: 'Tool entry ' + i })),
      { role: 'assistant', text: 'Earlier reply' },
    ];
    await page.route(url => url.pathname === '/api/chat', route => {
      const query = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: query.has('session') ? { history } : { sessions: [session], running: [], cli: true } });
    });
    await page.goto((process.argv[4] || 'http://127.0.0.1:8976') + '/#/chat');
    await page.locator('[data-chat-open="reading"]').click();
    const log = page.locator('.chat-log');
    await log.getByText('Earlier reply').waitFor();
    await page.evaluate(() => {
      const pane = CH.panes[CH.ap];
      pane.msgs.push({ role: 'user', text: 'New question' }, { role: 'assistant', text: 'New reply', live: true });
      CH.runs['test-job'] = { job: 'test-job', sid: pane.cur, msgs: pane.msgs };
      render(false);
    });
    await log.locator('.chat-tools summary').click();
    await log.hover({ position: { x: 100, y: 100 } });
    await page.mouse.wheel(0, -600);
    await page.waitForFunction(() => {
      const log = document.querySelector('.chat-log');
      return log.scrollTop > 500 && !chatPinned(log.dataset.pane);
    });
    const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/chat');
    const positions = await page.evaluate(() => {
      const log = () => document.querySelector('.chat-log');
      const before = log().scrollTop;
      chatApply(CH.runs['test-job'], { done: true, events: [{ k: 'done', ok: true, ms: 1000 }] });
      return { before, after: log().scrollTop };
    });
    assert.equal(positions.after, positions.before, 'Completing a reply preserves the current reading position');
    await refreshed;
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await log.evaluate(el => el.scrollTop), positions.before);
    assert.equal(await log.locator('.chat-tools[open]').count(), 1);
    assert.equal(await log.locator('.chat-msg.live').count(), 0);
    console.log('ok chat-reply-scroll');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
