// Usage: node tests/mobile-chat-widgets.browser.cjs <playwright-core module> [chromium executable or -] [url]
// スマホの画面のチャット・資料: 生成 UI（compare・timeline・stats・widget）・注記・タスクの札・パスが PC と同じに出る（js/mobile/inline.js）
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      if (window !== top) return;
      localStorage.setItem('m-tab', 'chat');
      localStorage.setItem('m-chat', JSON.stringify({ sid: 's1', agent: 'claude' }));
    });
    const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
    const data = { ui: { language: 'ja' }, projects: [{ id: 'T', name: '試験', tasks: [{ id: 'TEST-1', title: 'リリースの確認', status: 'doing' }] }] };
    const compare = JSON.stringify({ items: [{ name: '毎週', good: ['戻しやすい'], pick: true, send: '毎週で進めて' }, { name: '月1', bad: ['差分が大きい'] }] });
    const stats = JSON.stringify({ items: [{ label: '完了', value: '12', unit: '件', delta: '+3', tone: 'good' }, { label: '待ち', value: '4' }] });
    const reply = ['TEST-1 を進めています。', '', '> [!WARNING]', '> 署名の前に版を確かめる。', '',
      '```compare', compare, '```', '', '```stats', stats, '```', '',
      '```widget', '<div class="card"><button class="primary" id="b">押す</button> <b id="o">0</b> <button id="d" onclick="DayShirube.draft(\'この条件で続けて\')">下書き</button></div><script>document.getElementById("b").onclick=()=>{document.getElementById("o").textContent="1"}<\/script>', '```', '',
      '手順は `docs/release.md` にあります。'].join('\n');
    await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = ' + JSON.stringify(data) + ';' }));
    await page.route('**/api/data', route => route.fulfill(json({ data })));
    await page.route('**/api/status', route => route.fulfill(json({})));
    await page.route('**/api/chat?**', route => route.fulfill(json(new URL(route.request().url()).searchParams.get('session') ? { history: [
      { role: 'user', text: '状況は？' }, { role: 'assistant', text: reply },
    ] } : {})));
    const sent = [];
    await page.route('**/api/chat', route => route.request().method() === 'POST' ? (sent.push(route.request().postDataJSON()), route.fulfill({ status: 500, ...json({ error: 'stop' }) })) : route.fulfill(json({ agents: [{ id: 'claude', label: 'Claude', ok: true, models: [['', 'モデル: 既定']] }], sessions: [{ id: 's1', cwd: '/w', title: 't' }], running: [] })));
    const docText = ['# 手順', '', '> [!TIP]', '> 小さく出す。', '', '担当は TEST-1。', '', '```timeline', JSON.stringify({ items: [{ when: '12/4', title: '署名', state: 'now' }] }), '```', '', '`stats', JSON.stringify({ items: [{ label: '完了', value: '3' }] }), '`'].join('\n');
    const opened = [];
    await page.route('**/api/md?**', route => { opened.push(new URL(route.request().url()).searchParams.get('path')); return route.fulfill(json({ text: docText, mtime: '2026-12-05 10:00' })); });
    await page.goto(`${origin}/m.html`);
    const ai = page.locator('.m-msg.ai').last();
    await ai.locator('.m-cw .cw-card').first().waitFor();
    assert.equal(await ai.locator('.cw-card.pick').count(), 1);
    assert.equal(await ai.locator('.cw-stat').count(), 2);
    assert.equal(await ai.locator('.chat-alert.k-warning').count(), 1);
    assert.equal(await ai.locator('.chat-alert.k-warning svg').count(), 1);
    assert.equal(await ai.locator('.chat-task.st-doing[data-task-open="TEST-1"]').count(), 1);
    // AI が作った画面が動く
    await ai.locator('iframe.cw-frame').waitFor();
    const f = page.frameLocator('.m-msg.ai iframe.cw-frame');
    await f.locator('#b').click();
    assert.equal(await f.locator('#o').textContent(), '1');
    // 比較の「これにする」と、画面からの下書き（入力欄に入るだけで送らない）
    assert.equal(await ai.locator('.cw-pick.m-choice').count(), 2);
    assert.equal(await ai.locator('.cw-pick').nth(1).getAttribute('data-hint'), '「月1」で進めて');
    await f.locator('#d').click();
    await page.waitForFunction(() => document.querySelector('#m-chat-in').value === 'この条件で続けて');
    assert.equal(sent.filter(b => b.message).length, 0);
    // Other text in the box: the app's confirm sheet asks first (not the browser's confirm()); Cancel keeps it, Replace swaps it.
    page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
    for (const [button, expected] of [['キャンセル', '自分で書いた文'], ['置き換える', 'この条件で続けて']]) {
      await page.fill('#m-chat-in', '自分で書いた文');
      await page.waitForTimeout(1100);   // drafts from a widget are limited to one a second
      await f.locator('#d').click();
      const ask = page.locator('.ds-modal', { hasText: '入力欄の文を置き換えますか？' });
      await ask.waitFor();
      assert.match(await ask.innerText(), /この条件で続けて/);
      if (button === '置き換える') await page.screenshot({ path: require('node:path').join(process.env.SHOT_DIR || require('node:os').tmpdir(), 'mobile-draft-confirm.png'), fullPage: false });
      await ask.getByRole('button', { name: button, exact: true }).click();
      await ask.waitFor({ state: 'detached' });
      assert.equal(await page.inputValue('#m-chat-in'), expected);
    }
    await page.screenshot({ path: require('node:path').join(process.env.SHOT_DIR || require('node:os').tmpdir(), 'mobile-chat-widgets.png'), fullPage: false });
    // 札を押すとタスクのシートが開く
    await ai.locator('.chat-task').click();
    await page.locator('.m-task-sheet', { hasText: 'リリースの確認' }).waitFor();
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.querySelector('.m-sheet-close, [data-sheet-close]')?.click());
    // パスを押すと資料のシートで開き、資料の中も同じ表示になる
    await page.waitForTimeout(300);
    await ai.locator('.chat-path').click();
    await page.locator('.m-doc-md .chat-alert.k-tip').waitFor();
    assert.equal(opened.at(-1), '/w/docs/release.md');
    assert.equal(await page.locator('.m-doc-md .chat-task').count(), 1);
    assert.equal(await page.locator('.m-doc-md .cw-timeline li.now').count(), 1);
    assert.equal(await page.locator('.m-doc-md .cw-pick').count(), 0);
    assert.equal(await page.locator('.m-doc-md .cw-stat').count(), 1, 'バッククォート1つで書いた部品も部品にする');
    await page.waitForTimeout(800);   // シートが開き切ってから撮る
    await page.screenshot({ path: require('node:path').join(process.env.SHOT_DIR || require('node:os').tmpdir(), 'mobile-doc-widgets.png'), fullPage: false });
    // 最後に「これにする」で送る
    await page.evaluate(() => document.querySelector('.m-sheet-close, [data-sheet-close]')?.click());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await ai.locator('.cw-pick').first().click();
    await page.waitForTimeout(500);
    assert.ok(sent.some(b => b.message === '毎週で進めて'), JSON.stringify(sent));
    assert.deepEqual(errors, []);
    console.log('ok mobile-chat-widgets');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
