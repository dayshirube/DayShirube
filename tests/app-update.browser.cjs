// Run with tests/code-viewer-server.py. The update card and the release notes, with a pretended newer version.
// Optional 5th argument: directory for the guide pictures.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');
const origin = process.argv[4] || 'http://127.0.0.1:8976', shots = process.argv[5];
const notes = 'English text.\n\nChecksum in `SHA256SUMS`.\n\n## 日本語\n\n新しい版の説明です。<img src="https://example.com/x.png">\n\n### そのほか\n\n' + Array.from({ length: 8 }, (_, i) => `- 変更${i + 1}`).join('\n') + '\n\n### 直したこと\n\n' + Array.from({ length: 6 }, (_, i) => `- 修正${i + 1}`).join('\n') + '\n\n照合用は `SHA256SUMS` にあります。';

async function open(options = {}, storage = {}) {
  const browser = await launchChromium();   // the single-process test Chromium allows one page per browser
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce', locale: 'ja-JP', ...options });
  page.setDefaultTimeout(10000);
  page.errors = [];
  page.on('pageerror', error => page.errors.push(error.message));
  page.state = { current: '1.0.0', version: '99.0.0', phase: 'available', error: null, progress: null, notes };
  page.installs = 0;
  await page.addInitScript(items => { for (const [k, v] of Object.entries(items)) if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, storage);
  await page.route(url => url.pathname === '/api/health', route => route.fulfill({ json: {
    workspace: '/example', core: '/example/core', chats: 0, reload: { started: 'same', pending: false }, app_update: page.state } }));
  await page.route(url => url.pathname === '/api/app-update', route => {
    if (route.request().postDataJSON().action === 'install') { page.installs++; Object.assign(page.state, { phase: 'downloading', progress: 0 }); }
    return route.fulfill({ json: page.state });
  });
  page.step = async change => { if (page.state) Object.assign(page.state, change); await page.waitForFunction(() => typeof srvUpCheck === 'function' && document.querySelector('#view')?.childElementCount); await page.evaluate(() => srvUpCheck()); };
  page.finish = async () => { assert.deepEqual(page.errors, []); await browser.close(); };
  return page;
}

async function wholeUpdate() {
  const page = await open();
  await page.goto(origin + '/#/settings?tab=about', { waitUntil: 'commit' });
  const card = page.locator('.upc:not(.leaving)');
  await page.step({});
  await card.getByText('1.0.0 から 99.0.0 へ更新できます。').waitFor();
  if (shots) await card.screenshot({ path: shots + '/mac-app-update.png' });

  // The text of the coming version, in the language of the screen and without pictures from elsewhere
  await card.getByRole('link', { name: '変更点を見る' }).click();
  const article = page.locator('.rel-article');
  await article.getByText('新しい版の説明です。').waitFor();
  assert.equal(await card.count(), 0);
  assert.doesNotMatch(await article.innerText(), /English text|SHA256SUMS/);
  assert.equal(await article.locator('img').count(), 0);
  // A long list folds after five lines and stays open through a repaint; a single leftover line is not worth a fold
  const fold = article.locator('.rel-fold');
  assert.equal(await fold.count(), 1);
  assert.equal(await article.getByText('変更5', { exact: true }).isVisible(), true);
  assert.equal(await article.getByText('変更6', { exact: true }).isVisible(), false);
  assert.equal(await article.getByText('修正6', { exact: true }).isVisible(), true);
  await fold.getByText('ほか 3 件').click();
  await article.getByText('変更8', { exact: true }).waitFor();
  await page.evaluate(() => render(false));
  assert.equal(await article.getByText('変更8', { exact: true }).isVisible(), true);
  assert.equal(await article.locator('.rel-all').getAttribute('href'), 'https://github.com/dayshirube/DayShirube/blob/v99.0.0/CHANGELOG.md');

  await article.getByRole('button', { name: '99.0.0 に更新する' }).click();
  assert.equal(page.installs, 1);
  await card.waitFor();
  const first = await card.elementHandle();
  const progress = card.getByRole('progressbar');
  for (const value of [12, 64]) {
    await page.step({ progress: value });
    assert.equal(await progress.getAttribute('aria-valuenow'), String(value));
    assert.equal(await card.locator('.upc-percent').innerText(), value + '%');
  }
  if (shots) await card.screenshot({ path: shots + '/mac-app-updating.png' });
  for (const [i, phase] of ['downloading', 'verifying', 'waiting', 'installing'].entries()) {
    await page.step({ phase, progress: null });
    assert.equal(await card.getAttribute('data-phase'), phase);
    assert.equal(await card.locator('.upc-steps .done').count(), i);
    assert.equal(await card.locator('[aria-current="step"]').getAttribute('data-step'), phase);
    assert.equal(await card.getByRole('button').count(), 0);   // nothing to press while it works
  }
  await page.step({ phase: 'current', current: '99.0.0', version: null, notes: '' });
  await card.getByText('DayShirube 99.0.0 に更新しました').waitFor();
  assert.equal(await first.evaluate(el => el === document.querySelector('.upc')), true);   // the same card all the way
  await page.step({});
  assert.equal(await card.getAttribute('data-phase'), 'done');
  await card.getByRole('button', { name: '再読み込み' }).waitFor();
  await page.finish();
}

async function closedCardStaysReachable() {
  const page = await open();
  await page.goto(origin + '/#/settings?tab=about', { waitUntil: 'commit' });
  await page.step({});
  await page.locator('.upc [data-srv-hide]').click();
  await page.step({});
  assert.equal(await page.locator('.upc').count(), 0);
  await page.locator('[data-set-about]').getByRole('button', { name: '99.0.0 に更新する' }).waitFor();
  await page.step({ phase: 'error', error: 'install' });
  await page.locator('.upc').getByRole('button', { name: 'もう一度試す' }).waitFor();
  await page.finish();
}

async function articles() {
  const page = await open();
  page.state = null;   // not the Mac release: articles only
  await page.goto(origin + '/#/settings?tab=about', { waitUntil: 'commit' });
  const about = page.locator('[data-set-about]');
  await about.getByText('リリースノート').waitFor();
  await page.waitForFunction(() => RELEASES.list?.length);
  if (shots) await page.screenshot({ path: shots + '/about.png' });
  await about.locator('[data-release-open]').click();
  const version = await page.evaluate(() => D.bridge.version);
  const hero = page.locator('.rel-hero');
  await hero.getByText(version, { exact: true }).waitFor();
  assert.equal(await hero.locator('.rel-tag').innerText(), '使用中');
  await page.locator('.rel-rail').getByText('1.11.0', { exact: true }).click();
  await page.locator('.rel-body h2').first().waitFor();
  if (shots) await page.screenshot({ path: shots + '/release-notes.png' });
  assert.ok(await page.locator('.rel-body img').evaluateAll(async els => (await Promise.all(els.map(el => el.decode().then(() => true, () => false)))).every(Boolean)));
  await page.goBack();
  await hero.getByText(version, { exact: true }).waitFor();
  await page.locator('[data-set-tab="about"]').click();   // the tab leads back from an article
  await about.waitFor();
  await page.finish();
}

async function newsAfterUpdate() {
  const page = await open({}, { 'release-seen': '1.0.0' });
  page.state = null;
  await page.goto(origin + '/#/today', { waitUntil: 'commit' });
  const news = page.locator('.upc[data-phase="news"]');
  await news.waitFor();
  await page.step({});
  assert.equal(await news.count(), 1);   // the regular check leaves it alone
  await news.getByRole('link', { name: '変更点を見る' }).click();
  await page.locator('.rel-article').waitFor();
  await page.goto(origin + '/#/today', { waitUntil: 'commit' });
  await page.reload();
  await page.waitForTimeout(1800);
  assert.equal(await news.count(), 0);   // only once
  await page.finish();
}

(async () => {
  // Two at a time: more browsers loading at once time out on a busy machine
  for (const pair of [[wholeUpdate, newsAfterUpdate], [closedCardStaysReachable, articles]]) {
    await Promise.all(pair.map(run => run().catch(error => { error.message = run.name + ': ' + error.message; throw error; })));
  }
  console.log('ok app-update');
})().catch(error => { console.error(error); process.exit(1); });
