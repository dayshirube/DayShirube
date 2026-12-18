// Run with tests/code-viewer-server.py, using the same arguments as code-viewer.browser.cjs.
// Checks the bash ⇄ PowerShell switch on chat code blocks (chat-shell.js).
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    // The shell switch is offered where PowerShell and cmd exist (on a Mac or Linux a bash block shows only "bash").
    await page.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'Win32' }); Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => undefined }); });
    const sid = 'shell-fixture';
    await page.addInitScript(id => {
      localStorage.setItem('focus-chat-panes', JSON.stringify([{ cur: id, agent: 'codex' }]));
      if (!sessionStorage.getItem('csh-init')) { localStorage.removeItem('chat-shell'); sessionStorage.setItem('csh-init', '1'); }
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copiedText = text; } } });
    }, sid);
    await page.route(url => url.pathname === '/api/chat', route => {
      const query = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: query.has('session') ? { history: [
        { role: 'user', text: 'run it' },
        { role: 'assistant', text: [
          '```bash', 'cd ~/demo && "/opt/my app/run" --url "http://localhost:8765/#/chat"', '```', '',
          '```sh', 'for f in *.md; do echo $f; done', '```', '',
          '```powershell', "$env:FOO = '1'; if ($?) { npm test }", '```',
          '', '```cmd', 'cd /d C:\\work && npm test', '```',
        ].join('\n') },
      ] } : {
        sessions: [{ id: sid, cwd: '/tmp', agent: 'codex', title: 'shell' }],
        agents: [{ id: 'codex', label: 'Codex', ok: true, models: [['', 'default']], modes: [['auto', 'auto']] }], cli: true,
      } });
    });
    await page.goto(origin + '/#/chat');
    const blocks = page.locator('.chat-md .cpv.csh');
    // the chat redraws messages now and then; wait until the block shows the expected text
    const shows = async (block, text) => { for (let i = 0; i < 40; i++) { if (await block.locator('pre code').textContent() === text) return true; await page.waitForTimeout(100); } return false; };
    await blocks.nth(2).waitFor();
    const psBlock = blocks.nth(2);
    // nothing chosen yet: every block stays in the shell it was written in
    assert.ok(await shows(psBlock, "$env:FOO = '1'; if ($?) { npm test }"));
    assert.ok(await psBlock.locator('.csh-note').isHidden());
    const simple = blocks.nth(0), loop = blocks.nth(1);
    await simple.locator('[data-csh="ps"]').click();
    const ps = "Set-Location ~/demo; if ($?) { & '/opt/my app/run' --url 'http://localhost:8765/#/chat' }";
    assert.ok(await shows(simple, ps));
    await simple.locator('.csh-bar [data-copy]').click();
    assert.equal(await page.evaluate(() => window.copiedText), ps);
    // the choice applies to other blocks; ones the rules can't convert stay bash and offer the AI
    assert.ok(await shows(loop, 'for f in *.md; do echo $f; done'));
    assert.ok(await loop.locator('[data-csh-ai]').isVisible());
    assert.equal(await page.evaluate(() => localStorage.getItem('chat-shell')), 'ps');
    await page.reload();
    await blocks.nth(1).waitFor();
    assert.ok(await shows(blocks.nth(0), ps));
    await blocks.nth(0).locator('[data-csh="sh"]').click();
    assert.ok(await shows(blocks.nth(0), 'cd ~/demo && "/opt/my app/run" --url "http://localhost:8765/#/chat"'));
    assert.ok(await blocks.nth(1).locator('[data-csh-ai]').isHidden());
    // choosing bash converts PowerShell blocks back
    assert.ok(await shows(blocks.nth(2), 'export FOO=1 && npm test'));
    assert.equal(await blocks.nth(2).locator('.csh-note').textContent(), '自動変換（実行前に確認）');
    await blocks.nth(2).locator('.csh-bar [data-copy]').click();
    assert.equal(await page.evaluate(() => window.copiedText), 'export FOO=1 && npm test');
    // cmd blocks convert too, and cmd is a third choice for the others
    const cmdBlock = blocks.nth(3);
    assert.equal(await cmdBlock.locator('[data-csh]').count(), 3);
    assert.ok(await shows(cmdBlock, "cd 'C:\\work' && npm test"));
    await cmdBlock.locator('[data-csh="cmd"]').click();
    assert.ok(await shows(cmdBlock, 'cd /d C:\\work && npm test'));
    assert.ok(await shows(blocks.nth(0), 'cd /d %USERPROFILE%\\demo && "/opt/my app/run" --url "http://localhost:8765/#/chat"'));
    assert.ok(await shows(blocks.nth(2), 'set "FOO=1" && npm test'));
    await page.screenshot({ path: process.env.SHOT || '/dev/null' }).catch(() => {});
    console.log('ok chat-shell');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
