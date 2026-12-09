// チャットの生成 UI（chat-widgets.js）: 比較・流れ・数字の型と、切り離した枠で動く ```widget
// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1100, height: 1400 } });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const sid = 'widgets-fixture';
    const j = (o) => JSON.stringify(o, null, 1);
    const compare = j({ title: 'リリースの進め方', items: [
      { name: '毎週出す', tag: '小さく', good: ['戻しやすい'], bad: ['確認が毎週要る'], pick: true },
      { name: '月1で出す', good: ['まとめて確認'], bad: ['差分が大きい'], note: '大きな変更向き' },
    ] });
    const timeline = j({ title: 'リリースの流れ', items: [
      { when: '12/2', title: '候補を作る', state: 'done' },
      { when: '12/4', title: '署名と公証', note: 'タイムスタンプ付き', state: 'now' },
      { when: '12/6', title: '配る', state: 'next' },
    ] });
    const stats = j({ title: '今週', items: [{ label: '完了', value: '12', unit: '件', delta: '+3', tone: 'good' }, { label: '待ち', value: '4', unit: '件' }] });
    const widget = '<div class="card"><h3>試算</h3><input id="n" type="range" min="1" max="10" value="3"> <b id="out">3</b><button class="primary" id="b">2倍</button>'
      + '<img id="ext" src="https://example.com/x.png"></div><script>const n=document.getElementById("n"),o=document.getElementById("out");'
      + 'n.oninput=()=>o.textContent=n.value;document.getElementById("b").onclick=()=>{o.textContent=n.value*2};'
      + 'let leak="no";try{leak=String(parent.document.title)}catch(e){leak="blocked"}document.body.dataset.leak=leak;'
      + 'document.body.dataset.accent=getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();<\/script>';
    const text = ['比べると', '```compare', compare, '```', '```timeline', timeline, '```', '```stats', stats, '```', '```widget', widget, '```', '```compare', '{壊れた', '```', '', '`stats', stats, '`', '', '文中の `compare` はそのまま'].join('\n');
    await page.addInitScript(id => window === top && localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: id, agent: 'codex' }])), sid);
    let external = 0;
    await page.route(/example\.com/, route => { external++; return route.abort(); });
    await page.route(url => url.pathname === '/api/chat', route => {
      const query = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: query.has('session') ? { history: [
        { role: 'user', text: '比べて' }, { role: 'assistant', text },
      ] } : {
        sessions: [{ id: sid, cwd: '/tmp', agent: 'codex', title: '生成 UI の確認' }],
        agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', '既定']], modes: [['auto', 'おまかせ']] }], cli: true,
      } });
    });
    await page.goto(origin + '/#/chat');
    const blocks = page.locator('.chat-md .cpv');
    // 比較
    const cmp = blocks.nth(0);
    await cmp.locator('.cw-card').first().waitFor();
    assert.equal(await cmp.locator('.cw-card').count(), 2);
    assert.equal(await cmp.locator('.cw-card.pick').count(), 1);
    assert.match(await cmp.locator('.cw-card.pick').textContent(), /おすすめ/);
    assert.equal(await cmp.locator('.cpv-lang').textContent(), '比較');
    // 流れ
    const tl = blocks.nth(1);
    assert.equal(await tl.locator('.cw-timeline li').count(), 3);
    assert.equal(await tl.locator('.cw-timeline li.now').count(), 1);
    // 数字
    const st = blocks.nth(2);
    assert.equal(await st.locator('.cw-stat').count(), 2);
    assert.match(await st.locator('.cw-delta.good').textContent(), /\+3/);
    // 自由な画面: 動く・画面の色を受け取る・本体には届かない・外へ通信しない・高さが中身に合う
    const fr = blocks.nth(3).locator('iframe.cw-frame');
    await fr.waitFor();
    const f = page.frameLocator('.chat-md .cpv >> nth=3 >> iframe.cw-frame');
    await f.locator('#n').fill('5');
    assert.equal(await f.locator('#out').textContent(), '5');
    await f.locator('#b').click();
    assert.equal(await f.locator('#out').textContent(), '10');
    assert.equal(await f.locator('body').getAttribute('data-leak'), 'blocked');
    assert.ok((await f.locator('body').getAttribute('data-accent')).length > 0);
    await page.waitForFunction(() => { const x = document.querySelector('iframe.cw-frame'); return x && parseInt(x.style.height) > 60; });
    assert.equal(external, 0, '外の画像を読みに行った');
    // バッククォート1つで書いた部品も部品にする。文中の `compare` は短いコードのまま
    await blocks.nth(5).locator('.cw-stat').first().waitFor();
    assert.equal(await blocks.nth(5).locator('.cw-stat').count(), 2);
    assert.equal(await page.locator('.chat-md p code', { hasText: 'compare' }).count(), 1);
    // 読めない JSON は理由を出す
    await blocks.nth(4).locator('.cpv-err').waitFor();
    // コード → プレビューに戻しても出ている
    await cmp.locator('[data-cpv-tab="code"]').click();
    assert.ok(await cmp.locator('pre').isVisible());
    assert.ok(await cmp.locator('[data-cpv-for="code"]').isVisible());
    assert.ok(!(await cmp.locator('[data-cpv-shot]').isVisible()));
    await cmp.locator('[data-cpv-tab="preview"]').click();
    assert.ok(await cmp.locator('.cw-card').first().isVisible());
    // プレビューでは「画像コピー」だけ。部品が PNG になる（「これにする」を外した高さ）
    assert.ok(await cmp.locator('[data-cpv-shot]').isVisible());
    assert.ok(!(await cmp.locator('[data-cpv-for="code"]').isVisible()));
    for (const i of [0, 1, 2]) {
      const png = await page.evaluate(async (i) => {
        const b = await cwToPng(document.querySelectorAll('.chat-md .cpv .cw')[i]);
        const im = await createImageBitmap(b);
        return { type: b.type, w: im.width, h: im.height, url: await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }) };
      }, i);
      assert.equal(png.type, 'image/png');
      assert.ok(png.w > 400 && png.h > 100, JSON.stringify([png.w, png.h]));
      if (i === 0) require('node:fs').writeFileSync(require('node:path').join(process.env.SHOT_DIR || require('node:os').tmpdir(), 'chat-widgets-copy.png'), Buffer.from(png.url.split(',')[1], 'base64'));
    }
    assert.deepEqual(errors, []);
    const shot = (name) => page.screenshot({ path: require('node:path').join(process.env.SHOT_DIR || require('node:os').tmpdir(), `chat-widgets-${name}.png`), fullPage: true });
    await shot('light');
    // 明暗を切り替えると、枠の中も画面の色を受け取り直す
    const before = await f.locator('body').getAttribute('data-accent');
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() !== '');
    await f.locator('body[data-accent]').waitFor();
    assert.notEqual(await f.locator('body').getAttribute('data-accent'), before);
    // はじめから暗い表示で開いた見た目
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.evaluate(() => { delete document.documentElement.dataset.theme; localStorage.removeItem('theme'); });
    await page.reload();
    await page.locator('iframe.cw-frame').waitFor();
    await page.waitForTimeout(400);
    await shot('dark');
    console.log('ok chat-widgets');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
