// 秘密の保管庫のパスワード（任意）: 付ける → 鍵をかける → 表示でパスワードを聞く → まちがい → 正しく開ける → 外す（app/js/features/secrets.js）。
// 試験サーバーで:  node tests/secrets-lock.browser.cjs <playwright-core> [chromium|-] [URL]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => typeof secPanel === 'function' && typeof SEC === 'object');
  const post = (body) => page.evaluate((b) => api('/api/secrets', b), body);
  await post({ action: 'set', name: 'test-token', value: 'value-12345' });

  await page.evaluate(() => memoNew());
  await page.locator('#memoTitle').fill('Vault test');
  await page.locator('[data-sec-insert]').click();
  const secret = page.locator('dialog.sec-dlg[open]');
  const japanese = '審査用パスワード';
  await secret.locator('[name=sname]').fill(japanese);
  await secret.locator('[name=svalue]').fill('dummy-content');
  await secret.locator('button[value=ok]').click();
  await secret.waitFor({ state: 'detached' });
  await page.waitForFunction((name) => MEMO.cur.text.trim() === `🔒『${name}』`, japanese);
  await page.locator('.memo-note-actions [data-chat-pick]').click();
  await page.locator('[data-memo-save]').click();
  await page.waitForFunction(() => MEMO.cur.id && !MEMO.cur.dirty);
  const memoId = await page.evaluate(() => MEMO.cur.id);
  await page.locator('.memo-mode-pick [data-chat-pick]').click();
  await page.locator('[data-memo-mode="view"]').click();
  await page.locator(`.memo-preview [data-sec-ref="${japanese}"]`).click();
  const eye = page.locator('#secPop [data-pop-show]');
  assert.equal(await eye.getAttribute('aria-label'), '表示');
  await eye.click();
  await page.locator('#secPop [data-pop-show][aria-label="隠す"] svg').waitFor();
  await page.waitForSelector('#secPop .sec-row-v.shown');
  assert.equal(await page.locator('#secPop .sec-row-v').innerText(), 'dummy-content');
  await page.keyboard.press('Escape');

  // 付ける
  await page.evaluate(() => secPanel());
  await page.locator('.sec-panel [data-sec-lock]').click();
  const add = page.locator('dialog.sec-pw');
  await add.locator('[name=password]').fill('pass1234');
  await add.locator('[name=password2]').fill('pass1234');
  await add.locator('button[value=ok]').click();
  await page.waitForSelector('.sec-panel [data-sec-lock-now]');
  assert.match(await page.locator('.sec-panel [data-sec-lock]').innerText(), /オン|on/);

  // 鍵をかける → 表示でパスワードを聞く
  await page.locator('.sec-panel [data-sec-lock-now]').click();
  await page.waitForSelector('.sec-panel [data-sec-lock-now]', { state: 'detached' });
  await page.waitForSelector('.sec-panel [data-sec-show="test-token"]');
  await page.locator('.sec-panel [data-sec-show="test-token"]').click();
  const un = page.locator('dialog.sec-pw');
  await un.waitFor();
  await un.locator('[name=password]').fill('wrong');
  await un.locator('button[value=ok]').click();
  await page.waitForSelector('dialog.sec-pw .sec-err:not([hidden])');
  await un.locator('[name=password]').fill('pass1234');
  await un.locator('button[value=ok]').click();
  await page.waitForSelector('.sec-panel [data-sec-v="test-token"].shown');
  assert.equal(await page.locator('.sec-panel [data-sec-v="test-token"]').innerText(), 'value-12345');

  // 開いている間は聞かない
  assert.equal((await post({ action: 'get', name: 'test-token' })).value, 'value-12345');

  // 外す
  await page.locator('.sec-panel [data-sec-lock]').click();
  await page.locator('dialog.sec-dlg button[value=off]').click();
  const off = page.locator('dialog.sec-pw');
  await off.locator('[name=current]').fill('pass1234');
  await off.locator('button[value=ok]').click();
  await page.waitForFunction(() => SEC.lock && SEC.lock.on === false);
  await post({ action: 'delete', name: 'test-token' });
  await post({ action: 'delete', name: japanese });
  await page.evaluate((id) => api('/api/memo', { action: 'delete', id }), memoId);

  assert.deepEqual(errors, []);
  await browser.close();
  console.log('ok: secrets-lock');
})().catch((e) => { console.error(e); process.exit(1); });
