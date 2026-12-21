// Speakers in a transcript (app/js/features/recorder-speakers.js), without the real models.
// With the fixture server: node tests/memo-speakers.browser.cjs <playwright-core> [chromium|-] [URL] [screenshot]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  const errors = [], asked = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  let state = { ready: false, can_prepare: true, size_mb: 65, prep: {} }, polls = 0, sound = 0, fail = false;
  const turns = [[0, 3.9, 1], [4.1, 8, 2], [8.1, 8.3, 1], [20, 24, 2]];
  await page.route('**/api/voice/speakers', async (route) => {
    const { action } = route.request().postDataJSON(); asked.push(action);
    if (action === 'prepare') state = { ...state, prep: { running: true, done: 30, total: 60 } };
    else if (action === 'status' && state.prep.running) state = { ready: true, can_prepare: true, size_mb: 65, prep: { running: false, step: 'done' } };
    else if (action === 'open') return route.fulfill({ json: { job: 'j1' } });
    else if (action === 'find') return route.fulfill(fail ? { status: 400, json: { error: 'broken' } } : { json: { state: 'finding' } });
    else if (action === 'poll') return route.fulfill({ json: ++polls < 2 ? { state: 'finding' } : { state: 'done', turns } });
    await route.fulfill({ json: state });
  });
  await page.route('**/api/voice/speakers/sound*', async (route) => { sound += route.request().postDataBuffer().length; await route.fulfill({ json: { seconds: 1 } }); });
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => typeof spkReady === 'function' && typeof rectRead === 'function' && UI_MESSAGES_EN['話者{0}']);

  // The download is offered once; saying no goes on without names
  let ready = page.evaluate(() => spkReady());
  await page.locator('dialog.ask-ok').waitFor();
  assert.match(await page.locator('dialog.ask-ok').textContent(), /65\s*MB/);
  if (process.argv[5]) await page.screenshot({ path: process.argv[5] });
  await page.keyboard.press('Escape');
  assert.equal(await ready, false);
  assert.equal(await page.evaluate(() => spkReady()), false);
  assert.ok(!asked.includes('prepare'));
  await page.evaluate(() => { SPK.asked = false; });
  ready = page.evaluate(() => spkReady());
  await page.locator('dialog.ask-ok button', { hasText: /分ける|Tell apart/ }).click();
  assert.equal(await ready, true);

  // 30 seconds in two parts: one talk with two voices, then one more
  const run = () => page.evaluate(async () => {
    const R = RECT_RATE, all = new Float32Array(R * 30);
    for (const [a, b] of [[0.2, 8], [20, 24]]) for (let i = a * R; i < b * R; i++) all[i] = 0.2 * Math.sin(i / 8);
    rectPart = async (id, part) => ({ pcm: all.slice(part * R * 15, (part + 1) * R * 15), last: part === 1 });
    const heard = []; rectHear = async (pcm) => { heard.push(+(pcm.length / R).toFixed(1)); return `text ${heard.length}`; };
    Object.assign(RECT, { stop: false, note: '' });
    const r = { id: 'rec1', duration_ms: 30000 }, found = await spkTurns(r);
    return { lines: await rectRead(r, undefined, found), heard, found };
  });
  const named = await run();
  assert.equal(sound, 30 * 16000 * 2);
  assert.deepEqual(named.lines.map((x) => x.replace(/\(#.*?\)/, '')), ['[0:00] **話者1** text 1', '[0:04] **話者2** text 2', '[0:20] text 3']);
  assert.ok(Math.abs(named.heard[0] - 4) < 0.3 && Math.abs(named.heard[1] - 4) < 0.6, JSON.stringify(named.heard));
  assert.equal(asked.at(-1), 'close');

  // A failure, or a single voice, leaves a plain transcript
  turns.splice(0, turns.length, [0, 8, 1]); polls = 0;
  assert.ok((await run()).lines.every((x) => !x.includes('**')));
  fail = true;
  const plain = await run();
  assert.equal(plain.found, null); assert.equal(plain.lines.length, 2);
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('Speakers: one-time offer, setup, sound in order, lines cut at a change of voice, fallback.');
})().catch((e) => { console.error(e); process.exit(1); });
