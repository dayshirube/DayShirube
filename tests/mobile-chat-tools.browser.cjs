// Usage: node tests/mobile-chat-tools.browser.cjs <playwright-core module> [chromium executable or -] [url]
// Phone chat tools appear in place: quiet icons under the latest reply only, and time questions among the starters.
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(8000);
    const errors = [], sent = [], memos = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      if (window !== top) return;
      localStorage.setItem('m-tab', 'chat');
      localStorage.setItem('m-chat', JSON.stringify({ sid: 's1', agent: 'claude' }));
    });
    const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
    const data = { ui: { language: 'ja' }, projects: [] };
    await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = ' + JSON.stringify(data) + ';' }));
    await page.route('**/api/data', route => route.fulfill(json({ data })));
    await page.route('**/api/status', route => route.fulfill(json({})));
    await page.route('**/api/memo', route => { memos.push(route.request().postDataJSON()); return route.fulfill(json({ memo: { id: 'm1' }, memos: [] })); });
    await page.route('**/api/chat?**', route => route.fulfill(json(new URL(route.request().url()).searchParams.get('session') ? { history: [
      { role: 'user', text: '構成は？' }, { role: 'assistant', text: 'まずは1チームで試す。' },
      { role: 'user', text: '期間は？' }, { role: 'assistant', text: '2週間試して比べる。' },
    ] } : {})));
    await page.route('**/api/chat', route => route.request().method() === 'POST' ? (sent.push(route.request().postDataJSON()), route.fulfill({ status: 500, ...json({ error: 'stop' }) }))
      : route.fulfill(json({ agents: [{ id: 'claude', label: 'Claude', ok: true, models: [['', 'モデル: 既定']] }], sessions: [{ id: 's1', cwd: '/w', title: '提案書の相談' }], running: [] })));
    await page.goto(`${origin}/m.html`);
    await page.locator('.m-msg.ai', { hasText: '2週間' }).waitFor();
    // Only one row of tools, right after the latest reply.
    assert.equal(await page.locator('.m-acts').count(), 1);
    assert.equal(await page.locator('#m-chat-log > :last-child').evaluate(el => el.classList.contains('m-acts')), true);
    const opacity = await page.locator('.m-acts').evaluate(el => +getComputedStyle(el).opacity);
    assert.ok(opacity > 0 && opacity < 1, 'reply tools are faint');
    await page.screenshot({ path: path.join(process.env.SHOT_DIR || os.tmpdir(), 'mobile-chat-tools.png') });
    // Revise: chips draft an instruction without sending.
    await page.locator('[data-reply-act=edit]').click();
    await page.locator('[data-reply-edit]').first().waitFor();
    await page.screenshot({ path: path.join(process.env.SHOT_DIR || os.tmpdir(), 'mobile-chat-tools-edit.png') });
    await page.locator('[data-reply-edit]', { hasText: '具体例を加えて' }).click();
    assert.equal(await page.locator('#m-chat-in').inputValue(), '具体例を加えて');
    assert.equal(await page.locator('[data-reply-edit]').count(), 0);
    assert.equal(sent.filter(b => b.message).length, 0);
    // Sticky note: the reply goes to notes with a link back.
    await page.locator('[data-reply-act=note]').click();
    await page.waitForFunction(() => document.body.innerText.includes('メモ帳に保存しました'));
    assert.equal(memos.length, 1);
    assert.match(memos[0].title, /^付箋 · 提案書の相談/);
    assert.match(memos[0].text, /> 2週間試して比べる。/);
    assert.match(memos[0].text, /session=s1/);
    // An empty chat offers the time questions among the starters.
    await page.evaluate(() => { M.msgs = []; paintLog(); });
    assert.equal(await page.locator('.m-acts').count(), 0);
    await page.locator('.m-hints [data-hint]', { hasText: '空き時間' }).waitFor();
    await page.locator('.m-hints [data-hint]', { hasText: '30分延びたら' }).waitFor();
    assert.deepEqual(errors, []);
    console.log('ok mobile-chat-tools');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
