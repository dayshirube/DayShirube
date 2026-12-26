// Run against tests/code-viewer-server.py using tests/browser-launch.cjs.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const requests = [];
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.pathname === '/api/docs') requests.push(url.searchParams);
    });
    await page.addInitScript(() => localStorage.setItem('focus-docs-layout', 'cards'));
    await page.goto(origin + '/#/docs');

    const work = page.locator('.docs-library-panel').filter({ has: page.getByRole('heading', { name: 'Work fixture' }) });
    const folder = (name) => work.locator('summary').filter({ has: page.locator('.dir-n', { hasText: new RegExp(`^${name}$`) }) });
    await folder('docs').getByText('未読み込み', { exact: true }).waitFor();
    await work.getByRole('button', { name: 'README', exact: true }).waitFor();
    assert.deepEqual(requests.map(q => q.get('view')), ['catalog']);

    let unblock;
    const held = new Promise(resolve => { unblock = resolve; });
    await page.route('**/api/docs?*', async route => {
      const query = new URL(route.request().url()).searchParams;
      if (query.get('dir') === 'docs') await held;
      await route.continue();
    });
    await folder('docs').click();
    await folder('docs').getByText('7件', { exact: true }).waitFor();
    await folder('src').getByText('1件', { exact: true }).waitFor();
    await work.locator('details[open] [data-skel=lines][role=status] .skel-body').waitFor();
    assert.equal(await work.locator('.doc-row').count(), 0);
    unblock();
    await work.getByRole('button', { name: /Fixture note 0/ }).click();
    await page.locator('.drawer.open .md-body').getByRole('heading', { name: 'Fixture note 0', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.drawer.open .mdoc').waitFor({ state: 'hidden' });
    assert.ok(requests.every(q => !q.get('library') || q.get('library').endsWith('/work')));

    await page.locator('#search').fill('Fixture specification', { force: true });
    await page.getByRole('button', { name: /Fixture specification/ }).waitFor();
    assert.ok(requests.every(q => !q.get('library') || q.get('library').endsWith('/work')));
    await page.locator('#search').fill('', { force: true });
    await page.locator('#search').press('Escape');
    await page.mouse.move(400, 230);
    await page.getByRole('button', { name: '更新順', exact: true }).click();
    await work.getByRole('button', { name: '中身を読み込む' }).click();
    const rows = work.locator('.doc-row');
    await page.waitForFunction(() => document.querySelectorAll('[data-docs-panel$="/work"] .doc-row').length === 6);
    await work.getByRole('button', { name: 'もっと見る' }).click();
    const collapse = work.getByRole('button', { name: 'たたむ', exact: true });
    await collapse.locator('svg').waitFor();
    assert.equal(await rows.count(), 11);
    await collapse.click();
    await page.waitForFunction(() => document.querySelectorAll('[data-docs-panel$="/work"] .doc-row').length === 6);

    // 描き直しが割り込んでも、開いたフォルダと選択（フォーカス）が外れない
    await page.getByRole('button', { name: '階層', exact: true }).click();
    const src = folder('src');
    await src.waitFor();
    // toggle が届く前に、開いた直後と閉じた直後をそれぞれ描き直す
    for (const open of [true, false]) {
      await src.evaluate((el, open) => {
        el.parentElement.open = open;
        render(false);
      }, open);
      assert.equal(await src.evaluate(el => el.parentElement.open), open);
    }
    await src.focus();
    const renderWithoutSrc = () => src.evaluate(el => {
      // 読み込み中に選択していた行だけが一時的に消える状況を作る
      const key = el.parentElement.dataset.dkey;
      const original = window.viewHtml;
      window.viewHtml = route => {
        const template = document.createElement('template');
        template.innerHTML = original(route);
        template.content.querySelector(`[data-dkey="${CSS.escape(key)}"]`).remove();
        return template.innerHTML;
      };
      try { render(false); } finally { window.viewHtml = original; }
    });
    await renderWithoutSrc();
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
    await page.evaluate(() => render(false));
    assert.equal(await src.evaluate(el => el === document.activeElement), true);

    // 待っている間に別のフォルダを選んだら、元の行が戻っても選択を奪わない
    await renderWithoutSrc();
    await folder('docs').focus();
    await page.evaluate(() => render(false));
    assert.equal(await folder('docs').evaluate(el => el === document.activeElement), true);
    assert.deepEqual(errors, []);
    console.log('Documents load per library and directory, including search and recent files');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
