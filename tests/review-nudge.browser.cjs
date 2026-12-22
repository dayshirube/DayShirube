// 終業前の棚卸: 設定の「終業の何分前に棚卸を知らせるか」を変えると、保存した画面のまま「棚卸を始める」の出る時刻が変わる。
const assert = require('node:assert/strict');
const launch = require('./browser-launch.cjs');
const origin = process.argv[4];
const setMin = (page, v) => page.locator('[data-set-pref-num="review_notify_minutes"]').evaluate((i, v) => { i.value = String(v); i.dispatchEvent(new Event('change', { bubbles: true })); }, v);
(async () => {
  const b = await launch(); const page = await b.newPage({ viewport: { width: 1280, height: 900 } });
  const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
  const acts = () => page.evaluate(() => [...document.querySelectorAll('[data-day-skill]')].map((x) => x.dataset.daySkill));
  await page.goto(origin + '/?today=2026-12-09&now=16:55#/settings?tab=notify');
  await page.locator('[data-set-pref-num="review_notify_minutes"]').waitFor();
  let saved = page.waitForResponse((r) => r.url().endsWith('/api/settings') && r.request().method() === 'POST'); await setMin(page, 10); await saved; await page.waitForTimeout(500);
  await page.evaluate(() => { location.hash = '#/today'; }); await page.waitForTimeout(1200);
  const a10 = await acts(); console.log('10min @16:55', a10); assert.ok(!a10.includes('review'));
  await page.evaluate(() => { location.hash = '#/settings?tab=notify'; }); await page.locator('[data-set-pref-num="review_notify_minutes"]').waitFor();
  saved = page.waitForResponse((r) => r.url().endsWith('/api/settings') && r.request().method() === 'POST'); await setMin(page, 40); await saved; await page.waitForTimeout(500);
  const panel = page.locator('section.panel', { has: page.locator('[data-set-pref="notify_review"]') });
  await page.evaluate(() => { location.hash = '#/today'; }); await page.waitForTimeout(1200);
  const a40 = await acts(); console.log('40min @16:55', a40); assert.ok(a40.includes('review'));
  await page.locator('[data-day-skill="review"]').evaluate((n) => n.closest('section, .panel, div').scrollIntoView());
  // 時刻で指定: メニューで「時刻で指定」→ 16:50 にすると、16:55 にボタンが出る（終業の何分前より優先）
  await page.evaluate(() => { location.hash = '#/settings?tab=notify'; }); await page.locator('[data-set-pref-num="review_notify_minutes"]').waitFor();
  const pickSave = async (sel) => { const s = page.waitForResponse((r) => r.url().endsWith('/api/settings') && r.request().method() === 'POST');
    await page.locator(sel).locator('xpath=ancestor::div[contains(concat(" ",@class," ")," chat-pick ")][1]').locator('[data-chat-pick]').click(); await page.locator(sel).click(); await s; await page.waitForTimeout(300); };
  await pickSave('[data-set-review-mode="at"]');
  assert.equal(await page.locator('[data-set-pref-num="review_notify_minutes"]').count(), 0);
  // Hour and minute are saved together, once
  const at = page.locator('[data-set-review-at]'); await at.click();
  assert.equal(await page.locator('.ds-field-menu [data-h="11"]').getAttribute('aria-disabled'), 'true');
  saved = page.waitForResponse((r) => r.url().endsWith('/api/settings') && r.request().method() === 'POST');
  await page.locator('.ds-field-menu [data-h="16"]').click(); await page.locator('.ds-field-menu [data-m="50"]').click(); await saved; await page.waitForTimeout(300);
  await page.evaluate(() => { location.hash = '#/today'; }); await page.waitForTimeout(1200);
  assert.equal(await page.evaluate(() => P.preferences.review_notify_at), '16:50');
  assert.ok((await acts()).includes('review'), 'set time 16:50 shows the button at 16:55');
  await page.evaluate(() => { location.hash = '#/settings?tab=notify'; }); await page.locator('[data-set-review-at]').waitFor({ state: 'attached' });
  await pickSave('[data-set-review-mode="end"]');
  await page.locator('[data-set-pref-num="review_notify_minutes"]').waitFor();
  // 元に戻す
  await page.evaluate(() => { location.hash = '#/settings?tab=notify'; }); await page.locator('[data-set-pref-num="review_notify_minutes"]').waitFor();
  saved = page.waitForResponse((r) => r.url().endsWith('/api/settings') && r.request().method() === 'POST'); await setMin(page, 10); await saved;
  assert.deepEqual(errs, []); console.log('review-nudge ok'); await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
