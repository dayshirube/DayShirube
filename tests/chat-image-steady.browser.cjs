// Pictures in a chat must keep their height while a reply streams, finishes and the screen repaints.
// WebKit empties a recreated <img> until its file arrives again; Chromium reuses the loaded copy, so the height alone
// does not show the problem here. The test therefore also checks that the same elements stay in the log.
// Usage: node tests/chat-image-steady.browser.cjs <playwright-core module> [chromium executable or -] [url]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

const svg = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#68c"/></svg>`;

async function check(origin, mobile) {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage(mobile
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' }
      : { viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const session = { id: 'pictures', title: 'Pictures', cwd: '/example', agent: 'claude' };
    const history = [
      ...Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `Earlier message ${i}` })),
      { role: 'assistant', text: 'Earlier picture\n\n![earlier](./earlier.png)\n\n```csv\na,b\n1,2\n```\n\nafter' },
      { role: 'user', text: 'Show me a picture' },
    ];
    await page.addInitScript(() => {
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: 'pictures', agent: 'claude' }]));
      localStorage.setItem('m-tab', 'chat');
      localStorage.setItem('m-chat', JSON.stringify({ sid: 'pictures', agent: 'claude' }));
    });
    await page.route(url => url.pathname === '/api/chat', route => route.fulfill({
      json: new URL(route.request().url()).searchParams.has('session')
        ? { history } : { sessions: [session], running: [], cli: true },
    }));
    if (mobile) {
      const data = { ui: { language: 'ja' }, projects: [] };
      await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = ' + JSON.stringify(data) }));
      await page.route('**/api/data', route => route.fulfill({ json: { data } }));
    }
    await page.route('**/api/raw?**', async route => {
      await new Promise(resolve => setTimeout(resolve, 150));
      await route.fulfill({ contentType: 'image/svg+xml', headers: { 'Cache-Control': 'no-store' }, body: svg(800, 500) });
    });
    await page.goto(origin + (mobile ? '/m.html' : '/#/chat'), { waitUntil: 'domcontentloaded' });
    const selector = mobile ? '#m-chat-log' : '.chat-log';
    // Lazy pictures load only near the visible area; the list may repaint meanwhile, so keep scrolling to the newest one.
    const loaded = count => page.waitForFunction(([sel, n]) => {
      const imgs = [...document.querySelectorAll(sel + ' img[src*="api/raw"]')];
      imgs.at(-1)?.scrollIntoView({ block: 'center' });
      return imgs.length === n && imgs.every(img => img.complete && img.naturalWidth);
    }, [selector, count]);
    await page.locator(selector).getByText('Earlier picture').waitFor();
    await loaded(1);
    if (!mobile) await page.locator(`${selector} .cpv-table`).waitFor();

    // Append a live reply that contains a picture, the same way the poller does.
    await page.evaluate(mobile => {
      const msgs = mobile ? M.msgs : CH.panes[0].msgs;
      msgs.push({ role: 'assistant', live: true, text: 'Here it is\n\n![new](./new.png)\n\n' });
      if (mobile) paintLog();
      else { CH.runs.job = { job: 'job', sid: 'pictures', msgs, started: Date.now(), phase: 'write', noStream: true }; chatPaintLog(0); chatScroll(0); }
    }, mobile);
    await loaded(2);

    const result = await page.evaluate(async ({ selector, mobile }) => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const lows = [], log = () => document.querySelector(selector);
      const heights = () => [...log().querySelectorAll('img[src*="api/raw"]')].map(img => Math.round(img.getBoundingClientRect().height));
      const before = heights();
      const pictures = [...log().querySelectorAll('img[src*="api/raw"]')], replaced = [];
      const step = async (name, run) => {
        run();
        const now = [...log().querySelectorAll('img[src*="api/raw"]')];
        if (now.length !== pictures.length || now.some((img, i) => img !== pictures[i])) replaced.push(name);
        if (!mobile && !log().querySelector('.cpv-table')) replaced.push(name + ': code preview');
        for (let i = 0; i < 4; i++) { lows.push([name, ...heights()]); await frame(); }
      };
      const msgs = mobile ? M.msgs : CH.panes[0].msgs, live = msgs.at(-1);
      const paint = () => mobile ? paintLog() : chatPaintLog(0);
      for (const word of ['A ', 'short ', 'caption.']) await step('stream', () => { live.text += word; paint(); });
      await step('rows change', () => { msgs.push({ role: 'tool', name: 'Read', text: 'file' }); paint(); });
      await step('finish', () => { delete live.live; if (!mobile) delete CH.runs.job; paint(); });
      await step('screen repaint', () => render(false));
      return { before, lows, replaced };
    }, { selector, mobile });
    assert.equal(result.before.length, 2);
    assert.ok(result.before.every(height => height > 100), `pictures are visible: ${result.before}`);
    const collapsed = result.lows.filter(([, ...now]) => now.some((height, i) => height !== result.before[i]) || now.length !== 2);
    assert.deepEqual(collapsed, [], `${mobile ? 'mobile' : 'desktop'}: pictures must not change height (expected ${result.before})`);
    assert.deepEqual(result.replaced, [], `${mobile ? 'mobile' : 'desktop'}: repaints must keep the loaded pictures`);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

(async () => {
  const origin = process.argv[4] || 'http://127.0.0.1:8976';
  const failures = [];
  for (const mobile of [false, true]) await check(origin, mobile).catch(error => failures.push(error));
  if (failures.length) { failures.forEach(error => console.error(error.stack)); process.exitCode = 1; return; }
  console.log('Chat pictures keep their height while replies stream and repaint.');
})();
