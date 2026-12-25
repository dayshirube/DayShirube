// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
    const sid = 'map-fixture';
    const map = JSON.stringify({
      title: '1日目と2日目',
      points: [
        { name: 'ホテル', lat: 48.8698, lng: 2.3317, day: 1, time: '9:00' },
        { name: '美術館', lat: 48.8606, lng: 2.3376, day: 1, note: '予約済み' },
        { name: '駅', lat: 48.8443, lng: 2.3744, day: 2 },
        { name: '座標なし', day: 2 },
      ],
      lines: [{ path: ['ホテル', '美術館'], label: '徒歩15分', mode: 'walk' }, { from: '美術館', to: '駅', mode: 'train', day: 2 }],
    }, null, 1);
    await page.addInitScript(id => localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: id, agent: 'codex' }])), sid);
    // 地図の画像は外へ取りに行かない（1x1 の PNG を返す）
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const tileReferers = [];
    // 遠隔画面の Referrer-Policy を再現し、タイルに渡る情報を確かめる。
    await page.route(url => url.pathname === '/', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), 'referrer-policy': 'no-referrer' } });
    });
    await page.route(/tile\.openstreetmap\.org/, async route => {
      tileReferers.push((await route.request().allHeaders()).referer);
      await route.fulfill({ body: png, contentType: 'image/png' });
    });
    await page.route(url => url.pathname === '/api/chat', route => {
      const query = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: query.has('session') ? { history: [
        { role: 'user', text: '旅程を地図で' },
        { role: 'assistant', text: ['旅程です', '```map', map, '```', '', '```map', '{壊れた', '```'].join('\n') },
      ] } : {
        sessions: [{ id: sid, cwd: '/tmp', agent: 'codex', title: '地図の確認' }],
        agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', '既定']], modes: [['auto', 'おまかせ']] }], cli: true,
      } });
    });
    await page.goto(origin + '/?fixture=chat-map#/chat');
    const block = page.locator('.chat-md .cpv').first();
    await block.locator('.cmap-box.leaflet-container').waitFor();
    assert.equal(await block.locator('.cmap-pin').count(), 3);
    assert.equal(await block.locator('path.leaflet-interactive').count(), 2);
    assert.equal(await block.locator('.cmap-legend span').count(), 2);
    assert.equal(await block.locator('ol.cmap-list li').count(), 3);
    assert.match(await block.locator('.cmap-gmap').first().getAttribute('href'), /google\.com\/maps\/search\/\?api=1&query=48\.8698%2C2\.3317/);
    assert.ok(tileReferers.length > 0);
    assert.deepEqual([...new Set(tileReferers)], [new URL('/', origin).href]);
    // 線ごとの経路（Google マップの道順。徒歩は walking、電車は transit）
    const routes = block.locator('.cmap-moves .cmap-gmap');
    assert.equal(await routes.count(), 2);
    assert.match(await routes.nth(0).getAttribute('href'), /google\.com\/maps\/dir\/\?api=1&origin=48\.8698%2C2\.3317&destination=48\.8606%2C2\.3376&travelmode=walking/);
    assert.match(await routes.nth(1).getAttribute('href'), /travelmode=transit/);
    assert.match(await block.locator('.cmap-moves li').first().textContent(), /ホテル → 美術館/);
    // A line colour comes from the model: it must not become HTML
    const colours = await page.evaluate(() => ['red', '#0a84ff', '"><img src=x onerror=alert(1)>', 'red;background:url(//x)', { a: 1 }].map((color) => {
      const box = document.createElement('div');
      box.innerHTML = cmapHtml(JSON.stringify({ lines: [{ path: [[48.8, 2.3], [48.9, 2.4]], color }] }));
      return [box.querySelectorAll('img').length, box.querySelector('.cmap-line').getAttribute('style')];
    }));
    assert.deepEqual(colours.map((x) => x[0]), [0, 0, 0, 0, 0]);
    assert.deepEqual(colours.slice(0, 2).map((x) => x[1]), ['background:red', 'background:#0a84ff']);
    assert.ok(colours.slice(2).every((x) => x[1] === colours[4][1] && !/url|img/.test(x[1])));
    const h = (await block.locator('.cmap-box').boundingBox()).height;
    await block.locator('[data-cmap-big]').click();
    assert.ok((await block.locator('.cmap-box').boundingBox()).height > h + 100);
    await block.locator('.cmap-pin').first().click();
    await page.locator('.leaflet-popup-content', { hasText: 'Google マップで開く' }).waitFor();
    // コード → プレビューに戻しても描ける
    await block.locator('[data-cpv-tab="code"]').click();
    await block.locator('[data-cpv-tab="preview"]').click();
    assert.ok(await block.locator('.cmap-box.leaflet-container').isVisible());
    // プレビューでは「画像コピー」で地図を PNG に（コードのタブでは「コピー」）
    assert.ok(!(await block.locator('[data-cpv-for="code"]').isVisible()));
    await block.locator('[data-cpv-shot]').click();
    await page.locator('#toast', { hasText: '地図を画像としてコピーしました' }).waitFor();
    const clip = await page.evaluate(async () => { const it = (await navigator.clipboard.read())[0]; const b = await it.getType('image/png'); const im = await createImageBitmap(b); const map = document.querySelector('.cmap-box').getBoundingClientRect(); return [b.type, im.width, im.height, map.height, await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); })]; });
    assert.equal(clip[0], 'image/png');
    assert.ok(clip[1] > 400 && clip[2] > 200, JSON.stringify(clip.slice(0, 4)));
    // 地図の下に題名・凡例・場所3件・移動2件の分だけ高い（2倍で描く）
    assert.ok(clip[2] / 2 > clip[3] + 5 * 24, JSON.stringify(clip.slice(0, 4)));
    require('node:fs').writeFileSync(require('node:path').join(process.env.SHOT_DIR || require('node:os').tmpdir(), 'chat-map-copy.png'), Buffer.from(clip[4].split(',')[1], 'base64'));
    // 読めない JSON は理由を出す
    const bad = page.locator('.chat-md .cpv').nth(1);
    await bad.locator('.cpv-err').waitFor();
    await page.screenshot({ path: process.env.SHOT || require('node:path').join(require('node:os').tmpdir(), 'chat-map.png') });
    console.log('ok chat-map');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
