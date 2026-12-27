// 設定の「アカウント」（settings-account.js）。入口とのやりとり（/api/account）は偽物に差し替え、3つの形と操作を確かめる。
// 使い方: node tests/settings-account.browser.cjs <playwright-core> [chromium] <origin> [画像の保存先]
const assert = require('node:assert/strict');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

const PLANS = [
  { id: 'free', name: '無料', price: 0, features: ['全機能・全パック', 'AI は自分の契約（Claude・Codex など）'] },
  { id: 'ai', name: 'DayShirube AI', price: 980, included_microusd: 5000000, features: ['AI を契約しなくても使える', '月の枠つき・使い切っても軽いモデルで続く'] },
  { id: 'cloud', name: 'Cloud', price: 480, features: ['スマホから今日・タスク・メモ・チャット', 'データは PC に置いたまま'] },
  { id: 'set', name: 'AI ＋ Cloud', price: 1280, features: ['DayShirube AI と Cloud の両方', '別々に申し込むより割安'] },
];
const base = { cloud_default: true, support_url: 'https://cloud.example/support', cloud_url: 'https://cloud.example', billing_url: 'https://cloud.example/billing', keys_url: 'https://cloud.example/link/keys',
  plans: PLANS, billing: true, test: true, warning: '', key_invalid: false, pairing: null, mobile: false, email: null, plan: null };
const unlinked = { ...base, linked: false };
const pairing = { ...unlinked, pairing: { code: '12345678', url: 'https://cloud.example', verify_url: 'https://cloud.example/link?code=12345678&new=1', expires: Date.now() / 1000 + 540 } };
const testGateway = 'https://gateway.staging-very-long-environment-name.region.cloud.example';
const linked = { ...base, linked: true, email: 'alice@example.com', key_id: 'abcd1234', key_expires: Date.now() / 1000 + 86400 * 20,
  plan: { plan: 'ai', plan_name: 'DayShirube AI', active: true, status: 'active', period_end: Date.UTC(2027, 0, 2, 15, 47) / 1000, ai: true, cloud: false } };
const linkedFree = { ...linked, plan: { plan: 'free', plan_name: '無料', active: false, status: 'none', period_end: null, ai: false, cloud: false } };

(async () => {
  const origin = process.argv[4];
  const shots = process.argv[5] || '';
  assert.ok(origin, '試験用サーバーを指定する');
  for (const theme of ['light', 'dark']) {
    const browser = await launchChromium();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', colorScheme: theme, timezoneId: theme === 'light' ? 'UTC' : 'America/Los_Angeles' });
      page.setDefaultTimeout(10000);
      const errors = [], posts = [];
      page.on('pageerror', (e) => errors.push(e.message));
      let settingsCalls = 0;
      await page.route('**/api/settings', (route) => { settingsCalls++; return route.fulfill({ status: 503, json: { error: 'offline' } }); });
      let state = unlinked, busyOnce = false, expireNext = false;
      const connects = [];
      const messages = [], tickets = [], details = [];
      const at = new Date().toISOString();
      await page.route('**/api/account', async (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: state });
        const body = route.request().postDataJSON();
        if (body.action === 'desktop') {
          assert.equal(body.op, 'devices');
          return route.fulfill({ json: { devices: [
            { current: true, id: 'a'.repeat(32), expires: 1900000000 },
            { current: false, id: 'b'.repeat(32), expires: 1900000000 }
          ] } });
        }
        if (body.action === 'support') {
          if (body.op === 'list') return route.fulfill({ json: { tickets, identity: 'guest-fixture', account: false } });
          assert.equal(body.identity, 'guest-fixture');
          if (body.op === 'thread') return route.fulfill({ json: { messages: body.ticket === 'older' ? [{ body: '以前の問い合わせ本文', at, staff: false }] : messages } });
          if (body.op === 'create') {
            tickets.push({ id: body.ticket, subject: body.subject || 'お問い合わせ', updated: at });
            details.push([body.contact, body.category]);
          }
          messages.push({ body: body.body, at, staff: false });
          return route.fulfill({ json: { ticket: body.ticket } });
        }
        posts.push(body.action);
        if (body.action === 'developer') {
          const { action, ...developer } = body;
          state = { ...state, developer };
          return route.fulfill({ json: { account: state } });
        }
        if (body.action === 'connect') {
          connects.push(body);
          if (busyOnce) {
            busyOnce = false;
            if (body.url) state = { ...unlinked, cloud_url: body.url, cloud_default: false };
            return route.fulfill({ json: { account: state, retry_after: 1 } });
          }
          state = body.url ? {
            ...pairing, cloud_url: body.url, cloud_default: false,
            pairing: { ...pairing.pairing, url: body.url, verify_url: body.url + '/link?code=12345678' },
          } : pairing;
          return route.fulfill({ json: { account: state, open: state.pairing.verify_url } });
        }
        if (body.action === 'poll') {
          if (expireNext) { expireNext = false; state = unlinked; return route.fulfill({ json: { account: state, result: 'expired' } }); }
          state = linkedFree; return route.fulfill({ json: { account: state, result: 'ok' } });
        }
        if (body.action === 'disconnect') { state = unlinked; return route.fulfill({ json: { account: state } }); }
        return route.fulfill({ json: { account: state } });
      });
      await page.context().route('https://cloud.example/**', (route) => route.fulfill({ body: 'cloud' }));
      await page.context().route(testGateway + '/**', (route) => route.fulfill({ body: 'cloud' }));
      await page.goto(origin + '/');
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.goto(origin + '/#/settings?tab=support');
      const support = page.locator('[data-set-main="support"]');
      await support.getByLabel('問い合わせ内容').fill('画面について <test>');
      await support.getByText('補足情報（任意）').click();
      await support.getByRole('button', { name: /種類.*選択してください/ }).click();
      await support.getByRole('option', { name: 'セキュリティ', exact: true }).click();
      await support.getByLabel('件名').fill('画面の確認');
      await support.getByLabel('連絡先メールアドレス').fill('guest@example.org');
      await support.getByRole('button', { name: '送信', exact: true }).click();
      await support.getByRole('log').getByText('画面について <test>', { exact: true }).waitFor();
      assert.deepEqual(details, [['guest@example.org', 'security']]);
      await support.getByRole('textbox', { name: '返信', exact: true }).fill('追加情報');
      messages.push({ body: '運営からの回答', at, staff: true });
      await page.evaluate(() => supportRefresh());
      await support.getByRole('log').getByText('運営からの回答').waitFor();
      assert.equal(await support.getByRole('textbox', { name: '返信', exact: true }).inputValue(), '追加情報');
      assert.equal(await page.locator('#support-body').evaluate(el => el === document.activeElement), true);
      await support.getByRole('button', { name: '送信', exact: true }).click();
      await support.getByRole('log').getByText('追加情報').waitFor();
      tickets.push({ id: 'older', subject: '以前の問い合わせ', updated: at });
      await page.reload();
      await support.getByRole('log').getByText('運営からの回答').waitFor();
      const history = support.getByRole('button', { name: /問い合わせ履歴/ });
      await history.press('Enter');
      await page.keyboard.press('Escape');
      assert.equal(await history.getAttribute('aria-expanded'), 'false');
      await history.press('Enter');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await support.getByRole('log').getByText('以前の問い合わせ本文').waitFor();
      assert.equal(await history.evaluate(el => el === document.activeElement), true);
      await support.getByRole('button', { name: '新しく問い合わせる' }).click();
      await support.getByRole('textbox', { name: '問い合わせ内容' }).waitFor();
      assert.equal(await support.getByRole('textbox', { name: '問い合わせ内容' }).inputValue(), '');
      assert.equal(page.context().pages().length, 1);
      assert.equal(posts.length, 0, '未接続の PC からログインやペアリングなしで窓口を開ける');
      await page.getByRole('tab', { name: 'アカウント', exact: true }).click();
      const snap = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}-${theme}.png`), fullPage: true }); };

      // 1. つないでいない: 案内と［アカウントにつなぐ］、4つのプラン、申し込みのボタンは出さない
      await page.waitForSelector('[data-acct-connect]');
      assert.equal(await page.locator('.acct-plan').count(), 0);
      assert.match(await page.locator('.set-nav').innerText(), /アカウント/);
      await snap('1-unlinked');

      const profile = page.locator('[data-developer-form]');
      assert.equal(await profile.count(), 0);
      await page.getByRole('tab', { name: '開発者', exact: true }).click();
      const author = profile.locator('[name=author]');
      await author.fill('テスト開発者');
      await author.press('Enter');
      const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
      await profile.locator('[type=file]').setInputFiles({ name: 'icon.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
      await page.evaluate(() => developerWrites);
      assert.equal(state.developer.author, 'テスト開発者');
      assert.ok(state.developer.author_icon.startsWith('data:image/png;base64,'));
      // 3つの大きさで送る（256: 自分の画面・128: 置き場・64: パック）
      const side = (url) => page.evaluate((u) => new Promise((ok) => { const im = new Image(); im.onload = () => ok(im.naturalWidth); im.src = u; }), url);
      assert.deepEqual([await side(state.developer.author_icon), await side(state.developer.public_icon), await side(state.developer.pack_icon)], [256, 128, 64]);
      await profile.locator('[name=id]').fill('test-dev');
      await profile.locator('[name=id]').blur();
      await profile.locator('[name=bio]').fill('試しのひとこと');
      await profile.locator('[name=bio]').blur();
      await profile.locator('[name=links]').fill('https://example.com\n');
      await profile.locator('[name=links]').blur();
      await page.evaluate(() => developerWrites);
      assert.deepEqual([state.developer.id, state.developer.bio, state.developer.links], ['test-dev', '試しのひとこと', ['https://example.com']]);
      assert.equal(await page.locator('[data-developer-export]').isDisabled(), false);
      await page.click('[data-developer-page]');
      await page.waitForSelector('#drawer .dev-head');
      assert.match(await page.locator('#drawer .dev-page').innerText(), /テスト開発者[\s\S]*@test-dev[\s\S]*試しのひとこと[\s\S]*example\.com/);
      await snap('1b-developer-page');
      await page.keyboard.press('Escape');
      assert.match(page.url(), /tab=developer/, 'ドロワーを閉じても設定のタブは URL に残る');
      assert.ok(await page.evaluate(() => !('author_icon' in (D.profile || {})) && D.developer_profile?.id === 'test-dev'), '開発者プロフィールの保存でワークスペースの profile を上書きしない');
      await page.reload();
      await profile.waitFor();
      // 選ぶ欄のアイコンは押すと画像を選ぶ（拡大のボタンにしない）
      assert.equal(await profile.locator('[data-developer-preview] img').count(), 1);
      assert.equal(await profile.locator('[data-img-zoom]').count(), 0);
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), profile.locator('.acct-dev-pick').click()]);
      assert.equal(chooser.isMultiple(), false);
      await snap('1a-developer-filled');
      await profile.locator('[data-developer-remove]').click();
      await page.evaluate(() => developerWrites);
      assert.equal(state.developer.author_icon, '');
      assert.equal(state.developer.pack_icon, '', '外すと3つとも消える');
      assert.equal(await profile.locator('[data-developer-preview] img').count(), 0);

      await page.getByRole('tab', { name: 'アカウント', exact: true }).click();

      // 2a. 接続先を編集し、入口が混んでいる場合も同じ URL でやり直す。
      assert.match(await page.locator('.acct-endpoint-chip').innerText(), /cloud\.example/, '接続先をいつも見せる');
      const endpoint = page.locator('.acct-endpoint');
      const summary = endpoint.locator('summary');
      const url = endpoint.getByLabel('入口の URL');
      assert.equal(await url.isVisible(), false);
      await summary.press('Enter');
      await page.keyboard.press('Tab');
      assert.equal(await url.evaluate(el => el === document.activeElement), true);
      assert.equal(await url.inputValue(), base.cloud_url);
      await url.fill('invalid');
      await url.press('Enter');
      assert.equal(await url.evaluate(el => el.validity.typeMismatch), true);
      assert.equal(connects.length, 0);
      await url.fill(testGateway);
      busyOnce = true; expireNext = true;
      const [blank] = await Promise.all([page.waitForEvent('popup'), url.press('Enter')]);
      await page.waitForSelector('[data-acct-retry-left]');
      assert.equal(await page.locator('[data-acct-connect]').first().isDisabled(), true, '待つあいだは押せない');
      await snap('2a-busy');
      await page.waitForSelector('.pair-code code', { timeout: 5000 });
      assert.deepEqual(connects.map(({ url, new: isNew }) => [url, isNew]), [[testGateway, false], [testGateway, false]]);
      assert.equal(await page.locator('.acct-endpoint-chip code').innerText(), new URL(testGateway).host);
      assert.equal(await page.locator('.acct-endpoint-chip .badge').innerText(), '指定');
      await blank.close().catch(() => {});
      await page.waitForSelector('.notice.warn [data-acct-connect]', { timeout: 8000 });
      assert.match(await page.locator('.notice.warn').innerText(), /期限/);
      await snap('2b-expired');

      // 2. ［はじめて使う］→ ブラウザで番号入りのページ（アカウント作成から）を開き、確認番号を出して待つ → つながると切り替わる
      const [login] = await Promise.all([page.waitForEvent('popup'), page.click('.acct-card [data-acct-connect][data-new="1"]:not(.sm)')]);
      await login.waitForURL(pairing.pairing.verify_url);
      assert.equal(connects.at(-1).new, true);
      await page.waitForSelector('.pair-code code');
      assert.equal((await page.locator('.pair-code code').innerText()).trim(), '1234 5678');
      assert.equal(await page.locator('.pair-code [data-copy]').getAttribute('data-copy'), '12345678', 'コピーするのは番号だけ（リンクではない）');
      assert.equal(await page.locator('.acct-pairing [data-copy]').count(), 1);
      assert.match(await page.locator('.acct-pairing').innerText(), /同じ番号[\s\S]*メールの6桁とは別/);
      await login.close();
      await snap('2-pairing');
      await page.waitForSelector('.acct-avatar', { timeout: 8000 });
      assert.equal(await page.locator('[data-acct-try]').count(), 1, 'つないだあとチャットへ案内する');
      assert.ok(posts.includes('poll'));
      assert.match(await page.locator('.acct-email').innerText(), /alice@example\.com/);
      assert.equal(await page.locator('.acct-plan, [data-acct-open="mypage"], .acct-avatar .developer-avatar').count(), 0);
      assert.equal(await page.locator('[data-acct-open="keys"]').count(), 1);
      state = { ...linkedFree, desktop: true, billing_url: base.billing_url + '?account=' + 'a'.repeat(24) };
      await page.evaluate(() => loadAccount(true));
      await page.click('[data-acct-devices]');
      await page.waitForSelector('.acct-device');
      assert.match(await page.locator('.acct-device').first().innerText(), /この PC/);
      assert.equal(await page.locator('.acct-device a').getAttribute('href'), base.keys_url + '?revoke=' + 'b'.repeat(32));
      await page.click('.acct-dialog [data-close]');
      await page.click('.acct-exit summary');
      const [close] = await Promise.all([page.waitForEvent('popup'), page.click('[data-acct-open="close"]')]);
      await close.waitForURL(base.cloud_url + '/account/delete');
      await close.close();
      assert.equal(settingsCalls, 0);
      await page.click('.set-main a[data-set-tab="usage"]');
      await page.waitForSelector('.acct-plan.on');
      assert.match(await page.locator('.acct-plan.on').innerText(), /ローカル/);
      assert.equal(await page.locator('.acct-plan').count(), 4);
      assert.match(await page.locator('.acct-plan').nth(1).innerText(), /¥980/);
      assert.match(await page.locator('[data-plan="ai"]').innerText(), /毎月のAI利用枠/);
      assert.doesNotMatch(await page.locator('[data-plan="ai"]').innerText(), /\$|米ドル/);
      assert.doesNotMatch(await page.locator('[data-plan="set"]').innerText(), /毎月のAI利用枠/);
      const [billing] = await Promise.all([page.waitForEvent('popup'), page.click('[data-buy-plan="ai"]')]);
      await billing.waitForURL(state.billing_url + '&plan=ai');
      await page.waitForSelector('[data-acct-pending]');
      assert.ok(await page.isDisabled('[data-buy-plan="ai"]'));
      state = linked;
      const refreshed = page.waitForResponse(r => r.url().endsWith('/api/account') && r.request().postDataJSON()?.action === 'refresh');
      await billing.close();
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await refreshed;

      // Paid plans have a single entry point for changes, payment and cancellation.
      await page.click('.usage-plan summary');
      await page.click('.acct-catalog summary');
      assert.equal(await page.locator('[data-acct-pending]').count(), 0);
      await page.getByRole('button', { name: /プラン変更・支払い・解約/ }).waitFor();
      await page.waitForSelector('.acct-plan.on[data-plan=ai]');
      await page.waitForSelector('.acct-plan.on .acct-plan-tag');
      assert.match(await page.locator('.acct-plan.on').innerText(), /DayShirube AI/);
      assert.equal(await page.locator('[data-acct-open="billing"]').count(), 1);
      assert.match(await page.locator('.usage-plan').innerText(), /次の更新 2027\/01\/03（日本時間）/);
      const tag = await page.locator('.acct-plan.on').evaluate((el) => getComputedStyle(el).borderLeftWidth);
      assert.equal(tag, '0px', '今のプランは左の線ではなく塗りで示す');
      await snap('3-linked');

      // 狭い幅でも横にはみ出さない
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(100);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(over <= 1, `狭い幅で横にはみ出す（${over}px）`);
      await snap('4-narrow');
      await page.setViewportSize({ width: 1280, height: 900 });

      // 4. スマホの欄: つないでいなければアカウントの欄へ案内する
      await page.route('**/api/remote', (route) => route.fulfill({ json: { remote: false, remote_cloud: false, running: false,
        cloud_ready: false, devices: [], pair_expires: null } }));
      await page.click('[data-set-tab="remote"]');
      await page.waitForSelector('.set-main a[data-set-tab="account"]');
      await snap('5-mobile-tab');
      await page.click('.set-main a[data-set-tab="account"]');
      await page.waitForSelector('.acct-card');

      // 長い接続先を編集中も、狭い本文で操作できる。
      state = { ...unlinked, cloud_url: testGateway, cloud_default: false };
      await page.evaluate(() => loadAccount(true));
      await summary.click();
      assert.equal(await url.inputValue(), testGateway);
      if (shots) await endpoint.screenshot({ path: path.join(shots, `6-gateway-${theme}.png`) });
      await page.setViewportSize({ width: 390, height: 844 });
      assert.ok(await endpoint.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      assert.ok(await endpoint.locator('code').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      const submit = endpoint.getByRole('button', { name: 'この接続先につなぐ' });
      await submit.click({ trial: true });
      if (shots) await endpoint.screenshot({ path: path.join(shots, `6-gateway-narrow-${theme}.png`) });
      await summary.press('Space');
      assert.equal(await url.isVisible(), false);
      await page.setViewportSize({ width: 1280, height: 900 });

      // 契約を取得できない間は現在のプランを断定せず、購入を案内しない。
      state = { ...linked, plan: null, warning: 'offline' };
      await page.evaluate(() => loadAccount(true));
      await page.waitForSelector('.notice.warn');
      assert.equal(await page.locator('.acct-plan.on, [data-acct-open="billing"]').count(), 0);
      assert.equal(settingsCalls, 1, '利用状況でだけ一般設定を取得する');
      await page.click('[data-set-tab="general"]');
      await page.getByText('offline', { exact: true }).waitFor();
      await page.evaluate(() => render(false));
      assert.equal(settingsCalls, 1);
      await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/settings')), page.getByRole('button', { name: '再試行' }).click()]);
      assert.equal(settingsCalls, 2);
      assert.deepEqual(errors, []);
      await page.close();
    } finally {
      await browser.close();
    }
  }
  console.log('settings-account: ok');
})().catch((e) => { console.error(e); process.exit(1); });
