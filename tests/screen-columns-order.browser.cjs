// Run against tests/code-viewer-server.py. Check actual positions, not DOM order.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', error => { console.error(error); errors.push(error.message); });
    page.setDefaultTimeout(15000);
    await page.addInitScript(() => {
      localStorage.setItem('focus-today-view', 'work');
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ agent: 'claude' }]));
    });
    await page.route(url => url.pathname === '/api/chat', route => route.fulfill({ json: {
      sessions: [], agents: [{ id: 'claude', label: 'Claude Code', ok: true, models: [['', 'Default']], modes: [['safe', 'Safe']] }], cli: true,
    } }));
    await page.goto(origin + '/?today=2026-12-04#/chat');
    const input = page.locator('#view .chat-input');
    await input.waitFor();
    await page.locator('.topbar [data-screen-columns-open]').press('Enter');
    const column = id => page.locator('#screen-column-' + id);
    const grip = id => column(id).locator('[data-column-move]');
    const count = n => page.locator('[data-screen-count="' + n + '"]').click();
    const check = async ids => {
      const order = await page.locator('.screen-column:not([hidden])').evaluateAll(items =>
        items.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
          .map(item => Number(item.id.split('-').pop())));
      assert.deepEqual(order, ids);
      assert.ok(await column(ids[0]).locator('.screen-columns-bar').isVisible());
      assert.match(await column(ids[0]).locator('.ds-pick-btn').getAttribute('aria-label'), /^左の画面:/);
      assert.equal(await page.locator('.column-moving, [data-column-drop]').count(), 0);
    };
    const drag = async (from, to, cancel = false) => {
      const start = await grip(from).boundingBox(), end = await column(to).boundingBox();
      await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
      await page.mouse.down();
      await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 8 });
      assert.ok(await column(to).getAttribute('data-column-drop'));
      if (process.argv[5] && from === 3 && to === 2) await page.screenshot({ path: process.argv[5] });
      if (cancel) await page.keyboard.press('Escape');
      await page.mouse.up();
    };
    await grip(2).waitFor();
    const today = page.frameLocator('#screen-column-2 iframe').locator('#view[data-route="today"]');
    await today.waitFor();
    await today.evaluate(el => el.dataset.keep = 'mounted');
    await input.fill('送信前のメッセージ');
    const divider = page.locator('[data-column-divider="0"]');
    const width = async id => (await column(id).boundingBox()).width;
    const original = await width(1);
    await divider.press('ArrowRight');
    const initial = await width(1);
    assert.ok(Math.abs(initial - original - 24) < 1);
    await drag(1, 2);
    await check([2, 1]);
    assert.ok(Math.abs(await width(1) - initial) < 1);
    assert.equal(await input.inputValue(), '送信前のメッセージ');
    assert.equal(await today.getAttribute('data-keep'), 'mounted');
    await divider.press('ArrowRight');
    assert.ok(Math.abs(await width(1) - initial + 24) < 1);
    await count(3);
    await check([2, 1, 3]);
    await page.frameLocator('#screen-column-3 iframe').locator('#view[data-route]').waitFor();
    await drag(3, 2);
    await check([3, 2, 1]);
    await drag(1, 3, true);
    await check([3, 2, 1]);
    await grip(2).press('ArrowRight');
    await check([3, 1, 2]);
    assert.equal(await today.getAttribute('data-keep'), 'mounted');
    await page.locator('#screen-column-3 .ds-pick-btn').click();
    await page.locator('#screen-column-3 [role="option"][data-v="board"]').click();
    await page.frameLocator('#screen-column-3 iframe').locator('#view[data-route="board"]').waitFor();
    await page.reload();
    await grip(3).waitFor();
    await check([3, 1, 2]);
    await page.frameLocator('#screen-column-3 iframe').locator('#view[data-route="board"]').waitFor();
    await count(2);
    await check([1, 2]);
    await count(3);
    await check([3, 1, 2]);
    // A closed column is unloaded and opens on the same screen again; one with text that was typed there stays as it is
    const live = () => page.locator('.screen-column iframe[src]').count();
    const reopen = async () => { await page.locator('.topbar [data-screen-columns-open]').press('Enter'); await count(3); };
    const third = page.frameLocator('#screen-column-3 iframe');
    await third.locator('#view[data-route="board"]').waitFor();
    await today.waitFor();
    await today.evaluate(el => { el.dataset.keep = 'typed'; el.append(document.createElement('textarea')); el.lastChild.value = '書きかけ'; });
    await count(1);
    assert.equal(await live(), 1);
    assert.equal(page.frames().filter(frame => frame.url().includes('column=1')).length, 1);
    await reopen();
    assert.equal(await today.getAttribute('data-keep'), 'typed');
    await third.locator('#view[data-route="board"]').waitFor();
    await today.evaluate(el => el.lastChild.remove());
    await count(1);
    assert.equal(await live(), 0);
    await reopen();
    await today.waitFor();
    assert.equal(await today.getAttribute('data-keep'), null);
    // The picker of a column that was opened again still changes its screen
    await page.locator('#screen-column-3 .ds-pick-btn').click();
    await page.locator('#screen-column-3 [role="option"][data-v="people"]').click();
    await third.locator('#view[data-route="people"]').waitFor();
    await count(1);
    assert.ok(await input.isVisible());
    assert.deepEqual(errors, []);
    console.log('Two and three columns reorder without remounting, preserve widths and drafts, cancel and restore.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
