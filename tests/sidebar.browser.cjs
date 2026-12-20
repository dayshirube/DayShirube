// Run with `python3 tests/code-viewer-server.py --starter-packs` and the browser arguments in docs/code-structure.md.
// 新しいワークスペースの既定（最初の標準パックだけ）でメニューが収まるかを見る。--starter-packs が無いと全パックが入った状態になる。
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1200, height: 1100 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(4000);
    await page.addInitScript(() => localStorage.setItem('focus-tour-off', '1'));
    await page.goto(origin + '/#/chat');
    await page.locator('#updated .mode').waitFor({ state: 'attached' });
    const sidebar = page.locator('.sidebar');
    const nav = page.locator('#nav');
    const footer = page.locator('.sidebar-foot');

    await page.mouse.move(600, 200);
    await page.keyboard.press('Tab');
    await sidebar.locator('.brand').focus();
    await page.waitForFunction(() => {
      const sidebar = document.querySelector('.sidebar');
      return sidebar.contains(document.activeElement) && getComputedStyle(sidebar).opacity === '1';
    });
    await page.keyboard.press('Escape');
    await page.mouse.move(5, 120);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.sidebar')).opacity === '1');
    const footBox = await footer.boundingBox();
    assert.ok(footBox.y + footBox.height < 1100, 'the full footer should be visible when the sidebar opens');
    assert.ok(await nav.evaluate(el => el.scrollHeight === el.clientHeight), 'default menu should fit in a tall window');
    if (process.argv[5]) await sidebar.screenshot({ path: process.argv[5] });

    await page.setViewportSize({ width: 1200, height: 550 });
    const compactFoot = await footer.boundingBox();
    assert.ok(compactFoot.y + compactFoot.height < 550, 'the footer should fit below the scrollable menu');
    assert.ok(await nav.evaluate(el => el.scrollHeight > el.clientHeight), 'the menu should overflow on a short window');
    // クリック中も行が縮まず、項目の端で押しても画面が切り替わる。
    const link = nav.locator('a[data-route="packs"]');
    await link.scrollIntoViewIfNeeded();   // 短い画面ではメニューの最後の行は隠れている
    const row = await link.boundingBox();
    await page.mouse.move(row.x + 36, row.y + 4);
    await page.mouse.down();
    assert.deepEqual(await link.boundingBox(), row, 'a pressed row keeps its bounds in a short window');
    await page.mouse.up();
    await page.waitForURL('**/#/packs');

    await nav.hover();
    await page.mouse.wheel(0, 1000);
    await page.waitForFunction(() => {
      const menu = document.querySelector('#nav').getBoundingClientRect();
      const last = [...document.querySelectorAll('#nav a')].filter(a => a.offsetParent).at(-1).getBoundingClientRect();   // 表示している最後の項目
      return last.top >= menu.top && last.bottom <= menu.bottom + 1;
    });
    assert.deepEqual(await footer.boundingBox(), compactFoot, 'scrolling the menu should leave the footer in place');

    await page.locator('#navEditBtn').click();
    await page.locator('dialog.ne-dlg[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('dialog.ne-dlg[open]').waitFor({ state: 'hidden' });
    await page.keyboard.press('Escape');
    await page.mouse.move(600, 200);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.sidebar')).opacity === '0');

    await page.mouse.move(5, 120);
    await nav.locator('a[data-route="browser"]').click();
    await page.waitForURL('**/#/browser');
    await page.locator('.wb-query').waitFor();
    assert.equal(await page.locator('#pkStart').isVisible(), false);
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
