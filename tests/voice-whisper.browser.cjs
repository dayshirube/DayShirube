// Local dictation transcribes pauses while recording and flushes audio on stop.
// Run with tests/code-viewer-server.py.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

async function feedVoice(page, voiceSeconds, silenceSeconds = 0) {
  await page.evaluate(([voiceSeconds, silenceSeconds]) => {
    const { rate, proc } = WHISPER;
    const n = proc.bufferSize;
    proc.disconnect();
    const frames = (amp, sec) => {
      for (let k = 0; k < Math.ceil(sec * rate / n); k++) {
        const d = Float32Array.from({ length: n }, (_, i) => amp * Math.sin(i / 8));
        proc.onaudioprocess({ inputBuffer: { getChannelData: () => d } });
      }
    };
    frames(0.3, voiceSeconds);
    frames(0, silenceSeconds);
  }, [voiceSeconds, silenceSeconds]);
}

(async () => {
  const browser = await launchChromium(['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream']);
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 620 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const edits = [];
    await page.route('**/api/chat', (route) => {
      const request = route.request().postDataJSON();
      if (request?.action === 'edit-dictation') {
        edits.push(request.text);
        return route.fulfill({ json: { text: 'メモ\n今日はPROJ-123を進めます。' } });
      }
      return route.fulfill({ json: { sessions: [], cli: true } });
    });
    let previews = 0;
    let ready = false, sent = null, calls = 0, warmups = 0, hold = false, heldRoute, holdPreview;
    await page.route('**/api/voice', (route) => {
      if (route.request().postDataJSON().action === 'warmup') warmups++;
      return route.fulfill({ json: { ready, warmed: true, can_prepare: true, prep: { running: false } } });
    });
    await page.route('**/api/voice/transcribe**', (route) => {
      if (new URL(route.request().url()).searchParams.has('preview')) {
        previews++;
        if (holdPreview) { holdPreview(route); return; }
        return route.fulfill({ json: { text: '明日の午前中' } });
      }
      sent = sent || { url: route.request().url(), body: route.request().postDataBuffer() };
      calls++;
      if (hold) { heldRoute = route; return; }
      return route.fulfill({ json: { text: calls === 1 ? '今日はPROJ-123を進めます。' : '続き。', sec: 0.4 } });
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
    await page.waitForFunction(() => WHISPER.on);
    await page.waitForFunction(() => WHISPER.preview.enabled);
    await feedVoice(page, 1.2);
    await page.waitForFunction(() => document.querySelector('.chat-dictation-preview').textContent === '明日の午前中');
    assert.equal(previews, 1);
    await feedVoice(page, 0.8);
    await page.waitForFunction(() => !WHISPER.preview.running);
    assert.equal(previews, 2, 'fast previews refresh after one more second of speech');
    assert.equal(await ta.inputValue(), 'メモ:');
    assert.equal(await page.evaluate(() => WHISPER.p.draft), 'メモ:');
    assert.equal(sent, null);
    await ta.fill('手動メモ:');
    await page.waitForFunction(() => WHISPER.bufs.length > 5);
    assert.equal(warmups, 1, 'model warming starts before any audio is sent');
    const meter = page.locator('[data-dictation-meter]').first();
    assert.equal(await meter.getAttribute('data-dictation-meter'), 'recording');
    assert.equal(await meter.getByRole('status').textContent(), '録音中');
    if (process.env.GUIDE_SHOTS) {   // the photo for the guide: the wave and the time above an empty input box
      await ta.fill('');
      await page.locator('.chat-box').first().screenshot({ path: process.env.GUIDE_SHOTS + '/chat-voice-waveform.png' });
      await ta.fill('手動メモ:');
    }
    assert.match(await meter.locator('.chat-dictation-clock').textContent(), /^0:\d{2}$/);
    assert.equal(await ta.evaluate(input => getComputedStyle(input, '::placeholder').opacity), '0');
    const quietWave = await page.evaluate(() => dictationWave(Array(DICTATION_LEVELS).fill(0)));
    assert.notEqual(await meter.locator('path').getAttribute('d'), quietWave, 'the wave responds to voice frames');
    await page.waitForFunction(() => document.querySelector('.chat-mic.rec')?.style.getPropertyValue('--lvl') !== '');
    await page.locator('[data-chat-mic]').first().click();
    await page.waitForFunction(() => !WHISPER.busy && !WHISPER.on);
    assert.equal(await meter.isVisible(), false);
    assert.equal(await meter.locator('.chat-dictation-preview').textContent(), '');
    assert.equal(await ta.evaluate(input => getComputedStyle(input, '::placeholder').opacity), '1');
    assert.match(await ta.inputValue(), /^手動メモ:今日はPROJ-123を進めます。(続き。)*$/);
    assert.ok(sent, 'WAV was not sent');
    assert.match(sent.url, /lang=ja/);
    const b = sent.body;
    assert.equal(b.toString('ascii', 0, 4), 'RIFF');
    assert.equal(b.readUInt32LE(24), 16000);
    assert.equal(b.readUInt16LE(22), 1);
    assert.ok(b.length > 44 + 8000, 'too short');
    assert.equal(await page.locator('.chat-mic.rec').count(), 0);

    const original = await ta.inputValue();
    await page.getByRole('button', { name: '文章を整える' }).click();
    const review = page.getByRole('dialog', { name: '文章を整える' });
    assert.equal(await review.getByLabel('書き起こしの原文').inputValue(), original);
    assert.deepEqual(edits, [], 'opening the review must not send the draft');
    await review.getByRole('button', { name: 'AI で修正案を作る' }).click();
    const apply = review.getByRole('button', { name: '修正案を入力欄に入れる' });
    await apply.waitFor();
    assert.deepEqual(edits, [original]);
    assert.equal(await ta.inputValue(), original);
    assert.match(await review.getByLabel('修正案').inputValue(), /\n今日はPROJ-123/);
    await review.getByLabel('修正案').fill('明日、共有します。');
    await apply.click();
    assert.equal(await ta.inputValue(), '明日、共有します。');

    // 話の区切り（無音）で、止める前に送られる
    sent = null; calls = 1;
    await page.evaluate(() => {
      Object.assign(CH.panes[CH.ap], { draft: '', proj: 'misc' });
      document.querySelector('.chat-input').value = '';
    });
    await page.locator('[data-chat-mic]').first().click();
    await page.waitForFunction(() => WHISPER.on);
    await feedVoice(page, 1, 0.45);
    await page.waitForFunction(() => document.querySelector('.chat-input').value.includes('続き。'));
    assert.ok(await page.evaluate(() => WHISPER.on), 'still recording after a segment');
    assert.match(sent.url, /prev=/);
    assert.equal(new URL(sent.url).searchParams.get('project'), 'misc');
    hold = true;
    await feedVoice(page, 0.8);
    const started = page.waitForRequest('**/api/voice/transcribe**');
    await page.locator('[data-chat-mic]').first().click();
    await started;
    assert.equal(await meter.getAttribute('data-dictation-meter'), 'processing');
    assert.equal(await meter.getByRole('status').textContent(), '文字にしています…');
    await page.evaluate(() => {
      window.pendingDictation = WHISPER.chain;
      return chatNewConversation();
    });
    await heldRoute.fulfill({ json: { text: '遅れて届いた文。' } });
    await page.evaluate(() => window.pendingDictation);
    await page.waitForFunction(() => !WHISPER.busy && !WHISPER.on);
    assert.equal(await ta.inputValue(), '続き。');

    // The local engine works with M even without Web Speech.
    await page.evaluate(() => { VOICE.ok = false; document.activeElement.blur(); });
    await page.keyboard.press('m');
    await page.waitForFunction(() => WHISPER.on);
    sent = null;
    // Playwright can emit the request before the route handler counts it.
    const pendingCount = previews + 1;
    const request = new Promise(resolve => { holdPreview = resolve; });
    await page.waitForFunction(() => WHISPER.preview.enabled);
    await feedVoice(page, 1.2);
    const previewRoute = await request;
    await feedVoice(page, 2);
    assert.equal(previews, pendingCount, 'a slow preview must never queue a second request');
    await page.evaluate(() => whisperStop(true));
    await previewRoute.fulfill({ json: { text: 'Late preview' } });
    await page.waitForFunction(() => !WHISPER.preview.running);
    assert.equal(await meter.locator('.chat-dictation-preview').textContent(), '');
    assert.equal(await ta.inputValue(), '続き。');
    assert.equal(sent, null);

    // The visible reveal can be interrupted without losing the end of the transcript.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await ta.fill('先頭。');
    const animated = await page.evaluate(() => {
      const P = CH.panes[CH.ap], prefix = P.draft, text = '会議の資料を確認しました。';
      P.draft += text;
      dictationShow(P, prefix, text);
      const input = chatTa();
      const partial = input.value;
      input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true }));
      return { partial, final: input.value, draft: P.draft };
    });
    assert.equal(animated.partial, '先頭。会');
    assert.equal(animated.final, '先頭。会議の資料を確認しました。');
    assert.equal(animated.final, animated.draft);
    // A send during recording must include only the editable draft.
    holdPreview = null;
    await ta.fill('送信本文');
    await page.locator('[data-chat-mic]').first().click();
    await page.waitForFunction(() => WHISPER.on && WHISPER.preview.enabled);
    await feedVoice(page, 1.2);
    await page.waitForFunction(() => WHISPER.preview.text === '明日の午前中');
    const send = page.waitForRequest(r => r.url().endsWith('/api/chat') && r.postDataJSON()?.message);
    await page.locator('[data-chat-send]').first().click();
    const body = (await send).postDataJSON();
    assert.ok(body.message.includes('送信本文'));
    assert.ok(!body.message.includes('明日の午前中'));
    assert.equal(await meter.isVisible(), false);
    assert.deepEqual(errors, []);
    console.log('voice-whisper ok');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
