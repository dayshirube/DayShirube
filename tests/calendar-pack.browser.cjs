// 新規の試験用ワークスペースで実行する。カレンダーを入れ、最後に初期状態に戻す。
// Server: tests/code-viewer-server.py --chat-agents --starter-packs
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4];
    assert.ok(origin, '新規の試験用サーバーを指定する');
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin + '/#/packs');
    await page.waitForFunction(() => typeof D !== 'undefined' && D.packs?.length);
    // A new workspace starts with a few packs: take them out first, so that this one is added to an empty app
    await page.evaluate(async () => { for (const p of D.packs.filter(p => p.official && p.owned)) await api('/api/packs', { action: 'uninstall', id: p.id }); });
    await page.goto(origin);
    await page.reload();
    const install = page.getByRole('button', { name: '追加', exact: true }).and(page.locator('[data-pack-install="calendar"]')).first();   // おすすめ枠・注目・一覧に同じボタンがある（隠れたスライドは役割の一覧に出ない）
    await install.waitFor();
    assert.deepEqual(await page.evaluate(() => D.packs.filter(p => p.enabled).map(p => p.id)), []);
    assert.equal(await page.evaluate(() => typeof VIEWS.week), 'undefined');
    const nav = page.locator('#nav a[data-route="calendar"]');
    assert.ok(await nav.isHidden());
    await install.click();
    await page.waitForFunction(() => typeof D !== 'undefined' && D.packs?.find(p => p.id === 'calendar')?.enabled);   // 入れると読み直す
    assert.deepEqual(await page.evaluate(() => D.packs.filter(p => p.enabled).map(p => p.id)), ['calendar']);
    // The page is loading again: the sidebar points to the first screen of the group, the week, once it has started
    await page.waitForFunction(() => document.querySelector('#nav a[data-route="calendar"]')?.getAttribute('href') === '#/week');
    await page.mouse.move(5, 130);
    await nav.click();
    await page.locator('#view[data-route="week"] .week').waitFor();
    await page.locator('[data-week="1"]').click();
    await page.waitForFunction(() => state.weekOffset === 1);
    await page.locator('[data-week="0"]').click();
    const weekends = page.locator('[data-week-weekends]');
    const before = await weekends.getAttribute('aria-pressed') === 'true';
    await weekends.click();
    await page.waitForFunction(before => D.ui.week_show_weekends !== before, before);
    assert.equal(await page.locator('.day-col').count(), before ? 5 : 7);
    await page.reload();
    await page.locator('.day-col').first().waitFor();
    assert.equal(await page.locator('.day-col').count(), before ? 5 : 7);
    // Weeks run from Sunday to Saturday, and the five-day view keeps Monday to Friday
    const columns = () => page.locator('.day-col').evaluateAll(cols => cols.map(col => new Date(col.dataset.weekDate + 'T00:00').getDay()));
    const week = [0, 1, 2, 3, 4, 5, 6];
    assert.deepEqual(await columns(), before ? week.slice(1, 6) : week);
    await weekends.click();
    await page.waitForFunction(before => D.ui.week_show_weekends === before, before);
    assert.deepEqual(await columns(), before ? week : week.slice(1, 6));
    // On a Sunday, "this week" is the week that starts that day; on a Saturday, the one that ends
    for (const [day, first] of [['2026-11-28', '2026-11-22'], ['2026-11-29', '2026-11-29']]) {
      await page.goto(`${origin}/?today=${day}#/week`);
      await page.locator('.day-col').first().waitFor();
      assert.equal(await page.evaluate(() => iso(addDays(pd(document.querySelector('.day-col').dataset.weekDate), D.ui.week_show_weekends ? 0 : -1))), first);
    }
    // Sundays and holidays share one color, Saturdays have another, and weekdays keep the normal one (Nov 23 is a holiday)
    const color = async selector => {
      await page.locator(selector).first().waitFor();
      return page.evaluate(selector => getComputedStyle(document.querySelector(selector)).color, selector);   // in one step: a redraw replaces the element
    };
    await page.goto(origin + '/?today=2026-11-25#/week');
    await page.locator('[data-week-date="2026-11-23"]').waitFor();
    const holiday = page.locator('[data-week-date="2026-11-23"] .day-head > div');
    assert.equal(await holiday.getAttribute('title'), '勤労感謝の日');
    const red = await color('[data-week-date="2026-11-23"] .dnum');
    assert.notEqual(red, await color('[data-week-date="2026-11-24"] .dnum'));
    await page.getByRole('tab', { name: '月', exact: true }).click();
    const cell = day => color(`.cal-cell[data-day="2026-11-${day}"] .cal-num > b`);
    assert.equal(await cell(23), red);
    assert.equal(await cell(22), red);
    assert.equal(await color('.cal-wd'), red);
    const [saturday, weekday] = [await cell(21), await cell(24)];
    assert.equal(new Set([red, saturday, weekday]).size, 3);
    assert.equal(await color('.cal-wd:nth-child(7)'), saturday);
    assert.equal(await cell(25), 'rgb(255, 255, 255)', 'today keeps its own mark');
    // January 2027 needs a sixth week, and its last row is full; January 1 is a day off without listing it in the profile
    await page.goto(origin + '/?today=2027-01-12#/calendar');
    await page.locator('.cal-cell.holiday[data-day="2027-01-01"] .cal-hol').waitFor();
    assert.equal(await page.locator('.cal-cell').count(), 42);
    assert.equal(await page.evaluate(() => isWork(pd('2027-01-01'))), false);
    await page.goto(origin + '/#/week');
    await page.locator('.day-col').first().waitFor();

    await page.getByRole('tab', { name: '月', exact: true }).click();
    assert.equal(await page.locator('.cal-wd').allInnerTexts().then(names => names.join('')), '日月火水木金土');
    assert.ok(await page.locator('.cal-cell').evaluateAll(cells => cells.every((cell, i) => new Date(cell.dataset.day + 'T00:00').getDay() === i % 7)));
    const widths = await page.locator('.cal-wd').evaluateAll(cells => cells.map(cell => cell.offsetWidth));
    assert.ok(Math.abs(widths[0] - widths[6]) <= 1 && widths[5] > widths[6] + 20, `only Sunday and Saturday are narrow: ${widths}`);
    await page.locator('[data-month="1"]').click();
    await page.waitForFunction(() => state.monthOffset === 1);
    await page.locator('[data-month="0"]').click();
    await page.locator('.cal-cell.today').click();
    await page.locator('#drawer.open .d-title').waitFor();
    await page.locator('#drawerClose').click();
    await page.getByRole('tab', { name: '長期', exact: true }).click();
    await page.locator('.gantt').waitFor();
    await page.locator('[data-long="list"]').click();
    await page.waitForFunction(() => state.longMode === 'list' && !document.querySelector('.gantt'));
    await page.reload();
    await page.locator('#view[data-route="long"] .gantt').waitFor();
    assert.equal(await nav.getAttribute('href'), '#/long');
    await page.goto(origin + '/#/packs?tab=installed');
    // The switch only pauses a built-in pack. Removing it is in the "…" menu, with a question first.
    const card = page.locator('.pk-row[data-pk-doc="calendar"]');
    await card.getByLabel('「カレンダー」のその他の操作').click();
    await card.getByRole('button', { name: '外す' }).click();
    const ask = page.getByRole('dialog').filter({ hasText: '「カレンダー」を外しますか？' });
    await ask.getByText('記録は残ります。').waitFor();
    await ask.getByRole('button', { name: '外す', exact: true }).click();
    await page.waitForFunction(() => typeof VIEWS !== 'undefined' && typeof VIEWS.week === 'undefined' && !D.packs.some(p => p.enabled));
    await nav.waitFor({ state: 'hidden' });
    await page.locator('#nav a[data-route="calendar"][hidden]').waitFor({ state: 'attached' });
    await page.goto(origin + '/#/week');
    await install.waitFor();
    assert.deepEqual(errors, []);
    console.log('初期画面・インストール・週/月/長期・日付詳細・設定の保持・削除 OK');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
