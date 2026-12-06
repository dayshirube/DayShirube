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

  assert.deepEqual(errors, []);
  await browser.close();
  console.log('ok: secrets-lock');
})().catch((e) => { console.error(e); process.exit(1); });
