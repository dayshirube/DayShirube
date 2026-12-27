// Run with tests/code-viewer-server.py (same arguments as chat-web.browser.cjs).
// Pass a screenshot path after the origin to capture the three-pane composers for the guide.
// The row under the chat input (AI, model, depth, speed, permission) shows names when wide and icons only when narrow.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const origin = process.argv[4] || 'http://127.0.0.1:8976';
  const widths = {};
  for (const width of [1500, 1300, 800, 950]) {   // Chromium (single process) is relaunched for each condition
    const browser = await launchChromium();
    try {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.addInitScript(() => {
        localStorage.setItem('focus-chat-panes', JSON.stringify([{}]));
        localStorage.setItem('focus-chat-tune', '1');   // without any conversation the pickers start folded (chat-tune.js)
      });
      await page.goto(origin + '/#/chat');
      await page.waitForSelector('.chat-ctl .chat-pick-btn');
      widths[width] = await page.evaluate(() => {
        const ctl = document.querySelector('.chat-ctl'), groups = [{ items: [{ name: 'x', attrs: '' }] }];
        ctl.querySelectorAll(':scope > .chat-pick').forEach(x => x.remove());
        ctl.insertAdjacentHTML('afterbegin', pickHtml({ cap: 'AI', icon: 'chat', label: 'Claude', groups })
          + pickHtml({ cap: 'モデル', capHidden: true, icon: 'spark', label: 'Sonnet（既定）', groups })
          + pickHtml({ cap: '深さ', icon: 'flame', label: 'ふつう（既定）', groups }));
        ctl.querySelector('.memo-spacer').insertAdjacentHTML('afterend', '<span class="chat-cache"><span class="chat-cache-i" data-tip="t">' + I.clock + 'キャッシュ あと42分</span></span>');
        const buttons = [...ctl.querySelectorAll(':scope > .chat-pick .chat-pick-btn')];
        const cache = Math.round(ctl.querySelector('.chat-cache').getBoundingClientRect().width);
        const height = ctl.getBoundingClientRect().height;
        const tallestChild = Math.max(...[...ctl.children].map(child => child.getBoundingClientRect().height));
        return { cache, widths: buttons.map(b => Math.round(b.getBoundingClientRect().width)), oneRow: height === tallestChild, titles: buttons.map(b => b.title) };
      });
    } finally {
      await browser.close();
    }
  }
  assert.ok(widths[1500].widths.every(w => w > 100) && widths[1500].cache > 80, 'wide: names and cache text are shown');
  assert.ok(widths[1300].widths.every(w => w > 100) && widths[1300].cache < 30, 'medium: cache is icons only, names stay');
  assert.ok(widths[800].widths.every(w => w < 60) && widths[800].cache < 30, 'narrow: icons only');
  assert.equal(widths[950].cache, 0, 'very narrow: cache is not shown');
  for (const w of [1500, 1300, 800, 950]) assert.ok(widths[w].oneRow, `${w}px: still one row`);
  assert.deepEqual(widths[800].titles, ['AIを選ぶ（Claude）', 'モデルを選ぶ（Sonnet（既定））', '深さを選ぶ（ふつう（既定））']);
  await checkThreePanes(origin);
  console.log('Chat controls: wide and narrow layouts, three-pane alignment, permission menu and queued send passed');
})();

async function checkThreePanes(origin) {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1390, height: 790 }, reducedMotion: 'reduce', colorScheme: 'light' });
    const sessions = [
      { id: 'claude-demo', agent: 'claude', title: '画面の確認' },
      { id: 'codex-demo', agent: 'codex', title: '表示の動作確認' },
    ];
    await page.addInitScript(ids => {
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: ids[0] }, {}, { cur: ids[1] }]));
      localStorage.setItem('focus-chat-ap', '2');
      window.SpeechRecognition = class {};
    }, sessions.map(session => session.id));
    const agents = [{ id: 'claude', label: 'Claude Code' }, { id: 'codex', label: 'Codex' }].map(agent => ({
      ...agent, ok: true, efforts: [['', '既定'], ['high', '深め']], models: [['', '既定']],
      modes: [['safe', '範囲外の操作は確認'], ['auto', 'おまかせ']], speeds: [['', '既定'], ['fast', '高速']],
    }));
    await page.route(url => url.pathname === '/api/chat', route => route.fulfill({ json: { sessions, agents, cli: true, history: [] } }));
    await page.goto(origin + '/#/chat');
    await page.waitForFunction(() => CH.agents?.length === 2 && document.querySelectorAll('.chat-ctl').length === 3);
    await page.evaluate(() => {
      const pane = CH.panes[2];
      CH.runs.fixture = { sid: pane.cur, agent: 'codex', msgs: pane.msgs, started: Date.now() };
      render(false);
    });

    const measure = () => page.locator('.chat-ctl').evaluateAll(controls => controls.map(control => {
      const row = control.getBoundingClientRect();
      const buttons = [...control.querySelectorAll('button.chat-pick-btn, button.chat-action-icon:not([hidden]), button.chat-ctl-icon')];
      return {
        width: row.width,
        height: row.height,
        aligned: buttons.every(button => {
          const rect = button.getBoundingClientRect();
          return Math.abs(rect.top + rect.height / 2 - (row.top + row.height / 2)) <= 1;
        }),
      };
    }));
    const oneRow = (rows, state) => {
      assert.equal(rows.length, 3);
      assert.ok(rows.every(row => row.width < 350 && row.height <= 36 && row.aligned), `${state}: ${JSON.stringify(rows)}`);
    };
    oneRow(await measure(), 'Codex running');
    if (process.argv[5]) {
      const { x, width } = await page.locator('.chat-panes').boundingBox();
      const { y, height } = await page.locator('.chat-box').first().boundingBox();
      await page.screenshot({ path: process.argv[5], clip: { x: Math.floor(x) - 3, width: Math.ceil(width) + 6, y: Math.floor(y) - 14, height: Math.ceil(height) + 18 } });
    }

    // A running Claude chat has the most buttons: the stop button and the changes button.
    await page.evaluate(() => {
      const pane = CH.panes[0];
      CH.runs.claude = { sid: pane.cur, agent: 'claude', msgs: pane.msgs, started: Date.now() };
      render(false);
    });
    assert.equal(await page.locator('.chat-main').first().locator('[data-chat-stop], [data-aied-session]').count(), 2);
    oneRow(await measure(), 'Claude running');
    assert.equal(await page.locator('.chat-main').first().locator('.chat-agent').textContent(), 'Claude Code');

    const busy = page.locator('.chat-main').last();
    const permission = busy.locator('.chat-ctl > .chat-pick').filter({ has: page.locator('[data-chat-pick-opt="mode"]') });
    const trigger = permission.locator('[data-chat-pick]');
    await trigger.press('Enter');
    const menu = await permission.getByRole('listbox').boundingBox();
    const pane = await busy.boundingBox();
    assert.ok(menu.x >= pane.x && menu.x + menu.width <= pane.x + pane.width, 'permission menu stays inside the pane');
    await page.keyboard.press('Escape');
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    await busy.locator('textarea').fill('次のメッセージ');
    await busy.getByRole('button', { name: '送信待ちに入れる', exact: true }).click();
    assert.equal(await busy.locator('.chat-queued-t').textContent(), '次のメッセージ');

    await page.setViewportSize({ width: 1200, height: 790 });
    const row = await busy.locator('.chat-ctl').boundingBox();
    const actions = await busy.locator('.chat-actions').boundingBox();
    assert.ok(row.height > actions.height, 'the actions wrap to a second row in a tighter pane');
    assert.ok(Math.abs(row.x + row.width - (actions.x + actions.width)) <= 1, 'the action group stays right-aligned');
  } finally {
    await browser.close();
  }
}
