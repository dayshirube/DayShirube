// Run with tests/code-viewer-server.py.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const viewport = { width: 960, height: 620 };
    const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => {
      window.SpeechRecognition = class {
        start() {}
        stop() { this.onend?.(); }
      };
    });
    await page.route('**/api/chat', route => route.fulfill({
      json: { sessions: [], cli: true },
    }));
    await page.route('**/api/voice', route => route.fulfill({ json: { ready: false } }));
    const notifications = [
      { id: 'overdue', kind: 'overdue', title: '見積を提出する', link: 'MISC-1' },
      { id: 'followup', kind: 'followup', title: '見積への返答を確認する', link: 'MISC-2' },
      { id: 'due-soon', kind: 'due-soon', title: '見積を見直す', link: 'MISC-3', due: '2026-12-07' },
      { id: 'chat', kind: 'chat', title: '週報を作る', link: 'sample-chat' },
    ].map((item, i) => ({ ...item, seq: i + 1, seen: 0, created: Date.now() / 1000 }));
    const read = [];
    let readAll = false;
    await page.route('**/api/notify-history', route => {
      const request = route.request().postDataJSON();
      if (request?.action === 'read') {
        read.push(...request.ids);
        for (const item of notifications) if (request.ids.includes(item.id)) item.seen = 1;
      }
      if (request?.action === 'read-chat') {
        for (const item of notifications) if (request.sessions.includes(item.link)) { item.seen = 1; read.push(item.id); }
      }
      if (request?.action === 'read-all') {
        assert.equal(request.through, notifications.length);
        readAll = true;
        for (const item of notifications) item.seen = 1;
      }
      return route.fulfill({ json: { items: notifications, unread: readAll ? 0 : 25 - read.length, through: notifications.length } });
    });
    await page.goto((process.argv[4] || 'http://127.0.0.1:8976') + '/#/chat');
    const send = page.locator('[data-chat-send]').first();
    const microphone = page.locator('.chat-mic').first();
    const tooltip = page.locator('#tooltip.show');

    async function checkTooltip(control, label, description) {
      const button = await control.boundingBox();
      await control.hover();
      await tooltip.waitFor();
      assert.equal(await tooltip.locator('b').textContent(), label);
      if (description) assert.match(await tooltip.textContent(), description);
      const tip = await tooltip.boundingBox();
      assert.ok(tip.y + tip.height <= button.y, `${label}: the tooltip covers the send button`);
      assert.ok(tip.x >= 0 && tip.x + tip.width <= viewport.width);
      await page.mouse.move(0, 0);
    }

    await send.waitFor();
    await page.evaluate(() => {
      CH.runs.fixture = { msgs: CH.msgs, started: Date.now() };
      render(false);
    });
    await checkTooltip(send, '送信待ちに入れる');
    await page.locator('textarea.chat-input').first().fill('次のメッセージ');
    await send.click();
    assert.equal(await page.locator('.chat-queued-t').textContent(), '次のメッセージ');

    await page.evaluate(() => {
      delete CH.runs.fixture;
      render(false);
    });
    await checkTooltip(send, '送信');
    const attach = page.getByRole('button', { name: 'ファイル・フォルダを追加', exact: true });
    await checkTooltip(attach, 'ファイル・フォルダを追加');
    await attach.click();
    await tooltip.waitFor({ state: 'hidden' });
    assert.equal(await attach.getAttribute('title'), null);
    await attach.press('Escape');
    await checkTooltip(microphone, '音声入力', /押して話す.*Ctrl\+M/);
    await microphone.click();
    await checkTooltip(microphone, '音声入力', /音声入力を止める/);
    await microphone.click();
    await microphone.focus();
    await page.keyboard.press('Tab');
    assert.equal(await send.evaluate(button => document.activeElement === button), true);
    await tooltip.getByText('送信', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await tooltip.waitFor({ state: 'hidden' });

    await page.evaluate(() => { VOICE.ok = false; render(false); });
    assert.equal(await microphone.isDisabled(), true);
    await checkTooltip(microphone, '音声入力', /このブラウザは音声入力に対応していません/);

    const bell = page.getByRole('button', { name: '通知（未読 25 件）', exact: true });
    await page.mouse.move(viewport.width / 2, 2);
    await bell.hover();
    await tooltip.waitFor();
    assert.equal(await tooltip.textContent(), '通知（未読 25 件）');
    await bell.click();
    const dialog = page.getByRole('dialog', { name: '通知履歴', exact: true });
    const header = dialog.locator('header');
    const markAll = header.getByRole('button', { name: 'すべて既読にする', exact: true });
    assert.equal(await dialog.getByRole('heading', { level: 3 }).count(), 1);
    assert.equal(await header.getByRole('button', { name: '閉じる', exact: true }).count(), 1);
    const settings = dialog.getByRole('link', { name: '通知設定', exact: true });
    await settings.hover();
    await dialog.locator('#tooltip.show:popover-open').getByText('通知設定', { exact: true }).waitFor();
    assert.equal(await settings.getAttribute('title'), '');
    await dialog.getByRole('heading', { name: '通知履歴', exact: true }).hover();
    await tooltip.waitFor({ state: 'hidden' });
    assert.equal(await settings.getAttribute('title'), '通知設定');
    const filters = dialog.getByRole('group', { name: '通知の種類' });
    const items = dialog.locator('[data-notify-item]');
    assert.equal(await items.count(), 4);
    const groups = dialog.locator('.notify-history-list h4');
    assert.deepEqual(await groups.allTextContents(), ['確認が必要', 'ほかの通知']);
    assert.match(await items.last().textContent(), /週報を作る/);
    assert.deepEqual(await items.locator('.notify-mark').evaluateAll(marks => marks.map(mark => mark.dataset.tone)), ['bad', 'ask', 'soon', 'done']);
    assert.equal(await items.locator('.notify-mark svg').count(), 4);
    await filters.getByRole('button', { name: 'AI', exact: true }).click();
    assert.equal(await items.count(), 1);
    assert.match(await items.first().textContent(), /週報を作る/);
    await filters.getByRole('button', { name: '会議', exact: true }).click();
    assert.equal(await items.count(), 0);
    await dialog.getByText('この種類の通知はありません', { exact: true }).waitFor();
    await filters.getByRole('button', { name: 'タスク', exact: true }).press('Enter');
    assert.equal(await filters.getByRole('button', { name: 'タスク', pressed: true }).count(), 1);
    assert.equal(await items.count(), 3);

    await page.evaluate(items => {
      const tasks = items.filter(item => item.link.startsWith('MISC-')).map(item => ({ id: item.link, title: item.title, status: 'todo' }));
      hydrate({ ...D, projects: D.projects.map(project => project.id === 'misc' ? { ...project, tasks } : project) });
    }, notifications);
    await dialog.getByRole('button', { name: /期限超過.*見積を提出する/ }).click();
    await page.locator('#drawer').getByRole('heading', { name: '見積を提出する' }).waitFor();
    await page.getByRole('button', { name: '通知（未読 24 件）', exact: true }).press('Enter');
    await filters.getByRole('button', { name: 'すべて', pressed: true }).waitFor();
    await dialog.getByRole('button', { name: /催促候補.*見積への返答を確認する/ }).click();
    await page.locator('#drawer').getByRole('heading', { name: '見積への返答を確認する' }).waitFor();
    await page.getByRole('button', { name: '通知（未読 23 件）', exact: true }).press('Enter');
    await dialog.getByRole('button', { name: /期限前.*期限 12\/7.*見積を見直す/ }).click();
    await page.locator('#drawer').getByRole('heading', { name: '見積を見直す' }).waitFor();
    await page.getByRole('button', { name: '通知（未読 22 件）', exact: true }).waitFor();
    assert.deepEqual(read, ['overdue', 'followup', 'due-soon']);
    // Reading the conversation elsewhere clears it from the bell too
    await page.evaluate(() => chatReadNotify('sample-chat'));
    await page.getByRole('button', { name: '通知（未読 21 件）', exact: true }).press('Enter');
    assert.equal(await groups.count(), 0);
    await filters.getByRole('button', { name: '会議', exact: true }).click();
    await markAll.click();
    await page.getByRole('button', { name: '通知', exact: true }).waitFor();
    assert.equal(await markAll.isDisabled(), true);
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
