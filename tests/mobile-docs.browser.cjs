// Usage: node tests/mobile-docs.browser.cjs <playwright-core module> [chromium executable or -] [url]
// スマホの画面のチャットから資料を開く（返事の中のリンク・作った資料のカード・資料の中の相対リンクと戻る）
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu', '--disable-crashpad', '--disable-breakpad']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8765';
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('m-tab', 'chat');
      localStorage.setItem('m-chat', JSON.stringify({ sid: 's1', agent: 'claude' }));
    });
    const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
    await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = { ui: { language: "ja" }, projects: [] };' }));
    await page.route('**/api/data', route => route.fulfill(json({ data: { ui: { language: 'ja' }, projects: [] } })));
    await page.route('**/api/chat?**', route => {
      const q = new URL(route.request().url()).searchParams;
      if (q.get('session')) return route.fulfill(json({ history: [
        { role: 'user', text: '手順書を作って' },
        { role: 'tool', name: 'Write', text: '/w/docs/guide.md', path: '/w/docs/guide.md' },
        { role: 'tool', name: 'Write', text: '/w/docs/x.bin', path: '/w/docs/x.bin' },
        { role: 'assistant', text: '[手順書](docs/guide.md) を作りました。[外](https://example.com)' },
      ] }));
      return route.fulfill(json({}));
    });
    await page.route('**/api/chat', route => route.fulfill(json({ agents: [{ id: 'claude', label: 'Claude', ok: true }], sessions: [{ id: 's1', cwd: '/w', title: 't' }], running: [] })));
    const docs = {
      '/w/docs/guide.md': '# 手順書\n\n[詳しく](sub/more.md#後半)\n\n| a | b |\n|---|---|\n| 1 | 2 |',
      '/w/docs/sub/more.md': '# 詳しく\n\n## 後半\n\n```mermaid\nflowchart LR\n  A --> B\n```',
    };
    const asked = [];
    await page.route('**/api/md?**', route => {
      const path = new URL(route.request().url()).searchParams.get('path'); asked.push(path);
      return docs[path] ? route.fulfill(json({ path, text: docs[path], kind: 'md', mtime: '2026-11-30 10:00' })) : route.fulfill({ status: 404, ...json({ error: 'なし' }) });
    });

    await page.goto(`${origin}/m.html`);
    const log = page.locator('#m-chat-log');
    await log.locator('.m-msg.ai').waitFor();
    // 返事の中の相対リンクは資料を開くボタンに、外のリンクは別タブのまま
    const link = log.locator('.m-doclink');
    assert.equal(await link.getAttribute('data-mdoc'), '/w/docs/guide.md');
    assert.equal(await log.locator('a[href="https://example.com"]').getAttribute('target'), '_blank');
    // 作った資料のカード（開けない形式は押せない）。履歴のツールの行は出さない
    assert.equal(await log.locator('.m-files .m-file').count(), 2);
    assert.equal(await log.locator('.m-files button.m-file').count(), 1);
    assert.equal(await log.locator('.m-tools').count(), 0);

    const summary = log.locator('.m-files summary');
    await summary.getByText('2', { exact: true }).waitFor();
    assert.equal(await log.locator('.m-files button.m-file').isVisible(), false);
    await summary.tap();
    await log.locator('.m-files button.m-file').click();
    const sheet = page.locator('.m-sheet.m-doc');
    await sheet.locator('.m-doc-md h1').waitFor();
    assert.equal(await sheet.locator('.m-doc-md h1').textContent(), '手順書');
    assert.equal(await sheet.locator('.m-doc-md table').count(), 1);
    assert.equal(await sheet.locator('[data-mdoc-back]').count(), 0);
    // 資料の中の相対リンク → 次の資料。戻るで元へ
    await sheet.locator('.m-doclink').click();
    await sheet.locator('.m-doc-md h2').waitFor();
    await sheet.locator('.m-doc-mermaid svg').waitFor();   // Mermaid は開いたときだけ読み込んで図にする
    assert.deepEqual(asked, ['/w/docs/guide.md', '/w/docs/sub/more.md']);
    await sheet.locator('[data-mdoc-back]').click();
    await sheet.locator('.m-doc-md h1', { hasText: '手順書' }).waitFor();
    await sheet.locator('[data-sheet-close]').click();
    await page.locator('.m-sheet-bg').waitFor({ state: 'detached' });
    // 返事の中のリンクからも開ける
    await link.click();
    await sheet.locator('.m-doc-md h1', { hasText: '手順書' }).waitFor();
    assert.deepEqual(errors, []);
    console.log('Mobile chat opens documents from reply links and file cards.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
