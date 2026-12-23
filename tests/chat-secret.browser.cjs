// The token card of a chat reply: the person pastes only the value, it goes to the vault and never into a message or the page's text,
// and its last day shows on the calendar. The value is made up.
// Server: tests/code-viewer-server.py --chat-agents --starter-packs
const assert = require('node:assert/strict');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

const VALUE = 'tok_made-up_Value123';
(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976', shots = process.argv[5];
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [], sent = [], vault = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png') }); };
    const day = new Date(); day.setDate(day.getDate() < 15 ? 20 : 10);
    const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    const spec = { name: 'site-token', title: 'サイトのトークン', note: '配信の設定に使う', expires: date, url: 'https://example.com/tokens',
      env: { file: '/work/app/.env.local', key: 'SITE_TOKEN' }, value: 'ignored' };
    const sid = 'secret-fixture', places = [spec.env, { file: '/work/api/.env', key: 'TOKEN' }];
    await page.addInitScript((id) => localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: id, agent: 'codex' }])), sid);
    await page.route((url) => url.pathname === '/api/chat', (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        if (body.action === 'suggest') return route.fulfill({ json: { text: '' } });
        sent.push(body);
        return route.fulfill({ status: 500, json: { error: 'stop here' } });
      }
      return route.fulfill({ json: new URL(req.url()).searchParams.has('session') ? { history: [
        { role: 'user', text: 'トークンを設定したい' },
        { role: 'assistant', text: `発行したら、ここに貼ってください。\n\n\`\`\`secret\n${JSON.stringify(spec)}\n\`\`\`` },
      ] } : { sessions: [{ id: sid, cwd: '/tmp', agent: 'codex', title: 'トークン' }],
        agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', '既定']], modes: [['auto', 'おまかせ']] }], cli: true } });
    });
    // The first save meets another value in the file; the real vault keeps the token, without the file that is not there
    await page.route((url) => url.pathname === '/api/secrets', (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const body = route.request().postDataJSON(), { env, ...rest } = body;
      vault.push(body);
      if (body.value === 'tok_made-up_Next') return route.fulfill({ json: { name: body.name, secrets: [{ name: body.name, note: '', expires: '', envs: places }], renamed_in: [],
        synced: [{ ...places[0], done: true }, { ...places[1], exists: true }] } });
      if (body.action === 'env') return route.fulfill({ json: { name: body.name, secrets: [], env: body.env } });
      if (env && !env.replace) return route.fulfill({ status: 409, json: { error: '.env.local の SITE_TOKEN には別の値が入っています', exists: true } });
      return route.continue({ postData: JSON.stringify(rest) });
    });

    await page.goto(origin + '/#/chat');
    const card = page.locator('chat-secret');
    const value = card.locator('[name=value]');
    await value.waitFor();
    assert.equal(await card.locator('[name=name]').inputValue(), 'site-token');
    assert.equal(await card.locator('[name=note]').inputValue(), '配信の設定に使う');
    assert.equal(await card.locator('[name=expires]').inputValue(), date);
    assert.equal(await card.locator('a').getAttribute('href'), 'https://example.com/tokens');
    assert.equal(await value.inputValue(), '');
    assert.equal(await card.locator('[data-cs-kept]').isVisible(), false);
    // The chat may be drawn once more while it opens, which clears the message but keeps what was typed
    for (let left = 5; left; left--) {
      await card.locator('button[type=submit]').click();
      if (await card.getByText('トークンを貼り付けてください').waitFor({ timeout: 2000 }).then(() => true, () => left === 1 && Promise.reject(new Error('no message for an empty value')))) break;
    }
    assert.equal(vault.length, 0);

    const paste = (text) => value.evaluate((el, t) => { el.focus(); const data = new DataTransfer(); data.setData('text/plain', t); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); }, text);
    await paste('line one\nline two');   // a private key keeps its lines
    assert.equal(await value.evaluate((el) => el.tagName + el.value), 'TEXTAREAline one\nline two');
    await value.fill('');
    await paste(` ${VALUE}\n`);
    await page.evaluate(() => { const log = document.querySelector('.chat-log'); log.innerHTML = log.innerHTML; });   // the reply is drawn again
    assert.equal(await value.inputValue(), VALUE);
    assert.equal(await value.getAttribute('type'), 'password');   // one line again
    await card.locator('[data-cs-peek]').click();
    const seen = await page.evaluate(() => JSON.stringify(screenAct.outline()));
    assert.ok(!seen.includes(VALUE), 'the screen tool of the AI must not read the value');
    await card.locator('[data-cs-peek]').click();
    await shot('card');

    await card.locator('button[type=submit]').click();
    await page.locator('dialog[open]').getByText('新しい値に置き換えますか？').waitFor();
    await page.locator('dialog[open] button[value=ok]').click();
    await card.getByText('保存しました。AI には名前だけが伝わります。').waitFor();
    assert.deepEqual(vault.at(-1), { action: 'set', name: 'site-token', value: VALUE, note: '配信の設定に使う', expires: date, env: { ...spec.env, replace: true } });
    for (let end = Date.now() + 5000; !sent.some((b) => b.message) && Date.now() < end;) await page.waitForTimeout(50);
    assert.ok(sent.some((b) => b.message?.startsWith('🔒site-token を保管庫に保存し、`/work/app/.env.local` の `SITE_TOKEN` に設定しました。')), JSON.stringify(sent));
    assert.ok(!JSON.stringify(sent).includes(VALUE));
    assert.ok(!(await page.evaluate(() => document.documentElement.outerHTML + JSON.stringify(localStorage))).includes(VALUE));
    await shot('saved');

    // Bad blocks stay as code, and nothing can be pressed while the reply is arriving
    const drawn = await page.evaluate((good) => ['{"name":"a b!"}', '[]', '{"name":"x","url":"javascript:alert(1)"}', good].map((text, i) => {
      const t = document.createElement('template'); t.innerHTML = chatReplyHtml('```secret\n' + text + '\n```', '/tmp', i !== 3);
      const box = t.content.querySelector('chat-secret'); return box ? [JSON.parse(box.dataset.spec).url, 'wait' in box.dataset] : null; }), JSON.stringify(spec));
    assert.deepEqual(drawn, [null, null, ['', false], ['https://example.com/tokens', true]]);

    // The memo pad's vault shows the day, and the calendar too
    await page.goto(origin + '/#/memo');
    await page.waitForFunction(() => typeof secPanel === 'function');
    await page.evaluate(() => { secPanel(); });
    await page.locator('.sec-panel .sec-exp').getByText(date).waitFor();
    await shot('vault');
    await page.locator('.sec-panel [data-sec-edit="site-token"]').click();
    assert.equal(await page.locator('dialog[open] [name=sexpires]').inputValue(), date);
    await shot('edit');
    await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.remove()));
    await page.evaluate(async () => { if (!D.packs.find((p) => p.id === 'calendar')?.enabled) await api('/api/packs', { action: 'install', id: 'calendar' }); });
    await page.goto(origin + '/#/calendar');
    await page.reload();
    const cell = page.locator(`.cal-cell[data-day="${date}"]`);
    await cell.locator('.sec-due').getByText('site-token').waitFor();
    await shot('calendar');
    await cell.click();
    const row = page.locator('#drawer [data-sec-renew="site-token"], .drawer [data-sec-renew="site-token"]').first();
    await row.waitFor();
    await shot('day');
    await row.click();
    await page.locator('dialog[open] [name=sexpires]').fill('');
    await page.locator('dialog[open] button[value=ok]').click();
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
    await cell.locator('.sec-due').waitFor({ state: 'detached' });

    // Today tells about it two weeks before, three days before and after the last day. Closing hides it until the next stage
    const at = (n) => { const d = new Date(2030, 4, 20 - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    await page.evaluate((expires) => api('/api/secrets', { action: 'set', name: 'site-token', rename: 'site-token', value: 'tok_made-up_Value123', note: '配信の設定に使う', expires }), at(0));
    const open = async (left) => {
      await page.goto(`${origin}/?today=${at(left)}#/today`);
      await page.waitForFunction(() => typeof SEC !== 'undefined' && SEC.list && document.querySelector('.hero'));
      return page.locator('.sec-notices .notice');
    };
    assert.equal(await (await open(15)).count(), 0);
    for (const [left, text, kind] of [[14, 'あと14日', 'info'], [3, 'あと3日', 'warn'], [-1, '有効期限が切れました', 'warn']]) {
      const row = await open(left);
      await row.getByText(text).waitFor();
      assert.ok((await row.getAttribute('class')).includes(kind));
      await shot('today' + left);
      await row.locator('[data-sec-seen]').click();
      await row.waitFor({ state: 'detached' });
      assert.equal(await (await open(left)).count(), 0);
    }
    // Each stage has its own mark, and a new last day clears the notice
    const last = await open(0);
    await last.getByText('今日までです').waitFor();
    await last.locator('[data-sec-renew]').click();
    await page.locator('dialog[open] [name=sexpires]').fill('2031-01-31');
    await page.locator('dialog[open] button[value=ok]').click();
    await last.waitFor({ state: 'detached' });

    // A new value goes to the .env files that got the old one; a file with another value is asked about first
    await page.evaluate((envs) => { SEC.list = SEC.list.map((s) => ({ ...s, envs })); secEdit({ name: 'site-token', rename: 'site-token', title: 'トークンを更新' }); }, places);
    const dlg = page.locator('dialog.sec-dlg[open]');
    await dlg.getByText('.env の値も更新する').waitFor();
    assert.match(await dlg.locator('.sec-envs small').innerText(), /app\/\.env\.local SITE_TOKEN\s+api\/\.env TOKEN/);
    await dlg.locator('[name=svalue]').fill('tok_made-up_Next');
    await shot('renew');
    await dlg.locator('button[value=ok]').click();
    await page.getByText('app/.env.local SITE_TOKEN も新しい値にしました').waitFor();
    const ask = page.locator('dialog[open]').filter({ hasText: 'api/.env の TOKEN には、保管庫と違う値が入っています。' });
    await ask.waitFor();
    await shot('renew-ask');
    await ask.locator('button[value=ok]').click();
    await ask.waitFor({ state: 'detached' });
    await page.getByText('api/.env TOKEN も新しい値にしました').waitFor();
    assert.deepEqual(vault.at(-1), { action: 'env', name: 'site-token', env: { ...places[1], replace: true } });
    assert.ok(!('sync' in vault.at(-2)));
    assert.deepEqual(errors, []);
    console.log('ok chat-secret');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
