// メモ帳の表（app/js/features/md-table.js）: 区切り行の - の数で列幅を読み書き・境目のドラッグ・表の操作バー・最後のセルで Tab・タブ区切りの貼り付け・プレビューの幅。
// 試験サーバーで:  node tests/md-table.browser.cjs <playwright-core> [chromium|-] [URL]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => localStorage.setItem('focus-memo-mode', 'split'));
  await page.goto(`${base}/#/memo`);
  const ww = '.memo-ed .toastui-editor-ww-container .ProseMirror';
  await page.waitForSelector(ww);
  await page.waitForFunction(() => MEMO.mt);
  const modeMenu = page.locator('.memo-mode-pick [data-chat-pick]');
  assert.equal(await page.locator('#memoText, .memo-preview').count(), 0, '古い表示設定があっても見たまま編集で開く');
  assert.equal(await page.locator('[data-memo-mode="split"]').isVisible(), false);
  const text = () => page.evaluate(() => MEMO.cur.text);
  const sepLine = async () => (await text()).split('\n').find((l) => /^\|\s*:?-/.test(l));

  // 読み込んだ幅（4:12）をそのまま残し、セルに当てる
  await page.evaluate(() => MEMO.mt.load('前\n\n| 項目 | 内容 |\n| ---- | ------------ |\n| a | b |\n\n後'));
  assert.equal(await sepLine(), '| ---- | ------------ |');
  const pct = () => page.$$eval(`${ww} thead th`, (ths) => ths.map((t) => Math.round(parseFloat(t.style.width))));
  assert.deepEqual(await pct(), [25, 75]);

  // 境目をドラッグ → 区切り行の - の数が変わる
  const th = page.locator(`${ww} thead th`).first();
  const box = await th.boundingBox();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 200, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  const after = await pct();
  assert.ok(after[0] > 35 && after[0] + after[1] === 100, `幅: ${after}`);
  const dashes = (await sepLine()).split('|').slice(1, -1).map((c) => c.trim().length);
  assert.ok(dashes[0] > 10 && dashes[1] < 30, `区切り行: ${await sepLine()}`);

  // 表の中にカーソル → 操作バー → 下に行を足す
  await page.locator(`${ww} tbody td`).first().click();
  await page.waitForSelector('.mdt-bar:not([hidden])');
  await page.locator('.mdt-bar [data-mdt="addRowToDown"]').click();
  assert.equal(await page.locator(`${ww} tbody tr`).count(), 2);
  assert.deepEqual(await pct(), after, '行を足しても幅は残る');

  // 最後のセルで Tab → 行が増え、その先頭のセルに入る
  await page.locator(`${ww} tbody tr`).last().locator('td').last().click();
  await page.keyboard.press('Tab');
  await page.keyboard.type('新しい行');
  assert.equal(await page.locator(`${ww} tbody tr`).count(), 3);
  assert.equal((await page.locator(`${ww} tbody tr`).last().locator('td').first().innerText()).trim(), '新しい行');

  // タブ区切りの文字を本文に貼る → 表になる
  await page.locator(`${ww} > p`).last().click();
  await page.keyboard.press('End');
  await page.evaluate((sel) => { const dt = new DataTransfer(); dt.setData('text/plain', '名前\t数\nりんご\t3\n"み|かん"\t5\n');
    document.querySelector(sel).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, ww);
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} table`).length === 2, ww);
  assert.match(await text(), /\| 名前 \| 数 \|\n\| --- \| --- \|\n\| りんご \| 3 \|\n\| み\\\|かん \| 5 \|/);

  // Markdown の欄: タブ区切りの貼り付けとプレビューの幅
  await modeMenu.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#memoText');
  await page.evaluate(() => { const ta = document.querySelector('#memoText'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    const dt = new DataTransfer(); dt.setData('text/plain', 'x\ty\n1\t2');
    ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); });
  assert.match(await text(), /\| x \| y \|\n\| --- \| --- \|\n\| 1 \| 2 \|\n$/);
  await page.waitForFunction(() => document.querySelectorAll('.memo-preview table').length === 3);
  const pw = await page.$$eval('.memo-preview table:first-of-type tr:first-child > *', (c) => c.map((x) => Math.round(parseFloat(x.style.width))));
  assert.ok(Math.abs(pw[0] - after[0]) <= 2, `プレビューの幅: ${pw} / ${after}`);
  assert.equal(await page.$$eval('.memo-preview table', (t) => t[1].classList.contains('mdt-sized')), false, '幅の指定がない表はそのまま');
  await page.keyboard.press('Escape');
  await modeMenu.focus();
  await page.keyboard.press('x');
  assert.equal(await page.locator('#memoText').count(), 0);
  assert.equal(await page.locator('#memoTitle').getAttribute('readonly'), '');
  await page.keyboard.press('x');
  await page.waitForSelector(ww);
  assert.equal(await page.locator('.memo-preview').count(), 0);
  assert.match(await text(), /\| 1 \| 2 \|/);
  await modeMenu.click();
  await page.locator('[data-memo-mode="split"]').click();
  await page.locator('[data-memo-new]').first().click();
  await page.waitForSelector(ww);
  assert.equal(await page.locator('#memoText, .memo-preview').count(), 0, '新規メモは見たまま編集で開く');

  assert.deepEqual(errors, []);
  await browser.close();
  console.log('ok: md-table');
})().catch((e) => { console.error(e); process.exit(1); });
