// パックの画面: カードを押すとパックの説明（README.md と中身の表）が資料のように開く。「見つける」に手元のパックが出る（docs/packs.md）
// 起動: node tests/pack-doc.browser.cjs <playwright-core> - http://127.0.0.1:<試験用 serve のポート> [スクリーンショットの置き場]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8770', shots = process.argv[5];
    const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(origin + '/#/packs');
    await page.mouse.move(640, 400);  // Start away from the hover-triggered sidebar.
    await page.locator('.pk-feature').waitFor();
    assert.equal(await page.locator('.pk-card details').count(), 0, 'cards have no 詳細 toggle');

    // 標準パックのカードを押すと README が開く
    await page.locator('[data-pk-doc="basics"] [data-pk-doc-open]:visible').first().click();   // おすすめ枠かパックのカード（隠れたスライドは除く）
    const drawer = page.locator('#drawer.open');
    await drawer.waitFor();
    assert.match(await drawer.locator('.d-title').innerText(), /業務の基本/);
    assert.ok(await drawer.locator('.pk-doc h2', { hasText: 'できること' }).count(), 'README is rendered');
    assert.ok(await drawer.locator('.pk-doc table').count() >= 2, 'README table and contents table');
    await drawer.locator('.pk-doc .mermaid svg').waitFor();   // README の ```mermaid を図に
    if (shots) await page.screenshot({ path: shots + '/doc-basics.png' });
    await page.keyboard.press('Escape');

    // 学習: README の SVG（docs/map.svg）を /pack-doc/ で読む
    await page.locator('[data-pk-doc="learning"] .pk-title:visible').first().click();
    await drawer.locator('.pk-doc img[src^="/pack-doc/learning/"]').waitFor();
    assert.ok(await drawer.locator('.pk-doc img').evaluate((im) => im.complete && im.naturalWidth > 0), 'svg loaded');
    await page.keyboard.press('Escape');

    // ボタンを押してもカードの説明は開かない
    const local = page.locator('.pk-section', { hasText: '手元のパック' });
    if (await local.count()) {
      const card = local.locator('.pk-card').first();
      await card.locator('.pk-title').click();
      await drawer.waitFor();
      assert.ok(await drawer.locator('.pk-doc td', { hasText: '手元のパック' }).count(), 'kind row');
      if (shots) await page.screenshot({ path: shots + '/doc-local.png' });
      await page.keyboard.press('Escape');
    }
    // 同名カードが並んでも、同梱の操作ガイドは署名済み一覧の対象版にだけ出る。
    const versionedGuides = await page.evaluate(() => {
      const original = PACK_CAT.data;
      const digest = D.pack_catalog_guides.hello.sha256;
      const items = ["custom", "signed"].map(catalog_url => ({ id: "hello", catalog_url, sha256: digest }));
      try {
        PACK_CAT.data = { catalogs: [{url: "custom"}, {url: "signed", verified: true}], packs: items };
        const hasGuide = url => !!packDocItem("catalog", "hello", url).readme;
        const matched = hasGuide("signed"), custom = hasGuide("custom");
        items[1].sha256 = "other-version";
        return [matched, custom, hasGuide("signed")];
      } finally { PACK_CAT.data = original; }
    });
    assert.deepEqual(versionedGuides, [true, false, false]);

    // 一覧の読み込み中に入力しても、検索語と入力欄のフォーカスが保たれる。
    let releaseCatalog;
    let failNextCatalog = false;
    const catalogReady = new Promise(resolve => { releaseCatalog = resolve; });
    const asked = [];   // whether each read says that the person asked for it (?asked=1)
    await page.route(url => url.pathname === '/api/pack-catalog', async request => {
      asked.push(new URL(request.request().url()).searchParams.get('asked') === '1');
      await catalogReady;
      if (failNextCatalog) {
        failNextCatalog = false;
        await request.fulfill({ status: 503, json: { error: 'カタログに接続できませんでした' } });
        return;
      }
      await request.fulfill({ json: {
        catalogs: [{ url: 'https://example.test/catalog.json', verified: true }],
        packs: [{ id: 'reading-list', name: '読書候補メモ', author: 'Creo', catalog_url: 'https://example.test/catalog.json' }],
      } });
    });
    await page.reload();
    const search = page.getByRole('searchbox', { name: 'パックを検索' });
    const reading = page.locator('.pk-card[data-pk-doc="reading-list"]');
    await search.fill('ＣＲＥＯ');
    assert.equal(await page.locator('.pk-search-status').innerText(), '読み込み中…');
    releaseCatalog();
    await reading.waitFor();
    assert.equal(await search.inputValue(), 'ＣＲＥＯ');
    assert.equal(await search.evaluate(el => document.activeElement === el), true);
    assert.equal(await page.locator('.pk-feature').isHidden(), true);
    assert.equal(await page.locator('.pk-search-status').innerText(), '1件');
    await search.fill('該当しない検索語');
    assert.equal(await reading.isHidden(), true);
    assert.equal(await page.locator('.pk-search-status').innerText(), '一致するパックが見つかりません。');
    await page.getByRole('button', { name: '検索をクリア' }).click();
    await reading.waitFor();
    await page.locator('.pk-feature').waitFor();
    assert.equal(await search.inputValue(), '');

    // 「見つける」を開き直すと自動で取得し、失敗時だけ再試行ボタンが出る。
    const retry = page.getByRole('button', { name: '再試行', exact: true });
    assert.equal(await page.getByRole('button', { name: '読み直す', exact: true }).count(), 0);
    assert.equal(await retry.count(), 0);
    await page.locator('.pk-tabs a[href="#/packs?tab=installed"]').click();
    await page.locator('.pk-tabs a[href="#/packs?tab=installed"][aria-current="page"]').waitFor();
    failNextCatalog = true;
    await page.locator('.pk-tabs a[href="#/packs"]').click();
    await retry.waitFor();
    assert.equal(await reading.isVisible(), true, 'previous cards remain available');
    await retry.click();
    await retry.waitFor({ state: 'detached' });
    assert.equal(await reading.isVisible(), true);
    assert.deepEqual(asked.slice(-2), [false, true], 'only the retry button counts as asked');
    assert.deepEqual(errors, []);
    console.log('ok pack-doc');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
