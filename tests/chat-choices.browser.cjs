// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// AI の返事の ```choices がボタンになり、押すとその文が次の発言として送られる。
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const sid = 'choices-fixture';
    const manifest = `自動コミット: ${JSON.stringify({ 'private-diff.txt': 'a'.repeat(40) })}`;
    const repeated = '```choices\n次はどうしますか？\n- 概要を開く\n- そのまま進む\n```';
    const revised = repeated.replace('そのまま進む', '日程を見直す');
    await page.addInitScript(sid => {
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: sid, agent: 'codex' }]));
      localStorage.setItem('m-tab', 'chat');
      localStorage.setItem('m-chat', JSON.stringify({ sid, agent: 'codex' }));
    }, sid);
    const sent = [];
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
        { role: 'user', text: '進捗を確認して' },
        { role: 'assistant', text: `確認しました。\n\n${repeated}` },
        { role: 'assistant', text: `作業ログも保存しました。\n\n${repeated}` },
        { role: 'assistant', text: `日程によっては調整できます。\n\n${revised}` },
        { role: 'user', text: 'あらためて状況を確認して' },
        { role: 'assistant', text: `状況は同じです。\n\n${repeated}` },
        { role: 'user', text: '資料を作って' },
        { role: 'assistant', text: `候補を絞りました。\n\n\`\`\`text\n${manifest}\n\`\`\`\n\n**どちらを選びますか？**\n\n- Markdown で作る\n- スライドで作る\n\n${manifest}` },
        { role: 'assistant', text: '控えにも保存しました。\n\n```choices\nどちらを選びますか？\n- Markdown で作る\n- スライドで作る\n```' },
      ] } : {
        sessions: [{ id: sid, cwd: '/tmp', agent: 'codex', title: '選択肢' }],
        agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', '既定']], modes: [['auto', 'おまかせ']] }],
        cli: true,
      } });
    });

    await page.goto(origin + '/#/chat');
    const choice = page.getByRole('button', { name: 'スライドで作る' });
    await choice.waitFor();
    const checkCards = async () => {
      await page.getByText('作業ログも保存しました。', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'そのまま進む', exact: true }).count(), 2);
      assert.equal(await page.getByRole('button', { name: '日程を見直す', exact: true }).count(), 1);
    };
    await checkCards();
    await page.getByText('どちらを選びますか？').waitFor();
    assert.equal(await page.locator('.chat-md p').filter({ hasText: 'private-diff.txt' }).count(), 0);
    assert.equal(await page.locator('.chat-md pre code').textContent(), manifest + '\n');
    assert.equal(await page.locator('.chat-md pre code.language-choices').count(), 0);
    const partial = await page.evaluate(manifest => chatMsgHtml({
      role: 'assistant', text: `保存しました。\r\n\r\n${manifest}`, live: true, shown: 50,
    }, '/tmp', 'codex'), manifest);
    assert.match(partial, /保存しました。/);
    assert.doesNotMatch(partial, /自動コミット|private-diff/);
    const worktreeReply = await page.evaluate(() => chatReplyHtml('変更を確認しました。\n検証済み・自動コミット可\n', '/tmp', true));
    assert.match(worktreeReply, /変更を確認しました。/);
    assert.doesNotMatch(worktreeReply, /自動コミット/);
    const counts = await page.evaluate(() => {
      const plain = 'What would you like to do next?\n\n1. Open the report\n2. Finish';
      const fenced = '```choices\nChoose a format\n- Markdown\n- Slides\n```';
      const cases = [
        [plain, true], [plain, false], [fenced, true], [fenced + '\n\n' + plain, true],
        ['確認した項目\n\n- 設定\n- 画面', true],
        ['どうしますか？\n\n- [ ] 手順1\n- [ ] 手順2', true],
        [plain + '\n\n詳しくは本文へ。', true],
        [plain.split('\n').map(line => '> ' + line).join('\n'), true],
      ];
      return cases.map(([text, complete]) => {
        const root = document.createElement('template');
        root.innerHTML = chatReplyHtml(text, '/tmp', complete);
        return root.content.querySelectorAll('.chat-choice').length;
      });
    });
    assert.deepEqual(counts, [2, 0, 2, 2, 0, 0, 0, 0]);
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/chat' &&
      r.request().method() === 'POST' && r.request().postDataJSON()?.message === 'スライドで作る');
    await choice.click();
    await response;
    assert.equal(sent.filter(b => b.message === 'スライドで作る').length, 1);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + '/m.html');
    await checkCards();
    assert.deepEqual(errors, []);
    console.log('ok chat-choices');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
