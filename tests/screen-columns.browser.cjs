// Run against tests/code-viewer-server.py. The optional fifth argument is a screenshot path.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await context.addInitScript(() => {
      localStorage.setItem('focus-today-view', 'work');
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: 'sess-1', agent: 'claude' }]));
    });
    let sent;
    await context.route(url => url.pathname === '/api/chat', route => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        if (body.action) return route.fulfill({ json: {} });
        sent = body;
        return route.fulfill({ json: { job: 'columns-job' } });
      }
      if (new URL(route.request().url()).searchParams.has('session')) return route.fulfill({ json: { history: [] } });
      return route.fulfill({ json: {
        sessions: [{ id: 'sess-1', title: '今週の計画', agent: 'claude', cwd: '/example' }],
        agents: [{ id: 'claude', label: 'Claude Code', ok: true, models: [['', '既定']], modes: [['safe', '編集だけ']] }],
        cli: true,
      } });
    });
    await context.route('**/api/chat/stream?**', route => route.fulfill({
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ done: true, next: 2, events: [
        { k: 'text', id: 'columns-reply', text: '次の週の予定を一緒に確認しましょう。' },
        { k: 'done', ok: true },
      ] })}\n\n`,
    }));
    await context.route('**/api/google-calendar?**', route => {
      const start = new URL(route.request().url()).searchParams.get('start');
      return route.fulfill({ json: { configured: true, days: { [start]: [
        { key: start, title: '打ち合わせ ' + start, start: '10:00', end: '10:30' },
      ] } } });
    });
    await page.goto(origin + '/?today=2026-12-04#/chat');
    await page.waitForFunction(() => CH.cur === 'sess-1' && CH.agents?.[0]?.ok);
    const input = page.locator('.chat-input');
    await input.fill('次の週の予定とタスクを確認したい');
    await page.locator('[data-chat-panel]').click();
    await page.getByRole('button', { name: /画面を並べる サイドバー/ }).click();

    const frames = page.locator('.screen-column:not([hidden]) iframe');
    const separators = page.locator('[data-column-divider]:not([hidden])');
    const widths = () => page.locator('.screen-column:not([hidden])').evaluateAll(columns =>
      columns.map(column => column.getBoundingClientRect().width));
    const dragDivider = async (index, delta, cancel = false) => {
      const box = await separators.nth(index).boundingBox();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + delta, y, { steps: 4 });
      if (cancel) await page.keyboard.press('Escape');
      await page.mouse.up();
    };
    const near = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 2, `${actual} ≈ ${expected}`);
    const waitWidth = (index, expected) => page.waitForFunction(([i, value]) => {
      const width = document.querySelectorAll('.screen-column:not([hidden])')[i]?.getBoundingClientRect().width;
      return Math.abs(width - value) <= 2;
    }, [index, expected]);
    const middle = page.frameLocator('.screen-column iframe').nth(0);
    const right = page.frameLocator('.screen-column iframe').nth(1);
    await middle.locator('#view[data-route="today"] .tl-scroll').waitFor();
    assert.equal(await frames.count(), 1);
    assert.equal(await middle.locator('.sidebar').isVisible(), false);
    assert.equal(await page.locator('#drawer.open').count(), 0);
    assert.equal(await input.inputValue(), '次の週の予定とタスクを確認したい');

    const initialTwo = await widths();
    await dragDivider(0, 100);
    await waitWidth(0, initialTwo[0] + 100);
    const draggedTwo = await widths();
    near(draggedTwo[0], initialTwo[0] + 100);
    near(draggedTwo[1], initialTwo[1] - 100);
    await separators.first().press('ArrowRight');
    await waitWidth(0, draggedTwo[0] + 24);
    const resizedTwo = await widths();
    near(resizedTwo[0], draggedTwo[0] + 24);
    assert.ok(Number(await separators.first().getAttribute('aria-valuenow')) > 50);
    await dragDivider(0, -70, true);
    await waitWidth(0, resizedTwo[0]);

    await page.getByRole('button', { name: '3列', exact: true }).click();
    assert.equal(await frames.count(), 2);
    assert.equal(await separators.count(), 2);
    const initialThree = await widths();
    await dragDivider(1, 70);
    await waitWidth(1, initialThree[1] + 70);
    const draggedThree = await widths();
    near(draggedThree[0], initialThree[0]);
    near(draggedThree[1], initialThree[1] + 70);
    near(draggedThree[2], initialThree[2] - 70);
    await separators.nth(1).press('End');
    await waitWidth(2, 320);
    await separators.nth(1).dblclick();
    await waitWidth(1, initialThree[1]);
    (await widths()).forEach((width, index) => near(width, initialThree[index]));
    await dragDivider(1, 70);
    const middleSelect = page.getByRole('combobox', { name: '列 2 の画面' });
    const rightSelect = page.getByRole('combobox', { name: '列 3 の画面' });
    const available = await page.evaluate(() => $$("#nav a[data-route]:not([hidden])").map(link => link.hash.slice(2)));
    const options = await middleSelect.locator('option').evaluateAll(items => items.map(option => option.value));
    assert.ok(available.every(name => options.includes(name)), 'all visible sidebar destinations are selectable');

    await rightSelect.selectOption('board');
    await right.locator('#view[data-route="board"] .board .b-col').first().waitFor();
    await middleSelect.selectOption('week');
    await middle.getByText('打ち合わせ 2026-11-30', { exact: true }).waitFor();
    await middle.getByRole('button', { name: '次の週' }).click();
    await middle.getByText('打ち合わせ 2026-12-07', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => state.weekOffset), 0);
    await middle.getByRole('tab', { name: '月', exact: true }).click();
    await middle.locator('#view[data-route="calendar"] .cal').waitFor();
    assert.equal(await middleSelect.inputValue(), 'calendar');
    await middle.getByRole('tab', { name: '週', exact: true }).click();
    await middle.getByText('打ち合わせ 2026-12-07', { exact: true }).waitFor();

    const board = page.frames().find(frame => frame.url().endsWith('#/board'));
    await board.evaluate(() => apply({ ...D, projects: [{
      id: 'exam', name: '試験プロジェクト',
      tasks: [{ id: 'EXAM-1', title: '資料を仕上げる', status: 'doing', due: '2026-12-08' }],
    }] }, false));
    await right.getByText('資料を仕上げる', { exact: true }).waitFor();
    await middle.locator('.week').getByText('資料を仕上げる', { exact: true }).waitFor();
    assert.equal(await input.inputValue(), '次の週の予定とタスクを確認したい');
    await input.press('Enter');
    await page.getByText('次の週の予定を一緒に確認しましょう。', { exact: true }).waitFor();
    assert.equal(sent.session, 'sess-1');
    assert.equal(sent.message, '次の週の予定とタスクを確認したい');
    if (process.argv[5]) await page.screenshot({ path: process.argv[5] });

    await page.getByRole('button', { name: '2列', exact: true }).click();
    assert.equal(await frames.count(), 1);
    assert.equal(await separators.count(), 1);
    near((await widths())[0], resizedTwo[0]);
    await page.getByRole('button', { name: '3列', exact: true }).click();
    await right.getByText('資料を仕上げる', { exact: true }).waitFor();
    near((await widths())[1], draggedThree[1]);
    await page.getByRole('button', { name: '1列', exact: true }).click();
    assert.equal(await frames.count(), 0);
    assert.equal(await separators.count(), 0);
    assert.ok(await input.isVisible());
    await page.locator('.topbar [data-screen-columns-open]').press('Enter');
    await middle.locator('#view[data-route="week"] .week').waitFor();
    const leftSelect = page.getByRole('combobox', { name: '左の画面' });
    await leftSelect.selectOption('people');
    await page.locator('#view[data-route="people"]').waitFor();
    await leftSelect.selectOption('chat');
    await page.getByText('次の週の予定を一緒に確認しましょう。', { exact: true }).waitFor();

    // Save a non-default layout, including navigation within a secondary screen.
    await leftSelect.selectOption('people');
    await page.locator('#view[data-route="people"]').waitFor();
    await middle.getByRole('tab', { name: '月', exact: true }).click();
    await middle.locator('#view[data-route="calendar"] .cal').waitFor();
    await page.getByRole('button', { name: '3列', exact: true }).click();
    await page.reload();
    await right.locator('#view[data-route="board"] .board').waitFor();
    await middle.locator('#view[data-route="calendar"] .cal').waitFor();
    assert.equal(await frames.count(), 2);
    assert.equal(await leftSelect.inputValue(), 'people');
    near((await widths())[1], draggedThree[1]);
    await page.getByRole('button', { name: '2列', exact: true }).click();
    near((await widths())[0], resizedTwo[0]);
    await page.getByRole('button', { name: '3列', exact: true }).click();
    await page.close();

    // Reopen the app without an explicit view and restore the entire layout.
    const reopened = await context.newPage();
    reopened.setDefaultTimeout(15000);
    reopened.on('pageerror', error => errors.push(error.message));
    await reopened.goto(origin + '/?today=2026-12-04');
    await reopened.locator('#view[data-route="people"]').waitFor();
    const reopenedMiddle = reopened.frameLocator('.screen-column iframe').nth(0);
    await reopenedMiddle.locator('#view[data-route="calendar"] .cal').waitFor();
    assert.equal(await reopened.getByRole('combobox', { name: '列 3 の画面' }).inputValue(), 'board');
    near((await reopened.locator('#screen-column-2').boundingBox()).width, draggedThree[1]);

    // A direct link still opens its own left view. A deliberate switch to one column persists.
    await reopened.goto(origin + '/?today=2026-12-04#/chat');
    await reopened.locator('#view[data-route="chat"]').waitFor();
    await reopened.getByRole('button', { name: '1列', exact: true }).click();
    await reopened.reload();
    await reopened.locator('#view[data-route="chat"]').waitFor();
    assert.equal(await reopened.locator('.screen-column iframe').count(), 0);
    await reopened.locator('.topbar [data-screen-columns-open]').press('Enter');
    await reopenedMiddle.locator('#view[data-route="calendar"] .cal').waitFor();
    near((await reopened.locator('#screen-column-1').boundingBox()).width, resizedTwo[0]);

    // Older preferences remain usable when a saved view is no longer available.
    await reopened.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem(COLUMN_LAYOUT_KEY));
      saved.routes[1] = 'missing-pack';
      localStorage.setItem(COLUMN_LAYOUT_KEY, JSON.stringify(saved));
    });
    await reopened.reload();
    await reopenedMiddle.locator('#view[data-route="today"] .tl-scroll').waitFor();
    assert.deepEqual(errors, []);
    console.log('Column resizing, navigation, chat and layout restoration after reload and reopening passed');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
