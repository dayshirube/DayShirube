// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// Approvals of conversations that are not on screen can be answered from the tray in the bottom right.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const shots = process.argv[5];
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const jobs = {
      one: { sid: 'chat-one', title: '週報を作る', asks: [{ k: 'approve', id: 'a1', agent_label: 'Claude Code', name: 'Bash', text: 'rm -r build', note: '開発版アプリを今の作業内容で作り直し、古い生成物を消す', has_command: true, unsandboxed: true, outside: ['Web'], facts: [
        { k: 'delete', strong: true, items: [{ s: '{0}（フォルダごと）', a: ['~/projects/site/build'] }] },
        { k: 'write', items: [{ t: 'app/index.html' }, { t: 'docs/release.md' }], more: 2 },
        { k: 'run', items: [{ t: 'tools/dev_app.py', d: '開発版のアプリを作り、アプリケーションフォルダに置く' }] }] }] },
      two: { sid: 'chat-two', title: '資料を直す', asks: [{ k: 'approve', id: 'b1', name: 'Bash', text: 'python3 check.py', summary: 'プログラムを実行します。', has_command: true }] },
    };
    let running = ['one', 'two'];
    const sent = [], answers = {};
    await page.addInitScript(() => localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: 'other', agent: 'claude' }])));
    await page.route('**/api/notify-history', route => route.fulfill({ json: {
      items: running.filter(job => jobs[job].asks.some(a => !(a.id in answers))).map(job => (
        { id: 'n-' + job, kind: 'chat-approval', title: jobs[job].title, link: jobs[job].sid, created: Date.now() / 1000, seen: 0 })),
      unread: 0, through: 1 } }));
    await page.route(url => url.pathname === '/api/chat/stream', route => route.fulfill({ contentType: 'text/event-stream', body: '' }));
    await page.route(url => url.pathname === '/api/chat', route => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        if (body.action === 'approve') { sent.push(body); answers[body.id] = body.allow; }
        if (body.action === 'approval-command') return route.fulfill({ json: { command: 'rm -r build', cwd: '/w' } });
        return route.fulfill({ json: { ok: true, text: '' } });
      }
      const query = new URL(req.url()).searchParams;
      if (query.has('job')) {
        const { sid, asks } = jobs[query.get('job')];
        const events = [{ k: 'init', session: sid, agent: 'claude' }, ...asks,
          ...asks.filter(a => a.id in answers).map(a => ({ k: 'approved', id: a.id, allow: answers[a.id] }))];
        return route.fulfill({ json: { events: events.slice(+query.get('since')), next: events.length, done: false, session: sid } });
      }
      return route.fulfill({ json: query.has('session') ? { history: [{ role: 'user', text: '進めて' }] } : {
        sessions: [...Object.values(jobs).map(j => ({ id: j.sid, cwd: '/tmp', agent: 'claude', title: j.title })), { id: 'other', cwd: '/tmp', agent: 'claude', title: '別の会話' }],
        running: running.map(job => ({ job, session: jobs[job].sid, started: new Date().toISOString(), agent: 'claude' })),
        agents: [{ id: 'claude', label: 'Claude', ok: true, models: [['', '既定']], modes: [['safe', '許可']] }], cli: true } });
    });

    await page.goto(origin + '/#/today', { waitUntil: 'commit' });
    const tray = page.locator('#approvalTray');
    const card = title => tray.locator('.approve-tray-card').filter({ hasText: title });
    const allow = title => card(title).getByRole('button', { name: '許可', exact: true });
    await card('週報を作る').waitFor();
    await card('資料を直す').waitFor();
    assert.match(page.url(), /#\/today$/);
    assert.equal(await card('週報を作る').locator('.strong').count(), 1);
    assert.equal(await card('資料を直す').locator('.strong').count(), 0);
    const boxes = await tray.locator('.approve-tray-card').evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()));
    assert.ok(boxes.every(b => b.top >= 0 && b.bottom <= 900 && b.right <= 1280), JSON.stringify(boxes));
    if (shots) await page.screenshot({ path: shots + '/tray-light.png' });
    if (shots) await page.screenshot({ path: shots + '/tray-guide.png', clip: { x: 660, y: 170, width: 620, height: 730 } });

    // The Mac app draws its browser above HTML: cards move left of it, and come back when it closes.
    // (Positions settle a frame later, so wait for them.)
    const rightEdge = (test) => page.waitForFunction((src) => { approvalTray.place();
      const x = Math.max(...[...document.querySelectorAll('.approve-tray-card')].map(el => el.getBoundingClientRect().right));
      return new Function('x', `return ${src}`)(x); }, test);
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend',
      '<div class="wb-page" id="fakeWeb" style="position:fixed;left:700px;right:0;top:0;bottom:0"><div class="chp-view" data-chp="web"><div class="chat-web-native"></div></div></div>'));
    await rightEdge('x <= 700');
    if (shots) await page.screenshot({ path: shots + '/tray-browser.png' });
    await page.evaluate(() => document.getElementById('fakeWeb').remove());
    await rightEdge('x === 1260');

    // The full command opens from the tray, without leaving the screen.
    await card('週報を作る').getByRole('button', { name: 'コマンド全文' }).click();
    await page.getByRole('dialog', { name: 'コマンド全文' }).getByText('rm -r build').waitFor();
    await page.keyboard.press('Escape');

    // Answering one leaves the other; a second press right after it moved is ignored.
    await page.waitForTimeout(700);
    await allow('週報を作る').click();
    await card('週報を作る').waitFor({ state: 'detached' });
    await page.evaluate(() => document.querySelector('#approvalTray [data-chat-approve="1"]').click());
    await page.waitForTimeout(150);
    assert.deepEqual(sent, [{ action: 'approve', job: 'one', id: 'a1', allow: true }]);
    await page.waitForTimeout(700);
    await card('資料を直す').getByRole('button', { name: '拒否', exact: true }).click();
    await tray.waitFor({ state: 'detached' });
    assert.deepEqual(sent[1], { action: 'approve', job: 'two', id: 'b1', allow: false });
    assert.match(page.url(), /#\/today$/);

    jobs.web = { sid: 'chat-web', title: '利用状況を確認', asks: [{ k: 'approve', id: 'web1',
      name: 'Web', agent_label: 'Codex', note: '今月の利用状況を確認します。', text: 'https://example.org/usage',
      web: { op: 'web-open', url: 'https://example.org/usage' } }] };
    running.push('web');
    await page.evaluate(() => syncNotificationHistory());
    const web = card('利用状況を確認');
    await web.getByText('Codex', { exact: true }).waitFor();
    assert.equal(await web.locator('.approve-details li').count(), 3);
    assert.match(await web.innerText(), /今回の依頼中/);
    assert.match(await web.innerText(), /個人情報/);
    assert.equal((await web.innerText()).split('https://example.org/usage').length, 2);
    await page.waitForTimeout(700);
    if (shots) await web.screenshot({ path: shots + '/tray-web.png' });
    await web.getByRole('button', { name: '開いて読むことを許可' }).click();
    await web.waitFor({ state: 'detached' });
    assert.deepEqual(sent[2], { action: 'approve', job: 'web', id: 'web1', allow: true });

    // A conversation started on a phone is picked up through the notice.
    jobs.three = { sid: 'chat-three', title: 'スマホからの依頼', asks: [{ k: 'approve', id: 'c1', name: 'SandboxNetworkAccess', text: 'example.com' }] };
    running = [...running, 'three'];
    await page.evaluate(() => syncNotificationHistory());
    await card('スマホからの依頼').getByText('インターネット接続').waitFor();

    // On the chat screen the tray stays clear of the composer, and goes away once the conversation itself is open.
    await page.evaluate(() => { location.hash = '#/chat'; });
    await page.locator('.chat-input').first().waitFor();
    await page.waitForTimeout(1200);
    const gap = await page.evaluate(() => document.querySelector('.chat-box').getBoundingClientRect().top - document.querySelector('.approve-tray-card').getBoundingClientRect().bottom);
    assert.ok(gap >= 0, `composer covered by ${-gap}px`);
    if (shots) await page.screenshot({ path: shots + '/tray-chat.png' });
    await card('スマホからの依頼').getByRole('button', { name: '会話を開く' }).click();
    await page.locator('.chat-approve.open[data-approve-id="c1"]').waitFor();
    await tray.waitFor({ state: 'detached' });

    await page.setViewportSize({ width: 390, height: 800 });
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; location.hash = '#/today'; });
    await card('スマホからの依頼').waitFor();
    const narrow = await tray.evaluate(el => el.getBoundingClientRect().toJSON());
    assert.ok(narrow.left >= 0 && narrow.right <= 390, JSON.stringify(narrow));
    if (shots) await page.screenshot({ path: shots + '/tray-narrow-dark.png' });

    // Four waiting: the oldest is open, the next is a summary, the rest are counted.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    for (const [job, title] of [['four', '二番目'], ['five', '三番目'], ['six', '四番目']]) {
      jobs[job] = { sid: 'chat-' + job, title, asks: [{ k: 'approve', id: job + '1', name: 'Bash', text: 'kill 1', effects: ['ファイルに書き込む操作が含まれています。', '動いているプログラムを止める操作が含まれています。'], has_command: true }] };
      running = [...running, job];
      await page.evaluate(() => syncNotificationHistory());
      await page.waitForTimeout(1200);
    }
    const titles = () => tray.locator('.approve-tray-card header b').allTextContents();
    assert.deepEqual(await titles(), ['スマホからの依頼', '二番目']);
    await tray.getByText('あと 2件').waitFor();
    assert.equal(await allow('二番目').count(), 0);
    assert.equal(await card('二番目').locator('.chat-approve-summary:visible').textContent(), '動いているプログラムを止める操作が含まれています。');
    if (shots) await page.screenshot({ path: shots + '/tray-queue.png' });
    // The leaving card is short-lived: catch it in the page rather than by polling from here.
    await page.evaluate(() => new MutationObserver((_, o) => {
      if (document.querySelector('.approve-tray-card.leaving')) { window.sawLeaving = true; o.disconnect(); }
    }).observe(document.body, { childList: true, subtree: true, attributes: true }));
    await allow('スマホからの依頼').click();
    await page.waitForFunction(() => window.sawLeaving);
    if (shots) await page.screenshot({ path: shots + '/tray-moving.png' });
    await allow('二番目').waitFor();
    assert.deepEqual(await titles(), ['二番目', '三番目']);
    await tray.getByText('あと 1件').waitFor();
    await page.locator('.approve-tray-card.leaving').waitFor({ state: 'detached' });
    await page.waitForTimeout(700);
    if (shots) await page.screenshot({ path: shots + '/tray-after.png' });
    assert.deepEqual(errors, []);
    console.log('ok approval-tray');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
