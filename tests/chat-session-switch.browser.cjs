// Run against tests/code-viewer-server.py with the usual browser arguments.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const pending = [];
    let sends = 0;
    const sessions = ['A', 'B', 'C'].map(id => ({ id, title: 'Session ' + id, cwd: '/example/Workspace', agent: 'claude' }));
    await page.addInitScript(() => localStorage.setItem('focus-chat-drafts', '{"B":"Draft for B"}'));
    await page.route(url => url.pathname === '/api/chat', async route => {
      if (route.request().method() === 'POST') {
        if (route.request().postDataJSON()?.message) sends++;
        return route.fulfill({ json: {} });
      }
      const query = new URL(route.request().url()).searchParams;
      if (!query.has('session')) {
        return route.fulfill({ json: { sessions, running: [], cli: true } });
      }
      const id = query.get('session');
      const text = id === 'A' ? 'History A' : await new Promise(resolve => pending.push({ id, resolve }));
      await route.fulfill({ json: { history: [{ role: 'assistant', text }] } });
    });
    const reply = async (id, content) => {
      const request = pending.shift();
      assert.equal(request?.id, id);
      await Promise.all([
        page.waitForResponse(response => new URL(response.url()).searchParams.get('session') === id),
        Promise.resolve(request.resolve(content)),
      ]);
    };
    const row = id => page.locator(`[data-chat-open="${id}"]`);
    const open = async (id, refresh) => {
      const button = row(id);
      if (refresh) {
        await button.hover();
        await page.mouse.down();
        await page.evaluate(refresh);
        await page.mouse.up();
      } else {
        await button.click();
      }
      await page.locator(`[data-chat-open="${id}"].cur`).waitFor();
    };
    const log = page.locator('.chat-log');
    await page.goto((process.argv[4] || 'http://127.0.0.1:8976') + '/#/chat');
    await open('A', () => {
      chatSess('A').title = 'Refreshed Session A';
      chatPaintSoft();
    });
    await log.getByText('History A').waitFor();
    assert.match(await row('A').innerText(), /Refreshed Session A/);
    await open('B', () => {
      chatSess('B').title = 'Refreshed Session B';
      render(false);
    });
    await log.locator('[role="status"]').waitFor();
    assert.equal(await log.getByText('History A').count(), 0);
    assert.equal(await page.locator('.chat-input').inputValue(), 'Draft for B');
    await page.locator('[data-chat-send]').click();
    assert.equal(sends, 0);
    await open('C');
    await open('B');
    await reply('B', 'Outdated B');
    await reply('C', 'Outdated C');
    await log.locator('[role="status"]').waitFor();
    assert.equal(await log.getByText(/Outdated/).count(), 0);
    const input = page.locator('.chat-input');
    await input.fill('Draft edited while loading');
    const originalInput = await input.elementHandle();
    await reply('B', 'Current B');
    await log.getByText('Current B').waitFor();
    assert.equal(await log.getByText(/Outdated/).count(), 0);
    assert.equal(await input.inputValue(), 'Draft edited while loading');
    assert.equal(await originalInput.evaluate(el => el === document.activeElement && el.isConnected), true);
    await row('A').hover();
    await page.mouse.down();
    await page.evaluate(() => {
      chatSess('A').title = 'Updated after release';
      chatPaintSoft();
    });
    await page.mouse.move(5, 5);
    await page.mouse.up();
    await row('A').getByText('Updated after release').waitFor();
    assert.equal(await row('B').evaluate(el => el.classList.contains('cur')), true);
    await row('A').press('Enter');
    await log.getByText('History A').waitFor();
    assert.deepEqual(errors, []);
    console.log('ok chat-session-switch');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
