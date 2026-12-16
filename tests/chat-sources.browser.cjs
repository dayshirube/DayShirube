// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const response = await page.request.get(origin + '/api/docs', { headers: { 'X-Focus': '1' } });
    assert.ok(response.ok());
    const { docs } = await response.json();
    const readme = docs.find(doc => doc.path.endsWith('/documents/README.md')).path;
    const cwd = readme.slice(0, readme.lastIndexOf('/'));
    const sid = 'source-fixture';
    await page.addInitScript(sid => {
      if (window !== window.top) return;
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: sid, agent: 'codex' }]));
    }, sid);
    await page.context().route('https://example.test/**', route => route.fulfill({
      contentType: 'text/html',
      headers: route.request().url().endsWith('/blocked') ? { 'X-Frame-Options': 'DENY' } : {},
      body: '<h1>Web source fixture</h1>',
    }));
    await page.context().route('https://trademark.justia.com/fixture', route => route.fulfill({
      contentType: 'text/html',
      headers: { 'X-Frame-Options': 'SAMEORIGIN' },
      body: '<h1>Justia fixture</h1>',
    }));
    const etaxUrl = 'https://www.e-tax.nta.go.jp/manual/index.html';
    const pdfUrl = 'https://example.test/guide.PDF?edition=2#page=3';
    await page.context().route(etaxUrl, route => route.fulfill({
      contentType: 'text/html',
      headers: { 'X-Frame-Options': 'SAMEORIGIN' },
      body: '<h1>Manual fixture</h1>',
    }));
    await page.route(url => url.pathname === '/api/chat', route => {
      const query = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: query.has('session') ? { history: [{
        role: 'assistant',
        text: `[はじめの資料](<${readme}>) [相対の資料](./guides/reference/start.md) [フォルダ](${cwd}/guides/) [画面内](/#/chat)\n\n[出典：README](${readme}:2) [出典：ガイド](./guides/reference/start.md#fixture-guide) [出典：Web](https://example.test/) [出典：制限付き](https://example.test/blocked) [出典：Justia](https://trademark.justia.com/fixture) [出典：e-Tax](${etaxUrl}) [出典：外部PDF](${pdfUrl})`,
      }] } : {
        sessions: [{ id: sid, cwd, agent: 'codex', title: '資料の出典' }],
        agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', '既定']], modes: [['auto', 'おまかせ']] }],
        cli: true,
      } });
    });

    await page.goto(origin + '/#/chat');
    const source = page.getByRole('button', { name: '出典：README' });
    const guide = page.getByRole('button', { name: '出典：ガイド' });
    const dock = page.locator('#drawer.dock.open');
    const input = page.locator('.chat-input');
    await source.waitFor();
    await input.fill('読みながら質問する');
    await source.press('Enter');
    await dock.getByRole('heading', { name: 'Code fixture' }).waitFor();
    assert.equal(await page.locator('#backdrop.open').count(), 0);
    assert.equal(page.url(), origin + '/#/chat');
    assert.equal(await input.inputValue(), '読みながら質問する');
    const inputBounds = await input.boundingBox();
    assert.ok(inputBounds.x + inputBounds.width < (await dock.boundingBox()).x);

    await guide.click();
    await dock.locator('#fixture-guide').waitFor();
    await input.fill('資料を開いたまま続ける');
    await dock.locator('[data-doc-close]').click();
    await dock.waitFor({ state: 'hidden' });
    assert.equal(await input.inputValue(), '資料を開いたまま続ける');
    assert.equal(await page.getByRole('link', { name: '出典：Web' }).getAttribute('target'), '_blank');

    const webSource = page.getByRole('button', { name: '出典：Webを右で開く' });
    await webSource.press('Enter');
    const frame = dock.locator('iframe');
    await frame.contentFrame().getByRole('heading', { name: 'Web source fixture' }).waitFor();
    assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox');
    assert.equal(await frame.getAttribute('referrerpolicy'), 'no-referrer');
    assert.equal(await page.locator('#backdrop.open').count(), 0);
    await input.fill('Web を読みながら質問する');

    const blockedResponse = page.waitForResponse('https://example.test/blocked');
    await page.getByRole('button', { name: '出典：制限付きを右で開く' }).click();
    assert.equal((await blockedResponse).headers()['x-frame-options'], 'DENY');
    const fallback = dock.getByRole('link', { name: '別タブで開く' });
    assert.equal(await fallback.getAttribute('href'), 'https://example.test/blocked');
    const [tab] = await Promise.all([page.waitForEvent('popup'), fallback.click()]);
    await tab.getByRole('heading', { name: 'Web source fixture' }).waitFor();
    await tab.close();
    const windowLink = dock.getByRole('link', { name: '右の別ウィンドウで開く' });
    const [blockedWindow] = await Promise.all([page.context().waitForEvent('page'), windowLink.click()]);
    await blockedWindow.getByRole('heading', { name: 'Web source fixture' }).waitFor();
    assert.equal(await blockedWindow.evaluate(() => window.opener === null), true);
    await blockedWindow.close();

    // Inspect the destination and the top-level navigation independently of PDF viewer availability.
    for (const [name, url, heading] of [
      ['Justia', 'https://trademark.justia.com/fixture', 'Justia fixture'],
      ['e-Tax', etaxUrl, 'Manual fixture'],
      ['外部PDF', pdfUrl, 'Web source fixture'],
    ]) {
      const [opened] = await Promise.all([
        page.context().waitForEvent('page', { timeout: 10000 }),
        page.getByRole('button', { name: `出典：${name}を右で開く` }).click(),
      ]);
      assert.equal(await dock.locator('iframe').count(), 0, name);
      await opened.getByRole('heading', { name: heading }).waitFor();
      assert.equal(opened.url(), url);
      assert.equal(await opened.evaluate(() => window.opener === null), true);
      await dock.getByRole('heading', { name: '出典：' + name }).waitFor();
      await opened.close();
    }
    await dock.locator('[data-doc-close]').click();
    await page.locator('#drawer iframe').waitFor({ state: 'detached' });
    assert.equal(page.url(), origin + '/#/chat');
    assert.equal(await input.inputValue(), 'Web を読みながら質問する');

    // Links without the citation label must also stay inside the app instead of replacing it with an error page.
    await page.getByRole('button', { name: 'はじめの資料' }).click();
    await dock.getByRole('heading', { name: 'Code fixture' }).waitFor();
    await page.getByRole('button', { name: '相対の資料' }).click();
    await dock.locator('#fixture-guide').waitFor();
    await dock.locator('[data-doc-close]').click();
    await dock.waitFor({ state: 'hidden' });
    assert.equal(await page.getByRole('button', { name: 'フォルダ', exact: true }).getAttribute('data-copy'), cwd + '/guides/');
    assert.equal(await page.getByRole('link', { name: '画面内' }).getAttribute('href'), '/#/chat');
    assert.equal(page.url(), origin + '/#/chat');

    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await webSource.isVisible(), false);
    await source.click();
    const modal = page.locator('#drawer.center.open:not(.dock)');
    await modal.getByRole('heading', { name: 'Code fixture' }).waitFor();
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'hidden' });
    assert.equal(page.url(), origin + '/#/chat');
    assert.equal(await input.inputValue(), 'Web を読みながら質問する');

    // An address that does not exist offers a way back to the same conversation.
    const missing = await page.evaluate(() => new Promise(resolve => {
      addEventListener('pagehide', () => resolve(true), { once: true });
      location.href = '/missing/' + encodeURIComponent('資料.md');
    })).catch(() => true);
    assert.ok(missing);
    await page.getByRole('link', { name: 'DayShirube に戻る' }).click();
    await source.waitFor();
    assert.equal(page.url(), origin + '/#/chat');
    assert.deepEqual(errors, []);
    console.log('PASS: local links and Web citations dock alongside chat, a failed address leads back, restricted pages can open in a separate window, and drafts are preserved');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
