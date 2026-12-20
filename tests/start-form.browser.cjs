// Use a fresh workspace: python3 tests/code-viewer-server.py --starter-packs --chat-agents
// node tests/start-form.browser.cjs <playwright-core> - http://127.0.0.1:8976
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8799';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  let finishClaude;
  const claudePending = new Promise((resolve) => { finishClaude = resolve; });
  try {
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    let login = false;
    const authChecks = [];
    const setupChecks = [];
    const accountReads = [];
    let codexAuth = 'missing';
    let failSetup = true;
    let failSignIn = true;
    const signInRequests = [];
    let failBasics = true;
    let chatSends = 0;
    await page.route((url) => url.pathname === '/api/start', async (route) => {
      const req = route.request();
      const agent = new URL(req.url()).searchParams.get('agent');
      if (agent) {
        authChecks.push(agent);
        return route.fulfill({ json: { state: agent !== 'codex' || login ? 'ready' : 'setup' } });
      }
      if (req.method() === 'POST' && req.postDataJSON().kind === 'basics' && failBasics) {
        failBasics = false;
        return route.fulfill({ status: 400, json: { error: '試験用の保存エラー' } });
      }
      return route.continue();
    });
    await page.route((url) => url.pathname === '/api/account', (route) => {
      const query = new URL(route.request().url()).searchParams;
      accountReads.push(query.has('plans') ? 'plans' : 'account');
      if (!query.has('plans')) return route.fulfill({ json: { linked: true, plans: [] } });
      if (accountReads.length === 1) return route.fulfill({ json: { plans: [] } });
      return route.fulfill({ json: { billing: true, plans: [{ id: 'ai', name: 'DayShirube AI', price: 980 }] } });
    });
    await page.route((url) => url.pathname === '/api/agent-setup', (route) => {
      if (route.request().method() === 'POST') {
        signInRequests.push(route.request().postDataJSON());
        if (failSignIn) {
          failSignIn = false;
          return route.fulfill({ status: 400, json: { error: 'Terminal unavailable' } });
        }
        return route.fulfill({ json: { ok: true } });
      }
      const agent = new URL(route.request().url()).searchParams.get('agent');
      setupChecks.push(agent);
      if (agent === 'claude') return claudePending.then(() => route.fulfill({ json: {
        agent, path: '/test/claude', auth_state: 'signed_in',
      } }));
      if (failSetup) {
        failSetup = false;
        return route.fulfill({ status: 503, json: { error: '試験用の接続エラー' } });
      }
      return route.fulfill({ json: {
        agent: 'codex', path: codexAuth === 'missing' ? null : '/test/CLI Tools/codex',
        version: '1.0', auth_state: codexAuth, terminal: 'wsl', login_launch: codexAuth !== 'missing',
        verify_cmd: 'codex --version', login_cmd: "'/test/CLI Tools/codex' login",
        install_url: 'https://learn.chatgpt.com/docs/codex/cli', doc: 'docs/agents.md',
      } });
    });
    await page.route((url) => url.pathname === '/api/chat' && !url.search, async (route) => {
      if (route.request().method() === 'POST') {
        if (route.request().postDataJSON().action === 'limits') return route.fulfill({ json: { limits: null } });
        chatSends++;
        return route.fulfill({ status: 400, json: { error: 'Unexpected send' } });
      }
      const response = await route.fetch();
      const json = await response.json();
      json.agents = json.agents.map((agent) => ['claude', 'codex'].includes(agent.id) ? { ...agent, ok: true } : agent);
      await route.fulfill({ response, json });
    });
    const step = (id) => page.locator(`[data-start-page="${id}"]`);
    const go = (id) => page.locator(`[data-start-go="${id}"]`);
    const headingFocused = (id) => page.waitForFunction(
      (step) => document.activeElement.matches(`[data-start-page="${step}"] h1`), id, { timeout: 5000 },
    );
    await page.goto(`${base}/#/start?step=intro`, { waitUntil: 'domcontentloaded' });
    const intro = step('intro');
    await intro.waitFor();
    await headingFocused('intro');
    assert.equal(await intro.locator('[data-start-look], [role=progressbar]').count(), 0);
    assert.equal(await page.locator('.sidebar').isVisible(), false);
    const sky = () => page.locator('.bg-orbs').evaluate((el) => getComputedStyle(el).backgroundImage);
    const introSky = await sky();
    assert.match(introSky, /radial-gradient/);
    assert.equal(await page.locator('.bg-orbs span').first().evaluate((el) => getComputedStyle(el).animationName), 'start-drift');
    const startSetup = intro.locator('[data-start-go=welcome]');
    await startSetup.waitFor({ state: 'visible' });
    await startSetup.click();
    await step('welcome').waitFor();
    await page.goto(`${base}/#/start`);
    await step('welcome').waitFor();

    // A fresh introduction also works with the keyboard and reduced motion.
    await page.evaluate(() => localStorage.removeItem(startKey()));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await headingFocused('intro');
    assert.equal(await intro.locator('.start-signature path').first().evaluate((path) => getComputedStyle(path).animationName), 'none');
    await page.keyboard.press('Enter');
    await step('welcome').waitFor();
    assert.equal(await sky(), introSky);
    assert.equal(await page.locator('.bg-orbs span').first().evaluate((el) => getComputedStyle(el).animationName), 'none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const progressValue = () => page.getByRole('progressbar').getAttribute('aria-valuenow');
    assert.equal(await progressValue(), '0');
    assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuemax'), '5');
    const appearance = page.locator('[data-start-look]');
    const choose = (key, value) => appearance.locator(`[data-preview="${key}"][value="${value}"]`);
    const writes = [];
    page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/(ui|packs)$/.test(r.url())) writes.push(r.postDataJSON()); });
    const colors = new Set(), skies = new Set();
    for (const key of ['fuji', 'grove', 'amber', 'aurora']) {
      await choose('skin', 'skin-' + key).click();
      skies.add(await sky());
      colors.add(await appearance.locator('.start-sample').evaluate((el) => getComputedStyle(el).getPropertyValue('--page')));
    }
    assert.equal(colors.size, 4);
    assert.equal(skies.size, 4);
    await choose('theme', 'light').click();
    const baseSky = await sky();
    const sampleColor = () => appearance.locator('.start-sample > div').evaluate(el => getComputedStyle(el).getPropertyValue('--accent').trim());
    assert.equal(await appearance.locator('[data-preview=accent]').count(), 10);
    await choose('accent', 'blue').click();
    assert.equal(await sampleColor(), '#2a78d6');
    assert.equal(await sky(), baseSky);
    await choose('accent_scope', 'screen').click();
    const blueSky = await sky();
    assert.notEqual(blueSky, baseSky);
    await choose('accent', 'red').click();
    assert.equal(await sampleColor(), '#c93a32');
    assert.notEqual(await sky(), blueSky);
    for (const mode of ['dark', 'light']) {
      await choose('theme', mode).click();
      const bg = sel => page.locator(sel).evaluate(el => getComputedStyle(el).backgroundColor);
      assert.equal(await bg('.bg-orbs'), await bg('.start-sample > div'));
    }
    await choose('skin', 'skin-fuji').click();
    assert.equal(await choose('accent_scope', '').getAttribute('aria-pressed'), 'true');
    assert.equal(await sampleColor(), '#c93a32');
    await choose('skin', 'skin-aurora').click();
    assert.equal(await sky(), baseSky);
    await choose('accent', '').click();
    await go('intro').click();
    await go('welcome').click();
    assert.deepEqual(writes, []);
    await choose('theme', 'dark').click();
    await choose('skin', 'skin-aurora').click();
    const size = choose('text_size', 'xlarge');
    await size.focus();
    await page.keyboard.press('Space');
    assert.equal(await size.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(writes, []);
    // The language is saved and applied at once; the choices that are not saved yet stay selected.
    const heading = page.locator('[data-start-page=welcome] h1');
    const japanese = await heading.innerText();
    await page.route('**/api/ui', (route) => route.fulfill({ status: 500, json: { error: 'fixture' } }), { times: 1 });
    await choose('language', 'en').click();
    await page.getByText('保存できませんでした: fixture').waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'ja');
    writes.length = 0;
    await choose('language', 'en').click();
    await page.waitForFunction(() => document.activeElement?.matches('[data-preview=language][value=en][aria-pressed=true]'));
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.notEqual(await heading.innerText(), japanese);
    assert.equal(await size.getAttribute('aria-pressed'), 'true');
    assert.equal(await choose('theme', 'dark').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(writes, [{ language: 'en' }]);
    const locales = {
      'zh-Hans': ['zh-CN', '今天'], 'zh-Hant': ['zh-TW', '今天'], ko: ['ko-KR', '오늘'],
      vi: ['vi-VN', 'Hôm nay'], es: ['es-ES', 'Hoy'], 'pt-BR': ['pt-BR', 'Hoje'],
      de: ['de-DE', 'Heute'], fr: ['fr-FR', 'Aujourd’hui'],
    };
    assert.equal(await page.locator('[data-preview=language]').count(), 10);
    for (const [code, [locale, today]] of Object.entries(locales)) {
      await choose('language', code).click();
      await page.waitForFunction(lang => document.documentElement.lang === lang &&
        document.activeElement?.value === lang, code);
      assert.equal(await page.evaluate(() => uiLocale()), locale);
      assert.equal(await page.evaluate(() => tr('今日')), today);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(writes.at(-1), {language: code});
    }
    await choose('language', 'ja').click();
    await page.waitForFunction(() => document.activeElement?.matches('[data-preview=language][value=ja][aria-pressed=true]'));
    assert.equal(await heading.innerText(), japanese);
    writes.length = 0;
    await go('ai').click();
    await step('ai').waitFor();
    await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--page').trim() === '#101b2c');
    assert.equal(await page.locator('html').getAttribute('data-text'), 'xlarge');
    assert.equal(writes.filter((r) => r.skin === 'skin-aurora').length, 1);
    await page.locator('[data-start-retry-plans]').click();
    await page.locator('[data-start-plan=ai]').waitFor();
    assert.match(await page.locator('[data-start-plans]').innerText(), /Stripe.*自動更新/);
    // Your own AI and DayShirube AI can be used together.
    assert.match(await page.locator('[data-start-path=dayshirube]').innerText(), /併用/);
    assert.equal(await page.locator('.start-paths .start-or').innerText(), '併用も可');
    assert.equal(await progressValue(), '1');
    assert.equal(await sky(), introSky);
    assert.equal(await page.locator('.sidebar').isVisible(), false);
    assert.ok((await page.getByRole('progressbar').boundingBox()).y >= 0, 'the next step starts with progress in view');
    assert.equal(await go('next').isDisabled(), true);
    assert.equal(await page.locator('[data-start-form=basics]').count(), 0);
    assert.deepEqual(authChecks, []);
    assert.deepEqual(setupChecks, []);
    assert.deepEqual(accountReads, ['plans', 'plans']);

    const claude = step('ai').locator('[data-start-ai-row=claude]');
    const codex = step('ai').locator('[data-start-ai-row=codex]');
    const cloud = step('ai').locator('[data-start-ai-row=bridge-ai]');
    const connected = (row) => row.getByRole('status').filter({ hasText: '接続済み' });
    await claude.getByRole('button', { name: 'つなぐ' }).click();
    await claude.locator('[aria-busy=true] .motion-spinner').waitFor();
    await codex.getByRole('button', { name: 'つなぐ' }).click();
    await codex.getByRole('button', { name: '再試行' }).waitFor();
    assert.deepEqual(setupChecks, ['claude', 'codex']);
    assert.equal(await claude.getByRole('button', { name: '確認中…' }).isDisabled(), true);
    finishClaude();
    await connected(claude).waitFor();
    assert.equal(await go('next').isEnabled(), true);
    assert.equal(await page.locator('#drawer.open').count(), 0);

    await codex.getByRole('button', { name: '再試行' }).click();
    await codex.getByText('CLI が未検出', { exact: true }).waitFor();
    await codex.getByText('DayShirube は WSL で動いています。', { exact: false }).waitFor();
    await codex.locator('.conn-cmd code', { hasText: 'codex --version' }).waitFor();
    assert.equal(await codex.getByRole('link', { name: '公式のインストール手順' }).count(), 1);
    assert.equal(await codex.getByRole('button', { name: 'ログインを開く' }).count(), 0);
    codexAuth = 'unknown';
    await codex.getByRole('button', { name: 'CLI を探し直す' }).click();
    await codex.getByText('ログインの確認が必要', { exact: true }).waitFor();
    assert.equal(await codex.getByRole('link', { name: '公式のインストール手順' }).count(), 0);
    codexAuth = 'signed_out';
    await codex.getByRole('button', { name: 'ログインを確かめる' }).click();
    await codex.getByText('ログインが必要', { exact: true }).waitFor();
    assert.equal(signInRequests.length, 0, 'checking the CLI never launches sign-in');
    await codex.getByRole('button', { name: 'ログインを開く' }).click();
    await codex.getByRole('status').filter({ hasText: 'ログイン画面を開けませんでした' }).waitFor();
    await codex.getByText('DayShirube と同じ WSL のターミナルでこのコマンドを実行します。', { exact: true }).waitFor();
    await codex.locator('.conn-cmd code').waitFor();
    assert.match(await codex.locator('.conn-cmd code').innerText(), /CLI Tools/);
    await codex.getByRole('button', { name: 'ログインを開く' }).click();
    await codex.getByRole('status').filter({ hasText: '開いたウィンドウでログインしてください' }).waitFor();
    assert.deepEqual(signInRequests, Array(2).fill({ action: 'open-login', agent: 'codex' }));
    login = true;
    codexAuth = 'signed_in';
    await connected(codex).waitFor();
    assert.deepEqual(authChecks, ['codex']);

    // DayShirube AI is only picked here; linking and checkout wait for the last step.
    const wish = () => cloud.locator('[data-start-wish="ai"]');
    await wish().click();
    assert.equal(await wish().getAttribute('aria-pressed'), 'true');
    assert.deepEqual(authChecks, ['codex']);
    assert.deepEqual(accountReads, ['plans', 'plans']);
    assert.equal(await step('ai').locator('[data-start-ai-row] .start-ok').count(), 2);
    const checkedBeforeReload = setupChecks.length;
    await page.reload();
    await connected(codex).waitFor();
    assert.equal(await wish().getAttribute('aria-pressed'), 'true');
    assert.equal(setupChecks.length, checkedBeforeReload);
    // Unpicked again so this run finishes without the subscribe step.
    await wish().click();
    assert.equal(await wish().getAttribute('aria-pressed'), 'false');
    await page.goto(`${base}/#/start`);
    await connected(codex).waitFor();
    assert.equal(await go('next').isEnabled(), true);
    await page.locator('[name=start-agent][value=codex]').check();
    await go('next').click();
    await step('hours').waitFor();
    assert.equal(await progressValue(), '2');
    await headingFocused('hours');

    const form = page.locator('[data-start-form=basics]');
    await form.locator('[name=name]').fill('田中');
    const end = form.locator('[data-set-work-time=work_end] .set-work-hour');
    await end.getByRole('button').click();
    await end.getByRole('option', { name: '08', exact: true }).click();
    await form.locator('.start-day.empty').waitFor();
    await page.locator('[form=start-main-form]').click();
    assert.match(await form.locator('.start-day-sum').innerText(), /開始時刻/);
    await end.getByRole('button').click();
    await end.getByRole('option', { name: '17', exact: true }).click();
    await form.locator('.start-day:not(.empty)').waitFor();
    const lunchEnd = form.locator('[data-set-work-time=lunch_end] .set-work-hour');
    await lunchEnd.getByRole('button').click();
    await lunchEnd.getByRole('option', { name: '11', exact: true }).click();
    await form.locator('.start-day.empty').waitFor();
    await form.locator('[name=no_lunch]').check();
    await form.locator('.start-day:not(.empty)').waitFor();
    await form.locator('[name=no_lunch]').uncheck();
    await lunchEnd.getByRole('button').click();
    await lunchEnd.getByRole('option', { name: '13', exact: true }).click();
    await form.locator('.start-day:not(.empty)').waitFor();
    for (const [part, value] of [['hour', '09'], ['minute', '30']]) {
      const picker = form.locator(`[data-set-work-time=work_start] .set-work-${part}`);
      await picker.getByRole('button').click();
      await picker.getByRole('option', { name: value, exact: true }).click();
    }
    await form.locator('[data-start-meetings] summary').click();
    const frequency = form.locator('[data-start-frequency]').first();
    const button = frequency.getByRole('button');
    await button.click();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    assert.equal(await frequency.locator('[name=freq]').inputValue(), 'tue');
    assert.equal(await button.evaluate((el) => el === document.activeElement), true);
    await form.locator('.start-meet [name=start]').fill('10:00');
    await form.locator('.start-meet [name=end]').fill('11:00');
    await form.locator('.start-meet [name=title]').fill('チーム定例');
    await form.locator('[data-start-row]').click();
    assert.equal(await form.locator('.start-meet').nth(1).locator('[name=freq]').inputValue(), 'daily');

    await go('ai').click();
    await page.locator('[data-start-choice=cancel]').click();
    assert.equal(await form.locator('.start-meet [name=title]').first().inputValue(), 'チーム定例');
    const submit = page.locator('[form=start-main-form][type=submit]');
    await submit.click();
    await page.locator('[data-start-error]').waitFor();
    assert.equal(await form.locator('[name=name]').inputValue(), '田中');
    const success = page.waitForResponse((res) => res.url().endsWith('/api/start') && res.request().method() === 'POST' && res.ok());
    await submit.click();
    const saved = (await success).request().postDataJSON();
    assert.equal(saved.work_start, '09:30');
    assert.deepEqual(saved.meetings[0], { freq: 'tue', start: '10:00', end: '11:00', title: 'チーム定例' });

    await step('projects').waitFor();
    assert.equal(await progressValue(), '3');
    await headingFocused('projects');
    await go('today').click();
    await page.locator('.start-banner a[href="#/start"]').click();
    await step('projects').waitFor();
    await headingFocused('projects');
    await page.reload();
    await step('projects').waitFor();
    await page.locator('[data-start-form=projects] [name=name]').fill('新サービス');
    await page.locator('[name=task]').fill('原稿を確認する');
    await submit.click();
    await step('phone').waitFor();
    await headingFocused('phone');
    assert.equal(await progressValue(), '4');
    await page.click('[data-start-phone=later]');
    await step('complete').waitFor();
    assert.equal(await sky(), introSky);
    assert.equal(await progressValue(), '5');
    await headingFocused('complete');
    const seal = page.locator('.start-done-mark');
    assert.equal(await seal.getAttribute('aria-hidden'), 'true');
    assert.equal(await seal.evaluate(el => getComputedStyle(el).pointerEvents), 'none');
    const sealMotion = () => seal.evaluate(el => el.getAnimations({ subtree: true }).map(a => a.animationName));
    const motion = await sealMotion();
    assert.equal(motion.filter(name => name === 'start-gather').length, 2);
    assert.ok(motion.includes('start-pulse') && motion.includes('start-draw'));
    assert.match(await page.locator('.start-review [data-start-go=ai]').innerText(), /Codex/);
    assert.match(await page.locator('.start-review [data-start-go=hours]').innerText(), /09:30/);
    assert.match(await page.locator('.start-review [data-start-go=projects]').innerText(), /新サービス/);
    assert.equal(await page.locator('.start-node.deferred').count(), 1);
    await go('later').click();
    await step('later').waitFor();
    await headingFocused('later');
    await page.locator('[data-start-form=person] [name=name]').fill('佐藤さん');
    await page.locator('[data-start-form=person] button[type=submit]').click();
    await page.locator('[data-start-form=person]').getByText('佐藤さん', { exact: true }).waitFor();
    await go('complete').click();
    await step('complete').waitFor();
    assert.deepEqual(await sealMotion(), []);
    await go('chat').click();
    const draft = page.locator('.chat-input').first();
    await draft.waitFor();
    assert.match(await draft.inputValue(), /今日やることを整理|organize today's work/);
    assert.equal(chatSends, 0);
    assert.equal(await sky(), 'none');
    assert.match(await page.locator('body').evaluate((el) => getComputedStyle(el).backgroundImage), /radial-gradient/);
    assert.equal(await page.evaluate(() => CH.panes[CH.ap].agent), 'codex');
    await page.goto(`${base}/#/start`, { waitUntil: 'domcontentloaded' });
    await step('complete').waitFor();
    await page.goto(`${base}/#/start?step=welcome`);
    await step('welcome').waitFor();
    const checked = authChecks.length;
    await go('ai').click();
    await step('ai').waitFor();
    await connected(codex).waitFor();
    assert.equal(await step('ai').locator('.start-ok').count(), 2);
    assert.equal(authChecks.length, checked, 'appearance always leads to AI without checking any provider');
    assert.deepEqual(errors, []);
  } finally {
    finishClaude();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await browser.close();
  }
  console.log('start-form: ok');
})().catch((error) => { console.error(error); process.exitCode = 1; });
