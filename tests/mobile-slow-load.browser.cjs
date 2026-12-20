// Usage: node tests/mobile-slow-load.browser.cjs <playwright-core module> [chromium executable or -]
// On a slow line the phone's files arrive one by one. Nothing may run before the ones it needs are there.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');
const startFixture = require('./mobile-fixture.cjs');

(async () => {
  const fx = await startFixture();
  let browser;
  try {
    browser = await launchChromium();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ja-JP' });
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('m-tab', 'chat');
      window.ticks = [];   // how often each repeating timer was started
      const every = window.setInterval;
      window.setInterval = (fn, ms, ...rest) => { window.ticks.push(ms); return every(fn, ms, ...rest); };
    });
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route('**/js/mobile/mobile.js*', async route => { await held; await route.continue(); });
    await page.goto(`${fx.origin}/m.html`, { waitUntil: 'commit' });
    await page.waitForFunction(() => typeof paintMeta === 'function');
    await page.waitForTimeout(2300);   // two rounds of the one-second timer
    await page.evaluate(() => { dispatchEvent(new Event('scroll')); document.dispatchEvent(new Event('visibilitychange')); });
    assert.deepEqual(errors, [], 'while mobile.js is still on its way');

    release();
    await page.locator('#m-chat-in').waitFor();
    await page.locator('#startup').waitFor({ state: 'detached' });   // it fades out
    const ticks = await page.evaluate(() => window.ticks);
    for (const ms of [1000, 15000]) assert.equal(ticks.filter(x => x === ms).length, 1, `the ${ms} ms timer starts once everything is there`);

    // Scrolling moves the bars again
    await page.evaluate(() => { document.querySelector('#m-view').style.minHeight = '4000px'; scrollTo(0, 900); });
    await page.waitForFunction(() => document.body.classList.contains('m-chat-down'));
    await page.evaluate(() => scrollTo(0, 500));
    await page.waitForFunction(() => document.body.classList.contains('m-chat-up'));
    // Leaving the page keeps the open conversation for the next start
    const kept = await page.evaluate(() => {
      M.chat.sid = 'slow-load'; M.run = null; M.msgs = [{ role: 'user', text: 'hello' }];
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      return Object.values(localStorage).some(value => value.includes('hello'));
    });
    assert.equal(kept, true);
    assert.deepEqual(errors, []);
    console.log('mobile-slow-load: ok');
  } finally { await browser?.close(); await fx.close(); }
})().catch(error => { console.error(error); process.exit(1); });
