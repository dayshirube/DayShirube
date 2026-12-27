// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs. SHOTS=<folder> keeps pictures.
// First screen > "I already have an account": sign in, receive the projects of the other PCs, and go on. The gateway is a fixture.
const assert = require('node:assert/strict');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

const gateway = 'https://cloud.example';
const found = [{ id: 'store', name: '東店の開店準備', prefix: 'STORE' }, { id: 'home', name: '引っ越し', prefix: 'HOME' }, { id: 'far', name: '別の棚卸し', prefix: 'MINE' }];
const project = (id, prefix, name) => ({ id, prefix, name, color: 2, status: 'active', tasks: [{ id: prefix + '-1', title: '見積もりを頼む', status: 'todo', priority: 'mid' }] });

(async () => {
  const origin = process.argv[4] || 'http://127.0.0.1:8976';
  await Promise.all([['light', 1100], ['dark', 480]].map(async ([colorScheme, width]) => {
    const browser = await launchChromium();
    try {
      const page = await browser.newPage({ viewport: { width, height: 820 }, reducedMotion: 'reduce', colorScheme });
      page.setDefaultTimeout(9000);
      const errors = [], actions = [], joins = [];
      page.on('pageerror', error => errors.push(error.message));
      const shot = async name => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `start-signin-${colorScheme}-${name}.png`) }); };
      let account, there, here, refuse = '', board = [], broken = false;
      await page.context().route(gateway + '/**', route => route.fulfill({ body: 'fixture' }));
      await page.route(url => url.pathname === '/api/account', route => {
        if (route.request().method() === 'GET') return route.fulfill({ json: account });
        const { action } = route.request().postDataJSON();
        actions.push(action);
        if (action === 'connect') {
          account.pairing = { code: '12345678', verify_url: gateway + '/link?code=12345678', expires: Date.now() / 1000 + 360 };
          return route.fulfill({ json: { account, open: account.pairing.verify_url } });
        }
        if (action === 'cancel') { account.pairing = null; return route.fulfill({ json: { account } }); }
        Object.assign(account, { pairing: null, linked: true, email: 'alice@example.com', key_id: 'abcd1234', plan: { plan: 'cloud', cloud: true, active: true } });
        return route.fulfill({ json: { account, result: 'ok' } });
      });
      await page.route('**/api/start?agent=bridge-ai', route => route.fulfill({ json: { state: 'setup', reason: 'plan' } }));
      await page.route(url => url.pathname === '/api/task-sync', async route => {
        if (route.request().method() === 'GET') {
          if (broken) return route.fulfill({ status: 500, json: { error: 'x' } });
          return route.fulfill({ json: { linked: true, ...(route.request().url().includes('there=1') ? there : here) } });
        }
        const body = route.request().postDataJSON();
        joins.push(body);
        if (refuse === body.project) return route.fulfill({ status: 400, json: { error: 'x', code: 'offline' } });
        const got = found.find(p => p.id === body.project);
        board = [...board, project(got.id, got.prefix, got.name)];
        const data = await page.evaluate(projects => ({ ...D, projects }), board);
        return route.fulfill({ json: { linked: true, git: false, at: 1, here: [], data } });
      });
      let cases = 0;
      await page.addInitScript(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('focus-start-')) localStorage.removeItem(key); });
      const start = async (options = {}) => {
        actions.length = joins.length = 0;
        broken = !!options.broken;
        here = { git: !!options.git, here: [] };
        there = { there: options.there || [], newer: options.newer || 0, cloud: options.cloud || 'ok' };
        board = [project('mine', 'MINE', '自分の仕事')];
        account = { linked: false, billing: true, plans: [], cloud_url: gateway, cloud_default: true, billing_url: gateway + '/billing', ...(options.linked ? { linked: true, email: 'alice@example.com', key_id: 'abcd1234' } : {}) };
        // One load per case: the query makes the browser load again, and the first script forgets the earlier case.
        await page.goto(`${origin}/?case=${++cases}#/start?step=intro`);
        await page.waitForFunction(() => typeof D === 'object' && !!D?.projects && !!document.querySelector('[data-start-signin]'));
        await page.evaluate(projects => apply({ ...D, projects }, false), board);
      };
      const wizard = page.locator('[data-start-page="account"]'), receive = page.locator('[data-start-receive]');

      // The whole way: one press opens the sign-in page, and the tasks of the other PCs are offered when it is done.
      await start({ there: found });
      await shot('intro');
      const [win] = await Promise.all([page.waitForEvent('popup'), page.locator('[data-start-signin]').click()]);
      await win.waitForURL(gateway + '/link?code=12345678');
      await wizard.locator('.start-account.is-pairing').waitFor();
      assert.equal(await wizard.getByText('ログインせずに進む', { exact: true }).count(), 1, 'nobody is held on this page');
      await shot('number');
      await win.close();
      await receive.waitFor();
      assert.deepEqual(actions, ['connect', 'poll']);
      assert.equal(await page.evaluate(() => startWish().ai), false, 'signing in does not pick a plan to buy');
      const pick = id => wizard.locator(`[data-start-receive-pick="${id}"]`);
      assert.deepEqual([await pick('store').isChecked(), await pick('home').isChecked()], [true, true]);
      assert.deepEqual([await pick('far').isChecked(), await pick('far').isDisabled()], [false, true], 'the same prefix as a project here');
      assert.deepEqual(joins, [], 'nothing is received before the press');
      await shot('list');

      // Only what is ticked is received; one that fails stays, with its reason, and can be tried again.
      await pick('home').uncheck();
      await receive.click();
      await wizard.getByText('受け取りました · タスク 1 件', { exact: true }).waitFor();
      assert.deepEqual(joins, [{ action: 'join', project: 'store' }]);
      assert.equal(await receive.isDisabled(), true, 'nothing is ticked');
      refuse = 'home';
      await pick('home').check();
      await receive.click();
      await wizard.locator('.start-receive [role=alert]').waitFor();
      assert.equal(await wizard.locator('.start-receive [role=alert]').innerText(), '受け取れませんでした。もう一度試してください。');
      await shot('failed');
      refuse = '';
      await receive.click();
      await page.waitForFunction(() => document.querySelectorAll('.start-receive input:checked:disabled').length === 2);
      await receive.waitFor({ state: 'detached' });
      assert.deepEqual(joins.map(j => j.project), ['store', 'home', 'home']);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await shot('done');
      await wizard.locator('[data-start-go=welcome]').click();
      await page.locator('[data-start-page=welcome]').waitFor();

      if (width < 600) return assert.deepEqual(errors, []);   // the rest does not depend on the width

      // Giving up on the browser page leaves the two ways in, and setting up without an account.
      await start();
      const [other] = await Promise.all([page.waitForEvent('popup'), page.locator('[data-start-signin]').click()]);
      await wizard.locator('[data-acct-cancel]').click();
      await wizard.locator('[data-acct-connect]').first().waitFor();
      await other.close();
      await wizard.locator('[data-start-go=welcome]').click();
      await page.locator('[data-start-page=welcome]').waitFor();
      assert.equal(await page.evaluate(() => localStorage.getItem(startKey())), 'appearance', 'reopening starts from the look, as before');

      // Signed in already: no browser page. Each answer of the gateway has its own words, and "Continue" always works.
      for (const [options, words] of [[{}, 'ほかの PC から預けたタスクは、まだありません。'], [{ cloud: 'off' }, 'タスクは、この PC で新しく始めます。'],
        [{ cloud: 'no_plan' }, 'ほかの PC のタスクは、Cloud のプランで受け取れます'], [{ cloud: 'offline' }, 'ほかの PC のタスクを確認できませんでした'],
        [{ git: true, there: found }, 'GitHub でワークスペース全体を同期'], [{ newer: 2 }, 'ほかに 2 件あります']]) {
        await start({ linked: true, ...options });
        await page.locator('[data-start-signin]').click();
        await wizard.getByText(words).waitFor();
        assert.equal(await receive.count(), 0, words);
        assert.equal(await wizard.locator('[data-start-go=welcome]').innerText(), '続ける');
        assert.deepEqual(actions, [], words);
      }
      await start({ linked: true, broken: true });
      await page.locator('[data-start-signin]').click();
      await wizard.locator('[data-start-receive-again]').waitFor();
      broken = false; there = { there: found, newer: 0, cloud: 'ok' };
      await wizard.locator('[data-start-receive-again]').click();
      await receive.waitFor();

      // Enter on the first screen still starts the setup.
      await start();
      await page.keyboard.press('Enter');
      await page.locator('[data-start-page=welcome]').waitFor();
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  }));
  console.log('start-signin: ok');
})().catch(error => { console.error(error); process.exitCode = 1; });
