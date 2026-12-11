// Run against the test server started by tests/code-viewer-server.py.
// A long-running Mac app window can stop advancing CSS transitions; the centered detail must still end up centered.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/#/projects', { timeout: 30000 });
    await page.locator('.pcard-more').first().waitFor({ timeout: 30000 });
    // Freeze every animation and transition, as in the stuck window (timers keep running).
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Animation.enable');
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 0 });
    await page.locator('.pcard-more').first().click();
    const center = () => page.evaluate(() => {
      const r = document.querySelector('#drawer').getBoundingClientRect();
      return [Math.round(r.left + r.width / 2 - innerWidth / 2), Math.round(r.top + r.height / 2 - innerHeight / 2)];
    });
    await page.waitForTimeout(300);
    assert.notDeepEqual(await center(), [0, 0], 'the frozen transition should still be away from the center');
    await page.waitForTimeout(1000);
    const [dx, dy] = await center();
    assert.ok(Math.abs(dx) <= 1 && Math.abs(dy) <= 1, `the detail should settle at the center (off by ${dx}, ${dy})`);
    assert.deepEqual(errors, []);
    console.log('drawer settle: ok');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
