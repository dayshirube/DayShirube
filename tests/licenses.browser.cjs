// 「DayShirube 版」→ ライセンス（app/js/core/extensions.js の openLicenses・/api/licenses）。
//   node tests/licenses.browser.cjs <playwright-core> [chromium|-] [URL] [スクリーンショットの保存先]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/today`);
  await page.waitForFunction(() => typeof openAbout === 'function' && typeof D !== 'undefined' && D);
  await page.evaluate(() => openAbout());
  await page.getByRole('button', { name: /ライセンス|Licenses/ }).click();
  await page.waitForSelector('.licenses-body table');
  const links = await page.$$eval('.licenses-body a[href^="/vendor/"]', (xs) => xs.map((a) => a.getAttribute('href')));
  assert.ok(links.includes('/vendor/marked.LICENSE.txt'), links.join(','));
  assert.ok(links.includes('/vendor/mermaid.DEPENDENCIES.LICENSE.txt'), links.join(','));
  assert.ok(links.includes('/vendor/VENDOR.json'), '本文中の app/vendor/ へのリンクも開ける場所に');
  assert.equal(await page.$$eval('.licenses-body a[href="LICENSE"]', (xs) => xs.length), 0);
  for (const href of links) {   // 表から開けるライセンス文が、全部その場所にある
    const r = await page.request.get(base + href);
    assert.equal(r.status(), 200, href);
  }
  assert.match(await page.textContent('.licenses-pre'), /MIT License/);
  if (process.argv[5]) await page.screenshot({ path: process.argv[5] });
  assert.deepEqual(errors, []);
  await browser.close();
  console.log(`licenses: ok（ライセンス文へのリンク ${links.length} 個）`);
})().catch((e) => { console.error(e); process.exit(1); });
