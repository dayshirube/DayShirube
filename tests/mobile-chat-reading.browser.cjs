// Usage: node tests/mobile-chat-reading.browser.cjs <playwright-core module> [chromium executable or -] [url]
// The phone's conversation list while the PC is still reading a long history.
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ja-JP' });
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => { if (window === top) localStorage.setItem('m-tab', 'chat'); });
    const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
    const data = { ui: { language: 'ja' }, projects: [] };
    const row = (id, title) => ({ id, title, cwd: '/w/project', agent: 'claude', updated: '2026-01-01T00:00:00Z' });
    const many = Array.from({ length: 20 }, (_, i) => row('n' + i, `新しい会話 ${i + 1}`));
    let answer = { sessions: [], reading: true }, calls = 0, fail = false;
    await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = ' + JSON.stringify(data) + ';' }));
    await page.route('**/api/data', route => route.fulfill(json({ data })));
    await page.route('**/api/status', route => route.fulfill(json({})));
    await page.route('**/api/chat?**', route => route.fulfill(json({})));
    await page.route('**/api/chat', route => { calls++; return fail ? route.fulfill({ status: 500, ...json({ error: 'stop' }) })
      : route.fulfill(json({ agents: [{ id: 'claude', label: 'Claude', ok: true, models: [['', '既定']] }], running: [], ...answer })); });
    const shot = name => page.screenshot({ path: path.join(process.env.SHOT_DIR || os.tmpdir(), `mobile-chat-${name}.png`) });
    await page.goto(`${origin}/m.html`);
    await page.locator('#m-chat-in').waitFor();

    await page.locator('[data-sheet]').tap();
    const list = page.locator('#m-sheet-list'), reading = list.getByRole('status').filter({hasText: '読み込み中…'}), open = id => list.locator(`[data-open-session="${id}"]`);
    await reading.waitFor();
    assert.equal(await list.getByText('まだ会話がありません').count(), 0);
    await page.waitForTimeout(400);
    await shot('reading-empty');

    answer = { sessions: many, reading: true };
    await open('n0').waitFor();
    await reading.waitFor();
    await reading.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await shot('reading-some');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    // A refresh keeps the place, and the rows already shown
    const top = () => page.evaluate(() => { for (let el = document.querySelector('#m-sheet-list'); el; el = el.parentElement) if (el.scrollTop) return el.scrollTop; return 0; });
    const before = await top();
    assert.ok(before > 0);
    answer = { sessions: [row('late', '遅れて届いた会話')], reading: true };
    await open('late').waitFor();
    assert.equal(await open('n19').count(), 1);
    assert.equal(await top(), before);

    // Searching for something not read yet does not say it is missing
    await page.locator('#m-sheet-q').fill('昔の相談');
    await reading.waitFor();
    assert.equal(await list.getByText('見つかりません').count(), 0);
    fail = true;   // one failed refresh is retried without an error message
    const failed = calls;
    while (calls === failed) await page.waitForTimeout(100);
    fail = false;
    answer = { sessions: [...many, row('old', '昔の相談')], reading: false };
    await open('old').waitFor();
    assert.equal(await page.getByText('一覧を読めませんでした').count(), 0);
    assert.equal(await page.locator('#m-sheet-q').inputValue(), '昔の相談');
    assert.equal(await reading.count(), 0);
    await page.locator('#m-sheet-q').fill('');
    await open('n0').waitFor();
    assert.equal(await open('late').count(), 0);
    await shot('reading-done');
    const settled = calls;
    await page.waitForTimeout(3500);
    assert.equal(calls, settled, 'asks again only while the PC is reading');

    // A title being typed survives the refreshes
    answer = { sessions: many, reading: true };
    await page.evaluate(() => loadSessions());
    await reading.waitFor();
    await page.evaluate(() => { M.renaming = 'n0'; paintSheetList(); });
    await list.locator('[data-rename] input').fill('書きかけの題');
    await page.waitForTimeout(3500);
    assert.equal(await list.locator('[data-rename] input').inputValue(), '書きかけの題');
    assert.deepEqual(errors, []);
    console.log('ok mobile-chat-reading');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
