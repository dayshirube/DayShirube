// Run against tests/code-viewer-server.py. The AI requests are intercepted.
// A queued message is sent when its reply ends, even after the user moved to another conversation.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 760 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(7000);
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    let done = false;
    const sent = [], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(url => url.pathname === '/api/chat/stream', route => route.fulfill({ status: 404 }));
    await page.route(url => url.pathname === '/api/chat', async route => {
      const request = route.request(), url = new URL(request.url());
      if (request.method() === 'POST') {
        const body = request.postDataJSON();
        if (body.action) return route.fulfill({ json: {} });
        sent.push(body);
        return route.fulfill({ json: { job: 'follow-up' } });
      }
      const session = url.searchParams.get('session');
      if (session) return route.fulfill({ json: { history: [{ role: 'user', text: 'history of ' + session }] } });
      const job = url.searchParams.get('job');
      if (job) return route.fulfill({ json: { events: [], next: 0, session: 'first', done: job === 'first-job' && done } });
      return route.fulfill({ json: {
        sessions: [{ id: 'first', agent: 'claude', title: 'First' }, { id: 'second', agent: 'claude', title: 'Second' }],
        running: done ? [] : [{ job: 'first-job', session: 'first', agent: 'claude' }],
        cli: true,
      } });
    });
    await page.goto(origin + '/#/chat');
    await page.waitForFunction(() => CH.restored);
    await page.evaluate(() => chatOpen('first'));
    await page.waitForFunction(() => chatBusy());
    const input = page.locator('.chat-input').first();
    await input.fill('queued request');
    await input.press('Enter');
    await page.locator('.chat-queued-t').filter({ hasText: 'queued request' }).waitFor();
    await page.evaluate(() => chatOpen('second'));
    await input.fill('draft for the second one');
    done = true;
    await page.waitForFunction(() => !!runOfSid('first') && runOfSid('first').job === 'follow-up');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].session, 'first');
    assert.equal(sent[0].message, 'queued request');
    assert.equal(await page.evaluate(() => CH.cur), 'second');
    assert.equal(await input.inputValue(), 'draft for the second one');
    await page.evaluate(() => chatOpen('first'));
    assert.equal(await input.inputValue(), '');
    const texts = await page.evaluate(() => CH.msgs.filter(m => m.role === 'user').map(m => m.text));
    assert.deepEqual(texts, ['history of first', 'queued request']);
    assert.deepEqual(errors, []);
    console.log('ok chat queue switch');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
