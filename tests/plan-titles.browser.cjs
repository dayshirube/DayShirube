// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// Titles the app writes into a plan are shown in the display language, and stay Japanese in the saved plan.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

const SMALL = '細切れ作業（連絡・返信・小さなタスク）', LUNCH = '昼休み';
const EN = { [SMALL]: 'Small tasks (messages, replies, quick jobs)', [LUNCH]: 'Lunch break' };
const JA = new RegExp(`${SMALL}|${LUNCH}`);
const PLAN = [
  { start: '11:30', end: '12:00', title: '💬 ' + SMALL, task: null, action: null },
  { start: '12:00', end: '13:00', title: LUNCH, task: null, action: null },
  { start: '18:30', end: '19:00', title: '💬 ' + SMALL, task: null, action: null },
  { start: '19:00', end: '19:30', title: '資料を直す', task: null, action: null },   // the user's own words are never translated
];

(async () => {
  // The words here are the ones the plan maker writes
  const maker = fs.readFileSync(path.join(__dirname, '../tools/plan_draft.py'), 'utf8');
  for (const title of ['💬 ' + SMALL, LUNCH]) assert.ok(maker.includes(`"${title}"`), title);

  const browser = await launchChromium(['--single-process', '--disable-gpu']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', timezoneId: 'Asia/Tokyo' });
    page.setDefaultTimeout(10000);
    const errors = [], saved = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.setFixedTime(new Date('2026-12-22T11:40:00+09:00'));
    await page.route((url) => url.pathname === '/api/daily', (route) => {
      saved.push(route.request().postDataJSON());
      return route.fulfill({ status: 500, json: { error: 'not saved in this test' } });
    });
    const text = (selector) => page.locator(selector).first().innerText();
    const plan = (language, blocks = PLAN) => page.evaluate(([code, list]) => {
      const day = iso(new Date());
      D.daily = { ...D.daily, [day]: { goals: [], memo: [], blocks: list.map((b) => ({ ...b })) } };
      D.ui = { ...D.ui, language: code }; setUiLanguage(code);
      if (typeof VIEWS === 'object') render(false); else render();
    }, [language, blocks]);

    await page.goto(origin + '/#/today');
    await page.waitForFunction(() => typeof VIEWS === 'object' && typeof D === 'object' && !!D);
    for (const route of ['today', 'week']) {
      await page.evaluate((r) => { location.hash = '#/' + r; }, route);
      await page.waitForFunction((r) => location.hash === '#/' + r, route);
      await plan('ja'); assert.match(await text('#view'), JA, route + ' in Japanese');
      await plan('en');
      const shown = await page.locator('#view').innerHTML();
      assert.doesNotMatch(shown, JA, route + ' in English');
      assert.ok(shown.includes(EN[SMALL]), route); assert.ok(shown.includes('資料を直す'), route);
    }

    // The plan outside work hours, on the same screen
    await page.evaluate(() => { location.hash = '#/today'; });
    await page.locator('[data-today-view="personal"]').click();
    await page.locator('.personal-tl-block').first().waitFor();
    await plan('en');
    const evening = await page.locator('#view').innerHTML();
    assert.doesNotMatch(evening, JA); assert.ok(evening.includes(EN[SMALL]), 'outside work hours');

    // Edit form: shown in English, and saving it untouched keeps the Japanese title
    const edit = async (change) => {
      await page.evaluate(() => { editBlock(0); });
      const title = page.locator('.tl-dlg [name="title"]'), before = await title.inputValue();
      if (change) await title.fill(change);
      await page.locator('.tl-dlg button[value="ok"]').click();
      await page.locator('.tl-dlg').waitFor({ state: 'detached' });
      await assert.doesNotReject(async () => { for (let i = 0; i < 100 && !saved.length; i++) await new Promise((done) => setTimeout(done, 20)); assert.ok(saved.length); });
      return [before, saved.pop().blocks[0].title];
    };
    assert.deepEqual(await edit(), [EN[SMALL], '💬 ' + SMALL]);
    assert.deepEqual(await edit('Reply to mail'), [EN[SMALL], '💬 Reply to mail']);

    // A day without a plan: the lunch break is written the way the plan maker writes it
    const base = await page.evaluate(() => { D.daily = {}; P.lunch = { start: '12:00', end: '13:00' }; return planBlocks().map((b) => b.title); });
    assert.ok(base.includes(LUNCH), base.join());

    // Phone
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + '/m.html');
    await page.waitForFunction(() => typeof mSwitchTab === 'function' && typeof D === 'object' && !!D);
    await page.evaluate(() => mSwitchTab('today'));
    await plan('ja'); assert.match(await text('.m-now'), JA);
    await plan('en');
    assert.equal(await text('.m-now-title'), EN[SMALL]);
    assert.match(await text('.m-now-next'), /Lunch break/);
    const phone = await page.locator('body').innerText();
    assert.doesNotMatch(phone, JA); assert.ok(phone.includes('資料を直す'));
    assert.deepEqual(errors, []);
    console.log('plan-titles: ok');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
