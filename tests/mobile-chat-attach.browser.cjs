// Usage: node tests/mobile-chat-attach.browser.cjs <playwright-core module> [chromium executable or -] [url]
// スマホの画面のチャット: 画像以外のファイルも添付できる（/api/chat-file に送り、発言に場所を書き足す。吹き出しでは札にする）
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8765';
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('m-tab', 'chat');
      localStorage.setItem('m-chat', JSON.stringify({ sid: null, agent: 'claude' }));
    });
    const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
    await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = { ui: { language: "ja" }, projects: [] };' }));
    await page.route('**/api/data', route => route.fulfill(json({ data: { ui: { language: 'ja' }, projects: [] } })));
    const uploads = [];
    await page.route('**/api/chat-file?**', async route => {
      const name = new URL(route.request().url()).searchParams.get('name');
      uploads.push([name, route.request().headers()['x-focus'], route.request().postDataBuffer().length]);
      await new Promise(r => setTimeout(r, 300));
      return route.fulfill(json({ name, path: `/w/data/chat_logs/files/${name}`, size: 3 }));
    });
    const sent = [];
    await page.route('**/api/chat', route => {
      if (route.request().method() === 'POST') { sent.push(route.request().postDataJSON()); return route.fulfill(json({ error: 'テスト' })); }
      return route.fulfill(json({ agents: [{ id: 'claude', label: 'Claude', ok: true, images: true, models: [['', 'モデル: 既定']] }], sessions: [], running: [] }));
    });
    await page.route('**/api/chat?**', route => route.fulfill(json({})));
    await page.goto(`${origin}/m.html`);
    await page.locator('[data-file-add]').waitFor();

    // PDF を選ぶと送っている札が出て、終わると名前の札になる
    await page.setInputFiles('#m-file-in', { name: '見積.pdf', mimeType: 'application/pdf', buffer: Buffer.from('pdf') });
    await page.locator('#m-chat-files .m-att.up').waitFor();
    await page.locator('#m-chat-files .m-att:not(.up)').waitFor();
    assert.deepEqual(uploads, [['見積.pdf', '1', 3]]);
    assert.match(await page.locator('#m-chat-files').innerText(), /見積\.pdf/);

    // 外すと消える。もう一度付けて送る
    await page.locator('[data-file-del="0"]').click();
    assert.equal(await page.locator('#m-chat-files .m-att').count(), 0);
    await page.setInputFiles('#m-file-in', { name: 'memo.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('doc') });
    await page.locator('#m-chat-files .m-att:not(.up)').waitFor();
    await page.fill('#m-chat-in', '要約して');
    await page.locator('[data-chat-send]').click();
    await page.waitForFunction(() => document.querySelector('.m-msg.err'));
    assert.equal(sent.length, 1);
    assert.match(sent[0].message, /^要約して\n\n［添付ファイル］.*\n- \/w\/data\/chat_logs\/files\/memo\.docx$/);
    assert.equal(sent[0].title, undefined); // 通常の新規会話は初回の返事で命名する
    assert.equal(await page.locator('#m-chat-files .m-att').count(), 0);

    // 吹き出しは本文と札だけ（書き足した文は出さない）
    const user = page.locator('.m-msg.user').last();
    assert.equal(await user.locator('.m-att[data-mdoc="/w/data/chat_logs/files/memo.docx"]').count(), 1);
    assert.doesNotMatch(await user.innerText(), /添付ファイル/);

    // 画像は画像として添付する
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await page.setInputFiles('#m-file-in', { name: 'a.png', mimeType: 'image/png', buffer: PNG });
    await page.locator('#m-chat-imgs .m-thumb').waitFor();
    assert.equal(uploads.length, 2);

    assert.deepEqual(errors, []);
    console.log('ok mobile-chat-attach');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
