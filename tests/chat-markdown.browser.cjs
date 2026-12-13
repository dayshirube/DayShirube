// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

const markdown = [
  '## 評価結果', '', '- 12件で確認', '  - 追加8件は次回', '',
  '| 方式 | 平均点 | 1件の代金 |', '| --- | ---: | ---: |', '| Luna | 4.42 | $0.0057 |', '',
  '本文と `run.py`  ', '次の行', '', '```sh', '  ./check.sh', '```',
].join('\n');

async function checkFormat(root) {
  root = root.locator('.chat-user-markdown');
  assert.equal(await root.locator('h2').innerText(), '評価結果');
  assert.equal(await root.locator('ul ul li').innerText(), '追加8件は次回');
  assert.deepEqual(await root.locator('th').allTextContents(), ['方式', '平均点', '1件の代金']);
  assert.deepEqual(await root.locator('td').allTextContents(), ['Luna', '4.42', '$0.0057']);
  assert.equal(await root.locator('p code').innerText(), 'run.py');
  assert.equal(await root.locator('pre code:not([class])').innerText(), 'indented code\n');
  assert.equal(await root.locator('pre code.language-sh').innerText(), '  ./check.sh\n');
  assert.equal(await root.locator('p br').count(), 1);
}

(async () => {
  const origin = process.argv[4] || 'http://127.0.0.1:8976';
  for (const mobile of [false, true]) {
    const browser = await launchChromium();
    try {
      const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 }, isMobile: mobile, hasTouch: mobile });
      page.setDefaultTimeout(5000);
      const errors = [], sent = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: 'markdown-fixture', agent: 'codex' }]));
        localStorage.setItem('m-tab', 'chat');
        localStorage.setItem('m-chat', JSON.stringify({ sid: 'markdown-fixture', agent: 'codex' }));
        Object.defineProperty(navigator, 'clipboard', {
          value: { writeText: async text => { window.copiedText = text; } },
        });
      });
      if (mobile) {
        const data = { ui: { language: 'ja' }, projects: [] };
        await page.route('**/data.js', route => route.fulfill({
          contentType: 'text/javascript', body: 'window.TASK_DATA = ' + JSON.stringify(data),
        }));
        await page.route('**/api/data', route => route.fulfill({ json: { data } }));
      }
      const original = markdown.replace(/^/gm, '> ');
      const checklist = [
        '作業の進み具合です。', '',
        '- [x] 書き出しの仕組みを確認', '- [ ] PC とスマホで資料の見本を確認する', '- [ ] 最後にページの並びを確認', '',
        '補足', '', '- 普通の項目', '- [ ] チェック項目', '',
        '3. [x] 順番のある項目', '', '4. [ ] 次の項目',
      ].join('\n');
      const payload = '    indented code\n\n' + markdown + '\n\n```choices\n続ける？\n- はい\n- いいえ\n```\n';
      const completed = { done: true, events: [], next: 0, session: 'markdown-fixture' };
      await page.route(url => url.pathname === '/api/chat/stream', route => route.fulfill({
        contentType: 'text/event-stream', body: 'data: ' + JSON.stringify(completed) + '\n\n',
      }));
      await page.route(url => url.pathname === '/api/chat', route => {
        const req = route.request();
        const url = new URL(req.url());
        if (req.method() === 'POST') {
          const { message } = req.postDataJSON();
          if (message === undefined) return route.fulfill({ json: {} });
          sent.push(message);
          return route.fulfill({ json: { job: 'markdown-job' } });
        }
        if (url.searchParams.has('job')) return route.fulfill({ json: completed });
        if (url.searchParams.has('session')) return route.fulfill({ json: { history: [
          { role: 'user', text: '依頼文を見せて' },
          { role: 'assistant', text: original },
          { role: 'assistant', text: checklist },
          ...sent.map(text => ({ role: 'user', text })),
        ] } });
        return route.fulfill({ json: {
          sessions: [{ id: 'markdown-fixture', cwd: '/tmp', agent: 'codex', title: '書式の確認' }],
          agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', '既定']], modes: [['auto', 'おまかせ']] }], cli: true,
        } });
      });
      await page.goto(origin + (mobile ? '/m.html' : '/#/chat'));
      const input = page.locator(mobile ? '#m-chat-in' : 'textarea.chat-input').first();
      await input.waitFor();
      const list = page.locator('ul.chat-checklist');
      await list.waitFor();
      const boxes = list.locator('input');
      assert.equal(await boxes.count(), 3);
      assert.equal(await boxes.first().isChecked(), true);
      assert.equal(await boxes.last().isChecked(), false);
      assert.equal(await boxes.last().isDisabled(), true);
      const markerType = el => getComputedStyle(el.closest('li')).listStyleType;
      assert.deepEqual(await list.getByRole('listitem').evaluateAll(items => items.map(el => getComputedStyle(el).listStyleType)), ['none', 'none', 'none']);
      assert.equal(await page.getByText('普通の項目', { exact: true }).evaluate(markerType), 'disc');
      assert.equal(await page.getByText('チェック項目', { exact: true }).evaluate(markerType), 'none');
      const ordered = page.locator('ol[start="3"]');
      assert.equal(await ordered.locator('.chat-check-box').count(), 2);
      assert.equal(await ordered.locator('li').first().evaluate(markerType), 'decimal');
      if (!mobile) {
        const quote = page.locator('.chat-quote');
        await quote.hover();
        await quote.getByRole('button', { name: '引用をコピー' }).click();
        assert.equal(await page.evaluate(() => window.copiedText), markdown);
      }
      if (mobile) {
        await input.fill(payload);
        await page.getByRole('button', { name: 'Markdown プレビュー' }).click();
        const preview = page.getByRole('dialog', { name: 'Markdown プレビュー' });
        await checkFormat(preview);
        assert.equal(await preview.locator('code.language-choices').count(), 1);
        await preview.getByRole('button', { name: '閉じる' }).click();
      } else {
        const draft = page.locator('.chat-draft');
        const mirror = draft.locator('.chat-draft-mirror');
        const sample = '## 見直すポイント\n- **見積もり**を確認\n- `README.md` を読む';
        await input.fill(sample);
        await mirror.waitFor();
        assert.equal(await mirror.locator('.chat-draft-heading').textContent(), ' 見直すポイント');
        assert.equal(await mirror.locator('.chat-draft-strong').textContent(), '見積もり');
        assert.equal(await mirror.locator('.chat-draft-code').textContent(), 'README.md');
        assert.equal(await mirror.locator('.chat-draft-bullet').count(), 2);
        assert.equal(await mirror.textContent(), sample + '\n');
        const other = page.getByRole('button', {name: 'その他の操作', exact: true});
        await other.click();
        await page.getByRole('menuitem', {name: 'Markdown 原文で編集'}).click();
        await mirror.waitFor({state: 'hidden'});
        assert.equal(await input.inputValue(), sample);
        await other.click();
        await page.getByRole('menuitem', {name: '書式付き表示に戻す'}).click();
        await mirror.waitFor();
        await input.dispatchEvent('compositionstart');
        await mirror.waitFor({state: 'hidden'});
        await input.dispatchEvent('compositionend');
        await mirror.waitFor();
        assert.equal(await page.getByRole('button', {name: 'Markdown プレビュー'}).count(), 0);
        if (process.argv[5]) await draft.screenshot({path: process.argv[5]});
        await page.setViewportSize({width: 390, height: 844});
        await input.fill(sample + '\n' + ('長い文章の折り返しを確かめる。'.repeat(20) + '\n').repeat(5));
        await input.evaluate(el => { el.scrollTop = el.scrollHeight; });
        await page.waitForFunction(() => {
          const textarea = document.querySelector('.chat-input');
          const mirror = document.querySelector('.chat-draft-mirror');
          return textarea.scrollTop > 0 && Math.abs(textarea.scrollTop - mirror.scrollTop) < 1
            && textarea.clientWidth === mirror.clientWidth;
        });
        await page.setViewportSize({width: 1280, height: 900});
        await input.fill(payload);
        assert.equal(await mirror.textContent(), payload + '\n');
      }
      assert.equal(await input.inputValue(), payload);
      await page.locator('[data-chat-send]').first().click();
      const user = page.locator(mobile ? '.m-msg.user' : '.chat-msg.user').last();
      await user.locator('h2').waitFor();
      await checkFormat(user);
      assert.deepEqual(sent, [payload]);
      await page.reload();
      await checkFormat(page.locator(mobile ? '.m-msg.user' : '.chat-msg.user').last());
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
  console.log('ok chat-markdown');
})().catch(error => { console.error(error); process.exit(1); });
