// Usage: node tests/mobile-review-count.browser.cjs <playwright-core module> [chromium executable or -] [url]
// スマホのチャット: PC の AI管制塔の判断待ちの件数を上の段に出す。0件・パックが無いとき（404）は出さない。押すと会話の一覧を開く
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8765';
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('m-tab', 'chat');
      localStorage.setItem('m-chat', JSON.stringify({ sid: '10000000-1000-4000-8000-0000000000s1'.replace('s1', '01'), agent: 'claude' }));
    });
    const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
    await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = { ui: { language: "ja" }, projects: [] };' }));
    await page.route('**/api/data', route => route.fulfill(json({ data: { ui: { language: 'ja' }, projects: [] } })));
    await page.route('**/api/chat?**', route => route.fulfill(json(new URL(route.request().url()).searchParams.get('session') ? { history: [{ role: 'user', text: 'こんにちは' }] } : {})));
    await page.route('**/api/chat', route => route.fulfill(json({ agents: [{ id: 'claude', label: 'Claude', ok: true, default_model: 'opus', models: [['', 'モデル: 既定'], ['opus', 'Opus']], efforts: [['', '既定'], ['high', 'high']] }], sessions: [{ id: '10000000-1000-4000-8000-000000000001', cwd: '/w', title: 't' }], running: [] })));
    await page.route('**/api/status', route => route.fulfill(json({})));
    let count = { status: 200, body: { count: 3 } };
    await page.route('**/api/ai-sessions/count', route => route.fulfill({ status: count.status, ...json(count.body) }));
    const reads = [];
    await page.route('**/api/ai-sessions/review', route => { reads.push(route.request().postDataJSON()); route.fulfill(json({ count: 2, read_sessions: [] })); });
    await page.goto(`${origin}/m.html`);
    const pill = page.locator('#m-review');
    await pill.waitFor();
    // 開いている会話は読んだことにして判断待ちから外し、返ってきた件数に替える（何度描いても1回）。
    await page.waitForFunction(() => document.querySelector('#m-review')?.textContent === '2');
    assert.deepEqual(reads, [{ action: 'read', session: '10000000-1000-4000-8000-000000000001' }]);
    assert.equal(await pill.innerText(), '2');
    assert.equal(await pill.getAttribute('aria-label'), '判断待ち 2件（PC の AI管制塔で確認）');
    if (process.argv[5]) await page.locator('.m-chat-head').screenshot({ path: process.argv[5] });
    const fit = await page.evaluate(() => { const h = document.querySelector('.m-chat-head'), n = h.querySelector('[data-chat-new]').getBoundingClientRect(); return n.right <= h.getBoundingClientRect().right + 0.5 && n.right <= innerWidth; });
    assert.ok(fit, '新しい会話のボタンが画面に収まる');
    await pill.click();
    await page.locator('.m-sheet-head', { hasText: '会話' }).waitFor();
    // パックが無い PC（404）では出さない。
    count = { status: 404, body: { error: 'スマホの画面からは使えません' } };
    await page.evaluate(() => { REVIEW.at = 0; loadReviewCount(true); });
    await page.waitForFunction(() => document.querySelector('#m-review')?.hidden === true);
    assert.deepEqual(errors, []);
    console.log('mobile review count OK');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
