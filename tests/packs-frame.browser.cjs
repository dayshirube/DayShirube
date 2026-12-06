// 本体の外のパックの、枠の中の画面（docs/packs.md）。先に試しのパックを写しておく（入れはしない）:
//   BRIDGE_HOME=<試験用ワークスペース> python3 tools/tasks.py pack add tests/fixtures/hello-pack
// 起動: node tests/packs-frame.browser.cjs <playwright-core> - http://127.0.0.1:<ポート> [画像の置き場]
// 確かめること: 確認の画面から入れる・枠の中から窓口でタスクと保存先は使える・秘密の窓口・通信・本体の画面には触れない
const assert = require('node:assert/strict');
const { chromium } = require(process.argv[2]);
const O = process.argv[4] || 'http://127.0.0.1:8770';
(async () => { const b = await chromium.launch({ args: ['--single-process','--disable-gpu'] }); const p = await b.newPage({ viewport: { width: 1200, height: 900 } }); const errs = [];
 p.on('pageerror', e => { if (!/ViewTransition/.test(e.message)) errs.push(e.message); }); p.setDefaultTimeout(8000);
 await p.goto(O + '/#/packs?tab=installed'); await p.locator('.pk-card').first().waitFor();
 await p.locator('[data-pack="hello-pack"]').click(); await p.locator('dialog.ask-ok[open]').waitFor(); await p.waitForTimeout(400);
 await p.screenshot({ path: (process.argv[5] || require('os').tmpdir()) + '/frame-confirm.png' });
 await p.locator('dialog.ask-ok[open] button[value=ok]').click();
 await p.waitForFunction(() => D.packs.find(x => x.id === 'hello-pack').enabled);
 await p.reload(); await p.locator('#nav a[data-route="hello"]').waitFor({ state: 'attached' });
 assert.equal(await p.evaluate(() => typeof DayShirube), 'undefined', 'the pack SDK is not in the main page');
 await p.goto(O + '/#/hello');
 const fr = p.frameLocator('iframe[data-pack-frame="hello-pack"]');
 await fr.locator('#store').filter({ hasText: /store:/ }).waitFor();
 await p.waitForTimeout(800);
 const got = {}; for (const k of ['h', 'tasks', 'store', 'secret', 'net']) got[k] = await fr.locator('#' + k).textContent();
 console.log(got);
 assert.match(got.tasks, /^tasks:\d+$/); assert.match(got.store, /^store:\d+$/);
 assert.equal(got.secret, 'secret:blocked'); assert.equal(got.net, 'net:blocked'); assert.equal(got.h, 'parent:blocked');
 await p.screenshot({ path: (process.argv[5] || require('os').tmpdir()) + '/frame.png' });
 assert.deepEqual(errs, []); console.log('frame: ok'); await b.close(); })().catch(e => { console.error(e.message); process.exit(1); });
