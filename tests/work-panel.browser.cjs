// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// The right edge panel: opens after a rest on the edge, lists running work, stops it with two presses.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const shots = process.argv[5];
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', colorScheme: process.env.SHOT_SCHEME || 'light' });
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.stack));
    const now = Date.now() / 1000;
    let work = {
      active: [
        { kind: 'chat', id: 'one', session: 's1', title: '帳簿の点検', agent: 'claude', phase: 'tool', tool: 'Read', started: now - 190, ended: null },
        { kind: 'chat', id: 'two', session: 's2', title: 'とても長い名前の会話で一行に収まらないものを確かめるための題名', agent: 'claude', phase: 'approval', tool: null, started: now - 20, ended: null },
        { kind: 'bot', id: 'morning', title: '朝のまとめ', started: now - 5 },
      ],
      recent: [
        { kind: 'chat', id: 'three', session: 's3', title: '週報を作る', agent: 'claude', started: now - 900, ended: now - 700 },
        { kind: 'chat', id: 'four', session: 's4', title: '資料を直す', agent: 'claude', started: now - 1900, ended: now - 1700, interrupted: true,
          did: { tasks: ['PROJ-1', 'PROJ-2', 'PROJ-3'], decisions: 1, allowed: 4 } },
      ],
      operations: [
        { op: 'a', at: now - 60, kind: 'status', id: 'PROJ-1', title: '見積書を送る', changes: [{ key: 'status', from: 'doing', to: 'done' }], undone: false },
        { op: 'b', at: now - 120, kind: 'update', id: 'PROJ-2', title: '定例の資料を作る', changes: [{ key: 'due', from: '2026-12-22', to: '2026-12-24' }, { key: 'priority', from: 'mid', to: 'high' }], undone: false, by: 'ai', session: 's3', chat: '期限の見直し' },
        { op: 'c', at: now - 180, kind: 'daily', date: '2026-12-22', count: 0, undone: false, by: 'ai', session: '', chat: '' },
        ...[1, 2, 3, 4].map(n => ({ op: 'o' + n, at: now - 86400 * n, kind: 'add', id: 'PROJ-' + (n + 10), title: '前のタスク ' + n, count: 1, undone: false })),
      ],
    };
    const sent = [];
    let fail = false;
    await page.addInitScript(() => localStorage.setItem('focus-tour-off', '1'));
    const stoppedBots = [];
    await page.route('**/api/bots', route => { if (route.request().method() === 'POST') stoppedBots.push(route.request().postDataJSON()); return route.fulfill({ json: { bots: [], runs: [] } }); });
    const switched = [];
    let refuse = false;
    await page.route('**/api/work', async route => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        switched.push(body);
        if (refuse) return route.fulfill({ status: 400, json: { error: 'そのあとに同じところが変わっているので、戻せません' } });
        const undone = body.action === 'undo';
        work = { ...work, operations: work.operations.map(o => o.op === body.id ? { ...o, undone } : o) };
        return route.fulfill({ json: { result: { id: body.id, undone }, data: await page.evaluate(() => D) } });
      }
      return answer(route);
    });
    const answer = route => (fail ? route.fulfill({ status: 500, json: { error: 'x' } }) : route.fulfill({ json: { at: now, ...work } }));
    await page.route(url => url.pathname === '/api/chat', route => {
      if (new URL(route.request().url()).searchParams.has('session')) return route.fulfill({ json: { history: [{ role: 'user', text: '進めて' }] } });
      if (route.request().method() !== 'POST') return route.fulfill({ json: { sessions: [], running: [], agents: [{ id: 'claude', label: 'Claude', ok: true, models: [['', '既定']], modes: [['safe', '許可']] }], cli: true } });
      const body = route.request().postDataJSON();
      if (body.action === 'stop') { sent.push(body); work = { ...work, active: work.active.filter(r => r.id !== body.job) }; }
      return route.fulfill({ json: { ok: true } });
    });

    await page.goto(origin + '/#/today', { waitUntil: 'commit' });
    await page.locator('#workDock.busy.wait').waitFor({ state: 'attached' });
    const panel = page.locator('#workPanel');
    const isOpen = () => panel.evaluate(el => el.classList.contains('open'));
    if (shots) await page.screenshot({ path: shots + '/work-closed.png' });

    // Passing over the edge, or dragging onto it, does not open the panel. Resting on it does.
    await page.mouse.move(1278, 300); await page.mouse.move(1100, 300);
    await page.waitForTimeout(350);
    assert.equal(await isOpen(), false);
    await page.mouse.move(1000, 300); await page.mouse.down(); await page.mouse.move(1278, 310);
    await page.waitForTimeout(350);
    assert.equal(await isOpen(), false);
    await page.mouse.move(1000, 300); await page.mouse.up();
    await page.mouse.move(1278, 320);
    await page.locator('#workPanel.open').waitFor();

    const row = title => panel.locator('.work-row').filter({ hasText: title });
    assert.match(await row('帳簿の点検').innerText(), /ファイルを読んでいます….*3分\d\d秒/s);
    assert.match(await row('とても長い').innerText(), /許可待ち/);
    assert.match(await row('資料を直す').innerText(), /途中で終了/);
    const wide = await panel.evaluate(el => el.querySelector('.work-body').scrollWidth - el.querySelector('.work-body').clientWidth);
    assert.ok(wide <= 0, `content is ${wide}px too wide`);
    if (shots) await page.screenshot({ path: shots + '/work-open.png' });

    // The first press only asks; the second one stops the conversation, once.
    await row('帳簿の点検').getByRole('button', { name: '止める' }).click();
    assert.deepEqual(sent, []);
    await page.waitForTimeout(1200);   // the clock keeps running while it asks
    await row('帳簿の点検').getByRole('button', { name: '止める？' }).click();
    await row('帳簿の点検').waitFor({ state: 'detached' });
    assert.deepEqual(sent, [{ action: 'stop', job: 'one' }]);

    // A scheduled AI stops the same way.
    await row('朝のまとめ').getByRole('button', { name: '止める' }).click();
    await row('朝のまとめ').getByRole('button', { name: '止める？' }).click();
    await row('朝のまとめ').getByText('止めています…').waitFor();
    assert.deepEqual(stoppedBots, [{ action: 'stop', bot: 'morning' }]);
    assert.equal(await row('朝のまとめ').getByRole('button', { name: /止める/ }).count(), 0);

    // Changes made on the screen: a few at first, taken back one at a time while editing is on.
    assert.match(await row('見積書を送る').innerText(), /進行中 → 完了 · PROJ-1/);
    assert.match(await row('定例の資料').innerText(), /期限 12\/22 → 12\/24・優先度 中 → 高/);
    assert.match(await row('12/22 の計画').innerText(), /時間割を変更.*AI が操作/s);
    // Changes the AI pressed for are marked; the mark opens the conversation when it is known.
    assert.doesNotMatch(await row('見積書を送る').innerText(), /AI が操作/);
    assert.match(await row('定例の資料').locator('button.work-by').innerText(), /AI が操作 · 期限の見直し/);
    assert.equal(await row('12/22 の計画').locator('button.work-by').count(), 0);
    assert.match(await row('資料を直す').innerText(), /タスク 3件に記録 · 決定 1件 · 許可 4件/);
    assert.equal(await panel.locator('.work-row.op').count(), 5);
    await panel.getByRole('button', { name: 'ほか 2件' }).click();
    assert.equal(await panel.locator('.work-row.op').count(), 7);
    const undo = title => row(title).getByRole('button', { name: '元に戻す' });
    await undo('見積書を送る').click();
    assert.deepEqual(switched, []);
    await page.getByText('編集モードがオフです').waitFor();
    await page.evaluate(() => localStorage.setItem('focus-edit', 'on'));
    await page.reload({ waitUntil: 'commit' });
    await page.locator('#workDock.busy').waitFor({ state: 'attached' });
    await page.mouse.move(900, 300); await page.mouse.move(1278, 300);
    await undo('見積書を送る').dblclick();
    await row('見積書を送る').getByText('戻しました').waitFor();
    assert.deepEqual(switched, [{ action: 'undo', id: 'a' }]);
    if (shots) await page.screenshot({ path: shots + '/work-undone.png' });
    await page.waitForTimeout(800);
    await row('見積書を送る').getByRole('button', { name: 'やり直す' }).click();
    await undo('見積書を送る').waitFor();
    assert.deepEqual(switched[1], { action: 'redo', id: 'a' });
    refuse = true;
    await page.waitForTimeout(800);
    await undo('定例の資料').click();
    await page.getByText('そのあとに同じところが変わっているので、戻せません').waitFor();
    assert.equal(await undo('定例の資料').isEnabled(), true);

    // A failed read keeps the rows. Esc closes, and leaving with the pointer closes too.
    fail = true;
    await page.evaluate(() => workPanel.load());
    assert.equal(await row('朝のまとめ').count(), 1);
    fail = false;
    await page.keyboard.press('Escape');
    assert.equal(await isOpen(), false);
    await page.mouse.move(900, 300); await page.mouse.move(1278, 300);
    await page.locator('#workPanel.open').waitFor();
    await page.mouse.move(600, 300);
    await page.waitForFunction(() => !document.querySelector('#workPanel').classList.contains('open'));

    // Keyboard focus opens it like the other edges.
    await page.evaluate(() => document.querySelector('#workPanel .work-all').focus());
    await page.keyboard.press('Shift+Tab');
    await page.locator('#workPanel.open').waitFor();
    await page.keyboard.press('Escape');

    // Pressing a row opens the conversation.
    await page.mouse.move(900, 300); await page.mouse.move(1278, 300);
    await row('週報を作る').locator('.work-open').click();
    await page.waitForFunction(() => location.hash.startsWith('#/chat'));
    assert.equal(await isOpen(), false);

    await page.evaluate(() => { location.hash = '#/today'; });
    await page.mouse.move(900, 300); await page.mouse.move(1278, 300);
    await row('定例の資料').locator('.work-by').click();
    await page.waitForFunction(() => location.hash.startsWith('#/chat'));
    assert.equal(await isOpen(), false);

    // Nothing running: no mark, and a short line instead of a list.
    work = { active: [], recent: [] };
    await page.evaluate(() => workPanel.load());
    await page.waitForFunction(() => !document.querySelector('#workDock').classList.contains('busy'));
    await page.mouse.move(900, 300); await page.mouse.move(1278, 300);
    await panel.getByText('いまはありません').waitFor();
    if (shots) await page.screenshot({ path: shots + '/work-empty.png' });

    // Narrow windows have no edges.
    await page.setViewportSize({ width: 800, height: 800 });
    assert.equal(await page.locator('#workDock').isVisible(), false);
    assert.deepEqual(errors, []);
    console.log('work-panel: ok');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
