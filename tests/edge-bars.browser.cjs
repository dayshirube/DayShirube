// Run against tests/code-viewer-server.py. Simulate AppKit's full-screen overlay in CSS pixels.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('focus-tour-off', '1');
      if (location.search.includes('desktop')) {
        window.webkit = { messageHandlers: { dsWeb: { postMessage() {} } } };
      }
    });
    const top = page.locator('.topbar');
    const visible = () => top.evaluate(el => getComputedStyle(el).pointerEvents === 'auto');
    const inset = height => page.evaluate(h => window.DayShirubeHost?.fullScreenInset?.(h), height);
    const reveal = async () => {
      await page.mouse.move(720, 300);
      await page.mouse.move(720, 9);
      assert.ok(await visible());
    };
    for (const query of ['', '?desktop']) {
      await page.goto(origin + '/' + query + '#/today');
      await page.locator('#view[data-route="today"]').waitFor();
      await reveal();
      assert.equal((await top.boundingBox()).y, 0, 'browser and windowed Mac keep the original position');
    }
    await inset(56);
    await reveal();
    assert.ok((await top.boundingBox()).y >= 56, 'the menu and window controls must clear the whole toolbar');
    await page.mouse.move(720, 35);
    assert.ok(await visible(), 'the gap between the trigger and the toolbar is traversable');
    await page.locator('#search').click();
    await page.keyboard.press('Escape');
    await page.mouse.move(720, 300);
    assert.ok(!await visible());
    await page.locator('html').dispatchEvent('pointerenter', { clientX: 720, clientY: 54 });
    assert.ok(await visible(), 'returning from the Mac title bar can skip the top edge');
    await page.keyboard.press('Escape');
    assert.ok(!await visible());
    await reveal();
    await page.locator('.topbar [data-screen-columns-open]').click();
    await page.locator('[data-screen-count="2"]').waitFor();
    await inset(38);
    await reveal();
    const three = page.locator('[data-screen-count="3"]');
    const box = await three.boundingBox();
    assert.ok((await top.boundingBox()).y >= box.y + box.height, 'the toolbar clears split controls even when zoomed');
    await three.click();
    assert.equal(await page.locator('html').getAttribute('data-screen-columns'), '3');
    await page.mouse.move(720, 300);
    await page.keyboard.press('/');
    assert.ok(await visible());
    assert.ok((await top.boundingBox()).y >= 38);
    await page.keyboard.press('Escape');
    await inset(0);
    await reveal();
    assert.equal((await top.boundingBox()).y, 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
