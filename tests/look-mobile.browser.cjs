// スマホの画面（m.html）にも、PC の設定の「見た目」で選んだ着せ替えと差し色が効くかを確かめる（docs/screens.md）
// 起動: node tests/look-mobile.browser.cjs <playwright-core> - http://127.0.0.1:<試験用 serve のポート> [スクリーンショットの置き場]
// 試験用ワークスペースで和紙と墨（skin-sumi）を入れておく（pack on skin-sumi --yes）。最後に標準・着せ替えの色に戻す
// Setup: pack on skin-sumi --yes
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const origin = process.argv[4] || 'http://127.0.0.1:8770', out = process.argv[5];
  const b = await launchChromium();
  const ctx = await b.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true, colorScheme: 'light', reducedMotion: 'reduce' });
  const p = await ctx.newPage(); p.setDefaultTimeout(6000);
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const setUi = async (body) => { const r = await p.request.post(origin + '/api/ui', { data: body, headers: { 'X-Focus': '1' } }); assert.ok(r.ok(), await r.text()); };
  const vars = () => p.evaluate(() => { const s = getComputedStyle(document.documentElement); return [s.getPropertyValue('--page').trim(), s.getPropertyValue('--accent').trim()]; });

  try {
    await setUi({ skin: '', accent: '' });
    await p.goto(origin + '/m.html'); await p.locator('.m-tabs').waitFor(); await p.waitForTimeout(800);
    assert.deepEqual(await vars(), ['#f4f4f1', '#2a78d6'], 'standard');

    // PC で和紙と墨を選ぶと、スマホも開き直したときに着せ替わる
    await setUi({ skin: 'skin-sumi' });
    await p.reload(); await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#c0392b');
    assert.equal((await vars())[0], '#f3efe6');
    assert.equal(await p.locator('#skinCss').getAttribute('href'), 'skin/skin-sumi.css');
    if (out) await p.screenshot({ path: out + '/look-mobile-skin.png' });

    // 差し色は着せ替えより強い。暗いテーマでは暗い用の色
    await setUi({ accent: 'teal' });
    await p.reload(); await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#13827a');
    await p.emulateMedia({ colorScheme: 'dark' }); await p.waitForTimeout(200);
    assert.deepEqual(await vars(), ['#121110', '#26a69c'], 'dark skin + accent');
    if (out) await p.screenshot({ path: out + '/look-mobile-dark.png' });
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    await p.emulateMedia({ colorScheme: 'light' });

    // 戻すと標準に
    await setUi({ skin: '', accent: '' });
    await p.reload(); await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#2a78d6');
    assert.equal(await p.locator('#skinCss').getAttribute('href'), null);
    assert.deepEqual(errs, []);
    console.log('OK');
  } finally {
    await setUi({ skin: '', accent: '' }).catch(() => {});
    await b.close();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
