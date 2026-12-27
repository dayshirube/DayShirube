// Mac アプリの窓（WKWebView の dsWeb）を偽装して、右パネルの Web がアプリへ送る知らせを確かめる。
// Run with tests/code-viewer-server.py and the same arguments as chat-web.browser.cjs.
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
    // The panel requires an available agent. Wait for chat initialization so
    // the test cannot pass by clicking a transient panel during startup.
    await page.route(url => url.pathname === '/api/chat', route =>
      route.fulfill({ json: { sessions: [], cli: true } }));
    const api = [];
    await page.route(url => url.pathname === '/api/web', route => { api.push(route.request().url()); route.fulfill({ status: 500, json: { error: 'unused' } }); });
    await page.goto(origin + '/#/chat');
    await page.waitForFunction(() => typeof chatOpenWeb === 'function' && WEB_NATIVE === true);
    await page.waitForFunction(() => CH.restored && CH.cli);
    await page.locator('[data-chat-panel]').click();

    // 外のサイト（ログインの画面・検索も）は、サーバーを通さずアプリが重ねる。右パネルには場所だけ置く
    await page.evaluate(() => chatOpenWeb(new URL('https://login.microsoftonline.com/x/oauth2/authorize'), 'login'));
    const view = page.locator('#drawer .chp-view[data-chp="web"]');
    await view.locator('.chat-web-native').waitFor();
    assert.equal(await view.locator('.chat-web-unavailable').count(), 0);
    assert.equal(await view.locator('.chp-web-mode').count(), 0);
    await page.waitForFunction(() => window.__ds.some(m => m.op === 'show'));
    // A permission card with no room beside the panel: the page ends above it instead of covering it.
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend',
      '<div id="approvalTray"><div style="position:fixed;right:20px;top:600px;width:380px;height:200px"></div></div>'));
    await page.waitForFunction(() => { const r = window.__ds.filter(m => m.op === 'show').pop().rect; return r.y + r.h === 592; });
    await page.evaluate(() => document.getElementById('approvalTray').remove());
    await page.waitForFunction(() => { const r = window.__ds.filter(m => m.op === 'show').pop().rect; return r.y + r.h > 800; });
    // Notices stay in the room beside the page, which draws above HTML
    await page.evaluate(() => { toast('A reply arrived: ' + 'a long conversation title '.repeat(8));
      srvUpShow('<div class="srv-head"><span class="srv-text">Waiting to switch to the new version after the chats end</span><button class="btn">Switch now</button></div>', 'k'); });
    await page.waitForFunction(() => ['#toast', '.srv-update'].every(s => { const el = document.querySelector(s), r = el?.getBoundingClientRect();
      return r?.height > 20 && r.left >= 0 && r.right <= window.__ds.filter(m => m.op === 'show').pop().rect.x && el.getAnimations().every(a => a.playState !== 'running'); }));
    const beside = await page.evaluate(() => ({ page: window.__ds.filter(m => m.op === 'show').pop().rect.x,
      boxes: ['#toast', '.srv-update'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.right, r.height]; }) }));
    for (const [left, right, height] of beside.boxes) assert.ok(left >= 0 && right <= beside.page && height > 20, JSON.stringify(beside));
    // Without room beside the page, the page ends above the toast
    await page.setViewportSize({ width: 700, height: 900 });
    await page.waitForFunction(() => { const r = window.__ds.filter(m => m.op === 'show').pop()?.rect, t = document.getElementById('toast').getBoundingClientRect(); return r && (r.y + r.h <= t.top || r.x >= t.right); });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => { toastHide(); srvUpHide(); });
    await page.waitForFunction(() => { const r = window.__ds.filter(m => m.op === 'show').pop().rect; return r.x > 500 && r.y + r.h > 800; });
    // The docked panel slides by layout, so a stalled compositor cannot leave it painted off screen
    assert.equal(await page.evaluate(() => getComputedStyle(drawer).transitionProperty), 'right');
    const show = await page.evaluate(() => window.__ds.filter(m => m.op === 'show').pop());
    assert.equal(show.url, 'https://login.microsoftonline.com/x/oauth2/authorize');
    assert.equal(await page.evaluate(() => window.__ds.find(m => m.op === 'show').nav), true);   // the first one asks the app to load
    const drawerBox = await page.evaluate(() => { const r = document.getElementById('drawer').getBoundingClientRect(); return [r.left, r.right, r.bottom]; });
    assert.ok(Math.abs(show.rect.x - (drawerBox[0] + 1)) < 1.5 && Math.abs(show.rect.x + show.rect.w - (drawerBox[1] - 1)) < 1.5, 'rect fills the drawer width');
    assert.ok(show.rect.h > 100 && show.rect.y > 20);
    assert.ok((await page.evaluate(() => window.__ds.filter(m => m.op === 'sync').pop())).ids.length >= 1);
    assert.equal(api.length, 0, 'no /api/web in the app');

    // アプリからの知らせ: ページの中で移った・題・戻れる → 画面に反映。同じアドレスは読み直さない
    const wid = await view.getAttribute('data-wid');
    await page.evaluate(id => DayShirubeHost.webEvent({ id, url: 'https://example.org/next', title: 'Next page', canBack: true, canForward: false, loading: false }), wid);
    assert.equal(await view.locator('[data-web-addr] input').inputValue(), 'https://example.org/next');
    assert.equal(await view.locator('[data-web-back]').isDisabled(), false);
    assert.equal(await view.locator('[data-web-fwd]').isDisabled(), true);
    await page.locator('#drawer .chp-tab.on').getByText('Next page').waitFor();
    await page.waitForTimeout(200);
    assert.equal((await page.evaluate(() => window.__ds.filter(m => m.op === 'show').pop())).nav, false);

    // 戻る・読み込み直すはアプリへ（画面の履歴は使わない）
    await view.locator('[data-web-back]').click();
    await view.locator('[data-web-reload]').click();
    const ops = await page.evaluate(() => window.__ds.filter(m => ['back', 'reload'].includes(m.op)).map(m => m.op));
    assert.deepEqual(ops, ['back', 'reload']);

    // アドレス欄から別のアドレスへ → 読み直す（nav）。検索の言葉は Google
    await view.locator('[data-web-addr] input').fill('example.com/a');
    await view.locator('[data-web-addr] input').press('Enter');
    await page.waitForFunction(() => window.__ds.filter(m => m.op === 'show').pop()?.url === 'https://example.com/a');
    // A subsequent layout-only update can already have nav:false.
    assert.equal(await page.evaluate(() => window.__ds.find(m => m.op === 'show' && m.url === 'https://example.com/a').nav), true);
    await view.locator('[data-web-addr] input').fill('日本語 検索');
    await view.locator('[data-web-addr] input').press('Enter');
    await page.waitForFunction(() => /^https:\/\/www\.google\.com\/search\?hl=ja&q=/.test(window.__ds.filter(m => m.op === 'show').pop()?.url || ''));

    // "Give to AI": ask the app to read the page, then the text lands in the chat input as a draft
    await view.locator('[data-web-ai]').click();
    assert.equal(await page.evaluate(() => window.__ds.filter(m => m.op === 'extract').pop()?.id), await view.getAttribute('data-wid'));
    await page.evaluate(() => DayShirubeHost.webExtract({ title: 'T', url: 'https://example.org/x', selection: '', text: 'Body text' }));
    const draft = await page.evaluate(() => (document.querySelector('.chat-main.on .chat-input') || document.querySelector('.chat-input')).value);
    assert.equal(draft.split('\n').find(line => line.startsWith('https:')), 'https://example.org/x');
    assert.ok(draft.includes('Body text'));
    // A link that opens a new window becomes a new tab
    const before = await page.locator('#drawer .chp-tab').count();
    await page.evaluate(() => DayShirubeHost.webOpen('https://example.org/new'));
    await page.waitForFunction(n => document.querySelectorAll('#drawer .chp-tab').length === n + 1, before);
    await page.waitForFunction(() => window.__ds.filter(m => m.op === 'show').pop()?.url === 'https://example.org/new');
    await page.evaluate(() => DayShirubeHost.webOpen('javascript:alert(1)'));
    assert.equal(await page.locator('#drawer .chp-tab').count(), before + 1);

    // Find in page: the menu calls webFind; typing searches, Enter goes on, Shift+Enter goes back, Esc closes and clears
    await page.evaluate(() => DayShirubeHost.webFind());
    const find = view.locator('[data-web-find] input');
    await find.waitFor();
    assert.equal(await view.locator('[data-web-addr]').isVisible(), false);
    await find.fill('abc');
    await find.press('Enter');
    await find.press('Shift+Enter');
    const finds = await page.evaluate(() => window.__ds.filter(m => m.op === 'find').map(m => [m.q, !!m.back]));
    assert.deepEqual(finds.slice(-3), [['abc', false], ['abc', false], ['abc', true]]);
    await page.evaluate(id => DayShirubeHost.webFound({ id, found: false }), await view.getAttribute('data-wid'));
    await view.locator('[data-web-found]').getByText('Not found').or(view.locator('[data-web-found]').getByText('見つかりません')).waitFor();
    await find.press('Escape');
    assert.equal(await view.locator('[data-web-find]').isHidden(), true);
    assert.deepEqual(await page.evaluate(() => { const m = window.__ds.filter(x => x.op === 'find').pop(); return [m.q]; }), ['']);
    // Cmd+L focuses the address bar
    await page.evaluate(() => DayShirubeHost.webFocusAddr());
    assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-web-addr]') !== null), true);
    // Loading shows a progress line on the bar
    const wid2 = await view.getAttribute('data-wid');
    await page.evaluate(id => DayShirubeHost.webEvent({ id, url: 'https://example.org/new', title: 'N', canBack: false, canForward: false, loading: true }), wid2);
    assert.equal(await view.evaluate(el => el.classList.contains('web-loading')), true);
    await page.evaluate(id => DayShirubeHost.webEvent({ id, url: 'https://example.org/new', title: 'N', canBack: false, canForward: false, loading: false }), wid2);
    assert.equal(await view.evaluate(el => el.classList.contains('web-loading')), false);

    // Clip to a memo: the app reads the page (mode memo), the selection is saved as a quote with its source
    const saved = [];
    await page.route(url => url.pathname === '/api/memo', route => { saved.push(route.request().postDataJSON()); route.fulfill({ json: { memo: { id: 'm1', meta: {} }, memos: [] } }); });
    await view.locator('[data-web-clip]').click();
    assert.equal(await page.evaluate(() => window.__ds.filter(m => m.op === 'extract').pop()?.mode), 'memo');
    await page.evaluate(() => DayShirubeHost.webExtract({ title: 'Clip T', url: 'https://example.org/c', selection: 'line one\nline two', text: 'x' }, 'memo'));
    await page.waitForFunction(() => document.querySelector('#toast.show'));
    assert.equal(saved.length, 1);
    assert.equal(saved[0].action, 'save');
    const source = saved[0].text.split('\n')[2].split(': ').slice(1).join(': ');
    assert.equal(source, '[https://example.org/c](https://example.org/c)');
    assert.ok(saved[0].text.includes('> line one\n> line two'));
    // Tab favicon replaces the globe once the app reports the icon address
    const wid3 = await view.getAttribute('data-wid');
    await page.evaluate(id => DayShirubeHost.webEvent({ id, url: 'https://example.org/new', title: 'N', canBack: false, canForward: false, loading: false, icon: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC' }), wid3);
    try { await page.waitForFunction(id => document.querySelector(`#drawer .chp-tab > button[data-chp-tab="web:${id}"] img.chp-ico`), wid3); } catch (e) { console.log('DBG', wid3, await page.evaluate(() => document.querySelector('.chp-tabs')?.innerHTML.slice(0, 900))); throw e; }

    // The draft already typed is kept when the page is given to the AI
    await page.evaluate(() => { const b = document.querySelector('.chat-main.on .chat-input') || document.querySelector('.chat-input'); b.value = 'my note'; });
    await page.evaluate(() => DayShirubeHost.webExtract({ title: 'T', url: 'https://example.org/y', selection: '', text: 'More body' }));
    const kept = await page.evaluate(() => (document.querySelector('.chat-main.on .chat-input') || document.querySelector('.chat-input')).value);
    assert.ok(kept.startsWith('my note') && kept.includes('More body'));
    // The bar is not pushed down (the overlay starts right under it)
    assert.equal(await page.evaluate(() => Math.round(document.querySelector('.chp-webbar').getBoundingClientRect().top - document.querySelector('.chp-tabs').getBoundingClientRect().bottom)), 0);
    // The bar's tooltips go above the buttons (the app's view covers the area below)
    await view.locator('[data-web-clip]').hover();
    await page.waitForFunction(() => document.getElementById('tooltip').classList.contains('show'));
    assert.ok(await page.evaluate(() => document.getElementById('tooltip').getBoundingClientRect().bottom <= document.querySelector('.chp-webbar').getBoundingClientRect().top + 24));
    await page.mouse.move(5, 5);

    // Closing hides the overlay
    await view.locator('[data-doc-close]').click();
    await page.waitForFunction(() => window.__ds.filter(m => m.op === 'hide' || m.op === 'sync').length > 0 && window.__ds.slice(-3).some(m => m.op === 'hide'));
    assert.deepEqual(errors, []);
    console.log('chat-web-native ok');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
