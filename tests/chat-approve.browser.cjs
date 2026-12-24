// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// 許可の問い合わせ（イベント approve）が承認カードになり、［許可］で答えを送ると「許可しました」に変わる。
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
    const sid = 'approve-fixture', job = 'job-approve';
    const failedSid = 'failed-fixture';
    await page.addInitScript(() => {
      if (!localStorage.getItem('focus-chat-panes')) {
        localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: 'other-chat', agent: 'claude' }]));
      }
    });
    const sent = [];
    let answered = null;
    let expired = false;
    let finished = false;
    const summary = 'パックの設定とアイコンを点検します。';
    const ask = { k: 'approve', id: 'r1', name: 'Bash', text: 'tasks.py pack … （/workspace/example）', summary, can_remember: true, has_command: true, note: 'パックを公開する前に、壊れていないか確かめます' };
    const command = 'python3 tools/tasks.py pack check "' + 'long-path-'.repeat(18) + '<end>"';
    const readNotices = new Set();
    await page.route('**/api/notify-history', route => {
      const body = route.request().postDataJSON();
      if (body?.action === 'read') body.ids.forEach(id => readNotices.add(id));
      const items = [
        ...(!expired ? [{ id: 'waiting', kind: 'chat-approval', title: '承認', link: sid }] : []),
        { id: 'failed', kind: 'chat-failed', title: '週報を作る', link: failedSid },
        { id: 'no-session', kind: 'chat-failed', title: '資料を確認する', link: '' },
      ].map(item => ({ ...item, created: Date.now() / 1000, seen: readNotices.has(item.id) ? 1 : 0 }));
      return route.fulfill({ json: { items, unread: items.filter(item => !item.seen).length, through: 3 } });
    });
    await page.route(url => url.pathname === '/api/chat', route => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        if (body.action === 'suggest') return route.fulfill({ json: { text: '' } });
        if (body.action === 'approval-command') {
          assert.deepEqual(body, { action: 'approval-command', job, id: 'r1' });
          sent.push(body);
          return route.fulfill({ json: { command, cwd: '/workspace/example' } });
        }
        sent.push(body);
        if (body.action === 'approve') answered = body;
        return route.fulfill({ json: { ok: true } });
      }
      const query = new URL(req.url()).searchParams;
      if (query.has('job')) {
        const since = +query.get('since');
        const edits = Array.from({ length: 9 }, (_, i) => ({ k: 'tool', name: 'Edit', path: `/workspace/note-${i + 1}.md` }));
        const events = [{ k: 'init', session: sid, agent: 'codex' }, ...edits, ask, { ...ask, id: 'r2', text: 'other-tool …', summary: undefined, note: undefined, can_remember: false }, { k: 'tool', name: 'Bash', text: 'python3 -m unittest', say: 'テストを実行します' }];
        if (answered !== null) events.push({ k: 'approved', id: 'r1', allow: answered.allow, remembered: answered.remember });
        if (expired) events.push(
          { k: 'approved', id: 'r2', allow: false, expired: true },
          { k: 'phase', s: 'tool', name: 'Bash' },
        );
        if (finished) events.push({ k: 'done', ok: true, ms: 1000 });
        return route.fulfill({ json: { events: events.slice(since), next: events.length, done: finished, session: sid } });
      }
      const history = query.get('session') === sid ? [
        ...Array.from({ length: 80 }, (_, i) => ({ role: 'tool', name: 'Read', text: `確認済みの資料 ${i + 1}` })),
        { role: 'user', text: '確認用コマンドを実行して' },
      ] : query.get('session') === failedSid ? [{ role: 'user', text: '今週の週報を作って' }] : [];
      return route.fulfill({ json: query.has('session') ? { history } : {
        sessions: [{ id: sid, cwd: '/tmp', agent: 'codex', title: '承認' },
                   { id: failedSid, cwd: '/tmp/weekly', agent: 'codex', title: '週報を作る' },
                   { id: 'other-chat', cwd: '/tmp', agent: 'claude', title: '別の会話' }],
        running: finished ? [] : [{ job, session: sid, started: new Date().toISOString(), agent: 'codex' }],
        agents: [
          { id: 'claude', label: 'Claude', ok: true, models: [['', '既定']], modes: [['safe', '許可']] },
          { id: 'codex', label: 'Codex', ok: true, models: [['', '既定']],
            modes: [['safe', '許可: 範囲外の操作は確認'], ['auto', '許可: ネットも可（範囲外は確認）']] },
        ],
        cli: true,
      } });
    });

    await page.route(url => url.pathname === '/api/chat/stream', route => route.fulfill({
      contentType: 'text/event-stream', body: '',
    }));
    await page.goto(origin + '/#/today', { waitUntil: 'commit' });
    const notices = page.getByRole('dialog', { name: '通知履歴', exact: true });
    await page.getByRole('button', { name: '通知（未読 3 件）', exact: true }).waitFor();
    await page.mouse.move(640, 2);
    await page.locator('#notifyBtn').click();
    await notices.getByRole('button', { name: /AI の許可待ち.*承認/ }).click();
    await notices.waitFor({ state: 'detached' });
    const card = page.locator('.chat-approve.open[data-approve-id="r1"]');
    const row = page.locator(`[data-chat-open="${sid}"]`);
    const folder = page.locator('[data-chat-fold="/tmp"]');
    const count = folder.getByRole('button', { name: /許可待ち 1件/ });
    await card.waitFor();
    const log = page.locator('.chat-log');
    assert.equal(await log.locator('.chat-files').evaluate(el => el.open), false);
    await page.waitForFunction(() => {
      const log = document.querySelector('.chat-log').getBoundingClientRect();
      const card = document.querySelector('.chat-approve.open').getBoundingClientRect();
      return card.top >= log.top && card.bottom <= log.bottom;
    });
    await row.getByText('許可待ち', { exact: true }).waitFor();
    await row.locator('.chat-approval-mark').waitFor();
    assert.equal(await row.locator('.chat-spin').count(), 0);
    assert.equal(await card.locator('.chat-approve-tool').textContent(), 'ターミナル操作');
    assert.equal(await card.locator('.chat-approve-text').textContent(), ask.text);
    await card.getByText(summary, { exact: true }).waitFor();
    const otherCard = page.locator('[data-approve-id="r2"]');
    await otherCard.getByText('other-tool …', { exact: true }).waitFor();
    await otherCard.getByText('この操作の内容は、コマンドからは自動で判定できません。', { exact: true }).waitFor();
    assert.deepEqual(await card.locator('.approve-say > *').allTextContents(), ['AI の説明', ask.note]);
    // The files and destinations found in the command, with the ones to look at first.
    await page.evaluate(job => {
      const box = document.createElement('div');
      box.id = 'facts-card';
      box.style.cssText = 'position:fixed;top:0;left:0;width:560px;z-index:9999';
      box.innerHTML = chatApproveHtml({ job, id: 'facts', agent_label: 'Claude Code', name: 'Bash', text: 'cd …', note: 'サイトを公開し、古い版を片付ける', hasCommand: true,
        unsandboxed: true, outside: ['Web'], effects: ['外部へ送信・公開する操作が含まれています。'], facts: [
          { k: 'send', strong: true, items: [{ s: 'GitHub などへ push（{0}）', a: ['origin main'] }] },
          { k: 'run', items: [{ t: 'tools/site.py', d: 'サイトを <dist> に組み立てる' }], more: 2 }] });
      document.body.append(box);
    }, job);
    const factsCard = page.locator('#facts-card .chat-approve.open');
    assert.deepEqual(await factsCard.locator('.approve-facts li').allTextContents(),
      ['外に送信GitHub などへ push（origin main）', '実行tools/site.pyサイトを <dist> に組み立てるほか2件']);
    assert.equal(await factsCard.locator('li.strong').count(), 1);
    assert.equal(await factsCard.locator('.chat-approve-text, .chat-approve-summary').count(), 0);
    assert.equal(await factsCard.locator('.approve-why').textContent(),
      '確認する理由：外の文章（Web 検索など）を読んだ会話で、書き込み先や通信先の制限の外で動かすため');
    assert.equal(await factsCard.locator('dist').count(), 0);   // shown as text
    if (process.argv[7]) await factsCard.screenshot({ path: process.argv[7] });
    await page.evaluate(() => document.getElementById('facts-card').remove());
    // A sandboxed command asking for a new host. Rendered apart so the live chat does not scroll.
    await page.evaluate(job => {
      const box = document.createElement('div');
      box.id = 'net-card';
      box.style.cssText = 'position:fixed;top:0;left:0;width:560px;z-index:9999';
      box.innerHTML = chatApproveHtml({ job, id: 'net', name: 'SandboxNetworkAccess', text: 'registry.example.com', summary: 'コマンドが、まだ許可していない接続先と通信しようとしています。' });
      document.body.append(box);
    }, job);
    const netCard = page.locator('#net-card .chat-approve.open');
    assert.equal(await netCard.locator('.chat-approve-tool').textContent(), 'インターネット接続');
    assert.equal(await netCard.locator('.approve-details .approve-item').textContent(), 'registry.example.com');
    await netCard.getByText('コマンドが、まだ許可していない接続先と通信しようとしています。', { exact: true }).waitFor();
    if (process.argv[6]) await netCard.screenshot({ path: process.argv[6] });
    await page.evaluate(() => document.getElementById('net-card').remove());
    await page.evaluate(job => {
      const box = document.createElement('div');
      box.id = 'more-cards';
      box.style.cssText = 'position:fixed;top:0;left:0;width:350px;z-index:9999';
      box.innerHTML = chatApproveHtml({ job, id: 'field', name: 'Web', agent_label: 'Codex',
        web: { op: 'web-fill', url: 'https://example.org', target: '<input> · Search', value: '<img src=x>' } })
        + botApproveHtml({ open: true, name: 'Network', agent_label: 'Codex', text: 'example.org', id: 'net' });
      document.body.append(box);
    }, job);
    const more = page.locator('#more-cards');
    assert.equal(await more.locator('img,input').count(), 0);
    assert.equal(await more.locator('.approve-agent').count(), 2);
    await more.getByText('入力を許可', { exact: true }).waitFor();
    await more.getByText('入力した時点でサイトに送られることがあります。').waitFor();
    await more.getByText('example.org', { exact: true }).waitFor();
    assert.equal(await more.evaluate(el => el.scrollWidth > el.clientWidth), false);
    await more.evaluate(el => el.remove());
    const gaps = await page.evaluate(() => {
      const missing = [];
      const labels = [...WEB_APPROVALS.values()].flat().concat([...APPROVAL_ACTIONS.values()],
        ['対象', '接続先', '入力欄', '操作項目', '入力内容', 'AI に渡す情報', 'ページの本文と操作項目', '許可の範囲',
         '今回の依頼中は同じサイトを再度読めます。開く・入力・強調は毎回確認します。',
         'ログイン状態や個人情報が含まれる場合があります。', '入力した時点でサイトに送られることがあります。',
         'AI は押しません。', '操作の詳細を確認できません。', '許可はこの操作の1回限りです。']);
      for (const lang of Object.keys(UI_LANGUAGES)) {
        if (lang === 'ja') continue;
        setUiLanguage(lang);
        for (const label of labels) if (!uiMessage(label)) missing.push([lang, label]);
      }
      setUiLanguage('ja');
      return missing;
    });
    assert.deepEqual(gaps, []);
    // A shell row reads as a sentence; the command opens from it.
    const groups = log.locator('.chat-tools');
    const sayRow = log.locator('.cmd-say');
    await sayRow.waitFor({ state: 'attached' });
    assert.equal(await sayRow.locator('summary').textContent(), 'テストを実行します');
    assert.equal(await sayRow.locator('code').isVisible(), false);
    assert.ok(await groups.count() >= 1);
    assert.deepEqual(await card.getByRole('button').allTextContents(), ['コマンド全文', '拒否', '次回も許可', '許可']);
    // Exercise a narrow split pane without shifting the live chat's scroll position.
    assert.ok(await card.evaluate(el => {
      const copy = el.cloneNode(true);
      copy.style.cssText = 'position:fixed;visibility:hidden;width:280px;--fs:1.22';
      document.body.append(copy);
      const fits = [copy, ...copy.querySelectorAll('button, code')].every(node => node.scrollWidth <= node.clientWidth);
      copy.remove();
      return fits;
    }), 'Approval details and actions should fit in a narrow pane with large text');
    if (process.argv[5]) await card.screenshot({ path: process.argv[5] });
    assert.doesNotMatch(await row.textContent(), /Bash|python3/);
    await page.getByRole('button', { name: '別の会話', exact: false }).click();
    await card.waitFor({ state: 'detached' });
    await row.getByText('許可待ち', { exact: true }).waitFor();
    await row.click();
    await card.waitFor();
    await folder.click();
    await count.waitFor();
    assert.equal(await row.count(), 0);
    await page.reload({ waitUntil: 'commit' });
    await card.waitFor();
    await count.waitFor();
    const tools = log.locator('.chat-tools').first();
    await tools.locator('summary').click();
    await card.scrollIntoViewIfNeeded();
    const fullCommand = card.getByRole('button', { name: 'コマンド全文', exact: true });
    const height = await card.evaluate(el => el.offsetHeight);
    const scrollTop = await log.evaluate(el => el.scrollTop);
    assert.equal(sent.filter(b => b.action === 'approval-command').length, 0);
    await fullCommand.press('Enter');
    const commandDialog = page.getByRole('dialog', { name: 'コマンド全文', exact: true });
    await commandDialog.getByText('実行フォルダ: /workspace/example', { exact: true }).waitFor();
    assert.equal(await commandDialog.locator('pre').textContent(), command);
    assert.ok(await commandDialog.locator('pre').evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(await card.evaluate(el => el.offsetHeight), height);
    assert.equal(await log.evaluate(el => el.scrollTop), scrollTop);
    await page.keyboard.press('Escape');
    await commandDialog.waitFor({ state: 'detached' });
    assert.ok(await fullCommand.evaluate(el => el === document.activeElement));
    const beforeApproval = await log.evaluate(el => el.scrollTop);
    assert.ok(beforeApproval > 1000);
    await card.getByRole('button', { name: '次回も許可', exact: true }).click();
    await page.locator('.chat-approve.done.ok').waitFor();
    await page.getByText('許可を記憶しました', { exact: true }).waitFor();
    const { top, max } = await log.evaluate(el => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }));
    assert.ok(Math.abs(Math.min(beforeApproval, max) - top) < 100, `許可を答えても上へ飛ばない: ${beforeApproval} → ${top}`);
    assert.equal(await tools.evaluate(el => el.open), true, '許可を答えても、開いていたツールの履歴を保つ');
    await count.waitFor();
    expired = true;
    await page.locator('.chat-approve-state', { hasText: '時間切れのため拒否しました' }).waitFor();
    await count.waitFor({ state: 'detached' });
    assert.ok(await log.evaluate(el => el.scrollTop) > 1000, '最後の許可待ちが解消したときも表示位置を保つ');
    await folder.getByRole('button', { name: /応答中 1件、許可待ち 0件/ }).waitFor();
    await folder.click();
    await row.getByText(/ターミナルで作業中/).waitFor();
    await row.locator('.chat-spin').waitFor();
    finished = true;
    await row.locator('.chat-spin').waitFor({ state: 'detached' });
    assert.equal(await tools.evaluate(el => el.open), true);
    assert.ok(await log.evaluate(el => el.scrollTop) > 1000, '返答が完了しても、開いている履歴と表示位置を保つ');
    assert.deepEqual(sent.filter(b => b.action === 'approve'), [{ action: 'approve', job, id: 'r1', allow: true, remember: true }]);
    assert.equal(await page.locator('[data-chat-approve]').count(), 0);

    await page.mouse.move(640, 2);
    await page.locator('#notifyBtn').click();
    assert.equal(await notices.getByText('AI の許可待ち', { exact: false }).count(), 0);
    const withoutChat = notices.getByRole('button', { name: /AI の作業失敗.*資料を確認する.*会話の作成前に失敗しました/ });
    await withoutChat.click();
    await page.getByRole('button', { name: '通知（未読 1 件）', exact: true }).waitFor({ state: 'attached' });
    await notices.getByRole('button', { name: /AI の作業失敗.*週報を作る/ }).click();
    await page.locator('.chat-log').getByText('今週の週報を作って', { exact: true }).waitFor();
    assert.deepEqual([...readNotices], ['waiting', 'no-session', 'failed']);
    const mode = page.locator('.chat-pick').filter({ has: page.locator('[data-chat-pick-opt="mode"][data-v="auto"]') });
    await mode.locator('[data-chat-pick]').click();
    await mode.getByRole('option', { name: /ネットも可（範囲外は確認）/ }).click();
    assert.match(await mode.locator('[data-chat-pick]').getAttribute('aria-label'), /ネットも可/);
    await page.route(url => url.pathname === '/api/settings', route => route.fulfill({
      json: { ai: { bridge_ai: false, agents: [] } },
    }));
    await page.goto(origin + '/#/settings?tab=ai', { waitUntil: 'commit' });
    await page.getByRole('button', { name: '記憶を消す' }).click();
    await page.getByText('承認の記憶を消しました', { exact: true }).waitFor();
    assert.deepEqual(sent.filter(b => b.action === 'forget-approvals'), [{ action: 'forget-approvals' }]);
    assert.deepEqual(errors, []);
    console.log('ok chat-approve');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
