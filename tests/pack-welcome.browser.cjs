// 新規の試験用ワークスペースで実行する。パックを入れても会話は始めず、その画面を初めて開くと右下に使い始めの案内が出る。数字の足りない画面に文字キーが付く。最後に外す。
// Server: tests/code-viewer-server.py --chat-agents --starter-packs
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4];
    assert.ok(origin, '新規の試験用サーバーを指定する');
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
    const errors = [], sent = [];
    let full = false;
    page.on('pageerror', (error) => errors.push(error.message));
    const finished = {events: [{k:'done', ok:true}], next:1, done:true};
    await page.route('**/api/chat/stream?job=test-job*', route => route.fulfill({
      contentType:'text/event-stream', body:'data: ' + JSON.stringify(finished) + '\n\n',
    }));
    await page.route('**/api/chat?job=test-job*', route => route.fulfill({json:finished}));
    // AI には送らず、送った依頼文だけを見る
    await page.route('**/api/chat', async (route) => {
      const body = route.request().postDataJSON() || {};
      if (body.message) {
        sent.push(body);
        if (full) return route.fulfill({ status: 400, json: {error: 'Codex の会話は同時に4件までです。'} });
        return route.fulfill({ json: { job: 'test-job' } });
      }
      if (route.request().method() === 'GET') return route.fulfill({json: {sessions: [], running: [], cli: true,
        agents: [{id: 'codex', label: 'Codex', ok: true, models: [], modes: []}]}});
      return route.continue();
    });
    await page.goto(origin + '/#/packs');
    await page.waitForFunction(() => Array.isArray(D.packs) && D.packs.length);
    const legacy = await page.evaluate(() => {
      const pack = {id: 'calendar', enabled: true, welcome: {installation: '', state: 'unknown'}};
      return { notice: packWelcomeNotice([pack], false), guide: packWelcomeActions(pack).guide };
    });
    assert.equal(legacy.notice, '', '準備状況が不明なだけのパックには通知を出さない');
    assert.match(legacy.guide, /data-pk-welcome-start/, 'マイパックから手動で案内を始められる');
    // 画面切り替え中に、もともと開いていた本体の窓へフォーカスが戻る。
    const previous = '10000000-0000-4000-8000-000000000001';
    const firstRequest = page.waitForRequest(req => req.url() === origin + '/api/chat' && req.method() === 'POST' && req.postDataJSON().message === '初回案内の試験');
    await page.evaluate(async (sid) => {
      CH.restored = true;
      CH.askMode = 'send';
      CH.list = [{ id: sid, cwd: '/example/app', agent: 'claude', title: '元の会話' }];
      CH.agents = [{ id: 'claude', ok: true, label: 'Claude', models: [], modes: [] }];
      CH.ap = 0;
      CH.panes = [chatPane({ cur: sid, proj: 'app', msgs: [{ role: 'user', text: '別の仕事' }], draft: '書きかけ' })];
      const ready = chatWhenReady;
      window.chatWhenReady = async () => { await ready(); chatActivate(0); return true; };
      await chatOpenNew({ proj: '' }, '初回案内の試験', '初回案内');
      window.chatWhenReady = ready;
    }, previous);
    const first = (await firstRequest).postDataJSON();
    assert.equal(first.session, undefined, '初回案内は既存の会話を引き継がない');
    assert.equal(first.project, '', '初回案内はワークスペースで始める');
    assert.equal(await page.evaluate(() => CH.panes[0].draft), '書きかけ');
    sent.length = 0;
    await page.goto(origin + '/#/packs');
    // 標準パックを全部入れて（数字の 1〜0 を埋める）、画面を持つ pm だけ外してから、画面から入れる
    const before = await page.evaluate(() => D.packs.filter(p => p.official).map(p => [p.id, p.enabled]));
    const ids = before.map(([id]) => id);
    assert.ok(ids.includes('pm'), ids.join(','));
    await page.evaluate(async (xs) => { for (const id of xs) await api('/api/packs', { id, enabled: id !== 'pm', confirm: false }); }, ids);
    // With every official pack on, all keys are taken and stay with their screens (nav-keys.js). Hide some to leave their keys for the new pack.
    await page.evaluate(() => api('/api/ui', { nav_hidden: ['retro', 'people', 'english', 'travel-split', 'reading-log'] }));
    await page.reload();
    // おすすめにも同じボタンが出ることがある。画面を持つパックは入れると読み直す
    await Promise.all([page.waitForEvent('load'), page.locator('#view .pk-row [data-pack-install="pm"]').click()]);
    await page.waitForFunction(() => typeof D !== 'undefined' && D.packs.find(p => p.id === 'pm')?.enabled);
    assert.ok((await page.evaluate(() => location.hash)).startsWith('#/packs'), '入れただけでは会話を始めない');
    assert.equal(sent.length, 0);
    assert.equal(await page.locator('#nav [data-route="packs"] [data-pack-welcome-count]').count(), 0, 'サイドバーに数字を出さない');
    const keys = await page.evaluate(() => Object.fromEntries(NAV_KEY_LIST.map(([k, r]) => [r, k])));
    assert.match(keys.pm || '', /^[0-9a-z]$/);
    const vis = await page.evaluate(() => $$('#nav a[data-route]').filter(a => !a.hidden).map(a => a.dataset.route));
    const missing = vis.filter(r => !keys[r]);
    // Every official pack at once has more screens than keys (10 digits and the free letters): no key may be left unused then
    const free = await page.evaluate(() => [..."1234567890abcdefghijklmnopqrstuvwxyz"].filter(k => !NAV_KEYS[k] && !NAV_RESERVED.includes(k)));
    assert.ok(!missing.length || !free.length, 'キーの無い画面: ' + missing.join(',') + ' / 空いているキー: ' + free.join(','));
    assert.equal(new Set(Object.values(keys)).size, Object.values(keys).length, 'キーの重複');
    // 画面を初めて開くと、右下に使い始めの案内
    await page.goto(origin + '/#/pm');
    const start = page.locator('#pkStart[data-pk-start="pm"]');
    await start.waitFor();
    full = true;
    await start.getByRole('button', {name:'AI と始める'}).click();
    await page.locator('#toast').filter({hasText:'同時に4件'}).waitFor({timeout:5000});
    assert.match(sent[0].message, /「プロジェクト管理」パックを入れました[\s\S]*スキル（pm）[\s\S]*（[0-9A-Z] キー）/);
    assert.equal(sent[0].session, undefined);
    assert.equal(sent[0].project, '');
    assert.equal(sent[0].welcome.id, 'pm');
    full = false;
    await page.goto(origin + '/#/pm');
    const retry = page.waitForRequest(req => req.method() === 'POST' && req.url() === origin + '/api/chat' && req.postDataJSON().message);
    await start.getByRole('button', {name:'AI と始める'}).click();
    const retried = (await retry).postDataJSON();
    assert.equal(retried.session, undefined);
    assert.equal(retried.project, '');
    assert.deepEqual(retried.welcome, sent[0].welcome);
    // マイパック: 公式は止める・再開のスイッチ。「…」の「外す」は狭い画面でも収まり、確認が出る
    await page.goto(origin + '/#/packs?tab=installed');
    const card = page.locator('.pk-row[data-pk-doc="pm"]');
    await card.waitFor();
    assert.equal(await card.locator('[data-pack-pause="pm"]').count(), 1);
    // パックに含まれる機能も1つずつ止めて戻せる
    await page.locator('.pk-row[data-pk-doc="board"] .pk-toggle').click();
    await page.waitForFunction(() => D.packs.find(p => p.id === 'board')?.enabled === false);
    assert.ok(await page.locator('#nav a[data-route="board"]').evaluate(a => a.hidden), '止めた機能はサイドバーから外れる');
    await page.locator('.pk-row[data-pk-doc="board"] .pk-toggle').click();
    await page.waitForFunction(() => D.packs.find(p => p.id === 'board')?.enabled === true);
    await card.waitFor();
    assert.equal(await page.locator('.pk-welcome-notice').count(), 0, 'ストアにお知らせを出さない');
    await page.setViewportSize({ width: 360, height: 800 });
    await page.waitForFunction(() => innerWidth === 360 && document.querySelector('.pk-row').getBoundingClientRect().right <= 360);   // laid out for the new width
    const more = card.getByLabel('「プロジェクト管理」のその他の操作');
    const uninstall = card.getByRole('button', {name:'外す'});
    await more.waitFor();
    assert.equal(await uninstall.isVisible(), false);
    await more.focus();
    await more.press('Enter');
    await uninstall.waitFor();
    const bounds = await uninstall.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 360, '狭い画面でもメニューが横に収まる ' + JSON.stringify(bounds));
    await uninstall.press('Escape');
    assert.equal(await uninstall.isVisible(), false);
    assert.equal(await more.evaluate(el => el === document.activeElement), true);
    await more.click();
    await uninstall.click();
    const cancel = page.getByRole('dialog').getByRole('button', {name:'キャンセル'});
    assert.equal(await cancel.evaluate(el => el === document.activeElement), true);
    await cancel.click();
    await page.setViewportSize({ width: 1200, height: 900 });
    // Dismissing the welcome card keeps the mounted pack screen and persists after reload.
    await page.goto(origin + '/#/pm');
    await start.waitFor();
    const close = start.getByRole('button', {name:'閉じる', exact:true});
    await page.evaluate(() => document.querySelector('#view').appendChild(document.createElement('span')).id = 'welcome-render-probe');
    const failSave = route => route.fulfill({status: 500, json: {error: 'Test save failure'}});
    await page.route('**/api/packs', failSave, {times: 1});
    await close.click();
    await page.locator('#toast').filter({hasText:'Test save failure'}).waitFor();
    await close.waitFor();
    const saved = page.waitForResponse(res => res.url() === origin + '/api/packs' && res.request().method() === 'POST' && res.ok());
    await close.click();
    await start.waitFor({state:'detached'});
    await saved;
    await page.waitForFunction(() => D.packs.find(p => p.id === 'pm')?.welcome?.state === 'ready');
    assert.equal(await page.locator('#welcome-render-probe').count(), 1, 'Closing the card preserves the mounted screen');
    await page.reload();
    await page.waitForTimeout(800);
    assert.equal(await start.count(), 0);
    // 設定（profile.yaml の preferences.pack_welcome）がオフなら案内を出さない
    const off = await page.evaluate(() => {
      const pack = D.packs.find(p => p.id === 'pm');
      D.profile.preferences = { ...D.profile.preferences, pack_welcome: false };
      const saved = pack.welcome; pack.welcome = { installation: 'x', state: 'pending' };
      const found = packStartFor('pm');
      pack.welcome = saved; D.profile.preferences.pack_welcome = true;
      return found;
    });
    assert.equal(off, null);
    // インストール済みの画面によって空いている文字は変わる。m は音声入力で予約済み。
    const auto = await page.evaluate(() => {
      D.ui.nav_hidden = [...(D.ui.nav_hidden || []), 'wardrobe', 'body-make'];   // with every official pack on, all keys are taken: make room
      packView({ route: 'money-test', title: '試し', render: () => '' });
      applyNav();
      return NAV_KEY_LIST.find(([, route]) => route === 'money-test')?.[0];
    });
    assert.match(auto, /^[a-z]$/);
    assert.notEqual(auto, 'm');
    console.log('keys', JSON.stringify(keys), 'sent', sent.length);
    await page.evaluate(async (xs) => { for (const [id, on] of xs) await api('/api/packs', { id, enabled: on, confirm: false }); }, before);
    await page.evaluate(() => api('/api/ui', { nav_hidden: [], nav_keys: {} }));
    assert.deepEqual(errors, []);
    console.log('入れても会話は始めず、画面を開くと案内・全画面にキー・外す OK');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
