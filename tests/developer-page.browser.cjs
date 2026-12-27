// 開発者ページ: 置き場のパックの作者名を押すと、プロフィールとその人のパックが開く（features/developer-page.js・docs/packs.md）
// 起動: node tests/developer-page.browser.cjs <playwright-core> - http://127.0.0.1:<試験用 serve のポート> [画像の保存先]
// 置き場（/api/pack-catalog）は偽物に差し替える。
const assert = require('node:assert/strict');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

const pack = (id, name, extra) => ({ id, name, description: name + 'の説明', version: '1', author: '', author_icon: '', author_id: '', icon: '',
  permissions: [], source: 'o/r/' + id, catalog: '試しの置き場', catalog_url: 'https://example.com/catalog.json', installed: false, official: false, ...extra });
const catalog = {
  catalogs: [{ url: 'https://example.com/catalog.json', name: '試しの置き場', error: null },
    { url: 'https://example.com/official.json', name: '公式の置き場', error: null, verified: true }],
  urls: ['https://example.com/catalog.json'],
  developers: [{ id: 'tanaka-dev', name: '田中さん', icon: '', bio: '毎日の記録を楽にするパックを作っています。', links: ['https://example.com/tanaka'],
    catalog: '試しの置き場', catalog_url: 'https://example.com/catalog.json' }],
  packs: [
    pack('focus-log', '集中の記録', { author: '田中さん', author_id: 'tanaka-dev' }),
    pack('meal-note', '食事メモ', { author: '田中さん', author_id: 'tanaka-dev' }),
    pack('old-pack', '古い置き場のパック', { author: '佐藤さん' }),
    pack('other', '別の人のパック', { author: '田中さん', author_id: 'another-dev' }),
    // The official badge follows author_id in the verified catalog, not the author's name
    pack('official-new', '公式の新しいパック', { author: 'DayShirube', author_id: 'dayshirube', catalog_url: 'https://example.com/official.json' }),
    pack('name-only', '名前だけ公式', { author: 'DayShirube', author_id: 'someone', catalog_url: 'https://example.com/official.json' }),
  ],
  cached: false,
};

(async () => {
  const shots = process.argv[5];
  const origin = process.argv[4] || 'http://127.0.0.1:8976';
  for (const theme of ['light', 'dark']) {
    const browser = await launchChromium();
    try {
      const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce', colorScheme: theme });
      page.setDefaultTimeout(6000);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('**/api/pack-catalog*', (route) => route.fulfill({ json: catalog }));
      await page.goto(origin + '/#/packs');
      await page.mouse.move(640, 400);  // Start away from the hover-triggered sidebar.
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      const name = page.locator('.pk-card[data-pk-doc="focus-log"] [data-pk-dev]');
      await name.waitFor();
      const badge = (id) => page.locator(`.pk-card[data-pk-doc="${id}"] .pk-origin`).first().innerText();
      assert.equal(await badge('official-new'), '公式');
      assert.equal(await badge('name-only'), '公式カタログ');
      await name.click();
      await page.waitForSelector('#drawer .dev-head');
      const body = await page.locator('#drawer .dev-page').innerText();
      assert.match(body, /田中さん[\s\S]*@tanaka-dev[\s\S]*毎日の記録/);
      assert.equal(await page.locator('#drawer .dev-links a').getAttribute('href'), 'https://example.com/tanaka');
      const ids = await page.locator('#drawer .pk-card').evaluateAll((cards) => cards.map((c) => c.dataset.pkDoc));
      assert.deepEqual(ids, ['focus-log', 'meal-note'], '同じ ID のパックだけ（名前が同じ別の人は出ない）');
      assert.equal(await page.locator('#drawer .pk-card [data-pk-dev]').count(), 0, 'ページの中のカードに作者は出さない');
      if (shots) await page.screenshot({ path: path.join(shots, `developer-page-${theme}.png`) });

      // ページの中のカードを押すと、パックの説明に移る
      await page.locator('#drawer .pk-card[data-pk-doc="meal-note"] .pk-title').click();
      await page.waitForFunction(() => document.querySelector('#drawer .d-title')?.textContent === '食事メモ');
      await page.keyboard.press('Escape');

      // author_id の無い古い置き場は、作者名でまとめる
      await page.locator('.pk-card[data-pk-doc="old-pack"] [data-pk-dev]').click();
      await page.waitForFunction(() => document.querySelector('#drawer .dev-head .d-title')?.textContent === '佐藤さん');
      assert.deepEqual(await page.locator('#drawer .pk-card').evaluateAll((cards) => cards.map((c) => c.dataset.pkDoc)), ['old-pack']);
      // 手元のパック（置き場に無いもの）も同じ作者なら「手元のパック」に出る。自分なら 256px のアイコンを使う
      await page.keyboard.press('Escape');
      await page.evaluate(() => {
        D.packs.push({ id: 'my-local', name: '手元の試し', description: '', author: '田中さん', author_id: 'tanaka-dev', author_icon: '', official: false, enabled: false, version: '0.1.0', permissions: [] });
        D.developer_profile = { author: '田中さん', id: 'tanaka-dev', author_icon: 'data:image/png;base64,iVBORw0KGgo=', bio: '', links: [] };
      });
      await page.evaluate(() => openDeveloperPage('tanaka-dev', '田中さん', document.body));
      await page.waitForFunction(() => document.querySelectorAll('#drawer .pk-section').length === 2);
      assert.deepEqual(await page.locator('#drawer .pk-section').nth(1).locator('.pk-card').evaluateAll((cards) => cards.map((c) => c.dataset.pkDoc)), ['my-local']);
      assert.equal(await page.locator('#drawer .dev-page').innerText().then((t) => /毎日の記録/.test(t)), true, '置き場の developers があればそちらを使う');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
  console.log('ok developer-page');
})().catch((e) => { console.error(e); process.exit(1); });
