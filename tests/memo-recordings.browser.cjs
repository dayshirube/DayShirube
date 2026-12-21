// On a test server: node tests/memo-recordings.browser.cjs <playwright-core> [chromium|-] [URL] [screenshot folder]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const shots = process.argv[5];
  const browser = await launchChromium(['--autoplay-policy=no-user-gesture-required']);
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    // A tone and a moving canvas stand in for the microphone and the shared screen.
    await page.addInitScript(() => {
      const tone = () => {
        const ac = new AudioContext(), o = ac.createOscillator(), d = ac.createMediaStreamDestination();
        o.connect(d); o.start(); return d.stream;
      };
      navigator.mediaDevices.getUserMedia = async () => tone();
      navigator.mediaDevices.getDisplayMedia = async () => {
        const c = document.createElement('canvas'); c.width = 320; c.height = 180;
        const g = c.getContext('2d'); let n = 0;
        setInterval(() => { g.fillStyle = `hsl(${n++ * 7} 60% 50%)`; g.fillRect(0, 0, 320, 180); }, 60);
        return c.captureStream(15);
      };
    });
    await page.goto(`${base}/#/memo`);
    await page.waitForFunction(() => typeof memoNew === 'function' && MEMO.list && REC.list);
    const record = async (kind, during, duration = 1200) => {
      await page.locator(`[data-rec-start="${kind}"]`).click();
      await page.waitForFunction(() => REC.on);
      await page.waitForTimeout(duration);
      if (during) await during();
      await page.locator('#recBar [data-rec-stop]').click();
      await page.waitForFunction(() => !REC.on && !REC.loading);
    };

    // A blank new note: the recording makes the note, and plays in it.
    await page.evaluate(() => memoNew());
    await record('mic');
    await page.locator('.rec-list audio').waitFor();
    const first = await page.evaluate(() => ({ id: MEMO.cur.id, title: MEMO.cur.title, dirty: MEMO.cur.dirty }));
    assert.ok(first.id); assert.match(first.title, /\d\d\/\d\d \d\d:\d\d$/); assert.equal(first.dirty, false);
    assert.equal(await page.locator('.memo-item.on .rec-mark').count(), 1);
    if (shots) await page.screenshot({ path: `${shots}/memo-recording.png` });

    // The title of a note with no text can still be changed.
    await page.locator('#memoTitle').fill('Renamed recording');
    await page.waitForFunction(() => !MEMO.cur.dirty);
    await page.reload();
    await page.waitForFunction(() => MEMO.list && REC.list);
    await page.evaluate(id => memoOpen(id), first.id);
    await page.locator('.rec-list audio').waitFor();
    assert.equal(await page.locator('#memoTitle').inputValue(), 'Renamed recording');

    // A second recording goes into the same note; text typed while recording makes just one note.
    await record('video');
    await page.locator('.rec-list video').waitFor();
    await page.evaluate(() => memoNew());
    const before = await page.evaluate(() => MEMO.list.length);
    await record('mic', () => page.evaluate(() => memoChanged('text', 'Typed while recording')));
    await page.waitForFunction(() => MEMO.cur.id && !MEMO.cur.dirty);
    await page.waitForTimeout(3000);
    assert.equal(await page.evaluate(() => MEMO.list.length), before + 1);
    assert.equal(await page.evaluate(() => MEMO.cur.text.trim()), 'Typed while recording');

    // Another screen while recording: the notice opens the note.
    await page.evaluate(() => memoNew());
    await record('mic', async () => { await page.evaluate(() => { location.hash = '#/today'; }); await page.waitForTimeout(400); });
    await page.locator('#toast .toast-act').click();
    await page.locator('.rec-list audio').waitFor();

    // Recordings in no note are listed, and one press makes a note.
    await page.evaluate(async () => {
      for (const kind of ['audio', 'video']) {
        const r = await api('/api/recording', { action: 'start', kind, mic: true });
        await api('/api/recording', { action: 'stop', id: r.id, duration_ms: 2000 });
      }
      await memoNew(); await loadRecs(true);
    });
    await page.locator('.rec-orphan').first().waitFor();
    assert.equal(await page.locator('.rec-orphan').count(), 2);
    if (shots) await page.screenshot({ path: `${shots}/memo-recording-unfiled.png` });
    await page.locator('[data-rec-note]').first().click();
    await page.waitForFunction(() => document.querySelectorAll('.rec-orphan').length === 1 && MEMO.cur?.id);
    await page.locator('.rec-list .rec-item').waitFor();

    // Pieces for Whisper: cut at pauses, never longer than it can read, and quiet stretches are left out.
    const pieces = await page.evaluate(() => {
      const R = RECT_RATE, pcm = new Float32Array(R * 80);
      const talk = (from, to) => { for (let i = from * R; i < to * R; i++) pcm[i] = 0.2 * Math.sin(i / 8); };
      talk(2, 10); talk(14, 60); talk(70, 79);
      const whole = rectSplit(pcm, true).pieces.map(x => [x.from / R, x.to / R]);
      return { whole, rest: rectSplit(pcm, false).rest / R };
    });
    assert.equal(pieces.whole.length, 4);
    assert.ok(pieces.whole.every(([a, b]) => b - a <= 30), JSON.stringify(pieces));
    assert.ok(Math.abs(pieces.whole[0][0] - 2) < 0.5 && Math.abs(pieces.whole[0][1] - 10) < 0.6);
    assert.ok(Math.abs(pieces.rest - 70) < 0.5, 'the unfinished talk waits for the next part');

    // Text goes at the end of the note, after what was typed while waiting.
    let calls = 0, hold = null;
    await page.route('**/api/voice/transcribe*', async route => { calls++; if (hold) await hold; await route.fulfill({ json: { text: 'Hello from the recording' } }); });
    await page.evaluate(() => { whisperStatus = async () => { WHISPER.ready = true; }; spkReady = async () => false; return memoNew(); });
    await record('video', null, 4000);
    await page.evaluate(() => { memoChanged('text', 'First line'); MEMO.edText = null; render(false); });
    let release; hold = new Promise(r => { release = r; });
    await page.locator('[data-rec-text]').click();
    await page.locator('[data-rec-text-stop]').waitFor();
    await page.evaluate(() => { memoChanged('text', 'First line, then more'); });
    release(); hold = null;
    await page.waitForFunction(() => !RECT.id);
    const note = await page.evaluate(async () => { await new Promise(r => setTimeout(r, 500)); return (await apiGet('/api/memo?id=' + MEMO.cur.id)).text; });
    assert.ok(calls >= 1);
    assert.match(note, /^First line, then more\n\n## .+\d\d:\d\d\n\n\[0:0\d\]\(#recording:[\w-]+:\d+\) Hello from the recording/);
    await page.locator('.memo-ed .toastui-editor-ww-container', { hasText: 'Hello from the recording' }).waitFor();

    // A link uses its recording ID and works even when the players are folded away.
    // Plain timestamps in an older transcript still play the matching recording.
    await record('mic', null, 4000);
    const replay = await page.evaluate(async () => {
      const { id, text } = MEMO.cur;
      const clips = recsForMemo(MEMO.cur).filter(r => r.memo === id);
      const video = clips.find(r => r.kind === 'video'), audio = clips.find(r => r.kind === 'audio');
      const legacy = `Transcript ${recTitle(audio, key => UI_MESSAGES_EN[key] || key)}`;
      const markdown = `${text.trimEnd()}\n\n[0:02](#recording:${video.id}:2) Later in the video\n\n## ${legacy}\n\n**0:01** Older style\n\n## Other notes\n\n**0:02** Plain bold text\n`;
      memoChanged('text', markdown); MEMO.edText = null; render(false);
      await memoAutoSave();
      return { id, markdown, video: video.id, audio: audio.id };
    });
    await page.reload();
    await page.waitForFunction(() => MEMO.list && REC.list);
    await page.locator(`[data-memo-open="${replay.id}"]`).click();
    const editor = page.locator('.memo-ed .toastui-editor-ww-container');
    const videoLink = editor.locator('a[href^="#recording:"]', { hasText: '0:02' });
    await videoLink.waitFor();
    await page.locator('[data-rec-toggle]').click();
    assert.equal(await page.locator('.rec-list').count(), 0);
    await videoLink.click();
    await page.waitForFunction(({video}) => {
      const clip = document.querySelector(`[data-rec-item="${video}"] video`);
      return clip && !clip.paused && !clip.seeking && clip.currentTime >= 2 && clip.currentTime < 3.5;
    }, replay);
    const audioLink = editor.locator('a[href^="#recording-heading:"]', { hasText: '0:01' });
    await audioLink.press('Enter');
    await page.waitForFunction(({video, audio}) => {
      const clip = document.querySelector(`[data-rec-item="${audio}"] audio`);
      return clip && !clip.paused && !clip.seeking && clip.currentTime >= 1 && clip.currentTime < 2.5
        && document.querySelector(`[data-rec-item="${video}"] video`).paused;
    }, replay);
    assert.equal(await page.evaluate(() => location.hash), '#/memo');
    assert.equal(await page.evaluate(() => MEMO.mt.markdown()), replay.markdown.trimEnd());
    await page.evaluate(() => { MEMO.mode = 'split'; render(false); });
    const preview = page.locator('.memo-preview');
    assert.equal(await preview.locator('a[href^="#recording-heading:"]').count(), 1);
    assert.equal(await preview.locator('p', {hasText:'Plain bold text'}).locator('a').count(), 0);
    if (shots) await page.screenshot({ path: `${shots}/memo-recording-timestamps.png` });
    assert.deepEqual(errors, []);
    console.log('ok: memo-recordings');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
