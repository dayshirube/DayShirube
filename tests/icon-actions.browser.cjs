// The actions above documents, code blocks and diagrams are icons only, and keep a name for the tooltip and screen readers.
// Run with tests/code-viewer-server.py. An optional last argument is a folder for screenshots.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976', shots = process.argv[5];
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const iconOnly = async (locator, name) => {
      await locator.first().waitFor({ state: 'attached' });
      const got = await locator.first().evaluate((el) => ({ text: el.textContent.trim(), svg: !!el.querySelector('svg'), name: el.getAttribute('aria-label'), title: el.title }));
      assert.deepEqual([got.text, got.svg, got.name, !!got.title], ['', true, name, true]);
    };

    // A document with a diagram
    const { docs } = await (await page.request.get(origin + '/api/docs', { headers: { 'X-Focus': '1' } })).json();
    const doc = docs.find((d) => d.path.endsWith('/loose.md')) || docs.find((d) => d.path.endsWith('.md'));
    const other = docs.find((d) => d.path.endsWith('.md') && d.path !== doc.path);
    await page.route((url) => url.pathname === '/api/md' && url.searchParams.get('path') === doc.path, async (route) => {
      const res = await route.fetch(), body = await res.json();
      const key = ['text', 'md', 'content', 'body'].find((k) => typeof body[k] === 'string');
      await route.fulfill({ json: { ...body, [key]: '# Diagram\n\n```mermaid\nflowchart LR\n  A[Start] --> B[Done]\n```\n' } });
    });
    await page.goto(origin + '/#/docs');
    await page.waitForFunction(() => typeof openDoc === 'function');
    await page.evaluate((p) => openDoc(p), other.path);
    await page.locator('.mdoc-bar [data-doc-edit]').waitFor();
    await page.evaluate((p) => openDoc(p, true), doc.path);
    await page.locator('.mm-tools').waitFor({ state: 'attached' });
    await iconOnly(page.locator('.mdoc-bar [data-doc-back]'), '戻る');
    await iconOnly(page.locator('.mdoc-bar [data-doc-edit]'), '編集');
    for (const [cls, name] of [['doc-copy-pick', 'コピー'], ['doc-export-pick', '書き出し']]) {
      const pick = page.locator(`.mdoc-bar .${cls} [data-chat-pick]`);
      assert.deepEqual([(await pick.textContent()).trim(), await pick.getAttribute('aria-label'), await pick.locator('svg').count()], ['', name, 1]);
      await pick.click();
      await page.locator(`.mdoc-bar .${cls}.open [role="menuitem"]`).first().waitFor();
      await page.keyboard.press('Escape');
    }
    // The path itself copies the path: the only copy icon in the bar is the one for the document
    assert.equal(await page.locator('.mdoc-bar .copy').count(), 0);
    await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.copiedText = text; } } }); });
    await page.locator('.mdoc-path-copy').click();
    assert.equal(await page.waitForFunction(() => window.copiedText).then((h) => h.jsonValue()), doc.path);
    await iconOnly(page.locator('.mm-tools [data-mm="edit"]'), '編集');
    await iconOnly(page.locator('.mm-tools [data-mm="save"]'), '保存');
    await iconOnly(page.locator('.mm-tools [data-mm="copy"]'), '画像をコピー');
    await page.locator('.md-body .mermaid').hover();
    const size = await page.locator('.mm-tools [data-mm="copy"] svg').boundingBox();
    assert.ok(size.width >= 12 && size.width <= 18, 'the diagram style must not stretch the icon');
    if (shots) await page.screenshot({ path: `${shots}/icon-doc.png` });
    await page.locator('.mdoc-bar [data-doc-edit]').hover();
    await page.locator('#tooltip.show', { hasText: '編集' }).waitFor();
    await page.locator('.mdoc-bar [data-doc-back]').click();
    await page.waitForFunction((p) => DOCS.cur?.path === p, other.path);

    // Diagrams and the map in a chat reply
    const sid = 'icon-actions';
    const map = JSON.stringify({ title: 'Trip', points: [{ name: 'Station', lat: 35.68, lng: 139.76 }, { name: 'Museum', lat: 35.71, lng: 139.77 }] });
    await page.addInitScript((id) => {
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: id, agent: 'codex' }]));
      localStorage.setItem('focus-chat-tune', '1');   // folded when the chat was drawn before with no conversation (chat-tune.js)
    }, sid);
    await page.route((url) => url.pathname === '/api/chat', (route) => {
      const q = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: q.has('session') ? { history: [{ role: 'user', text: 'Show' },
        { role: 'assistant', text: ['```mermaid', 'flowchart LR', '  A[Start] --> B[Done]', '```', '', '```map', map, '```'].join('\n') }] }
        : { sessions: [{ id: sid, cwd: '/tmp', agent: 'codex', title: 'Icons' }],
          agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', 'Default'], ['big', 'Big model']], modes: [['auto', 'Auto']] }], cli: true } });
    });
    await page.goto(origin + '/#/chat');
    await page.reload();
    // Model stays an icon while it is the default, and shows the name once another one is picked
    const model = page.locator('.chat-ctl > .chat-pick').filter({ has: page.locator('[data-chat-pick-opt="model"]') });
    const shown = () => model.locator('[data-chat-pick] b').evaluate((el) => el.getBoundingClientRect().width > 10);
    assert.equal(await shown(), false);
    assert.equal(await model.locator('[data-chat-pick]').getAttribute('aria-label'), 'モデル: 既定');
    assert.match(await model.locator('[data-chat-pick]').getAttribute('data-tip'), /^モデル: 既定\|./);
    await model.locator('[data-chat-pick]').click();
    await model.locator('[data-v="big"]').click();
    await page.waitForFunction(() => CH.model === 'big');
    assert.equal(await shown(), true);
    await iconOnly(page.locator('[data-lim-refresh]'), '更新');
    const mm = page.locator('.chat-md .cpv').filter({ has: page.locator('code.language-mermaid') });
    await mm.locator('.cpv-mm svg').waitFor();
    await iconOnly(mm.locator('[data-cpv-img]'), '画像をコピー');
    await iconOnly(mm.locator('.cpv-bar [data-copy]'), 'コードをコピー');
    const big = page.locator('.chat-md [data-cmap-big]');
    await iconOnly(big, '大きく');
    if (shots) await page.screenshot({ path: `${shots}/icon-chat.png` });
    await big.click();
    await iconOnly(big, '小さく');
    await big.click();
    await iconOnly(big, '大きく');
    assert.deepEqual(errors, []);
    console.log('PASS icon-only actions');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
