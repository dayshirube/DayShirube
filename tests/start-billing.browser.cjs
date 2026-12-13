// node tests/start-billing.browser.cjs <playwright-core> <chromium> <fixture origin>
// The account, sign-in page and checkout are fixtures. No real subscription or chat is created.
const assert = require('node:assert/strict');
const launch = require('./browser-launch.cjs');

(async () => {
  const browser = await launch();
  try {
    const origin = process.argv[4];
    const page = await browser.newPage({ viewport: { width: 1024, height: 820 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(9000);
    const errors = [], actions = [];
    page.on('pageerror', e => errors.push(e.message));
    const gateway = 'https://cloud.example';
    const prices = { billing: true, test: false, plans: [
      { id: 'free', name: '無料', price: 0 },
      { id: 'ai', name: 'DayShirube AI', price: 1480, included_microusd: 5000000 },
      { id: 'set', name: 'AI ＋ Cloud', price: 1780, included_microusd: 5000000 },
    ] };
    const account = { ...prices, linked: false, cloud_url: gateway, cloud_default: true, billing_url: gateway + '/billing' };
    let paid = false;
    await page.context().route(gateway + '/**', route => route.fulfill({ body: 'fixture' }));
    await page.route(url => url.pathname === '/api/account', route => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ json: req.url().includes('plans=1') ? prices : account });
      const { action } = req.postDataJSON();
      actions.push(action);
      if (action === 'connect') {
        account.pairing = { code: '12345678', verify_url: gateway + '/link', expires: Date.now() / 1000 + 360 };
        return route.fulfill({ json: { account, open: account.pairing.verify_url } });
      }
      if (action === 'poll') {
        Object.assign(account, { pairing: null, linked: true, plan: { plan: 'free' } });
        return route.fulfill({ json: { account, result: 'ok' } });
      }
      if (action === 'refresh' && paid) account.plan = { plan: 'ai', plan_name: 'DayShirube AI', active: true, ai: true };
      return route.fulfill({ json: { account } });
    });
    await page.route('**/api/start?agent=bridge-ai', route => route.fulfill({
      json: account.plan?.ai ? { state: 'ready' } : { state: 'setup', reason: 'plan' },
    }));
    await page.goto(origin + '/#/start?step=ai');
    const cloud = page.locator('[data-start-ai-row=bridge-ai]');
    await page.locator('[data-start-plan=set]').waitFor();
    await cloud.getByRole('link').click();
    await page.getByText(/PC の接続は無料です/).waitFor();
    assert.equal(await page.locator('[data-acct-open=billing]').count(), 0);
    const popup = async (selector, url) => {
      const [win] = await Promise.all([page.waitForEvent('popup'), page.click(selector)]);
      await win.waitForURL(gateway + url);
      return win;
    };
    await (await popup('[data-acct-connect][data-new="1"]', '/link')).close();
    await page.locator('.acct-plan.on[data-plan=free]').waitFor();
    assert.equal(await page.locator('[data-acct-try]').count(), 0);
    const back = page.getByRole('link', { name: 'はじめにに戻る' });
    const check = cloud.getByRole('button', { name: '接続を確認する' });
    // Closing checkout without subscribing keeps the account free.
    await (await popup('[data-acct-open=billing]', '/billing')).close();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await back.click();
    await check.click();
    await cloud.getByText(/申し込み直後/).waitFor();
    assert.equal(await cloud.locator('.start-ok').count(), 0);
    await cloud.getByRole('link').click();
    const checkout = await popup('[data-acct-open=billing]', '/billing');
    paid = true;
    await checkout.close();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.locator('.acct-plan.on[data-plan=ai]').waitFor();
    await back.click();
    await check.click();
    await cloud.locator('.start-ok').waitFor();
    assert.equal(await page.locator('[data-start-go=next]').isDisabled(), false);
    assert.ok(actions.includes('refresh'));
    assert.deepEqual(errors, []);
    console.log('start-billing: ok');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
