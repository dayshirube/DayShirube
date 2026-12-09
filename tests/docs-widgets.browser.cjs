// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// 資料でも生成 UI・注記・タスクの札・パスがチャットと同じに出て、HTML に書き出すと札は文字に戻り、画面は明るい配色になる
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 1200 } });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.route(url => url.pathname.endsWith('/data.js'), async route => {
      const res = await route.fetch();
      const body = await res.text() + '\n;(window.TASK_DATA.projects ||= []).push({ id: "T", name: "試験", tasks: [{ id: "TEST-1", title: "リリースの確認", status: "waiting" }] });';
      return route.fulfill({ response: res, body });
    });
    const compare = JSON.stringify({ items: [{ name: '毎週', good: ['戻しやすい'], pick: true }, { name: '月1', bad: ['差分が大きい'] }] });
    const timeline = JSON.stringify({ title: '流れ', items: [{ when: '12/4', title: '署名', state: 'now' }, { when: '12/6', title: '配る' }] });
    const text = ['# リリースの手順', '', '担当は TEST-1 です。', '', '> [!IMPORTANT]', '> 公証の前に版を確かめる。', '',
      '```compare', compare, '```', '', '```timeline', timeline, '```', '', '`stats', JSON.stringify({ items: [{ label: '完了', value: '3' }] }), '`', '',
      '```widget', '<div class="card" id="w">試算 <b id="v">1</b></div><script>document.getElementById("v").textContent=getComputedStyle(document.documentElement).getPropertyValue("--surface").trim()<\/script>', '```', '',
      '設定は `sub/setting.yaml:3` と `/tmp/other/a.md` を見る。'].join('\n');
    await page.route(url => url.pathname === '/api/md', route => route.fulfill({ json: { text, mtime: '2026-12-05 10:00', editable: true } }));
    await page.goto(origin + '/#/docs');
    await page.waitForFunction(() => typeof openDoc === 'function');
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await page.evaluate(() => openDoc('/tmp/plan/release.md'));
    const body = page.locator('.md-body');
    await body.locator('.md-cw .cw-card').first().waitFor();
    assert.equal(await body.locator('.md-cw .cw-card.pick').count(), 1);
    assert.equal(await body.locator('.md-cw .cw-timeline li.now').count(), 1);
    assert.equal(await body.locator('.md-cw .cw-stat').count(), 1, 'バッククォート1つで書いた部品も部品にする');
    assert.equal(await body.locator('.cw-pick').count(), 0, '資料には「これにする」を出さない');
    assert.equal(await body.locator('pre code.language-compare, pre code.language-timeline, pre code.language-widget').count(), 0);
    assert.equal(await body.locator('.mdb-panel.mdb-important').count(), 1);
    assert.equal(await body.locator('.chat-task.st-waiting[data-task="TEST-1"]').count(), 1);
    const paths = body.locator('.chat-path');
    assert.equal(await paths.count(), 2);
    assert.equal(await paths.nth(0).getAttribute('data-doc'), '/tmp/plan/sub/setting.yaml');
    assert.equal(await paths.nth(0).getAttribute('data-doc-line'), '3');
    assert.equal(await paths.nth(1).getAttribute('data-doc'), '/tmp/other/a.md');
    await body.locator('iframe.cw-frame').waitFor();
    const inner = page.frameLocator('.md-body iframe.cw-frame');
    const darkSurface = await inner.locator('#v').textContent();
    // 書き出し: 札は文字に、パスはコードの書式に、画面は明るい配色に。部品の見た目も入る
    const out = await page.evaluate(async () => {
      const b = await docExportBody(drawer.querySelector('.md-body'));
      const page = await docExportPage(b.innerHTML, '/tmp/plan/release.md');
      return { tasks: b.querySelectorAll('.chat-task').length, text: b.textContent, paths: b.querySelectorAll('.chat-path').length, codes: b.querySelectorAll('code').length,
        srcdoc: b.querySelector('iframe.cw-frame')?.getAttribute('srcdoc') || '', css: page.includes('.cw-card') && page.includes('blockquote.mdb-panel') && page.includes('class="mdb-panel mdb-important"'), picks: b.querySelectorAll('.cw-pick').length };
    });
    assert.equal(out.tasks, 0);
    assert.match(out.text, /担当は TEST-1 です/);
    assert.equal(out.paths, 0);
    assert.ok(out.codes >= 2);
    assert.match(out.srcdoc, /--surface:\s*#fcfcfb/);
    assert.match(out.srcdoc, /color-scheme:\s*light/);
    assert.notEqual(darkSurface, '#fcfcfb');
    assert.ok(out.css);
    assert.equal(out.picks, 0);
    assert.deepEqual(errors, []);
    await body.screenshot({ path: require('node:path').join(process.env.SHOT_DIR || require('node:os').tmpdir(), 'docs-widgets-dark.png') });
    console.log('ok docs-widgets');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
