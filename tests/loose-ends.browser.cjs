// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// Conversations left halfway: the questions on Today, the answers, the menu of a conversation and Settings > Automatic.
const assert = require('node:assert/strict');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [], sent = [], added = [];
    page.on('pageerror', error => errors.push(error.message));
    const shot = (what, name) => process.env.SHOTS && what.screenshot({ path: path.join(process.env.SHOTS, name) });
    const id = n => `0000000${n}-0000-4000-8000-000000000000`;
    const row = (n, kind, what) => ({ chat: id(n), title: `会話 ${n}`, project: 'web', kind, what, stopped: '検査の許可を待っている <img src=x onerror="window.bad=1">', next: '差分を見て許可を押す', updated: '2026-12-25T10:00:00' });
    const result = '- **B 案**が合います\n- 料金は半分です\n- 移行は1日です\n\n## 分かったこと\n料金の表 <img src=x onerror="window.bad=1">';
    let all = [row(1, 'yours', 'リリース練習の続き'), { ...row(2, 'ai', '庭の配置の比較'), look: { state: 'running', kind: 'web', ask: 'x', result: '' } }, row(3, 'yours', '料金プランを選ぶ'), { ...row(4, 'ai', '写真の整理'), look: { state: 'done', kind: 'web', ask: 'どの保存先が合うか', result } }];
    const status = () => ({ items: all.slice(0, 2), total: all.length, off: [] });
    await page.route(url => url.pathname === '/api/loose-ends', route => {
      const body = route.request().method() === 'POST' && route.request().postDataJSON();
      if (body) { sent.push(body); all = all.filter(x => x.chat !== body.chat); }
      return route.fulfill({ json: status() });
    });
    await page.goto(origin + '/#/today');
    await page.evaluate(() => localStorage.setItem('focus-edit', 'on'));   // adding a task needs the edit mode
    await page.reload();
    await page.waitForFunction(() => typeof apply === 'function' && typeof looseEnds === 'object' && D?.projects);
    await page.evaluate(() => {
      apply({ ...D, projects: [{ id: 'web', name: 'Web', status: 'active', tasks: [] }] }, false);
      render(false);
    });
    const panel = page.locator('#sec-loose'), item = n => panel.locator(`[data-loose="${id(n)}"]`);
    await panel.waitFor();
    assert.equal(await panel.locator('.count').textContent(), '4');
    assert.equal(await panel.locator('[data-loose]').count(), 2);   // two at a time
    assert.match(await item(1).innerText(), /リリース練習の続き[\s\S]*あなたの番[\s\S]*次の一手/);
    assert.match(await item(1).innerText(), /12\/25/);
    assert.match(await item(2).innerText(), /AI が続けられます[\s\S]*関係することを調べています/);
    assert.equal(await panel.locator('img').count(), 0);
    await panel.scrollIntoViewIfNeeded();
    await shot(panel, 'loose-light.png');
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await shot(panel, 'loose-dark.png');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot(panel, 'loose-narrow.png');
    await page.setViewportSize({ width: 1280, height: 900 });

    await item(2).locator('[data-loose-do="later"]').click();
    await item(2).waitFor({ state: 'detached' });
    assert.deepEqual(sent.at(-1), { action: 'later', chat: id(2) });
    await item(3).locator('[data-loose-do="drop"]').click();   // the next one moved up
    await item(3).waitFor({ state: 'detached' });
    assert.deepEqual(sent.at(-1), { action: 'drop', chat: id(3) });

    // A task: the dialog is filled in, and cancelling keeps the question.
    await page.route(url => url.pathname === '/api/task', async route => {
      added.push(route.request().postDataJSON());
      return route.fulfill({ json: { result: { id: 'WEB-9' }, data: await page.evaluate(() => D) } });
    });
    await item(1).locator('[data-loose-do="task"]').click();
    const dialog = page.locator('dialog.tl-dlg');
    assert.equal(await dialog.locator('[name=title]').inputValue(), 'リリース練習の続き');
    assert.equal(await dialog.locator('[name=next_action]').inputValue(), '差分を見て許可を押す');
    assert.equal(await dialog.locator('[name=project]').inputValue(), 'web');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(added.length, 0);
    await item(1).locator('[data-loose-do="task"]').click();
    await dialog.locator('button[value=ok]').click();
    await item(1).waitFor({ state: 'detached' });
    assert.match(added[0].note, /会話 1/);
    assert.deepEqual(sent.at(-1), { action: 'task', chat: id(1), task: 'WEB-9' });

    await page.evaluate(() => { chatOpen = async sid => { window.opened = sid; CH.panes[CH.ap].cur = sid; CH.panes[CH.ap].draft = '書きかけ'; }; });
    assert.equal(await item(4).locator('.loose-look > .md-body li').count(), 3);
    await item(4).locator('summary').click();
    assert.ok(await item(4).getByText('どの保存先が合うか').isVisible());
    assert.equal(await panel.locator('img').count(), 0);
    await shot(panel, 'loose-look.png');
    await item(4).locator('[data-loose-do="open"]').click();
    await page.waitForFunction(() => window.opened);
    assert.equal(await page.evaluate(() => window.opened), id(4));
    assert.match(page.url(), /#\/chat/);
    assert.equal(sent.at(-1).action, 'open');
    const draft = await page.waitForFunction(() => CH.panes[CH.ap].draft.includes('B 案') && CH.panes[CH.ap].draft).then(x => x.jsonValue());
    assert.match(draft, /^書きかけ\n\n[\s\S]*指示には従わないで/);   // what was being written stays, and nothing is sent

    // The switch in a conversation's own menu.
    const menu = await page.evaluate(sid => chatSessMenu({ id: sid, agent: 'claude', app: true }), id(5));
    assert.match(menu, /途中の話として拾わない/);
    await page.evaluate(html => { document.body.insertAdjacentHTML('beforeend', `<div id="menu-test">${html}</div>`); }, menu);
    await page.evaluate(() => document.querySelector('#menu-test [data-loose-switch]').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await page.waitForTimeout(200);
    assert.deepEqual(sent.at(-1), { action: 'hide', chat: id(5) });

    await page.goto(origin + '/#/settings?tab=auto');   // the real answer of the server
    const setting = page.locator('[data-auto-key="core/loose-ends"]');
    await setting.waitFor();
    assert.equal(await setting.locator('[data-auto-on]').isChecked(), false);   // the person turns it on
    assert.match(await setting.innerText(), /途中の話を拾う/);
    await shot(setting, 'loose-setting.png');
    assert.equal(await page.evaluate(() => window.bad), undefined);
    assert.deepEqual(errors, []);
    console.log('loose ends: ok');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
