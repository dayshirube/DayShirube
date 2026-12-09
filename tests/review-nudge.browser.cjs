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
  // 元に戻す
  await page.evaluate(() => { location.hash = '#/settings?tab=notify'; }); await page.locator('[data-set-pref-num="review_notify_minutes"]').waitFor();
  saved = page.waitForResponse((r) => r.url().endsWith('/api/settings') && r.request().method() === 'POST'); await setMin(page, 10); await saved;
  assert.deepEqual(errs, []); console.log('review-nudge ok'); await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
