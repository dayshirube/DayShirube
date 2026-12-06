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
    await page.goto(origin + '/?today=2026-12-04#/today');
    await page.locator('#view[data-route="today"]').waitFor();
    await page.locator('.topbar [data-screen-columns-open]').press('Enter');
    await page.getByRole('button', { name: '3列', exact: true }).click();

    const grid = page.locator('.screen-columns-grid');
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
    await page.getByRole('combobox', { name: '列 2 の画面' }).selectOption('week');
    await page.getByRole('combobox', { name: '列 3 の画面' }).selectOption('chat');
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

    await page.getByRole('combobox', { name: '左の画面' }).selectOption('chat');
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
    await grid.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    const last = await page.locator('#screen-column-3').boundingBox();
    const host = await grid.boundingBox();
    assert.ok(last.x + last.width <= host.x + host.width + 1, 'the last column remains reachable by scrolling');
    if (process.argv[5]) await page.screenshot({ path: process.argv[5] });

    await page.getByRole('button', { name: '1列', exact: true }).click();
    assert.equal(await page.locator('body > .shell .sidebar').isVisible(), true);
    assert.deepEqual(errors, []);
    console.log('Split layout fits short windows, date strip stays inside its pane, chat controls remain visible, and every column is reachable');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
