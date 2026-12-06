// 自分の拡張（extensions/）をパックの画面で外す・入れる（docs/packs.md）。試験用ワークスペースに extensions/chat-proofread があること
// 起動: node tests/packs-ext.browser.cjs <playwright-core> - http://127.0.0.1:<ポート>
const assert = require('node:assert/strict');
const { chromium } = require(process.argv[2]);
const O = process.argv[4] || 'http://127.0.0.1:8770';
(async () => { const b = await chromium.launch({ args: ['--single-process','--disable-gpu'] }); const p = await b.newPage({ viewport: { width: 1200, height: 1100 } }); const errs = [];
 p.on('pageerror', e => { if (!/ViewTransition/.test(e.message)) errs.push(e.message); }); p.setDefaultTimeout(10000);
 const loaded = () => p.evaluate(() => [...document.querySelectorAll('link[href*="/ext/"],script[src*="/ext/"]')].map(x => (x.href || x.src).split('/ext/')[1].split('/')[0]));
 await p.goto(O + '/#/packs?tab=installed'); await p.locator('[data-pack-ext="chat-proofread"]').waitFor(); await p.waitForTimeout(1500);
 console.log('loaded before', await loaded());
 await p.locator('[data-pack-ext="chat-proofread"]').scrollIntoViewIfNeeded(); await p.screenshot({ path: require('os').tmpdir() + '/ext.png' });
 await p.locator('[data-pack-ext="chat-proofread"]').click(); await p.waitForFunction(() => !D.pack_extensions.find(x => x.id === 'chat-proofread').enabled);
 await p.reload(); await p.locator('[data-pack-ext="chat-proofread"]').waitFor(); await p.waitForTimeout(1500);
 const after = await loaded(); console.log('loaded after off', after);
 assert.ok(!after.includes('chat-proofread'), 'the switched-off extension is not loaded');
 const st = await p.evaluate(async () => (await fetch('/api/ext/chat-proofread/x', { headers: { 'X-Focus': '1' } })).status); console.log('api status', st);
 assert.notEqual(st, 200, 'its api.py is refused');
 await p.locator('[data-pack-ext="chat-proofread"]').click(); await p.waitForFunction(() => D.pack_extensions.find(x => x.id === 'chat-proofread').enabled);
 await p.reload(); await p.waitForTimeout(1500); console.log('loaded after on', await loaded());
 assert.deepEqual(errs, []); console.log('ext: ok'); await b.close(); })().catch(e => { console.error(e.message); process.exit(1); });
