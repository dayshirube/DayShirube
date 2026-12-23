// Run against tests/code-viewer-server.py with the usual browser arguments.
// Why a reply stopped is still shown after visiting another conversation (the phone: mobile-chat-failure-notice).
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const base = process.argv[4] || 'http://127.0.0.1:8976';
    const sessions = ['A', 'B'].map(id => ({ id, title: 'Session ' + id, cwd: '/example/Workspace', agent: 'codex' }));
    const history = {
      A: [{ role: 'user', text: 'Question A' }, { role: 'error', event: { text: 'Stopped <b>here</b>' } },
        { role: 'user', text: 'Go on' }, { role: 'assistant', text: 'Reply A' }, { role: 'error', event: {} }],
      B: [{ role: 'assistant', text: 'Reply B' }],
    };
    const open = async (options) => {
      const page = await browser.newPage({ reducedMotion: 'reduce', ...options });
      page.setDefaultTimeout(8000);
      page.errors = [];
      page.on('pageerror', error => page.errors.push(error.message));
      await page.route(url => url.pathname === '/api/chat', route => {
        if (route.request().method() === 'POST') return route.fulfill({ json: {} });
        const id = new URL(route.request().url()).searchParams.get('session');
        return route.fulfill({ json: id ? { history: history[id] } : { sessions, running: [], cli: true } });
      });
      return page;
    };
    const page = await open({ viewport: { width: 1280, height: 900 } });
    await page.goto(base + '/#/chat');
    const log = page.locator('.chat-log');
    for (const id of ['A', 'B', 'A']) {
      await page.locator(`[data-chat-open="${id}"]`).click();
      await log.getByText('Reply ' + id).waitFor();
    }
    const notices = log.locator('.readonly-note');
    assert.deepEqual((await notices.allInnerTexts()).map(x => x.trim()), ['Stopped <b>here</b>', '失敗しました']);
    const top = async locator => (await locator.boundingBox()).y;
    assert.ok(await top(notices.first()) < await top(log.getByText('Go on')), 'the notice keeps its place');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    assert.deepEqual(page.errors, []);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
