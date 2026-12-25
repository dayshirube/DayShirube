// Usage: node tests/mobile-chat-approve.browser.cjs <playwright-core module> [chromium executable or -] [url]
// スマホの画面のチャット: 許可の問い合わせ（イベント approve）が承認カードになり、［拒否］で答えると「拒否しました」に変わる。
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8765';
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('m-tab', 'chat');
      localStorage.setItem('m-chat', JSON.stringify({ sid: 's1', agent: 'claude' }));
    });
    const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
    let answered = null;
    const sent = [];
    await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = { ui: { language: "ja" }, projects: [] };' }));
    await page.route('**/api/data', route => route.fulfill(json({ data: { ui: { language: 'ja' }, projects: [] } })));
    await page.route('**/api/status', route => route.fulfill(json({})));
    await page.route('**/api/chat?**', route => {
      const q = new URL(route.request().url()).searchParams;
      if (q.get('session')) return route.fulfill(json({ history: [{ role: 'user', text: '確認用コマンドを実行して' }] }));
      const events = [{ k: 'init', session: 's1' }, { k: 'approve', id: 'r1', name: 'Bash', text: 'tasks.py pack …', summary: 'パックの設定とアイコンを点検します。', outside: ['example.com'], facts: [{ k: 'write', items: [{ t: 'docs/a.md' }] }] }];
      if (answered !== null) events.push({ k: 'approved', id: 'r1', allow: answered }, { k: 'done', ok: true, ms: 1000 });
      return route.fulfill(json({ events: events.slice(+q.get('since') || 0), next: events.length, done: answered !== null, session: 's1' }));
    });
    await page.route('**/api/chat', route => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON(); sent.push(body);
        if (body.action === 'approve') answered = body.allow;
        return route.fulfill(json({ ok: true }));
      }
      return route.fulfill(json({ agents: [{ id: 'claude', label: 'Claude', ok: true, models: [['', '既定']] }],
        sessions: [{ id: 's1', cwd: '/w', title: 't' }], running: [{ job: 'j1', session: 's1' }] }));
    });
    await page.goto(`${origin}/m.html`);
    const card = page.locator('.m-approve.open');
    await card.waitFor();
    await page.evaluate(() => {
      const box = document.createElement('div');
      box.id = 'mobile-web';
      box.innerHTML = mchatApproveHtml({ job: M.run.job, id: 'read', name: 'Web', agent_label: 'Codex',
        web: { op: 'web-look', url: 'https://example.org' } });
      document.body.append(box);
    });
    const web = page.locator('#mobile-web');
    await web.getByRole('button', { name: '読み取りを許可' }).waitFor();
    assert.match(await web.innerText(), /再度読めます/);
    assert.equal(await web.evaluate(el => el.scrollWidth > el.clientWidth), false);
    await web.evaluate(el => el.remove());
    await card.waitFor();
    await card.getByText('パックの設定とアイコンを点検します。', { exact: true }).waitFor();
    await card.getByText('外の文章（example.com）を読んだ会話').waitFor();
    assert.deepEqual(await card.locator('.approve-facts li').allTextContents(), ['書き込みdocs/a.md']);
    if (process.argv[5]) await card.screenshot({ path: process.argv[5] });
    await page.reload();
    await card.waitFor();
    await card.getByRole('button', { name: '拒否' }).click();
    await page.locator('.m-approve-state', { hasText: '拒否しました' }).waitFor();
    assert.deepEqual(sent.filter(b => b.action === 'approve'), [{ action: 'approve', job: 'j1', id: 'r1', allow: false }]);
    assert.deepEqual(errors, []);
    console.log('ok mobile-chat-approve');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
