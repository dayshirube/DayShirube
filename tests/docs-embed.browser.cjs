// 資料の本文に ![](図.drawio)・![](表.html)・SVG を埋め込めるかの試し。先に tests/docs-embed-server.py を動かしておく。
// 使い方: node tests/docs-embed.browser.cjs <playwright-core の場所> [Chromium の実行ファイルまたは -] [URL] [スクリーンショットの置き場]
// Server: tests/docs-embed-server.py
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  const origin = process.argv[4] || 'http://127.0.0.1:8978';
  const shots = process.argv[5];
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const { docs } = await (await page.request.get(origin + '/api/docs', { headers: { 'X-Focus': '1' } })).json();
    const readme = docs.find((d) => d.path.endsWith('/documents/README.md'));
    assert.ok(readme, '一覧に README.md');

    await page.goto(origin + '/#/docs');
    await page.evaluate((p) => openDoc(p), readme.path);
    // draw.io: 本文の中に図が描かれる
    await page.waitForFunction(() => document.querySelector('.md-embed.is-drawio .mxgraph svg')?.textContent.includes('Embedded box'));
    // HTML: 切り離した枠で、スクリプトも動く。高さは title の数
    const frame = page.locator('.md-embed.is-html iframe');
    assert.equal(await frame.getAttribute('sandbox').then((s) => s.includes('allow-same-origin')), false, '同じ出どころにしない');
    assert.equal(await frame.evaluate((f) => f.style.height), '300px');
    await page.frameLocator('.md-embed.is-html iframe').locator('#t', { hasText: 'script ran' }).waitFor();
    // SVG の画像と、本文に直接書いた SVG はそのまま出る
    assert.equal(await page.locator('.md-body img[alt="Dot"]').count(), 1, 'SVG の画像');
    assert.equal(await page.locator('.md-body #inline-rect').count(), 1, '本文に書いた SVG');
    // 本文に直接書いた iframe は出さない（埋め込みは画像の書き方だけ）
    assert.equal(await page.locator('.md-body #raw-frame').count(), 0, '直接の iframe は消す');
    // 「開く」で資料のビューアへ
    assert.equal(await page.locator('.md-embed.is-drawio [data-doc$="/images/flow.drawio"]').count(), 1);
    if (shots) await page.screenshot({ path: shots + '/docs-embed.png', fullPage: true });

    assert.deepEqual(errors, []);
    console.log('docs-embed: ok');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
