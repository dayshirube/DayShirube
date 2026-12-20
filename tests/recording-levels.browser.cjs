// On a test server: node tests/recording-levels.browser.cjs <playwright-core> [chromium|-] [URL] [screenshot folder]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const shots = process.argv[5];
  const browser = await launchChromium(['--autoplay-policy=no-user-gesture-required']);
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.addInitScript(() => {
      window.recordingInputs = {};
      const tone = (input, volume) => {
        const ac = new AudioContext(), oscillator = ac.createOscillator(), gain = ac.createGain(), output = ac.createMediaStreamDestination();
        gain.gain.value = volume;
        window.recordingInputs[input] = gain.gain;
        oscillator.connect(gain).connect(output); oscillator.start();
        return output.stream;
      };
      navigator.mediaDevices.getUserMedia = async () => {
        if (window.denyRecordingMic) throw new DOMException('Denied', 'NotAllowedError');
        return tone('mic', 0.35);
      };
      navigator.mediaDevices.getDisplayMedia = async () => {
        const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180;
        const context = canvas.getContext('2d');
        let frame = 0;
        setInterval(() => { context.fillStyle = `hsl(${frame++ * 7} 60% 50%)`; context.fillRect(0, 0, 320, 180); }, 60);
        const stream = canvas.captureStream(15);
        if (window.shareRecordingAudio) stream.addTrack(tone('system', 0).getAudioTracks()[0]);
        return stream;
      };
    });
    await page.goto(`${base}/#/memo`);
    await page.waitForFunction(() => MEMO.list && REC.list);
    await page.evaluate(() => memoNew());
    const bar = page.locator('#recBar');
    const levels = bar.locator('meter');
    const stop = async () => {
      const id = await page.evaluate(() => REC.cur.id);
      await bar.locator('[data-rec-stop]').click();
      await bar.waitFor({ state: 'detached' });
      await page.waitForFunction(id => REC.list?.some(clip => clip.id === id && clip.status === 'done' && clip.size > 0), id);
    };
    const micMoves = () => page.waitForFunction(() => document.querySelector('[data-rec-level="mic"]')?.value > 40);

    await page.locator('[data-rec-start="mic"]').click();
    await micMoves();
    assert.equal(await levels.count(), 1);
    await stop();

    await page.locator('[data-rec-start="video"]').click();
    await micMoves();
    assert.equal(await levels.count(), 1);
    await bar.getByText('未共有', { exact: true }).waitFor();
    await stop();

    await page.evaluate(() => { window.shareRecordingAudio = true; });
    await page.locator('[data-rec-start="video"]').click();
    await micMoves();
    assert.equal(await bar.locator('[data-rec-level="system"]').evaluate(meter => meter.value), 0);
    if (shots) await bar.screenshot({ path: `${shots}/memo-recording-levels.png` });
    await page.evaluate(() => { recordingInputs.mic.value = 0; recordingInputs.system.value = 0.4; location.hash = '#/today'; });
    await page.waitForFunction(() => document.querySelector('[data-rec-level="mic"]')?.value < 5
      && document.querySelector('[data-rec-level="system"]')?.value > 40);
    await page.setViewportSize({ width: 360, height: 700 });
    const bounds = await bar.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 360);
    if (shots) await bar.screenshot({ path: `${shots}/memo-recording-levels-narrow.png` });
    await stop();

    await page.evaluate(() => { window.denyRecordingMic = true; location.hash = '#/memo'; });
    await page.locator('[data-rec-start="video"]').click();
    await bar.getByText('利用不可', { exact: true }).waitFor();
    assert.equal(await levels.count(), 1);
    assert.equal(await levels.first().getAttribute('data-rec-level'), 'system');
    await page.evaluate(() => { recordingInputs.system.value = 0.4; });
    await page.waitForFunction(() => document.querySelector('[data-rec-level="system"]')?.value > 40);
    await stop();
    assert.deepEqual(errors, []);
    console.log('ok: recording-levels');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
