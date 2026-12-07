// Usage: node tests/mobile-tasks.browser.cjs <playwright-core module> [chromium executable or -] [url]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu', '--disable-crashpad', '--disable-breakpad']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8765';
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      timezoneId: 'Asia/Tokyo', reducedMotion: 'reduce',
    });
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date('2026-11-30T03:00:00Z'));
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const dated = { id: 'TEST-1', title: '期限付きタスク', status: 'todo', due: '2026-11-30' };
    const undated = { id: 'TEST-2', title: '期限なしタスク', status: 'todo' };
    let language = 'ja';
    await page.route('**/api/data', route => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ data: { ui: { language }, projects: [{ name: '動作確認', tasks: [dated, undated] }] } }),
    }));

    await page.goto(`${origin}/m.html`);
    const datedRow = page.locator('#m-view .m-task').filter({ hasText: dated.title });
    const undatedRow = page.locator('#m-view .m-task').filter({ hasText: undated.title });
    const due = datedRow.locator('.badge.today');
    assert.doesNotMatch(await page.locator('#m-view').innerText(), /この画面を描けませんでした/);
    assert.equal(await due.textContent(), '今日まで 11/30（月）');
    await page.getByRole('tab', { name: 'タスク' }).click();
    assert.equal(await datedRow.count(), 1);
    assert.equal(await undatedRow.count(), 1);
    await page.locator('[data-filter="due"]').click();
    assert.equal(await undatedRow.count(), 0);
    assert.equal(await due.textContent(), '今日まで 11/30（月）');
    await datedRow.locator('[data-task-open]').click();
    assert.equal(await page.getByRole('dialog').locator('.badge.today').textContent(), '今日まで 11/30（月）');

    language = 'en';
    await page.reload();
    assert.equal(await due.textContent(), 'Due today 11/30 (Mon)');
    assert.deepEqual(errors, []);
    console.log('Mobile task list, date filter, details and Today render correctly.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
