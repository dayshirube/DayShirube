// 呼び出し元の隔離ワークスペースで、予約・やること・持ち物を整え、タスクに送り、しおりの控えまでたどる。
const assert = require('node:assert/strict');

module.exports.prep = async function checkTravelPrep({page, app, button, dialog, field, submit, load, shot}) {
  await button('tab', 'prep').click();
  await app.getByRole('heading', {name: '出発の準備'}).waitFor();
  const hotel = app.locator('.tr-booking').filter({hasText: 'ホテル・リスボア・プラザ'});
  assert.equal(await hotel.locator('.tr-chip').innerText(), '予約を確認', '宿は予約の確認を促す');
  await hotel.locator('[data-tr="item"]').click();
  await field('booking').selectOption('booked');
  await field('bookingRef').fill('LX-2041');
  await field('cancelBy').fill('2027-03-30');
  await submit();
  await hotel.locator('.tr-chip').filter({hasText: '予約済み'}).waitFor();
  assert.match(await hotel.innerText(), /LX-2041/);

  await button('prep-starter').click();
  await app.locator('.tr-prep-row').filter({hasText: 'パスポートの残存期間を確認'}).waitFor();
  assert.equal(await button('prep-starter').count(), 0, '入れ終わったら案内を消す');
  let saved = (await load()).trip;
  assert.equal(saved.items.find(i => i.id === 'l-stay').bookingRef, 'LX-2041');
  assert.equal(saved.prep.find(r => r.title === 'パスポートの残存期間を確認').due, '2027-01-03', '出発日から期限を逆算する');

  const plug = saved.prep.find(r => r.title === '変換プラグ・充電器');
  await button('prep-toggle', plug.id).click();
  await page.waitForFunction(id => document.querySelector('[data-tr="prep-toggle"][data-value="' + id + '"]')?.getAttribute('aria-pressed') === 'true', plug.id);

  const insurance = saved.prep.find(r => r.title === '海外旅行保険を決める');
  await button('prep-task', insurance.id).click();
  assert.match(await field('title').inputValue(), /海外旅行保険を決める/);
  await submit();
  saved = (await load()).trip;
  const task = saved.prep.find(r => r.id === insurance.id).task;
  assert.match(task, /-\d+$/, 'タスクの ID を準備の行に残す');
  await button('prep-open-task', task).waitFor();
  assert.ok(await page.evaluate(id => !!BY_ID[id] && BY_ID[id].due === '2027-03-20', task), '期限つきの本体のタスクになる');
  assert.ok(saved.prep.find(r => r.id === plug.id).done);
  await shot('prep');

  await button('tab', 'book').click();
  const paper = page.frameLocator('.tr-paper-frame');
  await paper.getByRole('heading', {name: '予約の控え'}).waitFor();
  assert.match(await paper.locator('body').innerText(), /LX-2041[\s\S]*持ち物[\s\S]*☑ 変換プラグ・充電器/);
  await button('tab', 'plan').click();
  assert.match(await app.locator('.tr-entry').filter({hasText: 'ホテル・リスボア・プラザ'}).innerText(), /予約済み LX-2041/);
  // 読み込んだ地図の画像をブラウザに残さず、続く試験の「地図を読み込めない」場面を再現できるようにする。
  await page.reload();
  await app.locator('.tr-timeline').waitFor();
};

// 端末の日付を出発前・旅行中にして、一覧のいちばん上の案内と今日の旅程を確かめる。
module.exports.today = async function checkTravelToday({page, origin, app, button, field, submit, shot}) {
  await page.clock.setFixedTime(new Date(2027, 2, 20, 9, 0));
  await page.goto(origin + '/#/travel-planner');
  await page.evaluate(() => sessionStorage.removeItem('travel-planner-location'));
  await page.reload();
  const card = app.locator('.tr-today');
  await card.getByText('出発まで あと 14 日').waitFor();
  assert.match(await card.innerText(), /次の準備/);
  await page.clock.setFixedTime(new Date(2027, 3, 4, 10, 0));
  await page.reload();
  await card.getByRole('heading', {name: /2日目/}).waitFor();
  const next = card.locator('.tr-today-next');
  assert.match(await next.innerText(), /10:30[\s\S]*ジェロニモス修道院/, '今の時刻の後の予定を次に出す');
  assert.equal(await card.locator('.tr-today-steps [data-state="done"]').count(), 1);
  await shot('today');
  await page.setViewportSize({width: 390, height: 844});
  assert.ok(await app.evaluate(el => el.scrollWidth <= el.clientWidth + 2), 'スマホでも幅に収まる');
  assert.ok(await card.evaluate(el => el.previousElementSibling?.matches('.tr-mast')), 'スマホでも見出しのすぐ下に今日の予定を出す');
  await shot('today-mobile');
  await page.setViewportSize({width: 1380, height: 960});
  await card.locator('[data-tr="today-open"]').click();
  await app.locator('.tr-days [data-today="true"][aria-pressed="true"]').waitFor();
  const upcoming = app.locator('.tr-timeline .tr-entry[data-now="next"]');
  assert.match(await upcoming.innerText(), /ジェロニモス修道院/);
  await button('home').click();
  await card.locator('[data-tr="today-spend"]').click();
  await field('amount').fill('4');
  await field('title').fill('修道院前のコーヒー');
  assert.equal(await field('day').inputValue(), '2', '旅行中は今日の日に記録する');
  await submit();
  await app.locator('.tr-spend li').filter({hasText: '修道院前のコーヒー'}).waitFor();
  await button('home').click();
};

// 1日の流れ：見本の終了時刻と移動、空き時間、休業日。編集で時間を詰めると間に合わない印が出る。
module.exports.flow = async function checkTravelFlow({page, app, button, dialog, field, submit, load, shot}) {
  await button('tab', 'plan').click();
  await button('day', '1').click();
  const legs = app.locator('.tr-timeline .tr-leg');
  assert.match(await legs.first().innerText(), /徒歩 20分[\s\S]*空き 2時間40分/);
  assert.match(await app.locator('.tr-day-title small').innerText(), /10:00〜17:00 · 移動 計45分/);
  await button('item', 'l-view').click();
  await field('time').fill('11:10');
  await submit();
  const view = app.locator('.tr-timeline .tr-entry').filter({hasText: 'サンタ・ルジア展望台'});
  assert.match(await view.locator('.tr-warn').innerText(), /11:00まで.*移動20分で間に合いません（10分不足）/);
  await shot('flow');
  await button('day', '3').click();
  assert.match(await app.locator('.tr-timeline .tr-warn').innerText(), /月曜日は休業日の可能性/, '4/5(月)はファド博物館の休館日');
  const saved = (await load()).trip;
  assert.equal(saved.items.find(i => i.id === 'l-view').end, '15:00');
  const paper = await page.evaluate(t => TravelBook.documentHtml(t), saved);
  assert.ok(paper.includes('↓ 徒歩 20分') && paper.includes('–15:00'), 'しおりにも終了時刻と移動を載せる');
  await page.reload();
  await app.locator('.tr-timeline').waitFor();
};

// 費用：支出を記録して見積と比べ、未入力の予定から編集を開く。
module.exports.costs = async function checkTravelCosts({page, app, button, dialog, field, submit, load, shot}) {
  await button('spend-add').first().click();
  await field('amount').fill('12.5');
  await field('title').fill('ベレンの昼食');
  await field('kind').selectOption('food');
  await field('day').selectOption('2');
  await field('item').selectOption('l-pastry');
  await submit();
  await button('spend-add').first().click();
  await field('amount').fill('3000');
  await field('priceCurrency').selectOption('JPY');
  await field('title').fill('空港で買った交通カード');
  await field('kind').selectOption('move');
  await field('day').selectOption('0');
  await submit();
  const spend = (await load()).trip.spend;
  assert.equal(spend.length, 2);
  assert.deepEqual(spend.map(s => [s.day, s.item, s.priceCurrency]), [[2, 'l-pastry', null], [0, '', 'JPY']]);
  assert.match(await app.locator('.tr-actual-card strong').innerText(), /5,250/, '12.5 EUR × 180円 ＋ 3,000円');
  assert.match(await app.locator('.tr-day-costs tbody tr').filter({hasText: '出発前'}).innerText(), /3,000/);
  assert.match(await app.locator('.tr-spend li').first().innerText(), /2日目[\s\S]*パステイス・デ・ベレン[\s\S]*ベレンの昼食/);
  await button('cost-missing').first().click();
  const missing = app.locator('.tr-ledger > button');
  assert.ok(await missing.count() > 0);
  assert.equal(await app.locator('.tr-ledger > button:not([data-missing])').count(), 0, '未入力の予定だけを並べる');
  await missing.first().click();
  await field('amount').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state: 'detached'});
  await button('cost-missing').first().click();
  assert.match(await app.locator('.tr-actual-card').innerText(), /記録した日の見積と比べて/);
  // 割り勘：3人で行き、昼食は田中が全員分、交通カードは佐藤が田中と2人分を立て替えた。
  await button('members').click();
  await field('members').fill('田中\n佐藤\n鈴木');
  await submit();
  const spendRow = title => app.locator('.tr-spend li').filter({hasText: title}).locator('[data-tr="spend-edit"]');
  await spendRow('ベレンの昼食').click();
  await field('paidBy').selectOption('田中');
  await submit();
  await spendRow('空港で買った交通カード').click();
  await field('paidBy').selectOption('佐藤');
  await dialog.locator('[name="split"][value="鈴木"]').uncheck();
  await submit();
  const split = app.locator('.tr-split');
  const transfer = split.locator('.tr-transfers li');
  assert.equal(await transfer.count(), 1);
  assert.match(await transfer.innerText(), /鈴木[\s\S]*佐藤[\s\S]*750/, '12.5€×180=2,250円を3人、3,000円を2人で割る');
  const saved = (await load()).trip;
  assert.deepEqual(saved.members, ['田中', '佐藤', '鈴木']);
  assert.equal(saved.travelers, 3, 'メンバーが人数より多ければ人数を合わせる');
  assert.deepEqual(saved.spend.find(x => x.title === '空港で買った交通カード').split, ['田中', '佐藤']);
  await shot('split');
  await transfer.locator('[data-tr="settle"]').click();
  await split.getByText('精算は済んでいます').waitFor();
  assert.equal((await load()).trip.settlements[0].amount, 750);
  await shot('costs');
  const viewport = page.viewportSize();
  await page.setViewportSize({width: 390, height: 844});
  assert.ok(await app.evaluate(el => el.scrollWidth <= el.clientWidth + 2), 'スマホでも費用が幅に収まる');
  await shot('costs-mobile');
  await page.setViewportSize(viewport);
};

// アルバム：撮影日時と位置のある写真を予定に結びつけ、旅程の予定の下から開く。
module.exports.album = async function checkTravelAlbumLink({page, app, button, dialog, field, submit, shot}) {
  const withExif = require('./travel-exif.cjs');
  await app.locator('.tr-today [data-tr="today-open"]').click();
  await button('tab', 'album').click();
  const pixels = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 480; c.height = 360;
    const g = c.getContext('2d'); g.fillStyle = '#c98b52'; g.fillRect(0, 0, 480, 360); g.fillStyle = '#f4e6c9'; g.fillRect(60, 80, 360, 200);
    return c.toDataURL('image/jpeg', .9).split(',')[1];
  });
  const plain = Buffer.from(pixels, 'base64');
  await app.locator('[data-al="add"]').click();
  await dialog.locator('[data-al-files]').setInputFiles([
    {name: 'cloister.jpg', mimeType: 'image/jpeg', buffer: withExif(plain, {taken: '2027:04:04 11:05:30', lat: 38.6980, lon: -9.2066})},
    {name: 'unknown.jpg', mimeType: 'image/jpeg', buffer: plain},
  ]);
  await dialog.getByText(/撮影日時あり 1枚（予定に結びつく 1枚）/).waitFor();
  assert.equal(await field('item').inputValue(), 'auto');
  await submit();
  const cards = app.locator('[data-al-open]');
  await page.waitForFunction(() => document.querySelectorAll('[data-al-open]').length === 2);
  const linked = cards.filter({hasText: 'ジェロニモス修道院'});
  assert.match(await linked.innerText(), /11:05/);
  assert.match(await app.locator('.tr-al-day h3').filter({hasText: '2日目'}).innerText(), /2日目 · 2027年4月4日/);
  await shot('album-link');
  await linked.click();
  const viewer = page.locator('.tr-al-viewer[open]');
  await viewer.getByText('ジェロニモス修道院').waitFor();
  await viewer.locator('[data-al="plan"]').click();
  await viewer.waitFor({state: 'detached'});
  const strip = app.locator('.tr-entry').filter({hasText: 'ジェロニモス修道院'}).locator('[data-al-strip]');
  await strip.locator('img[src^="data:image/jpeg"]').waitFor();
  assert.equal(await app.locator('[data-al-strip]').count(), 1, '日時の無い写真は予定に結びつけない');
  await shot('plan-photos');
  await strip.click();
  await viewer.locator('img').waitFor();
  await viewer.locator('[data-al="close"]').click();
  // iPhone の HEIC：Chromium は開けないので編集サーバーが JPEG に変換し、撮影情報から予定に結びつける。
  const heic = process.platform === 'darwin' && makeHeic(withExif(plain, {taken: '2027:04:04 13:12:00', lat: 38.6975, lon: -9.2031}));
  if (heic) {
    await button('tab', 'album').click();
    await app.locator('[data-al="add"]').click();
    await dialog.locator('[data-al-files]').setInputFiles({name: 'IMG_2041.HEIC', mimeType: 'image/heic', buffer: heic});
    await dialog.getByText(/撮影日時あり 1枚（予定に結びつく 1枚）/).waitFor();
    const converted = page.waitForResponse(r => r.url().endsWith('/api/travel-photo-convert') && r.status() === 200);
    await submit();
    await converted;
    await page.waitForFunction(() => document.querySelectorAll('[data-al-open]').length === 3);
    const pastry = cards.filter({hasText: 'パステイス・デ・ベレン'});
    assert.match(await pastry.innerText(), /13:12/);
    await pastry.locator('img[src^="data:image/jpeg"]').waitFor();
  }
  await button('home').click();
};

// Mac の sips で JPEG を本物の HEIC にする（撮影情報は引き継がれる）。作れなければ null。
function makeHeic(jpeg) {
  const {execFileSync} = require('node:child_process');
  const {mkdtempSync, writeFileSync, readFileSync, rmSync} = require('node:fs');
  const dir = mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'heic-'));
  try {
    writeFileSync(dir + '/in.jpg', jpeg);
    execFileSync('sips', ['-s', 'format', 'heic', dir + '/in.jpg', '--out', dir + '/out.heic'], {stdio: 'ignore'});
    return readFileSync(dir + '/out.heic');
  } catch { return null; } finally { rmSync(dir, {recursive: true, force: true}); }
}

// 旅先の候補：AI が保存した写真つきの候補が「旅先を探す」の先頭に並び、詳細から旅をつくる。
module.exports.ideas = async function checkTravelIdeas({page, origin, app, button, dialog, submit, shot}) {
  const {randomUUID} = require('node:crypto');
  const headers = {'X-Focus': '1'};
  const image = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 640; c.height = 400;
    const g = c.getContext('2d'), sky = g.createLinearGradient(0, 0, 0, 400);
    sky.addColorStop(0, '#f6c28b'); sky.addColorStop(1, '#3f6f8f'); g.fillStyle = sky; g.fillRect(0, 0, 640, 400);
    g.fillStyle = '#7a3b2e'; for (let x = 0; x < 640; x += 46) g.fillRect(x, 250 - (x % 3) * 18, 38, 150);
    return c.toDataURL('image/jpeg', .8);
  });
  const ideaOf = (name, more = {}) => ({id: randomUUID(), name, country: 'ポルトガル', english: name === 'ポルト' ? 'Porto' : 'Sintra',
    theme: '川沿いの坂の街', why: '鉄道で移動でき、静かな街歩きの希望に合う。', season: '5〜9月', days: 3, budget: 210000,
    budgetNote: '東京発の往復航空券と2泊を含む', currency: 'EUR', highlights: ['ドウロ川の夕景', 'アズレージョの駅'],
    sources: [{title: '試験用の観光局', url: 'https://example.org/porto'}], checked: '2026-12-02', ...more});
  const porto = ideaOf('ポルト'), sintra = ideaOf('シントラ');
  for (const [idea, photo] of [[porto, {image, alt: '夕暮れの川沿いの家並み', credit: '試験の撮影者 · CC BY 4.0', source: 'https://example.org/photo', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/'}], [sintra]]) {
    const r = await page.request.post(origin + '/api/travel-idea-save', {headers, data: {idea, expected: 0, ...(photo ? {photo} : {})}});
    assert.equal(r.status(), 200, await r.text());
  }
  await page.reload();
  const first = app.locator('.tr-gallery .tr-edition').first();
  await first.locator('.tr-idea-badge').waitFor();
  await app.locator('.tr-idea img[src^="data:image/jpeg"]').waitFor();
  assert.equal(await app.locator('.tr-idea').count(), 2, '候補は見本の前に並ぶ');
  assert.equal(await app.locator('.tr-idea .tr-idea-credit').innerText(), '試験の撮影者 · CC BY 4.0', 'カードの写真にも撮影者を出す');
  await button('compare').click();
  assert.match(await app.locator('.tr-idea').filter({hasText: 'Porto'}).innerText(), /5〜9月[\s\S]*3日間[\s\S]*1人 約￥210,000/);
  await shot('ideas');
  await button('compare').click();
  await button('idea', sintra.id).click();
  const detail = page.locator('.tr-idea-dialog[open]');
  await detail.locator('[data-act="remove"]').click();
  await page.locator('dialog.ask-ok button[value="ok"]').click();   // DSUI.confirm（本体の画面では本体の確かめる）
  await detail.waitFor({state: 'detached'});
  assert.equal(await app.locator('.tr-idea').count(), 1);
  await button('idea', porto.id).click();
  assert.match(await detail.innerText(), /鉄道で移動でき[\s\S]*ドウロ川の夕景/);
  assert.equal(await detail.getByRole('link', {name: /試験用の観光局/}).getAttribute('href'), 'https://example.org/porto');
  await detail.locator('[data-act="create"]').click();
  await app.getByRole('heading', {name: 'ポルトの旅'}).waitFor();
  assert.match(await app.locator('.tr-trip-banner > img').getAttribute('src'), /^data:image\/jpeg;base64,/);
  assert.match(await app.locator('.tr-banner-credit').innerText(), /試験の撮影者/);
  await button('home').click();
  await app.locator('.tr-idea .tr-idea-badge').filter({hasText: '旅にした'}).waitFor();
  await button('idea', porto.id).click();
  await detail.locator('[data-act="trip"]').waitFor();
  await page.keyboard.press('Escape');
  await button('consult', 'ideas').click();
  const sent = page.waitForRequest(req => req.url().endsWith('/api/chat') && req.method() === 'POST' && req.postDataJSON()?.message?.includes('idea-save'));
  await submit();
  assert.match((await sent).postDataJSON().message, /行き先の候補を探してください/);
};
