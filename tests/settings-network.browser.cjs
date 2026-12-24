// Settings > Network on a throwaway workspace: the switch, the list, its copy, and what the switch holds back on the screen.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const shots = process.argv[5] || process.env.SHOTS || '';
    const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
    await context.addInitScript(() => {
      window.nativeStarts = 0;
      window.SpeechRecognition = window.webkitSpeechRecognition = class { start() { window.nativeStarts++; } stop() { this.onend?.(); } abort() {} };
      window.copied = '';
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { window.copied = text; } } });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [], catalog = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(url => url.pathname === '/api/pack-catalog', route => {   // never the real catalog
      const asked = new URL(route.request().url()).searchParams.get('asked') === '1';
      catalog.push(asked);
      return route.fulfill({ json: { catalogs: [], packs: [], developers: [], urls: [], held: !asked } });
    });
    const table = group => page.locator(`.net-${group} tbody tr`);
    const quiet = page.locator('[data-network-quiet]');

    await page.goto(origin + '/#/settings?tab=network');
    await quiet.waitFor();
    assert.equal(await quiet.isChecked(), false);
    assert.ok(await table('auto').count() >= 5);
    assert.ok(await table('press').count() >= 8);
    assert.ok(await table('link').count() >= 8);
    const osm = table('press').filter({ hasText: 'tile.openstreetmap.org' }).locator('.net-terms').first();
    assert.equal(await osm.getAttribute('href'), 'https://operations.osmfoundation.org/policies/tiles/');
    assert.match(await table('auto').first().innerText(), /アプリの更新の確認[\s\S]*6時間ごと[\s\S]*api\.github\.com[\s\S]*なし/);
    if (shots) await page.screenshot({ path: shots + '/settings-network.png', fullPage: true });

    await page.locator('[data-network-copy]').click();
    const lines = (await page.evaluate(() => window.copied)).split('\n').map(line => line.split('\t'));
    assert.deepEqual(lines[0], ['種類', '機能', 'いつ', '通信先', '送る内容']);
    assert.ok(lines.every(line => line.length === 5));
    assert.equal(lines.length, 1 + await page.locator('.net-table tbody tr').count());

    const listen = () => page.evaluate(() => new Promise(done => {
      const r = new webkitSpeechRecognition(), seen = [];
      r.onerror = event => seen.push(event.error);
      r.onend = () => done(seen.concat('end'));
      r.start();
      setTimeout(() => done(seen), 300);
    }));
    assert.deepEqual(await listen(), []);
    assert.equal(await page.evaluate(() => window.nativeStarts), 1);

    await page.locator('.ds-switch:has([data-network-quiet])').click();
    await page.locator('.net-note').waitFor();
    assert.equal(await quiet.isChecked(), true);
    assert.deepEqual(await listen(), ['audio-capture', 'end']);   // no voice leaves, and callers stop
    assert.equal(await page.evaluate(() => window.nativeStarts), 1);
    assert.match(await page.locator('#toast').innerText(), /通信を控えている/);
    if (shots) await page.screenshot({ path: shots + '/settings-network-quiet.png' });

    await page.reload();   // kept on this PC, and known to the screen from its data
    await quiet.waitFor();
    assert.equal(await quiet.isChecked(), true);
    assert.equal(await page.evaluate(() => D.quiet_network), true);

    await page.goto(origin + '/#/packs');
    const load = page.locator('[data-pkcat-retry]');
    await load.waitFor();
    assert.equal((await load.innerText()).trim(), '最新の一覧を読み込む');
    if (shots) await page.locator('.pk-catalog-feedback').screenshot({ path: shots + '/settings-network-packs.png' });
    await load.click();
    await page.waitForFunction(() => PACK_CAT.data?.held === false);
    assert.equal(catalog.at(-1), true);

    await page.goto(origin + '/#/settings?tab=network');
    await page.setViewportSize({ width: 390, height: 844 });
    await quiet.waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (shots) await page.screenshot({ path: shots + '/settings-network-narrow.png', fullPage: true });
    await page.locator('.ds-switch:has([data-network-quiet])').click();
    await page.waitForFunction(() => D.quiet_network === false && !NETWORK.saving);
    await page.setViewportSize({ width: 1200, height: 900 });   // no logos of the AI makers, only letters
    await page.goto(origin + '/#/settings?tab=ai');
    await page.locator('.ai-mark').first().waitFor();
    assert.deepEqual([...new Set(await page.locator('.ai-mark').allInnerTexts())].filter(x => !['Cl', 'Cx', 'Ag'].includes(x)), []);
    assert.deepEqual(await page.$$eval('.int-icon img', xs => xs.filter(x => !x.src.includes('/brand/bridge-')).map(x => x.src)), []);
    if (shots) await page.screenshot({ path: shots + '/settings-ai-marks.png' });
    assert.deepEqual(errors, []);
    console.log('settings network: ok');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
