// Usage: node tests/mobile-icon-actions.browser.cjs <playwright-core module> [chromium executable or -] [url] [screenshot folder]
// Phone actions whose icon says enough: add a task, stop a reply, suggest and save a conversation title.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976', shots = process.argv[5];
    const page = await browser.newPage({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, locale: 'ja-JP' });
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
    const data = { ui: { language: 'ja' }, projects: [{ id: 'test', name: '動作確認', tasks: [
      { id: 'TEST-1', title: '見積書を直す', status: 'doing' }, { id: 'TEST-2', title: '資料を送る', status: 'waiting' },
      ...Array.from({ length: 24 }, (_, i) => ({ id: `TEST-${i + 3}`, title: `準備 ${i + 1}`, status: i % 2 ? 'doing' : 'waiting', due: '2030-01-01' }))] }] };
    let suggest;
    await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = ' + JSON.stringify(data) + ';' }));
    await page.route('**/api/data', route => route.fulfill(json({ data })));
    await page.route('**/api/status', route => route.fulfill(json({})));
    await page.route('**/api/chat?**', route => route.fulfill(json({})));
    await page.route('**/api/chat', async route => {
      if (route.request().postDataJSON()?.action === 'suggest-title') { await new Promise(done => { suggest = done; }); return route.fulfill(json({ title: '見積の相談' })); }
      return route.fulfill(json({ agents: [{ id: 'claude', label: 'Claude', ok: true, models: [['', '既定']] }], running: [],
        sessions: [{ id: 's1', title: '前の題', cwd: '/w/project', agent: 'claude', updated: '2026-01-01T00:00:00Z' }] }));
    });
    const iconOnly = async (locator, name) => {
      const got = await locator.evaluate(el => ({ text: el.textContent.trim(), svg: !!el.querySelector('svg'), name: el.getAttribute('aria-label') }));
      assert.deepEqual(got, { text: '', svg: true, name });
      const box = await locator.boundingBox();
      assert.ok(box.width >= 40 && box.height >= 40, `${name} is large enough to press`);
      return box;
    };
    const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    await page.goto(`${origin}/m.html`);
    await page.getByRole('tab', { name: 'タスク' }).tap();
    const add = page.locator('[data-mobile-task-add]');
    await add.waitFor();
    const plus = await iconOnly(add, 'タスクを追加'), filter = await page.locator('.m-seg').first().boundingBox();
    assert.ok(Math.abs(plus.y + plus.height / 2 - filter.y - filter.height / 2) < 2, 'on the same line as the filter');
    await page.waitForTimeout(500);
    await fits();
    const cut = await page.locator('.m-seg button').evaluateAll(els => els.filter(el => el.scrollWidth > el.clientWidth).length);
    assert.equal(cut, 0, 'no filter label is cut or runs into the next one');
    if (shots) await page.screenshot({ path: `${shots}/m-tasks.png` });

    await page.getByRole('tab', { name: 'チャット' }).tap();
    await page.locator('[data-sheet]').tap();
    await page.locator('[data-open-session="s1"]').waitFor();
    await page.evaluate(() => { M.renaming = 's1'; paintSheetList(); });
    const idea = page.locator('[data-suggest-title]');
    await iconOnly(idea, '名前を提案');
    await iconOnly(page.locator('[data-rename] [type="submit"]'), '保存');
    await page.waitForTimeout(400);
    await fits();
    if (shots) await page.screenshot({ path: `${shots}/m-rename.png` });
    await idea.tap();
    await page.locator('[data-suggest-title][aria-label="名前を考えています…"] .m-spin').waitFor();
    while (!suggest) await page.waitForTimeout(50);
    suggest();
    await page.waitForFunction(() => document.querySelector('[data-rename] input').value === '見積の相談');
    await iconOnly(idea, '名前を提案');

    await page.evaluate(() => { closeSheet(); M.run = { phase: 'think', started: Date.now() - 12000 }; paintStatus(); });
    const stop = page.locator('[data-chat-stop]');
    await stop.waitFor();
    await page.waitForTimeout(500);
    await iconOnly(stop, '返事を止める');
    if (shots) await page.screenshot({ path: `${shots}/m-stop.png` });
    assert.deepEqual(errors, []);
    console.log('ok mobile-icon-actions');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
