// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// 返事の到着などで画面を描き直しても、書いている入力欄（取り消し履歴）と日本語の変換が途切れないこと。
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');
(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu']);
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('http://127.0.0.1:8976/#/chat');
  const ta = page.locator('textarea.chat-input').first();
  await ta.waitFor(); await ta.click();
  await page.keyboard.type('abc');
  const same = await page.evaluate(() => { const t = document.querySelector('textarea.chat-input'); render(false); const n = document.querySelector('textarea.chat-input'); return { same: n === t, focus: document.activeElement === n, sel: n.selectionStart, ph: !!n.placeholder }; });
  assert.deepEqual(same, { same: true, focus: true, sel: 3, ph: true });
  await page.keyboard.type('d');
  await page.keyboard.press('Meta+z');
  const v1 = await ta.inputValue();
  assert.ok(v1.length < 4, '取り消せる: ' + v1);
  // 会話を切り替えて下書きが変わるときは、新しい入力欄にする
  const sw = await page.evaluate(() => { const t = document.querySelector('textarea.chat-input'); CH.draft = 'other'; render(false); const n = document.querySelector('textarea.chat-input'); return { same: n === t, v: n.value }; });
  assert.deepEqual(sw, { same: false, v: 'other' });
  // IME 中は待つ
  const ime = await page.evaluate(() => { const t = document.querySelector('textarea.chat-input'); t.focus(); t.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); const html = document.querySelector('#view').innerHTML; render(false); const kept = document.querySelector('#view').innerHTML === html; t.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); return kept; });
  assert.equal(ime, true);
  assert.deepEqual(errors, []);
  console.log('ok', v1);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
