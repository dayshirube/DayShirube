// node tests/mobile-cloud.browser.cjs <playwright-core> - [--webkit] [--public]
// Only --public visits the signed-out Cloud sites. Chat always uses a disposable local PC.
const assert = require('node:assert/strict');
const path = require('node:path');
const playwright = require(process.argv[2]);
const startFixture = require('./mobile-fixture.cjs');
const webkit = process.argv.includes('--webkit');
const engine = webkit ? 'webkit' : 'chromium';

async function checkPublic(page) {
  for (const host of ['app', 'ai']) {
    const origin = 'https://' + host + '.dayshirube.com';
    const response = await page.goto(origin);
    assert.equal(response.status(), 200);
    assert.equal(new URL(page.url()).origin, origin);
    for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 320, height: 568 }]) {
      await page.setViewportSize(size);
      const link = page.locator('a[href^="/auth/login"]').first();
      await link.tap({ trial: true });
      const box = await link.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= size.width + 1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (size.width === 390 && process.env.MOBILE_SHOTS) {
        await page.screenshot({path: path.join(process.env.MOBILE_SHOTS, engine + '-' + host + '.png'), scale: 'css'});
      }
    }
    await page.reload();
    await page.locator('a[href^="/auth/login"]').first().waitFor();
    if (host !== 'ai') continue;
    const asset = async (url, type) => {
      const target = new URL(url, origin);
      assert.equal(target.origin, origin);
      const res = await page.request.get(target.href, {maxRedirects: 0});
      assert.equal(res.status(), 200, target.pathname);
      assert.match(res.headers()['content-type'], type);
      return res;
    };
    const manifest = await asset(await page.locator('link[rel="manifest"]').getAttribute('href'), /json/);
    const data = await manifest.json();
    assert.equal(data.display, 'standalone');
    assert.equal(data.start_url, '/');
    for (const size of [192, 512]) {
      const icon = data.icons.find(i => i.sizes === size + 'x' + size);
      const png = await (await asset(icon.src, /image\/png/)).body();
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [size, size]);
    }
    await asset('/sw.js', /javascript/);
    await asset('/offline.html', /text\/html/);
  }
}

async function checkLocal(page, origin) {
  const messages = [];
  const reply = 'Mobile reply received';
  const json = body => ({json: body});
  await page.addInitScript(() => {
    if (location.protocol !== 'http:' || sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('m-tab', 'chat');
    localStorage.setItem('m-chat', JSON.stringify({sid: 's1', agent: 'claude'}));
  });
  await page.route('**/api/chat', route => {
    if (route.request().method() === 'POST') {
      messages.push(route.request().postDataJSON());
      return route.fulfill(json({job: 'j1'}));
    }
    return route.fulfill(json({agents: [{id: 'claude', label: 'Claude', ok: true, models: [['', 'Default']]}],
      sessions: [{id: 's1', title: 'Test', cwd: '/w'}], running: []}));
  });
  await page.route('**/api/chat?**', route => {
    const q = new URL(route.request().url()).searchParams;
    if (q.get('session') === 's1') {
      const history = messages.length ? [{role:'user', text:messages[0].message}, {role:'assistant', text:reply}] : [];
      return route.fulfill(json({history}));
    }
    if (q.get('job') !== 'j1') return route.fulfill(json({}));
    const events = [{k:'init', session:'s1'}, {k:'delta', text:reply}, {k:'done', ok:true, ms:50}];
    return route.fulfill(json({events:events.slice(Number(q.get('since'))), next:events.length, done:true, session:'s1'}));
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(origin + '/m.html');
  await page.locator('#m-chat-in').fill('Mobile request');
  await page.locator('[data-chat-send]').tap();
  const answer = page.locator('.m-msg.ai', {hasText: reply});
  await answer.first().waitFor();
  assert.equal(messages[0].message, 'Mobile request');
  assert.equal(messages[0].session, 's1');
  await page.reload();
  await answer.first().waitFor();
  assert.equal(await answer.count(), 1);
  assert.equal(messages.length, 1);

  // Exercise the actual touch sequence with animations enabled, even without installed packs.
  await page.locator('.m-tabs [data-tab="more"]').tap();
  await page.locator('[data-edit-tabs]').tap();
  const toggle = page.locator('[data-choice="memo"] [data-toggle-tab]');
  await page.locator('[data-choice="memo"] [data-move]').first().waitFor();
  await toggle.tap();
  await page.locator('[data-choice="memo"] [data-move]').first().waitFor({state:'detached'});
  await page.locator('[data-sheet-close]').tap();
  await page.locator('.m-sheet-bg').waitFor({state:'detached'});

  // No route mocks for tasks. Check the PC's data independently of the mobile cache.
  const title = 'Mobile task round trip';
  await page.locator('.m-tabs [data-tab="tasks"]').tap();
  await page.locator('[data-mobile-task-add]').tap();
  const form = page.locator('[data-mobile-task-form]');
  await form.locator('input[name="title"]').fill(title);
  await form.locator('button[type="submit"]').tap();
  await page.locator('[data-task-open]', {hasText:title}).first().waitFor();
  const response = await page.request.get(origin + '/api/data', {headers: {'X-Focus': '1'}});
  assert.equal(response.status(), 200);
  const {data} = await response.json();
  const tasks = data.projects.flatMap(project => project.tasks || []);
  assert.equal(tasks.filter(task => task.title === title).length, 1);
}

(async () => {
  const browser = webkit ? await playwright.webkit.launch() : await require('./browser-launch.cjs')();
  let fixture;
  try {
    const errors = [];
    const page = await browser.newPage({viewport:{width:390,height:844}, isMobile:true, hasTouch:true, locale:'ja-JP', reducedMotion:'reduce'});
    page.setDefaultTimeout(12000);
    page.on('pageerror', e => errors.push(e.message));
    if (process.argv.includes('--public')) {
      await checkPublic(page);
      await page.setViewportSize({width:390, height:844});
      console.log(engine, 'public entry points and AI PWA assets passed');
    }
    fixture = await startFixture();
    await checkLocal(page, fixture.origin);
    console.log(engine, 'simulated reply, reload, touch navigation and local task sync passed');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await fixture?.close();
  }
})().catch(e => {console.error(e); process.exitCode = 1;});
