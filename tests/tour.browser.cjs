// Screen tours on a test server: node tests/tour.browser.cjs <playwright-core> [chromium|-] [URL]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const tour = page.locator('.tour');
    const title = () => page.locator('.tour-card h2').innerText();
    const step = () => page.evaluate(() => TOUR.i);

    // Automated browsers do not get tours unless they ask for them.
    await page.goto(`${base}/#/board`);
    await page.locator('#view .board').waitFor();
    await page.waitForTimeout(1500);
    assert.equal(await tour.count(), 0, 'no tour under automation by default');

    // First visit: the shared tour, then the screen's own tour.
    await page.evaluate(() => { localStorage.setItem('focus-tour-force', '1'); localStorage.removeItem('focus-tour-seen'); localStorage.removeItem('focus-tour-off'); });
    await page.reload();
    await page.locator('.tour-card.intro').waitFor();
    assert.equal(await title(), 'DayShirube の歩き方');
    assert.equal(await page.evaluate(() => document.activeElement.matches('[data-tour-next]')), true, 'the next button has focus');
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('focus-tour-seen'))).then((x) => x.sort()), ['app', 'board']);

    await page.keyboard.press('ArrowRight');
    assert.equal(await title(), '画面の切り替え');
    await page.waitForTimeout(800);
    const fit = await page.evaluate(() => {
      const hole = document.querySelector('.tour-hole').getBoundingClientRect(), nav = document.querySelector('#nav').getBoundingClientRect();
      const card = document.querySelector('.tour-card').getBoundingClientRect();
      const overlap = !(card.right <= hole.left || card.left >= hole.right || card.bottom <= hole.top || card.top >= hole.bottom);
      return { around: hole.left <= nav.left && hole.top <= nav.top && hole.right >= nav.right - 1, overlap,
        shown: getComputedStyle(document.querySelector('.sidebar-dock > .sidebar')).opacity };
    });
    assert.equal(fit.around, true, 'the spotlight surrounds the sidebar');
    assert.equal(fit.overlap, false, 'the bubble does not cover the spotlight');
    if (await page.evaluate(() => tourEdgeLayout())) assert.equal(fit.shown, '1', 'the hover sidebar stays open while explained');

    // Keys stay inside the tour: arrows do not switch the screen's tabs, Tab cycles in the card.
    await page.keyboard.press('ArrowLeft');
    assert.equal(await step(), 0);
    assert.match(page.url(), /#\/board$/);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.tour-card'))), true);

    // Enter and Space move on even when focus left the card; a click on the dimmed screen does too.
    await page.evaluate(() => document.activeElement.blur());
    let before = await step();
    await page.keyboard.press('Enter');
    assert.equal(await step(), before + 1, 'Enter moves on from anywhere');
    await page.locator('[data-tour-next]').focus();
    await page.keyboard.press(' ');
    assert.equal(await step(), before + 2, 'Space on the next button moves exactly one step');
    await page.mouse.click(900, 700);
    assert.equal(await step(), before + 3, 'a click on the dimmed screen moves on');
    await page.locator('.tour-card [data-tour-prev]').focus();
    await page.keyboard.press('Enter');
    assert.equal(await step(), before + 2, 'Enter on Back goes back');
    // The frame surrounds the whole visible search box (icon and key hint included), not only its input.
    assert.equal(await title(), 'まとめて探す');
    await page.waitForTimeout(800);
    assert.equal(await page.evaluate(() => {
      const hole = document.querySelector('.tour-hole').getBoundingClientRect(), box = document.querySelector('.topbar .search').getBoundingClientRect();
      return hole.left <= box.left && hole.top <= box.top && hole.right >= box.right && hole.bottom >= box.bottom;
    }), true);

    // Walk to the end of the shared tour; the last step leads into this screen.
    while (!(await page.locator('[data-tour-next]').innerText()).includes('ボード')) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    assert.equal(await title(), 'ボード');
    await page.keyboard.press('ArrowRight');
    assert.equal(await title(), '4つの列');
    await page.keyboard.press('Escape');
    await tour.waitFor({ state: 'detached' });

    // Seen tours do not come back; the shortcut list replays the current screen.
    await page.reload();
    await page.locator('#view .board').waitFor();
    await page.waitForTimeout(1500);
    assert.equal(await tour.count(), 0, 'a seen tour is not shown again');
    await page.evaluate(() => showKeys());
    await page.locator('[data-tour-replay]').click();
    await page.locator('.tour-card.intro').waitFor();
    assert.equal(await title(), 'ボード');
    await page.locator('#keysDlg').waitFor({ state: 'detached' });   // the shortcut list closes
    await page.locator('.tour-card [data-tour-close]').first().click();
    await tour.waitFor({ state: 'detached' });

    // "Don't show tours" stops automatic tours on other screens.
    await page.evaluate(() => localStorage.removeItem('focus-tour-seen'));
    await page.goto(`${base}/#/memo`);
    await page.locator('[data-tour-off]').click();
    await tour.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => localStorage.getItem('focus-tour-off')), '1');
    await page.goto(`${base}/#/retro`);
    await page.waitForTimeout(1500);
    assert.equal(await tour.count(), 0);

    // A screen that rewrites its own URL keeps the tour open; leaving the screen closes it.
    await page.evaluate(() => tourOpen(['retro']));
    await page.evaluate(() => { location.hash = '#/retro?w=1'; });
    await page.waitForTimeout(300);
    assert.equal(await tour.count(), 1);
    await page.evaluate(() => { location.hash = '#/board'; });
    await tour.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
  console.log('tour: ok');
})().catch((error) => { console.error(error); process.exitCode = 1; });
