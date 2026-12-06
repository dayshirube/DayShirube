// Usage: node tests/mobile-server-update.browser.cjs <playwright-core module> [chromium executable or -] [url]
// スマホの画面の上の、本体の新しいコードへの切り替え待ちの知らせ（今すぐ切り替える・切り替わったあとの再読み込み）
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu', '--disable-crashpad', '--disable-breakpad']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8765';
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('m-tab', 'today'));
    const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
    await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = { ui: { language: "ja" }, projects: [] };' }));
    await page.route('**/api/data', route => route.fulfill(json({ data: { ui: { language: 'ja' }, projects: [] } })));
    await page.route('**/api/chat**', route => route.fulfill(json({ agents: [], sessions: [], running: [] })));
    let health = { workspace: 'w', core: 'c', chats: 2, reload: { started: 't1', pending: true, waiting: true, since: 's1' } };
    await page.route('**/api/health', route => route.fulfill(json(health)));
    let forced = 0;
    await page.route('**/api/reload-now', route => { forced++; health = { ...health, chats: 0, reload: { started: 't2', pending: false } }; return route.fulfill(json({ ok: true })); });
    page.on('dialog', d => { errors.push(`native dialog: ${d.message()}`); d.dismiss(); });

    await page.goto(`${origin}/m.html`);
    const bar = page.locator('.m-srv-update');
    await bar.waitFor();
    assert.match(await bar.textContent(), /進行中のチャット（2件）/);
    await bar.locator('[data-mup-now]').click();
    const ask = page.locator('.ds-modal');   // ブラウザ標準の confirm() ではなく部品の確かめる枠
    assert.match(await ask.textContent(), /今すぐ新しい版に切り替えますか？/);
    await ask.locator('[data-r="1"]').click();
    await bar.locator('[data-mup-reload]').waitFor({ timeout: 10000 });
    assert.equal(forced, 1);
    await bar.locator('[data-mup-hide]').click();
    assert.equal(await bar.count(), 0);
    assert.deepEqual(errors, []);
    console.log('ok mobile-server-update');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
