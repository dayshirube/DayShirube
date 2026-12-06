// チャットの本文: タスクの番号の札・注記の枠・パスのボタン（chat-inline.js）
// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1100, height: 1100 } });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const sid = 'inline-fixture';
    // 試験用のタスクを足す（進行中と完了）
    await page.route(url => url.pathname.endsWith('/data.js'), async route => {
      const res = await route.fetch();
      const body = await res.text() + '\n;(window.TASK_DATA.projects ||= []).push({ id: "T", name: "試験", tasks: ['
        + '{ id: "TEST-1", title: "リリースの確認", status: "doing" }, { id: "TEST-2", title: "終わった作業", status: "done" }] });';
      return route.fulfill({ response: res, body });
    });
    const text = [
      'TEST-1 を進めています（前提は TEST-2）。`TEST-1` も押せます。NOPE-9 はタスクにありません。',
      '',
      '> [!WARNING]',
      '> 署名の前に **版** を確かめる。',
      '',
      '> [!TIP]',
      '> 小さく出す。',
      '',
      '> ふつうの引用',
      '',
      '直したのは `app/js/features/chat-inline.js:12` と `/tmp/demo/README.md` です。`npm test` はパスではありません。',
      '',
      '```',
      'TEST-1 in code',
      '```',
    ].join('\n');
    await page.addInitScript(id => window === top && localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: id, agent: 'codex' }])), sid);
    await page.route(url => url.pathname === '/api/chat', route => {
      const query = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: query.has('session') ? { history: [
        { role: 'user', text: '状況は？' }, { role: 'assistant', text },
      ] } : {
        sessions: [{ id: sid, cwd: '/tmp/proj', agent: 'codex', title: '本文の確認' }],
        agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', '既定']], modes: [['auto', 'おまかせ']] }], cli: true,
      } });
    });
    await page.goto(origin + '/#/chat');
    const md = page.locator('.chat-msg.ai .chat-md').last();
    await md.waitFor();
    // タスクの番号: 地の文とコードの書式は札になり、無い番号とコードブロックの中はそのまま
    await md.locator('.chat-task').first().waitFor();
    assert.equal(await md.locator('.chat-task[data-task="TEST-1"]').count(), 2);
    assert.equal(await md.locator('.chat-task.st-done[data-task="TEST-2"]').count(), 1);
    assert.equal(await md.locator('.chat-task.st-doing').count(), 2);
    assert.match(await md.textContent(), /NOPE-9/);
    assert.equal(await md.locator('pre .chat-task').count(), 0);
    assert.match(await md.locator('.chat-task').first().getAttribute('title'), /進行中 ・ リリースの確認/);
    // 注記
    assert.equal(await md.locator('.chat-alert.k-warning').count(), 1);
    assert.equal(await md.locator('.chat-alert.k-tip').count(), 1);
    assert.match(await md.locator('.chat-alert.k-warning .chat-alert-head').textContent(), /注意/);
    assert.doesNotMatch(await md.locator('.chat-alert.k-warning').textContent(), /\[!WARNING\]/);
    assert.equal(await md.locator('.chat-alert.k-warning strong').count(), 1);
    assert.equal(await md.locator('blockquote').count(), 1);
    // パス: 相対は会話のフォルダから。行番号はコードのときだけ渡す。パスでないコードはそのまま
    const paths = md.locator('.chat-path');
    assert.equal(await paths.count(), 2);
    assert.equal(await paths.nth(0).getAttribute('data-doc'), '/tmp/proj/app/js/features/chat-inline.js');
    assert.equal(await paths.nth(0).getAttribute('data-doc-line'), '12');
    assert.equal(await paths.nth(1).getAttribute('data-doc'), '/tmp/demo/README.md');
    assert.equal(await paths.nth(1).getAttribute('data-doc-line'), null);
    // 札を押すとタスクが開く
    await md.locator('.chat-task[data-task="TEST-1"]').first().click();
    await page.locator('#drawer', { hasText: 'リリースの確認' }).waitFor({ timeout: 5000 });
    assert.deepEqual(errors, []);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const shot = (name) => md.screenshot({ path: require('node:path').join(process.env.SHOT_DIR || require('node:os').tmpdir(), `chat-inline-${name}.png`) });
    await shot('light');
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await page.waitForTimeout(200);
    await shot('dark');
    console.log('ok chat-inline');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
