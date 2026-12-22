// Run with tests/code-viewer-server.py --chat-agents, using the same browser arguments as code-viewer.browser.cjs.
// 新しい会話の共通の許可、AI 別の既定値、会話の盾メニューの優先順。
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const sent = [];
    await page.route(url => url.pathname === '/api/agent-setup' && url.searchParams.get('agent') === 'antigravity',
      route => route.fulfill({ json: { models: [] } }));
    await page.route(url => url.pathname === '/api/chat', async route => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        if (!body.action) { sent.push(body); return route.fulfill({ json: { error: 'テストでは送らない' }, status: 400 }); }
      }
      return route.continue();
    });
    const modeLabel = () => page.locator('.chat-pick:has([data-chat-pick-opt="mode"]) [data-chat-pick]').first().getAttribute('data-tip');
    const send = async (text) => { const ta = page.locator('.chat-input').first(); await ta.fill(text); await ta.press('Enter'); await page.waitForTimeout(500); };

    await page.goto(origin + '/#/chat');
    await page.locator('.chat-input').first().waitFor();
    assert.match(await modeLabel(), /許可: 編集と tasks.py だけ|データの変更は確認|範囲外/);   // safe（AI ごとの名前）
    await send('一つ目');
    assert.equal(sent.at(-1).mode, 'safe');

    await page.goto(origin + '/#/settings?tab=ai');
    const pick = page.locator('#set-chat-mode');
    await pick.waitFor();
    assert.match(await pick.textContent(), /データの変更は確認/);
    await pick.click();
    await page.locator('[data-set-chat-mode="auto"]').click();
    await page.getByText('保存しました').waitFor();
    assert.match(await page.locator('#set-chat-mode').textContent(), /おまかせ/);

    await page.goto(origin + '/#/chat');
    await page.locator('.chat-input').first().waitFor();
    await page.waitForFunction(() => CH.defaultMode === 'auto');
    await send('二つ目');
    assert.equal(sent.at(-1).mode, 'auto');

    await page.goto(origin + '/#/settings?tab=ai');
    const codexMode = page.locator('#set-chat-codex-mode');
    await page.waitForFunction(() => !SETTINGS.data?.chat?.agents.find(agent => agent.id === 'antigravity')?.ok || Array.isArray(settingsAntigravity?.models));
    await codexMode.click();
    const codexOptions = page.locator('[data-set-chat-default="mode"][data-agent="codex"]');
    assert.deepEqual(await codexOptions.evaluateAll(items => items.map(item => item.dataset.v)),
      ['', 'safe', 'auto', 'unrestricted']);
    const remote = await page.request.post(origin + '/api/settings', {
      headers: { 'X-Focus': '1', 'X-Bridge-Remote': '1' },
      data: { chat_default: {agent: 'codex', field: 'mode', value: 'safe'} },
    });
    assert.equal(remote.status(), 403);
    await codexOptions.filter({ hasText: 'ネットも可（範囲外は確認）' }).click();
    await codexMode.getByText('ネットも可（範囲外は確認）', { exact: true }).waitFor();
    await page.reload();
    await codexMode.waitFor();
    assert.match(await codexMode.textContent(), /ネットも可（範囲外は確認）/);

    await page.goto(origin + '/#/chat');
    await page.waitForFunction(() => CH.agents?.find(agent => agent.id === 'codex')?.chat_defaults.mode === 'auto');
    await page.locator('.chat-pick:has([data-chat-agent-opt]) [data-chat-pick]').first().click();
    await page.locator('[data-chat-agent-opt="codex"]').first().click();
    assert.match(await modeLabel(), /ネットも可（範囲外は確認）/);
    await send('Codex の既定');
    assert.equal(sent.at(-1).mode, 'auto');
    const modePick = page.locator('.chat-pick:has([data-chat-pick-opt="mode"]) [data-chat-pick]').first();
    await modePick.click();
    await page.locator('[data-chat-pick-opt="mode"][data-v="safe"]').first().click();
    await send('盾で選び直した許可');
    assert.equal(sent.at(-1).mode, 'safe');

    // Claude's "allow all" is confirmed on every pick, never carried over from Codex, and never a default
    const pickMode = async (v) => { await modePick.click(); await page.locator(`[data-chat-pick-opt="mode"][data-v="${v}"]`).first().click(); };
    const pickAgent = async (id) => { await page.locator('.chat-pick:has([data-chat-agent-opt]) [data-chat-pick]').first().click(); await page.locator(`[data-chat-agent-opt="${id}"]`).first().click(); };
    await pickMode('unrestricted');
    await page.evaluate(() => { CH.agents.find(a => a.id === 'claude').ok = true; render(false); });   // the test server has no Claude Code
    await pickAgent('claude');
    await send('Codex の確認なしは引き継がない');
    assert.equal(sent.at(-1).mode, 'safe');
    await pickMode('allow-all');
    await page.locator('dialog.ask-ok button[value="cancel"]').click();
    await send('やめた');
    assert.equal(sent.at(-1).mode, 'safe');
    await pickMode('allow-all');
    await page.locator('dialog.ask-ok button[value="ok"]').click();
    await send('確認なし');
    assert.equal(sent.at(-1).mode, 'allow-all');
    await page.goto(origin + '/#/settings?tab=ai');
    await page.locator('#set-chat-claude-mode').click();
    assert.equal(await page.locator('[data-set-chat-default="mode"][data-agent="claude"][data-v="allow-all"]').count(), 0);
    await page.keyboard.press('Escape');

    await page.goto(origin + '/#/settings?tab=ai');
    await codexMode.click();
    await codexOptions.filter({ hasText: '共通設定' }).click();
    await codexMode.getByText('共通設定', { exact: true }).waitFor();

    // 戻しておく
    await page.goto(origin + '/#/settings?tab=ai');
    await page.locator('#set-chat-mode').click();
    await page.locator('[data-set-chat-mode="safe"]').click();
    await page.getByText('保存しました').waitFor();
    assert.deepEqual(errors, []);
    console.log('ok chat-default-mode');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
