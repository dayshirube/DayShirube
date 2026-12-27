// Server: tests/code-viewer-server.py --git-branch
// The code screen's changes tab: what is not committed, and everything the branch would bring into a pull request.
const assert = require('node:assert/strict');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto((process.argv[4] || 'http://127.0.0.1:8976') + '/#/docs');
    await page.waitForFunction(() => typeof openDoc === 'function');
    await page.evaluate(async () => { await loadDocs(); openDoc(DOCS.list.find(d => d.path.endsWith('/src/network.tf')).path); });
    await page.locator('[data-code-tab="changes"]').click();
    const side = page.locator('.code-side'), rows = side.locator('.code-file');
    const names = () => rows.locator('span:not(.git-st)').evaluateAll(els => els.map(el => el.firstChild.textContent));
    await side.getByText('variables.tf').waitFor();                       // the uncommitted file

    await page.locator('[data-code-span="branch"]').click();
    await side.getByText('main との差分').waitFor();
    assert.deepEqual(await names(), ['dev.tf', 'network.tf', 'outputs.tf']);
    const head = await side.locator('.code-side-h').innerText();
    for (const text of ['main との差分 3件', 'widen-network・コミット 3件', 'main とぶつかるファイル 1件', 'main の新しいコミット 1件が未取り込み']) assert.ok(head.includes(text), head);
    assert.ok(await side.getByText('ほか 1件は、秘密の値が入りうるため出していません').isVisible());   // dev.tfvars
    assert.match(await rows.nth(1).innerText(), /ぶつかる\s*\+1\s*−1/);
    assert.equal(await rows.nth(1).getAttribute('class'), 'code-file on');   // the open file comes first
    const text = () => page.evaluate(() => { const m = CODEV.diff?.getModel(); return m && [m.original.getValue(), m.modified.getValue()]; });
    await page.waitForFunction(() => CODEV.diff?.getModel()?.modified.getValue().includes('/12'));
    assert.ok((await text())[0].includes('10.0.0.0/16'));                 // where it branched off, not the newest main
    await page.locator('.code-host .line-insert').first().waitFor();
    const shot = name => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, name) });
    await shot('branch-light.png');

    await rows.filter({ hasText: 'outputs.tf' }).click();
    await page.waitForFunction(() => CODEV.diff?.getModel()?.modified.getValue().startsWith('output'));
    assert.equal((await text())[0], '');
    assert.equal(await page.locator('.code-bname').textContent(), 'src/outputs.tf');

    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await shot('branch-dark.png');
    await page.setViewportSize({ width: 700, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot('branch-narrow.png');
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.locator('[data-code-span="work"]').click();
    await side.getByText('variables.tf').waitFor();
    assert.equal(await page.locator('[data-code-span="work"]').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(errors.filter(message => !/depends on UNKNOWN service /.test(message)), []);
    console.log('PASS: the whole branch in the code screen');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
