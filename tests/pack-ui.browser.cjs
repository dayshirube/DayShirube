// 部品（DSUI。app/pack-ui.js・ui-parts.css）を、枠の中と同じ単独のページと、本体につないだとき（DSUI_HOST）で確かめる。サーバーは要らない。
// 使い方: node tests/pack-ui.browser.cjs <playwright-core> [-|chromium] [http://127.0.0.1:8765]（URL を渡すと本体の画面でも読み込みを確かめる）
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const launchChromium = require('./browser-launch.cjs');

const app = path.join(__dirname, '..', 'app');
const css = fs.readFileSync(path.join(app, 'pack-ui.css'), 'utf8').replace(/@import[^;]+;/, '') + fs.readFileSync(path.join(app, 'ui-parts.css'), 'utf8');
const js = fs.readFileSync(path.join(app, 'pack-ui.js'), 'utf8').replace(/<\/script/gi, '<\\/script');   // ページに直に埋めるため
const page_ = (before = '') => `<!doctype html><html><head><style>${css}</style></head><body><div id="a"></div><div id="b"></div><div id="c"></div><script>${before}</script><script>${js}</script></body></html>`;

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // ---------- 枠の中（本体につながない） ----------
    await page.setContent(page_()); if (errors.length) throw new Error(errors.join("\n"));
    const basics = await page.evaluate(() => ({
      version: DSUI.version, host: DSUI.host, frozen: Object.isFrozen(DSUI),
      t: DSUI.t('{n}件', { n: 3 }), esc: DSUI.esc('<a "x">'),
      add: DSUI.date.addDays('2026-12-31', 1), back: DSUI.date.addDays('2026-03-01', -1),
      parse: DSUI.date.iso(DSUI.date.parse('2026-02-03')), today: DSUI.today() === DSUI.date.today(),
      empty: DSUI.empty({ title: '<b>まだ</b>', body: '本を足す', button: { label: '足す', data: { act: 'add' } } }),
    }));
    assert.equal(basics.version, 1);
    assert.equal(basics.host, 'frame');
    assert.ok(basics.frozen, '約束は書き換えられない');
    assert.equal(basics.t, '3件', '枠の中では {名前} を埋めるだけ');
    assert.equal(basics.esc, '&lt;a &quot;x&quot;&gt;');
    assert.equal(basics.add, '2027-01-01', '文字列の日付は文字列で返す');
    assert.equal(basics.back, '2026-02-28');
    assert.equal(basics.parse, '2026-02-03');
    assert.ok(basics.today);
    assert.match(basics.empty, /&lt;b&gt;まだ/, '空の表示の文字はエスケープする');
    assert.match(basics.empty, /data-act="add"/, 'ボタンの data-* を付ける');

    // 画面に出す日付（ja-JP）: 文字列でも Date でもよい
    const days = await page.evaluate(() => { const d = DSUI.date; return [d.md('2026-12-03'), d.weekday('2026-12-03'), d.mdw(new Date(2026, 11, 3)), d.title('2026-12-03')]; });
    assert.deepEqual(days, ['12/3', '木', '12/3（木）', '12月3日（木）']);

    // Icon buttons: no text, the name in aria-label and the tooltip, and a click always lands on the button itself
    const icons = await page.evaluate(() => {
      const box = document.getElementById('b');
      box.innerHTML = DSUI.iconButton('edit', '<b>直す', { data: { act: 'edit', rowId: '7' }, id: 'one', tip: '詳しい説明' })
        + DSUI.iconButton('eye', '表示', { on: true }) + DSUI.iconButton('trash', '外す', { disabled: true, cls: 'mine', attrs: 'hidden' }) + DSUI.closeButton({ data: { close: '' } });
      const all = [...box.querySelectorAll('button')], r = all[0].getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      const out = { text: box.textContent, names: all.map((b) => b.getAttribute('aria-label')), tips: all.map((b) => b.title), data: { ...all[0].dataset }, id: all[0].id,
        size: [r.width, r.height], svg: all.every((b) => b.querySelector('svg')), hit: hit === all[0], on: all.map((b) => b.getAttribute('aria-pressed')),
        off: all[2].disabled && all[2].classList.contains('mine') && !all[2].getClientRects().length, close: 'close' in all[3].dataset };
      box.innerHTML = ''; return out;
    });
    assert.deepEqual(icons, { text: '', names: ['<b>直す', '表示', '外す', '閉じる'], tips: ['詳しい説明', '表示', '外す', '閉じる'], data: { act: 'edit', rowId: '7' }, id: 'one',
      size: [32, 32], svg: true, hit: true, on: [null, 'true', null, null], off: true, close: true });

    // タブ: 押す・矢印キー・onChange
    await page.evaluate(() => { window.log = []; window.tb = DSUI.tabs(document.getElementById('a'), { items: [{ value: 'all', label: 'すべて', count: 4, icon: 'inbox' }, { value: 'done', label: '完了', icon: 'check' }], onChange: (v) => log.push(['tab', v]) }); });
    await page.click('#a [data-v="done"]');
    assert.equal(await page.getAttribute('#a [data-v="done"]', 'aria-selected'), 'true');
    for (const [key, expected] of [['ArrowRight', 'all'], ['ArrowRight', 'done'], ['ArrowLeft', 'all']]) {
      await page.keyboard.press(key);
      assert.deepEqual(await page.evaluate(() => [document.activeElement.dataset.v, tb.value,
        document.querySelector('#a [aria-selected=true]').dataset.v, document.querySelector('#a [tabindex="0"]').dataset.v]),
        [expected, expected, expected, expected], '左右キーでフォーカスと選択が一緒に移る');
    }
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => log.splice(0)), [['tab', 'done'], ['tab', 'all'], ['tab', 'done'], ['tab', 'all']]);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#a [role=tab]')].map((b) => [b.querySelector('svg') ? b.querySelector('svg').getBoundingClientRect().width : 0, b.textContent])),
      [[15, 'すべて4'], [15, '完了']], 'タブにアイコン（15px）を付けられる');

    // Group switching must survive synchronous .set() calls made during a pack redraw.
    await page.evaluate(() => {
      window.pages = Array.from({length: 7}, (_, value) => ({value, label: 'Page ' + value, count: value === 1 ? 4 : null}));
      window.grouped = DSUI.tabs(document.getElementById('a'), {
        items: pages, groups: [{label: 'Entry', values: [0, 1, 2]}, {label: 'Reports', values: [3, 4, 5, 6]}],
        onChange: v => { log.push(v); grouped.set(v, pages); }
      });
    });
    await page.focus('#a [data-group="0"]');
    for (const [key, value, selector] of [
      ['ArrowDown', 0, '[data-v="0"]'], ['ArrowRight', 1, '[data-v="1"]'],
      ['Escape', 1, '[data-group="0"]'], ['ArrowRight', 3, '[data-group="1"]'],
      ['Tab', 3, '[data-v="3"]'], ['End', 6, '[data-v="6"]'],
      ['Shift+Tab', 6, '[data-group="1"]'], ['Home', 1, '[data-group="0"]']
    ]) {
      await page.keyboard.press(key);
      assert.equal(await page.evaluate(() => grouped.value), value);
      assert.equal(await page.evaluate(s => document.activeElement.matches(s), selector), true, key);
    }
    assert.deepEqual(await page.evaluate(() => log.splice(0)), [1, 3, 6, 1]);
    await page.evaluate(() => grouped.set(6));
    assert.equal(await page.textContent('#a [data-group="0"] small'), '4');
    assert.equal(await page.textContent('#a [aria-selected=true]'), 'Page 6');
    await page.setViewportSize({width: 320, height: 700});
    assert.ok(await page.evaluate(() => document.getElementById('a').scrollWidth <= innerWidth));
    await page.setViewportSize({width: 900, height: 700});
    await page.evaluate(() => grouped.set(7, [...pages, {value: 7, label: 'New'}]));
    assert.equal(await page.locator('#a [role=tab]').count(), 8, 'Do not hide unknown pages');
    await page.evaluate(() => grouped.set(0, pages.slice(0,5)));
    assert.equal(await page.locator('#a [data-group]').count(), 0);

    // 札: 1つ選ぶ（もう一度押すと外れる）と複数
    await page.evaluate(() => {
      window.one = DSUI.chips(document.getElementById('b'), { items: [{ value: 'a', label: 'A', count: 2 }, { value: 'b', label: 'B' }], onChange: (v) => log.push(['one', v]) });
      window.many = DSUI.chips(document.getElementById('c'), { multi: true, values: ['b'], items: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], onChange: (v) => log.push(['many', v]) });
    });
    await page.click('#b [data-v="a"]');
    await page.click('#b [data-v="a"]');
    await page.click('#c [data-v="a"]');
    assert.deepEqual(await page.evaluate(() => log), [['one', 'a'], ['one', null], ['many', ['a', 'b']]]);
    assert.equal(await page.getAttribute('#c [data-v="a"]', 'aria-pressed'), 'true');

    // 入力つきの枠: 必須の確認 → Enter で決定 → 値（数は数に）
    let res = page.evaluate(() => DSUI.dialog({ title: '本を足す', ok: '足す', fields: [
      { name: 'title', label: '書名', required: true }, { name: 'pages', label: 'ページ', type: 'number' }, { name: 'own', label: '持っている', type: 'check' },
      { name: 'kind', label: '種類', type: 'select', options: [{ value: 'paper', label: '紙' }, { value: 'ebook', label: '電子' }], value: 'ebook' }] }));
    await page.waitForSelector('.ds-modal');
    assert.equal(await page.evaluate(() => document.activeElement.name), 'title', '最初の欄に入る');
    await page.click('.ds-modal [data-r="1"]');
    assert.equal(await page.textContent('.ds-error'), '書名を入力してください');
    await page.fill('.ds-modal [name="title"]', '星の本');
    await page.fill('.ds-modal [name="pages"]', '120');
    await page.check('.ds-modal [name="own"]');
    await page.focus('.ds-modal [name="title"]');
    await page.keyboard.press('Enter');
    assert.deepEqual(await res, { title: '星の本', pages: 120, own: true, kind: 'ebook' });
    assert.equal(await page.$('.ds-modal'), null, '閉じたら消える');

    // A two-column correction form must use the shared picker, including in a scrolling dialog.
    res = page.evaluate(() => {
      const options = Array.from({ length: 40 }, (_, i) => ({ value: i, label: 'Account ' + i }));
      return DSUI.dialog({ title: 'Edit entry', fields: [
        { row: [{ name: 'dr', label: 'Debit', type: 'select', options, value: 2 },
          { name: 'cr', label: 'Credit', type: 'select', options, value: 35 }] },
        { name: 'tax', label: 'Tax', type: 'select', required: true, options: [{ value: '', label: 'Choose' }, { value: 'a', label: 'A' }] },
        { name: 'memo', label: 'Memo', type: 'textarea', rows: 20 }],
        onChange(input, el) {
          if (input.name === 'dr') { el.querySelector('[name=cr]').value = '4'; el.querySelector('[name=cr]').disabled = true; }
        } });
    });
    const modal = page.locator('.ds-modal');
    await modal.waitFor();
    const buttons = modal.locator('.ds-pick-btn');
    assert.deepEqual(await buttons.locator('b').allTextContents(), ['Account 2', 'Account 35', 'Choose']);
    assert.equal(await modal.locator('select:visible').count(), 0);
    assert.ok(await buttons.first().evaluate(b => b === document.activeElement));
    await page.keyboard.press('ArrowDown');
    assert.equal(await modal.locator('.open .ds-pick-opt:focus').textContent(), 'Account 2');
    await page.keyboard.press('Tab');
    assert.ok(await buttons.nth(1).evaluate(b => b === document.activeElement));
    await buttons.nth(1).click();
    assert.ok(await modal.locator('.open .ds-pick-menu').evaluate(menu => {
      const panel = menu.closest('[role=dialog]').getBoundingClientRect(), box = menu.getBoundingClientRect();
      return box.right <= panel.right && box.bottom <= panel.bottom && box.left >= panel.left && box.top >= panel.top;
    }));
    await page.keyboard.press('Escape');
    assert.ok(await buttons.nth(1).evaluate(b => b === document.activeElement));
    await buttons.first().click();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    assert.equal(await buttons.nth(1).isDisabled(), true);
    assert.equal(await buttons.nth(1).locator('b').textContent(), 'Account 4');
    await modal.locator('[data-r="1"]').click();
    assert.ok(await buttons.last().evaluate(b => b === document.activeElement));
    await buttons.last().click();
    await modal.getByRole('option', { name: 'A', exact: true }).click();
    await modal.locator('[data-r="1"]').click();
    assert.deepEqual(await res, { dr: '3', cr: '4', tax: 'a', memo: '' });

    // 1つだけ書いてもらう（ask）: 文字を選んだ状態で開き、打ち直して Enter。広い枠・等幅・行数
    res = page.evaluate(() => DSUI.ask({ singleLine: true, title: '番号', label: '番号', value: 'OLD-1' }));
    await page.waitForSelector('.ds-modal');
    assert.deepEqual(await page.evaluate(() => [document.activeElement.selectionStart, document.activeElement.selectionEnd]), [0, 5], '元の文字を選んでおく');
    await page.keyboard.type(' NEW-2 ');
    await page.keyboard.press('Enter');
    assert.equal(await res, 'NEW-2', '前後の空白を除く');
    res = page.evaluate(() => DSUI.dialog({ title: '長い文', wide: true, fields: [{ name: 'a', label: 'A', type: 'textarea', rows: 5, mono: true }] }));
    await page.waitForSelector('.ds-modal.wide');
    const wide = await page.evaluate(() => ({ w: document.querySelector('.ds-modal > div').getBoundingClientRect().width, rows: document.querySelector('.ds-modal textarea').rows,
      mono: getComputedStyle(document.querySelector('.ds-modal textarea')).fontFamily.startsWith('ui-monospace') }));
    assert.deepEqual(wide, { w: 600, rows: 5, mono: true });
    await page.keyboard.press('Enter');
    assert.equal(await page.$$eval('.ds-modal', (x) => x.length), 1, 'textarea の Enter は改行（閉じない）');
    await page.keyboard.press('Meta+Enter');
    assert.deepEqual(await res, { a: '\n' });

    // 横並び・候補・触れない欄・最初に入る欄
    res = page.evaluate(() => DSUI.dialog({ title: '課題', focus: 'title', fields: [
      { name: 'project', label: '大枠', type: 'select', disabled: true, value: 'b', options: [{ value: 'a' }, { value: 'b' }] },
      { name: 'title', label: '件名', required: true },
      { row: [{ name: 'who', label: '担当', suggest: ['田中さん', '鈴木さん'] }, { name: 'due', label: '期限', type: 'date' }] }] }));
    await page.waitForSelector('.ds-modal');
    const form = await page.evaluate(() => ({ focus: document.activeElement.name, row: document.querySelectorAll('.ds-modal .ds-fields .ds-field').length,
      list: [...document.getElementById(document.querySelector('[name="who"]').getAttribute('list')).options].map((o) => o.value),
      disabled: document.querySelector('[name="project"]').disabled }));
    assert.deepEqual(form, { focus: 'title', row: 2, list: ['田中さん', '鈴木さん'], disabled: true });
    await page.click('.ds-modal [data-r="1"]');
    assert.equal(await page.textContent('.ds-error'), '件名を入力してください', '横に並べた欄があっても必須を確かめる');
    await page.fill('.ds-modal [name="title"]', '新しい課題');
    await page.click('.ds-modal [data-r="1"]');
    assert.deepEqual(await res, { project: 'b', title: '新しい課題', who: '', due: '' });
    // Fields of one row start on one line even when only one has a hint; a field left alone on a line fills it.
    const size = page.viewportSize();
    for (const width of [1000, 390]) {
      await page.setViewportSize({ width, height: 844 });
      res = page.evaluate(() => DSUI.dialog({ title: 'Row', fields: [{ row: [{ name: 'a', label: 'A' }, { name: 'b', label: 'B', hint: 'A longer note under the second field' }, { name: 'c', label: 'C', suggest: ['x'] }] },
        { row: [{ name: 'd', label: 'A label that is long enough to take two lines on a phone' }, { name: 'e', label: 'E' }] }] }));
      await page.waitForSelector('.ds-modal [name="c"]');
      const box = await page.evaluate(() => { const r = (e) => { const b = e.getBoundingClientRect(); return { top: Math.round(b.top), right: Math.round(b.right), width: Math.round(b.width) }; };
        return { row: r(document.querySelector('.ds-modal .ds-fields')), a: r(document.querySelector('[name="a"]')), b: r(document.querySelector('[name="b"]')), c: r(document.querySelector('[name="c"]')), d: r(document.querySelector('[name="d"]')), e: r(document.querySelector('[name="e"]')) }; });
      assert.equal(box.a.top, box.b.top, 'a hint does not push the next field down');
      assert.equal(box.d.top, box.e.top, 'a two-line label keeps the inputs level');
      if (width === 390) assert.equal(box.c.width, box.row.width, 'a field alone on its line fills it');
      else assert.ok(box.c.top === box.a.top && box.c.right === box.row.right, 'three fields share a wide line');
      await page.keyboard.press('Escape');
      await res;
    }
    await page.setViewportSize(size);

    // 開き直したときのエラー・左の別の操作（必須を確かめずに値と $more を返す）
    res = page.evaluate(() => DSUI.dialog({ title: '直す', error: '保存できませんでした', more: { label: '消す', danger: true }, fields: [{ name: 'a', label: 'A', required: true }] }));
    await page.waitForSelector('.ds-modal');
    assert.equal(await page.textContent('.ds-error'), '保存できませんでした');
    assert.equal(await page.evaluate(() => document.querySelector('.ds-actions > button').dataset.r), 'more', '別の操作は左端');
    await page.click('.ds-modal [data-r="more"]');
    assert.deepEqual(await res, { a: '', $more: true });

    // Esc でキャンセル・確かめる
    res = page.evaluate(() => DSUI.dialog({ title: 'x', fields: [{ name: 'a', label: 'A' }] }));
    await page.waitForSelector('.ds-modal');
    await page.keyboard.press('Escape');
    assert.equal(await res, null);
    // 開閉できるまとまり（group）・入力の制限（min/max）・保存しながら待つ（onSave）
    res = page.evaluate(() => { window.tries = 0; window.release = null; return DSUI.dialog({ title: '旅', fields: [
      { name: 'days', label: '日数', type: 'number', min: 1, max: 30, value: 40 },
      { group: '詳しく', fields: [{ name: 'memo', label: 'メモ', required: true, maxlength: 10 }] }],
      onSave: (v) => new Promise((ok, ng) => { tries++; window.release = () => tries === 1 ? ng(new Error('保存できませんでした')) : ok({ saved: v.days }); }) }); });
    await page.waitForSelector('.ds-modal details.ds-group:not([open])');
    assert.equal(await page.getAttribute('.ds-modal [name="memo"]', 'maxlength'), '10');
    await page.click('.ds-modal [data-r="1"]');
    assert.equal(await page.textContent('.ds-modal .ds-error'), 'メモを入力してください');
    assert.equal(await page.evaluate(() => [document.querySelector('.ds-modal details').open, document.activeElement.name].join()), 'true,memo', '畳んだ欄が足りなければ開いて入る');
    await page.fill('.ds-modal [name="memo"]', '海');
    await page.click('.ds-modal [data-r="1"]');
    assert.match(await page.textContent('.ds-modal .ds-error'), /^日数: /, '上限を超えたら決定しない');
    await page.fill('.ds-modal [name="days"]', '3');
    await page.click('.ds-modal [data-r="1"]');
    await page.waitForFunction(() => window.release);
    assert.equal(await page.evaluate(() => document.querySelector('.ds-modal [data-r="1"]').disabled), true, '保存中はボタンを止める');
    await page.keyboard.press('Escape');
    assert.ok(await page.$('.ds-modal'), '保存中は Esc で閉じない');
    await page.evaluate(() => { const r = release; window.release = null; r(); });
    await page.waitForSelector('.ds-modal .ds-error:not([hidden])');
    assert.equal(await page.textContent('.ds-modal .ds-error'), '保存できませんでした', '失敗したら開いたままエラーを出す');
    assert.equal(await page.inputValue('.ds-modal [name="memo"]'), '海', '書いた値は残る');
    await page.click('.ds-modal [data-r="1"]');
    await page.waitForFunction(() => window.release);
    await page.evaluate(() => release());
    assert.deepEqual(await res, { saved: 3 }, '成功したら閉じて onSave の戻り値を返す');
    assert.equal(await page.$('.ds-modal'), null);

    // 複数選ぶ（checks）と、確かめてから動かす別の操作（onMore）。失敗したら開いたまま
    res = page.evaluate(() => { window.removed = 0; return DSUI.dialog({ title: '支出', fields: [
      { name: 'split', label: '割る人', type: 'checks', required: true, value: ['田中'], options: [{ value: '田中', label: '田中' }, { value: '佐藤', label: '佐藤' }] }],
      more: { label: '削除', danger: true, confirm: '削除しますか？' }, onMore: async () => { if (++removed === 1) throw new Error('消せませんでした'); } }); });
    await page.waitForSelector('.ds-modal .ds-checks');
    await page.uncheck('.ds-modal [name="split"][value="田中"]');
    await page.click('.ds-modal [data-r="1"]');
    assert.equal(await page.textContent('.ds-modal .ds-error'), '割る人を入力してください', '1つも選ばなければ決定しない');
    await page.check('.ds-modal [name="split"][value="佐藤"]');
    await page.click('.ds-modal [data-r="more"]');
    await page.waitForFunction(() => document.querySelectorAll('.ds-modal').length === 2);
    await page.keyboard.press('Escape');   // 上の確かめる枠だけ閉じる
    await page.waitForFunction(() => document.querySelectorAll('.ds-modal').length === 1);
    assert.equal(await page.evaluate(() => removed), 0, 'キャンセルしたら動かさない');
    await page.click('.ds-modal [data-r="more"]');
    await page.click('.ds-modal:last-of-type [data-r="1"]');
    await page.waitForSelector('.ds-modal .ds-error:not([hidden])');
    assert.equal(await page.textContent('.ds-modal .ds-error'), '消せませんでした');
    await page.click('.ds-modal [data-r="more"]');
    await page.click('.ds-modal:last-of-type [data-r="1"]');
    assert.deepEqual(await res, { split: ['佐藤'], $more: true }, '成功したら閉じて、選んだ値の配列と $more を返す');

    // 数を増減する欄（stepper）: − ＋ で上下限の中を動き、続けて押しても change は1回
    await page.evaluate(() => { document.getElementById('b').innerHTML = DSUI.stepper({ value: 5, min: 1, max: 7, unit: '分前', data: { prefNum: 'x' } });
      window.changes = []; document.getElementById('b').addEventListener('change', (e) => changes.push([e.target.dataset.prefNum, e.target.value])); });
    for (let i = 0; i < 4; i++) await page.click('#b [data-ds-step="1"]');
    assert.equal(await page.inputValue('#b input'), '7', '上限で止まる');
    await page.waitForFunction(() => changes.length === 1);
    assert.deepEqual(await page.evaluate(() => changes), [['x', '7']], '押し終わってから1回だけ change');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#b input')).appearance), 'textfield', 'ブラウザの小さな矢印を出さない');

    res = page.evaluate(() => DSUI.confirm('消しますか？', { ok: '消す', danger: true }));
    await page.waitForSelector('.ds-modal');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.r), '0', '消すときはキャンセルを先に選ぶ');
    await page.click('.ds-modal [data-r="1"]');
    assert.equal(await res, true);

    // 知らせと「元に戻す」
    await page.evaluate(() => { window.undone = 0; DSUI.toast('記録しました', { undo: () => undone++ }); });
    await page.click('.ds-toast button');
    assert.equal(await page.evaluate(() => undone), 1);

    // 部品の見た目が当たっている（下地の :where と本体の色の変数）
    const look = await page.evaluate(() => {
      const on = getComputedStyle(document.querySelector('#c .ds-chip.on')), tab = getComputedStyle(document.querySelector('#a [aria-selected="true"]'));
      return { chipShadow: on.boxShadow, tabRadius: tab.borderRadius, tabShadow: tab.boxShadow, tabFill: tab.backgroundColor, border: getComputedStyle(document.querySelector('#a button')).borderTopWidth };
    });
    assert.match(look.chipShadow, /inset/, '選んだ札は縁取り');
    assert.equal(look.tabRadius, '10px');
    assert.notEqual(look.tabShadow, 'none');
    assert.notEqual(look.tabFill, 'rgba(0, 0, 0, 0)');
    assert.equal(look.border, '0px', 'ボタンの既定の枠を消す');

    // 本体の機能（枠の中）: コピーは自前で一言、AI に頼む・タスク・資料は窓口（DayShirube.call）へ
    await page.setContent(page_(`window.sent = []; window.DayShirube = { call: async (m, a) => { sent.push([m, a]); return m !== 'ui.openTask'; } };`));
    const framed = await page.evaluate(async () => ({ copied: await DSUI.copy('A\tB', '表をコピーしました'), toast: document.querySelector('.ds-toast span').textContent,
      chat: await DSUI.chat('調べて', { title: '調べもの' }), task: await DSUI.openTask('PROJ-1'), doc: await DSUI.openDoc('/x/a.md'), sent }));
    assert.equal(framed.copied, true);
    assert.equal(framed.toast, '表をコピーしました');
    assert.deepEqual(framed.sent, [['chat.draft', { text: '調べて' }], ['ui.openTask', { id: 'PROJ-1' }], ['ui.openReference', { target: '/x/a.md' }]], '枠の中では窓口を通す');
    assert.deepEqual([framed.chat, framed.task, framed.doc], [true, false, true]);
    assert.match(await page.evaluate(() => { delete window.DayShirube; return DSUI.chat('x').catch((e) => e.message); }), /pack-sdk/, '窓口が無いときは読み込みを促す');

    // ---------- 本体につないだとき（DSUI_HOST） ----------
    await page.setContent(page_(`window.calls = []; window.DSUI_HOST = { t: (s, v) => 'EN:' + s.replace(/\\{(\\w+)\\}/g, (k, n) => v[n]), locale: () => 'en-US',
      toast: (s, o) => calls.push(['toast', s, !!o.undo]), confirm: async (s, o) => { calls.push(['confirm', s, o.body]); return true; },
      copy: async (s, m) => { calls.push(['copy', s, m]); return true; }, chat: async (s, o) => { calls.push(['chat', s, o.title]); },
      openTask: (id) => { calls.push(['task', id]); return id === 'PROJ-1'; }, openDoc: async (p) => { calls.push(['doc', p]); return true; } };`));
    const hosted = await page.evaluate(async () => {
      DSUI.toast('saved', { undo: () => {} });
      const ok = await DSUI.confirm('Delete?', { body: 'gone' });
      await DSUI.copy('x', 'copied'); await DSUI.chat('ask'); window.found = [await DSUI.openTask('PROJ-1'), await DSUI.openTask('NONE-9')]; await DSUI.openDoc('/d.md');
      const m = DSUI.month(document.getElementById('a'), { value: '2026-11' });
      return { host: DSUI.host, t: DSUI.t('{n}件', { n: 2 }), ok, calls, label: document.querySelector('#a .ds-pick-btn b').textContent,
        prev: document.querySelector('#a [data-m="-1"]').getAttribute('aria-label'), m: m.value };
    });
    assert.equal(hosted.host, 'app');
    assert.equal(hosted.t, 'EN:2件', '本体の訳を使う');
    assert.deepEqual(hosted.calls, [['toast', 'saved', true], ['confirm', 'Delete?', 'gone'], ['copy', 'x', 'copied'], ['chat', 'ask', 'ask'],
      ['task', 'PROJ-1'], ['task', 'NONE-9'], ['doc', '/d.md']], '知らせ・確かめる・コピー・AI に頼む・開くは本体のものを使う');
    assert.deepEqual(await page.evaluate(() => found), [true, false], 'タスクが無ければ false');
    assert.equal(hosted.ok, true);
    assert.equal(hosted.label, 'November 2026', '月の名前は本体の言語で');
    assert.equal(hosted.prev, 'EN:前の月');
    assert.equal(await page.$('.ds-toast'), null, '本体につないだときは自前の知らせを出さない');

    // ---------- 本体の画面（URL を渡したとき） ----------
    const origin = process.argv[4];
    if (origin) {
      await page.goto(origin + '/#/packs');
      await page.waitForFunction(() => window.DSUI && Array.isArray(D.packs));
      const real = await page.evaluate(async () => ({ host: DSUI.host, css: !!document.querySelector('link[href="ui-parts.css"]'),
        bodyPad: getComputedStyle(document.body).paddingTop, t: DSUI.t('キャンセル') === tr('キャンセル'), noTask: await DSUI.openTask('NONE-404') }));
      assert.equal(real.host, 'app', '本体の画面では本体につなぐ');
      assert.ok(real.css && real.t);
      assert.equal(real.noTask, false, '無いタスクは開かずに false');
      await page.goto(origin + '/#/settings?tab=notify');
      await page.waitForSelector('[data-set-pref-num="notify_minutes"]');
      assert.equal(await page.evaluate(() => !!document.querySelector('[data-set-pref-num="notify_minutes"]').closest('.ds-stepper')), true, '設定の「何分前」は部品の増減する欄');
      const saved = page.waitForRequest((r) => r.url().endsWith('/api/settings') && r.postDataJSON()?.pref === 'notify_minutes');
      const before = Number(await page.inputValue('[data-set-pref-num="notify_minutes"]'));
      await page.click('.ds-stepper [data-ds-step="1"]');
      assert.equal((await saved).postDataJSON().value, before + 1, '＋ で1分増やして保存する');
      await page.waitForFunction((v) => document.querySelector('[data-set-pref-num="notify_minutes"]')?.value === String(v), before + 1);
      if (process.env.SHOT) await page.locator('[data-set-pref-num="notify_minutes"]').evaluate((el) => el.closest('section').scrollIntoView()), await page.screenshot({ path: process.env.SHOT });
      assert.notEqual(real.bodyPad, '20px', '枠のページの余白は本体に当てない');
    }
    assert.deepEqual(errors, []);
    console.log('pack-ui: ok');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
