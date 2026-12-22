// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// Titles and history lines the app writes into a plan are shown in the display language, and stay Japanese in the saved plan.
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

    // Change history: the lines the server writes, exactly as its source has them
    const from = (file, text) => assert.ok(fs.readFileSync(path.join(__dirname, '../tools', file), 'utf8').includes(text), file + ': ' + text);
    from('plan_draft.py', 'ルールで自動下書きを作成'); from('parts/31_plan_draft.py', '画面で自動の下書きをこのまま確定'); from('parts/31_plan_draft.py', '画面で朝の確認（変更なし）');
    from('parts/36_week_schedule.py', '「今週」で {label} を追加（{start}–{end}）'); from('parts/36_week_schedule.py', '「今週」で {label} を移動（{origin} {source_block[\'start\']} → {destination} {start}）');
    from('parts/06_status.py', '{label}に {task_id} を付けた（作業の記録から）'); from('parts/06_status.py', 'via: str = "画面で"');
    const lines = {
      '08:00 ルールで自動下書きを作成': '08:00 Draft made by rules',
      '08:05 画面で自動の下書きをこのまま確定': '08:05 On screen: accepted the draft as it is',
      '08:06 画面で朝の確認（変更なし）': '08:06 On screen: morning check-in (no changes)',
      [`08:10 画面で「今週」で 💬 ${SMALL} を追加（11:30–12:00）`]: `08:10 This week: added 💬 ${EN[SMALL]} (11:30–12:00)`,
      '08:11 画面で「今週」で 🎯 Report を移動（2026-12-22 09:00 → 2026-12-23 10:00）': '08:11 This week: moved 🎯 Report (2026-12-22 09:00 → 2026-12-23 10:00)',
      '09:00 09:00–10:00「Report」に PROJ-1 を付けた（作業の記録から）': '09:00 Linked PROJ-1 to 09:00–10:00 “Report” from the work log',
      '09:30 画面でEdited “Report”': '09:30 On screen: Edited “Report”',
      '10:00 画面を見て、自分で組み直した': '10:00 画面を見て、自分で組み直した',   // written by a person
    };
    assert.deepEqual(await page.evaluate((list) => list.map(planChange), Object.keys(lines)), Object.values(lines));
    await page.locator('[data-today-view="work"]').click();
    const history = (language) => page.evaluate(([code, list]) => {
      D.daily[iso(new Date())].changes = list; D.ui = { ...D.ui, language: code }; setUiLanguage(code); render(false);
      const all = [...document.querySelectorAll('#view .d-list li')].map((li) => li.textContent);
      return all.filter((text) => /^\d\d:\d\d /.test(text));
    }, [language, Object.keys(lines)]);
    assert.deepEqual(await history('ja'), Object.keys(lines));
    assert.deepEqual(await history('en'), Object.values(lines));

    // Edit form: shown in English, and saving it untouched keeps the Japanese title
    const edit = async (change) => {
      await page.evaluate(() => { editBlock(0); });
      const title = page.locator('.tl-dlg [name="title"]'), before = await title.inputValue();
      if (change) await title.fill(change);
      await page.locator('.tl-dlg button[value="ok"]').click();
      await page.locator('.tl-dlg').waitFor({ state: 'detached' });
      await assert.doesNotReject(async () => { for (let i = 0; i < 100 && !saved.length; i++) await new Promise((done) => setTimeout(done, 20)); assert.ok(saved.length); });
      const sent = saved.pop();
      assert.equal(sent.change, `Edited “${EN[SMALL]}”`);
      return [before, sent.blocks[0].title];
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
