// Run with tests/code-viewer-server.py and the browser arguments in docs/code-structure.md.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ timezoneId: 'Asia/Tokyo', reducedMotion: 'reduce', hasTouch: true });
    page.setDefaultTimeout(4000);
    await page.addInitScript(() => localStorage.setItem('focus-today-view', 'work'));

    let finishActivity;
    const activityDates = [];
    const activityPending = new Promise(resolve => { finishActivity = resolve; });
    await page.route('**/api/activity?date=*', async route => {
      activityDates.push(new URL(route.request().url()).searchParams.get('date'));
      await activityPending;
      await route.fulfill({ json: { blocks: [
        { s: 0, e: 15, title: 'Midnight work', session: '00000000-0000-4000-8000-000000000001' },
        { s: 10, e: 15, title: 'Midnight follow-up', session: '00000000-0000-4000-8000-000000000002' },
        { s: 690, e: 720, title: 'Midday work' },
      ] } });
    });

    const timeline = page.locator('.tl-scroll');
    const markerIsInView = () => page.waitForFunction(() => {
      const viewport = document.querySelector('.tl-scroll');
      const marker = viewport?.querySelector('.timeline .tl-now');
      if (!marker) return false;
      const { top, bottom } = viewport.getBoundingClientRect();
      const y = marker.getBoundingClientRect().top;
      return viewport.scrollTop > 0 && y > top + 10 && y < bottom;
    });
    await page.goto(origin + '/?now=11:45#/today');
    await markerIsInView();

    // in one step: a redraw in between would leave the old element scrolled and the new one not
    await page.evaluate(() => { document.querySelector('.tl-scroll').scrollTop = 0; render(false); });
    finishActivity();
    await timeline.locator('.tl-act').first().waitFor();
    assert.equal(await timeline.evaluate(el => el.scrollTop), 0, 'keep midnight visible through a redraw and activity load');
    await timeline.getByText('00:00', { exact: true }).waitFor();

    await page.evaluate(() => { location.hash = '#/week'; });
    await timeline.waitFor({ state: 'detached' });
    await page.evaluate(() => { location.hash = '#/today'; });
    await markerIsInView();

    // November 23 is a public holiday; this workspace works on it
    await page.evaluate(() => api('/api/settings', { profile: { name: 'Test', work_start: '09:00', work_end: '17:30', lunch_start: '12:00', lunch_end: '13:00', public_holidays: false } }));
    await page.goto(origin + '/?today=2026-11-23&now=11:45#/today');
    await markerIsInView();
    await page.locator('[data-vday="2026-11-24"]').click();
    await timeline.getByText('00:00', { exact: true }).waitFor();
    assert.equal(await timeline.locator('.tl-now').count(), 0, 'another day has no current-time marker');
    await page.locator('[data-vday="2026-11-23"]').click();
    await markerIsInView();

    const actualToggle = page.getByRole('checkbox', { name: /実績を表示|Show actuals/ });
    const personal = page.locator('.personal-tl-scroll');
    await timeline.getByText('チーム定例', { exact: true }).waitFor();
    await page.locator('[data-today-view="personal"]').click();
    const plans = personal.locator('.personal-timeline');
    assert.equal(await plans.locator('.personal-tl-work').count(), 1, 'show one work block');
    assert.equal(await plans.getByText('チーム定例', { exact: true }).count(), 0);
    const walk = plans.getByRole('button', { name: /朝の散歩/ });
    await walk.tap();
    const details = page.getByRole('dialog', { name: '朝の散歩' });
    await details.getByText(/08:00–08:30/).waitFor();
    await details.getByRole('button', { name: '編集', exact: true }).tap();
    const editor = page.locator('dialog[open]');
    assert.equal(await editor.locator('[name="title"]').inputValue(), '朝の散歩');
    await editor.getByRole('button', { name: 'キャンセル' }).tap();
    await editor.waitFor({ state: 'detached' });
    await plans.locator('[title="17:30–18:00 試作品の確認"]').waitFor();
    await plans.locator('[title="20:00–20:30 副業の原稿作業"]').waitFor();
    assert.equal(await actualToggle.isChecked(), true, 'actuals are visible by default in personal time as well');
    await personal.getByRole('button', { name: /00:00–00:15.*会話 2/ }).tap();
    const personalActivity = page.getByRole('dialog', { name: '作業フォルダ外' });
    await personalActivity.getByRole('button', { name: '会話: Midnight work' }).waitFor();
    assert.equal(await personalActivity.locator('select[name=session]').inputValue(), '00000000-0000-4000-8000-000000000001');
    await personalActivity.getByRole('button', { name: 'キャンセル' }).tap();
    await personalActivity.waitFor({ state: 'detached' });
    assert.equal(await personal.locator('.tl-act[title*="Midday work"]').count(), 0);
    const alignment = await personal.evaluate(el => ({
      plan: el.querySelector('.personal-timeline .tl-now').getBoundingClientRect().top,
      actual: el.querySelector('.tl-actual .tl-now').getBoundingClientRect().top,
    }));
    assert.ok(Math.abs(alignment.plan - alignment.actual) < 1, 'the same time aligns across both columns');
    assert.equal(await personal.locator('.tl-hour').getByText('00:00', { exact: true }).count(), 1, 'the personal time axis covers overnight activity');

    const planWidth = () => personal.locator('.personal-timeline').evaluate(el => el.offsetWidth);
    const shownWidth = await planWidth();
    await personal.evaluate(el => { el.scrollTop = 800; });
    const minuteAtTop = () => personal.evaluate(el => Number(el.dataset.start) + el.scrollTop / PERSONAL_MINUTE_PX);
    const beforeToggle = await minuteAtTop();
    await actualToggle.focus();
    await actualToggle.press('Space');
    assert.equal(await actualToggle.isChecked(), false);
    assert.equal(await personal.locator('.tl-actual').count(), 0);
    assert.ok(await planWidth() > shownWidth, 'plans fill the available width when actuals are hidden');
    assert.ok(Math.abs(await minuteAtTop() - beforeToggle) < 1, 'toggling retains the time in view');
    await page.locator('[data-today-view="work"]').click();
    assert.equal(await timeline.locator('.tl-actual').count(), 0, 'the same preference applies to work hours');
    await timeline.getByText('チーム定例', { exact: true }).waitFor();
    await timeline.getByRole('button', { name: /副業の原稿作業を編集/ }).waitFor();
    await page.locator('[data-today-view="personal"]').click();
    // Weeks run from Sunday to Saturday: Sunday the 29th opens the next week
    const stripDays = () => page.locator('.day-strip .ds-day').evaluateAll(days => days.map(day => day.dataset.vday));
    assert.deepEqual(await stripDays(), ['22', '23', '24', '25', '26', '27', '28'].map(day => `2026-11-${day}`));
    await page.locator('.ds-day[data-vday="2026-11-28"]').click();
    await page.locator('.day-strip [data-dstep="1"]').click();
    await page.locator('.ds-day.on[data-vday="2026-11-29"]').waitFor();
    assert.equal((await stripDays())[0], '2026-11-29');
    await plans.locator('[title="23:00–23:15 夜の読書"]').waitFor();
    assert.equal(await plans.locator('.personal-tl-work').count(), 0);
    await page.locator('.personal-list-details summary').click();
    const night = page.locator('.personal-row').filter({ hasText: '夜の読書' });
    assert.match(await night.innerText(), /23:00–23:15/);
    await page.locator('[data-today-view="work"]').click();
    await timeline.getByText('夜の読書', { exact: true }).waitFor();
    const count = activityDates.length;
    await page.locator('.day-strip [data-vday=""]').click();
    await page.locator('[data-vday="2026-11-25"]').click();
    await page.reload();
    await actualToggle.waitFor();
    assert.equal(await actualToggle.isChecked(), false, 'the preference persists after a reload');
    assert.equal(await timeline.locator('.tl-actual').count(), 0);
    assert.equal(activityDates.length, count, 'hidden actuals do not request activity for new dates');
    await actualToggle.check();
    await timeline.locator('.tl-act').first().waitFor();
    assert.equal(await actualToggle.evaluate(el => el === document.activeElement), true);

    await page.setViewportSize({ width: 320, height: 720 });
    await page.locator('[data-today-view="personal"]').click();
    await personal.locator('.tl-act').first().waitFor();
    assert.equal(await personal.evaluate(el => el.scrollWidth <= el.clientWidth), true, 'the two columns fit a narrow window');
    const dates = page.locator('.personal-date-nav .ds-day');
    assert.equal(await dates.count(), 7);
    assert.ok(await dates.evaluateAll(days => days.every(day =>
      day.querySelector('b').scrollWidth <= day.clientWidth + 1
      && day.querySelector('span').scrollWidth <= day.clientWidth + 1)), 'all seven dates and their statuses fit their buttons');
    await dates.last().click();
    assert.equal(await dates.last().getAttribute('aria-pressed'), 'true');
    await page.locator('.day-strip [data-dstep="1"]').click();
    await page.locator('.ds-day.on[data-vday="2026-11-29"]').waitFor();
    const late = plans.locator('[title="23:00–23:15 夜の読書"]');
    await late.waitFor();
    assert.ok(await late.evaluate(el => [...el.children].every(child =>
      child.getBoundingClientRect().top >= el.getBoundingClientRect().top
      && child.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom)),
    'the short holiday event fits its time and title on a narrow screen');
    await page.locator('.day-strip [data-vday=""]').click();
    assert.equal(await page.locator('.ds-day.today').getAttribute('aria-pressed'), 'true');
    await page.locator('[data-today-view="work"]').click();
    assert.ok(await timeline.evaluate(el => el.scrollWidth <= el.clientWidth), 'work plans and actuals fit at the same width');
    assert.ok(await page.locator('#view').evaluate(el => el.scrollWidth <= el.clientWidth), 'today has no horizontal page overflow');
    const activity = timeline.getByRole('button', { name: /00:00–00:15.*会話 2/ });
    await page.route('**/api/chat?session=00000000-0000-4000-8000-000000000002', route => route.fulfill({ json: { history: [] } }));
    await activity.tap();
    const conversations = page.getByRole('dialog', { name: '作業フォルダ外' });
    await conversations.getByRole('button', { name: '会話: Midnight work' }).tap();
    await conversations.getByRole('option', { name: 'Midnight follow-up' }).tap();
    await Promise.all([
      page.waitForRequest(request => new URL(request.url()).searchParams.get('session') === '00000000-0000-4000-8000-000000000002', { timeout: 10000 }),
      conversations.getByRole('button', { name: '会話を開く' }).tap(),
    ]);
    await page.waitForFunction(() => location.hash === '#/chat');

  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
