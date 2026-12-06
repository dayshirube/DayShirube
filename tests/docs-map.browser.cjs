// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// 資料の ```map が地図になり、HTML に書き出すと地図が画像になることを確かめる
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const map = JSON.stringify({ title: '1日目', points: [
      { name: 'ホテル', lat: 48.8698, lng: 2.3317, time: '9:00' }, { name: '美術館', lat: 48.8606, lng: 2.3376 }],
      lines: [{ path: ['ホテル', '美術館'], label: '徒歩15分', mode: 'walk' }] });
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await page.route(/tile\.openstreetmap\.org/, route => route.fulfill({ body: png, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } }));
    await page.route(url => url.pathname === '/api/md', route => route.fulfill({ json: {
      text: ['# 旅行の計画', '', '## 1日目', '', '```map', map, '```', '', '本文の続き'].join('\n'), mtime: '2026-11-30 10:00', editable: true } }));
    await page.goto(origin + '/#/docs');
    await page.waitForFunction(() => typeof openDoc === 'function');
    await page.evaluate(() => openDoc('/tmp/plan/旅行.md'));
    await page.locator('.md-body .md-map .cmap-box.leaflet-container').waitFor();
    assert.equal(await page.locator('.md-body .cmap-pin').count(), 2);
    assert.equal(await page.locator('.md-body ol.cmap-list li').count(), 2);
    assert.equal(await page.locator('.md-body pre code.language-map').count(), 0);
    await page.waitForTimeout(500);
    const out = await page.evaluate(async () => {
      const b = await docExportBody(drawer.querySelector('.md-body'));
      const im = b.querySelector('.md-map img');
      return { img: im?.src.slice(0, 22), boxes: b.querySelectorAll('.cmap-box').length, w: im?.width };
    });
    assert.equal(out.img, 'data:image/jpeg;base64');   // 背景の地図があるので JPEG
    assert.equal(out.boxes, 0);
    assert.ok(out.w > 300);
    await page.screenshot({ path: process.env.SHOT || require('node:path').join(require('node:os').tmpdir(), 'docs-map.png') });
    console.log('ok docs-map');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
