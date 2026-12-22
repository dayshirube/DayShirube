// Run with code-viewer-server.py. All chat and vault traffic is intercepted locally. Every value is made up.
const assert = require('node:assert/strict');
const launch = require('./browser-launch.cjs');
const origin = process.argv[4] || 'http://127.0.0.1:8976';
const shots = process.env.SHOTS;

(async () => {
  for (const mobile of [false, true]) {
    const browser = await launch();
    try {
      const page = await browser.newPage({viewport: {width: mobile ? 390 : 1280, height: 820}, isMobile: mobile});
      page.setDefaultTimeout(8000);
      const calls = [], stored = [], errors = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.addInitScript(() => {
        localStorage.setItem('m-tab', 'chat');
        localStorage.setItem('m-chat', JSON.stringify({agent: 'claude'}));
      });
      await page.route(url => url.pathname === '/api/chat', route => {
        if (route.request().method() !== 'POST') return route.fulfill({json: {sessions: [], running: [], cli: true,
          ...(mobile ? {agents: [{id: 'claude', label: 'Claude', ok: true, models: [['', 'モデル: 既定']]}]} : {})}});
        const body = route.request().postDataJSON();
        if (body.action === 'limits') return route.fulfill({json: {limits: {}}});
        calls.push(body.action ? [body.action, body.text] : ['send', body.message]);
        return body.action ? route.fulfill({json: {ok: true}}) : route.fulfill({status: 400, json: {error: 'Stopped for test'}});
      });
      await page.route(url => url.pathname === '/api/secrets', route => {
        if (route.request().method() === 'POST') stored.push(route.request().postDataJSON());
        return route.fulfill({json: {secrets: [], lock: {on: false}}});
      });
      if (mobile) {
        const data = {ui: {language: 'ja'}, projects: []};
        await page.route('**/data.js', route => route.fulfill({contentType: 'text/javascript', body: `window.TASK_DATA = ${JSON.stringify(data)};`}));
        await page.route('**/api/data', route => route.fulfill({json: {data}}));
        await page.route('**/api/status', route => route.fulfill({json: {}}));
      }
      await page.goto(origin + (mobile ? '/m.html' : '/#/chat'));
      await page.waitForFunction(m => m ? typeof M !== 'undefined' && M.chat : CH.list && !CH.fetching, mobile);
      const box = page.locator(mobile ? '#m-chat-in' : 'textarea.chat-ta, .chat-in textarea, .chat-box textarea, #chatText, textarea').first();
      await box.waitFor();
      const dialog = page.locator('dialog.secret-ask');
      const value = () => page.evaluate(m => m ? document.querySelector('#m-chat-in').value : chatTa().value, mobile);
      const submit = async text => {
        calls.length = 0;
        await page.evaluate(({text, m}) => {
          const el = m ? document.querySelector('#m-chat-in') : chatTa();
          el.value = text; el.dispatchEvent(new Event('input', {bubbles: true}));
          void (m ? sendChat() : chatSend());
        }, {text, m: mobile});
      };
      const settled = async () => {   // the message went out and its (refused) run ended
        for (let i = 0; i < 100 && !calls.some(c => c[0] === 'send'); i++) await page.waitForTimeout(50);
        await page.waitForFunction(m => m ? !M.run : !chatRuns().length, mobile);
      };

      await submit('ふつうの相談です');
      await settled();
      assert.deepEqual(calls.map(c => c[0]), ['send']);
      assert.equal(await dialog.count(), 0);

      const text = 'パスワードは dummyPass99 です。鍵は q8Zr2LmX9vTe4KpW7sNd1BcY6hUf3GaJ';
      await submit(text);
      await dialog.waitFor();
      assert.equal(await dialog.locator('li').count(), 2);
      assert.ok(!(await dialog.innerText()).includes('dummyPass99'));
      assert.equal(await dialog.locator('[value="vault"]').count(), mobile ? 0 : 1);
      const fits = await dialog.evaluate(d => { const r = d.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && d.scrollWidth <= d.clientWidth; });
      assert.ok(fits, 'the question fits the screen');
      if (shots) await page.screenshot({path: `${shots}/secret-ask-${mobile ? 'phone' : 'pc'}.png`});
      await page.keyboard.press('Escape');
      await dialog.waitFor({state: 'detached'});
      assert.deepEqual(calls, []);
      assert.equal(await value(), text);   // nothing is lost by going back

      await submit(text);
      await dialog.locator('[value="hide"]').click();
      await settled();
      assert.deepEqual(calls, [['send', 'パスワードは [REDACTED] です。鍵は [REDACTED]']]);

      await submit(text);
      await dialog.locator('[value="as-is"]').click();
      await settled();
      assert.deepEqual(calls, [['allow-secrets', text], ['send', text]]);

      await submit('sk-proj-' + 'a1B2'.repeat(8));   // AI, payment and private keys can only be hidden
      await dialog.waitFor();
      assert.equal(await dialog.locator('[value="as-is"]').count(), 0);
      await dialog.locator('[value="hide"]').click();
      await settled();
      assert.deepEqual(calls, [['send', '[REDACTED]']]);

      if (!mobile) {
        await submit('パスワード: dummyPass99');
        await dialog.locator('[value="vault"]').click();
        const names = page.locator('dialog.sec-dlg');
        await names.locator('input').fill('審査用');
        await names.locator('button[value="ok"]').click();
        await settled();
        assert.deepEqual(calls, [['send', 'パスワード: 🔒『審査用』']]);
        assert.deepEqual(stored.map(s => [s.action, s.name, s.value]), [['set', '審査用', 'dummyPass99']]);
      }
      const card = await page.evaluate(m => {
        const e = {k: 'approve', id: 'a', name: 'Read', text: '/x/.env', key_files: ['.env'], can_remember: 'conversation'};
        const msgs = [], run = {job: 'j', msgs};
        if (m) { M.run = {job: 'j', queue: []}; M.msgs = []; mchatApproveEvent(e); return mchatApproveHtml(M.msgs[0]); }
        CH.runs.j = run; chatApproveEvent(msgs, run, e); const html = chatApproveHtml(msgs[0]); delete CH.runs.j; return html;
      }, mobile);
      assert.ok(card.includes('鍵や接続情報が入っている可能性があるファイルを読みます：.env'));
      if (!mobile) assert.ok(card.includes('この会話では許可') && card.includes('表示されたファイル'));
      assert.deepEqual(errors, []);
      console.log(mobile ? 'mobile OK' : 'desktop OK');
    } finally {
      await browser.close();
    }
  }
})().catch(e => { console.error(e.stack || e.message); process.exitCode = 1; });
