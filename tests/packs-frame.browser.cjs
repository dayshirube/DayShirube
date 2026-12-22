// 本体の外のパックの、枠の中の画面（docs/packs.md）。先に試しのパックを写しておく（入れはしない）:
//   BRIDGE_HOME=<試験用ワークスペース> python3 tools/tasks.py pack add tests/fixtures/hello-pack
// 起動: node tests/packs-frame.browser.cjs <playwright-core> - http://127.0.0.1:<ポート> [画像の置き場]
// 確かめること: 確認の画面から入れる・枠の中から窓口でタスクと保存先は使える・秘密の窓口・通信・本体の画面には触れない
// Setup: pack add tests/fixtures/hello-pack
const assert = require('node:assert/strict');
const launchChromium = require("./browser-launch.cjs");
const O = process.argv[4] || 'http://127.0.0.1:8770';
(async () => { const b = await launchChromium(); const p = await b.newPage({ viewport: { width: 1200, height: 900 } }); const errs = [];
 p.on('pageerror', e => { if (!/ViewTransition/.test(e.message)) errs.push(e.message); }); p.setDefaultTimeout(8000);
 await p.goto(O + '/#/packs?tab=installed'); await p.locator('.pk-card').first().waitFor();
 await p.locator('[data-pack="hello-pack"]').click(); await p.locator('dialog[open]').waitFor(); await p.waitForTimeout(400);
 await p.screenshot({ path: (process.argv[5] || require('os').tmpdir()) + '/frame-confirm.png' });
 await p.locator('dialog[open] button[value=ok]').click();
 await p.waitForFunction(() => typeof D !== "undefined" && D.packs?.find(x => x.id === "hello-pack")?.enabled);
 await p.reload(); await p.locator('#nav').waitFor({ state: 'attached' });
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
 // A frame that leaves its page is stopped before the next page can use the broker (app/js/core/pack-frame.js packFrameStop)
 const outside = [];
 await p.route('http://outside.test/**', r => { outside.push(r.request().url()); return r.fulfill({ contentType: 'text/html',
   body: '<script>parent.postMessage({dayshirube:1,id:"x1",method:"tasks.list"},"*");addEventListener("message",e=>{if(e.data&&e.data.re==="x1")parent.postMessage({dayshirube:1,id:"x2",method:"ui.toast",args:{text:"leaked:"+JSON.stringify(e.data.value).length}},"*")})</script>' }); });
 await p.frames().find(f => f.url().includes('/pack-frame/hello-pack/')).evaluate(() => { location.href = 'http://outside.test/?d=1'; }).catch(() => {});
 await p.locator('.pk-frame-stopped').waitFor();
 await p.waitForTimeout(800);
 assert.equal(await p.locator('iframe[data-pack-frame="hello-pack"]').count(), 0, 'the frame is removed');
 assert.equal(await p.locator('text=/leaked:/').count(), 0, 'the outside page got no answer from the broker');
 console.log({ outside: outside.length });
 await p.screenshot({ path: (process.argv[5] || require('os').tmpdir()) + '/frame-stopped.png' });
 await p.goto(O + '/#/today'); await p.goto(O + '/#/hello');
 await fr.locator('#store').filter({ hasText: /store:/ }).waitFor();   // opening the screen again brings it back
 assert.deepEqual(errs, []); console.log('frame: ok'); await b.close(); })().catch(e => { console.error(e.message); process.exit(1); });
