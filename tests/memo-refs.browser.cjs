// メモ帳の @メンバー・タスクのチップ・「/タスクにする」・テンプレート（app/js/features/memo-refs.js）
// people.yaml に「田中さん」（別名 Tanaka）がいる試験用ワークスペースのサーバーで:  node tests/memo-refs.browser.cjs <playwright-core> [chromium|-] [URL]
// Server: tests/code-viewer-server.py --chat-agents --people
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8979';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const modeMenu = page.locator('.memo-mode-pick [data-chat-pick]');
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => typeof mdrCreate === 'function' && typeof render === 'function' && MEMO.list && PEOPLE.some((p) => p.name === '田中さん'));
  await page.evaluate(() => memoNew());
  const ww = '.memo-ed .toastui-editor-ww-container .ProseMirror';

  // 空の新しいページ: テンプレートを選ぶと本文に入る
  await page.locator('.memo-tpls [data-memo-tpl="kpt"]').click();
  await page.waitForFunction(() => MEMO.cur.text.includes('## Keep') && MEMO.cur.text.includes('## Try'));
  await page.locator(`${ww} h2`).first().waitFor();
  assert.equal(await page.locator('.memo-tpls').count(), 0, '本文が入ったらテンプレートの選択は消える');

  // @ で候補 → Enter で @田中さん
  await page.evaluate(() => MEMO.mt.load('相談'));
  await page.locator(`${ww} p`).last().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' @tan');
  await page.locator('.mdl-menu:not([hidden])').waitFor();
  assert.match(await page.locator('.mdl-menu:not([hidden]) button').first().innerText(), /田中さん/);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => MEMO.cur.text.includes('@田中さん'));
  await page.locator(`${ww} .mdr-person[data-mdr-person]`).waitFor();

  // 「/タスクにする」: 行のタイトルでタスクを作り、行の末尾に ID を付ける → 状態つきのチップ
  await page.keyboard.type('に見積もりを頼む /たすく');
  await page.locator('.mdb-menu:not([hidden]) button.on').waitFor();
  assert.match(await page.locator('.mdb-menu:not([hidden]) button.on').innerText(), /タスクにする/);
  await page.keyboard.press('Enter');
  const dlg = page.locator('dialog.ask[open]');
  assert.equal(await dlg.locator('input').inputValue(), '相談 @田中さん に見積もりを頼む');
  await dlg.locator('input').fill('田中さんに見積もりを頼む');
  await dlg.locator('button[value=ok]').click();
  await page.waitForFunction(() => /[A-Z]+-\d+$/.test(MEMO.cur.text.trim()));
  const id = await page.evaluate(() => MEMO.cur.text.trim().match(/[A-Z]+-\d+$/)[0]);
  assert.equal(await page.evaluate((id) => BY_ID[id]?.title, id), '田中さんに見積もりを頼む');
  await page.locator(`${ww} .mdr-task[data-mdr-task="${id}"][data-st="未着手"]`).waitFor();

  // 読む画面: チップを押すとメンバー・タスクが開く
  await page.evaluate(() => memoSave());
  await page.waitForFunction(() => MEMO.cur.id && !MEMO.cur.dirty);
  await modeMenu.click();
  await page.locator('[data-memo-mode="view"]').click();
  await page.locator(`.memo-preview button.mdr-task[data-open-task="${id}"]`).click();
  await page.waitForFunction((id) => document.querySelector('.drawer.open, #drawer.open, [data-drawer-task]')?.textContent.includes(id) || document.body.innerText.includes('田中さんに見積もりを頼む'), id);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.memo-preview button.mdr-person[data-person]').innerText(), '@田中さん');

  // 今のページをテンプレートに保存 → 新しいページで選べる → 消せる
  await modeMenu.click();
  await page.locator('[data-memo-mode="edit"]').click();
  await page.locator('[data-memo-tpl-save]').click();
  await page.locator('dialog.ask[open] input').fill('相談のひな形');
  await page.locator('dialog.ask[open] button[value=ok]').click();
  await page.waitForFunction(() => MEMO.tpls?.some((t) => t.name === '相談のひな形'));
  await page.evaluate(() => memoNew());
  await page.locator('[data-memo-tpl="own:相談のひな形"]').click();
  await page.waitForFunction(() => MEMO.cur.text.includes('@田中さん') && !MEMO.cur.id);
  await page.evaluate(() => { MEMO.cur.text = ''; MEMO.cur.dirty = false; render(false); });
  await page.locator('[data-memo-tpl-del="相談のひな形"]').click({ force: true });
  await page.locator('dialog.ask[open] button.primary, dialog.ask[open] button.danger').last().click();
  await page.waitForFunction(() => !MEMO.tpls.some((t) => t.name === '相談のひな形'));

  assert.deepEqual(errors, []);
  await browser.close();
  console.log('ok: memo-refs');
})().catch((e) => { console.error(e); process.exit(1); });
