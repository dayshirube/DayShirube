// Run with tests/code-viewer-server.py (same arguments as chat-web.browser.cjs).
// The row under the chat input (AI, model, depth, speed, permission) shows names when wide and icons only when narrow.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const origin = process.argv[4] || 'http://127.0.0.1:8976';
  const widths = {};
  for (const width of [1500, 800]) {   // Chromium (single process) is relaunched for each condition
    const browser = await launchChromium();
    try {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.addInitScript(() => localStorage.setItem('focus-chat-panes', JSON.stringify([{}])));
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
        return { cache, widths: buttons.map(b => Math.round(b.getBoundingClientRect().width)), height: Math.round(ctl.getBoundingClientRect().height), titles: buttons.map(b => b.title) };
      });
    } finally {
      await browser.close();
    }
  }
  assert.ok(widths[1500].widths.every(w => w > 100), 'wide: names are shown');
  assert.ok(widths[800].widths.every(w => w < 60), 'narrow: icons only');
  assert.ok(widths[1500].cache > 80 && widths[800].cache < 30, 'cache text is hidden when narrow');
  assert.equal(widths[800].height, widths[1500].height, 'narrow: still one row');
  assert.deepEqual(widths[800].titles, ['AIを選ぶ（Claude）', 'モデルを選ぶ（Sonnet（既定））', '深さを選ぶ（ふつう（既定））']);
  console.log('Chat controls: names when wide, icons only with the current value in the tooltip when narrow passed');
})();
