// Run with tests/code-viewer-server.py --chat-agents, using the same arguments as code-viewer.browser.cjs.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const shots = process.argv[5] || process.env.SHOTS || '';
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [], sent = [];
    page.on('pageerror', error => errors.push(error.message));
    const base = { every: 'daily', week: ['mon'], day: 1, at: '07:00', agent: '', model: '', effort: '', on: false, changed: false, made: false, next: null, last: null };
    const data = { local_off: false, background: [{ id: 'prices', name: 'Price updates', description: 'Reads public prices', own_enabled: true }], items: [
      { ...base, key: 'trend-watch/today', pack: 'trend-watch', pack_name: '毎日のトレンド', title: '今日の号を作る', note: 'ウェブで調べて4つの記事を書きます。AI の枠を使います。', ask: 'Make <b>today</b>', official: true },
      { ...base, key: 'other/week', pack: 'other', pack_name: 'Weekly notes', title: 'Weekly summary', note: '', ask: 'Collect', official: false, on: true, changed: true,
        every: 'week', last: { state: 'failed', at: '2026-12-21T08:00:00', error: '作業は終わりましたが、できあがりを確認できませんでした', session: 's1' } },
      { ...base, key: 'core/advisories', pack: 'core', pack_name: 'DayShirube 本体', title: '部品の告知の影響を確かめる', note: '確認待ちの告知があるときだけ、AI が影響を調べて記録します。AI の枠を使います。', ask: 'Check', official: true, on: true, idle: true, next: '2026-12-25T09:00' }] };
    await page.route(url => url.pathname === '/api/routines', route => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON(), item = data.items.find(x => x.key === body.key);
        sent.push(body);
        if (body.action === 'save') Object.assign(item, body.change, { next: '2026-12-25T07:00' }, body.change.on ? { changed: false } : {});
        else item.last = { state: 'running', at: '2026-12-24T10:00:00', error: '', session: null };
      }
      return route.fulfill({ json: data });
    });
    await page.route(url => url.pathname === '/api/settings', async route => {   // a PC with Claude Code
      const json = await (await route.fetch()).json(), agents = json.chat.agents;
      for (const agent of agents) if (agent.id === 'claude') agent.ok = true;
      return route.fulfill({ json });
    });
    await page.goto(origin + '/#/settings?tab=auto');
    const trend = page.locator('[data-auto-key="trend-watch/today"]'), other = page.locator('[data-auto-key="other/week"]');
    await trend.waitFor();
    assert.equal(await trend.locator('.auto-when').count(), 0);   // off: the schedule is not shown
    assert.match(await other.innerText(), /止めています/);
    assert.match(await other.innerText(), /できあがりを確認できませんでした/);
    assert.equal(await other.locator('[data-auto-on]').isChecked(), false);
    assert.equal(await page.locator('[data-pack-ext="prices"]').isChecked(), true);

    const core = page.locator('[data-auto-key="core/advisories"]');   // nothing to do now: it cannot be started by hand
    assert.match(await core.innerText(), /今は対象なし/);
    assert.equal(await core.locator('[data-auto-run]').count(), 0);
    if (shots) await core.screenshot({ path: shots + '/settings-auto-core.png' });

    await trend.locator('.ds-switch').click();
    await trend.locator('.auto-when').waitFor();
    assert.deepEqual(sent.at(-1), { action: 'save', key: 'trend-watch/today', change: { on: true } });
    assert.match(await trend.innerText(), /次回: 12\/25 07:00/);

    const pick = async (field, value) => {
      await trend.locator(`#auto-trend-watch-today-${field}`).click();
      await trend.locator(`[data-auto-pick="${field}"][data-v="${value}"]`).click();
      await page.waitForFunction(() => !AUTO.saving);
    };
    await pick('every', 'week');
    await trend.locator('.set-days label').nth(2).click();
    await page.waitForFunction(() => !AUTO.saving);
    assert.deepEqual(sent.at(-1).change, { week: ['mon', 'wed'] });
    await pick('every', 'month');
    await pick('day', '31');
    assert.deepEqual(sent.at(-1).change, { day: 31 });
    await trend.locator('[data-auto-at]').fill('06:30');
    await trend.locator('[data-auto-at]').press('Tab');
    await page.waitForFunction(() => !AUTO.saving && AUTO.data.items[0].at === '06:30');

    await trend.locator('.auto-more > summary').click();
    assert.equal(await trend.locator('[id$="-model"]').count(), 0);   // models come after the AI
    await pick('agent', 'claude');
    assert.equal(await trend.locator('.auto-more').getAttribute('open'), '');   // stays open
    await pick('model', 'opus');
    assert.deepEqual(sent.at(-1).change, { model: 'opus' });
    await trend.locator('.auto-more details > summary').click();
    assert.equal(await trend.locator('.auto-ask').innerText(), 'Make <b>today</b>');
    if (shots) await page.screenshot({ path: shots + '/settings-auto.png' });

    await trend.locator('[data-auto-run]').click();
    await page.waitForFunction(() => /実行中/.test(document.querySelector('[data-auto-key="trend-watch/today"]').innerText));
    assert.equal(await trend.locator('[data-auto-run]').isDisabled(), true);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (shots) await page.screenshot({ path: shots + '/settings-auto-narrow.png', fullPage: true });
    assert.deepEqual(errors, []);
    console.log('settings auto: ok');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
