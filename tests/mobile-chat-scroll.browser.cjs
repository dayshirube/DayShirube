// Usage: node tests/mobile-chat-scroll.browser.cjs <playwright-core module> [chromium executable or -] [url]
// スマホの画面のチャット: 上へ戻すと上の段（会話の一覧・AI・モデル・深さ）が出て書く欄がしまわれ、下へ送るとその逆になる。
// 上の段のモデル・深さはアイコンだけで、選んだものを送る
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
      localStorage.setItem('m-chat', JSON.stringify({ sid: 's1', agent: 'claude' }));
    });
    const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
    const history = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `メッセージ ${i}\n\n${'長い本文。'.repeat(20)}` }));
    await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = { ui: { language: "ja" }, projects: [] };' }));
    await page.route('**/api/data', route => route.fulfill(json({ data: { ui: { language: 'ja' }, projects: [] } })));
    await page.route('**/api/chat?**', route => route.fulfill(json(new URL(route.request().url()).searchParams.get('session') ? { history } : {})));
    const sent = [];
    await page.route('**/api/chat', route => {
      if (route.request().method() === 'POST') { sent.push(route.request().postDataJSON()); return route.fulfill(json({ error: 'テスト' })); }
      return route.fulfill(json({ agents: [{ id: 'claude', label: 'Claude', ok: true, default_model: 'opus',
        models: [['', 'モデル: 既定'], ['sonnet', 'Sonnet'], ['opus', 'Opus']], efforts: [['', '既定'], ['high', 'high']] }], sessions: [{ id: 's1', cwd: '/w', title: 't' }], running: [] }));
    });
    await page.route('**/api/status', route => route.fulfill(json({})));
    await page.goto(`${origin}/m.html`);
    await page.locator('.m-msg', { hasText: 'メッセージ 29' }).waitFor();

    const state = () => page.evaluate(() => {
      const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, op: +getComputedStyle(document.querySelector(s)).opacity }; };
      return { y: scrollY, head: box('.m-chat-head'), bar: box('.m-chat-bar'), cls: document.body.className };
    });
    const settle = () => page.waitForTimeout(450);
    const scrollBy = async (dy) => { await page.evaluate((d) => scrollBy(0, d), dy); await settle(); };

    await page.evaluate(() => scrollTo(0, document.body.scrollHeight)); await settle();
    await scrollBy(-1500);   // 上へ戻す → 上の段が画面の上に出て、書く欄はしまう
    let s = await state();
    assert.ok(s.y > 300, `途中まで戻っている: ${s.y}`);
    assert.match(s.cls, /m-chat-up/);
    assert.ok(s.head.top >= 0 && s.head.top < 40 && s.head.op === 1, `上の段が見える: ${JSON.stringify(s.head)}`);
    assert.equal(s.bar.op, 0);
    await page.locator('[data-sheet]').click();   // 出てきた上の段から会話の一覧を開ける
    await page.locator('.m-sheet').waitFor();
    await page.locator('[data-sheet-close]').first().click();
    await page.locator('.m-sheet-bg').waitFor({ state: 'detached' });

    await scrollBy(400);   // 下へ送る → 書く欄が出て、上の段はしまう
    s = await state();
    assert.match(s.cls, /m-chat-down/);
    assert.ok(s.head.bottom <= 0 || s.head.op === 0, `上の段はしまう: ${JSON.stringify(s.head)}`);
    assert.equal(s.bar.op, 1);

    await page.evaluate(() => scrollTo(0, 0)); await settle();   // 一番上では上の段は元の位置
    s = await state();
    assert.equal(s.head.op, 1);

    // モデル・深さ（アイコンだけ。選ぶと色が付き、送るときに渡す）
    assert.equal(await page.locator('#m-model option').first().textContent(), 'Opus（既定）');
    await page.selectOption('#m-model', 'sonnet');
    await page.selectOption('#m-effort', 'high');
    assert.equal(await page.locator('.m-pick.on').count(), 2);
    assert.match(await page.locator('#m-model').getAttribute('aria-label'), /Sonnet/);
    await page.locator('#m-chat-in').fill('こんにちは');
    await page.locator('[data-chat-send]').click();
    await page.waitForFunction(() => document.querySelector('.m-msg.err'));
    assert.equal(sent[0].model, 'sonnet');
    assert.equal(sent[0].effort, 'high');
    await page.locator('.m-tabs [data-tab="today"]').click();   // ほかのタブへ移ると元に戻す
    assert.equal(await page.evaluate(() => document.body.className), '');
    assert.deepEqual(errors, []);
    console.log('Mobile chat swaps the top bar and the composer by scroll direction.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
