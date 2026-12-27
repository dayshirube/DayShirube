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
  page.restores = [];
  await page.addInitScript(items => { for (const [k, v] of Object.entries(items)) if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, storage);
  await page.route(url => url.pathname === '/api/health', route => route.fulfill({ json: {
    workspace: '/example', core: '/example/core', chats: 0, reload: { started: 'same', pending: false }, app_update: page.state } }));
  await page.route(url => url.pathname === '/api/app-update', route => {
    if (route.request().postDataJSON().action === 'install') { page.installs++; Object.assign(page.state, { phase: 'downloading', progress: 0 }); }
    if (route.request().postDataJSON().action === 'restore') { page.restores.push(route.request().postDataJSON().version); Object.assign(page.state, { phase: 'verifying', version: page.state.previous, restoring: true }); }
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
  await page.locator('.upc').getByRole('button', { name: '再試行' }).waitFor();
  await page.finish();
}

async function securityUpdate() {
  const page = await open();
  page.state.security = true;
  await page.goto(origin + '/#/today', { waitUntil: 'commit' });
  await page.step({});
  const card = page.locator('.upc:not(.leaving)'), foot = page.locator('.foot-security');
  const pressFoot = async () => {   // the sidebar shows while the pointer is at the left edge
    await page.mouse.move(8, 300);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.sidebar')).opacity === '1');
    if (shots) await page.screenshot({ path: shots + '/security-later.png' });
    await foot.click();
    await page.mouse.move(700, 300);
  };
  await card.getByText('安全のための更新があります').waitFor();
  assert.deepEqual(await card.getByRole('button').allInnerTexts(), ['あとで', '更新する']);
  assert.equal(await card.getByRole('link').count(), 0);
  if (shots) await page.screenshot({ path: shots + '/security-update.png' });
  // "Later" closes the card for a day; the sidebar keeps it in view and brings it back
  await card.getByRole('button', { name: 'あとで' }).click();
  await page.step({});
  assert.equal(await card.count(), 0);
  await pressFoot();
  await card.waitFor();
  await card.getByRole('button', { name: 'あとで' }).click();
  await page.evaluate(() => { SRVUP.hiddenAt -= 25 * 60 * 60 * 1000; });
  await page.step({});
  await card.waitFor();
  // Someone who went back from this version is not asked again, but can still find it
  await card.getByRole('button', { name: 'あとで' }).click();
  await page.evaluate(() => { SRVUP.hidden = ''; });
  await page.step({ skipped: true });
  assert.equal(await card.count(), 0);
  await pressFoot();
  await page.step({});   // polling must leave the manually reopened card actionable
  await card.getByRole('button', { name: '更新する' }).click();
  assert.equal(page.installs, 1);
  await card.getByText('DayShirube を更新中').waitFor();
  assert.equal(await foot.count(), 0);
  assert.equal(await page.locator('.upc.security').count(), 0);
  await page.finish();
}

// Windows and the release ZIP: the same card, but its button leads to the download page
async function downloadPage() {
  const page = await open();
  const link = 'https://github.com/dayshirube/DayShirube/releases/tag/v99.0.0';
  Object.assign(page.state, { page: link, setup: true });
  await page.goto(origin + '/#/settings?tab=about', { waitUntil: 'commit' });
  await page.step({});
  const card = page.locator('.upc:not(.leaving)'), go = card.getByRole('link', { name: 'ダウンロードページを開く' });
  await card.getByText('99.0.0 のファイルをダウンロードして開くと、更新できます。').waitFor();
  assert.equal(await go.getAttribute('href'), link);
  assert.equal(await go.getAttribute('target'), '_blank');
  assert.equal(await page.locator('[data-set-about]').getByRole('link', { name: '99.0.0 に更新する' }).getAttribute('href'), link);
  if (shots) await page.screenshot({ path: shots + '/download-page.png' });
  await card.getByRole('link', { name: '変更点を見る' }).click();
  assert.equal(await page.locator('.rel-article').getByRole('link', { name: '99.0.0 に更新する' }).getAttribute('href'), link);
  await page.step({ security: true, version: '99.0.1' });
  await card.getByText('安全のための更新があります').waitFor();
  await card.getByText('ダウンロードしたファイルを開いて更新してください。').waitFor();
  await go.waitFor();
  assert.deepEqual(await card.getByRole('button').allInnerTexts(), ['あとで']);
  if (shots) await page.screenshot({ path: shots + '/download-security.png' });
  assert.equal(await page.locator('[data-app-update-install]').count(), 0);
  assert.equal(page.installs, 0);
  await page.finish();
}

// A git checkout: only a security update is announced, with the command to copy
async function gitCheckout() {
  const page = await open({ permissions: ['clipboard-read', 'clipboard-write'] });
  Object.assign(page.state, { phase: 'current', version: null, notes: '', command: 'git -C /example/core pull' });
  await page.goto(origin + '/#/settings?tab=about', { waitUntil: 'commit' });
  await page.step({});
  const card = page.locator('.upc:not(.leaving)'), copy = card.getByRole('button', { name: 'コマンドをコピー' });
  assert.equal(await card.count(), 0);
  assert.equal(await page.locator('[data-app-update-check], [data-app-update-copy]').count(), 0);
  await page.evaluate(() => { window.copied = []; navigator.clipboard.writeText = async text => { window.copied.push(text); }; });
  await page.step({ phase: 'available', version: '99.0.0', security: true, page: 'https://github.com/dayshirube/DayShirube/releases/tag/v99.0.0' });
  await card.getByText('安全上の問題を直した版です。git pull で 99.0.0 に更新してください。').waitFor();
  if (shots) await page.screenshot({ path: shots + '/git-security.png' });
  assert.deepEqual((await card.getByRole('button').allInnerTexts()).map(t => t.trim()), ['あとで', 'コマンドをコピー']);
  assert.equal(await page.locator('[data-app-update-install], [data-app-update-page]').count(), 0);
  await copy.click();
  await page.getByText('コマンドをコピーしました。ターミナルに貼り付けて実行してください').waitFor();
  assert.deepEqual(await page.evaluate(() => window.copied), ['git -C /example/core pull']);
  await page.finish();
}

// Libraries are listed in a git checkout only; a release does not even ask for them
async function librariesOnlyInCheckout() {
  const page = await open();
  page.state = null;
  let asked = 0;
  await page.route(url => url.pathname === '/api/deps', route => { asked++; return route.fulfill({ json: { items: [{ name: 'marked', version: '1.0.0', status: 'ok' }], counts: {} } }); });
  await page.goto(origin + '/#/settings?tab=developer', { waitUntil: 'commit' });
  await page.locator('.set-developer').waitFor();
  for (const git of [true, false]) {
    await page.evaluate(async git => { D.bridge.git = git; DEPS = null; await loadDeps(); render(false); }, git);
    const before = asked;
    assert.equal(await page.locator('.deps-sec').count(), git ? 1 : 0);
    await page.evaluate(() => loadDeps());
    assert.equal(asked, git ? before + 1 : before);
  }
  await page.finish();
}

async function goingBack() {
  const page = await open();
  Object.assign(page.state, { current: '99.0.0', version: null, phase: 'current', previous: '1.0.0', notes: '' });
  await page.goto(origin + '/#/settings?tab=about', { waitUntil: 'commit' });
  await page.step({});
  const card = page.locator('.upc:not(.leaving)'), row = page.locator('[data-set-about] [data-app-restore]');
  await row.getByText('前の版（1.0.0）に戻す').waitFor();
  if (shots) await page.screenshot({ path: shots + '/restore-row.png' });
  await row.click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByText('DayShirube 1.0.0 に戻しますか？').waitFor();
  if (shots) await page.screenshot({ path: shots + '/restore-ask.png' });
  assert.deepEqual(page.restores, []);
  await dialog.getByRole('button', { name: '戻す', exact: true }).click();
  await card.getByText('前の版に戻しています').waitFor();
  assert.deepEqual(page.restores, ['1.0.0']);
  assert.equal(await row.count(), 0);
  assert.equal(await card.locator('.upc-steps li:visible').count(), 3);   // no download
  await page.step({ phase: 'waiting' });
  await card.getByText('実行中のチャットなどが終わると、前の版に戻します。').waitFor();
  if (shots) await card.screenshot({ path: shots + '/restoring.png' });
  await page.step({ phase: 'error', error: 'install' });
  await card.getByText('前の版に戻せませんでした').waitFor();
  await page.step({ phase: 'installing', error: null });
  // Back on the old version: the version they left is not suggested, but Settings still has it
  await page.step({ phase: 'available', current: '1.0.0', version: '99.0.0', previous: null, restoring: false, skipped: true });
  await card.getByText('DayShirube 1.0.0 に戻しました').waitFor();
  assert.equal(await card.getByRole('button', { name: '変更点を見る' }).count(), 0);
  await card.locator('[data-srv-hide]').click();
  await page.reload();
  await page.step({});
  assert.equal(await card.count(), 0);
  await page.locator('[data-set-about]').getByRole('button', { name: '99.0.0 に更新する' }).waitFor();
  await page.step({ version: '99.0.1', skipped: false });   // a newer one is suggested again
  await card.getByText('1.0.0 から 99.0.1 へ更新できます。').waitFor();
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
  // Asked again until it holds: a repaint of the article in between gives up the decoding of the pictures it replaces
  await page.waitForFunction(async () => (await Promise.all([...document.querySelectorAll('.rel-body img')].map(el => el.decode().then(() => true, () => false)))).every(Boolean));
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
  for (const pair of [[wholeUpdate, newsAfterUpdate], [closedCardStaysReachable, articles], [goingBack, securityUpdate], [librariesOnlyInCheckout, downloadPage], [gitCheckout]]) {
    await Promise.all(pair.map(run => run().catch(error => { error.message = run.name + ': ' + error.message; throw error; })));
  }
  console.log('ok app-update');
})().catch(error => { console.error(error); process.exit(1); });
