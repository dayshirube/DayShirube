// スマホのメモの表（js/features/md-table.js を m.html でも使う）: 下書きの列幅を保つ・表の操作バー・指で境目を動かす・「表」ボタン・保存・開いたメモの幅。
// 使い方: node tests/mobile-memo-table.browser.cjs <playwright-core> [chromium|-] [URL]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8765';
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const draft = '| 項目 | 内容 |\n| ---- | ------------ |\n| a | b |';
    await page.addInitScript((d) => { if (!sessionStorage.getItem('init')) { sessionStorage.setItem('init', '1'); localStorage.clear(); localStorage.setItem('m-tab', 'memo'); localStorage.setItem('m-memo-draft', d); } }, draft);
    const json = (body) => ({ contentType: 'application/json', body: JSON.stringify(body) });
    const memos = [{ id: 'm1', title: '表', preview: '', created: '2026-12-05T09:00' }];
    let saved = null;
    await page.route('**/data.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = { ui: { language: "ja" }, projects: [] };' }));
    await page.route('**/api/data', (r) => r.fulfill(json({ data: { ui: { language: 'ja' }, projects: [] } })));
    await page.route('**/api/memos', (r) => r.fulfill(json({ memos })));
    await page.route('**/api/memo?**', (r) => r.fulfill(json({ id: 'm1', text: '| 名前 | 数 |\n| --------- | --- |\n| りんご | 3 |', meta: { title: '表' } })));
    await page.route('**/api/memo', (r) => { saved = r.request().postDataJSON(); return r.fulfill(json({ id: 'm2', memos })); });

    await page.goto(`${origin}/m.html`);
    const pm = page.locator('.m-memo-ed .toastui-editor-ww-container .ProseMirror');
    await pm.locator('table').waitFor();
    const pct = () => pm.locator('thead th').evaluateAll((ths) => ths.map((t) => Math.round(parseFloat(t.style.width))));
    assert.deepEqual(await pct(), [25, 75], '下書きの幅で出す');
    assert.equal(await page.evaluate(() => localStorage.getItem('m-memo-draft')), draft, '開いただけでは書き換えない');

    // 表の中を押す → 操作バーと境目の目印 → 下に行を足す
    await pm.locator('tbody td').first().tap();
    await page.locator('.m-memo-ed .mdt-bar:not([hidden])').waitFor();
    assert.equal(await pm.locator('table.mdt-cur').count(), 1);
    await page.locator('.mdt-bar [data-mdt="addRowToDown"]').tap();
    assert.equal(await pm.locator('tbody tr').count(), 2);

    // 指で境目を右へ（pointerType: touch）
    const box = await pm.locator('thead th').first().boundingBox();
    await page.evaluate(({ x, y }) => {
      const th = document.querySelector('.m-memo-ed .toastui-editor-ww-container thead th');
      const ev = (type, cx, target) => target.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: 7, isPrimary: true, button: 0, clientX: cx, clientY: y, bubbles: true, cancelable: true }));
      ev('pointerdown', x, th); ev('pointermove', x + 60, document); ev('pointermove', x + 120, document); ev('pointerup', x + 120, document);
    }, { x: box.x + box.width - 4, y: box.y + box.height / 2 });
    const after = await pct();
    assert.ok(after[0] > 45, `幅: ${after}`);
    const sep = (await page.evaluate(() => localStorage.getItem('m-memo-draft'))).split('\n')[1];
    const d = sep.split('|').slice(1, -1).map((c) => c.trim().length);
    assert.ok(d[0] > d[1] / 2, `区切り行: ${sep}`);

    // 「表」ボタンで表を足す（表の中で押したら、その表の下に作る）
    await pm.locator('tbody tr').last().locator('td').last().tap();
    await page.locator('[data-memo-fmt="table"]').tap();
    await page.waitForFunction(() => document.querySelectorAll('.m-memo-ed .toastui-editor-ww-container table').length === 2);

    // 保存: 区切り行に幅が残る
    await page.locator('#m-memo-title').fill('表');
    await page.locator('[data-memo-save]').tap();
    await page.waitForFunction(() => !localStorage.getItem('m-memo-draft'));
    const columns = line => line.split('|').map(cell => cell.trim());
    assert.deepEqual(columns(saved.text.split('\n')[1]), columns(sep));

    // 開いたメモ（読むだけ）にも幅
    await page.locator('.m-pad-top [data-memo-list]').tap();
    await page.locator('.m-sheet .m-memo', { hasText: '表' }).tap();
    await page.locator('.m-sheet .m-md table.mdt-sized').waitFor();
    const vw = await page.locator('.m-sheet .m-md table thead th').evaluateAll((c) => c.map((x) => Math.round(parseFloat(x.style.width))));
    assert.deepEqual(vw, [75, 25]);

    // 記号の欄（エディタを読めないとき）: 「表」ボタンとタブ区切りの貼り付け
    await page.route('**/toastui-editor-all.min.js', (r) => r.fulfill({ status: 404, body: '' }));
    await page.goto(`${origin}/m.html`);
    const ta = page.locator('textarea#m-memo');
    await ta.fill('');
    await page.locator('[data-memo-fmt="table"]').tap();
    assert.equal(await ta.inputValue(), '| 項目 | 内容 |\n| --- | --- |\n|  |  |\n');
    await ta.evaluate((el) => { el.setSelectionRange(el.value.length, el.value.length); const dt = new DataTransfer(); dt.setData('text/plain', 'x\ty\n1\t2');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); });
    assert.match(await ta.inputValue(), /\| x \| y \|\n\| --- \| --- \|\n\| 1 \| 2 \|\n$/);

    assert.deepEqual(errors, []);
    console.log('ok: mobile-memo-table');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
