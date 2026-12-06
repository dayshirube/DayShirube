// フォルダを足す: 「選ぶ…」とよく使う場所（クラウドの同期フォルダ）で、パスを手で入れずに資料庫・作業フォルダを登録できる。
// Run against tests/code-viewer-server.py using tests/browser-launch.cjs.
// OS の選ぶ画面は出せないので、/api/folders の pick・places だけ差し替える（登録は本物のサーバーで行う）。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  const picked = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-pick-'));
  fs.writeFileSync(path.join(picked, 'README.md'), '# Picked fixture\n');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-pick-work-'));
  let next = picked;
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const origin = process.argv[4] || 'http://127.0.0.1:8976';
    const errors = [];
    const starts = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/folders', async route => {
      const body = route.request().postDataJSON();
      if (body.action === 'places') {
        return route.fulfill({ json: { places: [
          { label: 'OneDrive（Example Corp）', path: '/fixture/OneDrive', cloud: true },
          { label: '書類', path: '/fixture/Documents', cloud: false },
        ] } });
      }
      if (body.action === 'pick') { starts.push([body.kind, body.start]); return route.fulfill({ json: { path: next } }); }
      return route.continue();
    });
    await page.addInitScript(() => { localStorage.setItem('focus-edit', 'on'); localStorage.setItem('focus-docs-layout', 'cards'); });
    await page.goto(origin + '/#/docs');
    await page.getByRole('button', { name: /フォルダを足す/ }).click();
    const dlg = page.locator('dialog[open]');
    assert.equal(await dlg.getByRole('radio', { name: '資料庫' }).getAttribute('aria-checked'), 'true');
    assert.equal(await dlg.locator('select[name=project]').isVisible(), false);
    const cloud = dlg.locator('.docs-places .chip.cloud');
    await cloud.waitFor();
    assert.equal(await cloud.textContent(), 'OneDrive（Example Corp）');
    assert.ok(await cloud.locator('svg').count());

    await cloud.click();
    await page.waitForFunction(p => document.querySelector('dialog[open] input[name=path]').value === p, picked);
    assert.deepEqual(starts, [['doc', '/fixture/OneDrive']]);

    await dlg.getByRole('button', { name: '選ぶ…' }).click();
    await page.waitForFunction(() => document.querySelector('dialog[open] [data-pick]')?.disabled === false);
    assert.deepEqual(starts, [['doc', '/fixture/OneDrive'], ['doc', picked]]);

    await dlg.locator('input[name=name]').fill('Picked library');
    await dlg.getByRole('button', { name: '登録', exact: true }).click();
    await page.getByText('「Picked library」を登録しました').waitFor();
    await page.getByRole('heading', { name: 'Picked library' }).waitFor();

    // 作業フォルダ: 大枠を選び、無い入口のファイルを作って登録する
    next = work;
    await page.getByRole('button', { name: /フォルダを足す/ }).click();
    await dlg.getByRole('radio', { name: '作業フォルダ' }).click();
    await dlg.locator('select[name=project]').waitFor();
    assert.equal(await dlg.locator('input[name=scaffold]').isChecked(), true);
    await dlg.getByRole('button', { name: '選ぶ…' }).click();
    await page.waitForFunction(p => document.querySelector('dialog[open] input[name=path]').value === p, work);
    assert.deepEqual(starts.at(-1), ['work', '']);
    await dlg.locator('input[name=name]').fill('Picked work');
    await dlg.getByRole('button', { name: '登録', exact: true }).click();
    await page.getByText('「Picked work」を登録しました').waitFor();
    await page.getByRole('heading', { name: 'Picked work' }).waitFor();
    for (const name of ['README.md', 'STATUS.yaml', 'CLAUDE.md', 'AGENTS.md', 'CHANGELOG.md']) assert.ok(fs.existsSync(path.join(work, name)), name);
    assert.match(fs.readFileSync(path.join(work, 'README.md'), 'utf8'), /^# Picked work/);

    // 同じフォルダはもう一度登録できない
    await page.getByRole('button', { name: /フォルダを足す/ }).click();
    await dlg.getByRole('radio', { name: '作業フォルダ' }).click();
    await dlg.locator('input[name=path]').fill(work);
    await dlg.getByRole('button', { name: '登録', exact: true }).click();
    await page.getByText(/もう登録されています/).waitFor();
    await dlg.getByRole('button', { name: 'キャンセル' }).click();

    // 作業フォルダも登録を外せる。中身は残し、同期で作った TASKS.md だけ消す
    const panel = page.locator('.docs-library-panel').filter({ has: page.getByRole('heading', { name: 'Picked work' }) });
    assert.ok(fs.existsSync(path.join(work, 'TASKS.md')), 'sync が TASKS.md を作る');
    await panel.getByRole('button', { name: '登録を外す' }).click();
    await page.locator('dialog[open]').getByText('タスクとチャットの作業場所から外れます').waitFor();
    await page.locator('dialog[open]').getByRole('button', { name: '外す' }).click();
    await page.getByText('「Picked work」の登録を外しました').waitFor();
    await page.getByRole('heading', { name: 'Picked work' }).waitFor({ state: 'detached' });
    assert.ok(fs.existsSync(path.join(work, 'README.md')));
    assert.ok(!fs.existsSync(path.join(work, 'TASKS.md')));
    assert.deepEqual(errors, []);
    console.log('ok: docs add pick');
  } finally {
    await browser.close();
    fs.rmSync(picked, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });
