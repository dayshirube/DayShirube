// Usage: node tests/mobile-app-push.browser.cjs <playwright-core module> [chromium executable or -] [url]
// Inside the DayShirube iOS app (native plugin "AppPush"), "notifications" registers the APNs token
// and the app's key with the PC instead of Web Push, and explains when the PC is not on Cloud.
// The iOS app shows no link to plans (App Store 3.1.1); the web version keeps it.
// The trial consent link appears only while the cloud accepts free trials.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

async function open(origin, keyReply, userAgent, trialOpen) {
  // A fresh browser per case: the single-process Chromium used on macOS holds only one page.
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent });
  page.setDefaultTimeout(5000);
  const errors = [], posted = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('m-tab', 'today');
    window.Capacitor = { Plugins: { AppPush: {
      status: async () => ({ permission: 'prompt' }),
      register: async () => ({ token: 'ab'.repeat(32), env: 'production', key: 'a2V5' }),
    } } };
  });
  const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = { ui: { language: "ja" }, projects: [] };' }));
  await page.route('**/api/data', route => route.fulfill(json({ data: { ui: { language: 'ja' }, projects: [] } })));
  await page.route('**/api/mobile-connection', route => route.fulfill(json({ computer: 'Test PC', registered: true, version: '9.9.9', cloud_url: 'https://cloud.example', trial_open: trialOpen })));
  await page.route('**/api/health', route => route.fulfill(json({ ok: true })));
  await page.route('**/api/push/key', route => route.fulfill(json(keyReply)));
  await page.route('**/api/push/subscribe', route => { posted.push(route.request().postDataJSON()); return route.fulfill(json({ ok: true })); });
  await page.goto(`${origin}/m.html#m-settings-push`);
  await page.locator('#m-settings-push').waitFor();
  return { browser, page, errors, posted };
}

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

(async () => {
  const origin = process.argv[4] || 'http://127.0.0.1:8765';
  const a = await open(origin, { key: 'x', on: false, cloud: true }, `${UA} DayShirubeApp/ios`, true);
  try {
    await a.page.locator('a[href="https://cloud.example/ai/trial/consent"]').waitFor();
    await a.page.locator('[aria-labelledby="m-settings-account"] a[href="https://cloud.example/mypage"]').waitFor();
    assert.equal(await a.page.locator('a[href="/mypage"]').count(), 0);
    assert.equal(await a.page.locator('a[href$="/mypage"]').innerText(), 'アカウント管理');
    assert.equal(await a.page.locator('a[href$="/account/delete"],a[href$="/auth/logout"]').count(), 0);
    assert.equal(await a.page.locator('a[href="https://cloud.example/billing"]').count(), 0);
    await a.page.getByText(/許可待ち・完了・失敗/).waitFor();
    await a.page.getByText(/米国の Apple に渡します/).waitFor();
    if (process.env.SHOT) await a.page.locator('#m-settings-push').locator('..').screenshot({ path: process.env.SHOT });
    await a.page.locator('[data-push-details]').click();
    await a.page.getByText(/米国の Apple Inc\. に渡します/).waitFor();
    assert.deepEqual(a.posted, [], 'nothing is registered before the user agrees');
    await a.page.locator('[data-sheet-close]').click();
    await a.page.locator('.m-sheet-bg').waitFor({ state: 'detached' });
    await a.page.locator('[data-push-on]').click();
    await a.page.getByText('このスマホに通知を届けます').waitFor();
    assert.deepEqual(a.posted, [{ apns: 'ab'.repeat(32), env: 'production', key: 'a2V5', consent: '1' }]);
    await a.page.locator('[data-push-test]').waitFor();
    assert.deepEqual(a.errors, []);
  } finally { await a.browser.close(); }

  const b = await open(origin, { key: 'x', on: false, cloud: false }, UA, false);
  try {
    await b.page.locator('[aria-labelledby="m-settings-account"] a[href="https://cloud.example/mypage"]').waitFor();
    await b.page.locator('a[href="https://cloud.example/billing"]').waitFor();
    assert.equal(await b.page.locator('a[href="https://cloud.example/ai/trial/consent"]').count(), 0);
    await b.page.getByText(/DayShirube Cloud につないでいるときに届きます/).waitFor();
    assert.equal(await b.page.locator('[data-push-on]').count(), 0);
    assert.deepEqual(b.errors, []);
  } finally { await b.browser.close(); }
  console.log('ok');
})().catch(error => { console.error(error); process.exit(1); });
