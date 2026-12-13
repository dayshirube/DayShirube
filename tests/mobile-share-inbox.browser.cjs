// Usage: node tests/mobile-share-inbox.browser.cjs <playwright-core module> [chromium executable or -] [url]
// Items shared from the iOS app's share sheet (native plugin "ShareInbox") are saved as new memos
// through /api/memo and then removed from the inbox; failed items stay for the next try.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

async function open(origin, items, failTitle) {
  // A fresh browser per case: the single-process Chromium used on macOS holds only one page.
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(5000);
  const errors = [], saved = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(list => {
    window.__removed = [];
    window.Capacitor = { Plugins: { ShareInbox: {
      list: async () => ({ items: list }),
      remove: async ({ ids }) => { window.__removed.push(...ids); return {}; },
    } } };
  }, items);
  const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = { ui: { language: "ja" }, projects: [] };' }));
  await page.route('**/api/data', route => route.fulfill(json({ data: { ui: { language: 'ja' }, projects: [] } })));
  await page.route('**/api/memos', route => route.fulfill(json({ memos: [] })));
  await page.route('**/api/health', route => route.fulfill(json({ ok: true })));
  await page.route('**/api/memo', route => {
    const body = route.request().postDataJSON();
    if (body.title === failTitle) return route.fulfill({ status: 500, ...json({ error: 'boom' }) });
    saved.push(body);
    return route.fulfill(json({ ok: true, id: '2026-12-10_1200', memos: [] }));
  });
  await page.goto(`${origin}/m.html`);
  return { browser, page, errors, saved };
}

(async () => {
  const origin = process.argv[4] || 'http://127.0.0.1:8765';
  const ok = await open(origin, [
    { id: 'item-a', title: 'Example page', url: 'https://example.com/a', text: 'Selected sentence', note: 'Read later' },
    { id: 'item-b', title: '', url: '', text: '', note: '' },
  ]);
  try {
    await ok.page.getByText('共有した 1 件をメモに保存しました').waitFor();
    // The inbox item's ID becomes the request ID, so a resend after an app restart is not saved twice.
    assert.deepEqual(ok.saved, [{ action: 'save', title: 'Example page', text: 'https://example.com/a\n\nSelected sentence\n\nRead later', request_id: 'share-item-a' }]);
    assert.deepEqual(await ok.page.evaluate(() => window.__removed), ['item-a', 'item-b']);
    assert.deepEqual(ok.errors, []);
  } finally { await ok.browser.close(); }

  const ng = await open(origin, [
    { id: 'c', title: 'Fails', url: 'https://example.com/c' },
    { id: 'd', title: 'Works', url: 'https://example.com/d' },
  ], 'Fails');
  try {
    await ng.page.getByText(/共有した 1 件をメモにできませんでした/).waitFor();
    assert.deepEqual(await ng.page.evaluate(() => window.__removed), ['d']);
    assert.deepEqual(ng.errors, []);
  } finally { await ng.browser.close(); }
  console.log('ok');
})().catch(error => { console.error(error); process.exit(1); });
