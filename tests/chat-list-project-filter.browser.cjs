// tests/code-viewer-server.py で起動した試験サーバーで、大枠の絞り込み中の会話一覧を確かめる。
// 絞り込みはチャットの画面に出ないので、開いている会話は隠さず、隠した数と「すべて表示」を一覧に出す。
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let workPath = '/example/unset';
    const sessions = () => [
      { id: 'ws-1', title: 'ワークスペースの会話 1', cwd: '/example/Workspace', agent: 'claude', updated: '2026-12-06T10:00:00' },
      { id: 'ws-2', title: 'ワークスペースの会話 2', cwd: '/example/Workspace', agent: 'claude', updated: '2026-12-06T09:00:00' },
      { id: 'misc-1', title: '大枠の会話', cwd: workPath, agent: 'claude', updated: '2026-12-06T08:00:00' },
    ];
    await page.addInitScript(() => {
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: 'ws-1', agent: 'claude' }]));
      if (!localStorage.getItem('focus-proj')) localStorage.setItem('focus-proj', JSON.stringify(['misc']));
    });
    const agents = [{ id: 'claude', label: 'Claude Code', ok: true, models: [['', '既定']], modes: [['safe', '編集だけ']] }];
    await page.route(url => url.pathname === '/api/chat', route => {
      const q = new URL(route.request().url()).searchParams;
      if (q.has('job')) return route.fulfill({ json: { events: [], next: 0, done: false } });
      if (q.has('session')) return route.fulfill({ json: { history: [{ role: 'assistant', text: `履歴 ${q.get('session')}` }] } });
      if (q.has('bot_requests')) return route.fulfill({ json: { sessions: {} } });
      return route.fulfill({ json: { sessions: sessions(), running: [], agents, cli: true } });
    });
    await page.route(url => url.pathname === '/api/chat/stream', route => route.fulfill({
      contentType: 'text/event-stream', body: 'data: {"events":[],"next":0,"done":false}\n\n',
    }));
    await page.goto(origin + '/#/chat', { timeout: 30000 });
    workPath = await page.evaluate(() => D.folders.find(f => f.project === 'misc').path);
    await page.reload();

    const list = page.locator('.chat-side-list');
    const ids = () => list.locator('[data-chat-open]').evaluateAll(rows => rows.map(row => row.dataset.chatOpen));
    await list.locator('[data-chat-open="misc-1"]').waitFor();
    // 絞り込み中: 大枠の会話と、開いている会話（ws-1）は出す。ほかのワークスペースの会話は隠し、その数を知らせる
    assert.deepEqual((await ids()).sort(), ['misc-1', 'ws-1']);
    const note = list.locator('.chat-proj-note');
    assert.match(await note.innerText(), /1件の会話を隠しています/);
    assert.equal(await list.getByText('まだ会話はありません').count(), 0);
    await note.getByRole('button', { name: 'すべて表示' }).click();
    await list.locator('[data-chat-open="ws-2"]').waitFor();
    assert.deepEqual((await ids()).sort(), ['misc-1', 'ws-1', 'ws-2']);
    assert.equal(await list.locator('.chat-proj-note').count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem('focus-proj')), '[]');
    const toolbar = page.locator('#filters');
    const trigger = toolbar.locator('[data-chat-pick]');
    const nameWidth = () => trigger.locator('b').evaluate(el => el.getBoundingClientRect().width);
    assert.ok(await nameWidth() <= 1, 'the folder alone while nothing is selected');
    assert.equal(await trigger.getAttribute('aria-label'), 'プロジェクト');
    await trigger.press('Enter');
    const misc = toolbar.locator('[data-proj="misc"]');
    await misc.press('Enter');
    assert.equal(await misc.getAttribute('aria-selected'), 'true');
    assert.ok(await nameWidth() > 20, 'the name of the selected project');
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
    await misc.press('Escape');
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
    await note.waitFor();

    await page.goto(origin + '/#/docs');
    assert.equal(await page.evaluate(() => state.proj.has('misc')), true);
    await page.goto(origin + '/#/chat');
    await note.waitFor();
    assert.deepEqual((await ids()).sort(), ['misc-1', 'ws-1']);
    await page.setViewportSize({ width: 390, height: 844 });
    await trigger.press('Enter');
    const bounds = await toolbar.getByRole('listbox').boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 391, 'Project menu fits the viewport');
    await misc.press('Escape');
    await toolbar.locator('.project-filter-clear').click();
    assert.equal(await page.evaluate(() => localStorage.getItem('focus-proj')), '[]');
    await page.setViewportSize({ width: 1280, height: 900 });
    await list.locator('[data-chat-open="ws-2"]').waitFor();
    assert.deepEqual(errors, []);
    console.log('ok chat-list-project-filter');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
