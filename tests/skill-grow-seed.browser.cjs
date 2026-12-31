// 「スキルを育てる」に新しいスキルの案が出て、採用・見送りが送られる（tools/skill_seed.py）。
// Run with tests/code-viewer-server.py and the same arguments as chat-sources.browser.cjs. Optional 5th argument: directory for screenshots.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const shots = process.argv[5];
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const seed = { name: 'deploy-dev', scope: 'user', available: true, notes: [], proposal: null,
      seed: { id: 'a'.repeat(32), summary: '開発環境への配備をまとめた手順', examples: ['dev に配備して', '3ファイルをコミットして dev に配備して'],
        skill: '---\nname: deploy-dev\ndescription: 配備のとき\n---\n\n# 手順\n', at: '2026-12-09T10:00:00' } };
    const sent = [];
    await page.route(url => url.pathname === '/api/skill-grow', route => {
      if (route.request().method() === 'POST') {
        sent.push(route.request().postDataJSON());
        return route.fulfill({ json: { done: 'ok', skills: [], auto: [] } });
      }
      return route.fulfill({ json: { skills: [seed], auto: [] } });
    });
    await page.goto(origin + '/#/claude');
    await page.waitForFunction(() => typeof openSkillGrow === 'function');
    await page.evaluate(() => openSkillGrow());
    const card = page.locator('[data-sg-seed]');
    await card.waitFor();
    const text = await card.innerText();
    assert.match(text, /新しいスキルの案/);
    assert.match(text, /3ファイルをコミットして dev に配備して/);
    if (shots) await page.screenshot({ path: shots + '/skill-grow-seed.png' });
    await card.locator('[data-sg-seed-action="seed_adopt"]').click();
    await page.waitForFunction(() => !document.querySelector('[data-sg-seed]'));
    assert.deepEqual(sent, [{ action: 'seed_adopt', id: 'a'.repeat(32) }]);
    assert.match(await page.locator('[data-sg-panel] .ds-empty-line').innerText(), /気づきを記録/);

    // A pack's skill names its pack; a draft older than the skill offers a rebuild, not adoption.
    const row = { name: 'trend', scope: 'pack:trend-watch', available: true, copied: false, notes: [{ text: '出典の日付も確かめる' }],
      proposal: { id: 'b'.repeat(32), summary: '確認を追加', diff: '--- \n+++ \n+確認', at: '2026-12-10T10:00:00', stale: true } };
    const paint = data => page.evaluate(value => { SKILL_GROW.rows = [value]; paintSkillGrow(); }, data);
    await paint(row);
    const grown = page.locator('[data-sg-name="trend"]');
    assert.match(await grown.innerText(), /パック: trend-watch[\s\S]*作り直してください/);
    assert.equal(await grown.locator('[data-sg-action="adopt"]').count(), 0);
    if (shots) await page.screenshot({ path: shots + '/skill-grow-stale.png' });
    await paint({ ...row, copied: true, proposal: { ...row.proposal, stale: false } });
    assert.match(await grown.innerText(), /自分用のコピー/);
    assert.equal(await grown.locator('[data-sg-action="adopt"]').count(), 1);
    // A topic only sends its own server-issued id. Failed trials cannot be accepted.
    const item = { id: "first", notes: ["one"], theme: "Scope", summary: "<img>", kind: "review", diff: row.proposal.diff };
    const grouped = { ...row, notes: [{ id: "one", text: "First" }, { id: "two", text: "Second" }],
      topics: [item, { ...item, id: "second", notes: ["two"], held: true }],
      proposal: { ...row.proposal, diff: "", notes: ["one","two"], stale: false } };
    await paint(grouped);
    assert.equal(await grown.locator("article img").count(), 0);
    assert.equal(await grown.locator(".sg-theme").count(), 1);
    assert.equal(await grown.locator('[data-sg-action="adopt"]').count(), 0);
    assert.equal(await grown.locator('[data-sg-action="resume"]').count(), 1);
    await grown.locator('[data-sg-action="verify"]').click();
    await page.waitForFunction(() => !SKILL_GROW.busy);
    assert.deepEqual(sent.at(-1), { action:"verify", name:"trend", scope:row.scope, id:"first" });
    item.trial = { passed:false, baseline:0, before:2, after:2 };
    await paint(grouped);
    assert.equal(await grown.locator('[data-sg-action="adopt"]').count(), 0);
    item.trial = { passed:true, baseline:0, before:2, after:3 };
    await paint(grouped);
    await grown.locator('[data-sg-action="adopt"]').click();
    await page.waitForFunction(() => !SKILL_GROW.busy);
    assert.deepEqual(sent.at(-1), { action:"adopt", name:"trend", scope:row.scope, id:"first" });
    assert.deepEqual(errors, []);
    console.log('skill-grow-seed: ok');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
