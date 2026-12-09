// 高精度の音声入力（voice-whisper.js）: マイクを押して録り、もう一度押すと WAV を送り、返った文を入力欄の続きに入れる。
// Run with tests/code-viewer-server.py.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream']);
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 620 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/chat', (route) => route.fulfill({ json: { sessions: [], cli: true } }));
    let ready = false, sent = null;
    await page.route('**/api/voice', (route) => route.fulfill({ json: { ready, can_prepare: true, prep: { running: false } } }));
    await page.route('**/api/voice/transcribe**', (route) => {
      sent = { url: route.request().url(), body: route.request().postDataBuffer() };
      return route.fulfill({ json: { text: '今日はPROJ-123を進めます。', sec: 0.4 } });
    });
    const base = process.argv[4] || 'http://127.0.0.1:8976';

    // 準備がまだ: いままでの方式で聞き、1回だけ準備を勧める
    await page.addInitScript(() => { window.SpeechRecognition = class { start() {} stop() { this.onend?.(); } }; });
    await page.goto(base + '/#/chat');
    const mic = page.locator('[data-chat-mic]').first();
    await mic.click();
    await page.locator('#toast.show .toast-act').waitFor();
    await mic.click();

    // 準備ができている: 録って文字にする
    ready = true;
    await page.reload();
    await page.waitForFunction(() => WHISPER.ready);
    const ta = page.locator('.chat-input').first();
    await ta.fill('メモ:');
    await page.locator('[data-chat-mic]').first().click();
    await page.waitForFunction(() => WHISPER.on && WHISPER.bufs.length > 5);
    assert.match(await ta.getAttribute('placeholder'), /聞いています/);
    await page.waitForFunction(() => document.querySelector('.chat-mic.rec')?.style.getPropertyValue('--lvl') !== '');
    await page.locator('[data-chat-mic]').first().click();
    await page.waitForFunction(() => !WHISPER.busy && !WHISPER.on);
    assert.equal(await ta.inputValue(), 'メモ:今日はPROJ-123を進めます。');
    assert.ok(sent, 'WAV was not sent');
    assert.match(sent.url, /lang=ja/);
    const b = sent.body;
    assert.equal(b.toString('ascii', 0, 4), 'RIFF');
    assert.equal(b.readUInt32LE(24), 16000);
    assert.equal(b.readUInt16LE(22), 1);
    assert.ok(b.length > 44 + 16000, 'too short');
    assert.equal(await page.locator('.chat-mic.rec').count(), 0);

    // 送ったら録音は捨てる
    await page.locator('[data-chat-mic]').first().click();
    await page.waitForFunction(() => WHISPER.on);
    sent = null;
    await page.evaluate(() => whisperStop(true));
    assert.equal(sent, null);
    assert.deepEqual(errors, []);
    console.log('voice-whisper ok');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
