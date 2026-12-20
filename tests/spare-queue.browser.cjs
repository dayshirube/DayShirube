// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const shots = process.argv[5] || '';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const sent = [];
    const data = {
      paused: false, wait: 'early', folders: [{ path: '/work/app', name: 'App' }, { path: '/work/docs', name: 'Docs' }], items: [],
      results: [{ id: 7, message: 'Review this week', kind: 'files', folder: '/work/app', ran_by: 'codex',
        result: '- First point\n- Second point\n- Third point\n\n## Candidates\n1. `app.js:12` needs a check <img src=x onerror="window.bad=1">' }],
      stats: { done: 3, used: 2 },
    };
    await page.route(url => url.pathname === '/api/spare', route => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        sent.push(body);
        if (body.action === 'add') data.items.push({ id: 8, state: 'queued', ran_by: '', error: '', ...body });
        if (body.action === 'remove') data.items = [];
        if (body.action === 'pause') { data.paused = body.on; data.wait = 'paused'; }
        if (body.action === 'decide') data.results = [];
      }
      return route.fulfill({ json: data });
    });
    await page.goto(origin + '/#/claude?tab=queue');
    const panel = page.locator('#sec-spare');
    await panel.waitFor();
    assert.match(await panel.innerText(), /2\/3件/);
    assert.equal(await panel.locator('.spare-result > .md-body li').count(), 3);

    await panel.locator('[data-spare-open]').click();
    await panel.locator('textarea').fill('Find outdated docs');
    const target = panel.locator('[data-spare-field="target"] + [data-ai-form-pick]');
    const agentButton = panel.locator('[data-spare-field="agent"] + [data-ai-form-pick] .ds-pick-btn');
    await page.setViewportSize({ width: 390, height: 800 });
    await target.locator('.ds-pick-btn').press('Enter');
    const options = target.getByRole('listbox');
    const bounds = await options.boundingBox();
    assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 391);
    await options.locator('[data-v="web"]').press('Enter');
    assert.equal(await panel.locator('textarea').inputValue(), 'Find outdated docs');
    assert.equal(await agentButton.isDisabled(), true);
    assert(await target.locator('.ds-pick-btn').evaluate(node=>node===document.activeElement));
    await target.locator('.ds-pick-btn').click();
    await target.getByRole('option', {name:'Docs'}).click();
    assert.equal(await agentButton.isDisabled(), false);
    if (shots) await page.screenshot({ path: shots + '/spare-form.png' });
    await panel.getByRole('button', {name:'入れる',exact:true}).click();
    await panel.locator('.bot-prop').waitFor();
    assert.deepEqual(sent.at(-1), { action: 'add', message: 'Find outdated docs', kind: 'files', folder: '/work/docs', agent: 'auto' });
    assert.match(await panel.locator('[role="status"]').innerText(), /24時間前/);
    if (shots) await panel.screenshot({ path: shots + '/spare-queue.png' });
    await page.setViewportSize({ width: 390, height: 800 });
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
    if (shots) await panel.screenshot({ path: shots + '/spare-narrow.png' });
    await page.setViewportSize({ width: 1280, height: 900 });
    await panel.locator('[data-spare-do="pause"]').click();
    await page.waitForFunction(() => /一時停止中/.test(document.querySelector('#sec-spare [role="status"]')?.innerText));
    await panel.locator('[data-spare-do="remove"]').click();
    await panel.locator('.bot-prop').waitFor({ state: 'detached' });

    await page.goto(origin + '/#/today');
    const card = page.locator('#sec-spare-today');
    await card.waitFor();
    await card.locator('summary').click();
    if (shots) await card.screenshot({ path: shots + '/spare-today.png' });
    assert.equal(await page.evaluate(() => window.bad), undefined);
    assert.equal(await card.locator('img').count(), 0);
    const rating = card.locator('[data-ai-rating] + [data-ai-form-pick]');
    await rating.locator('.ds-pick-btn').click();
    await rating.getByRole('option', {name:'修正が必要'}).click();
    assert.match(await rating.locator('.ds-pick-btn').textContent(), /修正が必要/);
    await card.locator('[data-spare-skip]').click();
    await card.waitFor({ state: 'detached' });
    assert.deepEqual(sent.at(-1), { action: 'decide', id: 7, pick: 'skipped', rating: 'revise' });

    data.results = [{ id: 9, message: 'Check docs', kind: 'files', folder: '/work/docs', ran_by: 'claude', result: '- A\n- B\n- C' }];
    await page.reload();
    await card.waitFor();
    await page.evaluate(() => { chatOpenNew = async (_scope, text) => { window.opened = text; return { draft: true }; }; });
    await rating.locator('.ds-pick-btn').click();
    await rating.getByRole('option', {name:'そのまま使える'}).click();
    const used = page.waitForRequest(r => r.url().endsWith('/api/spare') && r.method() === 'POST');
    await card.locator('[data-spare-use]').click();
    await used;
    assert.match(await page.evaluate(() => window.opened), /Check docs[\s\S]*\/work\/docs[\s\S]*- A/);
    await card.waitFor({ state: 'detached' });
    assert.deepEqual(sent.at(-1), { action: 'decide', id: 9, pick: 'used', rating: 'good' });
    assert.deepEqual(errors, []);
    console.log('spare queue: ok');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
