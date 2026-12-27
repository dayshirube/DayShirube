// Run with tests/code-viewer-server.py and the same arguments as chat-sources.browser.cjs.
// Optional 5th argument: directory for screenshots. The public pages are fixtures, so no network is needed.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const shots = process.argv[5];
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(url => url.pathname === '/api/web', route => route.fulfill({ json: {
      url: new URL(route.request().url()).searchParams.get('url'), status: 200, ctype: 'text/html', frame_ok: true,
      html: '<html><head><title>Public page</title></head><body><main><p>Fixture</p></main></body></html>' } }));
    await page.context().route('https://dayshirube.com/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Public fixture</h1>' }));
    let popups = 0;
    page.context().on('page', () => popups++);

    await page.goto(origin + '/#/settings?tab=about');
    const about = page.locator('[data-set-about]');
    await about.waitFor();
    assert.match(await about.locator('.badge').innerText(), /\d+\.\d+\.\d+/);
    assert.equal(await about.locator('[data-set-tab="support"]').count(), 0);   // support has its own tab
    assert.equal(await page.locator('.set-nav [data-set-tab="support"]').count(), 1);
    if (shots) await page.screenshot({ path: shots + '/settings-about.png' });

    assert.equal(await about.locator('a[href="#/start"]').count(), 1);

    // Under the sidebar: the person, not the version. Without a name it falls back to the account label.
    const me = page.locator('#updated .foot-me');
    const paintMe = (name, author) => page.evaluate(([n, a]) => { ME.name = n; D.developer_profile = { author: a, author_icon: 'data:image/png;base64,AAAA' }; renderChrome(); }, [name, author]);
    await paintMe('', '');
    assert.equal((await me.innerText()).trim(), 'アカウント');
    await paintMe('', 'Dev <b>');
    assert.equal(await me.locator('.foot-name').innerText(), 'アカウント');
    assert.equal(await me.locator('.foot-avatar img').count(), 0);
    await paintMe('田中 一郎', 'Dev');
    assert.equal(await me.locator('.foot-name').innerText(), '田中 一郎');
    assert.equal(await me.locator('.foot-avatar').innerText(), '田');
    assert.doesNotMatch(await page.locator('#updated').innerText(), /DayShirube \d/);
    assert.equal(await me.getAttribute('href'), '#/settings?tab=account');

    // In a working copy, an advisory that nobody has read is noted quietly beside the name and on the developer tab,
    // leaves without a reload once it is read, and is red only when it reaches DayShirube.
    await page.evaluate(() => { D.bridge.git = true; DEPS = { counts: { vuln: 2, affected: 0 }, items: [{ name: 'a' }] }; renderChrome(); render(false); });
    await page.locator('#updated .foot-alert .deps-check').waitFor();
    assert.equal((await page.locator('.set-nav [data-set-tab="developer"] .deps-check').innerText()).trim(), '確認待ち 2');
    assert.equal(await page.locator('.deps-bad').count(), 0);
    if (shots) await page.screenshot({ path: shots + '/settings-about-review.png' });
    await page.route(url => url.pathname === '/api/deps', route => route.fulfill({ json: { counts: { vuln: 0, affected: 0 }, items: [] } }));
    await page.evaluate(() => recheckDeps());
    assert.equal(await page.locator('.deps-check, .foot-alert').count(), 0);
    await page.evaluate(() => { DEPS = { counts: { vuln: 2, affected: 1 }, items: [] }; renderChrome(); render(false); });
    assert.match(await page.locator('.set-nav [data-set-tab="developer"] .deps-bad').innerText(), /脆弱性 1/);
    await page.locator('#updated .foot-alert[href="#/settings?tab=developer"]').waitFor();
    await page.locator('.set-nav [data-set-tab="developer"] .deps-bad').waitFor();
    if (shots) await page.screenshot({ path: shots + '/settings-about-me.png' });

    const links = about.locator('a[data-about-page]');
    assert.equal(await links.count(), 3);
    for (let i = 0; i < 3; i++) {
      const href = await links.nth(i).getAttribute('href');
      await links.nth(i).click();
      const frame = page.locator('#drawer.open.center iframe.chat-web-frame');
      await frame.contentFrame().getByRole('heading', { name: 'Public fixture' }).waitFor();
      assert.equal(await frame.getAttribute('src'), href);
      if (shots && i === 1) await page.screenshot({ path: shots + '/settings-about-page.png' });
      await page.locator('#drawer [data-doc-close]').click();
      await page.locator('#drawer:not(.open)').waitFor({ state: 'attached' });
      assert.match(page.url(), /#\/settings\?tab=about$/);
    }
    assert.equal(popups, 0);

    // Read-only links use the viewer. A page requiring a separate window waits for an explicit click.
    await about.evaluate(el => {
      el.insertAdjacentHTML("beforeend", '<a data-read-page href="https://dayshirube.com/test.pdf" target="_blank">PDF</a>');
    });
    await about.locator("[data-read-page]").click();
    await page.locator("#drawer .chat-web-unavailable a[data-chat-web-window]").waitFor();
    assert.equal(popups, 0);
    await page.locator('#drawer [data-doc-close]').click();
    await page.locator('#drawer:not(.open)').waitFor({ state: 'attached' });
    await about.locator('[data-about-licenses]').click();
    await page.locator('#drawer.open .licenses-pre').waitFor();
    await page.keyboard.press('Escape');

    // The update button appears once the Mac app reports its update state.
    assert.equal(await about.locator('[data-app-update-check]').count(), 0);
    await page.evaluate(() => appUpdateState({ phase: 'current' }));
    await about.locator('[data-app-update-check]').waitFor();
    if (shots) await page.screenshot({ path: shots + '/settings-about-update.png' });

    // In the Mac app the page is drawn over the window: it must get a readable area, and go away on close.
    await page.addInitScript(() => { window.posted = []; window.webkit = { messageHandlers: { dsWeb: { postMessage: m => window.posted.push(m) } } }; });
    await page.reload();
    await page.locator('a[data-about-page]').nth(1).click();
    await page.waitForFunction(() => { const m = window.posted.at(-1); return m?.op === 'show' && m.rect.h > 400; });
    await page.locator('#drawer [data-doc-close]').click();
    await page.waitForFunction(() => window.posted.at(-1)?.op === 'hide');

    assert.deepEqual(errors, []);
    console.log('settings-about: ok');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
