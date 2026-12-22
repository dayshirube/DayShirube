// 資料ビューアで PowerPoint・Word を描けるかの試し。先に tests/office-view-server.py を動かしておく。
// 使い方: node tests/office-view.browser.cjs <playwright-core の場所> [Chromium の実行ファイルまたは -] [URL] [スクリーンショットの置き場]
// Server: tests/office-view-server.py
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  const origin = process.argv[4] || 'http://127.0.0.1:8977';
  const shots = process.argv[5];
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const { docs } = await (await page.request.get(origin + '/api/docs', { headers: { 'X-Focus': '1' } })).json();
    const pptx = docs.find((d) => d.path.endsWith('/demo.pptx'));
    const docx = docs.find((d) => d.path.endsWith('/report.docx'));
    assert.equal(pptx?.kind, 'office', '一覧に .pptx が office として並ぶ');
    assert.equal(docx?.kind, 'office', '一覧に .docx が office として並ぶ');

    // 外のファイルは出さない
    const outside = await page.request.get(origin + '/api/office?path=' + encodeURIComponent('/etc/hosts'), { headers: { 'X-Focus': '1' } });
    assert.ok(!outside.ok(), '登録フォルダの外は断る');
    const noHeader = await page.request.get(origin + '/api/office?path=' + encodeURIComponent(pptx.path));
    assert.equal(noHeader.status(), 403, '独自ヘッダの無い読み込みは断る');

    await page.goto(origin + '/#/docs');
    await page.evaluate((p) => openDoc(p), pptx.path);
    await page.waitForFunction(() => document.querySelector('.office-view.is-pptx')?.shadowRoot?.textContent.includes('Second slide'));
    assert.ok(await page.locator('.mdoc-bar [data-open-app]').count() === 1, '上のバーに「アプリで開く」');
    assert.equal(await page.locator('.mdoc-bar [data-doc-edit]').count(), 0, 'Markdown の「編集」は出さない');
    // 画面のアイコン用の CSS（svg を 20px にする）が効かず、図形が本来の大きさで出る
    const big = await page.evaluate(() => [...document.querySelector('.office-view').shadowRoot.querySelectorAll('svg')].some((s) => s.getBoundingClientRect().width > 100));
    assert.ok(big, '図形が画面のアイコン用 CSS で縮まない');
    if (shots) await page.screenshot({ path: shots + '/office-pptx.png' });

    await page.evaluate((p) => openDoc(p), docx.path);
    await page.waitForFunction(() => document.querySelector('.office-view.is-docx')?.shadowRoot?.textContent.includes('Body text of the report.'));
    const links = await page.evaluate(() => [...document.querySelector('.office-view').shadowRoot.querySelectorAll('a')].map((a) => ({ text: a.textContent, href: a.getAttribute('href'), target: a.target })));
    const web = links.find((l) => l.text.includes('Web link'));
    const bad = links.find((l) => l.text.includes('Script link'));
    assert.equal(web?.target, '_blank', 'Web のリンクは新しいタブ');
    assert.ok(!bad?.href || !/^javascript:/i.test(bad.href), 'javascript: のリンクは押せない');
    if (shots) await page.screenshot({ path: shots + '/office-docx.png' });

    assert.deepEqual(errors, []);
    console.log('office-view: ok');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
