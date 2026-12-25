// 設定の「見た目」: 着せ替え（kind: skin のパック）を選ぶ・公式の着せ替えを入れる・AI に頼む・差し色・明るさ・文字の大きさ・保存（data/ui.yaml の skin・accent・theme・text_size）を確かめる（docs/screens.md）
// 起動: node tests/look.browser.cjs <playwright-core> - http://127.0.0.1:<試験用 serve のポート> [スクリーンショットの置き場]
// 試験用ワークスペースでオーロラ（skin-aurora）を入れておく（pack on skin-aurora --yes）。最後に標準・着せ替えの色に戻す
// Setup: pack on skin-aurora --yes
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const origin = process.argv[4] || 'http://127.0.0.1:8770', out = process.argv[5];
  const b = await launchChromium();
  const p = await b.newPage({ viewport: { width: 1200, height: 860 }, reducedMotion: 'reduce', colorScheme: 'light' });
  p.setDefaultTimeout(6000);
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const accent = () => p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  const saved = (part) => p.waitForResponse((r) => r.url().endsWith('/api/ui') && (r.request().postData() || '').replace(/\s/g, '').includes(part));   // 読み直す前に、その値の保存を待つ
  const page = async () => p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--page').trim());

  // 標準・着せ替えの色から始める（試験用ワークスペースの前の状態に左右されない）
  assert.ok((await p.request.post(origin + '/api/ui', { data: { skin: '', accent: '', theme: '', text_size: 'standard' }, headers: { 'X-Focus': '1' } })).ok());
  // 着せ替えの CSS は、選ぶまで読まない（/packs.css に入らない）
  assert.ok(!(await (await p.request.get(origin + '/packs.css')).text()).includes('pack skin-aurora'), 'skin is not bundled');
  await p.goto(origin + '/#/settings?tab=look');
  await p.locator('.look-skin[data-look-skin=""]').waitFor();
  assert.equal(await p.locator('.look-skin[data-look-skin=""]').getAttribute('aria-pressed'), 'true');
  assert.equal(await accent(), '#2a78d6');

  // オーロラを選ぶと、すぐ着せ替わる
  await Promise.all([saved('"skin":"skin-aurora"'), p.locator('.look-skin[data-look-skin="skin-aurora"]').click()]);
  await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#08756f');
  assert.equal(await page(), '#ecf4f7');
  assert.equal(await p.locator('#skinCss').getAttribute('href'), '/skin/skin-aurora.css');

  // 差し色は着せ替えの色より強い。暗いテーマでは暗い用の色
  await Promise.all([saved('"accent":"green"'), p.locator('[data-look-accent="green"]').click()]);
  await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#2b8a4b');
  assert.equal(await page(), '#ecf4f7', 'skin background stays');
  if (out) await p.screenshot({ path: out + '/look-light.png' });
  await p.emulateMedia({ colorScheme: 'dark' }); await p.waitForTimeout(200);
  assert.equal(await accent(), '#42a865');
  if (out) await p.screenshot({ path: out + '/look-dark.png' });
  await p.emulateMedia({ colorScheme: 'light' });

  // 読み直しても残る（ui.yaml に保存）
  await p.reload(); await p.locator('.look-skin.on').waitFor();
  assert.equal(await p.locator('.look-skin.on').getAttribute('data-look-skin'), 'skin-aurora');
  assert.equal(await p.locator('.look-ac.on').getAttribute('data-look-accent'), 'green');
  assert.equal(await accent(), '#2b8a4b');

  await Promise.all([saved('"accent_scope":"screen"'), p.locator('[data-look-scope="screen"]').click()]);
  assert.notEqual(await page(), '#ecf4f7');
  await p.reload();
  await p.locator('[data-look-scope="screen"].on').waitFor();
  assert.equal(await accent(), '#2b8a4b');
  assert.ok(await p.locator('html[data-tint]').count());
  await Promise.all([saved('"accent_scope":""'), p.locator('[data-look-scope=""]').click()]);
  assert.equal(await page(), '#ecf4f7');

  // 戻す
  await p.locator('[data-look-accent=""]').click();
  await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#08756f');
  await p.locator('.look-skin[data-look-skin=""]').click();
  await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#2a78d6');
  assert.equal(await p.evaluate(() => document.documentElement.dataset.accent), undefined);
  assert.equal(await p.locator('#skinCss').getAttribute('href'), null);

  // 文字の大きさ: 本体の文字が倍率で大きくなり、読み直しても残る
  const bodyFs = () => p.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
  const fs0 = await bodyFs();
  await Promise.all([saved('"text_size":"large"'), p.locator('[data-look-text="large"]').click()]);
  await p.waitForFunction(() => document.documentElement.dataset.text === 'large');
  assert.ok(Math.abs(await bodyFs() - fs0 * 1.1) < 0.05, 'text grows by 1.1');
  if (out) await p.screenshot({ path: out + '/look-text-large.png' });
  await p.reload(); await p.locator('[data-look-text="large"].on').waitFor();
  assert.equal(await p.evaluate(() => document.documentElement.dataset.text), 'large');
  await p.locator('[data-look-text="standard"]').click();
  await p.waitForFunction(() => !document.documentElement.dataset.text);
  assert.equal(await bodyFs(), fs0);

  // 明るさ: 暗いを選ぶと OS が明るくても暗くなり、読み直しても残る。「自動」で OS に戻る
  await Promise.all([saved('"theme":"dark"'), p.locator('[data-look-theme="dark"]').click()]);
  await p.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  assert.equal(await page(), '#0d0d0d');
  await p.reload(); await p.locator('[data-look-theme="dark"].on').waitFor();
  assert.equal(await page(), '#0d0d0d');
  await p.locator('[data-look-theme=""]').click();
  await p.waitForFunction(() => !document.documentElement.hasAttribute('data-theme'));
  assert.equal(await page(), '#f4f4f1');
  assert.equal(await p.evaluate(() => localStorage.getItem('focus-theme')), null);
  assert.equal(await p.locator('.topbar #themeBtn').count(), 0);
  assert.ok(await p.locator('.topbar #filters [data-proj]').count());
  await Promise.all([saved('"theme":"light"'), p.locator('[data-look-theme="light"]').click()]);
  await p.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  await p.evaluate(() => localStorage.clear());
  await p.reload(); await p.locator('[data-look-theme="light"].on').waitFor();
  await Promise.all([saved('"theme":""'), p.locator('[data-look-theme=""]').click()]);
  await p.waitForFunction(() => !document.documentElement.hasAttribute('data-theme'));

  await p.keyboard.press('ControlOrMeta+k');
  await p.locator('#cmdk input').fill('theme');
  await p.getByRole('option', { name: 'テーマ切替', exact: true }).click();
  await p.locator('[data-look-theme="dark"].on').waitFor();
  await p.locator('[data-look-theme=""]').click();
  await p.waitForFunction(() => !document.documentElement.hasAttribute('data-theme'));

  // まだ入れていない公式の着せ替えも並び、押すと入れて選ぶ
  assert.ok((await p.request.post(origin + '/api/packs', { data: { id: 'skin-grove', enabled: false }, headers: { 'X-Focus': '1' } })).ok());
  await p.reload(); await p.locator('.look-skin.add[data-look-add="skin-grove"]').waitFor();
  await p.locator('[data-look-add="skin-grove"]').click();
  await p.locator('.look-skin.on[data-look-skin="skin-grove"]').waitFor();
  await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#386728');
  if (out) await p.screenshot({ path: out + '/look-add.png' });
  await p.locator('.look-skin[data-look-skin=""]').click();
  await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#2a78d6');

  // 「AI に頼む」: チャットの下書きに make-pack の依頼が入る（送るのは本人）
  await p.locator('[data-look-ai]').click();
  await p.locator('#screenChat .chat-input').waitFor();
  assert.match(new URL(p.url()).hash, /^#\/settings/);
  await p.waitForFunction(() => CH.panes.some((x) => (x.draft || '').includes('/make-pack') && x.draft.endsWith('雰囲気: ')));   // 試験用では AI が無く入力欄は出ない
  await p.evaluate(() => { location.hash = '#/settings?tab=look'; }); await p.locator('.look-skin.on').waitFor();

  // 作るタブで公式の着せ替えをもとに作り、保存して選ぶ
  await p.goto(origin + '/#/packs?tab=create');
  const parentCard = p.locator('.pk-card[data-pk-doc="skin-aurora"]');
  await parentCard.locator('summary').click();
  await parentCard.getByRole('button', { name: 'これをもとに作る' }).click();
  await p.locator('#lookEd .look-ed-base').getByText(/オーロラ/).waitFor();
  await p.getByRole('textbox', { name: '着せ替えの名前' }).fill('オーロラと緑');
  await p.locator('[data-look-ed-color="accent"]').fill('#2f7a4a');
  const [forkResponse] = await Promise.all([
    p.waitForResponse(r => r.url().endsWith('/api/theme') && r.request().postDataJSON().action === 'save'),
    p.getByRole('button', { name: '保存して使う' }).click(),
  ]);
  assert.ok(forkResponse.ok(), await forkResponse.text());
  const { id: forkId } = await forkResponse.json();
  await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#2f7a4a');
  assert.equal(await page(), '#ecf4f7');
  await p.reload();
  await p.locator(`.look-skin.on[data-look-skin="${forkId}"]`).waitFor();
  await p.getByRole('button', { name: 'これをもとに作る' }).click();
  await p.locator('#lookEd .look-ed-base').getByText(/オーロラと緑/).waitFor();
  await p.getByRole('button', { name: 'やめる' }).click();

  // 元の説明を開き、今の配色で切り離す
  await p.goto(origin + '/#/packs?tab=create');
  const forkCard = p.locator(`.pk-card[data-pk-doc="${forkId}"]`);
  await forkCard.locator('[data-pk-base="skin-aurora"]').click();
  await p.locator('#drawer .d-title').getByText('オーロラ').waitFor();
  await p.keyboard.press('Escape');
  await forkCard.locator('summary').click();
  await forkCard.getByRole('button', { name: '元から切り離す' }).click();
  await p.getByRole('dialog').getByRole('button', { name: '元から切り離す' }).click();
  await forkCard.locator('[data-pk-base]').waitFor({ state: 'detached' });
  assert.equal(await accent(), '#2f7a4a');
  await p.goto(origin + '/#/settings?tab=look');
  await p.locator('.look-skin[data-look-skin=""]').click();

  // スマホ幅でも横にはみ出さない
  await p.setViewportSize({ width: 390, height: 800 }); await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  assert.deepEqual(errs, []);
  console.log('OK');
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
