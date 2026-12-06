// 設定の「見た目」で着せ替えを作る: 試し見・点検・保存して使う・直す・やめる（docs/screens.md）
// 起動: node tests/look-editor.browser.cjs <playwright-core> - http://127.0.0.1:<試験用 serve のポート> [スクリーンショットの置き場]
// 試験用ワークスペースに packs/my-theme-* を作る（最後に標準へ戻す。作った着せ替えは残る）
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const origin = process.argv[4] || 'http://127.0.0.1:8770', out = process.argv[5];
  const b = await launchChromium();
  const p = await b.newPage({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce', colorScheme: 'light' });
  p.setDefaultTimeout(6000);
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const cssVar = (k) => p.evaluate((k) => getComputedStyle(document.documentElement).getPropertyValue(k).trim(), k);
  const waitVar = (k, v) => p.waitForFunction(([k, v]) => getComputedStyle(document.documentElement).getPropertyValue(k).trim() === v, [k, v]);
  const setColor = (k, v) => p.locator(`[data-look-ed-color="${k}"]`).evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
  const post = (body) => p.request.post(origin + '/api/ui', { data: body, headers: { 'X-Focus': '1' } });

  try {
    assert.ok((await post({ skin: '', accent: 'teal' })).ok());
    await p.goto(origin + '/#/settings?tab=look');
    await p.locator('[data-look-ed-open=""]').click();   // 標準から作る
    await p.locator('#lookEd').waitFor();
    assert.equal(await p.evaluate(() => document.documentElement.dataset.accent), undefined, '作っている間は着せ替えの差し色で見る');

    // 色を変えると、画面全体ですぐ試せる
    await setColor('page', '#eef2ea'); await setColor('ink', '#18231b'); await setColor('accent', '#2f7a4a');
    await waitVar('--page', '#eef2ea');
    await p.locator('[data-look-ed-texture="dots"]').click();
    await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--skin-texture').includes('16px'));
    await p.locator('.look-ed-ok').waitFor();

    // 読みにくい文字の色は保存できない
    await setColor('ink', '#e0e6e0');
    await p.locator('.look-ed-msgs .err').first().waitFor();
    assert.ok(await p.locator('[data-look-ed-save]').isDisabled());
    await setColor('ink', '#18231b');
    await p.locator('.look-ed-ok').waitFor();

    // 暗いテーマも直す
    await p.locator('[data-look-ed-mode="dark"]').click();
    assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), 'dark');
    await setColor('page', '#0e1410');
    await waitVar('--page', '#0e1410');
    if (out) await p.screenshot({ path: out + '/look-editor.png' });

    // 保存して使う → 一覧に並び、選ばれる。差し色の設定（teal）は戻る
    await p.locator('[data-look-ed-name]').fill('森の朝');
    await p.locator('[data-look-ed-save]').click();
    const card = p.locator('.look-skin.on'); await card.waitFor();
    assert.equal(await card.innerText(), '森の朝');
    const id = await card.getAttribute('data-look-skin');
    assert.match(id, /^my-theme-\d+$/);
    assert.equal(await p.locator('#themePreview').count(), 0);
    assert.equal(await p.evaluate(() => document.documentElement.dataset.accent), 'teal');
    assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), undefined, '明暗は元に戻る');
    await waitVar('--page', '#eef2ea');

    // 直す: 同じ着せ替えを直し、保存すると CSS を読み直す
    await p.locator(`[data-look-ed-open="${id}"]`).click();
    await p.locator('#lookEd').waitFor();
    assert.equal(await p.locator('[data-look-ed-name]').inputValue(), '森の朝');
    await setColor('page', '#f2efe4'); await p.locator('.look-ed-ok').waitFor();
    await p.locator('[data-look-ed-save]').click();
    await p.locator('.look-skin.on').waitFor();
    await waitVar('--page', '#f2efe4');

    // やめると、試し見をやめて元の見た目に戻る
    await p.locator(`[data-look-ed-open="${id}"]`).click();
    await setColor('page', '#ffffff'); await waitVar('--page', '#ffffff');
    await p.locator('[data-look-ed-cancel]').click();
    await waitVar('--page', '#f2efe4');
    assert.deepEqual(errs, []);
    console.log('OK');
  } finally {
    await post({ skin: '', accent: '' }).catch(() => {});
    await b.close();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
