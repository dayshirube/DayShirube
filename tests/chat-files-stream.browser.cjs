// Run with tests/code-viewer-server.py and the same arguments as chat-sources.browser.cjs.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('focus-chat-follow', '1'));
    const sid = 'chat-file-notice';
    const edits = Array.from({ length: 9 }, (_, i) => ({
      k: 'tool', name: 'Edit', path: i ? `/workspace/file-${i}.md` : '/workspace/TASKS.md',
      add: 1, hunks: [{ old: '', new: '新しいタスク' }],
    }));
    const reply = '変更をまとめました。\n\n' + 'タスクを整理しました。次に確認する項目をまとめます。\n\n'.repeat(64) + '以上です。';
    await page.route('**/api/notify-history', route => route.fulfill({ json: { unread: 1, through: 1, items: [
      { id: 'reply-notice', kind: 'chat', link: sid, title: '資料の変更', created: 1780000000 },
    ] } }));
    const events = [];
    let done = false;
    await page.route(url => url.pathname === '/api/chat', route => {
      const query = new URL(route.request().url()).searchParams;
      if (route.request().method() === 'POST') return route.fulfill({ json: { job: 'files-job' } });
      if (query.has('job')) return route.fulfill({ json: { events: events.slice(Number(query.get('since'))), next: events.length, done } });
      if (query.has('session')) return route.fulfill({ json: { history: [
        { role: 'user', text: '資料を直して' },
        ...edits.map(edit => ({ ...edit, role: 'tool' })),
        { role: 'assistant', text: reply },
      ] } });
      return route.fulfill({ json: { sessions: [{ id: sid, title: '資料の変更', cwd: '/workspace' }], cli: true } });
    });
    await page.goto(origin + '/#/chat');
    const input = page.locator('.chat-input');
    await input.fill('資料を直して');
    await input.press('Enter');
    await page.locator('[data-chat-stop]').waitFor();

    events.push(...edits);
    const files = page.locator('.chat-log .chat-files');
    const diff = page.locator('.chat-follow-panel .chat-follow-edit');
    const summary = files.locator('summary');
    await summary.getByText('9', { exact: true }).waitFor();
    const editedFile = files.getByText('TASKS.md', { exact: true });
    assert.equal(await editedFile.isVisible(), false);
    await diff.first().getByText('新しいタスク', { exact: false }).waitFor();
    await summary.click();
    await editedFile.waitFor();

    // Codex can finish without a duration while the browser is still revealing the reply.
    events.push({ k: 'delta', id: 'reply', text: reply }, { k: 'done', ok: true });
    done = true;
    await page.locator('[data-chat-stop]').waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.querySelector('.chat-msg.ai.live .chat-caret') && !document.querySelector('#view.quiet'));

    // The sidebar refresh may redraw the view once. Watch several typing ticks in the same log.
    const observed = await page.evaluate(async () => {
      const selector = '.chat-log .chat-files';
      let log = document.querySelector('.chat-log');
      let card = document.querySelector(selector);
      let replacements = 0;
      const transforms = new Set();
      const start = performance.now();
      while (performance.now() - start < 300) {
        await new Promise(requestAnimationFrame);
        const next = document.querySelector(selector);
        if (next !== card && log.isConnected) replacements++;
        transforms.add(getComputedStyle(next).transform);
        card = next;
        log = next.closest('.chat-log');
      }
      return { replacements, transforms: [...transforms] };
    });
    assert.deepEqual(observed, { replacements: 0, transforms: ['none'] });
    await page.locator('.chat-msg.ai').getByText(/以上です。$/).waitFor();
    await editedFile.waitFor();
    assert.equal(await files.locator('[data-chat-diff]').count(), 9);
    assert.equal(await diff.count(), 9);
    await summary.focus();
    await summary.press('Space');
    await editedFile.waitFor({ state: 'hidden' });   // closes after the accordion animation (motion.js)

    // Open the saved reply, then open its notification again with the same conversation already selected.
    const notice = origin + '/#/chat?session=' + sid;
    await page.goto(notice);
    const opening = page.getByText('変更をまとめました。', { exact: true });
    const replyOpeningVisible = () => page.waitForFunction(() => {
      const log = document.querySelector('.chat-log');
      const opening = [...(log?.querySelectorAll('p') || [])].find(p => p.textContent === '変更をまとめました。');
      if (!opening) return false;
      const { top, bottom } = log.getBoundingClientRect();
      return opening.getBoundingClientRect().top >= top && opening.getBoundingClientRect().bottom <= bottom;
    });
    await replyOpeningVisible();
    assert.equal(await opening.count(), 1);
    assert.equal(await files.evaluate(el => el.open), false);
    await page.locator('.chat-log').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await page.mouse.move(page.viewportSize().width / 2, 2);
    await page.locator('#notifyBtn').click();
    await page.locator('[data-notify-item="reply-notice"]').click();
    await replyOpeningVisible();
    assert.deepEqual(errors, []);
    console.log('Chat files stay still while a finished reply continues streaming');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
