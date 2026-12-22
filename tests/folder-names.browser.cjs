// Folder names in the composer's "+" menu, the new-chat picker and the conversation list.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: null, agent: 'claude' }])));
    const agents = [{ id: 'claude', label: 'Claude Code', ok: true, models: [['', '既定']], modes: [['safe', '編集だけ']] }];
    await page.route(url => url.pathname === '/api/chat', route => route.fulfill({ json: { sessions: [], running: [], agents, cli: true, history: [] } }));
    await page.goto(origin + '/#/chat', { timeout: 30000 });
    await page.waitForFunction(() => CH.agents?.length && document.querySelector('.chat-add'));
    await page.evaluate(() => {
      PROJECTS.push({ id: 'shop', name: 'Shop', short: 'Shop', color: '#888' }, { id: 'solo', name: 'Solo project', short: 'Solo', color: '#888' });
      const f = (path, project, name, role = '作業') => ({ path, project, name, role });
      D.folders = [f('/Users/user/work/shop', 'shop', 'Shop app'), f('/Users/user/work/shop-cloud', 'shop', 'shop-cloud'),
        f('/Users/user/work/solo', 'solo', 'Registered name'), f('/Users/user/docs/shop', 'shop', 'Shop docs', '資料')];
      render(false);
    });

    const read = (root) => page.locator(`${root} .chat-pick-opt`).evaluateAll(xs => xs.map(x => [x.querySelector('b').textContent, x.querySelector('small')?.textContent]));
    const add = await read('.chat-add');
    // Folders of one project get their own names; a project's only folder of a role keeps the project name.
    assert.deepEqual(add.slice(1), [['Shop app', '~/work/shop'], ['shop-cloud', '~/work/shop-cloud'], ['Solo', '~/work/solo'], ['Shop', '~/docs/shop']]);
    assert.deepEqual((await read('.proj-pick')).slice(1, 4).map(x => x[0]), ['Shop app', 'shop-cloud', 'Solo']);
    assert.equal(await page.evaluate(() => chatGroupOf('/Users/user/work/shop-cloud').label), 'shop-cloud');
    assert.deepEqual(await page.evaluate(() => ['/home/user/a', 'C:\\Users\\user\\a', '/Users/Shared/a', '/opt/a'].map(cwdShort)), ['~/a', '~\\a', '/Users/Shared/a', '/opt/a']);

    await page.locator('.chat-add [data-chat-pick]').click();
    if (process.argv[5]) { await page.waitForTimeout(300); await page.locator('.chat-add .chat-pick-menu').screenshot({ path: process.argv[5] }); }
    await page.locator('.chat-add [data-folder-opt]').nth(1).click();
    assert.equal(await page.locator('.chat-input').first().inputValue(), 'shop-cloud（/Users/user/work/shop-cloud）');

    assert.deepEqual(errors, []);
    console.log('folder names: ok');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
