// Run with tests/code-viewer-server.py. The list of libraries in Settings > Developer: what is open, set aside, and not checked.
// Optional 5th argument: directory for pictures. Optional 6th: a file with the output of `tools/deps.py check --json`.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');
const origin = process.argv[4] || 'http://127.0.0.1:8976', shots = process.argv[5];
const advisory = (n, extra = {}) => ({ id: `GHSA-${n}`, severity: 'HIGH', summary: `<b>bug ${n}</b>`, fixed: '3.0.0', ...extra });
const sample = { checked_at: new Date().toISOString(), errors: [], counts: { vuln: 1, unknown: 1, ok: 1 }, items: [
  { name: 'fine', version: '1.0.0', status: 'ok', vulns: [], reviewed: [advisory(9, { reason: 'Only in <i>template()</i>.', auto: true })], unchecked: ['inner-a', 'inner-b'] },
  { name: 'NSIS', version: '3.12.0', status: 'unknown', vulns: null, reviewed: [], how: 'x' },
  { name: 'editor', version: '3.2.2', status: 'vuln', reviewed: [], vulns: [1, 2, 3, 4, 5].map((n) => advisory(n, { part: 'dompurify', part_version: '2.3.3' })) }] };

(async () => {
  const real = process.argv[6] && JSON.parse(require('node:fs').readFileSync(process.argv[6], 'utf8'));
  for (const [name, width, scheme, data] of [['wide', 1280, 'light', sample], ['narrow', 480, 'dark', sample], ...(real ? [['real', 1280, 'light', real]] : [])]) {
    const browser = await launchChromium();
    const page = await browser.newPage({ viewport: { width, height: 1000 }, colorScheme: scheme, reducedMotion: 'reduce', locale: 'ja-JP' });
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.route((url) => url.pathname === '/api/deps', (route) => route.fulfill({ json: data }));
    await page.goto(`${origin}/#/settings?tab=developer`);
    await page.evaluate(async () => { D.bridge = { ...D.bridge, git: true }; await loadDeps(); refreshDeveloperViews(); });
    const list = page.locator('.deps-sec'); await list.locator('.dev-row').first().waitFor();
    if (name !== 'real') {
      const rows = list.locator('.dev-row');
      assert.deepEqual(await rows.locator('strong').allTextContents(), ['editor', 'NSIS', 'fine']);
      assert.equal(await rows.nth(1).locator('.dev-status').textContent(), '未確認');
      assert.equal(await rows.nth(0).locator('.dev-status.wait').textContent(), '確認待ち');
      assert.equal(await page.evaluate(() => { const old = DEPS; DEPS = { items: [{ name: 'x', version: '1', status: 'vuln', vulns: [{ id: 'A', summary: '', affected: true }] }] }; const html = depsSection(); DEPS = old; return new DOMParser().parseFromString(html, 'text/html').querySelector('.dev-status.bad')?.textContent; }), '脆弱性あり');
      assert.equal(await rows.nth(0).locator('b').count(), 0, 'advisory text is escaped');
      assert.match(await rows.nth(0).textContent(), /中の dompurify 2\.3\.3: GHSA-1/);
      assert.equal(await rows.nth(0).locator('small:visible').count(), 3);
      await rows.nth(0).locator('summary').click();
      assert.equal(await rows.nth(0).locator('small:visible').count(), 5);
      await rows.nth(2).locator('summary').click();
      assert.match(await rows.nth(2).locator('small:visible').first().textContent(), /GHSA-9.*Only in <i>template\(\)<\/i>\..*AI が自動で確認/);
      assert.match(await rows.nth(2).textContent(), /読んで対応不要と確かめた告知 1 件.*中の部品で未確認: inner-a、inner-b/s);
    }
    if (name === 'wide') {   // the server sends Japanese names and steps; the screen translates them
      const shipped = { checked_at: sample.checked_at, errors: [], counts: { unknown: 1 }, items: [{ name: 'Node.js', label: 'Node.js（Mac・Windows の配布版）', version: '1.0.0', status: 'unknown', vulns: null,
        reviewed: [], unchecked: ['npm の中の部品', 'libffi'], held: [{ version: '1.0.1', reason: '待ち', age: 2, days_left: 5, note: '出てから2日（7日たってから上げる）' }], how: 'tools/windows_app.py の版とハッシュを差し替える' }] };
      const text = (language) => page.evaluate(([data, code]) => { DEPS = data; setUiLanguage(code); const html = depsSection(); setUiLanguage('ja'); return new DOMParser().parseFromString(html, 'text/html').querySelector('.dev-list').textContent; }, [shipped, language]);
      assert.match(await text('ja'), /1\.0\.1: 出てから2日（7日たってから上げる）/);
      const english = await text('en');
      assert.doesNotMatch(english, /[ぁ-んァ-ヶ一-龥]/);
      assert.match(english, /Node\.js \(Mac and Windows releases\)[\s\S]*parts inside npm, libffi[\s\S]*Released 2 days ago \(updated after 7 days\)/);
    }
    assert.ok(await list.evaluate((el) => el.scrollWidth <= el.clientWidth), 'no sideways overflow');
    if (shots) await list.screenshot({ path: `${shots}/deps-list-${name}.png` });
    assert.deepEqual(errors, []);
    await browser.close();
  }
  console.log('ok deps-list');
})().catch((e) => { console.error(e); process.exit(1); });
