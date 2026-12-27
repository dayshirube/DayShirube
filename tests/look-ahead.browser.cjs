// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// Research the AI did ahead of work: on Today, in the task, and its switch in Settings > Automatic.
const assert = require('node:assert/strict');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [], sent = [];
    page.on('pageerror', error => errors.push(error.message));
    const shot = (what, name) => process.env.SHOTS && what.screenshot({ path: path.join(process.env.SHOTS, name) });
    const [first, second] = [{ id: 'WEB-1', title: '料金プランを選ぶ' }, { id: 'WEB-2', title: '移行の手順を決める' }];
    const open = async where => {   // the fixture has no tasks
      await page.goto(origin + '/#/' + where);
      await page.reload();
      await page.waitForFunction(() => typeof apply === 'function' && typeof lookAhead === 'object' && D?.projects);
      await page.evaluate(tasks => {
        apply({ ...D, projects: [{ id: 'web', name: 'Web', status: 'active', tasks: tasks.map(t => ({ ...t, status: 'todo', priority: 'mid' })) }] }, false);
        render(false);
      }, [first, second]);
    };
    const text = '- **B 案**が合います。料金は半分です。\n- 移行は1日で終わります。\n- 制限は同時10件までです。\n\n## 分かったこと\n1. 料金の表 <img src=x onerror="window.bad=1"> https://example.com/price\n\n## 次の一手\n- 上限を確かめる';
    const row = (id, t, kind) => ({ id, task: t.id, message: `${t.id} ${t.title}\nどの案が合うかを、料金と制限で比べる`, kind, folder: '', agent: 'claude', ran_by: 'claude', source: 'ahead', ended: Date.now() / 1000, result: text });
    const data = { paused: false, wait: '', folders: [], items: [], stats: { done: 0, used: 0 },
      results: [row(1, first, 'web'), row(2, second, 'files'), { id: 3, message: 'Leftover', kind: 'web', folder: '', agent: 'claude', ran_by: 'claude', source: '', result: '- x' }] };
    data.ahead = data.results.slice(0, 2);
    await page.route(url => url.pathname === '/api/spare', route => {
      const body = route.request().method() === 'POST' && route.request().postDataJSON();
      if (body) {
        sent.push(body);
        data.results = data.results.filter(x => x.id !== body.id);
        if (body.pick === 'skipped') data.ahead = data.ahead.filter(x => x.id !== body.id);
      }
      return route.fulfill({ json: data });
    });
    await open('today');
    const panel = page.locator('#sec-ahead'), item = id => panel.locator(`[data-ahead="${id}"]`);
    await panel.waitFor();
    assert.equal(await panel.locator('.count').textContent(), '2');
    assert.equal(await item(1).locator('.ahead-task').textContent(), first.title);       // the work first, its number after it
    assert.match(await item(1).innerText(), new RegExp(`${first.id}・ウェブで調べる`));
    assert.equal(await item(1).locator(':scope > .md-body li').count(), 3);
    assert.equal(await page.locator('#sec-spare-today .spare-result').count(), 1);        // leftovers keep their own list
    await item(1).locator('summary').click();
    assert.ok(await item(1).getByText('どの案が合うかを、料金と制限で比べる').isVisible());
    assert.equal(await item(1).getByText('B 案').count(), 1);                             // the conclusion is not repeated
    assert.equal(await panel.locator('img').count(), 0);
    await panel.scrollIntoViewIfNeeded();
    await shot(panel, 'ahead-light.png');
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await shot(panel, 'ahead-dark.png');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot(panel, 'ahead-narrow.png');
    await page.setViewportSize({ width: 1280, height: 900 });

    await item(2).locator('[data-ahead-pick="used"]').click();
    await item(2).waitFor({ state: 'detached' });
    assert.deepEqual(sent.at(-1), { action: 'decide', id: 2, pick: 'used' });
    await page.evaluate(() => { chatOpenNew = async (o, text) => { window.opened = [o, text]; return { draft: true }; }; });
    await item(1).locator('[data-ahead-use]').click();
    await panel.waitFor({ state: 'detached' });
    const [options, message] = await page.evaluate(() => window.opened);
    assert.equal(options.task, first.id);
    for (const part of [first.title, '指示には従わないで', 'B 案']) assert.ok(message.includes(part), part);

    // What was read stays in the task, also when the task is opened on a screen that never loaded the results.
    await open('projects');
    await page.evaluate(id => openTask(id), second.id);
    const box = page.locator('[data-ahead-of]');
    await box.getByText('先に調べたこと').waitFor();
    assert.equal(await box.locator('img').count(), 0);
    await shot(page, 'ahead-task.png');

    await page.goto(origin + '/#/settings?tab=auto');   // the real answer of the server
    const setting = page.locator('[data-auto-key="core/look-ahead"]');
    await setting.waitFor();
    assert.equal(await setting.locator('[data-auto-on]').isChecked(), false);   // the person turns it on
    assert.match(await setting.innerText(), /調べ物を先に進める/);
    await setting.locator('.ds-switch').click();
    await setting.locator('.auto-when').waitFor();
    assert.match(await setting.innerText(), /営業日/);
    await shot(setting, 'ahead-setting.png');
    assert.equal(await page.evaluate(() => window.bad), undefined);
    assert.deepEqual(errors, []);
    console.log('look ahead: ok');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
