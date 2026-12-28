// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs. SHOTS=<folder> keeps pictures.
// Settings > Account > "Kept the same on your PCs": when it appears, sharing, receiving, choosing a side, and stopping.
const assert = require('node:assert/strict');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

const account = { cloud_default: true, support_url: 'https://cloud.example/support', cloud_url: 'https://cloud.example', billing_url: 'https://cloud.example/billing', keys_url: 'https://cloud.example/keys',
  plans: [], billing: true, test: true, warning: '', key_invalid: false, pairing: null, mobile: false, linked: true, email: 'alice@example.com', key_id: 'abcd1234', key_expires: Date.now() / 1000 + 86400 * 90,
  plan: { plan: 'cloud', plan_name: 'Cloud', active: true, status: 'active', period_end: Date.UTC(2027, 0, 2) / 1000, ai: false, cloud: true } };
const task = (id, title) => ({ id, title, status: 'todo', priority: 'mid' });
const projects = [
  { id: 'store', prefix: 'STORE', name: '東店の開店準備', color: 2, status: 'active', tasks: [task('STORE-1', '開店の計画をそろえる'), task('STORE-2', '備品の一覧を作る')] },
  { id: 'study', prefix: 'STUDY', name: '資格の勉強', color: 4, status: 'active', tasks: [task('STUDY-1', '過去問を解く')] },
  { id: 'home', prefix: 'HOME', name: '引っ越し', color: 6, status: 'active', tasks: [task('HOME-1', '見積もりを頼む')] }];
const row = (id, more = {}) => ({ id, ok: true, why: '', held: [], blocked: [], ...more });
const held = [
  { task: 'STORE-1', field: 'due', mine: '2027-01-15', theirs: '2027-01-20', code: 'c1' },
  { task: 'STORE-2', field: 'status', mine: 'doing', theirs: 'waiting', code: 'c2' },
  { task: 'STORE-1', field: '*', mine: 'edited', theirs: 'deleted', code: 'c3' }];
const entry = (key, state, code, lines = [], more = {}) => ({ key, state, code, shared: state !== 'new', cautions: [], changes: lines.length ? [{ file: '', lines }] : [], ...more });
const fresh = () => [
  entry('data/daily/2099-01-05.md', 'arrived', 'c3', [['', '1. 見積もりを出す'], ['', '09:00-10:30  見積もりの確認']]),
  entry('skills/weekly-report', 'receive', 'c1', [], { cautions: ['program', 'command'], changes: [
    { file: 'SKILL.md', lines: [['', '# 週報'], ['-', '1. 先週のタスクを読む'], ['+', '1. 先週のタスクと記録を読む'], ['+', '2. `python3 scripts/run.py` で集計する']] },
    { file: 'scripts/run.py', lines: [['+', 'print("total")']] }] }),
  entry('data/harness.yaml', 'receive', 'c2', [['', '下書きは送る前に見せる'], ['-', '金額は必ず元の資料と照合する']], { cautions: ['fewer'] }),
  entry('CLAUDE.md', 'both', 'c4', [['-', '朝は9時から始める'], ['+', '朝は8時45分から始める']]),
  entry('skills/minutes', 'send', 'c5', [['-', '決まったことだけを書く'], ['+', '決まったことと、持ち越しを書く']]),
  entry('skills/letters', 'new', 'c6', [['', '# お礼の手紙']]),
  entry('skills-user/tidy', 'new', 'c7', [['', '# 片付け']]),
  entry('skills/reading', 'same', 'c8'),
  { ...entry('skills/logo', 'blocked', ''), shared: false, why: 'unreadable' }];

(async () => {
  const origin = process.argv[4] || 'http://127.0.0.1:8976';
  await Promise.all([['light', 'light', 1280], ['dark', 'dark', 1280], ['narrow', 'light', 560]].map(async ([look, colorScheme, width]) => {
    const browser = await launchChromium();
    try {
      const page = await browser.newPage({ viewport: { width, height: 1000 }, reducedMotion: 'reduce', colorScheme });
      page.setDefaultTimeout(8000);
      const errors = [], sent = [];
      page.on('pageerror', error => errors.push(error.message));
      const shot = async name => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `task-sync-${look}-${name}.png`) }); };
      let here = { git: false, at: null, here: [] }, there = { there: [], newer: 0, cloud: 'off' }, refuse = null, again = false, portables = [], stale = '';
      // The real server first: not linked, and a press by an AI on the screen is refused.
      await page.goto(origin + '/#/today');
      const real = await page.evaluate(async () => {
        const post = async headers => (await fetch('/api/task-sync', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Focus': '1', ...headers }, body: '{"action":"now"}' }));
        const person = await post({});
        return [(await (await fetch('/api/task-sync', { headers: { 'X-Focus': '1' } })).json()).linked, (await post({ 'X-Screen-AI': '1' })).status, person.status, (await person.json()).code];
      });
      assert.deepEqual(real, [false, 403, 400, 'signed_out']);
      await page.route(url => url.pathname === '/api/account', route => route.fulfill({ json: account }));
      await page.route(url => url.pathname === '/api/task-sync', route => {
        if (route.request().method() === 'GET') return route.fulfill({ json: { linked: true, ...(route.request().url().includes('there=1') ? there : here) } });
        const body = route.request().postDataJSON();
        sent.push(body);
        if (refuse) return route.fulfill({ status: 400, json: { error: 'x', code: refuse } });
        if (body.action === 'portable-review') return route.fulfill({ json: { items: portables } });
        if (body.action === 'portable-apply') {
          const results = body.items.map(x => ({ key: x.key, ok: x.key !== stale, why: x.key === stale ? 'busy' : '' }));
          portables = portables.map(x => results.some(r => r.ok && r.key === x.key) ? { ...x, state: 'same', changes: [], cautions: [] } : x);
          return route.fulfill({ json: { linked: true, ...here, results } });
        }
        if (body.action === 'preview') return route.fulfill({ json: { tasks: 1, logs: 12, logs_kept_here: 3, links_kept_here: 1 } });
        if (body.action === 'start' || body.action === 'join') {
          here = { ...here, at: Math.floor(Date.now() / 1000), here: [...here.here, row(body.project)] };
          there = { ...there, there: there.there.filter(x => x.id !== body.project) };
        }
        if (body.action === 'choose' && !again) here.here[0].held = here.here[0].held.filter(x => x.code !== body.code);
        if (body.action === 'leave' || body.action === 'end') here = { ...here, here: here.here.filter(x => x.id !== body.project) };
        return route.fulfill({ json: { linked: true, ...here, again: body.action === 'choose' && again } });
      });
      const panel = page.locator('.ts-panel'), last = () => sent[sent.length - 1];
      const open = async () => {
        await page.goto(origin + '/#/today');
        await page.reload();
        await page.waitForFunction(() => typeof apply === 'function' && typeof TS === 'object' && D?.projects);
        const asked = page.waitForResponse(answer => answer.url().includes('there=1'));
        await page.evaluate(value => { apply({ ...D, projects: value }, false); location.hash = '#/settings?tab=account'; }, projects);
        await asked;
        await page.locator('.acct-panel, .panel').first().waitFor();
        await page.waitForFunction(() => !TS.loading);
      };

      // Not offered by the gateway, no network: nothing is shown, so nobody meets a feature they cannot have.
      for (const cloud of ['off', 'offline', 'signed_out']) {
        there.cloud = cloud;
        await open();
        assert.equal(await panel.count(), 0, cloud);
      }
      there.cloud = 'no_plan';
      await open();
      await panel.locator('[data-set-tab=usage]').waitFor();
      assert.equal(await panel.locator('[data-ts-pick], [data-ts]').count(), 0);

      // Choosing: what is sent and what stays is shown before the button works.
      there = { there: [{ id: 'trip', name: '家族旅行', prefix: 'TRIP' }, { id: 'other', name: '別の引っ越し', prefix: 'HOME' }], newer: 0, cloud: 'ok' };
      await open();
      await panel.locator('[data-ts-pick]').waitFor();
      assert.equal(await panel.locator('[data-ts=join]').count(), 1, 'a project with a prefix used here cannot be received');
      await shot('1-first');

      // Skills, AI rules and plans: what arrived and what changed here is chosen from the start, the rest waits for the person.
      portables = fresh();
      stale = 'data/harness.yaml';
      await panel.locator('[data-portable]').click();
      const portable = page.locator('dialog.ptb-dialog'), send = portable.locator('button[value=ok]');
      await portable.locator('.ptb-row').first().waitFor();
      assert.equal(await send.innerText(), '3 件を承認して受け取り、1 件を送る');
      const all = await portable.innerText();
      for (const part of ['届いたもの', 'どちらを残すか選ぶもの', '送れるもの', 'プログラムを含む', 'scripts/run.py', '必ず守ること', '守ることが減ります', '1月5日', 'そろっているもの 1 件', 'そろえられないもの 1 件']) assert.ok(all.includes(part), part);
      assert.ok(!/undefined|null|NaN|Invalid/.test(all), all);
      assert.match(await portable.locator('.ptb-row b').first().innerText(), /weekly-report|必ず守ること/, 'what needs a look comes first');
      assert.equal(await portable.locator('.ptb-lines .add').first().isVisible(), true, 'the changes that arrived are open');
      assert.equal(await portable.locator('.ptb-body').evaluate(x => x.scrollWidth <= x.clientWidth), true, 'no sideways scroll');
      const seen = await send.boundingBox();
      assert.ok(seen.y + seen.height < 1000, 'the button is in sight without scrolling');
      await shot('1b-portable');
      if (process.env.SHOTS) for (const [name, at] of [['choose', '.ptb-group:nth-of-type(2)'], ['send', '.ptb-group:nth-of-type(3)']]) { await portable.locator(at).scrollIntoViewIfNeeded(); await shot('1c-portable-' + name); }
      await portable.getByRole('button', { name: 'すべて選ぶ' }).click();
      await portable.locator('label', { hasText: '計画' }).first().click();
      await portable.getByRole('button', { name: 'この PC の内容を残す' }).last().click();
      assert.equal(await send.innerText(), '2 件を承認して受け取り、3 件を送る');
      await portable.locator('.ptb-group', { hasText: 'どちらを残すか選ぶもの' }).getByRole('button', { name: 'Cloud の内容を使う' }).click();
      assert.equal(await send.innerText(), '3 件を承認して受け取り、3 件を送る');
      await send.click();
      await portable.locator('[role=alert]').waitFor();
      assert.match(await portable.locator('[role=alert]').innerText(), /必ず守ること: 表示したあとに内容が変わった/);
      const pressed = sent.filter(x => x.action === 'portable-apply');
      assert.equal(pressed.length, 1, 'one press for all of them');
      assert.deepEqual(pressed[0].items.map(x => `${x.do} ${x.key} ${x.code}`).sort(), ['receive CLAUDE.md c4', 'receive data/harness.yaml c2', 'receive skills/weekly-report c1',
        'send skills-user/tidy c7', 'send skills/minutes c5', 'send skills/letters c6'].sort());
      assert.equal(await send.innerText(), '1 件を承認して受け取る', 'the one that failed is shown again with its new content');
      stale = '';
      await send.click();
      await portable.waitFor({ state: 'detached' });

      // Removing something from the cloud asks first and keeps the dialog open.
      await panel.locator('[data-portable]').click();
      await portable.locator('.ptb-quiet summary', { hasText: 'そろっているもの' }).click();
      await portable.locator('[data-ptb-stop]').first().click();
      await page.keyboard.press('Escape');
      assert.notEqual(last().action, 'portable-apply', 'nothing happens without a yes');
      assert.equal(await portable.count(), 1);
      await portable.locator('.ptb-quiet [data-ptb-stop]').first().click();
      const listed = page.waitForResponse(r => r.request().postData()?.includes('portable-review'));
      await page.getByRole('button', { name: '消す', exact: true }).click();
      await listed;
      await portable.locator('.ptb-row').first().waitFor({ state: 'attached' });
      const removed = sent.filter(x => x.action === 'portable-apply').at(-1);
      assert.deepEqual(removed.items.map(x => x.do), ['stop']);
      refuse = 'offline';
      await portable.getByRole('button', { name: '閉じる', exact: true }).last().click();
      await portable.waitFor({ state: 'detached' });
      await panel.locator('[data-portable]').click();
      await portable.locator('[role=alert]').waitFor();
      assert.equal(await send.isDisabled(), true);
      refuse = null;
      await page.keyboard.press('Escape');
      await portable.waitFor({ state: 'detached' });
      await panel.locator('[data-ts-pick]').click();
      const dlg = page.locator('dialog.ts-pick'), ok = dlg.locator('button[value=ok]');
      assert.equal(await dlg.locator('input[type=radio]').count(), 3);
      assert.equal(await ok.isDisabled(), true);
      await dlg.locator('label', { hasText: '資格の勉強' }).click();
      await dlg.locator('dl').waitFor();
      assert.match(await dlg.locator('dl').innerText(), /タスク 1 件 · 進捗の記録 12 件[^]*古い進捗の記録 3 件/);
      assert.deepEqual(last(), { action: 'preview', project: 'study' });
      await shot('2-pick');
      await dlg.locator('button[value=cancel]').click();
      assert.equal(sent.filter(x => x.action === 'start').length, 0);
      await panel.locator('[data-ts-pick]').click();
      refuse = 'secret';
      await dlg.locator('label', { hasText: '資格の勉強' }).click();
      await dlg.locator('[role=alert]').waitFor();
      assert.equal(await ok.isDisabled(), true);
      refuse = null;
      await dlg.locator('label', { hasText: '引っ越し' }).click();
      await dlg.locator('dl').waitFor();
      await ok.click();
      await panel.locator('[data-ts-row=home]').getByText('そろっています').waitFor();
      assert.deepEqual(last(), { action: 'start', project: 'home' });

      // An answer that left before the press and arrives after it does not bring the old list back.
      await page.evaluate(() => { const real = window.fetch; window.fetch = async (...a) => { const r = await real(...a); if (String(a[0]).endsWith('/api/task-sync') && !a[1]?.body && !window.held) { window.held = true; await new Promise(go => { window.release = go; }); } return r; }; tsLoad(true); });
      await page.waitForFunction(() => window.release);
      await panel.locator('[data-ts=join]').first().click();
      await panel.locator('[data-ts-row=trip]').waitFor();
      await page.evaluate(async () => { window.release(); await new Promise(go => setTimeout(go, 200)); });
      await panel.locator('[data-ts-row=trip]').waitFor();
      assert.match(await page.evaluate(() => location.hash), /settings/, 'a press here opens nothing else');
      assert.deepEqual(last(), { action: 'join', project: 'trip' });

      // Differences: both sides are readable and one press keeps a side.
      here = { git: false, at: Math.floor(Date.now() / 1000), here: [row('store', { held: [...held], blocked: [{ task: 'STORE-2', why: 'secret' }] }), row('study'), row('home', { ok: false, why: 'closed' })] };
      there = { there: [{ id: 'trip', name: '家族旅行', prefix: 'TRIP' }], newer: 2, cloud: 'ok' };
      await open();
      await panel.locator('.ts-diff').first().waitFor();
      const words = await panel.innerText();
      for (const part of ['2027-01-15', '2027-01-20', '残して直した', '消した', '3 件を選んでください', 'パスワードやトークン']) assert.ok(words.includes(part), part);
      assert.ok(!/undefined|null|doing|Invalid/.test(words), words);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll');
      const [mine, theirs] = await Promise.all(['mine', 'theirs'].map(side => panel.locator(`[data-ts-code=c1][data-ts-side=${side}]`).getAttribute('aria-label')));
      assert.notEqual(mine, theirs);
      await panel.scrollIntoViewIfNeeded();
      await shot('3-differences');
      if (process.env.SHOTS) await panel.screenshot({ path: path.join(process.env.SHOTS, `task-sync-${look}-panel.png`) });
      await panel.locator('[data-ts-code=c1][data-ts-side=theirs]').click();
      await page.waitForFunction(() => document.querySelectorAll('.ts-diff').length === 2);
      assert.deepEqual(last(), { action: 'choose', project: 'store', task: 'STORE-1', field: 'due', side: 'theirs', code: 'c1' });
      again = true;
      await panel.locator('[data-ts-code=c2][data-ts-side=mine]').click();
      await panel.locator('[role=alert]').waitFor();
      assert.equal(await panel.locator('.ts-diff').count(), 2);

      // Stopping asks first. What another PC ended is only taken off the list.
      await panel.locator('[data-ts-row=home] [data-ts=leave]').click();
      await page.waitForFunction(() => !document.querySelector('[data-ts-row=home]'));
      const menu = async name => {
        await panel.locator('[data-ts-row=study] [popovertarget], [data-ts-row=study] .icon-btn').first().click();
        if (name === 'leave') await shot('4-menu');
        await page.locator(`.more-menu:popover-open [data-ts=${name}]`).click();
      };
      // An answer that arrives while the menu is open does not close it; it is drawn once the menu closes.
      await panel.locator('[data-ts-row=study] .icon-btn').first().click();
      await page.locator('.more-menu:popover-open').waitFor();
      await page.evaluate(() => { tsLoad(true); });
      await page.waitForFunction(() => !TS.loading);
      assert.equal(await page.locator('.more-menu:popover-open').count(), 1);
      await page.evaluate(() => { document.querySelector('.ts-panel').dataset.old = '1'; openMoreMenu().hidePopover(); });
      await page.waitForFunction(() => !document.querySelector('.ts-panel').dataset.old);

      await menu('leave');
      const sure = page.locator('dialog[open]');
      await sure.waitFor();
      const before = sent.length;
      await sure.locator('button[value=cancel]').click();
      await sure.waitFor({ state: 'hidden' });
      assert.equal(sent.length, before);
      await menu('end');
      await shot('5-end');
      refuse = 'offline';
      await sure.locator('button[value=ok]').click();
      await panel.getByText('つながらないため').waitFor();
      refuse = null;
      await menu('end');
      await sure.locator('button[value=ok]').click();
      await page.waitForFunction(() => !document.querySelector('[data-ts-row=study]'));
      assert.deepEqual(last(), { action: 'end', project: 'study' });

      // A workspace that already syncs through Git says why, and offers nothing.
      here = { git: true, at: null, here: [] };
      there = { there: [{ id: 'trip', name: '家族旅行', prefix: 'TRIP' }], newer: 0, cloud: 'ok' };
      await open();
      await panel.getByText('GitHub').waitFor();
      assert.equal(await panel.locator('[data-ts], [data-ts-pick]').count(), 0);
      assert.equal(await panel.locator('.ts-kind').count(), 0, 'no heading over nothing');
      await shot('6-git');

      // Today says how many are waiting, and leads here.
      await page.evaluate(() => { apply({ ...D, task_sync_waiting: 3 }, false); location.hash = '#/today'; });
      const line = page.locator('.ts-today');
      await line.waitFor();
      assert.match(await line.innerText(), /3 件/);
      await shot('7-today');
      await line.locator('a').click();
      await panel.waitFor();
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  }));
  console.log('OK task sync settings');
})().catch(error => { console.error(error); process.exit(1); });
