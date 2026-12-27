// Run against tests/code-viewer-server.py. The AI requests are intercepted.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 760 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(7000);
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const session = 'queue-fixture', job = 'first-job';
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8V0AAAAASUVORK5CYII=';
    let done = false, missing = false, pollCount = 0, failPoll = false;
    const sent = [];
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(url => url.pathname === '/api/chat/stream', route => route.fulfill({ status: 404 }));
    await page.route(url => url.pathname === '/api/chat', async route => {
      const request = route.request(), url = new URL(request.url());
      if (request.method() === 'POST') {
        const body = request.postDataJSON();
        if (body.action) return route.fulfill({ json: {} });
        sent.push(body);
        return route.fulfill({ json: { job: 'follow-up' } });
      }
      if (url.searchParams.has('session')) return route.fulfill({ json: { history: [] } });
      if (url.searchParams.get('job') === job) {
        pollCount++;
        if (missing) return route.fulfill({ status: 404 });
        if (failPoll) {
          failPoll = false;
          return route.fulfill({ status: 503 });
        }
        return route.fulfill({ json: { events: [], next: 0, session, done } });
      }
      if (url.searchParams.has('job')) return route.fulfill({ json: { events: [], next: 0, session, done: true } });
      return route.fulfill({ json: {
        sessions: [{ id: session, agent: 'claude', title: 'Queue fixture' }],
        running: done || missing ? [] : [{ job, session, agent: 'claude' }],
        cli: true,
      } });
    });
    const pack = await page.request.post(origin + '/api/packs', {
      headers: { 'X-Focus': '1' }, data: { action: 'pause', id: 'engineer', paused: false },
    });
    assert.ok(pack.ok());
    await page.goto(origin + '/#/chat');
    await page.waitForFunction(() => chatBusy() && CH.restored);
    const input = page.locator('.chat-input').first();
    const queue = async text => {
      await input.fill(text);
      await page.getByRole('button', { name: '送信待ちに入れる', exact: true }).click();
      await page.locator('.chat-queued-t').filter({ hasText: text }).waitFor();
    };
    await queue('取り消す依頼');
    await page.getByRole('button', { name: '取り消して入力欄に戻す' }).click();
    assert.equal(await input.inputValue(), '取り消す依頼');
    await page.evaluate(url => { CH.panes[0].imgs = [chatImageAttachment(url)]; }, image);
    await queue('次に送る依頼');
    await input.fill('別の書きかけ');
    await page.locator('#nav a[data-route="packs"]').press('Enter');
    await page.locator('a[href="#/packs?tab=installed"]').press('Enter');
    const pollsBeforeReload = pollCount;
    const toggle = page.locator('[data-pack-pause="engineer"]');
    assert.equal(await toggle.isChecked(), true);
    await page.evaluate(() => window.scrollTo({ top: 800, behavior: 'instant' }));
    await page.waitForFunction(() => window.scrollY === 800);
    await toggle.evaluate(el => el.focus({ preventScroll: true }));
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.keyboard.press('Space')]);
    await page.locator('[data-pk-paused] [data-pack-pause="engineer"]').waitFor();
    assert.equal(new URL(page.url()).hash, '#/packs?tab=installed');
    await page.waitForFunction(() => window.scrollY === 800);
    if (process.argv[5]) await page.screenshot({ path: process.argv[5] });

    // The reload happens while the user is on a different screen.
    await page.waitForFunction(() => performance.getEntriesByType('navigation')[0]?.type === 'reload');
    failPoll = true;
    await page.waitForResponse(response => response.status() === 503 && response.url().includes('job=first-job'));
    done = true;
    await page.waitForResponse(response => response.url().endsWith('/api/chat') &&
      response.request().method() === 'POST' && response.request().postDataJSON().message);
    assert.ok(pollCount > pollsBeforeReload, 'polling resumes before opening Chat again');
    assert.deepEqual(sent.map(({ message, session }) => ({ message, session })), [{ message: '次に送る依頼', session }]);
    assert.deepEqual(sent[0].images, [{ media_type: 'image/png', data: image.split(',')[1] }]);
    assert.equal(new URL(page.url()).hash, '#/packs?tab=installed');
    await page.locator('#nav a[data-route="chat"]').press('Enter');
    assert.equal(await input.inputValue(), '別の書きかけ');

    async function reloadWithQueue(text, phase) {
      if (new URL(page.url()).hash !== '#/chat') await page.locator('#nav a[data-route="chat"]').press('Enter');
      done = missing = false;
      await page.reload();
      await page.waitForFunction(() => chatBusy() && CH.restored);
      await queue(text);
      await page.locator('#nav a[data-route="packs"]').press('Enter');
      await page.locator('.pk-tabs').waitFor();
      // Change the old job's state once the new document has replaced the old one: the old page would start to send the text
      // and be cut off, and a text that may have been sent goes back to the field instead.
      page.once('framenavigated', () => {
        done = phase === 'done';
        missing = phase === 'missing';
      });
      await page.reload();
    }

    const finishedSend = page.waitForResponse(response => response.url().endsWith('/api/chat') &&
      response.request().method() === 'POST' && response.request().postDataJSON().message === '再読み込み中に返事が終わった依頼', { timeout: 120000 });   // covers two reloads
    await reloadWithQueue('再読み込み中に返事が終わった依頼', 'done');
    await finishedSend;
    assert.equal(sent.length, 2);

    await reloadWithQueue('応答が見つからない場合の依頼', 'missing');
    await page.locator('#nav a[data-route="chat"]').press('Enter');
    await page.waitForFunction(() => document.querySelector('.chat-input')?.value.includes('応答が見つからない場合の依頼'));
    assert.equal(sent.length, 2);
    assert.deepEqual(errors, []);
    console.log('Chat queue survives the My packs reload, a temporary poll failure and a reply that finishes during reload. A missing reply restores the draft.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
