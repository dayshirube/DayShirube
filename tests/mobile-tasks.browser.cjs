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
    const daily = { '2026-11-30': { blocks: [
      { start: '11:00', end: '11:30', title: 'Other work', task: dated.id },
      { start: '12:00', end: '13:00', title: '🎯 ' + dated.title, task: dated.id },
      { start: '13:00', end: '14:00', title: undated.title, task: undated.id },
      { start: '14:00', end: '15:00', title: 'Review', action: 'Read notes' },
    ] } };
    let language = 'ja';
    await page.route('**/api/data', route => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ data: { ui: { language }, daily, projects: [{ name: '動作確認', tasks: [dated, undated] }] } }),
    }));

    await page.goto(`${origin}/m.html`);
    const datedRow = page.locator('#m-view .m-task').filter({ hasText: dated.title });
    const undatedRow = page.locator('#m-view .m-task').filter({ hasText: undated.title });
    const due = datedRow.locator('.badge.today');
    assert.doesNotMatch(await page.locator('#m-view').innerText(), /この画面を描けませんでした/);
    assert.equal(await due.textContent(), '今日まで 11/30（月）');
    assert.equal(await page.locator('.m-now-sub').textContent(), dated.id);
    assert.deepEqual(await page.locator('.m-tl .m-block-sub').allTextContents(),
      [dated.id + ' ' + dated.title, dated.id, undated.id, 'Read notes']);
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

    // Resend-safe add (tools/request_ids.py): a retry after a lost response reuses the request ID.
    const addPage = page;
    await addPage.unroute('**/api/data');
    await addPage.route('**/api/data', route => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ data: { ui: { language: 'ja' }, projects: [{ id: 'test', name: '動作確認', tasks: [undated] }] } }),
    }));
    const sent = [];
    await addPage.route('**/api/task', route => {
      const body = route.request().postDataJSON();
      sent.push(body);
      if (sent.length === 1) return route.abort('connectionreset');
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({
        result: { id: 'TEST-3', project: 'test', inbox: true, undo: null, replayed: true },
        data: { ui: { language: 'ja' }, projects: [{ id: 'test', name: '動作確認', tasks: [undated, { id: 'TEST-3', title: body.title, status: 'todo' }] }] },
      }) });
    });
    await addPage.reload();
    await addPage.getByRole('tab', { name: 'タスク' }).click();
    await addPage.locator('[data-mobile-task-add]').click();
    await addPage.locator('[data-mobile-task-form] input[name="title"]').fill('再送のタスク');
    const submit = addPage.locator('[data-mobile-task-form] button[type="submit"]');
    await submit.click();
    await addPage.locator('#m-toast.err').waitFor();
    await submit.click();
    await addPage.locator('#m-toast:not(.err)', { hasText: 'TEST-3' }).waitFor();
    assert.equal(sent.length, 2);
    assert.match(sent[0].request_id, /^[0-9a-f]{32}$/);
    assert.equal(sent[1].request_id, sent[0].request_id);
    console.log('Mobile task list, date filter, details and Today render correctly; a resent add keeps its request ID.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
