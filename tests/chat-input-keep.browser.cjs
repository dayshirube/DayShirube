// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// 返事の到着などで画面を描き直しても、書いている入力欄（取り消し履歴）と日本語の変換が途切れないこと。
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');
(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu']);
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  // The fixture server reports no AI CLI, and the chat replaces its input with a notice once that answer arrives.
  // Answer with an available CLI and wait for it, so the result does not depend on how fast the server is.
  await page.route(url => url.pathname === '/api/chat', route => route.fulfill({ json: { sessions: [], running: [], cli: true } }));
  await page.goto((process.argv[4] || 'http://127.0.0.1:8976') + '/#/chat');
  await page.waitForFunction(() => CH.list && !CH.fetching && !CH.stale);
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
  // Text being written survives leaving the page, both right away and when the page dies without a notice.
  const input = page.locator('textarea.chat-input').first();
  const ready = () => page.waitForFunction(() => CH.list && !CH.fetching && !CH.stale);
  await page.evaluate(() => { CH.draft = ''; render(false); });
  await input.fill('書きかけの相談');
  await page.reload(); await ready();
  assert.equal(await input.inputValue(), '書きかけの相談');
  await input.fill('書きかけの相談の続き');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('focus-chat-drafts')).__new === '書きかけの相談の続き');
  // Another window's draft is kept, and an emptied input stays empty.
  await page.evaluate(() => { const all = JSON.parse(localStorage.getItem('focus-chat-drafts')); all.other = '別の窓'; localStorage.setItem('focus-chat-drafts', JSON.stringify(all)); });
  await input.fill('');
  await page.reload(); await ready();
  assert.equal(await input.inputValue(), '');
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('focus-chat-drafts'))), { other: '別の窓' });
  assert.deepEqual(errors, []);
  console.log('ok', v1);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
