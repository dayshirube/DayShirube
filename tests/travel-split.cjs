// 同じグループを、単独導入と旅行パック経由の両方から編集する。
const assert = require('node:assert/strict');
const {readdir, readFile} = require('node:fs/promises');
const {join} = require('node:path');

module.exports = async function checkTravelSplit({page, origin, workspace, photos}) {
  const parent = page.locator('#view .pk-card[data-pk-doc="travel-planner"]');
  const drawer = page.locator('#drawer.open');
  await page.goto(origin + '/#/packs');
  await parent.locator('[data-pk-doc-open]').click();
  await drawer.locator('[data-pack-install="travel-split"]').click();
  const nav = id => page.locator('#nav a[data-route="' + id + '"]');
  async function openFromSidebar(id) {
    await nav(id).waitFor({state: 'attached'});
    await page.locator('.sidebar-dock').hover({position: {x: 3, y: 100}});
    await nav(id).click();
    await page.mouse.move(650, 250);
  }
  await openFromSidebar('travel-split');
  assert.equal(await nav('travel-planner').count(), 0, '割り勘だけで開ける');

  const title = '試験用の週末ランチ';
  const create = page.locator('form[data-split-create]');
  await create.locator('[name=title]').fill(title);
  await create.locator('[name=members]').fill('青木\n吉田');
  await create.locator('[type=submit]').click();
  const expense = page.locator('form[data-split-expense]');
  const history = page.locator('[data-split-history]');
  async function addExpense(label, amount, payer) {
    await expense.locator('[name=label]').fill(label);
    await expense.locator('[name=amount]').fill(amount);
    await expense.locator('[name=payer]').selectOption(payer);
    await expense.locator('[type=submit]').click();
    await history.getByText(label, {exact: true}).waitFor();
  }
  await addExpense('ランチ代', '3600', '青木');
  const balances = page.locator('[data-split-balances]');
  await balances.getByText('受け取る 1,800円', {exact: true}).waitFor();
  await page.getByRole('button', {name: '精算した', exact: true}).click();
  await page.getByText('精算は済んでいます。', {exact: true}).waitFor();
  const recordUrl = page.url();
  const directory = join(workspace, 'data', 'pack-store', 'travel-split', 'group-groups');
  const files = await readdir(directory);
  assert.equal(files.length, 1);
  const recordPath = join(directory, files[0]);
  const original = await readFile(recordPath, 'utf8');

  await page.goto(origin + '/#/packs');
  await parent.locator('[data-pk-doc-open]').click();
  await drawer.locator('.pk-row[data-pk-doc="travel-split"] a.pk-get').waitFor();   // 追加済みの機能は「開く」
  await drawer.locator('[data-pack-install="travel-planner"]').click();
  await openFromSidebar('travel-planner');
  await page.locator('.tr-home').getByRole('link', {name: '割り勘グループ'}).click();
  const groups = page.locator('[data-split-open]');
  await groups.filter({hasText: title}).click();
  await history.getByText('ランチ代', {exact: true}).waitFor();
  assert.equal(page.url(), recordUrl, '同じ機能・同じグループIDを開いた');
  assert.equal(await readFile(recordPath, 'utf8'), original, 'パック追加で先の支出を書き換えない');
  await page.getByText('精算は済んでいます。', {exact: true}).waitFor();
  await page.getByRole('button', {name: '取り消す', exact: true}).click();
  await balances.getByText('受け取る 1,800円', {exact: true}).waitFor();
  await addExpense('帰りのタクシー', '1200', '吉田');
  await page.reload();
  await balances.getByText('受け取る 1,200円', {exact: true}).waitFor();
  await history.getByText('帰りのタクシー', {exact: true}).waitFor();
  assert.deepEqual(await readdir(directory), files);
  assert.equal(JSON.parse(await readFile(recordPath, 'utf8')).spend.length, 2);
  if (photos) await page.locator('.sf-app').screenshot({path: join(photos, 'split-group.png')});
  await page.setViewportSize({width: 390, height: 844});
  assert.ok(await page.locator('.sf-app').evaluate(el => el.scrollWidth <= el.clientWidth + 2));
  await page.setViewportSize({width: 1380, height: 960});
  console.log('割り勘を単独追加し、旅行パック追加後も同じグループで支出2件と残高を実保存・再表示');
};
