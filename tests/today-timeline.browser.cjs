// Run with tests/code-viewer-server.py and the browser arguments in docs/code-structure.md.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ timezoneId: 'Asia/Tokyo', reducedMotion: 'reduce' });
    page.setDefaultTimeout(4000);
    await page.addInitScript(() => localStorage.setItem('focus-today-view', 'work'));

    let finishActivity;
    const activityDates = [];
    const activityPending = new Promise(resolve => { finishActivity = resolve; });
    await page.route('**/api/activity?date=*', async route => {
      activityDates.push(new URL(route.request().url()).searchParams.get('date'));
      await activityPending;
      await route.fulfill({ json: { blocks: [
        { s: 0, e: 15, title: 'Midnight work' },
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

    await timeline.evaluate(el => { el.scrollTop = 0; });
    await page.evaluate(() => render(false));
    finishActivity();
    await timeline.locator('.tl-act').first().waitFor();
    assert.equal(await timeline.evaluate(el => el.scrollTop), 0, 'keep midnight visible through a redraw and activity load');
    await timeline.getByText('00:00', { exact: true }).waitFor();

    await page.evaluate(() => { location.hash = '#/week'; });
    await timeline.waitFor({ state: 'detached' });
    await page.evaluate(() => { location.hash = '#/today'; });
    await markerIsInView();

    await page.goto(origin + '/?today=2026-11-23&now=11:45#/today');
    await markerIsInView();
    await page.locator('[data-vday="2026-11-24"]').click();
    await timeline.getByText('00:00', { exact: true }).waitFor();
    assert.equal(await timeline.locator('.tl-now').count(), 0, 'another day has no current-time marker');
    await page.locator('[data-vday="2026-11-23"]').click();
    await markerIsInView();

    const actualToggle = page.getByRole('checkbox', { name: /実績を表示|Show actuals/ });
    const personal = page.locator('.personal-tl-scroll');
    await page.locator('[data-today-view="personal"]').click();
    assert.equal(await actualToggle.isChecked(), true, 'actuals are visible by default in personal time as well');
    await personal.locator('.tl-act[title*="Midnight work"]').waitFor();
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
    const count = activityDates.length;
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
    await page.locator('.day-strip [data-vday=""]').click();
    assert.equal(await page.locator('.ds-day.today').getAttribute('aria-pressed'), 'true');
    await page.locator('[data-today-view="work"]').click();
    assert.ok(await timeline.evaluate(el => el.scrollWidth <= el.clientWidth), 'work plans and actuals fit at the same width');
    assert.ok(await page.locator('#view').evaluate(el => el.scrollWidth <= el.clientWidth), 'today has no horizontal page overflow');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
