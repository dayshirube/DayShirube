// 空の試験用ワークスペースで実行。会話と進捗には架空のデータを使い、最後にパックを外す。
// Server: tests/code-viewer-server.py --chat-agents --starter-packs
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const origin = process.argv[4];
  assert.ok(origin, '試験用のURLを指定する');
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1360, height: 940 }, reducedMotion: 'reduce' });
    const errors = [], historyReads = [], messages = [];
    page.on('pageerror', e => errors.push(e.message));
    const ids = Array.from({ length: 8 }, (_, i) => '10000000-1000-4000-8000-' + String(i + 1).padStart(12, '0'));
    const titles = ['提案書の修正を反映する', '来週の会議候補をまとめる', '見積の前提を照合する', '議事録から決定事項を整理する',
      '週報の下書きを作る', 'リリース手順を確認する', '先月の振り返り', '資料の見出しを整える'];
    const agents = { claude: 'Claude', codex: 'Codex' };
    const now = Date.now();
    const sessions = ids.map((id, i) => {
      const codex = i % 2 === 1 && i !== 5;
      return { id, title: titles[i], updated: new Date(now - i * 60000).toISOString(),
        agent: codex ? 'codex' : 'claude', model: codex ? 'GPT-6.2' : 'Sonnet', cwd: i < 3 ? '/work/提案準備' : '/work/業務改善',
        running: i === 5, parent: i === 3 ? ids[2] : null };
    });
    let runs = [0, 2, 3, 4].map((i) => ({ ...sessions[i], job: 'job' + i, started: new Date(now - (i + 1) * 65000).toISOString(),
      approvals: i === 0 ? 1 : 0, stalled: i === 4 ? 1200 : 0, phase: i === 2 ? 'tool' : i === 3 ? 'write' : 'think', tool: i === 2 ? 'Read' : '',
      request: i === 2 ? '先ほどの見積を再計算する <確認用>' : '' }));
    let finished = [], fail = false, legacy = false, catalogReads = 0, queueRows = [];
    await page.addInitScript(id => {
      // 入れたときの使い始めの案内（別の機能の試験の対象）は始めない。
      for (const k of Object.keys(sessionStorage)) if (k.startsWith('pack-welcome')) sessionStorage.removeItem(k);
      if (!sessionStorage.seeded) { localStorage.setItem('focus-chat-unread', JSON.stringify([id])); sessionStorage.seeded = '1'; }
    }, ids[1]);
    await page.route('**/api/codex/folder?*', route => route.fulfill({ json: { models: [], model: 'GPT-6.2' } }));
    await page.route('**/api/chat{,?*}', async route => {
      const req = route.request(), query = new URL(req.url()).searchParams;
      if (req.method() === 'POST') { messages.push(req.postData()); return route.fulfill({ json: {} }); }
      if (query.has('session')) { historyReads.push(query.get('session')); return route.fulfill({ json: { history: [{ role: 'assistant', text: '試験用の返事' }] } }); }
      if ([...query.keys()].length) return route.fulfill({ json: {} });
      return route.fulfill({ json: { sessions, running: [], agents: Object.entries(agents).map(([id, label]) =>
        ({ id, label, ok: true, models: [], efforts: [], modes: [] })), cli: true, limits: { at: new Date().toISOString() } } });
    });
    await page.goto(origin + '/#/packs');
    // 標準パックとして最初から有効なワークスペースでは、インストールを飛ばす。
    await page.waitForFunction(() => typeof D !== 'undefined' && D.packs?.some(p => p.id === 'ai-sessions'));
    if (!await page.evaluate(() => D.packs.find(p => p.id === 'ai-sessions').enabled)) {
      // The spotlight can also contain this button on a slide outside the viewport.
      const install = page.locator('.pk-card [data-pack-install="ai-sessions"]').filter({ visible: true }).first();
      await install.waitFor();
      assert.equal(await page.locator('#nav [data-route="ai-sessions"]').count(), 0);
      await install.click();
    }
    const nav = page.locator('#nav [data-route="ai-sessions"]');
    await nav.waitFor({ state: 'attached' });
    const api = origin + '/api/ai-sessions';
    const reservations = [];
    runs[1].can_follow = true;
    // Use the server's actual confirmation text, but intercept every reservation.
    const prompts = await page.evaluate(async () => (await api('/api/ai-sessions?review=first&brief=1')).brief.prompts);
    const codes = await page.evaluate(() => Object.keys(UI_LANGUAGES));
    assert.deepEqual(Object.keys(prompts).sort(), [...codes].sort());
    await page.route('**/api/ai-sessions/follow', route => {
      const data = route.request().postDataJSON();
      reservations.push(data);
      runs[1].follow = data.action === 'arm' ? {ticket:'once',kind:data.kind} : null;
      return route.fulfill({json:{follow:runs[1].follow}});
    });
    const request = () => page.request.get(api, { headers: { 'X-Focus': '1' } });
    const response = await request();
    assert.equal(response.status(), 200);
    assert.deepEqual((await response.json()).running, []);
    await page.route('**/api/ai-sessions?*', route => {
      if (legacy) return route.fulfill({ status: 404 });
      if (fail) return route.fulfill({ status: 503 });
      const query = new URL(route.request().url()).searchParams;
      if (query.has('catalog')) catalogReads++;
      const data = { brief:{items:[],prompts}, running: runs, finished, limit: 4, limits: { claude: 3, codex: 6 }, cursor: 'latest', queue: queueRows };
      if (query.has('catalog')) Object.assign(data, { sessions, agents });
      finished = [];
      return route.fulfill({ json: data });
    });
    await page.goto(origin + '/#/ai-sessions');
    const metric = key => page.locator(`[data-sd-filter="${key}"] strong`);
    const row = i => page.locator(`.sd-title[data-sd-open="${ids[i]}"]`);
    const expectCount = async (key, count) => page.waitForFunction(([k, n]) =>
      document.querySelector(`[data-sd-filter="${k}"] strong`)?.textContent === String(n), [key, count]);
    await expectCount('approval', 1);
    assert.deepEqual(await Promise.all(['unread', 'running', 'all'].map(k => metric(k).innerText())), ['1', '3', '8']);
    assert.equal(await page.locator('.sd-group h3').first().innerText().then(t => t.includes('承認待ち')), true);
    assert.match(await page.locator('[data-sd-agent="claude"]').innerText(), /3 \/ 3/);
    assert.match(await page.locator('[data-sd-agent="codex"]').innerText(), /1 \/ 6/);
    assert.deepEqual(historyReads, []);
    assert.deepEqual(await page.locator('.sq-blocked b').allTextContents(), ['承認待ち', '20分動きなし'], '人を待つ仕事を返事の確認より先に出す');
    assert.equal(await page.locator('.sd-flag.sd-shared').count(), 4, '同じフォルダで並行する仕事に印を付ける');
    const toolbar = page.locator('.sq-bar');
    await toolbar.getByRole('button', { name: '進行中 4件' }).waitFor();
    await toolbar.getByRole('button', { name: '新しい依頼' }).waitFor();
    const allBrief = page.locator('[data-sb-filter="all"]');
    await allBrief.click();
    const prepare = page.locator('[data-sf="prepare"]');
    await prepare.waitFor();
    assert.equal(await prepare.count(), 1);
    const labels = new Set();
    for (const lang of [...codes.filter(code => code !== 'ja'), 'ja']) {
      // renderChrome also reapplies the saved workspace language during background updates.
      await page.evaluate(language => {
        D.ui = {...D.ui, language};
        renderChrome();
      }, lang);
      await page.locator('[data-sb-filter="focus"]').click();
      await allBrief.click();
      const label = await prepare.innerText();
      labels.add(label);
      if (lang === 'en' || lang === 'ja') {
        assert.equal(label, lang === 'en' ? 'Prepare the next step' : '次の仕事を準備');
        if (process.env.SESSION_FOLLOW_SHOTS) {
          await prepare.locator('xpath=ancestor::li[1]').screenshot({path:process.env.SESSION_FOLLOW_SHOTS + '/' + lang + '-follow.png'});
        }
      }
      await prepare.click();
      const dialog = page.locator('dialog.ask-ok[open]');
      await dialog.waitFor();
      assert.equal(await page.locator('html').getAttribute('lang'), lang);
      assert.ok((await dialog.innerText()).includes(prompts[lang].prepare), lang);
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), lang);
      await dialog.locator('button[value="cancel"]').click();
    }
    assert.equal(labels.size, codes.length);
    assert.deepEqual(reservations, []);
    await prepare.click();
    await page.locator('dialog.ask-ok button[value="ok"]').click();
    await page.locator('[data-sf="cancel"]').click();
    await prepare.waitFor();
    assert.deepEqual(reservations, [
      {action:'arm',job:'job2',agent:'claude',session:ids[2],consent:true,language:'ja',kind:'prepare',message:prompts.ja.prepare},
      {action:'cancel',job:'job2',agent:'claude',session:ids[2],ticket:'once'}]);
    const secretary = page.locator('[data-sf="secretary"]');
    for (const width of [360, 620, 1360]) {
      await page.setViewportSize({width, height:940});
      assert.ok(await secretary.evaluate(el => {
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.left >= 0 && box.right <= innerWidth;
      }), '次の指示の予約ボタンが画面幅に収まる');
    }
    await secretary.click();
    const consent = page.locator('dialog.ask-ok');
    assert.match(await consent.innerText(), /判断に1回、返信に最大1回/);
    await consent.locator('button[value="cancel"]').click();
    assert.equal(reservations.length, 2);
    await secretary.click();
    await consent.locator('button[value="ok"]').click();
    await page.locator('[data-sf="cancel"]').waitFor();
    assert.equal(reservations[2].kind, 'secretary');
    assert.equal(reservations[2].message, prompts.ja.secretary);
    runs[1].follow.thinking = true;
    await page.getByText('秘書が次の指示を検討中').waitFor();
    await page.locator('[data-sf="cancel"]').click();
    await secretary.waitFor();
    assert.equal(reservations[3].action, 'cancel');
    await allBrief.click();
    await page.getByRole('button', { name: '進行中 4件' }).click();
    assert.equal(await page.locator('[data-sd-list-heading]').innerText(), '進行中の会話');
    assert.deepEqual(new Set(await page.locator('.sd-title').allTextContents()), new Set([titles[0], titles[2], titles[3], titles[4]]));
    const current = row(2).locator('xpath=ancestor::li');
    assert.match(await current.locator('.sd-request').innerText(), /先ほどの見積を再計算する <確認用>/);
    assert.match(await current.locator('.sd-activity').innerText(), /ファイルを読んでいます…[\s\S]+開始 \d{2}:\d{2}:\d{2}/);
    runs[1].phase = 'after';
    await current.getByText('結果を読んで考え中…').waitFor();
    await page.locator('[data-sd-filter="all"]').click();
    await page.getByRole('button', {name: '以前の未読の返事を確認'}).click();
    await page.locator('.sq-body').getByText('試験用の返事').waitFor();
    assert.deepEqual(historyReads, [ids[1]], '導入前の履歴は読む一件だけ取得する');
    if (process.argv[5]) await page.locator('.session-desk').screenshot({ path: process.argv[5] });
    // Coming back to the window reads the list again; there is no refresh button.
    const comeBack = () => page.evaluate(() => {
      for (const hidden of [true, false]) {
        Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
        document.dispatchEvent(new Event('visibilitychange'));
      }
    });
    const search = page.locator('[data-sd-search]');
    await search.fill('見積');
    assert.deepEqual(await page.locator('.sd-title').allTextContents(), [titles[2]]);
    await search.fill('');
    await page.locator('[data-sd-agent="codex"]').click();
    assert.deepEqual(new Set(await page.locator('.sd-title').allTextContents()), new Set(sessions.filter(s => s.agent === 'codex').map(s => s.title)));
    await page.locator('[data-sd-agent="codex"]').click();
    await page.locator('[data-sd-filter="approval"]').click();
    assert.equal(await page.locator('.sd-title').count(), 1);
    await page.locator('[data-sd-filter="all"]').click();
    const completed = runs[1];
    runs = runs.filter(r => r !== completed);
    runs[0].approvals = 0;
    finished = [completed];
    await expectCount('approval', 0);
    await expectCount('unread', 2);
    assert.equal(catalogReads, 1, '進捗だけの更新で履歴一覧を取り直さない');
    fail = true;
    await comeBack();
    await page.getByText(/一覧を更新できませんでした/).waitFor();
    assert.equal(await metric('all').innerText(), '8');
    fail = false;
    await comeBack();
    await page.waitForFunction(() => !document.querySelector('[data-sd-sync]').textContent.includes('できません'));
    const taskId = 'PROJ-123';
    // 試験用ワークスペースにはタスクが無いので、画面のタスク一覧に一件足す（データの読み直しで消えるため使う前に毎回）。
    const addTask = () => page.evaluate(id => {
      const add = () => {
        if (BY_ID[id]) return;
        const t = { id, title: '見積の前提をそろえる', status: 'todo', project: { id: 'proj', name: '提案準備', tasks: [] } };
        TASKS.push(t); BY_ID[id] = t;
      };
      add();
      window.__testTask ||= setInterval(add, 100);
    }, taskId);
    await addTask();
    sessions[0].task = sessions[2].task = taskId;
    await comeBack();
    await page.locator('.sd-row .task-id').nth(1).waitFor();
    await page.locator('.sd-taskpick [data-chat-pick]').click();
    await page.locator(`[data-sd-task-opt="${taskId}"]`).click();
    assert.deepEqual(new Set(await page.locator('.sd-title').allTextContents()), new Set([titles[0], titles[2]]));
    await page.locator('.sd-taskpick [data-chat-pick]').click();
    await page.locator('[data-sd-task-opt=""]').click();
    assert.equal(await page.locator('.sd-title').count(), 8);
    await page.setViewportSize({ width: 390, height: 820 });
    assert.equal(await page.locator('.session-desk').evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await page.setViewportSize({ width: 1360, height: 940 });
    await row(1).click();
    const panel = page.locator('[data-sc-panel]');
    await panel.locator('.chat-where-title').getByText(titles[1], {exact:true}).waitFor();
    await panel.locator('.chat-log .chat-msg.ai').getByText('試験用の返事').waitFor();
    // 作業フォルダのモデル設定を読み終えて小窓が描き直されてから、操作を続ける。
    await page.waitForFunction(id => codexChatSettings.get(new URLSearchParams({ session: id }).toString())?.settings?.model === 'GPT-6.2', ids[1], { timeout: 5000 });
    assert.ok(await panel.locator('.chat-box [data-chat-send]').isVisible());
    assert.ok(await panel.locator('.chat-box .chat-add').isVisible());
    await page.waitForFunction(() => { const { height } = document.querySelector('[data-sc-panel] .chat-main').getBoundingClientRect(); return height > 0 && height < innerHeight * 0.8; });
    assert.equal(new URL(page.url()).hash, '#/ai-sessions');
    assert.equal(await page.evaluate(id => CH.unread.has(id), ids[1]), false);
    await expectCount('unread', 1);
    const linked = [];
    await page.route('**/api/ai-sessions/task', route => { linked.push(route.request().postDataJSON()); route.fulfill({ json: { session: ids[1], task: taskId } }); });
    await addTask();
    // The sample task goes away and comes back with a data reload, which redraws the menu closed: open it again then.
    for (let i = 0; !linked.length; i++) {
      if (!await panel.locator('.sc-taskpick [role="listbox"]').isVisible()) await panel.locator('.sc-taskpick [data-chat-pick]').click();
      await panel.locator(`[data-sc-task-opt="${taskId}"]`).click({ timeout: 2000 }).catch(error => { if (i > 8) throw error; });
      for (let k = 0; k < 20 && !linked.length; k++) await page.waitForTimeout(50);
    }
    await panel.locator('.sc-taskpick .chat-pick-btn b').getByText(taskId).waitFor();
    assert.deepEqual(linked, [{ session: ids[1], task: taskId }]);
    await page.locator(`[data-sd-split][data-sd-open="${ids[0]}"]`).click();
    await page.waitForFunction(ids => CH.cur === ids[0] && CH.panes.some(p => p.cur === ids[1]), ids);
    legacy = true;
    await page.route('**/api/health', route => route.fulfill({ json: { reload: { pending: true, waiting: true }, chats: 1 } }));
    await page.locator('.sd-shortcut').click();
    await page.getByText(/サーバー切り替え待ち/).waitFor();
    assert.equal(await metric('all').innerText(), '8');
    assert.ok((await page.locator('[data-sd-agent="claude"]').innerText()).includes('実行中'));
    await page.locator('[data-sd-agent="codex"]').click();
    await page.getByRole('button', { name: 'Codexに新しい依頼' }).click();
    await panel.locator('.chat-box .chat-input').waitFor();
    assert.match(await panel.locator('.chat-ctl').innerText(), /Codex/);
    assert.equal(new URL(page.url()).hash, '#/ai-sessions');
    await panel.getByRole('textbox').fill('来週の準備を手伝って。');
    await panel.locator('[data-sc-close]').click();
    await page.getByRole('button', { name: 'Codexに新しい依頼' }).click();
    assert.equal(await panel.getByRole('textbox').inputValue(), '来週の準備を手伝って。');
    assert.deepEqual(messages, [], '一覧の操作では新しい依頼を送らない');
    legacy = false;
    // Claude の枠を埋め、新しい依頼が送信ではなく予約になることを確かめる。
    runs.push({ ...sessions[5], agent: 'claude', job: 'jobq5', started: new Date(now).toISOString(), approvals: 0, phase: 'think', tool: '' });
    const queued = [];
    await page.route('**/api/ai-sessions/queue', route => {
      const data = route.request().postDataJSON();
      queued.push(data);
      queueRows = data.action === 'add' ? [{ id: 1, agent: data.agent, title: data.title, cwd: data.cwd, created: '', error: null }] : [];
      return route.fulfill({ json: { job: null, queue: queueRows } });
    });
    await page.locator('[data-sd-agent="codex"]').click();
    await page.locator('[data-sd-agent="claude"]').click();
    await comeBack();
    await page.getByRole('button', { name: 'Claudeに新しい依頼' }).click();
    await panel.locator('.sc-full').waitFor();
    const sentBefore = messages.length;
    await panel.getByRole('textbox').fill('資料の誤字を直して。');
    await panel.getByRole('textbox').press('Enter');
    await page.locator('.sd-queued li').getByText('資料の誤字を直して。').waitFor();
    assert.equal(messages.length, sentBefore, '枠が埋まっているときはチャットに送らない');
    assert.deepEqual([queued[0].action, queued[0].agent, queued[0].chat.message, queued[0].chat.agent], ['add', 'claude', '資料の誤字を直して。', 'claude']);
    assert.equal(await panel.count(), 0, '予約したら小窓を閉じる');
    await page.getByRole('button', { name: '「資料の誤字を直して。」の予約を取り消す' }).click();
    await page.locator('.sd-queued li').waitFor({ state: 'detached' });
    assert.deepEqual(queued[1], { action: 'cancel', id: 1 });
    runs.pop();
    await comeBack();
    await page.getByRole('button', { name: 'Claudeに新しい依頼' }).click();
    await panel.locator('.chat-box .chat-input').waitFor();
    assert.equal(await panel.locator('.sc-full').count(), 0, '空きがあれば予約の案内を出さない');
    const reviews = [{job:'done-one', session:ids[1], title:titles[1], agent:'codex', can_reply:true,
      purpose:'来週の打ち合わせ日程を営業と開発で決めたい。', request:'二つに絞って。', outcome:'done',
      result:'全員が集まれるのは火曜と木曜です。\n\n![候補日の比較](/work/calendar.png)\n\n```choices\nどちらを第一候補にしますか？\n- 火曜にする\n- 木曜にする\n```'},
      {job:'done-two', session:ids[6], title:titles[6], agent:'claude', can_reply:true,
        request:'先月の振り返りをまとめて。', result:'次回は見積もりを先に集めます。', outcome:'done', cwd:'/work/業務改善',
        work:{files:[{path:'notes/retro.md', add:12, del:3}, {path:'app/main.py', add:4, del:1}], file_count:5, add:30, del:6,
          tests:[{cmd:'python3 -m unittest tests.test_main', ok:true}, {cmd:'node tests/app.browser.cjs', ok:false}]}}];
    reviews[0].kind = 'question';
    reviews[0].work = {...reviews[0].work, files:[], file_count:0, follow_reason:'日程が二つ残っています。'};
    const digest = () => ({ai:true, items:reviews.map((r) => ({
      job:r.job, session:r.session, title:r.title, agent:r.agent, state:r.kind || 'failed',
      summary:r.kind ? '火曜と木曜が候補です。' : '試験で失敗がありました。',
      conflict:r.kind ? {id:'D-001', rule:'日程表は非公開にする', line:'日程表を公開しました。'} : null
    })).concat([{job:'optional', session:ids[4], agent:'claude', state:'optional', title:'追加案', summary:'下書きが完成しました。'}])});
    const answer = () => ({count:reviews.length, head:reviews[0] || null, next:reviews[1]?.title || null, reports:reviews.length === 2 ? 2 : 0, old:reviews.length === 2 ? 2 : 0});
    await page.route('**/api/ai-sessions?*', route => route.fulfill({json:{
      sessions, agents, running:[], finished:[], limit:4, cursor:'latest', review:answer(), brief:digest(), older_unread:[]
    }}));
    const posted = [], closed = [], checks = [];
    await page.route('**/api/raw?chat=1&path=%2Fwork%2Fcalendar.png', route => route.fulfill({
      contentType:'image/png', body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=', 'base64')
    }));
    await page.route('**/api/ai-sessions/review', route => {
      const data = route.request().postDataJSON();
      if (data.action === 'inspect') {
        checks.push(data);
        return route.fulfill({json:{need:'required',point:'日程を決めてください。',rule:'D-002 会議は午前のみ'}});
      }
      if (data.action === 'close') { closed.push(data.session); return route.fulfill({json:{...answer(), read_sessions:[data.session]}}); }
      posted.push(data);
      if (posted.length === 1) return route.fulfill({status:400, json:{error:'試験用の空き枠待ち'}});
      assert.equal(data.job, reviews[0].job);
      reviews.shift();
      return route.fulfill({json:answer()});
    });
    await panel.locator('[data-sc-close]').click();
    const card = page.locator('.sd-queue');
    await page.reload({waitUntil:'domcontentloaded'});
    await card.getByText('どちらを第一候補にしますか？').waitFor();
    assert.match(await card.locator('.sq-purpose').first().innerText(), /打ち合わせ日程/);
    await card.getByText('秘書が選んだ理由').waitFor();
    await card.getByText('日程が二つ残っています。').waitFor();
    assert.equal(await card.locator('.sq-kind').innerText(), '質問');
    await card.getByRole('button', {name:'報告2件をまとめて確認'}).waitFor();
    await card.getByRole('button', {name:'前日までの2件をまとめて確認'}).waitFor();
    // 通知は見出しを押し下げず、狭い画面では見出しと操作を折り返す。
    const input = card.locator('[data-sq-message]');
    if (process.env.SESSION_FOLLOW_SHOTS) {
      for (const lang of ['en','ja']) {
        await page.evaluate(l => setUiLanguage(l), lang);
        await card.locator('.sf-draft').getByText(lang === 'en' ? 'Suggested follow-up' : '次の依頼案').waitFor();
        await card.locator('.sf-draft').screenshot({style:'#pkStart { visibility: hidden; }', path:process.env.SESSION_FOLLOW_SHOTS + '/' + lang + '-draft.png'});
      }
    }
    await input.fill('追記');
    await card.locator('[data-sf-insert]').click();
    await card.locator('[data-sf-insert]').click();
    assert.match(await input.inputValue(), /^追記\n決定 D-001/);
    assert.equal((await input.inputValue()).split('D-001').length, 2);
    assert.deepEqual(posted, []);
    await input.fill('');
    const brief = card.locator('[data-sb]');
    await brief.locator('[data-sb-filter="focus"]').click();
    assert.equal(await brief.locator('li').count(), 2);
    assert.match(await brief.innerText(), /日程表を公開しました。/);
    assert.doesNotMatch(await brief.innerText(), /下書きが完成/);
    await brief.locator('[data-sb-filter="all"]').click();
    assert.equal(await brief.locator('li').count(), 3);
    if (process.env.SESSION_BRIEF_SHOTS) {
      await page.setViewportSize({width:1080,height:1320});
      for (const lang of ['en','ja']) {
        await page.evaluate(l => setUiLanguage(l), lang);
        await brief.locator('[data-sb-filter="focus"]').click();
        await brief.locator('[data-sb-filter="all"]').click();
        await brief.screenshot({path:process.env.SESSION_BRIEF_SHOTS + '/' + lang + '.png'});
      }
      await page.setViewportSize({width:1360,height:940});
    }
    await brief.locator('[data-sb-check="done-one"]').click();
    await page.locator('dialog.ask-ok button[value="cancel"]').click();
    assert.deepEqual(checks, []);
    await brief.locator('[data-sb-check="done-one"]').click();
    await page.locator('dialog.ask-ok button[value="ok"]').click();
    await brief.getByText('D-002 会議は午前のみ').waitFor();
    assert.deepEqual(checks, [{action:'inspect', job:'done-one', consent:true}]);
    assert.deepEqual(posted, []);
    const queueTop = await toolbar.evaluate(el => el.getBoundingClientRect().top);
    await page.evaluate(() => srvUpShow('<span>更新のお知らせ</span><button data-srv-hide>閉じる</button>', 'test-layout'));
    assert.equal(await toolbar.evaluate(el => el.getBoundingClientRect().top), queueTop);
    for (const width of [1360, 620, 360]) {
      await page.setViewportSize({ width, height: 940 });
      assert.ok(await brief.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      if (process.env.SESSION_BRIEF_SHOTS) await brief.screenshot({path:process.env.SESSION_BRIEF_SHOTS + '/' + width + '.png'});
      await page.waitForFunction(() => {
        const bar = document.querySelector('.sq-bar');
        const bounds = bar.getBoundingClientRect();
        const notice = document.querySelector('.srv-update').getBoundingClientRect();
        return notice.left >= 0 && notice.right <= innerWidth && [...bar.querySelectorAll('button:not([hidden])')].every(button => {
          const box = button.getBoundingClientRect();
          return box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
        });
      }, undefined, { timeout: 5000 });
    }
    await brief.locator('[data-sb-filter="all"]').click();
    await page.locator('[data-srv-hide]').click();
    await page.setViewportSize({ width: 1360, height: 940 });
    assert.equal(await card.getByRole('button', {name:'この会話は終わり'}).count(), 1);
    assert.equal(await card.locator('.sq-request').innerText(),'二つに絞って。');
    await card.getByRole('button', {name:'この件で話す'}).click();
    await panel.getByRole('button', {name:'火曜にする', exact:true}).waitFor();
    assert.equal(await panel.getByRole('button', {name:'この会話は終わり'}).count(), 1);
    const preview = panel.getByRole('button', {name:'候補日の比較を拡大'});
    await preview.waitFor();
    assert.equal(await preview.locator('img').getAttribute('src'), '/api/raw?chat=1&path=%2Fwork%2Fcalendar.png');
    await panel.locator('[data-sc-brief] summary').click();
    assert.match(await panel.locator('[data-sc-brief] details[open]').innerText(), /打ち合わせ日程/);
    await panel.getByRole('textbox').fill('営業にも確認したい。');
    await panel.locator('[data-sc-close]').click();
    await card.getByRole('button', {name:'この件で話す'}).click();
    assert.equal(await panel.getByRole('textbox').inputValue(), '営業にも確認したい。');
    assert.deepEqual(posted, [], '確認や下書きでは本人の返事を送らない');
    await panel.locator('[data-sc-close]').click();
    const choice = card.getByRole('button',{name:'火曜にする',exact:true});
    await choice.click();
    await card.getByText('試験用の空き枠待ち').waitFor();
    await choice.click();
    await card.getByText('次回は見積もりを先に集めます。').waitFor();
    assert.match(await card.locator('.sq-files summary').innerText(), /変更したファイル 5件\s*\+30 −6/);
    assert.equal(await card.locator('.sq-files li').count(), 3, '上位の2件とほかの件数');
    await card.locator('.sq-files summary').click();
    assert.equal(await card.locator('.sq-files .chat-source[data-doc="/work/業務改善/notes/retro.md"]').count(), 1, '資料は右側で開ける');
    assert.deepEqual(await card.locator('.sq-tests b').allTextContents(), ['テスト成功', 'テスト失敗']);
    // 直し・返事はカードの中の1行で書き、Enter で送る（変換中の Enter は送らない）。
    const line = card.getByRole('textbox');
    await line.fill('件数も教えて。');
    await line.press('Shift+Enter');
    assert.equal(await line.inputValue(), '件数も教えて。\n', 'Shift+Enter は改行');
    await line.fill('件数も教えて。');
    await line.press('Enter');
    await card.getByText('判断待ちはありません。返事が届くとここに出ます。').waitFor();
    assert.deepEqual(posted.slice(1), [{action:'reply',job:'done-one',message:'火曜にする'},
      {action:'reply',job:'done-two',message:'件数も教えて。'}]);
    // 小窓の「この会話は終わり」で、その会話を判断待ちから外して小窓を閉じる。
    await page.locator(`[data-sd-open="${ids[6]}"]`).first().click();
    // アイコンだけのボタンは、マウスを乗せると名前と説明がすぐ出る。
    await panel.getByRole('button', {name:'この会話は終わり'}).hover();
    await page.locator('.tooltip.show').getByText('この会話は終わり').waitFor();
    await panel.getByRole('button', {name:'この会話は終わり'}).click();
    await card.getByText('判断待ちはありません。返事が届くとここに出ます。').waitFor();
    assert.deepEqual(closed, [ids[6]]);
    await page.goto(origin + '/#/packs?tab=installed');
    // The switch only pauses a built-in pack. Removing it is in the "…" menu, with a question first.
    const packName = await page.evaluate(() => packDisplayName(D.packs.find(p => p.id === 'ai-sessions')));
    const packCard = page.locator('.pk-row[data-pk-doc="ai-sessions"]');
    await packCard.getByLabel(`「${packName}」のその他の操作`).click();
    // A repaint keeps this menu open, and only this one: the "…" of every card has no text of its own to tell them apart
    await page.evaluate(() => render(false));
    assert.deepEqual(await page.locator('.pk-manage-menu[open]').evaluateAll(menus => menus.map(m => m.closest('[data-pk-doc]').dataset.pkDoc)), ['ai-sessions']);
    await packCard.getByRole('button', { name: '外す' }).click();
    const ask = page.getByRole('dialog').filter({ hasText: `「${packName}」を外しますか？` });
    await ask.getByRole('button', { name: '外す', exact: true }).click();
    await page.waitForFunction(() => typeof VIEWS !== 'undefined' && typeof VIEWS['ai-sessions'] === 'undefined' && !D.packs.find(p => p.id === 'ai-sessions')?.enabled);
    assert.equal((await request()).status(), 404);
    await page.goto(origin + '/#/chat');
    await page.locator('.chat-side').waitFor();
    assert.equal(await page.locator('.sd-shortcut').count(), 0);
    assert.deepEqual(errors, []);
    console.log('AI管制塔の導入・優先順・絞り込み・自動更新・既読・並列表示・旧サーバー・削除 OK');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
