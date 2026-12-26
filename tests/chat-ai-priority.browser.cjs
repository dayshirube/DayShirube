// Run with tests/code-viewer-server.py --chat-agents, using the same browser arguments as code-viewer.browser.cjs.
// Cost, balance or accuracy in the DayShirube AI model menu: PC chat, settings and phone chat.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu']);
  let phoneBrowser;
  const shot = (page, name) => process.env.SHOT_DIR ? page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }) : null;
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const errors = [], sent = [];
    const agent = {
      id: 'bridge-ai', label: 'DayShirube AI', ok: true, default_model: 'priority-balance',
      models: [['', '作業のモデル: 既定'], ['priority-save', '節約'], ['priority-balance', 'バランス'], ['priority-accurate', '正確さ'], ['gpt-6.1-terra', 'gpt-6.1-terra']],
      modes: [['safe', '許可: データの変更は確認'], ['auto', '許可: おまかせ（データの変更も自動）']],
      chat_defaults: { model: '', effort: '', mode: '', speed: 'default', max_running: 4, hidden_models: [] },
    };
    const mock = async (page) => {
      page.setDefaultTimeout(15000);
      page.on('pageerror', error => errors.push(error.message));
      await page.route(url => url.pathname === '/api/chat', route => {
        const req = route.request();
        if (req.method() === 'POST') {
          const body = req.postDataJSON();
          if (!body.action) { sent.push(body); return route.fulfill({ json: { error: 'fixture' }, status: 400 }); }
          return route.fulfill({ json: { ok: true } });
        }
        return route.fulfill({ json: { sessions: [], running: [], history: [], agents: [agent], cli: true } });
      });
    };

    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    await page.addInitScript(() => localStorage.setItem('focus-chat-tune', '1'));   // the AI pickers start folded without conversations
    await mock(page);
    await page.route(url => url.pathname === '/api/settings', async route => {
      if (route.request().method() !== 'GET') return route.continue();
      const data = await (await page.request.get(route.request().url(), { headers: { 'X-Focus': '1' } })).json();
      const chat = (data.settings || data).chat;
      if (chat) chat.agents = [agent];
      return route.fulfill({ json: data });
    });
    await page.goto(origin + '/#/chat');
    const picker = page.locator('.chat-pick:has([data-chat-pick-opt="model"])').first();
    const options = picker.locator('[data-chat-pick-opt="model"]');
    const openMenu = async (button, option) => {   // a late first render can close the menu
      for (let i = 0; i < 5; i++) {
        await button.click();
        await page.waitForTimeout(300);
        if (await option.isVisible()) return;
      }
      assert.fail('menu did not stay open');
    };
    await page.waitForFunction(() => CH.agents?.some(a => a.default_model === 'priority-balance'));
    await openMenu(picker.locator('[data-chat-pick]'), options.first());
    assert.deepEqual((await options.locator('b').allTextContents()), ['バランス（既定）', '節約', '正確さ', 'GPT-6.1 Terra']);
    assert.match(await options.nth(0).textContent(), /使い分け/);
    assert.match(await options.nth(1).textContent(), /安い AI/);
    assert.match(await options.nth(2).textContent(), /費用は高くなります/);
    await shot(page, 'priority-pc');
    await picker.locator('[data-v="priority-save"]').click();
    assert.match(await picker.locator('[data-chat-pick]').textContent(), /節約/);
    await page.locator('.chat-input').first().fill('hello');
    await Promise.all([page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/chat' && !!r.request().postDataJSON().message),
      page.locator('.chat-input').first().press('Enter')]);
    assert.equal(sent.at(-1).model, 'priority-save');

    await page.goto(origin + '/#/settings?tab=ai');
    const setting = page.locator('.chat-pick:has(#set-chat-bridge-ai-model)');
    await setting.waitFor();
    await openMenu(setting.locator('#set-chat-bridge-ai-model'), setting.locator('.chat-pick-opt').first());
    assert.match(await setting.locator('#set-chat-bridge-ai-model').textContent(), /バランス（既定）/);
    assert.deepEqual(await setting.locator('.chat-pick-opt b').allTextContents(), ['バランス（既定）', '節約', '正確さ', 'GPT-6.1 Terra']);
    assert.match(await setting.locator('.chat-pick-opt').first().textContent(), /使い分け/);
    await shot(page, 'priority-settings');

    await browser.close();   // one context per single-process browser
    phoneBrowser = await launchChromium(['--single-process', '--disable-gpu']);
    const phone = await phoneBrowser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await mock(phone);
    await phone.addInitScript(() => { localStorage.setItem('m-tab', 'chat'); localStorage.setItem('m-chat', JSON.stringify({ sid: null, agent: 'bridge-ai' })); });
    await phone.goto(origin + '/m.html');
    const select = phone.locator('#m-model');
    await select.waitFor({ state: 'attached' });
    assert.deepEqual(await select.locator('option').allTextContents(), ['バランス（既定）', '節約', '正確さ', 'GPT-6.1 Terra']);
    await select.selectOption('priority-accurate');
    assert.match(await phone.locator('#m-model').getAttribute('aria-label'), /正確さ/);
    await shot(phone, 'priority-phone');

    assert.deepEqual(errors, []);
    console.log('ok chat-ai-priority');
  } finally {
    await browser.close();
    await phoneBrowser?.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
