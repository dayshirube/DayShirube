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
    await page.goto(`${base}/#/start`, { waitUntil: 'domcontentloaded' });
    await step('welcome').waitFor();
    await go('next').click();
    await step('ai').waitFor();
    assert.equal(await go('next').isDisabled(), true);
    assert.equal(await page.locator('[data-start-form=basics]').count(), 0);

    await page.locator('[data-start-path=dayshirube] a').click();
    const back = page.locator('a[href="#/start?step=ai"]');
    await back.waitFor();
    login = true;
    await back.click();
    await step('ai').waitFor();
    await step('ai').getByRole('status').filter({ hasText: /利用可能|Ready to use/ }).waitFor();
    await headingFocused('ai');
    await go('next').click();
    await step('hours').waitFor();
    await headingFocused('hours');
    assert.ok(authChecks > 1, 'the connection is rechecked after returning from Account');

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
