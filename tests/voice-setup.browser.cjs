// Settings > AI: getting local dictation ready with one press, or from files, against a stand-in for tools/voice_setup.py.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const shots = process.argv[5] || process.env.SHOTS || '';
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [], sent = [];
    page.on('pageerror', error => errors.push(error.message));
    const files = [
      { id: 'tool', name: 'whisper-bin-x64.zip', url: 'https://example.com/whisper-bin-x64.zip', size: 4000, ready: false },
      { id: 'model', name: 'ggml-large-v3-turbo-q5_0.bin', url: 'https://example.com/ggml-large-v3-turbo-q5_0.bin', size: 9000, ready: false },
    ];
    let prep = { running: false, step: '', done: 0, total: 0, error: '' }, runtime = 'https://example.com/runtime.exe', refuse = '', hold = null;
    const status = () => ({ ready: files.every(f => f.ready), cli: files[0].ready, model: files[1].ready, can_prepare: true, files, runtime_url: runtime, prep });
    await page.route('**/api/voice', route => {
      if (route.request().postDataJSON().action === 'prepare') prep = { running: true, step: 'model', done: 50, total: 200, error: '' };
      return route.fulfill({ json: status() });
    });
    await page.route('**/api/voice/file', async route => {
      const size = route.request().postDataBuffer().length;
      sent.push(size);
      if (hold) await hold;
      if (refuse) return route.fulfill({ status: 400, json: { error: refuse } });
      files.find(f => f.size === size).ready = true;
      return route.fulfill({ json: status() });
    });
    const panel = page.locator('[data-voice-setup]'), toast = page.locator('#toast.show');
    const choose = list => page.locator('[data-voice-input]').setInputFiles(list.map(([name, size]) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.alloc(size) })));
    const shot = async (name) => { if (shots) { await panel.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${shots}/voice-setup-${name}.png` }); } };

    await page.goto(origin + '/#/settings?tab=ai');
    await panel.locator('[data-voice-prepare]').waitFor();
    assert.equal(await panel.locator('.voice-setup-files li').count(), 2);
    assert.match(await panel.innerText(), /Visual C\+\+/);
    assert.equal(await panel.locator('.voice-setup-files a').first().getAttribute('href'), files[0].url);
    await shot('start');
    runtime = '';

    // One press: progress, then an error that names the other way
    await panel.locator('[data-voice-prepare]').click();
    await panel.getByText('音声入力のモデルを取り寄せています… 25%').waitFor();
    assert.equal(await panel.locator('[data-voice-files]').isDisabled(), true);
    prep = { running: false, step: 'error', done: 0, total: 200, error: '配布元につながりませんでした。別の PC などで取り寄せたファイルからも入れられます' };
    await panel.getByText('配布元につながりませんでした').waitFor();
    assert.equal(await panel.locator('[data-voice-files]').isEnabled(), true);
    await shot('error');

    // A file that is not on the list never leaves the page; an altered one is refused by the server
    await choose([['notes.txt', 12]]);
    await toast.getByText('このファイルは使えません').waitFor();
    assert.deepEqual(sent, []);
    refuse = 'ファイルの中身が公開されているものと一致しません。取り寄せ直してください';
    await choose([['ggml.bin', 9000]]);
    await toast.getByText('一致しません').waitFor();
    await panel.locator('[data-voice-files]:enabled').waitFor();
    refuse = '';

    // Both files at once, in any order and under any name
    prep = { running: false, step: '', done: 0, total: 0, error: '' };
    let release; hold = new Promise(resolve => { release = resolve; });
    sent.length = 0;
    await choose([['model (1).bin', 9000], ['tool.zip', 4000]]);
    await panel.getByText('ファイルを取り込んでいます').waitFor();
    assert.equal(await panel.locator('[data-voice-prepare]').isDisabled(), true);
    release();
    await panel.getByText('準備済み').waitFor();
    assert.deepEqual(sent, [9000, 4000]);
    assert.equal(await panel.locator('button').count(), 0);
    assert.equal(await page.evaluate(() => WHISPER.ready), true);
    await shot('ready');

    files.forEach(f => { f.ready = false; });
    await page.setViewportSize({ width: 390, height: 800 });
    await page.reload();
    await panel.locator('[data-voice-prepare]').waitFor();
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'fits a narrow window');
    await shot('narrow');
    assert.deepEqual(errors, []);
    console.log('voice-setup: ok');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
