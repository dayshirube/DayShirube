// Contents of long chat replies (app/js/features/chat-toc.js): a folded list at the top of a long reply with
// 3+ headings, none for short replies; pressing an item scrolls to the heading. Copy still gives the Markdown.
// Run with tests/code-viewer-server.py: node tests/chat-toc.browser.cjs <playwright-core> [chromium|-] [URL] [screenshot]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const sid = 'toc-fixture';
    const para = 'この段落は目次の確認のための本文です。'.repeat(12);
    const long = ['結論から書きます。', '', '## 背景', '', para, '', para, '', '## 決めたこと', '', para, '', '### 細かい点', '', para, '', '## 次の一手', '', para, '', para].join('\n');
    const short = ['## A', '', '短い', '', '## B', '', '短い', '', '## C', '', '短い'].join('\n');
    await page.addInitScript((id) => localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: id, agent: 'codex' }])), sid);
    await page.route((url) => url.pathname === '/api/chat', (route) => {
      const query = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: query.has('session') ? { history: [
        { role: 'user', text: 'まとめて' }, { role: 'assistant', text: short },
        { role: 'user', text: '詳しく' }, { role: 'assistant', text: long },
      ] } : {
        sessions: [{ id: sid, cwd: '/tmp', agent: 'codex', title: '目次の確認' }],
        agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', '既定']], modes: [['auto', 'おまかせ']] }], cli: true,
      } });
    });
    await page.goto(origin + '/#/chat');
    const msgs = page.locator('.chat-msg.ai .chat-md');
    await msgs.nth(1).locator('.chat-toc').waitFor();
    assert.equal(await msgs.nth(0).locator('.chat-toc').count(), 0, 'short replies get no contents');
    const toc = msgs.nth(1).locator('.chat-toc');
    assert.equal(await toc.locator('summary').textContent(), '目次（4）');
    assert.equal(await toc.evaluate((d) => d.open), false);
    await toc.locator('summary').click();
    assert.deepEqual(await toc.locator('[data-mdb-toc]').allTextContents(), ['背景', '決めたこと', '細かい点', '次の一手']);
    if (process.argv[5]) { await toc.evaluate((d) => d.scrollIntoView({ block: 'start' })); await page.waitForTimeout(200); await page.screenshot({ path: process.argv[5] }); }
    await toc.locator('[data-mdb-toc]', { hasText: '次の一手' }).click();
    await page.waitForTimeout(800);
    const h = msgs.nth(1).locator('h2', { hasText: '次の一手' });
    const top = await h.evaluate((el) => el.getBoundingClientRect().top);
    assert.ok(top >= 0 && top < 700, `heading in view (${top})`);
    assert.equal(await h.evaluate((el) => el.getAnimations().length > 0), true);

    // A repaint (new reply arriving, theme switch…) keeps the list and whether it was open
    await page.evaluate(() => { const md = document.querySelectorAll('.chat-msg.ai .chat-md')[1]; md.innerHTML = md.innerHTML.replace(/<details class="chat-toc"[\s\S]*?<\/details>/, ''); });
    await msgs.nth(1).locator('.chat-toc[open]').waitFor();
    assert.equal(await msgs.nth(1).locator('.chat-toc').count(), 1);
    assert.deepEqual(errors, []);
    console.log('chat-toc: ok');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
