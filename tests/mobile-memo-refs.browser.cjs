// スマホのメモ（js/mobile/memo.js）: テンプレート・@メンバー・タスクの印と追加・コメント・版の履歴・AI にレビュー
//   node tests/mobile-memo-refs.browser.cjs <playwright-core> [chromium|-] [URL]
// URL を省くと、「田中さん」（別名 Tanaka）と大枠 misc（MISC-）がある使い捨てのワークスペースを作って試す。
// URL を渡すときは、そのサーバーのワークスペースに同じデータを用意しておく。
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');
const startFixture = require('./mobile-fixture.cjs');

let fixture;
(async () => {
  // Notes and people are features of the pack "basics": without it neither reaches the phone.
  if (!process.argv[4]) fixture = await startFixture({ officialPacks: ['basics'], people: [{ name: '田中さん', aliases: ['Tanaka'], team: '開発', relation: '同僚', circles: ['work'] }] });
  const base = process.argv[4] || fixture.origin;
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => { if (!sessionStorage.getItem('init')) { sessionStorage.setItem('init', '1'); localStorage.clear(); localStorage.setItem('m-tab', 'memo'); } });
  await page.goto(`${base}/m.html`);
  const pm = '.m-memo-ed .toastui-editor-ww-container .ProseMirror';
  await page.locator(pm).waitFor();
  await page.waitForFunction(() => typeof mdrCreate === 'function' && D?.people?.some((p) => p.name === '田中さん'));

  // テンプレート: 空のときだけ出る → 選ぶと本文に入り、消える
  await page.locator('.m-compose [data-m-tpl="kpt"]').tap();
  await page.waitForFunction(() => M.memoText.includes('## Keep'));
  await page.locator(`${pm} h2`).first().waitFor();
  assert.equal(await page.locator('.m-compose .memo-tpls').count(), 0);

  // @ で候補 → @田中さん の印
  await page.locator(`${pm} li`).first().tap();
  await page.keyboard.press('End');
  await page.keyboard.type('相談 @tan');
  await page.locator('.mdl-menu:not([hidden])').waitFor();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => M.memoText.includes('@田中さん'));
  await page.locator(`${pm} .mdr-person`).waitFor();

  // 今の行をタスクにする。タイトルだけ変えても、元の行に追加したタスクの ID が付く
  await page.keyboard.press('End');
  await page.keyboard.type(' /task');
  await page.locator('.mdb-menu:not([hidden]) button').getByText('タスクにする').tap();
  const dialog = page.getByRole('dialog', { name: 'タスクにする' });
  await dialog.waitFor();
  assert.match(await dialog.getByLabel('タイトル').inputValue(), /相談 @田中さん/);
  await dialog.getByLabel('タイトル').fill('スマホからタスクを追加');
  await dialog.getByLabel('大枠').selectOption('misc');
  const [created] = await Promise.all([
    page.waitForResponse((r) => r.url() === `${base}/api/task` && r.request().method() === 'POST'),
    dialog.getByRole('button', { name: '作る' }).tap(),
  ]);
  assert.deepEqual(created.request().postDataJSON(), { action: 'add', project: 'misc', title: 'スマホからタスクを追加' });
  assert.equal(created.status(), 200);
  const { result: { id: taskId } } = await created.json();
  await page.waitForFunction((id) => M.memoText.includes(`相談 @田中さん ${id}`), taskId);
  await page.locator(`${pm} .mdr-task`).getByText(taskId).waitFor();
  await page.locator('#m-toast').getByText('タスクを開く').tap();
  await page.locator('.m-sheet').getByText('スマホからタスクを追加').first().waitFor();
  await page.locator('.m-sheet [data-sheet-close]').tap();
  const [saved] = await Promise.all([
    page.waitForResponse((r) => r.url() === `${base}/api/memo` && r.request().method() === 'POST'),
    page.locator('[data-memo-save]').tap(),
  ]);
  assert.equal(saved.status(), 200);
  const savedResult = await saved.json();
  const savedId = savedResult.memo?.id || savedResult.id;
  assert.ok(savedId);
  const savedMemo = await page.evaluate((id) => api(`/api/memo?id=${encodeURIComponent(id)}`), savedId);
  assert.ok(savedMemo.text.includes(taskId), '保存した本文にもタスク ID が残る');

  // 保存済みのメモ（タスク ID・@メンバー・コメントつき）を開く
  const { id, task } = await page.evaluate(async () => {
    const t = (D.projects || []).flatMap((p) => p.tasks || [])[0]?.id || 'MISC-1';
    const r = await api('/api/memo', { action: 'save', title: '移行メモ', text: `来月から新しい環境へ移す。@田中さん に確認する ${t}\n\n日程は未定` });
    return { id: r.memo?.id || r.id, task: t };
  });
  assert.ok(id, 'メモを保存できた');
  await page.evaluate((id) => openMemo(id), id);
  const md = '.m-sheet .m-md';
  await page.locator(`${md} button.mdr-person`).waitFor();
  assert.equal(await page.locator(`${md} button.mdr-person`).innerText(), '@田中さん');
  assert.ok(await page.locator(`${md} button.mdr-task[data-task-open="${task}"][data-st]`).count());

  // ページへのコメント
  await page.locator('#mcText').fill('全体に良いです');
  await page.locator('[data-mc-add]').tap();
  await page.locator('#memoCmts .mc-item').waitFor();
  assert.equal(await page.locator('#memoCmts [data-mc-del]').count(), 0, 'スマホではコメントを消さない');

  // 本文の文字を選ぶ →「コメント」→ 引用つき → 本文に印
  await page.locator(md).locator('p').first().evaluate((p) => {
    const t = p.firstChild; const r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 2);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await page.locator('.mc-sel-btn:not([hidden])').tap();
  await page.locator('#memoCmts .mc-pending .mc-quote').waitFor();
  await page.locator('#mcText').fill('いつ？');
  await page.locator('[data-mc-add]').tap();
  await page.locator(`${md} mark.mc-mark`).waitFor();
  assert.equal(await page.locator(`${md} mark.mc-mark`).innerText(), '来月');

  // 返信（その場で）→ 解決
  await page.locator('[data-mc-reply="c2"]').tap();
  await page.locator('#memoCmts .mc-to').waitFor();
  await page.locator('#mcText').fill('15日です');
  await page.locator('[data-mc-add]').tap();
  await page.locator('#memoCmts .mc-reply').waitFor();
  await page.locator('[data-mc-resolve="c2"]').tap();
  await page.locator('#memoCmts .mc-done').waitFor();
  assert.equal(await page.locator(`${md} mark.mc-mark`).count(), 0);

  // 版の履歴（読むだけ）→ 戻る
  await page.locator('[data-memo-hist]').tap();
  await page.locator('.m-hist-v').first().waitFor();
  await page.locator('.m-sheet .mh-out .mh-diff, .m-sheet .mh-out p.sub').first().waitFor();
  await page.locator('[data-memo-hist-back]').tap();
  await page.locator('#memoCmts').waitFor();

  // メモを閉じると本文選択の吹き出しも消える。
  await page.locator(md).locator('p').first().evaluate((p) => {
    p.scrollIntoView({ block: 'center' });
    const r = document.createRange(); r.setStart(p.firstChild, 0); r.setEnd(p.firstChild, 2);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await page.locator('.mc-sel-btn').waitFor();
  await page.locator('[data-sheet-close]').tap();
  await page.locator('.mc-sel-btn').waitFor({ state: 'detached' });
  await page.evaluate((id) => openMemo(id), id);

  // AI にレビュー: チャットで新しい会話（差し替えて頼む文を確かめる）
  await page.evaluate(() => { window.chatStartNew = (text, title) => { window.__review = { text, title }; }; });
  await page.locator('[data-mc-review]').tap();
  const r = await page.evaluate(() => window.__review);
  assert.match(r.text, new RegExp(`memo-comment ${id}`));
  assert.match(r.text, /本文は直さない/);

  assert.deepEqual(errors, []);
  await browser.close();
  console.log('ok: mobile-memo-refs');
})().catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(async () => { await fixture?.close(); process.exit(); });
