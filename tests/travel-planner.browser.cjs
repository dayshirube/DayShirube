// node tests/travel-planner.browser.cjs <playwright-core> <Chromium または -> [画像の出力先]
// 一時ワークスペースで実行する。旅行の保存は本物の API、為替・地図タイル・AI の受付は試験用。
// Outside: a download
const assert = require('node:assert/strict');
const {readFile, writeFile, mkdir, mkdtemp, cp, rm} = require('node:fs/promises');
const {once} = require('node:events');
const {createServer} = require('node:net');
const {spawn} = require('node:child_process');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const launchChromium = require('./browser-launch.cjs');
const { ownHome } = require('./own-home.cjs');

(async () => {
  const photos = process.argv[4];
  if (/^https?:/i.test(photos || '')) throw new Error('Expected a screenshot directory, not a URL. The test starts its own server.');
  const core = join(__dirname, '..');
  const workspace = await mkdtemp(join(tmpdir(), 'bridge-travel-test-'));
  let browser, server;
  try {
    if (photos) await mkdir(photos, {recursive: true});
    await cp(join(core, 'template/workspace'), workspace, {recursive: true});
    const profile = join(workspace, 'data/profile.yaml');
    await writeFile(profile, (await readFile(profile, 'utf8')).replace('pack_welcome: true', 'pack_welcome: false'));
    await writeFile(join(workspace, 'data/packs.yaml'), 'installed_official: []\ncatalogs: []\n');
    const probe = createServer();
    probe.listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const origin = 'http://127.0.0.1:' + port;
    server = spawn('python3', [join(core, 'tools/tasks.py'), 'serve', String(port)], {
      cwd: workspace, env: {...ownHome(), BRIDGE_HOME: workspace}, stdio: 'ignore',
    });
    for (let attempt = 0; ; attempt++) {
      if (server.exitCode !== null || attempt > 160) throw Error('試験サーバーを起動できませんでした');
      try { const ready = await fetch(origin + '/data.js'); await ready.arrayBuffer(); if (ready.ok) break; } catch {}
      await new Promise(resolve => setTimeout(resolve, 125));
    }
    browser = await launchChromium();
    const context = await browser.newContext({viewport: {width: 1380, height: 960}, reducedMotion: 'reduce'});
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => { if (localStorage.getItem('focus-edit') === null) localStorage.setItem('focus-edit', 'on'); });
    await page.route('**/api/travel-planner/rates?*', route => route.fulfill({json: {
      currency: 'EUR', status: 'live', points: [
        {date: '2026-07-01', rate: 175}, {date: '2026-10-06', rate: 177},
        {date: '2026-11-25', rate: 179}, {date: '2026-12-01', rate: 180},
      ],
    }}));
    let failTiles = false;
    await page.route('https://tile.openstreetmap.org/**', route => failTiles ? route.abort() : route.fulfill({contentType: 'image/png',
      body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO5W8jMAAAAASUVORK5CYII=', 'base64')}));
    await page.route('**/api/chat{,?*}', route => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        if (!body.message) return route.fulfill({json: {}});
        return route.fulfill({status: 400, json: {error: '試験用の受付で停止しました'}});
      }
      // The consultation check below expects a POST to the mock, not a draft.
      return route.fulfill({json: {sessions: [], running: [], cli: true, ask_mode: 'send',
        agents: [{id: 'claude', label: '試験用 AI', ok: true, models: [], modes: [], efforts: []}]}});
    });
    const app = page.locator('.tr-app');
    const button = (key, value) => key === 'tab' ? { click: () => tab(value) }
      : app.locator('[data-tr="' + key + '"]' + (value ? '[data-value="' + value + '"]' : ''));
    const tab = async key => {
      await app.locator('[data-tr-tabs] [role=tab]').first().waitFor();
      const group = app.locator('[data-tr-tabs] [data-group]');
      if (await group.count()) await group.nth(['plan','prep','budget'].includes(key) ? 0 : 1).click();
      await app.locator('[data-tr-tabs] [data-v="' + key + '"]').click();
    };
    // 入力の枠は部品（DSUI.dialog の .ds-modal）、写真・アルバム・場所の詳細は旅行パックの <dialog>
    const dialog = page.locator('.tr-dialog[open], .ds-modal');
    const field = name => dialog.locator('[name="' + name + '"]');
    async function choose(name, value) {
      const picker = dialog.locator('.ds-field').filter({ has: page.locator('[name="' + name + '"]') });
      await picker.locator('.ds-pick-btn').click();
      await picker.locator('.ds-pick-opt[data-v="' + value + '"]').click();
    }
    async function submit() {
      await dialog.locator('button[type="submit"], [data-r="1"]').click();
      await dialog.waitFor({state: 'detached'});
    }
    const shot = async name => {
      if (!photos) return;
      await page.locator('#toast.show').waitFor({state: 'detached'});
      await app.screenshot({path: join(photos, name + '.png'), animations: 'disabled'});
    };
    async function get(path) {
      const response = await page.request.get(origin + path, {headers: {'X-Focus': '1'}});
      assert.equal(response.status(), 200);
      return response.json();
    }

    await require('./travel-split.cjs')({page, origin, workspace, photos});
    await page.goto(origin + '/#/travel-planner');
    await app.getByText('まだ保存した旅はありません').waitFor();
    await page.waitForFunction(() => TravelIdeas.loaded);
    await page.waitForFunction(() => [...document.querySelectorAll('.tr-gallery img')].filter(i => i.naturalWidth > 300).length === 3);
    await shot('overview');
    await page.setViewportSize({width: 390, height: 844});
    assert.ok(await app.evaluate(el => el.scrollWidth <= el.clientWidth + 2), 'スマホの一覧が幅に収まる');
    await shot('overview-mobile');
    const rail = app.locator('.tr-gallery');
    assert.ok(await rail.evaluate(el => el.scrollWidth > el.clientWidth), '小さい画面では横にめくる');
    await app.getByRole('button', {name:'次の旅先'}).click();
    await page.waitForFunction(() => document.querySelector('.tr-gallery').scrollLeft > 100);
    await app.getByRole('button', {name:'前の旅先'}).click();
    await page.waitForFunction(() => document.querySelector('.tr-gallery').scrollLeft < 3);
    await page.setViewportSize({width: 1380, height: 960});
    // 今後の都市を加えても既存のカードの大きさを保ち、最後の候補へ到達できる。
    await page.evaluate(() => {
      const extra = {...TravelDestinations[0], id:'test-port', name:'試験用の港'};
      TravelDestinations.push(extra);
      render(false);
    });
    await page.waitForFunction(() => document.querySelectorAll('.tr-edition').length === 4 &&
      !document.querySelector('[data-tr-page=next]').disabled);
    await app.getByRole('button', {name:'次の旅先'}).click();
    await page.waitForFunction(() => {
      const rail = document.querySelector('.tr-gallery');
      return rail.scrollLeft > 50 && rail.lastElementChild.getBoundingClientRect().right <= rail.getBoundingClientRect().right + 2;
    });
    await page.evaluate(() => { TravelDestinations.pop(); render(false); });
    await button('compare').click();
    assert.equal(await app.locator('.tr-comparison section').count(), 3);
    await button('preview', 'lisbon').first().click();
    assert.equal(await button('item').count(), 0, '見本は閲覧のみ');
    assert.deepEqual((await get('/api/travel-list')).trips, []);
    const street = app.locator('.tr-geo-box');
    await street.locator('.leaflet-tile-loaded').first().waitFor();
    const dimensions = await street.boundingBox();
    assert.ok(dimensions.height > 170 && dimensions.width > 250, '旅程の最初から街の地図が見える');
    await app.locator('[data-geo-pin="0"]').click();
    await street.locator('.leaflet-popup-content').filter({hasText:'コメルシオ広場'}).waitFor();
    assert.ok(await street.evaluate(box => {
      box.cmap.setZoom(13, {animate:false});
      render(false);
      return document.querySelector('.tr-geo-box')===box && box.cmap.getZoom()===13 && box.cmap._popup?.isOpen();
    }), '本体の再描画で地図・表示範囲・開いているピンを引き継ぐ');
    await page.evaluate(() => localStorage.setItem('focus-edit', 'off'));
    await page.reload();
    await button('create').click();
    await page.getByRole('button', {name:'編集モードにする'}).click();
    const title = 'リスボン、坂と川辺を歩く';
    await field('title').fill(title);
    await field('travelers').fill('2');
    await field('budget').fill('175000');
    await field('start').fill('2027-04-03');
    await submit();
    await app.getByRole('heading', {name: title}).waitFor();
    const [summary] = (await get('/api/travel-list')).trips;
    const load = () => get('/api/travel-load?id=' + summary.id);
    assert.equal((await load()).trip.title, title);
    await shot('plan');
    await require('./travel-places.cjs')({page, button, dialog, field, submit, load, photos});
    await require('./travel-prep.cjs').prep({page, app, button, dialog, field, choose, submit, load, shot});
    await require('./travel-prep.cjs').flow({page, app, button, dialog, field, submit, load, shot});
    await button('photo').click();
    const pixels = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 640; c.height = 360;
      const ctx = c.getContext('2d');
      const gradient = ctx.createLinearGradient(0, 0, 640, 360);
      gradient.addColorStop(0, '#4593a5'); gradient.addColorStop(1, '#f2b57c');
      ctx.fillStyle = gradient; ctx.fillRect(0, 0, c.width, c.height);
      return c.toDataURL('image/png').split(',')[1];
    });
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'cover.png', mimeType: 'image/png', buffer: Buffer.from(pixels, 'base64'),
    });
    await dialog.getByText('表紙のプレビューを更新しました。').waitFor();
    await field('alt').fill('水色から夕焼け色に変わる試験用の表紙');
    await field('credit').fill('試験用の配色見本');
    await field('source').fill('https://example.org/palette');
    await submit();
    assert.match(await app.locator('.tr-trip-banner > img').getAttribute('src'), /^data:image\/jpeg;base64,/);
    assert.ok((await get('/api/travel-list')).trips[0].hasPhoto);
    await button('day', '2').click();
    await button('candidate').click();
    await field('name').fill('川を渡る試験用の船');
    await choose('kind', 'move');
    await field('mode').fill('水上タクシー');
    await field('amount').fill('42');
    await field('time').fill('13:30');
    await field('place').fill('対岸の船着場');
    await dialog.getByText('地図に載せる座標').click();
    if (photos) await page.screenshot({path: join(photos, 'item-dialog.png')});
    await field('lat').fill('38.70');
    await field('lon').fill('-9.14');
    await submit();
    const candidate = app.locator('.tr-entry.candidate').filter({hasText: '川を渡る試験用の船'});
    await candidate.locator('[data-tr="schedule"]').click();
    const stop = app.locator('.tr-timeline .tr-entry').filter({hasText: '川を渡る試験用の船'});
    await stop.locator('[data-tr="item"]').click();
    await field('amount').fill('44');
    await submit();
    const persistedStop = (await load()).trip.items.find(i => i.mode === '水上タクシー');
    assert.equal(persistedStop.day, 2);
    assert.equal(persistedStop.amount, 44);
    await button('add').first().click();
    await field('name').fill('宿代の円払い');
    await choose('kind', 'stay');
    await choose('priceCurrency', 'JPY');
    await field('amount').fill('40000');
    await submit();
    await tab('map');
    await app.locator('.leaflet-marker-icon').first().waitFor();
    assert.match(await app.locator('.leaflet-control-attribution').innerText(), /OpenStreetMap/);
    const unlocated = app.locator('.tr-geo-stop').filter({hasText:'宿代の円払い'});
    assert.match(await unlocated.getByRole('link',{name:'場所を検索'}).getAttribute('href'), /maps\/search\//);
    assert.match(await app.locator('.tr-geo-links').getByRole('link',{name:'前の予定からの道順'}).first().getAttribute('href'), /maps\/dir\//);
    await shot('map');
    // それまでに表示した地図の画像をブラウザに残さず、通信できないときの表示を確かめる。
    const devtools = await context.newCDPSession(page);
    await devtools.send('Network.enable');
    await devtools.send('Network.setCacheDisabled', {cacheDisabled: true});
    failTiles = true;
    await button('day', '3').click();
    await app.locator('.tr-geo-note').filter({hasText:'読み込めなかったため'}).waitFor();
    const diagram = await app.locator('.tr-geo-diagram svg').boundingBox();
    assert.ok(diagram.height>90 && diagram.width>250, 'オフラインは保存座標の略図を表示する');
    failTiles = false;
    await devtools.send('Network.setCacheDisabled', {cacheDisabled: false});
    await app.locator('[data-geo-mode="tiles"]').click();
    await street.locator('.leaflet-tile-loaded').first().waitFor();

    await tab('guide');
    assert.equal(await app.locator('.tr-guide-card').count(), 3);
    await button('guide-add').click();
    await choose('kind', 'manners');
    await field('title').fill('見学時の合流場所');
    await field('note').fill('混雑時は入口の外で待ち合わせる。');
    await field('checked').fill('2026-12-02');
    await field('url').fill('https://example.org/visit');
    await submit();
    const advice = app.locator('article').filter({hasText: '見学時の合流場所'});
    assert.equal(await advice.getByRole('link').getAttribute('href'), 'https://example.org/visit');
    await tab('budget');
    await app.locator('.tr-fx-plot').waitFor();
    await app.locator('[data-fx-days="180"]').click();
    assert.equal(await app.locator('[data-fx-days="180"]').getAttribute('aria-pressed'), 'true');
    await app.locator('[data-fx-amount]').fill('10');
    assert.match(await app.locator('[data-fx-result]').innerText(), /1,800/);
    await app.locator('[data-fx-adopt]').click();
    await app.getByRole('button', {name: 'このレートを使用中'}).waitFor();
    const projected = (await load()).trip;
    assert.equal(projected.fx.rate, 180);
    const total = projected.items.filter(i => i.day > 0).reduce((sum, i) =>
      sum + (i.amount || 0) * (i.priceCurrency === 'JPY' ? 1 : 180), 0);
    const formatted = new Intl.NumberFormat('ja-JP').format(Math.round(total));
    assert.ok((await app.locator('.tr-finance-main strong').innerText()).includes(formatted), '円払いを一度だけ足す');
    await shot('budget');
    await require('./travel-prep.cjs').costs({page, app, button, dialog, field, choose, submit, load, shot});

    await tab('book');
    const paper = page.frameLocator('.tr-paper-frame');
    await paper.getByRole('heading', {name: title, exact: true}).waitFor();
    await paper.getByRole('heading', {name: '川を渡る試験用の船'}).waitFor();
    await paper.getByRole('heading', {name: '見学時の合流場所'}).waitFor();
    assert.equal(await paper.locator('.day').count(), 3);
    assert.ok(await paper.locator('.route-diagram,.tr-route-diagram').count() >= 1);
    await app.locator('.tr-paper-frame').evaluate(el => {
      el.contentWindow.print = () => {el.dataset.printRequested = 'yes';};
    });
    await button('print').click();
    assert.equal(await app.locator('.tr-paper-frame').getAttribute('data-print-requested'), 'yes');
    const filePromise = page.waitForEvent('download');
    await button('download').click();
    const download = await filePromise;
    assert.match(download.suggestedFilename(), /しおり\.html$/);
    const html = await readFile(await download.path(), 'utf8');
    assert.match(html, /data:image\/jpeg;base64,/);
    const offline = await context.newPage();
    await offline.route('**/*', route => route.abort());
    await offline.setContent(html);
    await offline.getByRole('heading', {name: title, exact: true}).waitFor();
    assert.equal(await offline.locator('img.cover').evaluate(el => el.naturalWidth > 300), true);
    assert.match(await offline.locator('body').innerText(), /換算に使ったレート/);
    assert.ok((await offline.locator('body').innerText()).includes(formatted), '持ち歩くしおりも同じ合計');
    assert.ok((await offline.locator('body').innerText()).includes('試験用の配色見本'));
    assert.ok((await offline.pdf({format: 'A4', printBackground: true})).length > 12000);
    await offline.close();

    await page.reload();
    await paper.getByRole('heading', {name: title, exact: true}).waitFor();
    await button('home').click();
    await button('open', summary.id).click();
    await app.getByRole('heading', {name: title}).waitFor();
    await button('home').click();
    await button('new').first().click();
    await field('title').fill('行き先を相談する旅');
    await submit();
    await app.getByRole('heading', {name: '行き先を相談する旅'}).waitFor();
    const rows = (await get('/api/travel-list')).trips;
    const blank = rows.find(t => t.title === '行き先を相談する旅');
    assert.equal(rows.length, 2);
    assert.equal(blank.currency, 'JPY');
    await tab('budget');
    await app.locator('.tr-actual-card').waitFor();
    assert.equal(await app.locator('.tr-fx-fold').count(), 0, '日本円の旅に為替は出さない');
    // 日付のない旅行でも明示的に過去の記録へ移せ、写真なしで振り返りを保存できる。
    assert.deepEqual(await page.evaluate(() => {
      const today = new Date(2027, 0, 1);
      return [{start:'2026-12-30',days:2}, {start:'2026-12-31',days:2}, {start:'',days:1},
        {start:'',days:1,collection:'past'}, {start:'2020-01-01',days:1,collection:'planned'}]
        .map(t => TravelLibrary.isPast(t,today));
    }), [true,false,false,true,false]);
    await app.getByRole('button', {name:'基本情報',exact:true}).click();
    await choose('collection', 'past');
    await submit();
    await button('home').click();
    await button('past-trip',blank.id).click();
    await app.locator('.tr-album').waitFor();
    await button('memory').click();
    await field('memory').fill('夕方の船から港の灯りを眺めた。');
    await submit();
    await page.reload();
    await app.locator('.tr-memory').getByText('夕方の船から港の灯りを眺めた。').waitFor();
    await button('home').click();
    await button('collection','planned').click();
    await button('open',summary.id).waitFor();
    assert.equal(await button('open',blank.id).count(),0);
    await button('collection','past').click();
    await button('past-trip',blank.id).click();
    await app.locator('.tr-album').waitFor();
    await button('consult').first().click();
    await choose('topic', 'compare');
    await field('wishes').fill('3日間、鉄道で巡りたい。');
    const sent = page.waitForRequest(req => req.url().endsWith('/api/chat') && req.method() === 'POST'
      && req.postDataJSON()?.message?.startsWith('/travel-plan'));
    await submit();
    const consultation = (await sent).postDataJSON();
    await page.locator('#screenChat .chat-input').waitFor();
    assert.ok(await app.isVisible());
    assert.ok(consultation.message.includes('/travel-plan') && consultation.message.includes(blank.id));
    assert.ok(consultation.message.includes('3日間、鉄道で巡りたい。'));
    await require('./travel-prep.cjs').today({page, origin, app, button, field, submit, shot});
    await require('./travel-prep.cjs').album({page, app, button, dialog, field, submit, shot});
    await require('./travel-prep.cjs').ideas({page, origin, app, button, dialog, submit, shot});
    assert.deepEqual(errors, []);
    console.log('旅行パックのインストール、実保存、地図、為替、準備とタスク連携、1日の流れ（移動・空き時間・警告）、見積と実費、写真と旅程の結びつけ、旅先の候補、旅行中の今日の予定、しおりの印刷・書き出し、再読み込み、チャットへの依頼を確認');
  } finally {
    await browser?.close();
    if (server && server.exitCode === null && server.signalCode === null) {
      const stopped = once(server, 'exit');
      server.kill();
      await stopped;
    }
    await rm(workspace, {recursive: true, force: true});
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
