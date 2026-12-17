// node tests/pack-plan.browser.cjs <playwright-core> <chromium> <fixture origin> [screenshot dir]
// Plan packs on My packs: owned ones unlock once, the rest invite to subscribe. The account is a fixture.
const assert = require('node:assert/strict');
const launch = require('./browser-launch.cjs');

(async () => {
  const browser = await launch();
  try {
    const origin = process.argv[4], out = process.argv[5];
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const account = { linked: true, billing: true, plan: { plan: 'ai', plan_name: 'DayShirube AI', active: true, ai: true, cloud: false },
      plans: [], cloud_url: 'https://cloud.example', billing_url: 'https://cloud.example/billing' };
    await page.route(url => url.pathname === '/api/account', route => route.fulfill({ json: account }));
    await page.goto(origin + '/#/packs?tab=installed');
    const shelf = page.locator('[data-plan-shelf]');
    await shelf.locator('[data-plan-pack="ai"].is-owned').waitFor();
    // A newly owned pack unlocks once; a pack not owned offers the subscription.
    assert.equal(await shelf.locator('[data-plan-pack="ai"].is-new').count(), 1);
    // The shelf comes last, and a new pack in it is brought into view.
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('.pk-wrap .pk-section')].at(-1).matches('[data-plan-shelf]')), true);
    await page.waitForFunction(() => { const r = document.querySelector('.pk-plan-card.is-owned').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
    assert.match(await shelf.locator('[data-plan-pack="ai"]').innerText(), /入手済み[\s\S]*利用枠を見る/);
    assert.equal(await shelf.locator('[data-plan-pack="cloud"].is-locked a[href="#/settings?tab=account"]').count(), 1);
    await page.waitForTimeout(1600);
    if (out) await page.locator('[data-plan-shelf]').screenshot({ path: `${out}/pack-plan-shelf.png` });
    await page.reload();
    await shelf.locator('[data-plan-pack="ai"].is-owned').waitFor();
    assert.equal(await shelf.locator('.is-new').count(), 0, 'the unlock plays only once');
    // Getting Cloud later celebrates only the new pack.
    account.plan = { ...account.plan, plan: 'set', cloud: true };
    await page.reload();
    await shelf.locator('[data-plan-pack="cloud"].is-new').waitFor();
    assert.equal(await shelf.locator('[data-plan-pack="ai"].is-new').count(), 0);
    // Offline: the shelf hides instead of showing everything as not owned.
    await page.unroute(url => url.pathname === '/api/account');
    await page.route(url => url.pathname === '/api/account', route => route.fulfill({ status: 502, json: { error: 'offline' } }));
    await page.reload();
    await page.locator('.pk-wrap').waitFor();
    await page.waitForTimeout(500);
    assert.equal(await page.locator('[data-plan-shelf]').count(), 0);
    assert.deepEqual(errors, []);
    console.log('pack-plan: ok');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
