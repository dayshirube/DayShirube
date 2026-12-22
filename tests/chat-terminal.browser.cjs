// Run with tests/code-viewer-server.py and the same arguments as chat-sources.browser.cjs.
// Needs pseudo-terminals (run outside sandboxes that block /dev/ptmx). Optional 5th argument: screenshot path.
// Outside: a terminal
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const { docs } = await (await page.request.get(origin + '/api/docs', { headers: { 'X-Focus': '1' } })).json();
    const readme = docs.find(doc => doc.path.endsWith('/documents/README.md')).path;
    const cwd = readme.slice(0, readme.lastIndexOf('/'));

    // Requests that came through the phone / Cloud entrance are refused.
    const remote = await page.request.post(origin + '/api/terminal', { headers: { 'X-Focus': '1', 'X-Bridge-Remote': '1' }, data: { action: 'open', cwd } });
    assert.equal(remote.status(), 403);
    const noHeader = await page.request.post(origin + '/api/terminal', { data: { action: 'open', cwd } });
    assert.equal(noHeader.status(), 403);

    await page.route(url => url.pathname === '/api/chat', route => {
      if (new URL(route.request().url()).searchParams.has('session')) return route.fulfill({ json: { history: [{ role: 'user', text: 'hello' }] } });
      return route.fulfill({ json: { sessions: [{ id: 'sess-1', cwd, title: 'Terminal test', agent: 'claude', mtime: '2026-12-03T10:00:00' }], cli: true } });
    });
    await page.addInitScript(cur => localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur }])), 'sess-1');
    await page.goto(origin + '/#/chat');
    await page.waitForFunction(() => typeof chatDocCwd === 'function' && chatDocCwd().endsWith('/documents'));

    const dock = page.locator('#drawer.dock.open');
    const rows = dock.locator('.xterm-rows');
    await page.locator('[data-chat-panel]').click();
    await dock.locator('[data-chp-open="term"]').click();
    await rows.waitFor();
    await page.waitForFunction(() => /[%$#>]\s*$/m.test(document.querySelector('.xterm-rows')?.textContent || ''), null, { timeout: 15000 });

    // Typing runs in the conversation folder; Escape stays inside the terminal.
    await dock.locator('.xterm-helper-textarea').focus();
    await page.keyboard.type('echo term-$((40+2)) && pwd');
    await page.keyboard.press('Enter');
    await rows.filter({ hasText: 'term-42' }).waitFor();
    assert.match(await rows.innerText(), /\/documents/);
    await page.keyboard.press('Escape');   // goes to the shell (zsh reads it with the next key), not to the panel
    await page.keyboard.press('Control+C');
    assert.equal(await page.locator('#drawer.open').count(), 1);
    assert.equal(await dock.locator('.chp-tab.on').innerText(), 'ターミナル');
    if (process.argv[5]) await page.screenshot({ path: process.argv[5] });

    // The terminal keeps running while another tab is shown.
    await dock.locator('[data-chp-new]').click();
    await dock.locator('[data-chp-q]').waitFor();
    await dock.locator('.chp-tab', { hasText: 'ターミナル' }).locator('[data-chp-tab]').click();
    await rows.filter({ hasText: 'term-42' }).waitFor();
    await dock.locator('.xterm-helper-textarea').focus();
    await page.keyboard.type('echo again-$((1+1))');
    await page.keyboard.press('Enter');
    await rows.filter({ hasText: 'again-2' }).waitFor();

    // While the server is restarting (requests fail), typing waits and is delivered afterwards.
    const down = route => route.abort('connectionrefused');
    const termApi = url => url.pathname === '/api/terminal';
    await page.route(termApi, down);
    await page.keyboard.type('echo after-$((5+5))');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1500);
    assert.equal(await rows.filter({ hasText: 'after-10' }).count(), 0);
    await page.unroute(termApi, down);
    await rows.filter({ hasText: 'after-10' }).waitFor({ timeout: 8000 });

    // After reloading the page, the running shell is offered on a new tab and its output is replayed.
    const running = await page.evaluate(() => [...TERMS.keys()][0]);
    await page.reload();
    await page.waitForFunction(() => typeof chatDocCwd === 'function' && chatDocCwd().endsWith('/documents'));
    await page.locator('[data-chat-panel]').click();
    await dock.locator(`[data-term-attach="${running}"]`).click();
    await rows.filter({ hasText: 'after-10' }).waitFor();
    assert.equal(await page.evaluate(() => TERMS.size), 1);

    // Closing the tab ends the shell on the server.
    const id = await page.evaluate(() => [...TERMS.keys()][0]);
    await dock.locator('.chp-tab.on [data-chp-close]').click({ force: true });
    let status = 200;
    for (let i = 0; i < 30 && status === 200; i++) {
      await new Promise(resolve => setTimeout(resolve, 200));
      status = (await page.request.get(`${origin}/api/terminal?id=${id}&since=999999999`, { headers: { 'X-Focus': '1' } })).status();
    }
    assert.equal(status, 404);
    assert.deepEqual(errors, []);
    console.log('Chat terminal: remote refusal, shell in folder, Escape, tab switch and close passed');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
