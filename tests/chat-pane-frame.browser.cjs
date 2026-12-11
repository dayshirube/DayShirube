// Run against tests/code-viewer-server.py. With two chat panes, the framed list row must be the selected pane's conversation.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const sessions = ['A', 'B', 'C'].map(id => ({ id, title: 'Session ' + id, cwd: '/example/Workspace', agent: 'claude' }));
    await page.addInitScript(() => {
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: 'A', agent: 'claude' }, { cur: 'B', agent: 'claude' }]));
      localStorage.setItem('focus-chat-ap', '1');
    });
    await page.route(url => url.pathname === '/api/chat', route => {
      const q = new URL(route.request().url()).searchParams;
      if (route.request().method() === 'POST' || q.has('job')) return route.fulfill({ json: {} });
      if (q.has('session')) return route.fulfill({ json: { history: [{ role: 'assistant', text: 'History ' + q.get('session') }] } });
      return route.fulfill({ json: { sessions, running: [], cli: true } });
    });
    await page.goto((process.argv[4] || 'http://127.0.0.1:8976') + '/#/chat');
    // Waits out the box-shadow transition, then returns the list rows that still carry a frame.
    const framed = async () => {
      await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
      return page.evaluate(() => [...document.querySelectorAll('[data-chat-open]')]
        .filter(b => getComputedStyle(b).boxShadow !== 'none').map(b => b.dataset.chatOpen));
    };
    const framedPane = () => page.evaluate(() => [...document.querySelectorAll('.chat-main.on')].map(p => CH.panes[+p.dataset.pane].cur));
    await page.waitForFunction(() => document.querySelector('[data-chat-open="B"]')?.classList.contains('cur'));
    assert.deepEqual(await framedPane(), ['B']);
    assert.deepEqual(await framed(), ['B']);
    await page.locator('.chat-main[data-pane="0"] .chat-log').click();
    await page.waitForFunction(() => document.querySelector('[data-chat-open="A"]')?.classList.contains('cur'));
    assert.deepEqual(await framedPane(), ['A']);
    assert.deepEqual(await framed(), ['A']);
    assert.deepEqual(errors, []);
    console.log('chat pane frame: ok');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
