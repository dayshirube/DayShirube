// 「はじめに」を AI なしで進める: 名前・勤務時間・会議と、大枠・メンバーを画面で入力する（app/js/features/start.js）。
// 新しいワークスペースの試験サーバーで:  node tests/start-form.browser.cjs <playwright-core> [chromium|-] [URL] [スクリーンショットの保存先]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8799';
  const shot = process.argv[5];
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1280, height: 1100 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/start`);
  await page.waitForSelector('.start-list');
  const first = page.locator('.start-step').first();
  assert.match(await first.innerText(), /勤務時間|Work hours/);

  const form = page.locator('[data-start-form=basics]');   // 済むまでは押さなくても開いている
  assert.equal(await first.locator('[data-start-act]', { hasText: /ここで入力する|Fill in here/ }).count(), 0);
  assert.equal(await page.locator('[data-start-act]', { hasText: /AI に頼む|Ask AI/ }).count(), 0);   // AI が無いときは出さない
  await form.locator('[name=name]').fill('田中');
  for (const [part, value] of [["hour", "09"], ["minute", "30"]]) {   // 勤務時間は設定と同じ時・分のメニュー
    const picker = form.locator(`[data-set-work-time=work_start] .set-work-${part}`);
    await picker.getByRole('button').click();
    await picker.getByRole('option', { name: value, exact: true }).click();
  }
  assert.equal(await form.locator('[name=work_start]').inputValue(), '09:30');
  const frequency = form.locator('[data-start-frequency]').first();
  const frequencyButton = frequency.getByRole('button', { name: /会議の頻度|Meeting frequency/ });
  await frequencyButton.click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await frequency.locator('[name=freq]').inputValue(), 'tue');
  assert.match(await frequencyButton.innerText(), /火曜日|Tuesday/);
  assert.equal(await frequencyButton.getAttribute('aria-expanded'), 'false');
  assert.equal(await frequencyButton.evaluate(button => button === document.activeElement), true);
  await form.locator('.start-meet [name=start]').fill('10:00');
  await form.locator('.start-meet [name=end]').fill('11:00');
  await form.locator('.start-meet [name=title]').fill('チーム定例');
  await form.locator('[data-start-row]').click();
  assert.equal(await form.locator('.start-meet').count(), 2);
  const second = form.locator('.start-meet').nth(1);
  assert.equal(await second.locator('[name=freq]').inputValue(), 'daily');
  assert.equal(await second.getByRole('button', { name: /会議の頻度|Meeting frequency/ }).getAttribute('aria-expanded'), 'false');
  assert.equal(await frequency.locator('[name=freq]').inputValue(), 'tue');
  const savedBasics = page.waitForResponse(res => res.url().endsWith('/api/start') && res.request().method() === 'POST');
  await form.locator('button[type=submit]').click();
  const basics = await savedBasics;
  assert.ok(basics.ok());
  assert.deepEqual(basics.request().postDataJSON().meetings, [
    { freq: 'tue', start: '10:00', end: '11:00', title: 'チーム定例' },
  ]);
  await page.waitForSelector('[data-start-form=basics]', { state: 'detached' });
  await page.waitForFunction(() => document.querySelector('.start-step')?.classList.contains('done'));
  assert.match(await first.innerText(), /09:30/);   // 選んだ時刻で保存された

  const proj = page.locator('.start-step').nth(1);
  await page.locator('[data-start-form=project] [name=name]').fill('新サービスの立ち上げ');
  await page.locator('[data-start-form=project] button[type=submit]').click();
  await page.waitForFunction(() => document.querySelectorAll('.start-step')[1]?.classList.contains('done'));
  assert.equal(await page.locator('[data-start-form=project] [name=name]').inputValue(), '');   // 続けて足せる
  assert.match(await proj.locator('.start-chips').first().innerText(), /新サービスの立ち上げ/);

  await page.locator('[data-start-form=person] [name=name]').fill('佐藤さん');
  await page.locator('[data-start-form=person] [name=relation]').fill('上司');
  await page.locator('[data-start-form=person] button[type=submit]').click();
  await page.waitForFunction(() => /1人|People: 1/.test(document.querySelectorAll('.start-step')[1]?.innerText || ''));
  assert.match(await proj.innerText(), /佐藤さん/);
  if (shot) await page.screenshot({ path: shot, fullPage: true });
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('start-form: ok');
})().catch((e) => { console.error(e); process.exit(1); });
