// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// 送った直後で会話がまだ一覧に無い（会話を準備中）ときも、入力欄の下の AI は送った相手のまま（Claude に戻らない）。
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: null, agent: 'bridge-ai' }])));
    const sid = 'new-session', job = 'job-new';
    let sent = false;
    await page.route(url => url.pathname === '/api/chat', route => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        if (body.action) return route.fulfill({ json: { ok: true, text: '' } });
        sent = true;
        return route.fulfill({ json: { job } });
      }
      const query = new URL(req.url()).searchParams;
      if (query.has('job')) {
        const events = [{ k: 'init', session: sid, agent: 'bridge-ai' }, { k: 'phase', s: 'tool', name: 'Bash' }];
        return route.fulfill({ json: { events: events.slice(+query.get('since')), next: events.length, done: false, session: sid } });
      }
      if (query.has('session')) return route.fulfill({ json: { history: [] } });
      return route.fulfill({ json: {
        sessions: [],   // まだ一覧に載っていない
        running: sent ? [{ job, session: sid, started: new Date().toISOString(), agent: 'bridge-ai' }] : [],
        agents: [
          { id: 'claude', label: 'Claude', ok: true, models: [['', '既定']], modes: [['safe', '許可']] },
          { id: 'bridge-ai', label: 'DayShirube AI', ok: true, models: [['', '作業のモデル: 既定']],
            modes: [['safe', '許可: データの変更は確認'], ['auto', '許可: おまかせ（データの変更も自動）']] },
        ],
        cli: true,
      } });
    });
    await page.route(url => url.pathname === '/api/chat/stream', route => route.fulfill({ contentType: 'text/event-stream', body: '' }));
    await page.goto(origin + '/#/chat', { waitUntil: 'commit' });
    const input = page.locator('.chat-input').first();
    await input.fill('MISC-1 に作業ログを残して');
    await input.press('Enter');
    await page.getByText('会話を準備中…').waitFor();
    await page.waitForTimeout(500);
    const label = (await page.locator('.chat-ctl > .chat-agent').textContent()).replace(/\s+/g, ' ');
    assert.match(label, /DayShirube AI/);
    assert.equal(await page.locator('.chat-ctl [data-aied-session]').count(), 0);   // the list of edits is only kept for Claude
    assert.doesNotMatch(await page.locator('.chat-input').first().evaluate(el => el.closest('.chat-pane, body').textContent), /Claude の使用量/);
    assert.deepEqual(errors, []);
    console.log('ok chat-new-agent-label');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
