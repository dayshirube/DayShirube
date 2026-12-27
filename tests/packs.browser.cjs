// パックの画面: 入れる・外すで、サイドバーの画面が出る・消える（docs/packs.md）
// 起動: node tests/packs.browser.cjs <playwright-core> - http://127.0.0.1:<試験用 serve のポート>
// 試験の途中で「学習」パックを外して戻す（ワークスペースの data/packs.yaml を書く）。本物のワークスペースでは動かさない。
// Setup: pack on learning --yes
// Setup: pack on engineer --yes
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8770';
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(origin + '/#/packs');
    await page.mouse.move(640, 400);  // Start away from the hover-triggered sidebar.
    await page.locator('.pk-feature').waitFor();
    assert.equal(await page.locator('.pk-tabs a[aria-current="page"]').getAttribute('href'), '#/packs');
    assert.equal(await page.locator('[data-pack="learning"]').count(), 0, 'discovery does not show the enable switch');
    await page.locator('.pk-tabs a[href="#/packs?tab=installed"]').click();
    await page.locator('.pk-tabs a[href="#/packs?tab=installed"][aria-current="page"]').waitFor();
    assert.equal(await page.locator('.pk-feature').count(), 0);
    await page.locator('.pk-card').first().waitFor();
    assert.ok(await page.locator('.pk-card').count() >= 5, 'official packs should be listed');

    // 公式パックは画面ではスイッチを持たない（「…」の外す／見つけるの追加）。試験ではサーバーに直接頼んで読み直す
    const setPack = async (id, on) => {
      await page.evaluate(([x, v]) => api('/api/packs', { id: x, enabled: v, confirm: false }), [id, on]);
      await page.reload(); await page.waitForFunction(([x, v]) => typeof D !== 'undefined' && D.packs.find((p) => p.id === x).enabled === v, [id, on]);
    };
    const notebook = page.locator('#nav a[data-route="notebook"]');
    if (!(await page.evaluate(() => D.packs.find((p) => p.id === 'learning').enabled))) await setPack('learning', true);
    assert.equal(await notebook.isHidden(), false, 'notebook is shown while the learning pack is on');

    await setPack('learning', false);
    assert.equal(await notebook.isHidden(), true, 'notebook is hidden after the learning pack is off');
    if (process.argv[5]) await page.screenshot({ path: process.argv[5] });

    // 外したまま開き直すと、学習パックのコードは読み込まれない（/packs.js に入らない・/api/learning も無い）
    await page.reload();
    await page.locator('.pk-card').first().waitFor();
    assert.equal(await page.locator('#nav a[data-route="notebook"]').count(), 0, 'notebook is not loaded while the pack is off');
    assert.equal(await page.evaluate(() => typeof viewNotebook), 'undefined');
    assert.equal(await page.evaluate(async () => (await fetch('/api/learning', { headers: { 'X-Focus': '1' } })).status), 404);

    await setPack('learning', true);
    await page.locator('#nav a[data-route="notebook"]').waitFor({ state: 'attached' });
    await page.goto(origin + '/#/notebook');
    await page.locator('#view[data-route="notebook"]').waitFor();
    assert.equal(await page.evaluate(() => !!D.learning), true, 'learning data comes back from the pack');
    if (process.argv[6]) await page.screenshot({ path: process.argv[6] });
    // 見た目（/packs.css）と、今日の画面の欄（packSlotAdd）もパックから来る
    assert.ok((await page.evaluate(async () => (await fetch('/packs.css')).text())).includes('.nb-'), 'notebook styles come from the pack');
    // ほかのパック（勤怠など）も同じ欄に足すので、数ではなく学習パックの欄があるかを見る
    assert.ok(await page.evaluate(() => (PACK_SLOTS['today.side'] || []).some((x) => /nb-due|nbDueCard/.test(String(x.fn || x)))), 'the learning pack adds a panel to today');
    await page.goto(origin + '/#/today');
    await page.locator('#view[data-route="today"]').waitFor({ state: 'attached' });
    await page.goto(origin + '/#/packs?tab=installed');
    await page.locator('.pk-card').first().waitFor();

    // もう一度外して入れ直す（画面の切り替えで、サイドバーの項目が消えて戻る）
    await setPack('learning', false);
    await setPack('learning', true);
    await notebook.waitFor({ state: 'attached' });

    // チケット管理パックを外すと画面と API が消え、入れ直すと戻る
    assert.equal(await page.locator('.pk-card[data-pk-doc="engineer"] .pk-title').innerText(), 'チケット管理');
    assert.equal(await page.locator('[data-pack="engineer"]').count(), 0, '公式パックは入れる・外すのスイッチを持たない');
    assert.equal(await page.locator('[data-pack-pause="engineer"]').count(), 1, '公式パックは止めるスイッチを持つ');
    await setPack('engineer', false);
    assert.equal(await page.evaluate(() => typeof VIEWS.jira), 'undefined');
    assert.equal(await page.evaluate(async () => (await fetch('/api/jira', { method: 'POST', headers: { 'X-Focus': '1' }, body: '{}' })).status), 404);
    for (const r of ['board', 'projects', 'settings?tab=integrations']) { await page.goto(origin + '/#/' + r); await page.waitForTimeout(600); }
    assert.equal(await page.locator('.sub-seg a[href="#/jira"]').count(), 0, 'no ticket tab on the board');
    await page.goto(origin + '/#/packs?tab=installed'); await page.locator('.pk-card').first().waitFor();
    await setPack('engineer', true);
    assert.equal(await page.evaluate(() => typeof VIEWS.jira), 'function', 'the ticket view comes back');

    // Uninstall from My Packs, keeping the current part of the list across the asset reload.
    const ticketMenu = page.locator('.pk-card[data-pk-doc="engineer"] .pk-manage-menu');
    await ticketMenu.locator('summary').press('Enter');
    await ticketMenu.locator('[data-pack-uninstall="engineer"]').press('Enter');
    await page.evaluate(() => window.scrollTo({ top: 800, behavior: 'instant' }));
    await page.waitForFunction(() => window.scrollY === 800);
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.locator('dialog.ask button[value="ok"]').press('Enter')]);
    assert.equal(new URL(page.url()).hash, '#/packs?tab=installed');
    await page.waitForFunction(() => window.scrollY === 800);
    assert.equal(await page.locator('.pk-card[data-pk-doc="engineer"]').count(), 0);

    // A failed install stays retryable. A successful one survives exactly one asset reload.
    await page.goto(origin + '/#/packs');
    const install = page.locator('.pk-row [data-pack-install="engineer"]');
    const added = page.locator('#toast.show.pk-added');
    await page.route('**/api/packs', route => route.fulfill({ status: 400, json: { error: 'install failed' } }), { times: 1 });
    await install.click();
    await page.locator('#toast.show.err').waitFor();
    assert.equal(await added.count(), 0);
    assert.ok(await install.isEnabled());
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), install.click()]);
    await added.waitFor();
    assert.equal(await added.locator('span').innerText(), '「チケット管理」を追加しました');
    assert.equal(await added.locator('svg').evaluate(el => getComputedStyle(el).animationName), 'none');
    await added.getByRole('button', { name: '開く' }).click();
    await page.locator('#view[data-route="jira"]').waitFor();
    await page.goto(origin + '/#/packs');
    await page.reload();
    await page.locator('.pk-feature').waitFor();
    assert.equal(await added.count(), 0);
    assert.deepEqual(errors, []);
    console.log('packs.browser: ok');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
