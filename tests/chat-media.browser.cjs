// Usage: node tests/chat-media.browser.cjs <playwright-core module> [chromium executable or -] [url]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
// 2 秒間の無音の単色動画。ブラウザの標準プレーヤーで再生とシークを確認する。
const webm = Buffer.from([
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAK0EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZU',
  'rmtTrIHWTbuMU6uEElTDZ1OsggEnTbuMU6uEHFO7a1OsggKe7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxM',
  'YXZmNjEuMS4xMDBXQYxMYXZmNjEuMS4xMDBEiYhAn0AAAAAAABZUrmvMrgEAAAAAAABD14EBc8WIByauW2KkCyWcgQAitZyDdW5k',
  'iIEAhoVWX1ZQOYOBASPjg4QL68IA4JSwgSC6gSCagQJVsIhVt4ECVbiBAhJUw2f+c3OfY8CAZ8iZRaOHRU5DT0RFUkSHjExhdmY2',
  'MS4xLjEwMHNz2WPAi2PFiAcmrltipAslZ8ikRaOHRU5DT0RFUkSHl0xhdmM2MS4zLjEwMCBsaWJ2cHgtdnA5Z8ihRaOIRFVSQVRJ',
  'T05Eh5MwMDowMDowMi4wMDAwMDAwMDAAH0O2dUDu54EAo6yBAACAgkmDQgAB8AH2ADgkHBhKAAAwYAAAEN//+y5p/////lSL////',
  '/cdoAKOTgQDIAIYAQJKcAFAAAAMgAABDQKOTgQGQAIYAQJKcAE7gAAMgAABDQKOTgQJYAIYAQJKcAFAAAAMgAABDQKOTgQMgAIYA',
  'QJKcAE1AAAMgAABDQKOTgQPoAIYAQJKcAFAAAAMgAABDQKOTgQSwAIYAQJKcAE7gAAMgAABDQKOTgQV4AIYAQJKcAFAAAAMgAABD',
  'QKOTgQZAAIYAQJKcAEogAAMgAABDQKOTgQcIAIYAQJKcAFAAAAMgAABDQBxTu2uRu4+zgQC3iveBAfGCAarwgQM=',
].join(''), 'base64');
const reply = [
  '![貼った画像](./plain.png)',
  '[画像ファイル](<./image file.png>)',
  '[![出典つき画像](https://example.test/100%.png)](https://example.test/source)',
  '[手元の動画](<./clip one.webm>)',
  '<video autoplay><source src="https://example.test/clip.mp4?version=1" type="video/mp4"></video>',
  '[動画の紹介ページ](https://example.test/video)',
  '[配布用のまとめ](./build.zip) と [出典のメモ](./note.md)',
].join('\n\n');

async function check(origin, mobile) {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {});
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const agent = mobile ? 'claude' : 'codex';
    await page.addInitScript(agent => {
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: 'media-fixture', agent }]));
      localStorage.setItem('m-tab', 'chat');
      localStorage.setItem('m-chat', JSON.stringify({ sid: 'media-fixture', agent: 'claude' }));
    }, agent);
    await page.route(url => url.pathname === '/api/chat', route => route.fulfill({
      json: new URL(route.request().url()).searchParams.has('session')
        ? { history: [{ role: 'assistant', text: reply }] }
        : { sessions: [{ id: 'media-fixture', cwd: '/fixture', agent, title: 'Media' }],
            agents: [{ id: agent, label: 'AI', ok: true, models: [['', '既定']], modes: [['auto', 'おまかせ']] }], cli: true, running: [] },
    }));
    if (mobile) {
      const data = { ui: { language: 'ja' }, projects: [] };
      await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = ' + JSON.stringify(data) }));
      await page.route('**/api/data', route => route.fulfill({ json: { data } }));
    }
    await page.route('**/api/raw?**', route => route.fulfill({ contentType: 'image/png', body: png }));
    await page.route('**/api/chat-video?**', route => route.fulfill({
      status: 206, contentType: 'video/webm', body: webm,
      headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes 0-${webm.length - 1}/${webm.length}` },
    }));
    await page.route('https://example.test/**', route =>
      route.request().resourceType() === 'image' ? route.fulfill({ contentType: 'image/png', body: png }) : route.abort());
    await page.goto(origin + (mobile ? '/m.html' : '/#/chat'), { waitUntil: 'domcontentloaded' });
    const zoom = page.locator(mobile ? '.m-zoom' : '#zoomOv');
    const log = page.locator(mobile ? '#m-chat-log' : '.chat-log');
    for (const [item, src] of [
      [log.getByAltText('貼った画像'), /path=%2Ffixture%2Fplain\.png/],
      [log.getByText('画像ファイル', { exact: true }), /path=%2Ffixture%2Fimage%20file\.png/],
      [log.getByAltText('出典つき画像'), /100%\.png/],
    ]) {
      await item.click();
      await zoom.locator('img').waitFor();
      assert.match(await zoom.locator('img').getAttribute('src'), src);
      await zoom.getByRole('button', { name: '閉じる' }).click();
      await zoom.waitFor({ state: 'detached' });
    }
    if (!mobile) {
      const open = async () => { await log.getByAltText('貼った画像').click(); await zoom.locator('img').waitFor(); };
      // Anywhere outside the picture closes it, including the empty end of the toolbar.
      for (const part of ['.zoom-bar', '.zoom-body']) {
        await open();
        const box = await zoom.locator(part).boundingBox();
        await page.mouse.click(box.x + 12, box.y + box.height / 2);
        await zoom.waitFor({ state: 'detached' });
      }
      // The picture itself and the gaps between buttons keep it open.
      await open();
      await zoom.locator('img').click();
      const minus = await zoom.locator('[data-z="-1"]').boundingBox();
      await page.mouse.click(minus.x + minus.width + 4, minus.y + minus.height / 2);
      assert.equal(await zoom.count(), 1);
      await page.keyboard.press('Escape');
      await zoom.waitFor({ state: 'detached' });
    }
    await log.getByRole('link', { name: '画像ファイル' }).press('Enter');
    await zoom.locator('img').waitFor();
    await zoom.getByRole('button', { name: '閉じる' }).click();
    const videos = log.locator('video');
    assert.equal(await videos.count(), 2);
    assert.match(await videos.first().evaluate(v => v.src), /\/api\/chat-video\?path=%2Ffixture%2Fclip%20one\.webm$/);
    assert.equal(await videos.last().getAttribute('src'), 'https://example.test/clip.mp4?version=1');
    for (const video of await videos.all()) {
      assert.equal(await video.evaluate(v => v.controls && v.playsInline && !v.autoplay), true);
    }
    // Files of this PC can be taken out of the chat. One from the web cannot, and a phone would act on the wrong computer.
    const tools = log.locator('.chat-file-pick');
    assert.equal(await tools.count(), mobile ? 0 : 3);
    if (!mobile) {
      const sent = [];
      await page.route('**/api/open-file', route => {
        sent.push(route.request().postDataJSON());
        return sent.length === 3 ? route.fulfill({ status: 400, json: { error: 'fixture' } }) : route.fulfill({ json: { name: 'clip one.webm' } });
      });
      const clip = tools.nth(1);
      await clip.getByRole('button', { name: /で表示$/ }).click();
      await clip.locator('[data-file-pick="reveal"]:enabled').waitFor();
      await clip.getByRole('button', { name: 'ファイルをコピー' }).click();
      await page.getByText('clip one.webm をコピーしました', { exact: false }).waitFor();
      await tools.nth(2).getByRole('button', { name: 'ファイルをコピー' }).click();
      await page.getByText('ファイルをコピーできませんでした: fixture').waitFor();
      assert.deepEqual(sent, [
        { path: '/fixture/clip one.webm', how: 'reveal' },
        { path: '/fixture/clip one.webm', how: 'copy' },
        { path: '/fixture/build.zip', how: 'copy' },
      ]);
      await log.getByAltText('貼った画像').click();
      await zoom.locator('[data-file-pick="reveal"][data-path="/fixture/plain.png"]').waitFor();
      await zoom.getByRole('button', { name: '閉じる' }).click();
    }
    await log.getByText('動画を再生できませんでした').waitFor();
    await videos.first().evaluate(v => { v.muted = true; return v.play(); });
    await page.evaluate(() => render(false));
    await page.waitForFunction(() => document.querySelector('video.chat-video').currentTime > 0.1);
    await videos.first().evaluate(v => { v.pause(); v.currentTime = 1.5; });
    await page.waitForFunction(() => {
      const video = document.querySelector('video.chat-video');
      return !video.seeking && Math.abs(video.currentTime - 1.5) < 0.1;
    });
    assert.equal(await log.getByRole('link', { name: '動画の紹介ページ' }).count(), 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

(async () => {
  const origin = process.argv[4] || 'http://127.0.0.1:8976';
  await check(origin, false);
  await check(origin, true);
  console.log('Chat image previews and inline videos work on desktop and mobile.');
})().catch(error => { console.error(error); process.exitCode = 1; });
