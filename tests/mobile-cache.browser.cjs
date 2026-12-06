// Usage: node tests/mobile-cache.browser.cjs <playwright-core module> [chromium executable or -] [url]
// スマホの画面の控え（cache.js）: 2回目に開いたとき、サーバーの返事を待たずに前回のタスク・資料の一覧・会話を出し、あとで最新に差し替える
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu', '--disable-crashpad', '--disable-breakpad']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8765';
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
    const data = title => ({ ui: { language: 'ja' }, projects: [{ id: 'P', name: 'P', tasks: [{ id: 'P-1', title, status: 'doing' }] }] });
    let hold = false, release; const gate = new Promise(r => { release = r; });
    const wait = async () => { if (hold) await gate; };
    let title = '前回のタスク';
    await page.route('**/api/data', async route => { await wait(); route.fulfill(json({ data: data(title) })); });
    await page.route('**/api/docs?**', async route => { await wait(); route.fulfill(json({ rev: hold ? 'r2' : 'r1', docs: [{ root: 'ws', library: '/w', path: '/w/a.md', rel: 'a.md', title: hold ? '新しい資料' : '前回の資料', mtime: '2026-11-30', ts: 1, size: 9 }], libraries: [{ id: '/w', name: 'ws' }] })); });
    await page.route('**/api/chat?**', async route => { await wait(); route.fulfill(json({ history: [{ role: 'user', text: hold ? '最新の質問' : '前回の質問' }, { role: 'assistant', text: '答え' }] })); });
    await page.route('**/api/chat', async route => { await wait(); route.fulfill(json({ agents: [{ id: 'claude', label: 'Claude', ok: true }], sessions: [{ id: 's1', cwd: '/w', title: 't' }], running: [] })); });
    await page.route('**/api/health', route => route.fulfill(json({})));

    // 1回目: 取ってきたものを控えに残す
    await page.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('m-tab', 'tasks'); localStorage.setItem('m-chat', JSON.stringify({ sid: 's1', agent: 'claude' })); } });
    await page.goto(`${origin}/m.html`);
    await page.locator('.m-task', { hasText: '前回のタスク' }).waitFor();
    await page.locator('.m-tabs [data-tab="docs"]').click();
    await page.locator('.m-doc-row', { hasText: '前回の資料' }).waitFor();
    await page.locator('.m-tabs [data-tab="chat"]').click();
    await page.locator('.m-msg', { hasText: '前回の質問' }).waitFor();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

    // 2回目: サーバーが返事を止めていても、控えがすぐ出る
    hold = true; title = '最新のタスク';
    await page.evaluate(() => localStorage.setItem('m-tab', 'tasks'));
    await page.reload();
    await page.locator('.m-task', { hasText: '前回のタスク' }).waitFor({ timeout: 1500 });
    await page.locator('.m-tabs [data-tab="docs"]').click();
    await page.locator('.m-doc-row', { hasText: '前回の資料' }).waitFor({ timeout: 1500 });
    await page.locator('.m-tabs [data-tab="chat"]').click();
    await page.locator('.m-msg', { hasText: '前回の質問' }).waitFor({ timeout: 1500 });
    // 返事が来たら最新に差し替える
    release();
    await page.locator('.m-msg', { hasText: '最新の質問' }).waitFor();
    await page.locator('.m-tabs [data-tab="docs"]').click();
    await page.locator('.m-doc-row', { hasText: '新しい資料' }).waitFor();
    await page.locator('.m-tabs [data-tab="tasks"]').click();
    await page.locator('.m-task', { hasText: '最新のタスク' }).waitFor();
    assert.deepEqual(errors, []);
    console.log('Mobile screen shows cached data first and refreshes it in the background.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
