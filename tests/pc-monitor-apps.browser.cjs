// Usage: node tests/pc-monitor-apps.browser.cjs <playwright-core module> [chromium executable or -] [url]
// The load history shows memory and CPU per app at the selected time, and follows the time as it moves.
const assert = require('node:assert/strict');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');
const pcSample = require('./sample-pc.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1380, height: 1000 } });
    page.setDefaultTimeout(8000);
    const errors = [], asked = [];
    page.on('pageerror', (error) => errors.push(error.message));
    // The real server: a time without a sample has no apps (404 where load is not recorded at all)
    const real = await page.request.get(origin + '/api/pc/monitor?apps=1.5', { headers: { 'X-Focus': '1' } });
    if (real.status() !== 404) assert.deepEqual(await real.json(), { at: 1.5, apps: null });
    assert.notEqual((await page.request.get(origin + '/api/pc/monitor?apps=x', { headers: { 'X-Focus': '1' } })).status(), 200);
    const end = Math.floor(Date.now() / 1000), start = end - 3600;
    const samples = Array.from({ length: 121 }, (_, i) => [start + i * 30 + 0.125, 20 + i % 9, 'normal', 1.5]);
    const last = samples.at(-1)[0];
    const apps = (size) => ({ rows: [
      { n: 'DayShirube', v: size, cpu: 6.3, c: 4, parts: [{ n: 'WebKit.WebContent', v: size - 100, c: 3 }, { n: 'Python', v: 100, c: 1 }] },
      { n: '<b>Plain</b>', v: 640, cpu: 0.8, c: 1, parts: [{ n: '<b>Plain</b>', v: 640, c: 1 }] },
    ], rest: { apps: 12, v: 900, cpu: 2 } });
    let history = { enabled: true, sample_error: false, start, end, samples, events: [], apps: apps(9728) };
    await page.route('**/api/pc', (route) => route.request().method() === 'GET' ? route.fulfill({ json: pcSample() }) : route.abort());
    await page.route('**/api/pc/monitor?**', (route) => {
      const at = new URL(route.request().url()).searchParams.get('apps');
      if (at === null) return route.fulfill({ json: history });
      asked.push(Number(at));
      if (Number(at) === samples[5][0]) return route.fulfill({ status: 500, json: {} });
      return route.fulfill({ json: { at: Number(at), apps: Number(at) === samples[10][0] ? null : { ...apps(2048), rough: true } } });
    });
    await page.goto(origin + '/#/pc');
    const panel = page.locator('[data-pc-monitor-apps]'), rows = panel.locator('tbody tr');
    await panel.waitFor();
    assert.equal(await rows.count(), 3);
    assert.match(await rows.nth(0).innerText(), /DayShirube[\s\S]*WebKit\.WebContent ×3 9\.4 GB[\s\S]*Python 100 MB[\s\S]*6\.3%[\s\S]*9\.5 GB/);
    assert.equal(await rows.nth(1).locator('small').count(), 0);   // one process with the name of the app adds nothing
    assert.match(await rows.nth(1).innerText(), /<b>Plain<\/b>/);
    assert.match(await rows.nth(2).innerText(), /12/);
    if (process.env.SHOT_DIR) await page.locator('[data-pc-monitor]').screenshot({ path: path.join(process.env.SHOT_DIR, 'pc-monitor-apps.png') });

    const select = (index) => page.locator('[data-pc-monitor-scrub]').evaluate((el, value) => { el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); }, index);
    for (const index of [60, 50, 40]) await select(index);
    await rows.nth(0).filter({ hasText: '2.0 GB' }).waitFor();
    assert.deepEqual(asked, [samples[40][0]]);   // not the times on the way
    assert.match(await panel.innerText(), /目安/);
    await select(10);
    await panel.getByText('この時刻のアプリ別の記録はありません').waitFor();
    await select(5);
    await panel.getByText('アプリ別の記録を読み込めませんでした').waitFor();
    await select(120);
    await rows.nth(0).filter({ hasText: '9.5 GB' }).waitFor();
    assert.equal(asked.includes(last), false);

    // Windows records no apps: nothing about them is shown
    history = { ...history, platform: 'windows', samples: samples.map((row) => [...row, 50]), apps: undefined };
    await page.locator('[data-pc-monitor-range="6"]').click();
    await panel.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.pc-monitor-chart').count(), 2);
    assert.deepEqual(errors, []);
    console.log('ok pc-monitor-apps');
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
