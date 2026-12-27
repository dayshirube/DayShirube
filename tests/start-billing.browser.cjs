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
        account.pairing = { code: '12345678', verify_url: gateway + '/link?code=12345678', expires: Date.now() / 1000 + 360 };
        return route.fulfill({ json: { account, open: account.pairing.verify_url + (req.postDataJSON().new ? '&new=1' : '') } });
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
    const go = id => page.click(`.start-wizard-actions [data-start-go="${id}"]`);
    await page.locator('[data-start-plan=set]').waitFor();
    // Picking DayShirube AI only records the wish; nothing is linked or bought yet.
    assert.equal(await page.locator('[data-start-go=next]').isDisabled(), true);
    await page.click('[data-start-wish="ai"]');
    assert.equal(await page.locator('[data-start-wish="ai"]').getAttribute('aria-pressed'), 'true');
    await go('next');
    await go('defer-hours');
    await page.fill('[data-start-form=projects] [name=name]', 'Website');
    await page.click('[form=start-main-form]');
    await page.locator('[data-phone-stage=wish]').waitFor();
    await page.click('[data-start-phone="later"]');
    await page.locator('[data-start-buy-page]').waitFor();
    assert.deepEqual(actions, [], 'the account is untouched until the last step');
    assert.match(await page.innerText('.start-buy-total'), /DayShirube AI[\s\S]*1,480/);
    const popup = async (selector, url) => {
      const [win] = await Promise.all([page.waitForEvent('popup'), page.click(selector)]);
      await win.waitForURL(gateway + url);
      return win;
    };
    // One browser visit: linking continues to checkout for the picked plan; closing it keeps the account free.
    const link = await popup('[data-start-buy="link-new"]', '/link?code=12345678&new=1&plan=ai');
    await page.getByRole('button', { name: '申し込みを確認する' }).waitFor();
    await link.close();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(() => !document.querySelector('[data-start-buy="check"][disabled]'));
    assert.equal(await page.locator('.start-buy-done').count(), 0);
    assert.equal(await page.locator('[data-start-buy="checkout"]').count(), 0);
    await page.click('[data-start-buy="stop"]');
    const checkout = await popup('[data-start-buy="checkout"]', '/billing?plan=ai');
    paid = true;
    await checkout.close();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.locator('.start-buy-done').waitFor();
    assert.match(page.url(), /#\/start/);
    // What was bought drops into My packs once.
    await page.locator('.plan-got.is-playing .plan-got-tile').waitFor();
    assert.match(await page.innerText('.plan-got'), /マイパックに追加しました/);
    assert.equal(await page.evaluate(() => localStorage.getItem('focus-plan-packs:' + D.root)), '["ai"]');
    await page.waitForFunction(() => startAgents().includes('bridge-ai'));
    // A plan that also brings Cloud shows it and offers the phone, while just continuing stays first.
    await page.evaluate(() => { ACCT.data.plan.cloud = true; ACCT.data.plans = ['free', 'cloud', 'set'].map((id) => ({ id, name: id })); render(false); });
    assert.match(await page.innerText('.start-buy-items'), /Cloud 機能[\s\S]*このプランに含まれます/);
    assert.match(await page.innerText('.start-buy-done'), /スマホはあとで/);
    assert.equal(await page.locator('.start-wizard-actions [data-start-go="phone"]:not(.primary)', { hasText: 'スマホも登録する' }).count(), 1);
    assert.equal(await page.locator('.start-wizard-actions .primary').innerText(), '続ける');
    await page.evaluate(() => { ACCT.data.plan.cloud = false; ACCT.data.plans = null; render(false); });
    await go('complete');
    await page.locator('[data-start-page=complete]').waitFor();
    assert.match(await page.innerText('.start-review'), /DayShirube AI[\s\S]*申し込み済み/);
    assert.ok(actions.includes('refresh'));
    // A catalog that sells "plus" instead of "ai" picks the cheapest plan that still covers the wish.
    assert.deepEqual(await page.evaluate(() => {
      ACCT.data.plans = ['free', 'cloud', 'set', 'plus'].map((id) => ({ id }));
      return [startBuyPlan({ ai: true }), startBuyPlan({ cloud: true }), startBuyPlan({ ai: true, cloud: true })];
    }), ['set', 'cloud', 'set']);
    assert.deepEqual(errors, []);
    console.log('start-billing: ok');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
