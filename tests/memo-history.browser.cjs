// メモ帳の版の履歴とコメント（app/js/features/memo-history.js）: 版の一覧・今との違い・この版に戻す・ページへのコメント・本文の文字へのコメント（印）・返信・解決。
// 空のワークスペースの試験サーバーで:  node tests/memo-history.browser.cjs <playwright-core> [chromium|-] [URL]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8979';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(10000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => typeof memoHistory === 'function' && typeof render === 'function' && MEMO.list);
  const sfx = Date.now().toString(36);
  // 2つの版（保存ボタン = 版を閉じる）
  const id = await page.evaluate(async (sfx) => {
    const a = await api('/api/memo', { action: 'save', title: `計画${sfx}`, text: '目標\n\n一行目\n二行目' });
    await new Promise((r) => setTimeout(r, 1100));
    const b = await api('/api/memo', { action: 'save', id: a.memo.id, title: `計画${sfx}`, text: '目標\n\n一行目を直した\n二行目\n三行目' });
    MEMO.list = b.memos; return a.memo.id;
  }, sfx);
  await page.evaluate((id) => memoOpen(id), id);
  await page.waitForSelector('[data-memo-history]');
  const ww = '.memo-ed .toastui-editor-ww-container .ProseMirror';
  await page.locator(`${ww} p`).first().waitFor();

  // 履歴: ひとつ前の版との違い → 全文 → この版に戻す（未保存の変更になる）
  await page.locator('[data-memo-history]').click();
  await page.locator('.mh-dlg .mh-list button').nth(1).waitFor();
  assert.equal(await page.locator('.mh-dlg .mh-list button').count(), 2);
  await page.locator('.mh-dlg .mh-l.del').first().waitFor();
  assert.match(await page.locator('.mh-dlg .mh-diff').innerText(), /一行目を直した[\s\S]*三行目/);
  await page.locator('.mh-dlg [data-mh-mode="full"]').click();
  await page.locator('.mh-dlg .mh-out p').first().waitFor();
  // 版のファイル名は秒単位なので、直前の保存と別の秒にする。
  await page.waitForTimeout(1100);
  await page.locator('.mh-dlg [data-mh-restore]').click();
  await page.waitForFunction(() => MEMO.cur.text === '目標\n\n一行目\n二行目' && MEMO.cur.dirty);
  assert.equal(await page.locator(".memo-actions [data-memo-save]").count(), 0);
  await page.locator(".memo-note-actions [data-chat-pick]").click();
  await page.getByRole("menuitem", { name: /^今の版を保存/ }).click();
  await page.waitForFunction(() => !MEMO.cur.dirty);
  assert.equal((await page.evaluate(async (id) => (await apiGet(`/api/memo?id=${id}&history=1`)).versions, id)).length, 3, '戻して保存すると新しい版');

  // ページへのコメント（Ctrl+Enter）
  await page.locator('#mcText').fill('全体に良さそう');
  await page.locator('#mcText').press('Control+Enter');
  await page.locator('#memoCmts .mc-item').waitFor();

  const selectText = (selector) => page.locator(`${selector} p`, { hasText: '一行目' }).first().evaluate((p) => {
    p.scrollIntoView({ block: 'center' });
    const r = document.createRange(); r.setStart(p.firstChild, 0); r.setEnd(p.firstChild, 3);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  const setMode = async (mode) => {
    await page.locator('.memo-mode-pick [data-chat-pick]').click();
    await page.locator(`[data-memo-mode="${mode}"]`).press('Enter');
  };
  const commentButton = page.locator('.mc-sel-btn');
  const line = page.locator(`${ww} p`, { hasText: '一行目' }).first();
  const caret = await line.evaluate((p) => {
    p.scrollIntoView({ block: 'center' });
    const range = document.createRange();
    range.setStart(p.firstChild, 1);
    range.collapse(true);
    const rect = range.getBoundingClientRect();
    return { x: rect.left, y: rect.top + rect.height / 2 };
  });

  // 文字の間を押すだけでは出ない。範囲を選んでからクリックや矢印で解除すると消える。
  await page.mouse.click(caret.x, caret.y);
  await page.waitForFunction(() => getSelection().isCollapsed);
  await page.waitForTimeout(200);
  assert.equal(await commentButton.count(), 0);
  await page.keyboard.press('Shift+ArrowRight');
  await commentButton.waitFor();
  await page.mouse.click(caret.x, caret.y);
  await commentButton.waitFor({ state: 'detached' });
  await page.keyboard.press('Shift+ArrowRight');
  await commentButton.waitFor();
  await page.keyboard.press('ArrowRight');
  await commentButton.waitFor({ state: 'detached' });
  await page.keyboard.press('Shift+ArrowLeft');
  await commentButton.waitFor();
  await page.evaluate(() => { location.hash = '#/today'; });
  await page.waitForSelector('#view[data-route="today"]');
  await commentButton.waitFor({ state: 'detached' });
  await page.evaluate(() => { location.hash = '#/memo'; });
  await page.waitForSelector(`#view[data-route="memo"] ${ww}`);

  // 編集を続けたまま本文を選んで引用つきコメントを付けられる。
  await selectText(ww);
  await commentButton.click();
  await page.locator('#memoCmts .mc-pending .mc-quote').waitFor();
  assert.equal(await page.locator('#memoCmts .mc-pending .mc-quote').innerText(), '一行目');
  await page.locator('#mcText').fill('根拠は？');
  await page.locator('#mcText').press('Control+Enter');
  await page.locator(`${ww} .mc-mark`).waitFor();
  assert.equal(await page.locator(`${ww} .mc-mark`).innerText(), '一行目');
  const cs = await page.evaluate(() => MEMO.cur.comments);
  assert.deepEqual(cs.map((c) => [c.quote || '', c.text]), [['', '全体に良さそう'], ['一行目', '根拠は？']]);

  // 読む画面にも印。印を押す → コメントへ。返信・解決
  await setMode('view');
  await page.locator('.memo-preview mark.mc-mark').click();
  await page.locator('#memoCmts .mc-item.mc-flash').waitFor();
  await page.locator('[data-mc-reply="c2"]').click();
  await page.locator('#memoCmts .mc-pending .mc-to').waitFor();
  await page.locator('#mcText').fill('資料を足します');
  await page.locator('[data-mc-add]').click();
  await page.locator('#memoCmts .mc-reply').waitFor();
  await page.locator('[data-mc-resolve="c2"]').click({ force: true });
  await page.locator('#memoCmts .mc-done summary').waitFor();
  assert.equal(await page.locator('.memo-preview mark.mc-mark').count(), 0, '解決したら印は消える');

  // 開き直しても残る
  await page.evaluate(() => { MEMO.cur = null; });
  await page.evaluate((id) => memoOpen(id), id);
  await page.waitForFunction(() => MEMO.cur?.comments?.length === 2 && MEMO.cur.comments[1].resolved);

  // AI にレビュー（AI の実行は差し替え: 頼む文を確かめ、AI の代わりにコメントを1件残して終える）
  await page.evaluate(() => { window.chatRunBg = async (text, title, done) => {
    window.__review = text;
    setTimeout(async () => { await api('/api/memo', { action: 'comment', id: MEMO.cur.id, op: 'add', by: 'AI', text: '期限を書くと伝わりやすい', quote: '二行目' }); done({ sid: null }, false); }, 300);
    return true; }; });
  await page.locator('.memo-note-actions [data-chat-pick]').click();
  await page.getByRole('menuitem', { name: /^本文に改善コメントを付ける/ }).click();
  await page.locator('.memo-bar [data-mc-review]:disabled').waitFor({ state: 'attached' });
  assert.match(await page.evaluate(() => window.__review), new RegExp(`memo-comment ${id}[\\s\\S]*本文は直さない|本文は直さない[\\s\\S]*memo-comment ${id}`));
  await page.locator('#memoCmts .mc-item.ai').waitFor();
  await page.locator('.memo-bar [data-mc-review]:enabled').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#memoCmts [data-mc-review]').count(), 0);
  await page.locator('.memo-preview mark.mc-mark, .memo-ed .mc-mark').first().waitFor();

  await page.evaluate(() => { window.chatOpenNew = (_scope, text) => { window.__taskSuggestion = text; }; });
  await page.getByRole('button', { name: 'タスク候補を出す' }).click();
  assert.match(await page.evaluate(() => window.__taskSuggestion), /新しいタスク・既存タスクに足すもの.*確かめてから追加/);

  // Autosave and Ctrl+S share the endpoint, but Ctrl+S requests a full version save.
  const saveRequest = (quiet) => page.waitForRequest((req) => {
    if (new URL(req.url()).pathname !== '/api/memo' || req.method() !== 'POST') return false;
    const body = req.postDataJSON();
    return body.action === 'save' && Boolean(body.quiet) === quiet;
  });
  await Promise.all([
    saveRequest(true),
    page.locator('#memoTitle').fill(`保存試験${sfx}`),
  ]);
  await page.waitForFunction(() => !MEMO.cur.dirty);
  await Promise.all([
    saveRequest(false),
    page.locator('#memoTitle').press('Control+s'),
  ]);
  await page.waitForFunction(() => !MEMO.busy);

  assert.deepEqual(errors, []);
  await browser.close();
  console.log('ok: memo-history');
})().catch((e) => { console.error(e); process.exit(1); });
