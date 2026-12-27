// node tests/start-phone-first.browser.cjs <playwright-core> <chromium> <fixture origin>
// Someone who started DayShirube AI on the phone links this PC from the AI step and keeps using it,
// without the subscribe step. The account and sign-in page are fixtures.
const assert = require('node:assert/strict');
const launch = require('./browser-launch.cjs');

(async () => {
  const browser = await launch();
  try {
    const origin = process.argv[4];
    const errors = [];
    const gateway = 'https://cloud.example';
    const prices = { billing: true, test: false, plans: [
      { id: 'free', name: '無料', price: 0 },
      { id: 'ai', name: 'DayShirube AI', price: 1480, included_microusd: 5000000 },
      { id: 'set', name: 'AI ＋ Cloud', price: 1780, included_microusd: 5000000 },
    ] };
    // One page for both runs: the test browser runs as a single process.
    const page = await browser.newPage({ viewport: { width: 1024, height: 820 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(9000);
    page.on('pageerror', e => errors.push(e.message));
    let actions, account, ready;
    await page.context().route(gateway + '/**', route => route.fulfill({ body: 'fixture' }));
    await page.route(url => url.pathname === '/api/account', route => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ json: req.url().includes('plans=1') ? prices : account });
      const { action } = req.postDataJSON();
      actions.push(action);
      if (action === 'connect') {
        account.pairing = { code: '12345678', verify_url: gateway + '/link?code=12345678', expires: Date.now() / 1000 + 360 };
        return route.fulfill({ json: { account, open: account.pairing.verify_url } });
      }
      if (action === 'poll') {
        Object.assign(account, { pairing: null, linked: true, signup: 'phone', plan: { plan: 'free' } });
        return route.fulfill({ json: { account, result: 'ok' } });
      }
      return route.fulfill({ json: { account } });
    });
    // ready: what the PC's DayShirube AI check answers once linked (the phone's free trial, or nothing usable).
    await page.route('**/api/start?agent=bridge-ai', route => route.fulfill({
      json: ready ? { state: 'ready' } : { state: 'setup', reason: 'plan' },
    }));
    async function run(usable) {
      ready = usable; actions = [];
      account = { ...prices, linked: false, cloud_url: gateway, cloud_default: true, billing_url: gateway + '/billing' };
      await page.goto(origin + '/#/start?step=ai');
      await page.evaluate(() => {
        localStorage.removeItem('focus-start-wish:' + D.root);
        localStorage.removeItem('focus-start-agent:' + D.root);
      });
      await page.reload();
      const phone = page.locator('[data-start-path="dayshirube"] [data-start-ai-phone]');
      await phone.waitFor();
      await page.locator('[data-start-path="own"]').getByText('契約している AI を使う', { exact:true }).waitFor();
      await page.locator('[data-start-path="dayshirube"]').getByText('有料プラン', { exact:true }).waitFor();
      assert.equal(await phone.innerText(), 'スマホで使っているアカウントをつなぐ');
      if (usable) await page.locator('[data-start-path="dayshirube"]').screenshot({ path: (process.argv[5] || require('node:os').tmpdir()) + '/start-phone-first-link.png' });
      // The sign-in page opens without a plan: linking alone, no checkout.
      const [win] = await Promise.all([page.waitForEvent('popup'), phone.click()]);
      await win.waitForURL(gateway + '/link?code=12345678');
      await page.locator('[data-start-path="dayshirube"] .start-account.is-pairing').waitFor();
      await win.close();
      await page.waitForFunction(() => ACCT.data?.linked === true, null, { timeout: 12000 });
      if (ready) {
        await page.waitForFunction(() => startAgents().includes('bridge-ai'));
        await page.locator('[data-start-path="dayshirube"] .start-ok').waitFor();
        assert.equal(await page.evaluate(() => startWish().ai), false, 'nothing to buy: no subscribe step');
      } else {
        await page.waitForFunction(() => startWish().ai === true);
        await page.locator('[data-start-path="dayshirube"]').getByText(/契約済みの別の AI もこの画面でつなげます/).waitFor();
        assert.equal(await page.evaluate(() => startAgents().includes('bridge-ai')), false);
        assert.equal(await page.locator('[data-start-wish="ai"]').getAttribute('aria-pressed'), 'true');
      }
      assert.equal(await page.locator('[data-start-ai-phone]').count(), 0, 'linked: the link is gone');
      assert.equal(await page.locator('[data-start-go=next]').isDisabled(), false);
      assert.deepEqual(actions, ['connect', 'poll']);
      if (ready) await page.screenshot({ path: (process.argv[5] || require('node:os').tmpdir()) + '/start-phone-first.png' });
    }
    await run(true);
    await run(false);
    assert.deepEqual(errors, []);
    console.log('start-phone-first: ok');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
