// サイドバーのアイコンのみ表示: 切り替え・保存（data/ui.yaml の nav_style）・見た目・スマホ幅を確かめる（docs/screens.md）
// 起動: node tests/nav-icons.browser.cjs <playwright-core> - http://127.0.0.1:<試験用 serve のポート> [スクリーンショットの置き場]
// 試験用ワークスペースの ui.yaml を書き換える（最後に labels に戻す）
const launchChromium = require('./browser-launch.cjs');
const assert = require('node:assert/strict');
(async () => {
  const origin = process.argv[4] || 'http://127.0.0.1:8770', out = process.argv[5];
  const b = await launchChromium();
  const p = await b.newPage({ viewport: { width: 1200, height: 760 }, reducedMotion: 'reduce' });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(origin + '/#/today'); await p.waitForTimeout(1200);
  const indicator = p.locator('#navIndicator');
  await indicator.waitFor({ state: 'visible' });
  // 設定を開くとサイドバーの選択が外れる。表示を切り替えても直前の画面の色帯が残らない。
  await p.evaluate(() => { location.hash = '#/settings?tab=look'; });
  for (const style of ['icons', 'labels']) {
    const choice = p.locator(`[data-set-main="look"] [data-nav-style="${style}"]`);
    await choice.click();
    await choice.and(p.locator('[aria-pressed="true"]')).waitFor();
    assert.equal(await p.locator('#nav a.active').count(), 0);
    assert.equal(await indicator.isVisible(), false, `設定の ${style} 表示で直前の色帯が残る`);
  }
  await p.evaluate(() => { location.hash = '#/today'; });
  await p.waitForFunction(() => {
    const today = document.querySelector('#nav a[data-route="today"].active')?.getBoundingClientRect();
    const bar = document.querySelector('#navIndicator').getBoundingClientRect();
    return today && bar.height > 0 && Math.abs(bar.top - today.top) <= 1;
  }, undefined, { timeout: 4000 });
  // 左端に寄せてサイドバーを出し、「サイドバーを整える」を開く
  await p.mouse.move(4, 300); await p.waitForTimeout(300); await p.mouse.move(100, 700); await p.waitForTimeout(300);
  await p.locator('#navEditBtn').click();
  // The segmented control reflects the saved style only after the server replies.
  const selectStyle = async style => {
    const choice = p.locator(`#navEditDlg [data-nav-style="${style}"]`);
    await choice.click();
    await choice.and(p.locator('[aria-pressed="true"]')).waitFor();
  };
  await selectStyle('icons');
  assert.equal(await p.evaluate(() => document.documentElement.dataset.nav), 'icons');
  if (out) await p.screenshot({ path: out + '/icons-dialog.png' });
  await p.keyboard.press('Escape'); await p.mouse.move(700, 400); await p.waitForTimeout(400);
  // 再読み込みしても残る（ui.yaml に保存）
  await p.reload(); await p.waitForTimeout(1200); await p.mouse.move(700, 400); await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => document.documentElement.dataset.nav), 'icons');
  const m = await p.evaluate(() => {
    const s = document.querySelector('.sidebar').getBoundingClientRect(), main = document.querySelector('.main').getBoundingClientRect();
    const a = document.querySelector('#nav a[data-route="today"]');
    return { sideW: s.width, sideOpacity: getComputedStyle(document.querySelector('.sidebar')).opacity, mainLeft: main.left, tip: a.dataset.tip, title: a.getAttribute('title'),
      labelW: a.querySelector('span').getBoundingClientRect().width, overflowX: document.documentElement.scrollWidth - innerWidth };
  });
  console.log(m);
  assert.equal(m.sideW, 68); assert.equal(m.sideOpacity, '1'); assert.ok(m.mainLeft >= 68); assert.match(m.tip, /^今日\|キー /); assert.equal(m.title, null); assert.ok(m.labelW <= 1); assert.equal(m.overflowX, 0);
  // マウスを乗せると、チャットのアイコンと同じ吹き出しに名前とキーが出る
  await p.locator('#nav a[data-route="today"]').hover(); await p.waitForTimeout(250);
  assert.match(await p.locator('#tooltip.show').innerText(), /今日[\s\S]*キー/);
  await p.locator('#navEditBtn').hover(); await p.waitForTimeout(250);
  assert.match(await p.locator('#tooltip.show').innerText(), /サイドバーを整える/);
  assert.equal(await p.locator('#navEditBtn').getAttribute('title'), null);
  if (out) await p.screenshot({ path: out + '/icons-tip.png' });
  // アイコンを押すと画面が切り替わる
  await p.locator('#nav a[data-route="calendar"]').click(); await p.waitForTimeout(400);
  assert.match(p.url(), /#\/(calendar|week)/);
  if (out) await p.screenshot({ path: out + '/icons-light.png' });
  await p.emulateMedia({ colorScheme: 'dark' }); await p.waitForTimeout(300);
  if (out) await p.screenshot({ path: out + '/icons-dark.png' });
  // スマホ幅は下のバーのまま
  const mobile = await launchChromium(); // macOS のテスト用 Chromium は単一プロセスで起動する
  const ph = await mobile.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  await ph.goto(origin + '/#/today'); await ph.waitForTimeout(1200);
  console.log('mobile overflow', await ph.evaluate(() => document.documentElement.scrollWidth - innerWidth));
  if (out) await ph.screenshot({ path: out + '/icons-mobile.png' });
  await mobile.close();
  // 戻す
  await p.mouse.move(30, 700); await p.locator('#navEditBtn').click();
  await selectStyle('labels');
  assert.equal(await p.evaluate(() => document.documentElement.dataset.nav), undefined);
  assert.equal(await p.locator('#nav a[data-route="today"]').getAttribute('data-tip'), null);
  assert.match(await p.locator('#navEditBtn').getAttribute('title'), /サイドバーを整える/);
  console.log(errs.length ? errs : 'no errors', 'OK');
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
