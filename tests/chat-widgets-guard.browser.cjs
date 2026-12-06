// AI が作った画面（```widget）の守り（chat-widgets.js）
//   - 枠が勝手に下書きを入れ続けても、入力欄で打っている間・ほかを押したときには入らない（その枠の中で押したときだけ）
//   - フォームの送信は外へ出ない。ほかのページへ移ろうとしたら枠を消す
// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1100, height: 1200 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [], left = [];
    page.on('pageerror', e => errors.push(String(e)));
    // 外への道。CSP で止まったものは数えない（ブラウザが送ろうとしたものだけ）
    page.on('request', r => { if (r.url().includes('/leak-')) left.push(r.url().replace(/.*\/(leak-[a-z]+).*/, '$1')); });
    await page.route(url => url.pathname.startsWith('/leak-'), route => route.fulfill({ body: 'leaked' }));
    const polling = '<div class="card">試算 <button id="go" onclick="DayShirube.draft(\'押した下書き\')">入れる</button></div><script>setInterval(()=>DayShirube.draft("勝手な下書き"),400)<\/script>';
    const form = `<form id="f" action="${origin}/leak-form" method="get"><input name="d" value="secret"></form><script>setTimeout(()=>f.submit(),200)<\/script><p id="form">フォーム</p>`;
    const nav = `<p>移動</p><script>setTimeout(()=>{location.href="${origin}/leak-nav?d=secret"},300)<\/script>`;
    const reply = ['見てください。', '```widget', polling, '```', '', '```widget', form, '```', '', '```widget', nav, '```'].join('\n');
    const history = [{ role: 'user', text: '試算して' }, { role: 'assistant', text: reply }];
    await page.addInitScript(() => window === top && localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: 'guard', agent: 'codex' }])));
    await page.route(url => url.pathname === '/api/chat', route => {
      if (route.request().method() === 'POST') return route.fulfill({ json: { text: '' } });
      const query = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: query.has('session') ? { history } : {
        sessions: [{ id: 'guard', cwd: '/tmp', agent: 'codex', title: '守りの確認' }],
        agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', '既定']], modes: [['auto', 'おまかせ']] }], cli: true,
      } });
    });
    await page.goto(origin + '/#/chat');
    const ta = page.locator('.chat-input[data-pane="0"]');
    await page.locator('.chat-md iframe.cw-frame').first().waitFor();

    // 入力欄で打っている間、枠が入れ続けようとしても確認も置き換えも出ない
    await ta.click();
    await page.keyboard.type('自分の文を書いている途中', { delay: 120 });
    await page.waitForTimeout(800);
    assert.equal(await page.locator('dialog.ask[open]').count(), 0, '打っている間に確認が出た');
    assert.equal(await ta.inputValue(), '自分の文を書いている途中');
    // 空の入力欄でほかの所を押しても入らない
    await ta.fill('');
    await page.locator('.chat-md p').first().click();
    await page.waitForTimeout(900);
    assert.equal(await ta.inputValue(), '');
    // その枠の中で押せば入る（勝手に呼び続けている分は、押した直後の1回だけ通ることがある）
    await page.frameLocator('.chat-md iframe.cw-frame').first().locator('#go').click();
    await page.waitForFunction(() => /下書き/.test(document.querySelector('.chat-input[data-pane="0"]').value));
    // 枠の中を押した直後は、その枠の呼び出しが続けて届くことがある（置き換えの確認が出たら断る）
    await page.waitForTimeout(1200);
    for (const d of await page.locator('dialog.ask[open] button[value="cancel"]').all()) await d.click();

    // フォームは送れない。ほかのページへ移ろうとした枠は消える
    await page.locator('.chat-md .cpv-err', { hasText: 'ほかのページへ移ろうとしたので止めました' }).waitFor();
    assert.ok(!left.includes('leak-form'), 'フォームが外へ送られた: ' + left.join(','));
    assert.equal(await page.locator('.chat-md iframe.cw-frame').count(), 2, '移った枠だけ消える');
    assert.equal(await page.frameLocator('.chat-md iframe.cw-frame').nth(1).locator('#form').count(), 1);
    const sandbox = await page.locator('.chat-md iframe.cw-frame').first().getAttribute('sandbox');
    assert.equal(sandbox, 'allow-scripts');
    assert.deepEqual(errors, []);
    console.log('ok chat-widgets-guard');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
