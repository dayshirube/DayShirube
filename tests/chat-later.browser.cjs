// Usage: node tests/chat-later.browser.cjs <playwright-core module> [chromium executable or -] [url]
// A long conversation shows its end first and fills in the rest above it: what is on the screen does not move, and the
// finished log is the same as one drawn in one go. New settings of the model do not draw the conversation again.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976', errors = [];
    const long = Array.from({ length: 60 }, (_, n) => [{ role: 'user', text: `質問 ${n}` },
      { role: 'tool', name: 'Bash', say: '調べる', cmd: 'ls' }, { role: 'assistant', text: `途中の文 ${n}。` },
      { role: 'tool', name: 'Bash', say: '確かめる', cmd: 'true' },
      { role: 'assistant', text: `## 見出し ${n}\n\n${'長い答えの文です。'.repeat(20)}\n\n| 列 | 値 |\n| --- | --- |\n| ${n} | 1 |\n\n\`\`\`choices\nどうしますか？\n- はい ${n}\n- いいえ\n\`\`\`` }]).flat();
    const history = { long, short: [{ role: 'user', text: '短い質問' }, { role: 'assistant', text: '短い答え' }] };
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
    page.on('pageerror', error => errors.push(error.message));
    let folder;
    await page.route(url => url.pathname === '/api/codex/folder', async route => {
      if (!route.request().url().includes('session=long')) return route.fulfill({ json: { models: [['m1', 'Model 1']] } });
      await new Promise(resolve => { folder = resolve; });
      await route.fulfill({ json: { models: [['m9', 'Model 9']] } });
    });
    await page.route(url => url.pathname === '/api/chat', route => {
      const id = new URL(route.request().url()).searchParams.get('session');
      return route.fulfill({ json: id ? { history: history[id] || [] } : { sessions: ['long', 'short'].map(id => ({ id, title: id, cwd: '/example/work', agent: 'codex' })), running: [], cli: true,
        agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', '既定']], modes: [['safe', '安全']] }] } });
    });
    await page.goto(origin + '/#/chat');
    const log = page.locator('.chat-log');
    const open = async (id, words) => { await page.locator(`[data-chat-open="${id}"]`).click(); await log.getByText(words, { exact: true }).waitFor(); };
    await open('short', '短い答え');
    assert.equal(await log.locator('.chat-later').count(), 0, 'a short one is drawn at once');

    // Watch every frame from the click until the log is complete
    const seen = await page.evaluate(() => new Promise((resolve, reject) => {
      const frames = [], t = setTimeout(() => reject(Error('never finished')), 20000);
      chatOpen('long');
      const look = () => {
        const b = document.querySelector('.chat-log'), last = b.querySelector('[data-ct-msg="299"]');
        if (last) frames.push({ empty: b.querySelectorAll('.chat-later').length, rows: b.children.length,
          end: Math.round(b.scrollHeight - b.scrollTop - b.clientHeight), at: Math.round(last.getBoundingClientRect().bottom) });
        if (last && !frames.at(-1).empty) { clearTimeout(t); resolve(frames); } else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }));
    assert.ok(seen[0].empty > 100, `the end comes first: ${JSON.stringify(seen[0])}`);
    assert.ok(new Set(seen.map(f => f.empty)).size > 3, 'filled in steps');
    assert.equal(new Set(seen.map(f => f.rows)).size, 1, 'each row has its place from the start');
    assert.ok(seen.every(f => f.end <= 1), 'stays at the end: ' + JSON.stringify(seen.map(f => f.end)));
    assert.ok(Math.max(...seen.map(f => f.at)) - Math.min(...seen.map(f => f.at)) <= 1, 'the last reply does not move: ' + JSON.stringify(seen.map(f => f.at)));
    const same = () => page.evaluate(() => {
      const b = document.querySelector('.chat-log'), whole = document.createElement('div');
      whole.innerHTML = chatPaneItems(CH.panes[0]).join('');
      const words = el => [...el.children].map(row => row.className.replace(/ (older|answered)\b/g, '') + '|' + [...row.querySelectorAll('.chat-md, .chat-bubble, summary')].filter(x => !x.closest('.chat-toc')).map(x => x.textContent.trim().slice(0, 40)).join('|'));
      return [JSON.stringify(words(b)) === JSON.stringify(words(whole)), b.children.length, b.querySelectorAll('.chat-msg.older').length];
    });
    const [equal, rows, older] = await same();
    assert.ok(equal && rows === 180 && older === 59, JSON.stringify([equal, rows, older]));

    // The list of models arrives: the pickers change, the rows stay the same elements
    await page.evaluate(() => { document.querySelector('.chat-log').kept = true; document.querySelector('.chat-input').kept = true; });
    folder();
    await page.waitForFunction(() => document.querySelector('.chat-ctl').innerHTML.includes('Model 9'));
    assert.deepEqual(await page.evaluate(() => ['.chat-log', '.chat-input'].map(s => document.querySelector(s).kept)), [true, true]);

    // Reading above while the rest arrives: the row being read stays
    await open('short', '短い答え');
    const read = await page.evaluate(() => new Promise(resolve => {
      chatOpen('long');
      const wait = () => {
        const b = document.querySelector('.chat-log');
        if (!b.querySelector('[data-ct-msg="299"]')) return requestAnimationFrame(wait);
        document.dispatchEvent(new WheelEvent('wheel')); chatUserMark();
        b.scrollTop -= 200; b.dispatchEvent(new Event('scroll'));
        const row = b.querySelector('[data-ct-msg="299"]'), from = row.getBoundingClientRect().top, off = [];
        const look = () => { off.push(Math.round(row.getBoundingClientRect().top - from)); b.querySelector('.chat-later') ? requestAnimationFrame(look) : resolve(off); };
        requestAnimationFrame(look);
      };
      wait();
    }));
    assert.ok(read.every(x => Math.abs(x) <= 1), 'the place being read: ' + JSON.stringify(read));

    // Someone needs a row that is not there yet, or draws everything again meanwhile
    await open('short', '短い答え');
    const early = await page.evaluate(async () => {
      await chatOpen('long');
      const b = document.querySelector('.chat-log'), before = b.querySelectorAll('.chat-later').length;
      return [before, chatLater.whole(b).querySelectorAll('.chat-later').length, b.querySelector('[data-ct-msg="4"] h2')?.textContent];
    });
    assert.ok(early[0] > 100); assert.deepEqual(early.slice(1), [0, '見出し 0']);
    await open('short', '短い答え');
    await page.evaluate(async () => { await chatOpen('long'); render(false); });
    await page.waitForFunction(() => { const b = document.querySelector('.chat-log'); return b.querySelector('[data-ct-msg="4"] h2') && !b.querySelector('.chat-later'); });
    assert.ok((await same())[0]);
    await open('short', '短い答え');
    await page.evaluate(async () => { await chatOpen('long'); chatOpen('short'); });
    await log.getByText('短い答え', { exact: true }).waitFor();
    await page.waitForTimeout(300);
    assert.equal(await log.locator(':scope > *').count(), 2, 'nothing of the one before is filled in');
    assert.deepEqual(errors, []);
    console.log('PASS chat-later');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
