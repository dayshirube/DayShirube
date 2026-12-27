// Usage: node tests/code-viewer.browser.cjs <playwright-core module> [chromium executable or -] [url]
// Start a fixture Bridge with a documents folder containing demo.ts and README.md first.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto((process.argv[4] || 'http://127.0.0.1:8976/') + '#/docs');

    const barVisible = (selector, visible) => page.waitForFunction(
      ([selector, expected]) => getComputedStyle(document.querySelector(selector)).opacity === expected,
      [selector, visible ? '1' : '0']
    );
    const sidebarVisible = visible => barVisible('.sidebar', visible);
    const topbarVisible = visible => barVisible('.topbar', visible);
    const revealTopbar = async () => {
      await page.mouse.move(600, 8);
      await topbarVisible(true);
    };
    const main = page.locator('.main');
    const mainBounds = await main.boundingBox();
    assert.equal(mainBounds.x, 0);
    await sidebarVisible(false);
    await page.mouse.move(8, 150);
    await sidebarVisible(true);
    assert.equal((await main.boundingBox()).width, mainBounds.width);
    await page.locator('#nav a[data-route="today"]').hover();
    await sidebarVisible(true);
    await page.mouse.move(600, 150);
    await sidebarVisible(false);
    await page.mouse.move(8, 150);
    await sidebarVisible(true);
    await page.keyboard.press('Escape');
    await sidebarVisible(false);
    await page.mouse.move(600, 150);
    await page.keyboard.press('Tab');
    await sidebarVisible(true);
    assert.equal(await page.evaluate(() => document.activeElement.className), 'brand');
    await page.keyboard.press('Escape');
    await sidebarVisible(false);
    // 数字キーはサイドバーの並び順で振られる（パックや画面が増えるとずれる）ので、今の割り当てから選ぶ
    const navKeys = await page.evaluate(() => NAV_KEYS);
    const keyOf = route => Object.keys(navKeys).find(key => navKeys[key] === route);
    const digits = [...'1234567890'].filter(key => navKeys[key]);
    assert.ok(digits.length >= 2 && keyOf('docs'));
    const docsKey = /^\d$/.test(keyOf('docs')) ? `Alt+${keyOf('docs')}` : keyOf('docs');
    for (const [key, route] of [[digits[0], await page.evaluate(r => navTarget(r), navKeys[digits[0]])], ['a', 'claude'], ['c', 'chat'], [`Alt+${digits[1]}`, await page.evaluate(r => navTarget(r), navKeys[digits[1]])], [docsKey, 'docs']]) {
      await page.keyboard.press(key);
      await page.waitForFunction(route => document.querySelector('#view').dataset.route === route, route);
      await sidebarVisible(false);
    }

    const view = page.locator('#view');
    const search = page.locator('#search');
    const viewTop = (await view.boundingBox()).y;
    assert.equal(viewTop, 0);
    await topbarVisible(false);
    await revealTopbar();
    await sidebarVisible(false);
    assert.equal((await view.boundingBox()).y, viewTop);
    await search.hover();
    await topbarVisible(true);
    await page.mouse.move(600, 150);
    await topbarVisible(false);
    await revealTopbar();
    await page.keyboard.press('Escape');
    await topbarVisible(false);
    await page.mouse.move(600, 150);
    await page.keyboard.press('/');
    await topbarVisible(true);
    assert.equal(await search.evaluate(el => document.activeElement === el), true);
    await search.fill('fixture');
    await page.waitForFunction(() => state.q === 'fixture');
    await search.press('Enter');
    await page.getByRole('heading', { name: '「fixture」の検索結果' }).waitFor();
    await page.locator('#drawerClose').click();
    await page.waitForFunction(() => document.activeElement.id === 'search');
    await page.keyboard.press('Escape');
    await topbarVisible(false);
    assert.equal(await search.inputValue(), '');
    assert.equal(await page.evaluate(() => state.q), '');

    const shortcuts = page.locator('#keysDlg');
    await page.keyboard.press('?');
    await shortcuts.waitFor();
    await page.keyboard.press('Escape');
    await shortcuts.waitFor({ state: 'detached' });
    await page.mouse.move(8, 150);
    await sidebarVisible(true);
    await revealTopbar();   // 上のバーは自動で隠れるので、上端に寄せて出してから押す
    await page.locator('#keysBtn').click();
    await shortcuts.waitFor();
    const shortcutKey = shortcuts.locator('[data-kb="a"]');
    await shortcutKey.hover();
    assert.match(await shortcuts.locator('.kb-cap-t').textContent(), /AI エージェント/);
    assert.notEqual(await shortcutKey.evaluate(el => getComputedStyle(el).cursor), 'help');
    await shortcuts.getByRole('heading', { name: 'ショートカットキー' }).click();
    assert.ok(await shortcuts.isVisible());
    await page.mouse.click(8, 8);
    await shortcuts.waitFor({ state: 'detached' });

    await page.mouse.move(8, 150);
    await sidebarVisible(true);
    await page.locator('#navEditBtn').click();
    const navSettings = page.locator('#navEditDlg');
    await navSettings.waitFor();
    await page.mouse.click(8, 8);
    await navSettings.waitFor({ state: 'detached' });
    await page.mouse.move(600, 150);
    await sidebarVisible(false);

    const hierarchy = page.getByRole('button', { name: '階層', exact: true });
    const recent = page.getByRole('button', { name: '更新順', exact: true });
    const libraries = page.getByRole('navigation', { name: '資料庫' });
    const panel = page.locator('.docs-library-panel');
    const selectLibrary = name => libraries.getByRole('button', { name, exact: true }).click();
    const topDirs = () => panel.locator('.docs-files > .doc-dir > summary .dir-n').allTextContents();
    // Until the folder listing arrives, the tree shows only the common folders (docs, src)
    const allWorkDirs = async () => {
      const expected = ['docs', 'src', 'fixed', 'old-topic', 'その他（直下）'];
      const deadline = Date.now() + 5000;
      let dirs = await topDirs();
      while (dirs.join() !== expected.join() && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        dirs = await topDirs();
      }
      assert.deepEqual(dirs, expected);
    };
    const entries = () => panel.locator('.docs-entry-bar .docs-entry').allInnerTexts();
    const card = panel.filter({ has: page.getByRole('heading', { name: 'Code fixture' }) });
    const workCard = panel.filter({ has: page.getByRole('heading', { name: 'Work fixture' }) });
    const guide = card.getByRole('button', { name: /Fixture guide/ });
    const guides = card.locator('details.doc-dir').filter({ has: page.locator('summary .dir-n', { hasText: /^guides$/ }) });
    const documentTitle = page.locator('.drawer.open .md-body h1');

    await selectLibrary('Code fixture');
    await card.waitFor();
    assert.equal(await panel.count(), 1);
    assert.equal(await hierarchy.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await entries(), ['README']);
    assert.equal(await card.locator('.health, .doc-loose').count(), 0);
    await selectLibrary('Specs fixture');
    const specsCard = panel.filter({ has: page.getByRole('heading', { name: 'Specs fixture' }) });
    assert.equal(await specsCard.getByText('docs/ 配下', { exact: true }).count(), 1);
    assert.equal(await specsCard.locator('.hb.warn, .doc-loose').count(), 0);
    await selectLibrary('Code fixture');
    assert.equal(await guide.count(), 0);
    await guides.locator(':scope > summary').click();
    assert.equal(await guide.count(), 0);
    await card.locator('summary').filter({ hasText: 'reference' }).click();
    await guide.click();
    assert.equal(await documentTitle.textContent(), 'Fixture guide');
    assert.equal(await page.locator('.drawer.open .mdoc-tree, .drawer.open [data-doc-tree]').count(), 0);
    const drawer = page.locator('#drawer');
    // A repaint can cancel an animation, which rejects `finished`; wait until none is running
    await drawer.evaluate(async (el) => {
      for (let running; (running = el.getAnimations().filter((animation) => animation.playState === 'running')).length;) {
        await Promise.allSettled(running.map((animation) => animation.finished));
      }
    });
    const bounds = await drawer.boundingBox();
    await page.mouse.click(bounds.x - 3, bounds.y + bounds.height / 2);
    await page.locator('.drawer.open .mdoc').waitFor({ state: 'hidden' });
    await guide.waitFor();

    const focused = locator => locator.evaluate(el => el === document.activeElement);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await focused(libraries.getByRole('button', { name: 'Code fixture', exact: true })), true);
    await page.keyboard.press('ArrowDown');
    assert.equal(await focused(libraries.getByRole('button', { name: 'Specs fixture', exact: true })), true);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowRight');
    const guidesSummary = guides.locator(':scope > summary');
    const reference = card.locator('summary').filter({ hasText: 'reference' });
    assert.equal(await focused(guidesSummary), true);
    await page.keyboard.press('ArrowRight');
    assert.equal(await focused(guidesSummary), true);
    await page.keyboard.press('ArrowRight');
    assert.equal(await focused(reference), true);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    assert.equal(await focused(guide), true);
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('.drawer.open').count(), 0);
    await page.keyboard.press('End');
    assert.equal(await focused(card.locator('button.doc-row').filter({ hasText: 'demo.ts' })), true);
    await page.keyboard.press('Home');
    assert.equal(await focused(guidesSummary), true);
    await page.keyboard.press('ArrowUp');
    assert.equal(await focused(card.locator('.docs-entry').first()), true);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    assert.equal(await focused(guide), true);
    await page.keyboard.press('Enter');
    await documentTitle.waitFor();
    assert.equal(await documentTitle.textContent(), 'Fixture guide');
    await page.evaluate(() => render(false));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.drawer.open') && document.activeElement.textContent.includes('Fixture guide'));
    await page.keyboard.press('ArrowLeft');
    assert.equal(await focused(reference), true);

    const cardLayout = page.getByRole('button', { name: 'カード一覧', exact: true });
    const sidebarLayout = page.getByRole('button', { name: 'サイドバー', exact: true });
    await cardLayout.click();
    assert.equal(await panel.count(), 4);
    await page.reload();
    await card.waitFor();
    assert.equal(await cardLayout.getAttribute('aria-pressed'), 'true');
    // カードの位置は中身の量で変わる。↓ でカードの見出しへ、Enter でそのカードの中身へ移る
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.matches('[data-docs-card-heading]')), true);
    const codeHeading = card.getByRole('heading', { name: 'Code fixture' });
    await guidesSummary.waitFor();   // カードの中身は後から読み込む
    await codeHeading.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement.matches('.doc-dir > summary') &&
      document.activeElement.querySelector('.dir-n')?.textContent === 'guides');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await focused(guidesSummary), true);
    await page.keyboard.press('ArrowLeft');
    assert.equal(await focused(card.getByRole('heading', { name: 'Code fixture' })), true);
    await sidebarLayout.click();
    assert.equal(await panel.count(), 1);
    await guide.waitFor({ state: 'hidden' });
    await guidesSummary.click();
    await guide.waitFor();

    await selectLibrary('Work fixture');
    await revealTopbar();
    await page.locator('#editBtn').click();
    await workCard.waitFor();
    assert.equal(await libraries.getByRole('button', { name: 'Work fixture' }).getAttribute('aria-current'), 'true');
    await workCard.getByText('フォルダの状態', { exact: true }).click();
    const badges = workCard.locator('.docs-library-health .health');
    assert.deepEqual(await badges.locator('.hb.ok').allTextContents(), ['README', 'STATUS', 'TASKS']);
    assert.deepEqual(await badges.locator('.hb.ng').allTextContents(), ['CHANGELOG', 'CLAUDE', 'AGENTS']);
    await allWorkDirs();
    assert.deepEqual(await entries(), ['README', '状況', 'タスク']);
    assert.equal(await workCard.locator('h3').count(), 0);
    const rootGroup = workCard.locator('summary').filter({ hasText: 'その他（直下）' });
    await rootGroup.click();
    await workCard.locator('.doc-row.loose').filter({ hasText: 'Loose fixture' }).waitFor({ timeout: 5000 });
    await rootGroup.click();
    assert.equal(await workCard.locator('summary').filter({ hasText: 'old-topic' }).locator('.doc-loose').count(), 1);
    assert.equal(await workCard.locator('summary').filter({ hasText: 'fixed' }).locator('.doc-loose').count(), 0);
    assert.match(await badges.locator('.hb.warn').innerText(), /整理 2/);
    await badges.getByRole('button', { name: 'STATUS', exact: true }).click();
    await page.locator('.code-host .monaco-editor').waitFor();
    assert.equal(await page.evaluate(() => CODEV.ed.getValue()), 'summary: Fixture status\n');
    await page.locator('[data-doc-close]').click();
    await page.locator('.drawer.open .mdoc').waitFor({ state: 'hidden' });

    await page.keyboard.press('x');
    assert.equal(await recent.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await topDirs(), []);
    const status = workCard.locator('.docs-entry[data-doc$="/STATUS.yaml"]');
    await status.click();
    await page.locator('.code-host .monaco-editor').waitFor();
    assert.equal(await page.evaluate(() => CODEV.ed.getValue()), 'summary: Fixture status\n');
    await page.locator('[data-doc-close]').click();
    await page.locator('.drawer.open .mdoc').waitFor({ state: 'hidden' });
    const workFiles = workCard.locator('.docs-files .doc-row');
    assert.equal(await workFiles.count(), 6);
    await workCard.getByRole('button', { name: 'もっと見る' }).click();
    // 続きはサーバーから読み込む（資料庫・階層ごとの読み込み）ので、行が増えるのを待つ
    for (let i = 0; i < 50 && await workFiles.count() !== 11; i++) await page.waitForTimeout(100);
    assert.equal(await workFiles.count(), 11);
    await workCard.getByRole('button', { name: 'たたむ', exact: true }).click();
    for (let i = 0; i < 50 && await workFiles.count() !== 6; i++) await page.waitForTimeout(100);
    assert.equal(await workFiles.count(), 6);
    await page.reload();
    await workCard.waitFor();
    assert.equal(await recent.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await topDirs(), []);
    await hierarchy.click();
    await revealTopbar();
    await page.locator('#editBtn').click();
    await workCard.waitFor();
    await page.keyboard.press('/');
    await search.fill('Fixture specification');
    await page.getByRole('button', { name: /Fixture specification/ }).waitFor();
    await search.fill('');
    await workCard.waitFor();
    await page.reload();
    await workCard.waitFor();
    assert.equal(await hierarchy.getAttribute('aria-pressed'), 'true');
    await selectLibrary('Code fixture');
    await guide.waitFor();
    const file = page.locator('button.doc-row').filter({ hasText: 'demo.ts' }).first();
    await file.waitFor();
    await file.click();
    await page.locator('.code-host .monaco-editor').waitFor();
    assert.equal(await page.evaluate(() => CODEV.ed.getModel().getLineCount()), 101);
    assert.equal(await page.locator('[data-code-edit]').count(), 0);
    const findButton = page.locator('.code-tools').getByRole('button', { name: '検索', exact: true });
    await findButton.locator('svg').waitFor();
    assert.equal((await findButton.textContent()).trim(), '');
    await page.waitForFunction(() => CODEV.ed?.getAction('actions.find'), null, { timeout: 90000 });   // Monaco の検索の準備ができてから押す
    await findButton.press('Enter');
    const find = page.locator('.monaco-editor .find-widget .monaco-findInput .input').first();
    await find.fill('hello');
    await page.waitForFunction(() => document.querySelector('.find-widget .matchesCount').textContent.includes('2'));
    await find.press('Escape');
    const jump = page.locator('[data-code-jump] input');
    assert.deepEqual(await jump.evaluate((el) => [el.classList.contains('ds-input'), getComputedStyle(el).appearance]), [true, 'textfield'], '行番号の欄は部品の入力欄（ブラウザの小さな矢印なし）');
    await jump.fill('30');
    await jump.press('Enter');
    assert.equal(await page.evaluate(() => CODEV.ed.getPosition().lineNumber), 30);
    await page.locator('[data-code-opt="wrap"]').click();
    assert.equal(await page.evaluate(() => CODEV.ed.getRawOptions().wordWrap), 'on');
    await page.evaluate(() => {
      CODEV.ed.setSelection(new monaco.Range(30, 1, 32, 1));
      window.copiedForTest = '';
      window.copyText = text => { window.copiedForTest = text; };
    });
    await page.locator('[data-code-read="copy"]').click();
    assert.match(await page.evaluate(() => window.copiedForTest), /^const line30 = .*\nconst line31 = "demo";$/);
    await page.locator('[data-md-copy="raw"]').click();
    assert.match(await page.evaluate(() => window.copiedForTest), /^const greeting = "Hello";[\s\S]*const line100 = "demo";\n$/);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.locator('.mdoc').evaluate(el => el.getBoundingClientRect().right <= innerWidth));
    await page.locator('[data-doc-close]').click();
    await page.locator('.drawer.open .mdoc').waitFor({ state: 'hidden' });
    await sidebarVisible(true);
    await topbarVisible(true);
    const mobileLibrary = page.getByRole('combobox', { name: '資料庫' });
    await mobileLibrary.selectOption({ label: 'Work fixture' });
    await workCard.waitFor();
    await allWorkDirs();
    assert.ok(await panel.evaluate(el => el.getBoundingClientRect().right <= innerWidth));
    await mobileLibrary.selectOption({ label: 'Code fixture' });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await card.locator('.docs-entry').filter({ hasText: 'README' }).click();
    assert.equal(await documentTitle.textContent(), 'Code fixture');
    await page.locator('[data-doc-close]').click();

    await page.goto((process.argv[4] || 'http://127.0.0.1:8976/') + '#/notebook');
    const book = page.locator('.nb-book');
    const chapter = book.locator('.nb-card').filter({ has: page.getByRole('heading', { name: 'Permission basics' }) });
    const pageTitles = ['1. Permission basics', '2. Access paths'];
    await chapter.waitFor();
    assert.deepEqual(await chapter.locator('.nb-card-pages button').allTextContents(), pageTitles);
    await chapter.getByRole('button', { name: pageTitles[1], exact: true }).click();
    // 章のページはレッスンの画面で開く（packs/learning/lesson.js。tests/notebook-lesson.browser.cjs）。ここでは「資料として開く」から資料のビューアを確かめる
    await page.getByRole('button', { name: '資料として開く' }).click();
    await documentTitle.filter({ hasText: /^Access paths$/ }).waitFor();
    const chapterTree = page.locator('.nb-chapter-tree');
    const group = chapterTree.locator('details[open]');
    assert.equal(await group.locator('summary .dir-n').textContent(), 'Permission basics');
    const rows = group.locator(':scope > button.doc-row');
    assert.deepEqual(await rows.locator('.doc-t > span:first-of-type').allTextContents(), pageTitles);
    assert.equal(await rows.nth(1).getAttribute('aria-current'), 'page');
    assert.deepEqual(await rows.evaluateAll(els => els.map(el => getComputedStyle(el).paddingLeft)), ['28px', '28px']);
    await rows.nth(0).click();
    await documentTitle.filter({ hasText: /^Permission basics$/ }).waitFor();
    assert.equal(await rows.nth(0).getAttribute('aria-current'), 'page');
    await page.keyboard.press('ArrowRight');
    await documentTitle.filter({ hasText: /^Access paths$/ }).waitFor();
    await page.getByRole('button', { name: '章・ページ' }).click();
    await chapterTree.waitFor({ state: 'hidden' });
    const visiblePager = page.locator('.nb-pager.top');
    await visiblePager.getByRole('button', { name: pageTitles[0] }).click();
    await documentTitle.filter({ hasText: /^Permission basics$/ }).waitFor();
    await page.getByRole('button', { name: '章・ページ' }).click();
    await chapterTree.getByText('Single page chapter', { exact: true }).click();
    await chapterTree.getByRole('button', { name: '1. Single page chapter' }).click();
    await documentTitle.filter({ hasText: /^Single page chapter$/ }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await chapterTree.getByRole('button', { name: '1. Single page chapter' }).isVisible());
    assert.ok(await chapterTree.evaluate(el => el.getBoundingClientRect().bottom <= document.querySelector('.mdoc-main').getBoundingClientRect().top));
    // Monaco が読み込みの順番しだいで出す内部のエラー（本体のコードとは無関係）は数えない
    assert.deepEqual(errors.filter(message => !/depends on UNKNOWN service /.test(message)), []);
    console.log('PASS: edge bars, shortcuts and dismissal, library selection, fixed common folders, search, sorting and expansion restored, mobile selection, Markdown, Monaco and notebook regression checks');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
