// Bookmarks, history and site data of the right-panel Web (app/js/features/web-library.js).
// Fakes the Mac app's dsWeb handler; /api/web-library is answered in the page. Run with tests/code-viewer-server.py.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.__ds = [];
      window.webkit = { messageHandlers: { dsWeb: { postMessage: m => window.__ds.push(m) } } };
    });
    const lib = { bookmarks: [], history: [] }, posts = [];
    await page.route(url => url.pathname === '/api/web-library', route => {
      const req = route.request();
      if (req.method() === 'POST') {
        const b = req.postDataJSON(); posts.push(b);
        if (b.action === 'bookmark') lib.bookmarks.unshift({ url: b.url, title: b.title, added: '2026-12-12T10:00:00' });
        if (b.action === 'unbookmark') lib.bookmarks = lib.bookmarks.filter(x => x.url !== b.url);
        if (b.action === 'visit') { lib.history = lib.history.filter(x => x.url !== b.url); lib.history.unshift({ url: b.url, title: b.title, at: new Date().toISOString() }); }
        if (b.action === 'clear_history') lib.history = [];
      }
      route.fulfill({ json: lib });
    });
    await page.goto(origin + '/#/chat');
    await page.waitForFunction(() => typeof webLibShow === 'function' && WEB_NATIVE === true);
    await page.locator('[data-chat-panel]').click();

    // Opening a page records it once in the history; the star adds a bookmark
    await page.evaluate(() => chatOpenWeb(new URL('https://example.org/a'), 'A'));
    const view = page.locator('#drawer .chp-view[data-chp="web"]');
    await view.locator('.chat-web-native').waitFor();
    const wid = await view.getAttribute('data-wid');
    await page.evaluate(id => DayShirubeHost.webEvent({ id, url: 'https://example.org/a', title: 'Page A', canBack: false, canForward: false, loading: false }), wid);
    await page.evaluate(id => DayShirubeHost.webEvent({ id, url: 'https://example.org/a', title: 'Page A', canBack: false, canForward: false, loading: false }), wid);
    await page.waitForFunction(() => true);
    await page.waitForTimeout(150);
    assert.equal(posts.filter(p => p.action === 'visit' && p.title === 'Page A').length, 1, 'same visit is posted once');
    const star = view.locator('[data-web-star]');
    assert.equal(await star.getAttribute('aria-pressed'), 'false');
    await star.click();
    await page.waitForFunction(() => document.querySelector('#drawer [data-web-star]')?.getAttribute('aria-pressed') === 'true');
    assert.equal(posts.find(p => p.action === 'bookmark').title, 'Page A');

    // The key button asks the app to fill a saved password; with none saved, a toast offers the Passwords app
    await view.locator('[data-web-pw]').click();
    assert.equal(await page.evaluate(() => window.__ds.filter(m => m.op === 'fillPassword').pop()?.id), wid);
    await page.evaluate(() => DayShirubeHost.webPwNone('example.org'));
    await page.locator('#toast.show .toast-act').click();
    await page.waitForFunction(() => window.__ds.some(m => m.op === 'openPasswords'));
    await page.evaluate(() => { window.__ds = window.__ds.filter(m => m.op !== 'openPasswords'); });

    // New tab: the bookmark shows, and typing finds it (Enter still searches the web)
    await page.locator('#drawer [data-chp-new]').click();
    const home = page.locator('#drawer .chp-view[data-chp="home"]');
    await home.locator('.wl-home [data-wl-open="https://example.org/a"]').waitFor();
    await home.locator('[data-chp-q]').fill('page a');
    await home.locator('.chp-hits [data-wl-open="https://example.org/a"]').waitFor();

    // The library tab: bookmarks, history, site data (only in the app)
    await home.locator('.wl-all').click();
    const libv = page.locator('#drawer .chp-view[data-chp="weblib"]');
    await libv.locator('.wl-row').first().waitFor();
    await libv.locator('[data-wl-tab="history"]').click();
    await libv.locator('.wl-list').getByText('Page A').waitFor();
    await libv.locator('[data-wl-tab="sites"]').click();
    await page.waitForFunction(() => window.__ds.some(m => m.op === 'sites'));
    await page.evaluate(() => DayShirubeHost.webSites([{ host: 'example.org', cookies: true, storage: false, cache: true }, { host: 'news.example', cookies: true }]));
    await libv.locator('[data-wl-forget="example.org"]').waitFor();
    await libv.locator('[data-wl-q]').fill('news');
    assert.equal(await libv.locator('[data-wl-forget]').count(), 1);
    await libv.locator('[data-wl-forget="news.example"]').click();
    await page.locator('dialog.ask-ok button[value="ok"]').click();
    await page.waitForFunction(() => window.__ds.some(m => m.op === 'forgetSites'));
    assert.deepEqual(await page.evaluate(() => window.__ds.find(m => m.op === 'forgetSites').hosts), ['news.example']);
    await libv.locator('[data-wl-q]').fill('');
    await libv.locator('[data-wl-forget-all]').click();
    await page.locator('dialog.ask-ok button[value="ok"]').click();
    await page.waitForFunction(() => window.__ds.some(m => m.op === 'forgetSites' && m.all === true));

    // Passwords (in the app): only sites and user names reach the screen; delete, allow saving again, open Passwords
    assert.equal(await libv.locator('[data-wl-tab]').count(), 4);
    await libv.locator('[data-wl-q]').fill('');
    await libv.locator('[data-wl-tab="passwords"]').click();
    await page.waitForFunction(() => window.__ds.some(m => m.op === 'passwords'));
    await page.evaluate(() => DayShirubeHost.webPasswords({ items: [{ host: 'example.org', account: 'taro@example.com' }, { host: 'news.example', account: '' }], never: ['bank.example'] }));
    await libv.locator('[data-wl-pwdel="example.org"]').waitFor();
    assert.equal(await libv.locator('.wl-list').evaluate(el => el.textContent.includes('taro@example.com')), true);
    await libv.locator('[data-wl-pwdel="example.org"]').click();
    await page.locator('dialog.ask-ok button[value="ok"]').click();
    await page.waitForFunction(() => window.__ds.some(m => m.op === 'forgetPassword'));
    assert.deepEqual(await page.evaluate(() => { const m = window.__ds.find(m => m.op === 'forgetPassword'); return [m.host, m.account]; }), ['example.org', 'taro@example.com']);
    await libv.locator('[data-wl-allow="bank.example"]').click();
    await libv.locator('[data-wl-pwapp]').click();
    assert.deepEqual(await page.evaluate(() => window.__ds.filter(m => ['allowSave', 'openPasswords'].includes(m.op)).map(m => m.op)), ['allowSave', 'openPasswords']);

    // Opening a bookmark makes a Web tab
    await libv.locator('[data-wl-tab="bookmarks"]').click();
    await libv.locator('[data-wl-open="https://example.org/a"]').click();
    await page.waitForFunction(() => window.__ds.filter(m => m.op === 'show').pop()?.url === 'https://example.org/a');
    assert.deepEqual(errors, []);
    console.log('web-library ok');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
