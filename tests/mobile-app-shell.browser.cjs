// Usage: node tests/mobile-app-shell.browser.cjs <playwright-core module> [chromium executable or -] [url]
// Mobile settings inside the DayShirube app (user agent "DayShirubeApp/<platform>"):
// shows "change connection" (back to the app's launcher) and the app label; the web version shows neither.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

async function openSettings(origin, userAgent) {
  // A fresh browser per case: the single-process Chromium used on macOS holds only one page.
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, ...(userAgent ? { userAgent } : {}) });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('m-tab', 'settings'));
  const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = { ui: { language: "ja" }, projects: [] };' }));
  await page.route('**/api/data', route => route.fulfill(json({ data: { ui: { language: 'ja' }, projects: [] } })));
  await page.route('**/api/mobile-connection', route => route.fulfill(json({ computer: 'Test PC', registered: true, version: '9.9.9' })));
  await page.route('**/api/health', route => route.fulfill(json({ ok: true })));
  await page.goto(`${origin}/m.html`);
  await page.locator('#m-settings-connection').waitFor();
  return { browser, page, errors };
}

(async () => {
  const opened = [];
  const open = async (origin, ua) => { const o = await openSettings(origin, ua); opened.push(o.browser); return o; };
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8765';
    const base = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

    const ios = await open(origin, `${base} DayShirubeApp/ios`);
    const link = ios.page.locator('[data-change-entry]');
    assert.equal(await link.getAttribute('href'), 'capacitor://localhost/?pick');
    assert.match(await link.innerText(), /接続先を変える/);
    await ios.page.getByText(/iOS アプリ · バージョン 9\.9\.9/).waitFor();
    assert.equal(await ios.page.locator('a[href$="/mypage"]').count(), 0);
    assert.deepEqual(ios.errors, []);

    const android = await open(origin, `${base} DayShirubeApp/android`);
    assert.equal(await android.page.locator('[data-change-entry]').getAttribute('href'), 'https://localhost/?pick');

    const web = await open(origin, base);
    assert.equal(await web.page.locator('[data-change-entry]').count(), 0);
    await web.page.getByText(/Web 版 · バージョン 9\.9\.9/).waitFor();
    if (process.argv[5]) await ios.page.screenshot({ path: process.argv[5] });
    console.log('ok');
  } finally {
    await Promise.all(opened.map(b => b.close()));
  }
})().catch(error => { console.error(error); process.exit(1); });
