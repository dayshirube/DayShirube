// Run with code-viewer-server.py. Another conversation must not take over the one being written.
// Optional last argument: path prefix for screenshots.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');
const origin = process.argv[4] || 'http://127.0.0.1:8976';
const sessions = ['A', 'B'].map(id => ({ id, title: 'Session ' + id, cwd: '/example/Workspace', agent: 'claude' }));
const DRAFT = 'Half written';

// The single-process test Chromium on macOS exits when a second page opens, so each page gets its own browser.
async function openPage(viewport, storage, running = []) {
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
  page.setDefaultTimeout(5000);
  page.finish = () => browser.close();
  page.errors = [];
  page.on('pageerror', error => page.errors.push(error.message));
  await page.addInitScript(items => {
    for (const [key, value] of Object.entries(items)) localStorage.setItem(key, JSON.stringify(value));
  }, storage);
  await page.route(url => url.pathname === '/api/chat', route => {
    const query = new URL(route.request().url()).searchParams;
    if (route.request().method() === 'POST') return route.fulfill({ json: { job: 'sent' } });
    if (query.has('job')) return route.fulfill({ json: { events: [], next: 0, done: false } });
    return route.fulfill({ json: query.has('session')
      ? { history: [{ role: 'assistant', text: 'History ' + query.get('session') }] }
      : { sessions, running, cli: true, agents: [{ id: 'claude', label: 'Claude Code', ok: true, models: [], modes: [] }] } });
  });
  await page.goto(origin + '/#/chat');
  await page.waitForFunction(() => CH.restored);
  return page;
}

async function noticeStaysClear(viewport) {
  const page = await openPage(viewport, { 'focus-chat-panes': [{ cur: null }] });
  const input = page.locator('.chat-input'), toast = page.locator('#toast.show');
  const assertClear = async () => {
    const box = await page.locator('.chat-box').boundingBox(), notice = await toast.boundingBox();
    assert.ok(notice.y >= 0 && notice.y + notice.height <= box.y, `notice overlaps the composer at ${viewport.width}px`);
  };
  await input.fill(DRAFT);
  await page.evaluate(() => {
    CH.runs.job = { job: 'job', sid: 'B', agent: 'claude', since: 0, msgs: [], started: Date.now() };
    chatApply(CH.runs.job, { events: [{ k: 'done', ok: true, ms: 1000 }], done: true, next: 1 });
  });
  await toast.waitFor();
  await page.waitForTimeout(400);
  await assertClear();
  await toast.locator('span').click();
  assert.equal(await page.evaluate(() => CH.cur), null);
  await input.fill((DRAFT + '\n').repeat(8));
  await page.waitForTimeout(400);
  await assertClear();
  if (process.argv[5]) await page.screenshot({ path: `${process.argv[5]}-${viewport.width}.png` });
  await input.fill(DRAFT);
  await toast.getByRole('button', { name: '開く' }).click();
  await page.waitForFunction(() => CH.cur === 'B');
  assert.equal(await page.evaluate(() => CH.drafts.__new), DRAFT);
  assert.deepEqual(page.errors, []);
  await page.finish();
}

async function sentWindowIsRemembered() {
  const page = await openPage({ width: 1280, height: 900 }, { 'focus-chat-panes': [{ cur: null }] });
  await page.locator('.chat-input').fill('Start this');
  await page.locator('[data-chat-send]').click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('focus-chat-panes'))[0].job === 'sent');
  await page.evaluate(() => chatNewConversation());
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('focus-chat-panes'))[0].job), undefined);
  await page.finish();
}

async function afterReload(storage) {
  const page = await openPage({ width: 1280, height: 900 }, storage, [{ job: 'live', session: 'B', agent: 'claude' }]);
  const state = await page.evaluate(() => ({ cur: CH.cur, draft: CH.draft }));
  assert.deepEqual(page.errors, []);
  await page.finish();
  return state;
}

(async () => {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 900, height: 800 }]) await noticeStaysClear(viewport);
  await sentWindowIsRemembered();
  const drafts = { __new: DRAFT }, kept = { cur: null, draft: DRAFT };
  assert.deepEqual(await afterReload({ 'focus-chat-panes': [{ cur: null }], 'focus-chat-drafts': drafts }), kept);
  assert.deepEqual(await afterReload({ 'focus-chat-drafts': drafts }), kept);
  assert.equal((await afterReload({ 'focus-chat-panes': [{ cur: null }] })).cur, null);
  assert.equal((await afterReload({ 'focus-chat-panes': [{ cur: null, job: 'live' }] })).cur, 'B');
  assert.equal((await afterReload({})).cur, 'B');
  console.log('ok chat-notice-steady');
})().catch(error => { console.error(error); process.exit(1); });
