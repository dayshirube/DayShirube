// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// 「今日」の「bot から」: 朝のまとめと同じ最大3件を出し、その場で許可・見送り・続けるかを決める。0件なら欄を出さない。
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const shots = process.argv[5] || '';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const sent = [];
    let brief = [
      { kind: 'silent', bot: 'teacher', name: '教師', icon: '🎓', runs: 6, title: '' },
      { kind: 'proposal', run: 'r1', index: 0, bot: 'watcher', name: '見張り役', icon: '🔭', type: 'command', title: 'PROJ-1 に作業ログを残す',
        why: '昨日動いたのに記録がないため', command: ['worklog', 'PROJ-1', '--log', '資料を直した'] },
      { kind: 'summary', run: 'r2', bot: 'secretary', name: '秘書', icon: '🗂', title: '今日の最優先は PROJ-2 の見積もり' },
    ];
    await page.route(url => url.pathname === '/api/bots', route => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        sent.push(body);
        if (body.action === 'decide') brief = brief.filter(x => x.run !== body.run);
        if (body.action === 'tune') brief = brief.filter(x => x.bot !== body.bot);
      }
      return route.fulfill({ json: { cli: true, bots: [], runs: [], pending: 0, new: 0, brief } });
    });
    await page.goto(origin + '/#/today');
    const card = page.locator('#sec-bots');
    await card.waitFor();
    assert.equal(await card.locator('.bot-prop').count(), 3);
    assert.match(await card.innerText(), /6 回続けて反応がありません/);
    assert.match(await card.innerText(), /tasks\.py worklog PROJ-1/);
    if (shots) await card.screenshot({ path: shots + '/bots-today.png' });

    await card.locator('[data-bt-no]').click();
    await page.waitForFunction(() => document.querySelectorAll('#sec-bots .bot-prop').length === 2);
    assert.deepEqual(sent.at(-1), { action: 'decide', run: 'r1', index: 0, approve: false });

    await card.locator('[data-bt-tune="keep"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#sec-bots .bot-prop').length === 1);
    assert.deepEqual(sent.at(-1), { action: 'tune', bot: 'teacher', how: 'keep' });

    // 0件なら欄ごと出さない
    brief = [];
    await page.evaluate(() => { BOT_TODAY.at = 0; render(false); });
    await page.waitForFunction(() => !document.querySelector('#sec-bots'));
    // まとめ役の会議があれば、結論（件数に入れない）と分かれた点の折りたたみ
    brief = [
      { kind: 'meeting', bot: 'chair', name: 'まとめ役', icon: '🪑', title: '今日は PROJ-1 の見積を優先。復習は5分に縮める', bots: ['見張り役', '教師'], dropped: 1,
        conflicts: [{ topic: '朝の30分', sides: [{ bot: 'teacher', name: '教師', says: '章を復習' }, { bot: 'watcher', name: '見張り役', says: '空きが足りない' }], decision: '復習は5分の問い1つ', why: '期限が近いため' }] },
      { kind: 'proposal', run: 'r3', index: 0, bot: 'watcher', name: '見張り役', icon: '🔭', type: 'draft', title: 'PROJ-8 の催促の下書き', why: '返事が止まっている', draft: '確認をお願いします' },
    ];
    await page.evaluate(() => { BOT_TODAY.at = 0; render(false); });
    await page.locator('#sec-bots .bt-meeting').waitFor();
    assert.equal(await page.locator('#sec-bots .count').innerText(), '1');
    assert.match(await page.locator('#sec-bots .bt-meeting').innerText(), /見張り役・教師 の結果から/);
    assert.equal(await page.locator('.bt-conflicts[open]').count(), 0);
    await page.locator('.bt-conflicts summary').click();
    assert.match(await page.locator('.bt-conflicts').innerText(), /復習は5分の問い1つ/);
    if (shots) await page.locator('#sec-bots').screenshot({ path: shots + '/bots-today-meeting.png' });
    assert.deepEqual(errors, []);
    console.log('bots-today: ok');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
