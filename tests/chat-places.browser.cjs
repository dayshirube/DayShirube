// tests/code-viewer-server.py で起動した試験サーバーで、登録していない場所での会話を確かめる。
// 新しい会話を「最近の場所」や「ほかのフォルダを選ぶ…」で始められ、同じ場所の2件目の会話では大枠への登録を1回だけ聞く。
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const scratch = '/example/Scratch';
    const picked = '/example/Picked';
    const sessions = [
      { id: 'sc-1', title: '試作の会話 1', cwd: scratch, agent: 'claude', updated: '2026-12-06T10:00:00' },
      { id: 'sc-2', title: '試作の会話 2', cwd: scratch, agent: 'claude', updated: '2026-12-06T09:00:00' },
    ];
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('places-init')) {
        sessionStorage.setItem('places-init', '1');
        localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: null, agent: 'claude' }]));
      }
    });
    const agents = [{ id: 'claude', label: 'Claude Code', ok: true, models: [['', '既定']], modes: [['safe', '編集だけ']] }];
    const sent = [], folders = [];
    let data = null;
    await page.route(url => url.pathname === '/api/chat', route => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        if (body.message !== undefined) { sent.push(body); return route.fulfill({ json: { job: 'job-1' } }); }
        return route.fulfill({ json: { ok: true } });
      }
      const q = new URL(req.url()).searchParams;
      if (q.has('job')) return route.fulfill({ json: { events: [], next: 0, done: true } });
      if (q.has('session')) return route.fulfill({ json: { history: [{ role: 'assistant', text: `履歴 ${q.get('session')}` }] } });
      if (q.has('bot_requests')) return route.fulfill({ json: { sessions: {} } });
      return route.fulfill({ json: { sessions, running: [], agents, cli: true } });
    });
    await page.route(url => url.pathname === '/api/chat/stream', route => route.fulfill({
      contentType: 'text/event-stream', body: 'data: {"events":[],"next":0,"done":true}\n\n',
    }));
    await page.route(url => url.pathname === '/api/folders', route => {
      const body = route.request().postDataJSON();
      folders.push(body);
      if (body.action === 'pick') return route.fulfill({ json: { path: picked } });
      return route.fulfill({ json: { result: { name: 'Scratch', path: body.path }, data } });
    });
    await page.goto(origin + '/#/chat', { timeout: 30000 });
    data = await page.evaluate(() => JSON.parse(JSON.stringify(D)));

    // 1. 最近の場所（登録していない場所）から始める
    const where = page.locator('.proj-pick');
    await where.locator('[data-chat-pick]').click();
    const recent = where.locator(`[data-chat-place-opt="${scratch}"]`);
    await recent.waitFor();
    assert.equal(await where.locator('[data-chat-place-opt]').count(), 1, '同じ場所は1つにまとめる');
    await recent.click();
    assert.equal((await where.locator('.chat-pick-btn b').innerText()).trim(), 'Scratch');
    assert.equal(await page.evaluate(() => localStorage.getItem('focus-chat-place')), scratch);
    await page.locator('.chat-input[data-pane="0"]').fill('試作の続き');
    await page.locator('[data-chat-send]').first().click();
    await page.waitForFunction(() => true);
    for (let i = 0; i < 50 && !sent.length; i++) await page.waitForTimeout(100);
    assert.equal(sent[0].cwd, scratch);
    assert.equal(sent[0].project, undefined, '場所で始めるときは大枠を送らない');

    // 2. ほかのフォルダを選ぶ（OS のフォルダ選択。ここでは試験の値）
    await page.evaluate(() => { CH.cur = null; CH.msgs = []; render(false); });
    await where.locator('[data-chat-pick]').click();
    await where.locator('[data-chat-place-pick]').click();
    await page.waitForFunction(p => localStorage.getItem('focus-chat-place') === p, picked);
    assert.equal(folders.at(-1).action, 'pick');
    assert.equal(folders.at(-1).kind, 'chat');
    // 大枠のフォルダを選び直すと、場所の選択は外れる
    await where.locator('[data-chat-pick]').click();
    await where.locator('[data-chat-proj-opt=""]').click();
    assert.equal(await page.evaluate(() => localStorage.getItem('focus-chat-place')), null);

    // 3. 同じ場所の2件目の会話: 大枠への登録を聞く。「今はしない」で二度と聞かない
    await page.locator('[data-chat-open="sc-1"]').click();
    const offer = page.locator('.chat-reg-offer');
    await offer.waitFor();
    assert.match(await offer.innerText(), /2件/);
    await offer.getByRole('button', { name: '今はしない' }).click();
    assert.equal(await offer.count(), 0);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('focus-chat-noreg'))), [scratch]);
    await page.evaluate(() => { localStorage.removeItem('focus-chat-noreg'); render(false); });
    await offer.waitFor();
    await offer.locator('[data-chat-pick]').click();
    await offer.locator('[data-chat-reg-opt="misc"]').click();
    for (let i = 0; i < 50 && folders.at(-1).action !== 'add_work'; i++) await page.waitForTimeout(100);
    assert.deepEqual(folders.at(-1), { action: 'add_work', path: scratch, project: 'misc', scaffold: false });
    assert.deepEqual(errors, []);
    console.log('ok chat-places');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
