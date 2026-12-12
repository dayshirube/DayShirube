// Run against tests/code-viewer-server.py; the optional fifth argument is a screenshot path.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('focus-today-view', 'personal'));
    await page.addInitScript(() => localStorage.setItem('focus-cl-agent', 'codex-api'));
    await page.route('**/api/claude?**', route => route.fulfill({ json: {
      sessions: [], by_task: {},
      tabs: [
        { id: 'codex-api', label: 'DayShirube AI', ok: true },
        { id: 'claude', label: 'Claude Code', ok: true },
        { id: 'codex', label: 'Codex', ok: true },
        { id: 'antigravity', label: 'Antigravity', ok: true },
      ],
    } }));
    await page.goto(origin + '/?today=2026-12-04#/today');
    await page.locator('#view[data-route="today"]').waitFor();
    await page.locator('.topbar [data-screen-columns-open]').press('Enter');
    await page.getByRole('button', { name: '3列', exact: true }).click();

    const grid = page.locator('.screen-columns-grid');
    const choose = async (column, name) => {
      const pick = page.locator(`#screen-column-${column} [data-screen-route]`);
      await pick.locator('.ds-pick-btn').click();
      await pick.locator(`[role="option"][data-v="${name}"]`).click();
    };
    const waitForGridBottom = () => page.waitForFunction(() => Math.abs(
      document.querySelector('.screen-columns-grid').getBoundingClientRect().bottom - document.documentElement.clientHeight,
    ) <= 1);
    await waitForGridBottom();

    await page.setViewportSize({ width: 1100, height: 620 });
    const dates = page.locator('.personal-date-nav .day-strip');
    assert.equal(await dates.locator('[data-vday]:not([data-vday=""])').count(), 7);
    assert.ok(await dates.evaluate(el => el.getBoundingClientRect().right <= document.querySelector('#view').getBoundingClientRect().right + 1),
      'the personal schedule date strip stays inside the left column');
    assert.ok(await page.locator('#view').evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'the left view has no horizontal overflow');

    await page.evaluate(() => document.documentElement.dataset.nav = 'icons');
    await page.setViewportSize({ width: 1024, height: 640 });
    assert.ok(await grid.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'all three columns fit with the icon sidebar');
    const left = page.locator('#screen-column-1');
    const columnTop = (await left.boundingBox()).y;
    const countTop = (await left.getByRole('button', { name: '3列', exact: true }).boundingBox()).y;
    assert.ok(columnTop <= 16 && countTop - columnTop < 12, 'column controls share the header with the screen picker');
    await choose(2, 'calendar');
    await choose(3, 'chat');
    const right = page.frameLocator('.screen-column iframe').nth(1);
    const embeddedInput = right.locator('.chat-input');
    await embeddedInput.waitFor();
    assert.ok(await right.locator('.chat-side.rail').evaluate(el => el.getBoundingClientRect().height < 90),
      'the collapsed chat list in a narrow embedded pane is a short toolbar');
    assert.ok(await embeddedInput.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight),
      'the embedded chat composer is immediately visible');
    assert.ok(await right.locator('.chat-sugg .chip').evaluateAll(chips => chips.length > 0 && chips.every(chip => {
      const inner = chip.closest('.chat-log').getBoundingClientRect();
      const box = chip.getBoundingClientRect();
      return chip.scrollWidth <= chip.clientWidth + 1 && box.left >= inner.left && box.right <= inner.right;
    })), 'chat suggestion labels wrap without clipping');

    await choose(1, 'chat');
    await page.setViewportSize({ width: 820, height: 700 });
    await page.locator('#view[data-route="chat"] .chat-input').waitFor();
    await waitForGridBottom();
    assert.ok(await page.locator('#view .chat-side.rail').evaluate(el => el.getBoundingClientRect().height < 90));
    assert.ok(await page.locator('#view .chat-input').evaluate(el => el.getBoundingClientRect().bottom <=
      document.querySelector('.screen-column-main').getBoundingClientRect().bottom));
    assert.equal(await page.locator('body > .shell .sidebar').isVisible(), false, 'the mobile navigation does not cover split panes');
    const week = page.frameLocator('.screen-column iframe').first();
    const weekRange = week.locator('.calendar-head h1 > .muted');
    assert.ok(await weekRange.evaluate(el => el.getClientRects().length === 1), 'the week’s date range stays together');
    assert.ok(await week.locator('#view').evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'weekly panel headings fit the narrow column');
    const weekTabs = await week.locator('.calendar-tools .sub-seg').boundingBox();
    const weekControls = await week.locator('.calendar-tools .calendar-controls').boundingBox();
    assert.ok(Math.abs(weekTabs.y - weekControls.y) <= 4, 'calendar tabs and date navigation fit on the same row');
    await grid.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    const last = await page.locator('#screen-column-3').boundingBox();
    const host = await grid.boundingBox();
    assert.ok(last.x + last.width <= host.x + host.width + 1, 'the last column remains reachable by scrolling');
    await page.setViewportSize({ width: 1440, height: 760 });
    await choose(1, 'claude');
    const usage = page.locator('#view[data-route="claude"]');
    const period = usage.locator('.cl-period');
    const refresh = usage.locator('.cl-refresh-tools [data-cl-refresh]');
    const details = usage.locator('[data-cl-usage-details]');
    await details.waitFor();
    const row = async (control) => {
      const { y, height } = await control.boundingBox();
      return y + height / 2;
    };
    assert.ok(Math.abs(await row(refresh) - await row(period)) <= 2, 'range is beside refresh when it fits');
    assert.ok(Math.abs(await row(period) - await row(details)) <= 2, 'range and its details share the same row');
    const statTops = await usage.locator('.stats > .stat').evaluateAll(items => items.map(el => el.offsetTop));
    assert.ok(statTops[0] === statTops[1] && statTops[2] > statTops[1], 'summary cards use two columns instead of squeezing all four together');
    await period.getByRole('button', { name: '7日', exact: true }).click();
    assert.equal(await period.getByRole('button', { name: '7日', exact: true }).getAttribute('aria-pressed'), 'true');
    if (process.argv[5]) await page.screenshot({ path: process.argv[5] });
    await page.setViewportSize({ width: 1024, height: 640 });
    assert.ok(await row(details) > await row(refresh), 'details wrap below refresh in a narrow column');
    assert.ok(await usage.locator('.cl-head-tools').evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'the wrapped toolbar fits its column');
    assert.ok(await usage.locator('.stats .stat-value').evaluateAll(values => values.every(el => el.scrollWidth <= el.clientWidth + 1)), 'values fit in narrow summary cards');
    await details.click();
    await page.locator('#drawer.open').getByText('プラン・集計範囲', { exact: true }).waitFor();
    await page.locator('#drawerClose').click();
    await page.locator('#drawer.open').waitFor({ state: 'detached' });

    await page.setViewportSize({ width: 1440, height: 760 });
    await choose(1, 'today');
    await page.locator('[data-today-view="work"]').click();
    await choose(3, 'retro');
    for (const view of [page.locator('#view[data-route="today"]'), right.locator('#view[data-route="retro"]')]) {
      const cards = view.locator('.stats .stat');
      await cards.first().waitFor();
      const tops = await cards.evaluateAll(items => items.map(el => el.offsetTop));
      assert.ok(tops[0] === tops[1] && tops[2] > tops[1], 'today and review summaries use the column width');
    }
    await page.getByRole('button', { name: '1列', exact: true }).click();
    assert.equal(await page.locator('body > .shell .sidebar').isVisible(), true);
    assert.deepEqual(errors, []);
    console.log('Split layout fits short windows, date strip stays inside its pane, chat controls remain visible, and every column is reachable');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
