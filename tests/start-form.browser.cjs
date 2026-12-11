// 新しいワークスペースの試験サーバーで: node tests/start-form.browser.cjs <playwright-core> [chromium|-] [URL]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8799';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    let login = false;
    let authChecks = 0;
    let drawerAuth = 'missing';
    let failSignIn = true;
    const signInRequests = [];
    let failBasics = true;
    let chatSends = 0;
    await page.route((url) => url.pathname === '/api/start', async (route) => {
      const req = route.request();
      if (new URL(req.url()).searchParams.has('agent')) {
        authChecks++;
        return route.fulfill({ json: { state: login ? 'ready' : 'setup' } });
      }
      if (req.method() === 'POST' && req.postDataJSON().kind === 'basics' && failBasics) {
        failBasics = false;
        return route.fulfill({ status: 400, json: { error: '試験用の保存エラー' } });
      }
      const response = await route.fetch();
      const json = await response.json();
      if (req.method() === 'GET') json.ai_candidates = [{ id: 'codex', label: 'Codex' }];
      else if (json.start) json.start.ai_candidates = [{ id: 'codex', label: 'Codex' }];
      await route.fulfill({ response, json });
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
      return route.fulfill({ json: {
        agent: 'codex', path: drawerAuth === 'missing' ? null : 'C:\\CLI Tools\\codex.exe',
        version: '1.0', auth_state: drawerAuth, terminal: 'powershell', login_launch: drawerAuth !== 'missing',
        verify_cmd: 'codex --version', login_cmd: "& 'C:\\CLI Tools\\codex.exe' login",
        install_url: 'https://learn.chatgpt.com/docs/codex/cli', doc: 'docs/agents.md',
      } });
    });
    await page.route((url) => url.pathname === '/api/chat' && !url.search, async (route) => {
      if (route.request().method() === 'POST') {
        chatSends++;
        return route.fulfill({ status: 400, json: { error: 'Unexpected send' } });
      }
      const response = await route.fetch();
      const json = await response.json();
      json.agents = json.agents.map((agent) => agent.id === 'codex' ? { ...agent, ok: true } : agent);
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
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const progressValue = () => page.getByRole('progressbar').getAttribute('aria-valuenow');
    assert.equal(await progressValue(), '0');
    assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuemax'), '4');
    const appearance = page.locator('[data-start-look]');
    const dark = appearance.locator('[data-look-theme=dark]');
    const darkSaved = page.waitForResponse((res) =>
      res.url().endsWith('/api/ui') && res.request().method() === 'POST' && res.request().postDataJSON().theme === 'dark' && res.ok());
    await dark.click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    assert.equal(await dark.getAttribute('aria-pressed'), 'true', 'one click updates both the theme and its selected state');
    assert.equal(await dark.evaluate((button) => button === document.activeElement), true);
    await darkSaved;
    await page.reload();
    await step('welcome').waitFor();
    assert.equal(await dark.getAttribute('aria-pressed'), 'true', 'the selected theme survives a reload');
    const size = appearance.locator('[data-look-text=xlarge]');
    await size.focus();
    await page.keyboard.press('Space');
    assert.equal(await size.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('html').getAttribute('data-text'), 'xlarge');
    await go('next').click();
    await step('ai').waitFor();
    assert.equal(await progressValue(), '1');
    assert.ok((await page.getByRole('progressbar').boundingBox()).y >= 0, 'the next step starts with progress in view');
    assert.equal(await go('next').isDisabled(), true);
    assert.equal(await page.locator('[data-start-form=basics]').count(), 0);

    await page.locator('[data-start-path=dayshirube] a').click();
    const back = page.locator('a[href="#/start?step=ai"]');
    await back.waitFor();
    const checksBeforeReturn = authChecks;
    await back.click();
    await step('ai').waitFor();
    await headingFocused('ai');
    await page.waitForFunction(() => START.connections.codex === 'setup');
    assert.ok(authChecks > checksBeforeReturn, 'the connection is rechecked after returning from Account');

    await step('ai').locator('[data-start-setup=codex]').click();
    const drawer = page.locator('#drawer');
    await drawer.getByText('CLI が未検出', { exact: true }).waitFor();
    await drawer.locator('.conn-cmd code', { hasText: 'codex --version' }).waitFor();
    assert.equal(await drawer.getByRole('link', { name: '公式のインストール手順' }).count(), 1);
    assert.equal(await drawer.getByRole('button', { name: 'ログインを開く' }).count(), 0);
    drawerAuth = 'unknown';
    await drawer.getByRole('button', { name: 'CLI を探し直す' }).click();
    await drawer.getByText('ログインの確認が必要', { exact: true }).waitFor();
    assert.match(await drawer.locator('.conn-step').first().innerText(), /CLI を検出しました/);
    assert.equal(await drawer.getByRole('link', { name: '公式のインストール手順' }).count(), 0);
    drawerAuth = 'signed_out';
    await drawer.getByRole('button', { name: 'ログインを確かめる' }).click();
    await drawer.getByText('ログインが必要', { exact: true }).waitFor();
    assert.equal(signInRequests.length, 0, 'opening the drawer never launches sign-in');
    await drawer.getByRole('button', { name: 'ログインを開く' }).click();
    await drawer.getByRole('status').filter({ hasText: 'ログイン画面を開けませんでした' }).waitFor();
    await drawer.locator('.conn-cmd code').waitFor();
    assert.match(await drawer.locator('.conn-cmd code').innerText(), /CLI Tools/);
    await drawer.getByRole('button', { name: 'ログインを開く' }).click();
    await drawer.getByRole('status').filter({ hasText: '開いたウィンドウでログインしてください' }).waitFor();
    assert.deepEqual(signInRequests, Array(2).fill({ action: 'open-login', agent: 'codex' }));
    login = true;
    drawerAuth = 'signed_in';
    await drawer.getByRole('status').filter({ hasText: '接続済み' }).waitFor();
    assert.equal(await drawer.locator('[data-agent-test=text], [data-codex-folder-setup]').count(), 0);
    await drawer.getByRole('button', { name: 'セットアップを続ける' }).click();
    await step('hours').waitFor();
    assert.equal(await progressValue(), '2');
    await headingFocused('hours');

    const form = page.locator('[data-start-form=basics]');
    await form.locator('[name=name]').fill('田中');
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
    await page.locator('[data-start-form=project] [name=name]').fill('新サービス');
    await submit.click();
    await step('complete').waitFor();
    assert.equal(await progressValue(), '4');
    await headingFocused('complete');
    await go('later').click();
    await step('later').waitFor();
    await headingFocused('later');
    await page.locator('[data-start-form=person] [name=name]').fill('佐藤さん');
    await page.locator('[data-start-form=person] button[type=submit]').click();
    await page.locator('[data-start-form=person]').getByText('佐藤さん', { exact: true }).waitFor();
    await go('complete').click();
    await go('chat').click();
    const draft = page.locator('.chat-input').first();
    await draft.waitFor();
    assert.match(await draft.inputValue(), /今日やることを整理|organize today's work/);
    assert.equal(chatSends, 0);
    await page.goto(`${base}/#/start`, { waitUntil: 'domcontentloaded' });
    await step('complete').waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await browser.close();
  }
  console.log('start-form: ok');
})().catch((error) => { console.error(error); process.exitCode = 1; });
