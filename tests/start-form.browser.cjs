// 新しいワークスペースの試験サーバーで: node tests/start-form.browser.cjs <playwright-core> [chromium|-] [URL]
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
      return route.fulfill({ json: { plans: [{ id: 'ai', name: 'DayShirube AI', price: 980 }] } });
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
    await go('ai').click();
    await step('ai').waitFor();
    await page.locator('[data-start-plan=ai]').waitFor();
    assert.equal(await progressValue(), '1');
    assert.ok((await page.getByRole('progressbar').boundingBox()).y >= 0, 'the next step starts with progress in view');
    assert.equal(await go('next').isDisabled(), true);
    assert.equal(await page.locator('[data-start-form=basics]').count(), 0);
    assert.deepEqual(authChecks, []);
    assert.deepEqual(setupChecks, []);
    assert.deepEqual(accountReads, ['plans']);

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

    await cloud.getByRole('link').click();
    await page.getByRole('link', { name: 'はじめにに戻る' }).click();
    await step('ai').waitFor();
    await headingFocused('ai');
    assert.deepEqual(authChecks, ['codex'], 'returning from Account leaves the Cloud check to the user');
    await cloud.getByRole('button', { name: '接続を確認する' }).click();
    await connected(cloud).waitFor();
    assert.deepEqual(authChecks, ['codex', 'bridge-ai']);
    assert.equal(await step('ai').locator('[data-start-ai-row] .start-ok').count(), 3);
    const checkedBeforeReload = setupChecks.length;
    await page.reload();
    await connected(cloud).waitFor();
    assert.equal(await step('ai').locator('[data-start-ai-row] .start-ok').count(), 3);
    assert.equal(setupChecks.length, checkedBeforeReload);
    await page.goto(`${base}/#/start`);
    await connected(codex).waitFor();
    assert.equal(await go('next').isEnabled(), true);
    await go('next').click();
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
    assert.equal(await page.evaluate(() => CH.panes[CH.ap].agent), 'claude');
    await page.goto(`${base}/#/start`, { waitUntil: 'domcontentloaded' });
    await step('complete').waitFor();
    await page.goto(`${base}/#/start?step=welcome`);
    await step('welcome').waitFor();
    const checked = authChecks.length;
    await go('ai').click();
    await step('ai').waitFor();
    await connected(codex).waitFor();
    assert.equal(await step('ai').locator('.start-ok').count(), 3);
    assert.equal(authChecks.length, checked, 'appearance always leads to AI without checking any provider');
    assert.deepEqual(errors, []);
  } finally {
    finishClaude();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await browser.close();
  }
  console.log('start-form: ok');
})().catch((error) => { console.error(error); process.exitCode = 1; });
