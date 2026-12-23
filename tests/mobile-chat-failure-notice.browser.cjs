// Run against tests/code-viewer-server.py with the usual browser arguments.
// Why a reply stopped is also shown when the conversation is opened on the phone.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => { if (window === top) localStorage.setItem('m-tab', 'chat'); });
    const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
    const data = { ui: { language: 'ja' }, projects: [] };
    const history = [{ role: 'user', text: 'Question' }, { role: 'error', event: { text: 'Stopped <b>here</b>' } },
      { role: 'assistant', text: 'Reply' }, { role: 'error', event: {} }];
    await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = ' + JSON.stringify(data) + ';' }));
    await page.route('**/api/data', route => route.fulfill(json({ data })));
    await page.route('**/api/status', route => route.fulfill(json({})));
    await page.route('**/api/chat?**', route => route.fulfill(json({ history })));
    await page.route('**/api/chat', route => route.fulfill(json({ running: [],
      agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', 'Default']] }],
      sessions: [{ id: 'A', title: 'Session A', cwd: '/w/project', agent: 'codex', updated: '2026-01-01T00:00:00Z' }] })));
    await page.goto((process.argv[4] || 'http://127.0.0.1:8976') + '/m.html');
    await page.locator('#m-chat-in').waitFor();
    await page.locator('[data-sheet]').tap();
    await page.locator('#m-sheet-list [data-open-session="A"]').tap();
    await page.getByText('Reply', { exact: true }).waitFor();
    assert.deepEqual((await page.locator('.m-msg.err').allInnerTexts()).map(x => x.trim()), ['Stopped <b>here</b>', '失敗しました']);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
