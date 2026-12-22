// Reporting a pack (app/js/features/pack-flag.js, docs/pack-safety.md ④). Prepare a workspace with a catalog pack in use:
//   BRIDGE_HOME=<ws> python3 tools/tasks.py pack add tests/fixtures/hello-pack   (then set source / source_catalog in its pack.yaml)
//   BRIDGE_HOME=<ws> python3 tools/tasks.py pack on hello-pack --yes
// Run: node tests/packs-flag.browser.cjs <playwright-core> - [http://127.0.0.1:<port>] [screenshot dir]
// Checks: the "…" menu opens the dialog, the GitHub issue form opens with the pack filled in, "turn off now" stops the pack.
// Setup: pack add tests/fixtures/hello-pack
// Setup: pack on hello-pack --yes
const assert = require('node:assert/strict');
const launchChromium = require("./browser-launch.cjs");
const OUT = process.argv[5] || require('os').tmpdir(), O = process.argv[4] || 'http://127.0.0.1:8770';
const manifest = require('path').join(process.env.BRIDGE_HOME || '', 'packs/hello-pack/pack.yaml'), fs = require('fs');
(async () => {
 // What adding it from the official catalog would have written: only a pack from outside can be reported.
 if (process.env.DAYSHIRUBE_TEST_PIPE === '1' && !/^source_catalog:/m.test(fs.readFileSync(manifest, 'utf8')))
  fs.appendFileSync(manifest, '\nsource: "https://example.com/hello-pack"\nsource_catalog: "https://example.com/catalog.json"\n');
 for (const [name, vp, scheme] of [['pc', {width:1200,height:900}, 'light'], ['dark', {width:1200,height:900}, 'dark'], ['phone', {width:390,height:844}, 'light']]) {
  const b = await launchChromium();
  const ctx = await b.newContext({ viewport: vp, colorScheme: scheme });
  await ctx.route('https://github.com/**', r => r.fulfill({ contentType: 'text/html', body: 'stub' }));
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => { if (!/ViewTransition/.test(e.message)) errs.push(e.message); }); p.setDefaultTimeout(8000);
  await p.goto(O + '/#/packs?tab=installed'); await p.locator('.pk-card, .pk-row').first().waitFor();
  const card = p.locator('.pk-manage-menu').filter({ has: p.locator('[data-pk-flag="hello-pack"]') });
  await card.locator('summary').click();
  await p.locator('[data-pk-flag="hello-pack"]').click();
  await p.locator('dialog.pk-flag[open]').waitFor(); await p.waitForTimeout(300);
  await p.screenshot({ path: `${OUT}/flag-${name}.png` });
  assert.equal(await p.locator('dialog.pk-flag input[name=stop]').count(), name === 'pc' ? 1 : 0); if (name !== 'pc') { await b.close(); assert.deepEqual(errs, []); continue; }
  await p.locator('dialog.pk-flag input[value="不適切な内容"]').check();
  await p.locator('dialog.pk-flag textarea').fill('画面に乱暴な言葉が出る');
  const [pop] = await Promise.all([ctx.waitForEvent('page'), p.locator('dialog.pk-flag button[value=send]').click()]);
  await pop.waitForLoadState(); const u = new URL(pop.url());
  console.log(decodeURIComponent(u.search));
  assert.equal(u.searchParams.get('pack'), 'hello-pack'); assert.equal(u.searchParams.get('kind'), '不適切な内容');
  assert.equal(u.searchParams.get('template'), 'report.yml'); assert.match(u.searchParams.get('source'), /^一覧 https:/);
  await p.waitForFunction(() => typeof D !== 'undefined' && D.packs.find(x => x.id === 'hello-pack') && !D.packs.find(x => x.id === 'hello-pack').enabled);
  assert.deepEqual(errs, []); console.log('flag ok'); await b.close();
 }
})().catch(e => { console.error(e.message); process.exit(1); });
