// 部品からの操作（chat-widgets.js）: 比較の「これにする」で送る・AI が作った画面から入力欄へ下書き・答えたあとは押せない
// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1100, height: 1200 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const sid = 'act-fixture';
    const compare = JSON.stringify({ title: '進め方', items: [
      { name: '毎週出す', good: ['戻しやすい'], pick: true, send: '毎週出す方式で、来週の分から進めて' },
      { name: '月1で出す', bad: ['差分が大きい'] },
    ] });
    // 読み込んだ直後に勝手に入れようとする（押していないので無視される）。ボタンを押したときだけ入る
    const widget = '<div class="card"><input id="m" type="range" min="1" max="10" value="3"><button class="primary" id="go" onclick="DayShirube.draft(\'毎月 \'+m.value+\' 万円で続けて\')">この条件で相談</button>'
      + '<button id="spam" onclick="for(let i=0;i<5;i++)DayShirube.draft(\'連打\'+i)">連打</button></div>'
      + '<script>DayShirube.draft("勝手に入れる");setTimeout(()=>DayShirube.draft("あとから勝手に"),300)<\/script>';
    const reply = ['比べました。', '```compare', compare, '```', '', '```widget', widget, '```'].join('\n');
    let history = [{ role: 'user', text: '比べて' }, { role: 'assistant', text: reply }];
    const sent = [];
    await page.addInitScript(id => window === top && localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: id, agent: 'codex' }])), sid);
    await page.route(url => url.pathname === '/api/chat', route => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        if (body.action === 'suggest') return route.fulfill({ json: { text: '' } });
        sent.push(body);
        return route.fulfill({ status: 500, json: { error: 'stop here' } });
      }
      const query = new URL(req.url()).searchParams;
      return route.fulfill({ json: query.has('session') ? { history } : {
        sessions: [{ id: sid, cwd: '/tmp', agent: 'codex', title: '操作の確認' }],
        agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', '既定']], modes: [['auto', 'おまかせ']] }], cli: true,
      } });
    });
    await page.goto(origin + '/#/chat');
    // Playwright の evaluate・locator は「押された」扱いになる（5秒ほど残る）。読み込み直後は何も触らずに待つ
    await page.waitForTimeout(3000);
    const ta = page.locator('.chat-input[data-pane="0"]');
    const cards = page.locator('.chat-md .cw-card');
    await cards.first().waitFor();
    // 比較: カードごとに「これにする」。send があればその文、無ければ「〈name〉で進めて」
    const picks = page.locator('.chat-md .cw-pick');
    assert.equal(await picks.count(), 2);
    assert.equal(await picks.nth(0).getAttribute('data-chat-choice'), '毎週出す方式で、来週の分から進めて');
    assert.equal(await picks.nth(1).getAttribute('data-chat-choice'), '「月1で出す」で進めて');

    // AI が作った画面: 押していないときの下書きは入らない
    const frame = page.frameLocator('.chat-md iframe.cw-frame');
    assert.equal(await ta.inputValue(), '');
    await frame.locator('#go').waitFor();
    // 押すと入力欄に入る（送信はしない）
    await frame.locator('#m').fill('7');
    await frame.locator('#go').click();
    await page.waitForFunction(() => document.querySelector('.chat-input[data-pane="0"]').value === '毎月 7 万円で続けて');
    assert.equal(sent.length, 0, '下書きは送らない');
    // 入力欄に別の文があるときは、置き換えてよいか確かめる（やめると残る）
    await ta.fill('自分で書いた文');
    await frame.locator('#m').fill('9');
    await page.waitForTimeout(1100);   // 1秒に1回
    await frame.locator('#go').click();
    const dlg = page.locator('dialog.ask[open]');
    await dlg.waitFor();
    assert.match(await dlg.textContent(), /毎月 9 万円で続けて/);
    await dlg.locator('button[value="cancel"]').click();
    await page.waitForTimeout(300);
    assert.equal(await ta.inputValue(), '自分で書いた文');
    // 連打しても1回だけ（1秒に1回）
    await ta.fill('');
    await page.waitForTimeout(1100);
    await frame.locator('#spam').click();
    await page.waitForTimeout(300);
    assert.equal(await ta.inputValue(), '連打0');

    // 比較の「これにする」で送る
    await ta.fill('');
    await picks.nth(0).click();
    await page.waitForTimeout(500);
    assert.ok(sent.some(b => b.message === '毎週出す方式で、来週の分から進めて'), JSON.stringify(sent));

    // 答えたあと: 選んだカードに印、ボタンは押せない、画面からの下書きも入らない
    history = [...history, { role: 'user', text: '毎週出す方式で、来週の分から進めて' }, { role: 'assistant', text: '了解です。' }];
    await page.reload();
    await cards.first().waitFor();
    assert.equal(await page.locator('.chat-md .cw-card.chosen').count(), 1);
    assert.match(await page.locator('.chat-md .cw-card.chosen').textContent(), /毎週出す/);
    assert.equal(await page.locator('.chat-md .cw-pick').first().evaluate(b => getComputedStyle(b).pointerEvents), 'none');
    const before = await page.locator('.chat-input[data-pane="0"]').inputValue();   // 送れなかった文が戻っていることがある
    await page.frameLocator('.chat-md iframe.cw-frame').locator('#go').click();
    await page.locator('.toast', { hasText: 'いちばん新しい返事の中でだけ使えます' }).first().waitFor();
    assert.equal(await page.locator('.chat-input[data-pane="0"]').inputValue(), before);

    assert.deepEqual(errors, []);
    await page.locator('.chat-md .cw').first().screenshot({ path: require('node:path').join(process.env.SHOT_DIR || require('node:os').tmpdir(), 'chat-widgets-act.png') });
    console.log('ok chat-widgets-act');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
