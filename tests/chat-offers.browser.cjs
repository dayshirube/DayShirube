// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// ```offers shows what will change first, and sends the request only after "Go ahead". Newcomers start with folded AI pickers.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [], sent = [];
    page.on('pageerror', error => errors.push(error.message));
    const sid = 'offers-fixture';
    let sessions = [{ id: sid, cwd: '/tmp', agent: 'codex', title: '会議の準備' }];
    await page.addInitScript(sid => {
      if (sessionStorage.getItem('newcomer')) return;
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: sid, agent: 'codex' }]));
      localStorage.setItem('m-tab', 'chat');
      localStorage.setItem('m-chat', JSON.stringify({ sid, agent: 'codex' }));
    }, sid);
    const offers = '```offers\n- 準備の時間を予定に入れる | 火曜 15:00〜15:30 に「会議の準備」を入れます\n- 下書きを作る | <b>会議メモ</b>を1枚作ります\n変わる内容がない行\n```';
    await page.route(url => url.pathname === '/api/chat', route => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        if (body.action === 'suggest') return route.fulfill({ json: { text: '' } });
        sent.push(body);
        return route.fulfill({ status: 500, json: { error: 'stop here' } });
      }
      const query = new URL(req.url()).searchParams;
      return route.fulfill({ json: query.has('session') ? { history: [
        { role: 'user', text: '前の質問' }, { role: 'assistant', text: `前の答えです。\n\n${offers}` },
        { role: 'user', text: '会議に何を準備すればいい？' }, { role: 'assistant', text: `3つあれば進められます。\n\n${offers}` },
      ] } : { sessions, cli: true, agents: [
        { id: 'codex', label: 'Codex', ok: true, models: [['', '既定']], modes: [['auto', 'おまかせ'], ['unrestricted', 'すべて許可']] },
        { id: 'claude', label: 'Claude', ok: true, models: [['', '既定']], modes: [['auto', 'おまかせ']] },
      ] } });
    });
    const message = '「準備の時間を予定に入れる」をお願いします。火曜 15:00〜15:30 に「会議の準備」を入れます';
    const posts = () => sent.filter(body => body.message === message).length;
    const check = async phone => {
      const box = page.locator('.chat-offers:visible');
      await box.first().waitFor();
      assert.equal(await box.count(), 1, 'only the newest reply offers work');
      assert.equal(await box.locator('.chat-offer').count(), 2);
      const offer = box.getByRole('button', { name: '準備の時間を予定に入れる' }), before = posts();
      const go = box.getByRole('button', { name: 'お願いする' });
      assert.equal(await go.count(), 0);
      await offer.click();
      await box.getByText('火曜 15:00〜15:30 に「会議の準備」を入れます', { exact: true }).waitFor();
      assert.equal(posts(), before, 'looking at an offer sends nothing');
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/offers-${phone ? 'phone' : 'pc'}.png` });
      await box.getByRole('button', { name: 'やめる' }).click();
      assert.equal(await go.count(), 0);
      await box.getByRole('button', { name: '下書きを作る' }).click();
      await box.getByText('<b>会議メモ</b>を1枚作ります', { exact: true }).waitFor();
      await offer.click();
      assert.equal(await go.count(), 1);
      await Promise.all([page.waitForResponse(r => r.request().method() === 'POST' && r.request().postDataJSON()?.message === message), go.click()]);
      assert.equal(posts(), before + 1);
    };
    await page.goto(origin + '/#/chat');
    await page.locator('.chat-offers:visible').waitFor();
    const live = await page.evaluate(text => chatReplyHtml(text, '/tmp', false), offers);
    assert.doesNotMatch(live, /chat-offer|準備の時間/);
    const tune = page.locator('.chat-tune:visible'), picks = page.locator('.chat-ctl > .chat-pick:visible');
    assert.equal(await tune.getAttribute('aria-expanded'), 'true');
    assert.ok(await picks.count() > 0);
    await tune.click();
    assert.equal(await picks.count(), 0);
    await page.evaluate(() => { CH.panes[0].mode = 'unrestricted'; render(false); });
    await page.locator('.chat-tune.risky:visible').waitFor();
    assert.equal(await picks.count(), 1, 'an unrestricted permission stays visible');
    await page.evaluate(() => { CH.panes[0].mode = 'auto'; render(false); });
    await check(false);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + '/m.html');
    await check(true);

    sessions = [];
    await page.evaluate(() => { localStorage.clear(); sessionStorage.setItem('newcomer', '1'); });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(origin + '/#/chat');
    await page.locator('.chat-tune[aria-expanded="false"]:visible').waitFor();
    assert.equal(await picks.count(), 0);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/offers-newcomer.png` });
    await tune.click();
    assert.ok(await picks.count() > 0);
    assert.deepEqual(errors, []);
    console.log('ok chat-offers');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
