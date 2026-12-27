// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// Work handed over from a task: the first agreement, progress, the result, applying it and taking it back.
const assert = require('node:assert/strict');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => localStorage.setItem('focus-edit', 'on'));
    const errors = [], sent = [];
    page.on('pageerror', error => errors.push(error.message));
    const shot = async name => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png') }); };
    const base = { state: 'running', stage: 'find', message: null, missing: '', cost_microusd: null, kind: 'edit', sources: [], unusable: [], changes: [], draft: '', applied: null, files: [], taken_back: null, moved: [], at: '2026-12-27T10:00:00' };
    const data = { available: true, agreed: false, busy: false, places: ['資料', '会議・電話・チャットなどの控え', '決めたことの一覧'], jobs: [] };
    let refuse = '';
    await page.route(url => url.pathname === '/api/work-job', route => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON(), row = data.jobs.find(x => x.id === body.id);
        if (body.action === 'support') return route.fulfill({ json: {
          refs: [{ path: 'data/docs/plan.md', ref: '4', text: '開始日は18日' }],
          checks: [{ request: '開始日は18日', line: 2, text: '開始日は20日', missing: ['18'], uncertain: true }]
        } });
        sent.push(body);
        if (refuse) return route.fulfill({ status: 400, json: { error: refuse } });
        if (body.action === 'start') {
          data.agreed = true;
          data.jobs = [{ ...base, id: 'j' + sent.length, goal: body.goal, kind: body.kind }, ...data.jobs.filter(x => x.id !== body.instead)];
        } else if (body.action === 'stop') Object.assign(row, { state: 'stopped', message: '途中で止めました' });
        else if (body.action === 'apply') Object.assign(row, { applied: '2026-12-27T10:01:00', files: ['data/docs/出店計画.md'], taken_back: null });
        else if (body.action === 'take_back') Object.assign(row, { applied: null, files: [], taken_back: '2026-12-27T10:02:00' });
        else if (body.action === 'dismiss') data.jobs = data.jobs.filter(x => x !== row);
      }
      return route.fulfill({ json: data });
    });
    await page.goto(origin + '/#/today');
    await page.waitForFunction(() => typeof apply === 'function' && typeof workJob === 'object' && D?.projects);
    await page.evaluate(() => {

      apply({ ...D, projects: [{ id: 'web', name: '出店', status: 'active', tasks: [
        { id: 'WEB-1', title: '開店の計画をそろえる', next_action: '開始日を議事録と合わせる', status: 'doing', priority: 'mid' },
        { id: 'WEB-2', title: '終わった仕事', status: 'done', priority: 'mid' },
        { id: 'WEB-3', title: '東店の案内の下書きを直す', status: 'todo', priority: 'mid' },
        { id: 'WEB-4', title: '開店のお知らせを作る', status: 'todo', priority: 'mid' }] }] }, false);
      openTask('WEB-1');
    });
    const box = page.locator('[data-work-job="WEB-1"]'), dlg = page.locator('.wj-dialog');
    const last = () => sent[sent.length - 1];
    await box.locator('[data-wj=ask]').waitFor();
    await shot('1-task');
    await box.locator('[data-wj=support]').click();
    await dlg.locator('[name=output]').fill('開始日は18日\n開始日は20日');
    await dlg.locator('[type=submit]').click();
    await dlg.locator('[data-ref]').check();
    assert.ok(await dlg.locator('[data-ref]').isChecked());
    assert.match(await dlg.locator('[data-evidence]').innerText(), /L2.*20日/);
    await dlg.locator('[data-wj=close]').click();
    await dlg.waitFor({state:'detached'});

    // The first choice follows the words of the task. Correcting a draft is correcting.
    for (const [id, kind] of [['WEB-3', 'edit'], ['WEB-4', 'new']]) {
      await page.evaluate(task => openTask(task), id);
      await page.locator(`[data-work-job="${id}"] [data-wj=ask]`).click();
      assert.equal(await dlg.locator('[name=kind]:checked').inputValue(), kind, id);
      await dlg.locator('[data-wj=close]').click();
    }
    await page.evaluate(() => openTask('WEB-1'));

    // The first request: nothing goes out before the agreement. The wording follows the kind until it is edited.
    await box.locator('[data-wj=ask]').click();
    const goal = dlg.locator('[name=goal]');
    assert.match(await goal.inputValue(), /開店の計画をそろえる.*直して[^]*次の一手: 開始日を議事録と合わせる/);
    await dlg.locator('[value=new]').check();
    assert.match(await goal.inputValue(), /下書き/);
    await dlg.locator('[value=edit]').check();
    await goal.fill('出店計画の開始日を、議事録の決定に合わせて直して');
    await dlg.locator('[value=new]').check(); await dlg.locator('[value=edit]').check();
    assert.match(await goal.inputValue(), /^出店計画/);
    await shot('2-ask');
    await dlg.locator('[type=submit]').click();
    assert.equal(sent.length, 0);
    await dlg.locator('[name=agree]').check();
    refuse = 'いま1件を進めています。終わってから頼んでください';
    await dlg.locator('[type=submit]').click();
    await dlg.locator('.qr-error', { hasText: 'いま1件' }).waitFor();
    refuse = '';
    await dlg.locator('[data-wj=close]').click();
    await box.locator('[data-wj=ask]').click();      // the words are still there
    assert.match(await goal.inputValue(), /^出店計画/);
    await dlg.locator('[name=agree]').check();
    await dlg.locator('[type=submit]').click();
    await dlg.waitFor({ state: 'detached' });
    assert.deepEqual([last().action, last().task, last().kind, last().agree], ['start', 'WEB-1', 'edit', true]);

    // Progress, then the news when it ends, even with the task closed.
    await box.getByText('資料を探しています').waitFor();
    assert.equal(await box.locator('[data-wj=ask]').count(), 0);
    await box.locator('[data-wj=queue]').click();
    await dlg.locator('[data-wj=close]').click();
    await dlg.waitFor({state:'detached'});
    await shot('3-running');
    await page.evaluate(() => closeDrawer());
    Object.assign(data.jobs[0], { state: 'done', cost_microusd: 5135, sources: ['data/docs/出店計画.md', 'data/memos/12-20_定例.md'], missing: '看板の費用の見積もり',
      changes: [{ path: 'data/docs/出店計画.md', lines: '-- 開始日: 1月20日\n+- 開始日: 1月18日 <img src=x onerror="window.bad=1">' }] });
    await page.locator('#toast.show', { hasText: 'できました' }).click();
    await dlg.locator('.wj-diff .add', { hasText: '1月18日' }).waitFor();
    assert.equal(await dlg.locator('img').count(), 0);
    assert.ok(await dlg.getByText('足りないものはありませんか').isVisible());
    await shot('4-result');
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await shot('5-result-dark');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await dlg.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
    await shot('6-result-narrow');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));

    // Applying, and taking it back. A refusal stays in the dialog.
    refuse = '見本を作った後に、元の資料が変わりました。もう一度頼んでください: data/docs/出店計画.md';
    await dlg.locator('[data-wj=use]').click();
    await dlg.locator('.qr-error', { hasText: '出店計画.md' }).waitFor();
    refuse = '';
    await dlg.locator('[data-wj=use]').click();
    await dlg.locator('[data-wj=back]').waitFor();
    assert.equal(await page.locator('.wj-dialog').count(), 1);
    await shot('7-applied');
    await dlg.locator('[data-wj=back]').click();
    await dlg.locator('[data-wj=use]').waitFor();
    assert.equal(last().action, 'take_back');

    // Asking again keeps the request and adds what was missing.
    await dlg.locator('[data-wj=again]').click();
    await dlg.locator('[name=more]').fill('12月24日の議事録も見て');
    assert.equal(await dlg.locator('[name=agree]').count(), 0);
    await dlg.locator('[type=submit]').click();
    await dlg.waitFor({ state: 'detached' });
    assert.match(last().goal, /^出店計画[^]*12月24日の議事録も見て$/);
    assert.equal(last().instead, data.jobs.length === 1 ? 'j2' : '');
    await box.locator('[data-wj=stop]').click();
    await box.getByText('途中で止めました').waitFor();

    // An unchecked copy can be read but not applied.
    Object.assign(data.jobs[0], { state: 'handback', message: '決定が2つあり、どちらが正しいか分かりません', changes: [{ path: 'data/docs/出店計画.md', lines: '-a\n+b' }], sources: ['data/docs/出店計画.md'] });
    await page.evaluate(() => openTask('WEB-1'));
    await box.getByText('確認が必要です').click();
    await dlg.getByText('検査に合格していません').waitFor();
    assert.equal(await dlg.locator('[data-wj=use]').count(), 0);
    await shot('8-handback');
    await dlg.locator('[data-wj=clear]').click();
    await dlg.waitFor({ state: 'detached' });
    assert.equal(await box.locator('.wj-row').count(), 0);

    // Work found by another screen: the task is added on pressing, once, even when the first start is refused.
    const added = [];
    let settled = 0;
    await page.exposeFunction('settledNow', () => { settled += 1; });
    await page.route(url => url.pathname === '/api/task', async route => {
      const body = route.request().postDataJSON();
      added.push(body);
      const now = await page.evaluate(() => ({ ...D, projects: D.projects.map(({ id, name, status, tasks }) => ({ id, name, status, tasks: tasks.map(({ id, title, status, priority, next_action }) => ({ id, title, status, priority, next_action })) })) }));
      now.projects[0].tasks.push({ id: 'WEB-9', title: body.title, status: 'todo', priority: 'mid', next_action: body.next_action });
      return route.fulfill({ json: { result: { id: 'WEB-9' }, data: now } });
    });
    await page.evaluate(() => { closeDrawer(); return workJob.handOver({ task: '', project: 'web', title: '手紙の締切を直す', note: '根拠', goal: '締切を5月8日に直してください', done: () => settledNow() }); });
    await dlg.getByText('このタスクを足して').waitFor();
    assert.equal(await dlg.locator('[name=kind]').count(), 0);
    assert.equal(await goal.inputValue(), '締切を5月8日に直してください');
    assert.equal(added.length, 0);
    await shot('9-found');
    refuse = 'いま1件を進めています。終わってから頼んでください';
    await dlg.locator('[type=submit]').click();
    await dlg.locator('.qr-error', { hasText: 'いま1件' }).waitFor();
    refuse = '';
    assert.equal(settled, 0);
    await dlg.locator('[type=submit]').click();
    await dlg.waitFor({ state: 'detached' });
    assert.deepEqual([added.length, added[0].project, added[0].title, last().task, last().kind, settled], [1, 'web', '手紙の締切を直す', 'WEB-9', 'edit', 1]);
    await page.locator('[data-work-job="WEB-9"] [data-wj=stop]').click();
    await page.locator('[data-work-job="WEB-9"]').getByText('途中で止めました').waitFor();
    data.jobs = [];

    // Without the plan the section is not there; a finished task only keeps its results.
    await page.evaluate(() => openTask('WEB-2'));
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.wj-sec').count(), 0);
    data.available = false;
    await page.evaluate(() => openTask('WEB-1'));
    await page.waitForFunction(() => !document.querySelector('.wj-sec'));
    assert.equal(await page.evaluate(() => window.bad), undefined);
    data.available = true;
    data.jobs = [{ ...base, id:'waiting', goal:'費用を直す', state:'queued', position:1, head:'WEB-1' }];
    await page.evaluate(() => workJob.available('WEB-1'));
    await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/work-job') && r.request().method()==='POST'),
      box.locator('[data-wj=resume]').click()]);
    assert.equal(last().action, 'resume');
    await box.locator('[data-wj=support]').click();
    await dlg.locator('[type=submit]').click();
    await dlg.locator('[data-ref]').check();
    await dlg.locator('[data-wj=handoff]').click();
    await page.waitForFunction(() => CH.panes[CH.ap]?.draft?.includes('plan.md'));
    assert.equal(await page.evaluate(() => CH.panes[CH.ap].task), 'WEB-1');
    assert.deepEqual(errors, []);
    console.log('work-job ok');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
