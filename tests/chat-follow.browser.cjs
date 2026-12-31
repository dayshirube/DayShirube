// Run with tests/code-viewer-server.py and the same arguments as chat-sources.browser.cjs.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const { docs } = await (await page.request.get(origin + '/api/docs', { headers: { 'X-Focus': '1' } })).json();
    const path = docs.find(doc => doc.path.endsWith('/documents/README.md')).path;
    const cwd = path.slice(0, path.lastIndexOf('/'));
    await page.addInitScript(() => localStorage.setItem('focus-chat-follow', '1'));
    const events = [];
    let next = 0;
    await page.route(url => url.pathname === '/api/chat', route => {
      const query = new URL(route.request().url()).searchParams;
      if (route.request().method() === 'POST') return route.fulfill({ json: { job: 'follow-job' } });
      if (query.has('job')) {
        next = events.length;
        return route.fulfill({ json: { events: events.slice(Number(query.get('since'))), next, done: false } });
      }
      return route.fulfill({ json: { sessions: [], cli: true } });
    });
    await page.goto(origin + '/#/chat');
    const input = page.locator('.chat-input');
    const dock = page.locator('#drawer.dock.open');
    await input.fill('直す');
    await input.press('Enter');
    await page.locator('[data-chat-stop]').waitFor();
    await input.fill('次の質問');

    const edit = { name: 'Edit', path, add: 1, del: 1, hunks: [{ old: '前の文章', new: '新しい文章' }] };
    events.push({ k: 'tool', ...edit, pending: true });
    // The diff itself is only made when its row opens (chat-folds.js), so wait for the row.
    await page.locator('.chat-tool.chat-edit').filter({ hasText: 'Edit' }).waitFor({ state: 'attached' });
    assert.equal(await dock.count(), 0);

    events.push({ k: 'edit', ...edit });
    await dock.locator('.chat-diff .add', { hasText: '新しい文章' }).waitFor();
    assert.match(await dock.locator('.chat-diff .del').innerText(), /前の文章/);
    assert.equal(await input.inputValue(), '次の質問');
    assert.equal(await input.evaluate(el => el === document.activeElement), true);

    // Several commands can finish between two polls. All of them remain available.
    events.push(
      { k: 'tool', name: 'Write', path: cwd + '/Makefile', add: 1, hunks: [{ old: '', new: 'build:\n' }] },
      { k: 'tool', name: 'Edit', path: cwd + '/diagram.drawio' },
    );
    await dock.getByText('行ごとの差分はありません').waitFor();
    await dock.getByText('Makefile', { exact: true }).click();
    await dock.locator('.chat-diff .add', { hasText: 'build:' }).waitFor();
    assert.equal(await dock.locator('details[open] .chat-diff .add').count(), 1);
    await dock.getByText('README.md', { exact: true }).click();
    await dock.locator('.chat-diff .del', { hasText: '前の文章' }).waitFor();
    if (process.argv[5]) await dock.locator('.chat-follow-panel').screenshot({ path: process.argv[5] });

    await page.locator('[data-chat-follow]').click();
    events.push({ k: 'tool', name: 'Write', path: cwd + '/paused.md' });
    for (let i = 0; i < 40 && next < events.length; i++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(next, events.length);
    assert.equal(await dock.getByText('paused.md').count(), 0);
    await page.locator('[data-chat-follow]').click();
    await dock.getByText('paused.md', { exact: true }).waitFor();
    events.push({ k: 'tool', name: 'Delete', path: cwd + '/removed.md' });
    const removed = dock.locator('details').filter({ hasText: 'removed.md' });
    await removed.getByText('削除', { exact: true }).waitFor();
    assert.equal(await removed.locator('[data-doc]').count(), 0);
    await dock.locator('details').filter({ hasText: 'README.md' }).getByRole('button', { name: '本文を開く' }).click();
    await dock.getByRole('heading', { name: 'Code fixture' }).waitFor();
    assert.deepEqual(errors, []);
    console.log('Chat follow: confirmed edits, batch, focus, toggle and deletion passed');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
