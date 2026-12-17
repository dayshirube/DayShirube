// メモ帳のページの階層と [[リンク]]（app/js/features/memo-pages.js）: 子ページを作る・一覧で親の下にたたむ・パンくず・[[ の候補・読む画面のリンク・リンク元・タイトル変更でリンクを直す・親を外す。
// 空のワークスペースの試験サーバーで:  node tests/memo-pages.browser.cjs <playwright-core> [chromium|-] [URL]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const modeMenu = page.locator('.memo-mode-pick [data-chat-pick]');
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => typeof memoTreeHtml === 'function' && typeof memoOpen === 'function');
  const sfx = Date.now().toString(36);
  const P = `設計${sfx}`, C = `詳細${sfx}`, C2 = `詳細設計${sfx}`;
  const parentId = await page.evaluate(async (P) => { const r = await api('/api/memo', { action: 'save', title: P, text: `# ${P}\n\n本文` }); MEMO.list = r.memos; return r.memo.id; }, P);
  await page.evaluate(() => memoListRefresh());
  const parentRow = page.locator(`[data-memo-drag="${parentId}"]`);
  const more = parentRow.locator('.memo-page-more');
  const parentItem = parentRow.locator('.memo-item');
  const menuItem = page.locator('.memo-page-menu:popover-open [data-memo-child]');
  const opacity = () => more.evaluate((el) => getComputedStyle(el).opacity);
  assert.equal(await opacity(), '0');
  await parentItem.hover();
  assert.equal(await opacity(), '1');
  assert.ok(await more.evaluate((el) => {
    const row = el.parentElement.getBoundingClientRect();
    const button = el.getBoundingClientRect();
    return button.left > row.left + row.width / 2 && button.right <= row.right;
  }));
  await more.click();
  await menuItem.waitFor();
  await page.mouse.move(0, 0);
  assert.equal(await opacity(), '1');
  await page.keyboard.press("Escape");
  assert.ok(await more.evaluate((el) => el === document.activeElement));
  await parentItem.focus();
  await page.keyboard.press('Tab');
  assert.ok(await more.evaluate((el) => el === document.activeElement));
  assert.equal(await opacity(), '1');
  await page.keyboard.press('Enter');
  await menuItem.waitFor();
  await page.keyboard.press('Escape');

  await page.locator('#search').fill(P);
  const searchMore = page.locator(`.memo-node:not([draggable]) [popovertarget="memo-page-menu-${parentId}"]`);
  await page.locator(`.memo-node:not([draggable]) [data-memo-open="${parentId}"]`).hover();
  await searchMore.click();

  // 子ページを作る → パンくずに親 → 保存すると一覧で親の下
  await menuItem.click();
  await page.waitForFunction(() => MEMO.cur && !MEMO.cur.id && MEMO.cur.parent);
  assert.equal(await page.locator('.memo-crumb button[data-memo-open]').innerText(), P);
  await page.locator('#search').fill('');
  await page.locator('#memoTitle').fill(C);
  await page.waitForFunction(() => MEMO.mt);
  await page.evaluate(() => MEMO.mt.load('子の本文'));
  await page.evaluate(() => memoSave());
  await page.waitForFunction(() => MEMO.cur.id && !MEMO.cur.dirty);
  const childId = await page.evaluate(() => MEMO.cur.id);
  await page.locator(`.memo-node[style*="--d:1"] [data-memo-open="${childId}"]`).waitFor();
  assert.ok(await page.locator(`[data-memo-fold="${parentId}"]`).count());

  // 親で [[ → 候補 → Enter でリンクを入れる
  await page.evaluate((id) => memoOpen(id), parentId);
  await page.waitForFunction((id) => MEMO.cur?.id === id, parentId);
  const ww = '.memo-ed .toastui-editor-ww-container .ProseMirror';
  await page.locator(`${ww} p`).last().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' [[詳細');
  await page.locator('.mdl-menu:not([hidden])').waitFor();
  assert.match(await page.locator('.mdl-menu button').first().innerText(), new RegExp(C));
  await page.keyboard.press('Enter');
  await page.waitForFunction((C) => MEMO.cur.text.includes(`[[${C}]]`), C);
  await page.locator(`${ww} .mdl-link`).waitFor();
  await page.evaluate(() => memoSave());
  await page.waitForFunction(() => !MEMO.cur.dirty);
  // 子ページの一覧（本文の下）
  assert.match(await page.locator('.memo-rel').innerText(), new RegExp(`子ページ（1）[\\s\\S]*${C}`));

  // 読む画面のリンク → 子を開く → リンク元に親
  await modeMenu.click();
  await page.locator('[data-memo-mode="view"]').click();
  await page.locator(`.memo-preview a.mdl-link[data-memo-link="${C}"]:not(.missing)`).click();
  await page.waitForFunction((id) => MEMO.cur?.id === id, childId);
  assert.match(await page.locator('.memo-rel').innerText(), new RegExp(`このページへのリンク（1）[\\s\\S]*${P}`));

  // タイトルを変える → 親の [[…]] も直る
  await modeMenu.click();
  await page.locator('[data-memo-mode="edit"]').click();
  await page.locator('#memoTitle').fill(C2);
  await page.evaluate(() => memoSave());
  await page.waitForFunction(() => !MEMO.cur.dirty);
  const ptext = await page.evaluate(async (id) => (await apiGet('/api/memo?id=' + id)).text, parentId);
  assert.ok(ptext.includes(`[[${C2}]]`), ptext);

  // たたむ・出す
  await page.locator(`[data-memo-fold="${parentId}"]`).click();
  await page.waitForFunction((id) => !document.querySelector(`.memo-list [data-memo-open="${id}"]`) || MEMO.cur?.id === id, childId);

  // 親を外す（親ページの選択 → なし）
  await page.locator('.memo-parent-pick [data-chat-pick]').click();
  await page.locator('.memo-parent-pick [data-memo-parent=""]').click();
  await page.evaluate(() => memoSave());
  await page.waitForFunction(() => !MEMO.cur.dirty);
  assert.equal(await page.evaluate(async (id) => (await apiGet('/api/memo?id=' + id)).meta.parent || '', childId), '');
  assert.equal(await page.locator('.memo-crumb').count(), 0);
  await page.locator('.memo-title-row .memo-parent-pick').waitFor();

  // 一覧のドラッグ: 子を親の上に置く → 子に。上の帯に置く → いちばん上に。自分の子の上には置けない
  // （試験用の Chromium は1プロセスで動かすので、本物のドラッグは固まる。ドラッグのイベントを順に送る）
  const drag = (from, to) => page.evaluate(({ from, to }) => {
    const dt = new DataTransfer(); const ev = (type, el) => el.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
    const a = document.querySelector(from); ev('dragstart', a); const b = document.querySelector(to);
    const over = !ev('dragover', b); if (over) ev('drop', b); ev('dragend', a); return over;
  }, { from, to });
  assert.equal(await drag(`.memo-list [data-memo-drag="${childId}"]`, `.memo-list [data-memo-drag="${parentId}"]`), true);
  await page.waitForFunction(({ c, p }) => MEMO.list.find((m) => m.id === c)?.parent === p, { c: childId, p: parentId });
  assert.equal(await page.evaluate(() => MEMO.cur.parent), parentId, '開いているページのパンくずも変わる');
  assert.equal(await page.evaluate(() => MEMO.cur.dirty), false);
  await page.locator(`.memo-list .memo-node[style*="--d:1"] [data-memo-open="${childId}"]`).waitFor();
  assert.equal(await drag(`.memo-list [data-memo-drag="${parentId}"]`, `.memo-list [data-memo-drag="${childId}"]`), false, '自分の子の上には置けない');
  assert.equal(await drag(`.memo-list [data-memo-drag="${childId}"]`, '.memo-list [data-memo-drop-top]'), true);
  await page.waitForFunction((c) => !MEMO.list.find((m) => m.id === c)?.parent, childId);
  const rawText = await page.evaluate(async (id) => (await apiGet('/api/memo?id=' + id)).text, childId);
  assert.equal(rawText, '子の本文', '移しても本文は変わらない');

  // まだ無いページへのリンクは点線。押すとそのタイトルで作る
  await page.evaluate(() => MEMO.mt.load('[[まだないページ]]'));
  await modeMenu.click();
  await page.locator('[data-memo-mode="view"]').click();
  await page.locator('.memo-preview a.mdl-link.missing').click();
  await page.waitForFunction(() => MEMO.cur && !MEMO.cur.id && MEMO.cur.title === 'まだないページ');

  assert.deepEqual(errors, []);
  await browser.close();
  console.log('ok: memo-pages');
})().catch((e) => { console.error(e); process.exit(1); });
