// Run with tests/code-viewer-server.py and the same arguments as chat-sources.browser.cjs.
// Optional 5th argument: directory for screenshots.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const shots = process.argv[5];
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const { docs } = await (await page.request.get(origin + '/api/docs', { headers: { 'X-Focus': '1' } })).json();
    const readme = docs.find(doc => doc.path.endsWith('/documents/README.md')).path;
    const cwd = readme.slice(0, readme.lastIndexOf('/'));
    await page.route(url => url.pathname === '/api/chat', route => {
      if (route.request().method() === 'POST') return route.fulfill({ json: { job: 'panel-job' } });
      if (new URL(route.request().url()).searchParams.has('session')) return route.fulfill({ json: { history: [{ role: 'user', text: 'hello' }] } });
      return route.fulfill({ json: { sessions: [
        { id: 'sess-1', cwd, title: 'Panel test', agent: 'claude', mtime: '2026-12-03T10:00:00' },
        { id: 'sess-2', cwd, title: 'Other conversation', agent: 'claude', mtime: '2026-12-03T10:01:00' },
      ], cli: true } });
    });
    await page.route(url => url.pathname === '/api/code' && url.searchParams.get('action') === 'ai_session', route =>
      route.fulfill({ json: { title: 'Panel test', start: '2026-12-03T10:00:00', end: '2026-12-03T10:05:00', files: [], edits: [] } }));
    await page.addInitScript(cur => localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur }])), 'sess-1');
    await page.goto(origin + '/#/chat');
    await page.waitForFunction(() => typeof chatDocCwd === 'function' && chatDocCwd().endsWith('/documents'));

    const toggle = page.locator('[data-chat-panel]');
    const dock = page.locator('#drawer.dock.open');
    const tabs = dock.locator('.chp-tab');
    await toggle.click();
    await dock.locator('[data-chp-q]').waitFor();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    assert.equal(await tabs.count(), 1);
    assert.match(await tabs.first().innerText(), /新しいタブ/);
    if (shots) await page.screenshot({ path: shots + '/chat-panel-home.png' });

    // Search finds a document in the conversation folder and opens it in the same tab.
    await dock.locator('[data-chp-q]').fill('readme');
    await dock.locator('.chp-hits [data-chat-docpick]').first().click();
    await dock.getByRole('heading', { name: 'Code fixture' }).waitFor();
    assert.equal(await tabs.count(), 1);
    assert.match(await tabs.first().innerText(), /README\.md/);

    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const copyButton = dock.getByRole('button', { name: 'コピー', exact: true });
    const copyMenu = dock.getByRole('menu', { name: 'コピー', exact: true });
    const copyOptions = copyMenu.getByRole('menuitem');
    await copyButton.press('Enter');
    assert.deepEqual(await copyOptions.locator('b').allTextContents(), ['書式付き', 'Markdown']);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await copyMenu.waitFor({ state: 'hidden' });
    assert.equal(await copyButton.evaluate(el => document.activeElement === el), true);
    await page.waitForFunction(async () => (await navigator.clipboard.readText()).startsWith('# Code fixture'));
    await copyButton.click();
    await copyOptions.first().click();
    await copyMenu.waitFor({ state: 'hidden' });
    await page.waitForFunction(async () => (await navigator.clipboard.read()).some(item => item.types.includes('text/html')));
    const copiedHtml = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      return (await item.getType('text/html')).text();
    });
    assert.match(copiedHtml, /<h1[^>]*>Code fixture<\/h1>/);

    const exportButton = dock.getByRole('button', { name: '書き出し', exact: true });
    const exportMenu = dock.getByRole('menu', { name: '書き出し', exact: true });
    assert.equal(await dock.getByRole('menuitem').count(), 0);
    await exportButton.click();
    const formats = exportMenu.getByRole('menuitem');
    assert.deepEqual(await formats.locator('b').allTextContents(), ['HTML', 'PDF', 'Word']);
    await page.keyboard.press('ArrowDown');
    assert.equal(await formats.nth(1).evaluate(el => document.activeElement === el), true);
    await page.keyboard.press('Escape');
    await exportMenu.waitFor({ state: 'hidden' });
    assert.equal(await exportButton.evaluate(el => document.activeElement === el), true);
    await exportButton.press('Enter');
    const download = page.waitForEvent('download');
    await formats.first().click();
    assert.equal((await download).suggestedFilename(), 'README.html');
    await exportMenu.waitFor({ state: 'hidden' });

    // The picker hands PDF and Word to their existing save paths.
    const exports = [];
    let exportReloads = 0;
    await page.route(url => url.pathname === '/api/md', route => {
      if (route.request().method() !== 'POST') {
        if (new URL(route.request().url()).searchParams.get('path') === readme) exportReloads++;
        return route.continue();
      }
      const payload = route.request().postDataJSON();
      exports.push(payload);
      const ext = payload.action === 'word' ? 'docx' : 'pdf';
      return route.fulfill({ json: { path: readme.replace(/\.md$/, '.' + ext), downloads: true } });
    });
    for (const [format, name, extension] of [['pdf', 'PDF', 'pdf'], ['word', 'Word', 'docx']]) {
      await exportButton.click();
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/md') && r.request().method() === 'POST' && r.request().postDataJSON()?.action === format),
        exportMenu.locator(`[data-doc-export="${format}"]`).click(),
      ]);
      await page.getByText(`${name} を「ダウンロード」に保存しました（README.${extension}。資料庫には書きません）`, { exact: true }).waitFor();
      await exportMenu.waitFor({ state: 'hidden' });
    }
    assert.equal(exportReloads, 0, 'exports to Downloads keep the source document open');
    assert.deepEqual(exports.map(({ action, path }) => [action, path]), [['pdf', readme], ['word', readme]]);
    assert.match(exports[0].html, /Markdown remains readable/);
    assert.match(exports[1].data, /^UEsDB/);

    // The placement button is distinct from fullscreen and stays focused when it switches actions.
    const drawer = page.locator('#drawer.open');
    const center = drawer.getByRole('button', { name: '中央に出す', exact: true });
    const side = drawer.getByRole('button', { name: '横に並べる', exact: true });
    await center.locator('svg').waitFor();
    assert.equal((await center.textContent()).trim(), '');
    assert.notEqual(await center.locator('svg').innerHTML(), await drawer.locator('[data-doc-max] svg').innerHTML());
    await center.press('Enter');
    await side.locator('svg').waitFor();
    assert.equal((await side.textContent()).trim(), '');
    assert.equal(await dock.count(), 0);
    assert.equal(await side.evaluate(el => document.activeElement === el), true);
    await side.press('Space');
    await dock.getByRole('heading', { name: 'Code fixture' }).waitFor();
    assert.equal(await center.evaluate(el => document.activeElement === el), true);
    await center.press('Enter');
    await page.keyboard.press('Escape');
    await dock.getByRole('heading', { name: 'Code fixture' }).waitFor();

    // A new tab opens the folder view; folders can be browsed in place.
    await dock.locator('[data-chp-new]').click();
    await dock.locator('[data-chp-open="folder"]').click();
    await dock.locator('.chp-folder [data-chat-docdir="guides"]').click();
    await dock.locator('.chp-folder [data-chat-docdir="guides/reference"]').click();
    await dock.locator('.chp-folder [data-chat-docpick]').filter({ hasText: 'start.md' }).click();
    await dock.getByRole('heading', { name: 'Fixture guide' }).waitFor();
    assert.deepEqual(await tabs.allInnerTexts(), ['README.md', 'フォルダ', 'start.md']);

    // Switching back to the first tab reopens it.
    await tabs.first().locator('[data-chp-tab]').click();
    await dock.getByRole('heading', { name: 'Code fixture' }).waitFor();
    assert.equal(await dock.locator('.chp-tab.on').innerText(), 'README.md');

    // Changes of this conversation.
    await dock.locator('[data-chp-new]').click();
    await dock.locator('[data-chp-open="changes"]').click();
    await dock.locator('.aied-h').waitFor();
    await dock.locator('.aied-t').waitFor();
    assert.equal(await tabs.count(), 4);
    assert.match(await dock.locator('.chp-tab.on').innerText(), /変更/);
    if (shots) await page.screenshot({ path: shots + '/chat-panel-changes.png' });

    // Closing the current tab opens its neighbour; the toggle closes and reopens the panel.
    await dock.locator('.chp-tab.on [data-chp-close]').click({ force: true });
    await dock.getByRole('heading', { name: 'Fixture guide' }).waitFor();
    assert.equal(await tabs.count(), 3);
    await toggle.click();
    await page.locator('#drawer.open').waitFor({ state: 'detached' }).catch(() => {});
    assert.equal(await page.locator('#drawer.open').count(), 0);
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    await toggle.click();
    await dock.getByRole('heading', { name: 'Fixture guide' }).waitFor();
    assert.equal(await tabs.count(), 3);
    if (shots) await page.screenshot({ path: shots + '/chat-panel-doc.png' });

    // Each conversation remembers its own tabs and whether its right panel was open.
    await page.locator('[data-chat-open="sess-2"]').click();
    await drawer.waitFor({ state: 'hidden' });
    await toggle.click();
    await dock.locator('[data-chp-q]').fill('readme');
    await dock.locator('.chp-hits [data-chat-docpick]').first().click();
    await dock.getByRole('heading', { name: 'Code fixture' }).waitFor();
    assert.deepEqual(await tabs.allInnerTexts(), ['README.md']);
    await toggle.click();
    await drawer.waitFor({ state: 'hidden' });
    await page.locator('[data-chat-open="sess-1"]').click();
    await dock.getByRole('heading', { name: 'Fixture guide' }).waitFor();
    assert.deepEqual(await tabs.allInnerTexts(), ['README.md', 'フォルダ', 'start.md']);
    await page.locator('[data-chat-open="sess-2"]').click();
    await drawer.waitFor({ state: 'hidden' });
    await toggle.click();
    await dock.getByRole('heading', { name: 'Code fixture' }).waitFor();
    assert.deepEqual(await tabs.allInnerTexts(), ['README.md']);

    // A second app: a sidebar screen opens in a tab, as in "arrange screens".
    await dock.locator('[data-chp-new]').click();
    const screen = dock.locator('[data-chp-screen]').first();
    const screenName = (await screen.innerText()).trim();
    assert.equal(await dock.locator('[data-chp-screen="chat"]').count(), 0);
    // One button per sidebar item (week / month / long-term are switched inside the screen).
    assert.equal(await dock.locator('.chp-scr').filter({ hasText: '·' }).count(), 0);
    assert.equal(await dock.locator('[data-chp-screen="calendar"]').count(), 1);
    assert.equal(await dock.locator('[data-chp-screen="week"]').count(), 0);
    await screen.click();
    const frame = dock.locator('iframe.chp-screen-frame');
    await frame.waitFor();
    assert.deepEqual(await tabs.allInnerTexts(), ['README.md', screenName]);
    await page.waitForFunction(() => {
      const doc = document.querySelector('#drawer .chp-screen-frame')?.contentDocument;
      return doc?.documentElement?.hasAttribute('data-column-frame') && doc.querySelector('#view')?.children.length > 0;
    });
    const box = await frame.boundingBox();
    assert.ok(box.height > 400, 'the screen fills the right column');
    // The tab already shows the name and ×, so no second title bar.
    assert.equal(await dock.locator('.chp-view[data-chp="screen"] > .mdoc-bar').isVisible(), false);
    const tabBottom = (await dock.locator('.chp-tabs').boundingBox()).y + 46;
    assert.ok(box.y - tabBottom < 4, 'the screen starts right under the tabs');
    if (shots) await page.screenshot({ path: shots + '/chat-panel-screen.png' });
    await tabs.first().locator('[data-chp-tab]').click();
    await dock.getByRole('heading', { name: 'Code fixture' }).waitFor();

    assert.deepEqual(errors, []);
    console.log('Chat panel: home, search, folder, tabs, changes, toggle and conversation isolation passed');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
