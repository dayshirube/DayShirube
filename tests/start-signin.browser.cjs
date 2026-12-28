// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs. SHOTS=<folder> keeps pictures.
// First screen > "I already have an account": sign in, choose how to use this PC, and go through the usual setup with the
// person's own values filled in. Also the switch on their first PC (Settings > Account). The gateway and the saving are fixtures.
const assert = require('node:assert/strict');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

const gateway = 'https://cloud.example';
const found = [{ id: 'store', name: '東店の開店準備', prefix: 'STORE' }, { id: 'home', name: '引っ越し', prefix: 'HOME' }, { id: 'far', name: '別の棚卸し', prefix: 'MINE' }];
const project = (id, prefix, name) => ({ id, prefix, name, color: 2, status: 'active', tasks: [{ id: prefix + '-1', title: '見積もりを頼む', status: 'todo', priority: 'mid' }] });
const values = { name: '田中', work_start: '08:30', work_end: '17:15', lunch_start: '12:15', lunch_end: '13:15', focus_time: '午前', language: 'ja', skin: '', accent: 'teal', accent_scope: '', theme: 'dark' };
const none = { can: true, on: false, values: null }, kept = { can: true, on: false, values };

(async () => {
  const origin = process.argv[4] || 'http://127.0.0.1:8976';
  await Promise.all([['light', 1100, 'way'], ['dark', 480, 'way'], ['light', 1100, 'choices'], ['light', 1100, 'answers']].map(async ([colorScheme, width, part]) => {
    const browser = await launchChromium();
    try {
      const page = await browser.newPage({ viewport: { width, height: 820 }, reducedMotion: 'reduce', colorScheme });
      page.setDefaultTimeout(9000);
      const errors = [], actions = [], posts = [], saves = [];
      page.on('pageerror', error => errors.push(error.message));
      const shot = async name => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `start-signin-${colorScheme}-${name}.png`), fullPage: true }); };
      const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      let account, there, here, refuse = '', board = [], broken = false, done = {}, base = null;
      const plan = { plan: 'plus', plan_name: 'AI ＋ Cloud', ai: true, cloud: true, active: true, period_end: 1801000000 };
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
        if (action !== 'refresh') Object.assign(account, { pairing: null, linked: true, email: 'alice@example.com', key_id: 'abcd1234', plan });
        return route.fulfill({ json: { account, result: 'ok' } });
      });
      const boardData = () => page.evaluate(projects => ({ ...D, projects }), board);
      await page.route(url => url.pathname === '/api/start', async route => {
        const request = route.request();
        if (request.url().includes('agent=')) return route.fulfill({ json: { state: 'ready' } });
        base ||= await (await route.fetch({ method: 'GET', postData: undefined })).json();
        if (request.method() === 'POST') { saves.push(request.postDataJSON()); done[/basics|hours/.test(saves.at(-1).kind) ? 'hours' : 'projects'] = true; }
        if (board.length > 1) done.projects = true;
        const start = { ...base, existing: false, handoff: {}, steps: base.steps.map(s => ['hours', 'projects'].includes(s.id) ? { ...s, done: !!done[s.id] } : s) };
        return route.fulfill({ json: request.method() === 'POST' ? { start, data: await boardData() } : start });
      });
      await page.route(url => url.pathname === '/api/ui', route => { const sent = route.request().postDataJSON(); if ('theme' in sent) saves.push({ kind: 'ui', ...sent }); return route.fulfill({ json: route.request().postDataJSON() }); });
      await page.route(url => url.pathname === '/api/remote', route => route.fulfill({ json: { cloud_ready: true, cloud_url: gateway, remote: false, remote_cloud: false, cloud_connected: false, devices: [] } }));
      await page.route(url => url.pathname === '/api/task-sync', async route => {
        if (route.request().method() === 'GET') {
          if (broken) return route.fulfill({ status: 500, json: { error: 'x' } });
          return route.fulfill({ json: { linked: true, ...(route.request().url().includes('there=1') ? there : here) } });
        }
        const body = route.request().postDataJSON();
        posts.push(body);
        if (refuse && refuse === (body.project || body.action)) return route.fulfill({ status: 400, json: { error: 'x', code: 'offline' } });
        if (body.action === 'settings-keep') there.settings = { can: true, on: true, values };
        if (body.action === 'settings-forget') there.settings = none;
        const got = found.find(p => p.id === body.project);
        if (got) board = [...board, project(got.id, got.prefix, got.name)];
        return route.fulfill({ json: { linked: true, git: false, at: 1, here: [], ...(got ? { data: await boardData() } : {}) } });
      });
      let cases = 0;
      // A new case starts clean; a reload inside a case keeps what the person chose.
      await page.addInitScript(() => {
        const id = new URL(location.href).searchParams.get('case');
        if (sessionStorage.getItem('case') === id) return;
        sessionStorage.setItem('case', id);
        for (const key of Object.keys(localStorage)) if (key.startsWith('focus-')) localStorage.removeItem(key);
      });
      const load = async () => {
        await page.waitForFunction(() => document.readyState === 'complete' && typeof D === 'object' && !!D?.projects && !!document.querySelector('#view > *'));
        await page.evaluate(projects => apply({ ...D, projects }, false), board);
      };
      const start = async (options = {}) => {
        actions.length = posts.length = saves.length = 0;
        done = {};
        broken = !!options.broken;
        here = { git: !!options.git, here: [] };
        there = { there: options.there || [], newer: options.newer || 0, cloud: options.cloud || 'ok', settings: options.settings || none };
        board = [project('mine', 'MINE', '自分の仕事')];
        account = { linked: false, billing: true, plans: [], cloud_url: gateway, cloud_default: true, billing_url: gateway + '/billing', ...(options.linked ? { linked: true, email: 'alice@example.com', key_id: 'abcd1234', plan } : {}) };
        const at = options.at || '#/start?step=intro';
        if (cases++) return page.evaluate(async ([projects, at]) => {   // forget the earlier case without loading the page again
          for (const key of Object.keys(localStorage)) if (key.startsWith('focus-')) localStorage.removeItem(key);
          Object.assign(START_SIGNIN, { owner: '', state: '', pick: '' });
          Object.assign(START, { draft: null, look: null, pending: '' });
          Object.assign(TS, { owner: '', there: null, here: null });
          ACCT.data = null;
          history.replaceState(null, '', at);
          await loadStart(true);
          apply({ ...D, projects }, false);
          render(true);
        }, [board, at]);
        await page.goto(`${origin}/?case=1${at}`);
        await load();
      };
      const on = name => page.locator(`[data-start-page="${name}"]`);
      const wizard = on('account'), use = id => wizard.locator(`input[name=start-use][value=${id}]`), next = wizard.locator('[data-start-use-go]');
      const pick = id => on('projects').locator(`[data-start-receive-pick="${id}"]`);
      const marks = where => where.locator('[data-start-carried]:visible').count();

      if (part === 'way') {
      // The whole way: one press opens the sign-in page, and the choice comes when it is done.
      await start({ there: found, settings: kept });
      await shot('intro');
      const [win] = await Promise.all([page.waitForEvent('popup'), page.locator('[data-start-signin]').click()]);
      await win.waitForURL(gateway + '/link?code=12345678');
      await wizard.locator('.start-account.is-pairing').waitFor();
      assert.equal(await wizard.getByText('ログインせずに進む', { exact: true }).count(), 1, 'nobody is held on this page');
      await win.close();
      await wizard.getByText('名前・見た目・働く時間を、入力済みにします').waitFor();
      assert.deepEqual(actions, ['connect', 'poll']);
      assert.equal(await wizard.locator('h1').innerText(), 'この PC をどう使いますか？');
      assert.equal(await use('carry').isChecked(), true, 'the usual settings are offered first');
      assert.equal(await page.evaluate(() => startWish().ai), false, 'signing in does not pick a plan to buy');
      await fits();
      await shot('use');
      await next.click();

      // Look: filled in, saved only when the person goes on.
      await on('welcome').locator('.start-carried-line').waitFor();
      assert.deepEqual(await page.evaluate(() => [START.look.theme, START.look.accent]), ['dark', 'teal']);
      assert.deepEqual([posts, saves], [[], []], 'nothing is received or saved before the press');
      assert.equal(await on('welcome').locator('.start-node').count(), 6, 'the plan is a step of its own');
      await shot('look');
      await on('welcome').locator('[data-preview=theme][value=light]').click();
      assert.equal(await on('welcome').locator('.start-carried-line').count(), 0, 'no longer the usual look');
      await on('welcome').locator('[data-start-go=ai]').click();
      await on('ai').getByText('Claude Code・Codex のログインは、PC ごとに必要です。').waitFor();
      assert.deepEqual([saves[0].kind, saves[0].theme, saves[0].accent], ['ui', 'light', 'teal']);
      await shot('ai');
      await on('ai').locator('[data-start-go=manual]').click();

      // Hours: a reload keeps the choice; a mark goes away once its value is changed.
      const hours = on('hours');
      await hours.locator('[name=name]').waitFor();
      await page.reload();
      await load();
      await page.waitForFunction(() => document.querySelector('[data-start-page=hours] [name=name]')?.value === '田中');
      assert.equal(await marks(hours), 4);
      assert.deepEqual(await page.evaluate(() => { const r = startReadForm(document.querySelector('#start-main-form')); return [r.work_start, r.work_end, r.lunch_start, r.lunch_end, r.focus_time]; }), ['08:30', '17:15', '12:15', '13:15', '午前']);
      await fits();
      await shot('hours');
      await hours.locator('[name=name]').fill('田中 花');
      assert.equal(await marks(hours), 3);
      await hours.locator('[type=submit]').click();

      // Projects: what is ticked is received by the button that goes on. No new project is needed.
      await pick('store').waitFor();
      assert.deepEqual([saves.at(-1).kind, saves.at(-1).name], ['basics', '田中 花']);
      assert.deepEqual([await pick('store').isChecked(), await pick('home').isChecked()], [true, true]);
      assert.deepEqual([await pick('far').isChecked(), await pick('far').isDisabled()], [false, true], 'the same prefix as a project here');
      await fits();
      await shot('projects');
      const go = on('projects').locator('[type=submit]');
      refuse = 'home';
      await go.click();
      await on('projects').locator('.start-receive [role=alert]').waitFor();
      assert.equal(await on('projects').locator('.start-receive [role=alert]').innerText(), '受け取れませんでした。もう一度試してください。');
      await on('projects').getByText('受け取りました · タスク 1 件', { exact: true }).waitFor();
      await shot('failed');
      refuse = '';
      await page.waitForFunction(() => !START_SIGNIN.busy);
      await pick('home').uncheck();
      await go.click();
      await on('phone').locator('[data-start-phone=kept]').waitFor();
      assert.deepEqual(posts.map(j => j.project), ['store', 'home']);
      assert.equal(saves.some(j => j.kind === 'projects'), false, 'an empty new project is not sent');
      await shot('phone');
      await on('phone').locator('[data-start-phone=kept]').click();

      // Plan: seen, not changed. Coming back from the browser page reads it again.
      const buy = on('buy');
      await buy.locator('.start-plan-kept').waitFor();
      assert.equal(await buy.locator('h1').innerText(), 'プランを確かめる');
      assert.match(await buy.locator('.start-plan-kept').innerText(), /alice@example\.com[\s\S]*AI ＋ Cloud[\s\S]*2027/);
      await fits();
      await shot('plan');
      const [billing] = await Promise.all([page.waitForEvent('popup'), buy.locator('[data-start-buy=review]').click()]);
      await billing.close();
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await page.waitForFunction(() => !ACCT.busy);
      assert.equal(actions.at(-1), 'refresh');
      await buy.locator('[data-start-buy=seen]').click();
      await on('complete').waitFor();
      assert.match(await on('complete').locator('.start-review').innerText(), /ほかの PC のまま[\s\S]*AI ＋ Cloud/);
      await shot('done');

      }
      if (part === 'choices') {
      // Keeping this PC separate: the same screens, empty, and no tasks of the other PCs.
      await start({ linked: true, there: found, settings: kept });
      await page.locator('[data-start-signin]').click();
      await wizard.locator('.start-use').nth(1).click();
      assert.deepEqual(actions, [], 'signed in already: no browser page');
      await next.click();
      await on('welcome').waitFor();
      assert.equal(await on('welcome').locator('.start-carried-line').count(), 0);
      await on('welcome').locator('[data-start-go=account]').click();
      assert.equal(await use('separate').isChecked(), true, 'the choice is kept on the way back');
      await next.click();
      await on('welcome').locator('[data-start-go=ai]').click();
      await on('ai').locator('[data-start-go=manual]').click();
      await on('hours').locator('[name=name]').waitFor();
      assert.deepEqual([await on('hours').locator('[name=name]').inputValue() === '田中', await marks(on('hours'))], [false, 0]);
      await on('hours').locator('[data-start-go=defer-hours]').click();
      await on('projects').locator('[name=name]').waitFor();
      assert.equal(await on('projects').locator('.start-signin').count(), 0);
      assert.equal(await on('projects').locator('[name=name]').evaluate(el => el.required), true);

      // Giving up on the browser page leaves the two ways in, and setting up without an account.
      await start();
      const [other] = await Promise.all([page.waitForEvent('popup'), page.locator('[data-start-signin]').click()]);
      await wizard.locator('[data-acct-cancel]').click();
      await wizard.locator('[data-acct-connect]').first().waitFor();
      await other.close();
      await wizard.locator('[data-start-go=welcome]').click();
      await on('welcome').waitFor();
      assert.equal(await on('welcome').locator('.start-node').count(), 5, 'no plan step without an account');
      assert.equal(await page.evaluate(() => localStorage.getItem(startKey())), 'appearance', 'reopening starts from the look, as before');

      }
      if (part === 'answers') {
      // Each answer of the gateway has its own words, and "Continue" always works. [options, words, carrying offered, choices shown]
      for (const [options, words, offered, cards] of [
        [{}, 'いつもの PC の［設定 → アカウント］で', false, 2], [{ there: found }, 'ほかの PC のタスクを選べます', true, 2],
        [{ cloud: 'no_plan', settings: kept }, '名前・見た目・働く時間を', true, 2],
        [{ cloud: 'off', settings: { can: false, on: false, values: null } }, '名前や働く時間は、この PC で新しく決めます。', false, 0],
        [{ git: true }, 'GitHub でワークスペース全体を同期', false, 0], [{ cloud: 'offline' }, 'いまは確認できません', false, 2]]) {
        await start({ linked: true, ...options });
        await page.locator('[data-start-signin]').click();
        await wizard.getByText(words).waitFor();
        assert.equal(await wizard.locator('.start-use').count(), cards, words);
        if (cards) assert.equal(await use('carry').isEnabled(), offered, words);
      }
      await start({ linked: true, broken: true });
      await page.locator('[data-start-signin]').click();
      await wizard.locator('[data-start-receive-again]').waitFor();
      broken = false; there.settings = kept;
      await wizard.locator('[data-start-receive-again]').click();
      await wizard.getByText('名前・見た目・働く時間を').waitFor();
      assert.equal(await use('carry').isChecked(), true);

      }
      if (part === 'choices') {
      // The first PC: off until asked, and off again deletes. A refusal leaves the switch where it was.
      await start({ linked: true, at: '#/settings?tab=account' });
      const toggle = page.locator('[data-acct-carry]'), track = page.locator('.acct-carry .ds-switch');
      await toggle.waitFor({ state: 'attached' });
      assert.equal(await toggle.isChecked(), false);
      await shot('switch');
      refuse = 'settings-keep';
      await track.click();
      await page.waitForFunction(() => !TS.busy && !document.querySelector('[data-acct-carry]').checked);
      refuse = '';
      await track.click();
      await page.waitForFunction(() => !TS.busy && document.querySelector('[data-acct-carry]').checked);
      await track.click();
      await page.waitForFunction(() => !TS.busy && !document.querySelector('[data-acct-carry]').checked);
      assert.deepEqual(posts.map(j => j.action), ['settings-keep', 'settings-keep', 'settings-forget']);
      await start({ linked: true, settings: kept, at: '#/settings?tab=account' });
      await page.locator('[data-acct-carry-forget]').click();
      await page.locator('[data-acct-carry-forget]').waitFor({ state: 'detached' });

      // Enter on the first screen still starts the setup.
      await start();
      await page.keyboard.press('Enter');
      await on('welcome').waitFor();
      }
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  }));
  console.log('start-signin: ok');
})().catch(error => { console.error(error); process.exitCode = 1; });
