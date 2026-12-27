// The login-form scripts the Mac app runs in the right-panel Web (PW_CAPTURE_JS / PW_FILL_JS in tools/mac_desktop/DayShirube.swift).
// They are taken from the Swift source and run on sample forms here (no server needed).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

const swift = fs.readFileSync(path.join(__dirname, '..', 'tools', 'mac_desktop', 'DayShirube.swift'), 'utf8');
const script = (name) => { const m = swift.match(new RegExp(`let ${name} = #"""\\n([\\s\\S]*?)\\n"""#`)); assert.ok(m, name); return m[1]; };
const CAPTURE = script('PW_CAPTURE_JS'), FILL = script('PW_FILL_JS');

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage();
    const fill = (u, p) => page.evaluate(([body, u, p]) => new Function('u', 'p', body)(u, p), [FILL, u, p]);

    await page.evaluate(() => { window.webkit = { messageHandlers: { dsPw: { postMessage: () => {} } } }; });
    await page.addScriptTag({ content: CAPTURE });
    // Fill: the user name field just before the password field, with input events (for pages built with React etc.)
    await page.setContent(`<input name="q" type="search"><form><input id="nl" type="email" placeholder="newsletter"></form>
      <form id="login"><input id="u" type="text" autocomplete="username"><input id="p" type="password"><button>Sign in</button></form>`);
    await page.evaluate(() => { window.events = 0; document.getElementById('p').addEventListener('input', () => window.events++); });
    assert.equal(await fill('taro@example.com', 's3cret"\'`${x}'), 3);
    assert.deepEqual(await page.evaluate(() => [u.value, p.value, nl.value, window.events]), ['taro@example.com', 's3cret"\'`${x}', '', 1]);

    // Two-step login: only the user name page → fills that field; hidden fields are skipped
    await page.setContent(`<input type="text" style="display:none" id="hid"><input id="ident" name="identifier" type="email">`);
    assert.equal(await fill('taro@example.com', 'x'), 1);
    assert.deepEqual(await page.evaluate(() => [ident.value, hid.value]), ['taro@example.com', '']);

    // Capture: sending the form passes the user name and password once
    await page.setContent(`<form id="f" onsubmit="return false"><input id="u" type="email"><input id="p" type="password"><button id="b">Sign in</button></form>`);
    await page.evaluate(() => { window.sent = []; window.webkit = { messageHandlers: { dsPw: { postMessage: (m) => window.sent.push(m) } } }; });
    await page.addScriptTag({ content: CAPTURE });
    await page.fill('#u', 'hanako@example.com'); await page.fill('#p', 'pw-1');
    await page.click('#b'); await page.press('#p', 'Enter');
    assert.deepEqual(await page.evaluate(() => window.sent.filter((m) => !m.step)), [{ u: 'hanako@example.com', p: 'pw-1' }]);
    // Nothing is sent while the password is empty
    await page.fill('#p', ''); await page.click('#b');
    assert.equal(await page.evaluate(() => window.sent.filter((m) => !m.step).length), 1);
    // Two-step login: the user name page passes only the user name; the app hears when the password field appears
    await page.setContent(`<div id="step1"><input id="email" type="email" name="identifier"><button id="next">Next</button></div><div id="step2" hidden><input id="pw" type="password"><button id="go">Sign in</button></div>`);
    await page.evaluate(() => { window.sent = []; window.webkit = { messageHandlers: { dsPw: { postMessage: (m) => window.sent.push(m) } } }; });
    await page.addScriptTag({ content: CAPTURE });
    await page.waitForTimeout(400);
    assert.deepEqual(await page.evaluate(() => window.sent), [], 'no password field yet');
    await page.fill('#email', 'jiro@example.com');
    await page.click('#next');
    await page.evaluate(() => { step1.hidden = true; step2.hidden = false; });
    await page.waitForFunction(() => window.sent.some((m) => m.step === 'pwfield'));
    await page.fill('#pw', 'pw-2'); await page.click('#go');
    assert.deepEqual(await page.evaluate(() => window.sent), [{ step: 'user', u: 'jiro@example.com' }, { step: 'pwfield' }, { u: 'jiro@example.com', p: 'pw-2' }]);
    // A search box is not taken for a user name
    await page.setContent(`<input id="q" type="search" name="q"><input id="t" type="text" name="q2"><button id="s">Search</button>`);
    await page.evaluate(() => { window.sent = []; });
    await page.addScriptTag({ content: CAPTURE });
    await page.fill('#t', 'weather'); await page.click('#s');
    assert.deepEqual(await page.evaluate(() => window.sent), []);
    // Isolated page script: no login credential is filled into a new-password form.
    const form = async html => {
      await page.goto('about:blank');
      await page.setContent(html);
      await page.evaluate(() => { window.sent = []; window.webkit = {messageHandlers: {dsPw: {postMessage: m => window.sent.push(m)}}}; });
      await page.addScriptTag({content: CAPTURE});
      return page.evaluate(() => window.sent.find(m => m.step === 'create'));
    };
    const make = token => page.evaluate(t => window.dsFillNew(t, 'Test-Value.12345', 'example-id'), token);
    const pair = '<input type="password" aria-label="パスワードの作成" maxlength="16"><input type="password" aria-label="確認">';
    const change = await form('<form onsubmit="return false">' + pair + '<button>Next</button></form>');
    assert.equal(change.count, 2);
    assert.equal(change.length, 16);
    assert.equal(await fill('id', 'old'), 0);
    assert.equal(await make('stale'), false);
    await page.evaluate(() => {
      window.changed = 0;
      document.addEventListener('input', () => window.changed++);
    });
    assert.equal(await make(change.token), true);
    assert.equal(await make(change.token), false);
    assert.equal(await page.evaluate(() => window.changed), 2);
    assert.deepEqual(await page.locator('input').evaluateAll(xs => xs.map(x => x.value)), ['Test-Value.12345', 'Test-Value.12345']);
    assert.equal(await page.evaluate(() => window.sent.some(m => m.p)), false);
    await page.click('button');
    assert.deepEqual(await page.evaluate(() => window.sent.filter(m => m.p)), [{u:'example-id', p:'Test-Value.12345'}]);

    const triple = await form('<form onsubmit="return false"><input autocomplete="current-password" type="password" value="old">' + pair + '<button>Change</button></form>');
    assert.equal(await make(change.token), false);
    assert.equal(await make(triple.token), true);
    assert.equal(await page.locator('input').first().inputValue(), 'old');
    await page.locator('input').last().fill('mismatch');
    await page.click('button');
    assert.equal(await page.evaluate(() => window.sent.some(m => m.p)), false);
    await page.locator('input').last().fill('Test-Value.12345');
    await page.evaluate(() => [...document.querySelectorAll('input')].slice(1).forEach(e => e.type = 'text'));
    await page.click('button');
    assert.equal(await page.evaluate(() => window.sent.find(m => m.p).p), 'Test-Value.12345');
    const once = await form('<input type="password" autocomplete="new-password" minlength="24">');
    assert.equal(once.length, 24);
    assert.equal(once.count, 1);
    const swapped = await form(pair);
    await page.evaluate(() => { document.body.innerHTML = document.body.innerHTML; });
    assert.equal(await make(swapped.token), false);
    const typed = await form(pair);
    await page.locator('input').first().fill('already typed');
    assert.equal(await make(typed.token), false);
    assert.equal(await page.locator('input').first().inputValue(), 'already typed');
    for (const html of [
      '<input type="password">',
      '<input type="password" autocomplete="current-password"><input type="password">',
      '<form><input type="password"></form><form><input type="password" name="confirm"></form>',
      '<input type="password" autocomplete="new-password" maxlength="8">',
      '<input type="password" autocomplete="new-password" disabled>',
      '<input type="password" autocomplete="new-password" hidden>',
      '<input type="password" autocomplete="new-password" readonly>',
    ]) assert.equal(await form(html), undefined, html);
    // Exercise the actual isolated-world Windows script on a synthetic HTTPS page.
    const cs = fs.readFileSync(path.join(__dirname, '..', 'tools', 'windows_desktop', 'DesktopVault.cs'), 'utf8');
    const code = cs.match(/const string script = @"([\s\S]+?)";/)[1];
    const site = 'https://test.invalid/login';
    await page.route(site, route => route.fulfill({contentType:'text/html', body:'<body></body>'}));
    await page.goto(site);
    const winFill = (url = site) => page.evaluate(([script, url]) =>
      new Function('return ' + script)()({url, user:'test', pw:'example'}), [code, url]);
    await page.setContent('<form><input id="login"><input id="secret" type="password"></form>');
    assert.equal(await winFill(site + '?changed'), false);
    assert.equal(await winFill(), true);
    assert.deepEqual(await page.evaluate(() => [login.value, secret.value]), ['test','example']);
    assert.equal(await winFill(), false);
    for (const html of [
      '<form action="https://elsewhere.invalid"><input type="password"></form>',
      '<input value="other"><input type="password">',
      '<input type="password" autocomplete="new-password">',
      '<input type="password" style="opacity:0">',
      '<input type="password"><input type="password">',
    ]) {
      await page.setContent(html);
      assert.equal(await winFill(), false, html);
    }
    console.log('web-passwords ok');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
