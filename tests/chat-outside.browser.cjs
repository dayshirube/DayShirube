// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// A conversation that has read outside text shows a mark, and its approval card says so.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const sid = '10000000-1000-4000-8000-000000000001', job = 'job-outside', sent = [];
    const sources = ['example.com', 'Web', 'Gmail'];
    let answered = false;
    await page.addInitScript(sid => localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: sid, agent: 'claude' }])), sid);
    await page.route('**/api/chat/stream**', route => route.fulfill({ contentType: 'text/event-stream', body: '' }));
    await page.route(url => url.pathname === '/api/chat', route => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        if (body.action === 'approve') { sent.push(body); answered = true; }
        return route.fulfill({ json: { ok: true } });
      }
      const query = new URL(req.url()).searchParams;
      if (query.has('outside')) return route.fulfill({ json: { outside: ['example.com'] } });
      if (query.has('job')) {
        const events = [{ k: 'init', session: sid, agent: 'claude' }, { k: 'outside', sources },
          { k: 'approve', id: 'r1', name: 'Bash', text: 'git push origin', note: '直した案内ページを GitHub に送る', facts: [{ k: 'send', strong: true, items: [{ s: 'GitHub などへ push（{0}）', a: ['origin'] }] }], has_command: true, outside: sources, can_remember: 'conversation' }];
        if (answered) events.push({ k: 'approved', id: 'r1', allow: true, remembered: true });
        return route.fulfill({ json: { events: events.slice(+query.get('since')), next: events.length, done: false, session: sid } });
      }
      return route.fulfill({ json: query.has('session') ? { history: [{ role: 'user', text: '調べて反映して' }] } : {
        sessions: [{ id: sid, cwd: '/tmp', agent: 'claude', title: '調べもの', app: true }],
        running: [{ job, session: sid, started: new Date().toISOString(), agent: 'claude' }],
        agents: [{ id: 'claude', label: 'Claude', ok: true, models: [['', '既定']], modes: [['auto', '許可: おまかせ']] }], cli: true,
      } });
    });
    await page.goto(origin + '/#/chat', { waitUntil: 'commit' });
    const card = page.locator('.chat-approve.open');
    await card.getByText('外の文章（example.com、Web 検索など ほか1件）を読んだ会話').waitFor();
    assert.deepEqual(await card.getByRole('button').allTextContents(), ['コマンド全文', '拒否', 'この会話では許可', '許可']);
    const mark = page.getByRole('button', { name: '外の文章あり', exact: true });
    await mark.waitFor();
    assert.ok((await mark.boundingBox()).height < 40);
    await card.getByText('git push origin', { exact: true }).waitFor();
    if (process.argv[5]) await page.screenshot({ path: process.argv[5] });
    if (process.argv[6]) await card.screenshot({ path: process.argv[6] });
    await mark.click();
    const dialog = page.getByRole('dialog', { name: '外の文章あり' });
    assert.deepEqual(await dialog.locator('li').allTextContents(), ['example.com', 'Web 検索など', 'Gmail']);
    if (process.argv[7]) await page.screenshot({ path: process.argv[7] });
    await dialog.getByRole('button', { name: '閉じる' }).click();
    await card.getByRole('button', { name: 'この会話では許可' }).click();
    await page.getByText('許可を記憶しました', { exact: true }).waitFor();
    assert.deepEqual(sent, [{ action: 'approve', job, id: 'r1', allow: true, remember: true }]);
    assert.deepEqual(errors, []);
    console.log('ok chat-outside');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
