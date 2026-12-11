// Usage: node tests/mobile-chat-media.browser.cjs <playwright-core module> [chromium executable or -] [url]
// スマホの画面のチャット: 返事の中の画像・ツールが返した画像・貼った画像（履歴）・選択肢・Mermaid・SVG・CSV が見える
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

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
      localStorage.setItem('m-chat', JSON.stringify({ sid: 's1', agent: 'claude' }));
    });
    const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
    const reply = [
      '画面です。', '', '![画面](</w/.bridge/shots/my shot.png>)', '', '![無い](/w/.bridge/none.png)', '',
      '```mermaid', 'flowchart LR', '  A --> B', '```', '',
      '```svg', '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>', '```', '',
      '```csv', '名前,数', 'a,1', '```', '',
      '**次はどうしますか？**', '', '- 続けて', '- やめる',
    ].join('\n');
    await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = { ui: { language: "ja" }, projects: [] };' }));
    await page.route('**/api/data', route => route.fulfill(json({ data: { ui: { language: 'ja' }, projects: [] } })));
    await page.route('**/api/status', route => route.fulfill(json({})));
    const raw = [];
    await page.route('**/api/raw?**', route => {
      const q = new URL(route.request().url()).searchParams; raw.push([q.get('chat'), q.get('path')]);
      return q.get('path').includes('none') ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: 'image/png', body: PNG });
    });
    await page.route('**/api/chat?**', route => route.fulfill(json(new URL(route.request().url()).searchParams.get('session') ? { history: [
      { role: 'user', text: '撮って', nimg: 1, img_paths: ['/w/data/chat_logs/images/user-1.png'] },
      { role: 'image', bid: 't1', paths: ['/w/data/chat_logs/images/t1.png'] },
      { role: 'assistant', text: reply },
    ] } : {})));
    const sent = [];
    await page.route('**/api/chat', route => {
      if (route.request().method() === 'POST') { sent.push(route.request().postDataJSON()); return route.fulfill(json({ error: 'テスト' })); }
      return route.fulfill(json({ agents: [{ id: 'claude', label: 'Claude', ok: true, models: [['', 'モデル: 既定']] }], sessions: [{ id: 's1', cwd: '/w', title: 't' }], running: [] }));
    });
    await page.goto(`${origin}/m.html`);
    const ai = page.locator('.m-msg.ai').last();
    await ai.locator('img.m-zoomable[alt="画面"]').waitFor();

    // 画像はどれも /api/raw?chat=1 で読む（空白を含むパスも）
    await page.locator('.m-msg.user .m-msg-imgs img').waitFor();
    await page.locator('.m-msg-imgs.tool img').waitFor();
    await page.waitForFunction(() => document.querySelector('.m-img-err'));   // 読めない画像は一言に
    for (const p of ['/w/.bridge/shots/my shot.png', '/w/data/chat_logs/images/user-1.png', '/w/data/chat_logs/images/t1.png'])
      assert.ok(raw.some(([c, x]) => c === '1' && x === p), `chat=1 で読む: ${p} ${JSON.stringify(raw)}`);
    assert.ok(await ai.locator('img.m-zoomable[alt="画面"]').evaluate((im) => im.naturalWidth > 0));

    // 図・SVG・表
    await ai.locator('.m-pv-mm svg').waitFor();
    assert.equal(await ai.locator('.m-pv img[alt="SVG のプレビュー"]').count(), 1);
    assert.equal(await ai.locator('.m-pv-table td').first().textContent(), 'a');
    assert.equal(await ai.locator('pre').count(), 0);

    // 押すと拡大
    await ai.locator('img.m-zoomable[alt="画面"]').click();
    await page.locator('.m-zoom img').waitFor();
    await page.locator('.m-zoom').click();

    // 選択肢は押すとその文を送る
    assert.equal(await page.evaluate(() => {
      const html = mchatHtml(md('```choices\nどうしますか？\n- 続けて\n- やめる\n```'), '/w', true);
      const root = document.createElement('template');
      root.innerHTML = html;
      return root.content.querySelectorAll('.m-choice').length;
    }), 2);
    await ai.locator('.m-choice', { hasText: '続けて' }).click();
    await page.waitForFunction(() => document.querySelector('.m-msg.err'));
    assert.equal(sent[0].message, '続けて');
    assert.ok(await page.locator('.m-msg.ai').first().locator('.m-choice').first().evaluate((b) => getComputedStyle(b).pointerEvents === 'none'));   // 答えたあとは押せない
    assert.deepEqual(errors, []);
    console.log('Mobile chat shows images, tool images, choices and previews.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
