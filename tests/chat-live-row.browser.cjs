// Usage: node tests/chat-live-row.browser.cjs <playwright-core module> [chromium executable or -] [url]
// A reply that is being written grows in place: finished paragraphs stay the same elements, and what is shown equals a
// fresh drawing. Earlier replies are marked .older / .answered on every way the log is painted.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976', errors = [];
    const history = [{ role: 'user', text: '一つ目' }, { role: 'assistant', text: '答え1\n\n```choices\nどちらにしますか？\n- はい\n- いいえ\n```' },
      { role: 'assistant', text: '続き1' }, { role: 'user', text: '二つ目' }, { role: 'assistant', text: '答え2' }];
    const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, locale: 'ja-JP' });
    page.on('pageerror', error => errors.push(error.message));
    let text = '', done = false, sent = 0;
    await page.route(url => url.pathname === '/api/chat/stream', route => route.fulfill({ status: 404, json: {} }));
    await page.route(url => url.pathname === '/api/chat', async route => {
      const q = new URL(route.request().url()).searchParams;
      if (route.request().method() === 'POST') return route.fulfill({ json: { job: 'j1' } });
      if (q.has('job')) {
        await new Promise(r => setTimeout(r, 30));
        const events = text.length > sent ? [{ k: 'delta', id: 'm1', text: text.slice(sent) }] : [];
        if (done) events.push({ k: 'done', ok: true });
        sent = text.length;
        return route.fulfill({ json: { events, next: sent, done } });
      }
      return route.fulfill({ json: q.has('session') ? { history } : { sessions: [{ id: 's1', title: '相談', cwd: '/example/work', agent: 'claude' }], running: [], cli: true } });
    });
    await page.goto(origin + '/#/chat');
    await page.locator('[data-chat-open="s1"]').click();
    const log = page.locator('.chat-log');
    await log.getByText('答え2').waitFor();
    const marks = () => log.evaluate(el => [...el.querySelectorAll('.chat-msg.ai')].map(r => ['older', 'answered'].filter(c => r.classList.contains(c)).join(' ')));
    const loaded = ['older answered', 'older answered', ''];
    assert.deepEqual(await marks(), loaded);
    assert.equal(await log.locator('.chat-choice').first().evaluate(b => getComputedStyle(b).pointerEvents), 'none', 'an answered question cannot be answered again');
    await page.evaluate(() => render(false));
    assert.deepEqual(await marks(), loaded, 'after the whole view is drawn again');
    await page.evaluate(() => { document.querySelector('.chat-log').replaceChildren(); chatPaintLog(0); });
    assert.deepEqual(await marks(), loaded, 'after the log is drawn again');
    const acts = n => log.locator('.chat-msg.ai .ct-acts').nth(n).evaluate(el => { const s = getComputedStyle(el); return [s.position, s.opacity, s.pointerEvents]; });
    await page.mouse.move(5, 5);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.chat-msg.ai .ct-acts')).opacity === '0');
    assert.deepEqual([await acts(0), await acts(2)], [['absolute', '0', 'none'], ['static', '0.5', 'auto']]);
    await log.locator('.chat-msg.ai .ct-acts button').first().focus();
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.chat-msg.ai .ct-acts')).opacity === '1');
    assert.deepEqual(await acts(0), ['absolute', '1', 'auto'], 'reached with the keyboard');

    // Writing: the first paragraph and what is selected in it stay
    await page.evaluate(() => { window.replaced = 0; const old = chatReplaceRow; chatReplaceRow = (a, b) => { if (b.matches('.chat-msg.ai.live') && a.querySelector('.chat-md')) replaced++; return old(a, b); }; });
    await page.locator('.chat-input').first().fill('三つ目');
    await page.locator('.chat-input').first().press('Enter');
    text = '最初の段落です。**強調**も入ります。\n\n次の段落を';
    const live = log.locator('.chat-msg.ai.live .chat-md');
    await live.locator('p').nth(1).getByText('次の段落を').waitFor();
    assert.deepEqual(await marks(), ['older answered', 'older answered', 'older answered', '']);
    await page.waitForTimeout(400);   // the letters have faded in, so the next words leave this paragraph as it is
    text += '少しずつ書いて';
    await live.locator('p').nth(1).getByText('書いて').waitFor();
    assert.equal(await live.locator('p').first().locator('.motion-ch').count(), 0);
    await page.evaluate(() => { const p = document.querySelector('.chat-msg.ai.live .chat-md p'); p.kept = true; replaced = 0; getSelection().selectAllChildren(p); });
    text += 'いきます。\n\n- 一つ\n- 二つ\n\nおわりの段落。';
    await live.getByText('おわりの段落。').waitFor();
    assert.deepEqual(await page.evaluate(() => [document.querySelector('.chat-msg.ai.live .chat-md p').kept, getSelection().toString().trim(), replaced]),
      [true, '最初の段落です。強調も入ります。', 0]);

    // A block with state of its own (a code preview, a table) goes through the full replacement, and nothing is lost or doubled
    text += '\n\n| 列 | 値 |\n| --- | --- |\n| あ | 1 |\n\n```js\nconst a = 1;\n```\n\n最後の文。';
    await live.getByText('最後の文。').waitFor();
    assert.deepEqual(await live.evaluate(el => [...el.children].map(c => c.tagName === 'DIV' ? 'box' : c.tagName)).then(t => t.filter(x => x === 'P' || x === 'UL').length), 5);
    assert.equal(await live.locator('table').count(), 1);
    done = true;
    await page.waitForFunction(() => !document.querySelector('.chat-msg.live'));
    const words = await log.locator('.chat-msg.ai .chat-md').last().evaluate(el => [...el.querySelectorAll(':scope > p, :scope > ul')].map(x => x.textContent.trim().replace(/\s+/g, ' ')));
    assert.deepEqual(words, ['最初の段落です。強調も入ります。', '次の段落を少しずつ書いていきます。', '一つ 二つ', 'おわりの段落。', '最後の文。']);
    assert.deepEqual(errors, []);
    console.log('PASS chat-live-row');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
