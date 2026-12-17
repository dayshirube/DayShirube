// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const sid = 'code-copy-fixture';
    const line = '+ ' + '変更内容の続きを横にスクロールして確認します。'.repeat(12) + '行末';
    const shell = ['cd /tmp/demo &&', '  ./check.sh --dry-run'];
    await page.addInitScript(id => {
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: id, agent: 'codex' }]));
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async text => { window.copiedText = text; },
          write: async items => { const blob = await items[0].getType('image/png'); window.copiedImage = { type: blob.type, size: blob.size }; },
        },
      });
    }, sid);
    await page.route(url => url.pathname === '/api/chat', route => {
      const query = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: query.has('session') ? { history: [
        { role: 'user', text: '変更内容を見せて' },
        { role: 'assistant', text: [
          '変更内容', '```diff', line, '```', '',
          '```csv', '名前,値', '例,1', '```', '',
          '```mermaid', 'flowchart LR', '  A[開始] --> B[完了]', '```', '',
          '> ```sh', ...shell.map(line => `> ${line}`), '> ```', '',
          '> 引用文の1行目  ', '> 引用文の2行目', '',
          '> コマンドの説明', '>', '> ```sh', '> ./check.sh', '> ```',
        ].join('\n') },
      ] } : {
        sessions: [{ id: sid, cwd: '/tmp', agent: 'codex', title: 'コピーの確認' }],
        agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', '既定']], modes: [['auto', 'おまかせ']] }], cli: true,
      } });
    });
    await page.goto(origin + '/#/chat');
    const block = page.locator('.chat-md .cpv').filter({ has: page.locator('code.language-diff') });
    const pre = block.locator('pre');
    const copy = block.locator('button[data-copy]');
    await copy.waitFor();
    const start = await copy.boundingBox();
    const frame = await block.boundingBox();
    assert.ok(Math.abs(frame.x + frame.width - start.x - start.width) < 15);
    assert.ok(start.y + start.height <= (await pre.boundingBox()).y);
    assert.ok(await pre.evaluate(el => { el.scrollLeft = el.scrollWidth; return el.scrollLeft > 0; }));
    assert.equal((await copy.boundingBox()).x, start.x);
    await copy.click();
    assert.equal(await page.evaluate(() => window.copiedText), line);

    const csv = page.locator('.chat-md .cpv').filter({ has: page.locator('code.language-csv') });
    await csv.locator('[data-cpv-tab="code"]').click();
    assert.ok(await csv.locator('pre').isVisible());
    await csv.locator('[data-cpv-tab="preview"]').click();
    assert.ok(await csv.locator('.cpv-table').isVisible());

    const mm = page.locator('.chat-md .cpv').filter({ has: page.locator('code.language-mermaid') });
    await mm.locator('.cpv-mm svg').waitFor();
    await mm.locator('[data-cpv-img]').click();
    await page.waitForFunction(() => window.copiedImage);
    const img = await page.evaluate(() => window.copiedImage);
    assert.equal(img.type, 'image/png'); assert.ok(img.size > 500);
    await mm.locator('button[data-copy]').click();
    assert.equal(await page.evaluate(() => window.copiedText), 'flowchart LR\n  A[開始] --> B[完了]');

    const shellQuote = page.locator('.chat-md blockquote').filter({ hasText: shell[0] });
    await shellQuote.locator('.cpv button[data-copy]').waitFor();
    await shellQuote.hover();
    assert.equal(await shellQuote.locator('..').locator(':scope > .chat-quote-copy').count(), 0);
    await shellQuote.locator('.cpv button[data-copy]').click();
    assert.equal(await page.evaluate(() => window.copiedText), shell.join('\n'));

    const textQuote = page.locator('.chat-quote').filter({ hasText: '引用文の1行目' });
    const quoteCopy = textQuote.locator('.chat-quote-copy');
    await page.mouse.move(0, 0);
    await page.waitForFunction(el => getComputedStyle(el).opacity === '0', await quoteCopy.elementHandle());
    await textQuote.hover();
    await page.waitForFunction(el => getComputedStyle(el).opacity === '1', await quoteCopy.elementHandle());
    assert.equal((await quoteCopy.textContent()).trim(), '');
    // The icon sits on the corner: the text keeps the full width and is never covered.
    const layout = await textQuote.evaluate(el => {
      const box = el.getBoundingClientRect(), body = el.querySelector('blockquote').getBoundingClientRect();
      const text = el.querySelector('p').getBoundingClientRect(), icon = el.querySelector('.chat-quote-copy').getBoundingClientRect();
      return { unused: box.right - body.right, gap: icon.left - text.right };
    });
    assert.ok(layout.unused < 1 && layout.gap >= 0, JSON.stringify(layout));
    await textQuote.getByRole('button', { name: '引用をコピー' }).click();
    assert.equal(await page.evaluate(() => window.copiedText), '引用文の1行目  \n引用文の2行目');

    const mixedQuote = page.locator('.chat-quote').filter({ hasText: 'コマンドの説明' });
    await mixedQuote.hover();
    await mixedQuote.getByRole('button', { name: '引用をコピー' }).click();
    assert.equal(await page.evaluate(() => window.copiedText), 'コマンドの説明\n\n```sh\n./check.sh\n```');
    console.log('ok chat-code-copy');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
