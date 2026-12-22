// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// AI の返事の ```delegate が依頼カードになり、［依頼する］を押したときだけ新しいチャットへの依頼を送る。
// 「別の相手に頼む」でも、チャットから新しいチャット（AI ごと）を選べる。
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
    const sid = 'delegate-fixture';
    await page.addInitScript(sid => {
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: sid, agent: 'claude' }]));
    }, sid);
    const sent = [];
    let rows = [];
    const child = { id: 'child', cwd: '/example/DayShirube', agent: 'codex', title: '毎日のトレンドの画面案を作る', parent: sid, updated: '2026-12-01T10:04:00' };
    const quickChild = { ...child, id: 'quick-child', title: '短い依頼' };
    const events = [];
    let finished = false;
    const agents = [
      { id: 'claude', label: 'Claude Code', ok: true, models: [['', '既定']], modes: [['safe', '編集だけ']] },
      { id: 'codex', label: 'Codex', ok: true, models: [['', '既定']], modes: [['safe', '編集だけ']] },
    ];
    await page.route(url => url.pathname === '/api/bots', route => route.fulfill({ json: { cli: false, bots: [] } }));
    await page.route(url => url.pathname === '/api/chat', route => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        if (body.action === 'suggest') return route.fulfill({ json: { text: '' } });
        sent.push(body);
        if (body.action === 'delegate') {
          rows = [{ id: 'r1', batch_id: body.request, state: 'queued', direction: 'chat-to-chat', session: sid,
                    target_name: '新しいチャット（Codex）', message: body.targets[0].message, agent: 'codex', title: body.targets[0].message,
                    batch_state: 'waiting', ask_approval: 1 }];
          return route.fulfill({ json: { requests: rows } });
        }
        if (body.action === 'cancel-bot-request') {
          rows = [];
          return route.fulfill({ json: { requests: rows } });
        }
        if (body.action === 'approve') {
          events.push({ k: 'approved', id: body.id, allow: body.allow });
          return route.fulfill({ json: { ok: true } });
        }
        return route.fulfill({ status: 500, json: { error: 'stop here' } });
      }
      const query = new URL(req.url()).searchParams;
      if (query.has('bot_requests')) return route.fulfill({ json: { sessions: Object.fromEntries(query.getAll('bot_requests').map(s => [s, s === sid ? rows : []])) } });
      if (query.has('job')) return route.fulfill({ json: { events: events.slice(Number(query.get('since'))), next: events.length, done: finished } });
      if (query.get('session') === child.id) return route.fulfill({ json: { history: [{ role: 'user', text: '説明用の絵を作ってください' }] } });
      return route.fulfill({ json: query.has('session') ? { history: [
        { role: 'user', text: '毎日のトレンドを朝にチェックしたい。画面案を Codex に頼める？' },
        { role: 'assistant', text: '見出しを一覧できる画面案を Codex に頼みます。\n\n```delegate\nto: codex\n毎日のトレンドの画面案を1枚作り、/tmp/pack/shot.png に保存してください。\n```' },
      ] } : {
        running: rows[0]?.state === 'running' ? [{ session: child.id, job: 'child-job', agent: 'codex', continuation_history: 1 }] : [],
        sessions: [...(rows.some(r => r.child_session === quickChild.id) ? [quickChild] : []),
                   ...[1, 2, 3].map(i => ({ id: 'other' + i, cwd: '/example/DayShirube', agent: 'claude', title: ['今週のタスク整理', '会議メモをまとめる', '新しい画面の相談'][i - 1] })),
                   ...(rows[0]?.child_session ? [child] : []),
                   { id: sid, cwd: '/example/DayShirube', agent: 'claude', title: '毎日のトレンドを朝にチェックする', updated: '2026-12-01T10:00:00' }],
        agents, cli: true,
      } });
    });

    // 最初のツールはストリーム、その接続が閉じた後の進捗は通常の問い合わせで返す。
    await page.route(url => url.pathname === '/api/chat/stream', route => {
      const since = Number(new URL(route.request().url()).searchParams.get('since'));
      const update = { events: events.slice(since), next: events.length, done: finished };
      return route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify(update) + '\n\n' });
    });
    await page.goto(origin + '/#/chat');
    const card = page.locator('.chat-delegate-card');
    await card.waitFor();
    await page.getByText('Codex に頼む（新しいチャット）').waitFor();
    assert.equal(await page.locator('.chat-md pre code.language-delegate').count(), 0);
    assert.equal(sent.filter(b => b.action === 'delegate').length, 0, '押す前は送らない');

    assert.equal(await page.locator('.memo-item.chat-child').count(), 0);

    // 「直してから頼む」は、新しいチャット（Codex）を選んだダイアログを開く
    await card.getByRole('button', { name: '直してから頼む' }).click();
    const dialog = page.locator('dialog.ask');
    await dialog.waitFor();
    assert.equal(await dialog.locator('select').inputValue(), 'new-chat|codex');
    assert.match(await dialog.locator('textarea').inputValue(), /shot\.png/);
    assert.ok(await dialog.locator('input[name=resume]').isChecked());
    assert.equal(await dialog.locator('option[value="new-chat|claude"]').count(), 1);
    await dialog.getByRole('button', { name: 'キャンセル' }).click();

    await card.getByRole('button', { name: '依頼する' }).click();
    await card.getByRole('button', { name: '依頼しました' }).waitFor();
    const request = sent.find(b => b.action === 'delegate');
    assert.deepEqual(request.targets, [{ kind: 'new-chat', id: 'codex', message: '毎日のトレンドの画面案を1枚作り、/tmp/pack/shot.png に保存してください。' }]);
    assert.equal(request.auto_resume, true);
    assert.match(request.request, /^[0-9a-f]{32}$/);

    const review = card.locator('[data-delegate-review]');
    assert.equal(await review.isVisible(), false);
    rows = rows.map(r => ({ ...r, resume_review: 1 }));
    await review.waitFor({ state: 'visible' });
    assert.equal(await review.textContent(), '結果が戻ると、この会話で確認まで続けます');
    rows = rows.map(r => ({ ...r, resume_review: 0 }));
    await review.waitFor({ state: 'hidden' });

    // 依頼直後は親の下で起動を待ち、ID が届いたら同じ位置から会話を開ける。
    const pending = page.locator('[data-chat-open="delegate-fixture"] + .chat-child');
    await pending.getByText('順番待ち').waitFor();
    // A queued request says what it is waiting for, and its row opens the request in the parent chat.
    rows = rows.map(r => ({ ...r, at: new Date(Date.now() - 5 * 60000).toISOString(), wait: 'slot' }));
    await pending.getByText('Codex の空き待ち · 5分前').waitFor();
    await page.locator('[data-chat-open="other1"]').click();
    await page.locator('.chat-bot-request').waitFor({ state: 'detached' });
    await pending.click();
    const queued = page.locator('.chat-bot-request[open]');
    await queued.getByText('まだ始まっていません').waitFor();
    await queued.getByText(/画面案を1枚作り/).last().waitFor();
    assert.equal(await page.locator('[data-chat-open="delegate-fixture"]').evaluate(el => el.classList.contains('cur')), true);
    if (process.argv[6]) await page.screenshot({ path: process.argv[6] });
    // Cancelling removes the waiting row and makes the card sendable again.
    const requestId = rows[0].id;
    await queued.getByRole('button', { name: '依頼を取り消す' }).click();
    const confirm = page.locator('dialog.ask');
    await confirm.getByText('この依頼を取り消しますか？').waitFor();
    if (process.argv[7]) await page.screenshot({ path: process.argv[7] });
    await confirm.getByRole('button', { name: 'キャンセル' }).click();
    assert.equal(sent.some(b => b.action === 'cancel-bot-request'), false);
    await queued.getByRole('button', { name: '依頼を取り消す' }).click();
    await confirm.getByRole('button', { name: '依頼を取り消す' }).click();
    await pending.waitFor({ state: 'detached' });
    await page.locator('.chat-bot-request').waitFor({ state: 'detached' });
    assert.deepEqual(sent.find(b => b.action === 'cancel-bot-request'), { action: 'cancel-bot-request', request: requestId, session: sid });
    assert.equal(await card.getByRole('button', { name: '直してから頼む' }).isDisabled(), false);
    await card.getByRole('button', { name: '依頼する' }).click();
    await card.getByRole('button', { name: '依頼しました' }).waitFor();
    await pending.getByText('順番待ち').waitFor();
    const input = page.locator('.chat-input').first();
    await input.fill('あとで送る文章');
    const panel = page.locator('.chat-bot-request').first();
    const summary = panel.locator(':scope > summary');
    await summary.click();
    rows = rows.map(r => ({ ...r, state: 'running', child_session: child.id }));
    events.push({ k: 'tool', name: 'Read', text: 'pack-ui.css' });
    const linked = page.locator('[data-chat-open="delegate-fixture"] + [data-chat-open="child"]');
    await linked.waitFor();
    await summary.getByText(/ファイルを読んでいます.*pack-ui\.css/).waitFor();
    assert.equal(await panel.evaluate(el => el.open), true);
    assert.equal(await input.inputValue(), 'あとで送る文章');
    assert.equal(await summary.evaluate(el => getComputedStyle(el).listStyleType), 'none');
    await panel.getByRole('button', { name: '閉じる', exact: true }).click();
    assert.equal(await panel.evaluate(el => el.open), false);
    assert.equal(await summary.evaluate(el => el === document.activeElement), true);
    await summary.press('Enter');
    assert.equal(await panel.evaluate(el => el.open), true);
    await summary.press('Enter');
    assert.equal(await panel.evaluate(el => el.open), false);
    events.push({ k: 'text', id: 'step', text: '画面案の見出しと配色を確認しています。' });
    await summary.getByText(/配色を確認しています/).waitFor();
    assert.equal(await card.getByRole('button', { name: '依頼しました' }).isDisabled(), true);
    await linked.click();
    await page.locator('.chat-log').getByText('説明用の絵を作ってください').waitFor();
    await page.locator('[data-chat-open="delegate-fixture"]').click();
    events.push({ k: 'approve', id: 'child-approval', name: 'Bash', text: 'node …', has_command: true });
    await page.reload();
    await page.getByRole('button', { name: '依頼しました' }).waitFor();
    await linked.waitFor();
    await summary.getByText('許可待ち', { exact: true }).waitFor();
    if (!await panel.evaluate(el => el.open)) await summary.click();
    const approval = panel.locator('.chat-approve');
    await approval.waitFor();
    if (process.argv[5]) await panel.screenshot({ path: process.argv[5] });
    await approval.getByRole('button', { name: '許可', exact: true }).click();
    assert.deepEqual(sent.find(b => b.action === 'approve'), {
      action: 'approve', job: 'child-job', id: 'child-approval', allow: true,
    });
    await approval.waitFor({ state: 'detached' });
    events.push({ k: 'approve', id: 'child-second-approval', name: 'Bash', text: 'git …' });
    await approval.getByRole('button', { name: '拒否', exact: true }).click();
    assert.deepEqual(sent.filter(b => b.action === 'approve').at(-1), {
      action: 'approve', job: 'child-job', id: 'child-second-approval', allow: false,
    });
    await approval.waitFor({ state: 'detached' });

    // 結果を受けて元の会話が自動で続いたら、依頼カードは消える
    finished = true;
    events.push({ k: 'done', ok: true });
    rows = rows.map(r => ({ ...r, state: 'done', batch_state: 'done', result: '作りました' }));
    await page.locator('.chat-bot-request').waitFor({ state: 'detached', timeout: 15000 });
    await page.getByRole('button', { name: '依頼しました' }).waitFor();
    // A request from another window can finish before this window first polls it.
    rows = [...rows, { id: 'r2', state: 'done', direction: 'chat-to-chat', session: sid,
                      child_session: quickChild.id, title: quickChild.title, message: '短い依頼です',
                      continuation: 'manual', result: '完了しました' }];
    await page.locator('.chat-bot-request').getByText(quickChild.title, { exact: true }).waitFor();
    await page.locator('.chat-child[data-chat-open="quick-child"]').waitFor();
    assert.deepEqual(errors, []);
    console.log('ok chat-delegate-card');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
