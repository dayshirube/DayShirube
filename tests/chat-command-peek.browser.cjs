// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// Optional argv[5]: path prefix for screenshots.
// An activity row reads as a sentence; hovering or opening it shows the tool name and the command.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const sid = 'peek-fixture', job = 'job-peek';
    await page.addInitScript(() => localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: 'peek-fixture', agent: 'claude' }])));
    const long = 'grep -rn "cost | price" docs | head -40 && ' + 'echo step; '.repeat(40) + 'echo finished';
    const events = [
      { k: 'init', session: sid, agent: 'claude' },
      { k: 'tool', name: 'Bash', text: 'grep -n "cost" docs/spec.md', say: '今の仕組みを仕様書で確かめる' },
      { k: 'tool', name: 'Read', text: 'docs/spec.md' },
      { k: 'tool', name: 'Bash', text: long.slice(0, 160), cmd: long, say: '費用の記録を探す' },
    ];
    await page.route(url => url.pathname === '/api/chat', route => {
      const req = route.request();
      if (req.method() === 'POST') return route.fulfill({ json: { ok: true, text: '' } });
      const query = new URL(req.url()).searchParams;
      if (query.has('job')) return route.fulfill({ json: { events: events.slice(+query.get('since')), next: events.length, done: false, session: sid } });
      return route.fulfill({ json: query.has('session') ? { history: [{ role: 'user', text: '費用を調べて' }] } : {
        sessions: [{ id: sid, cwd: '/tmp', agent: 'claude', title: '費用を調べる' }],
        running: [{ job, session: sid, started: new Date().toISOString(), agent: 'claude' }],
        agents: [{ id: 'claude', label: 'Claude', ok: true, models: [['', '既定']], modes: [['safe', '許可']] }], cli: true,
      } });
    });
    await page.route(url => url.pathname === '/api/chat/stream', route => route.fulfill({ contentType: 'text/event-stream', body: '' }));
    await page.goto(origin + '/#/chat', { waitUntil: 'commit' });

    const rows = page.locator('.chat-log .cmd-say');
    const last = rows.nth(1), head = last.locator('summary');
    await head.waitFor();
    assert.deepEqual(await rows.locator('summary').allTextContents(), ['今の仕組みを仕様書で確かめる', '費用の記録を探す']);
    assert.notEqual(await head.evaluate(el => getComputedStyle(el, '::before').animationName), 'none', 'the running row keeps its spinner');

    const tip = page.locator('#tooltip');
    await head.hover();
    await page.waitForFunction(() => document.querySelector('#tooltip').classList.contains('show'));
    assert.equal(await tip.locator('b').textContent(), 'Bash');
    assert.ok((await tip.textContent()).startsWith('Bashgrep -rn "cost | price" docs'), 'a pipe in the command is kept');
    if (process.argv[5]) await page.screenshot({ path: process.argv[5] + '-hover.png' });

    await head.click();
    const code = last.locator('code');
    assert.ok(await code.isVisible());
    assert.equal(await code.textContent(), long);
    await page.mouse.move(5, 5);
    await head.hover();
    assert.equal(await tip.evaluate(el => el.classList.contains('show')), false, 'no preview over an open row');

    events.push({ k: 'tool', name: 'Bash', text: 'ls', say: '次の資料を探す' });
    await rows.nth(2).waitFor();
    assert.ok(await code.isVisible(), 'an opened row stays open when the next one arrives');
    if (process.argv[5]) await page.screenshot({ path: process.argv[5] + '-open.png' });
    assert.deepEqual(errors, []);
    console.log('chat-command-peek: ok');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
