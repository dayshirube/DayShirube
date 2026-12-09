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
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    // The fetch endpoint is local-screen only and does not fetch the PC's own network.
    const remote = await page.request.get(origin + '/api/web?url=' + encodeURIComponent('https://example.org/'), { headers: { 'X-Focus': '1', 'X-Bridge-Remote': '1' } });
    assert.equal(remote.status(), 403);
    const local = await (await page.request.get(origin + '/api/web?url=' + encodeURIComponent('http://127.0.0.1:9/x'), { headers: { 'X-Focus': '1' } })).json();
    assert.equal(local.local, true);
    assert.equal(local.html, undefined);

    const { docs } = await (await page.request.get(origin + '/api/docs', { headers: { 'X-Focus': '1' } })).json();
    const readme = docs.find(doc => doc.path.endsWith('/documents/README.md')).path;
    const cwd = readme.slice(0, readme.lastIndexOf('/'));
    await page.route(url => url.pathname === '/api/chat', route => {
      if (new URL(route.request().url()).searchParams.has('session')) return route.fulfill({ json: { history: [{ role: 'user', text: 'hello' }, { role: 'assistant', text: '参考は [この記事](https://example.org/article) です' }] } });
      return route.fulfill({ json: { sessions: [{ id: 'sess-1', cwd, title: 'Web test', agent: 'claude', mtime: '2026-12-03T10:00:00' }], cli: true } });
    });
    const pages = {
      'https://example.org/article': { frame_ok: false, html: '<html><head><title>Reader title</title></head><body><nav>Site menu</nav><article><h2>Hello reader</h2><p>Body text <a href="/next">next page</a></p><script>window.bad = 1</script><img src="/pic.png" onerror="window.bad = 2"></article></body></html>' },
      'https://example.org/next': { frame_ok: true, html: '<html><head><title>Next page</title></head><body><main><p>Embeddable</p></main></body></html>' },
    };
    const fetched = [];
    await page.route(url => url.pathname === '/api/web', route => {
      const sp = new URL(route.request().url()).searchParams, u = sp.get('url');
      if (sp.get('q')) return route.fulfill({ json: { q: sp.get('q'), results: [{ title: 'Search hit', url: 'https://example.org/article', snippet: 'Hit snippet' }] } });
      if (u === 'https://gw.example.org/start') return route.fulfill({ json: { url: 'https://tenant.ciamlogin.com/t/oauth2/v2.0/authorize', status: 200, ctype: 'text/html', frame_ok: false, login: true, html: '<title>Redirecting</title>' } });
      fetched.push(u);
      return pages[u] ? route.fulfill({ json: { url: u, status: 200, ctype: 'text/html', ...pages[u] } }) : route.fulfill({ status: 400, json: { error: 'not found' } });
    });
    await page.context().route('https://example.org/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Framed example</h1>' }));
    await page.context().route('https://**.ciamlogin.com/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Login fixture</h1>' }));
    await page.addInitScript(cur => { if (window === window.top) localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur }])); }, 'sess-1');
    await page.goto(origin + '/#/chat');
    await page.waitForFunction(() => typeof chatDocCwd === 'function' && chatDocCwd().endsWith('/documents'));

    const dock = page.locator('#drawer.dock.open');
    const tabs = dock.locator('.chp-tab');
    await page.locator('[data-chat-panel]').click();

    // A URL without the scheme opens in the panel. Sites that refuse embedding are shown as cleaned-up text.
    await dock.locator('[data-chp-q]').fill('example.org/article');
    await dock.locator('[data-chp-q]').press('Enter');
    const reader = dock.locator('.chp-reader');
    await reader.getByRole('heading', { name: 'Hello reader' }).waitFor();
    assert.equal(await reader.getByText('Site menu').count(), 0);
    assert.equal(await reader.locator('script').count(), 0);
    assert.equal(await page.evaluate(() => window.bad), undefined);
    assert.equal(await reader.locator('img').getAttribute('src'), 'https://example.org/pic.png');
    assert.equal(await dock.locator('iframe').count(), 0);
    assert.deepEqual(await tabs.allInnerTexts(), ['Reader title']);
    if (shots) await page.screenshot({ path: shots + '/chat-web-reader.png' });

    // Links in the text open in the same tab; an embeddable page is shown as the page itself. Back returns.
    await reader.getByRole('link', { name: 'next page' }).click();
    const frame = dock.locator('iframe.chat-web-frame');
    await frame.contentFrame().getByRole('heading', { name: 'Framed example' }).waitFor();
    assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox');
    assert.deepEqual(await tabs.allInnerTexts(), ['Next page']);
    await dock.locator('[data-web-mode="read"]').click();
    await reader.getByText('Embeddable').waitFor();
    await dock.locator('[data-web-back]').click();
    await reader.getByRole('heading', { name: 'Hello reader' }).waitFor();
    assert.equal(await dock.locator('[data-web-fwd]').isDisabled(), false);
    assert.equal(await tabs.count(), 1);

    // The address bar navigates; a search term shows the results in the same tab, and a result opens there too.
    const addr = dock.locator('[data-web-addr] input');
    await addr.fill('https://example.org/next');
    await addr.press('Enter');
    await frame.contentFrame().getByRole('heading', { name: 'Framed example' }).waitFor();
    await addr.fill('xterm 使い方');
    await addr.press('Enter');
    const results = dock.locator('.chp-results');
    await results.getByRole('heading', { name: '「xterm 使い方」の検索結果' }).waitFor();
    await results.getByText('Hit snippet').waitFor();
    await results.getByRole('link', { name: 'Search hit' }).click();
    await reader.getByRole('heading', { name: 'Hello reader' }).waitFor();
    await dock.locator('[data-web-back]').click();
    await results.getByRole('link', { name: 'Search hit' }).waitFor();
    assert.equal(await tabs.count(), 1);

    // A search site's top page becomes a search box; its result URL becomes the list.
    await addr.fill('https://www.google.com/');
    await addr.press('Enter');
    const box = dock.locator('[data-web-search] input');
    await box.fill('xterm 使い方');
    await box.press('Enter');
    await results.getByRole('heading', { name: '「xterm 使い方」の検索結果' }).waitFor();
    await addr.fill('https://www.google.com/search?q=hello');
    await addr.press('Enter');
    await results.getByRole('heading', { name: '「hello」の検索結果' }).waitFor();

    // Sign-in pages refuse embedding: a known login address opens a browser window at once;
    // one reached through a redirect shows a button instead of a blank frame.
    await addr.fill('https://tenant.ciamlogin.com/t/oauth2/v2.0/authorize');
    const [popup] = await Promise.all([page.context().waitForEvent('page'), addr.press('Enter')]);
    assert.match(popup.url(), /ciamlogin\.com/);
    await popup.close();
    await dock.locator('.chat-web-unavailable').waitFor();
    await addr.fill('https://gw.example.org/start');
    await addr.press('Enter');
    await dock.locator('.chat-web-unavailable [data-chat-web-window]').waitFor();
    assert.equal(await dock.locator('iframe').count(), 0);

    // From a new tab: search and "ask the AI" for words that are not a URL.
    await dock.locator('[data-chp-new]').click();
    await dock.locator('[data-chp-q]').fill('円安 影響');
    await dock.locator('[data-chp-search]').waitFor();
    await dock.locator('[data-chp-ask]').click();
    assert.match(await page.locator('.chat-input').inputValue(), /「円安 影響」について Web で調べて/);

    // Web links in AI replies open in the panel too (a modifier key leaves it to the browser).
    await page.locator('.chat-md a', { hasText: 'この記事' }).click();
    await reader.getByRole('heading', { name: 'Hello reader' }).waitFor();
    assert.equal(await dock.locator('.chp-tab.on').innerText(), 'Reader title');
    assert.equal(await tabs.count(), 2);
    assert.deepEqual(errors, []);
    console.log('Chat web: refusal, reader, links, page mode, history, address bar, search, AI request and reply links passed');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
