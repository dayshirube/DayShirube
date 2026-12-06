// Usage: node tests/mobile-docs-tab.browser.cjs <playwright-core module> [chromium executable or -] [url]
// スマホの画面の資料タブ（一覧・フォルダの絞り込み・タイトルと本文の検索・押すとシートで読む。一覧は新しいものだけ取り、古い資料は検索で出す）
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium(['--single-process', '--disable-gpu', '--disable-crashpad', '--disable-breakpad']);
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8765';
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => { localStorage.setItem('m-tab', 'today'); localStorage.removeItem('m-doc-lib'); });
    const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
    await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = { ui: { language: "ja" }, projects: [] };' }));
    await page.route('**/api/data', route => route.fulfill(json({ data: { ui: { language: 'ja' }, projects: [] } })));
    await page.route('**/api/chat**', route => route.fulfill(json({ agents: [], sessions: [], running: [] })));
    const docs = [
      { root: 'ws', library: '/w', path: '/w/docs/old.md', rel: 'docs/old.md', title: '古い手順', mtime: '2026-10-01', ts: 1 },
      { root: 'ws', library: '/w', path: '/w/docs/new.md', rel: 'docs/new.md', title: '新しい設計', mtime: '2026-11-29', ts: 3 },
      { root: 'proj', library: '/p', path: '/p/plan.md', rel: 'plan.md', title: '計画', mtime: '2026-11-20', ts: 2 },
    ];
    const askedDocs = [];
    await page.route('**/api/docs?**', route => { askedDocs.push(route.request().url()); return route.fulfill(json({ rev: 'r1', total: 120, docs, libraries: [{ id: '/w', name: 'ワークスペース' }, { id: '/p', name: '案件' }] })); });
    const askedSearch = [];
    const archived = { root: 'ws', library: '/w', path: '/w/archive/2019.md', rel: 'archive/2019.md', title: '昔の予算', mtime: '2019-04-01', ts: 0 };
    await page.route('**/api/docs/search?**', route => { askedSearch.push(route.request().url()); return route.fulfill(json({ hits: [{ path: archived.path, n: 0, snip: '', doc: archived }, { path: '/w/docs/old.md', n: 1, snip: '…本文に予算がある…', doc: docs[0] }] })); });
    await page.route('**/api/md?**', route => route.fulfill(json({ text: '# 新しい設計', kind: 'md', mtime: '2026-11-29 10:00' })));

    await page.goto(`${origin}/m.html`);
    await page.locator('.m-tabs [data-tab="docs"]').click();
    const list = page.locator('#m-doc-list');
    await list.locator('.m-doc-row').first().waitFor();
    // 新しい順
    assert.deepEqual(await list.locator('.m-doc-row b').allTextContents(), ['新しい設計', '計画', '古い手順']);
    assert.match(await list.locator('.m-doc-note').textContent(), /120/);   // 全体の件数と、古い資料は検索での案内
    // フォルダで絞る
    const chip = page.locator('[data-mdoc-libs]');
    assert.equal(await chip.locator('b').textContent(), 'すべて');
    await chip.click();
    await page.locator('.m-opt[data-mdoc-lib="/p"]').click();
    await page.locator('.m-sheet-bg').waitFor({ state: 'detached' });
    assert.deepEqual(await list.locator('.m-doc-row b').allTextContents(), ['計画']);
    assert.equal(await chip.locator('b').textContent(), '案件');
    await chip.click();
    assert.equal(await page.locator('.m-opt.on b').textContent(), '案件');
    await page.locator('.m-opt[data-mdoc-lib=""]').click();
    await page.locator('.m-sheet-bg').waitFor({ state: 'detached' });
    // タイトルで探す・本文で当たったものも出す
    await page.fill('#m-doc-q', '設計');
    assert.deepEqual(await list.locator('.m-doc-row b').allTextContents(), ['新しい設計']);
    await page.fill('#m-doc-q', '予算');
    await list.locator('.m-doc-snip').waitFor();
    assert.deepEqual(await list.locator('.m-doc-row b').allTextContents(), ['古い手順', '昔の予算']);   // 一覧に無い古い資料も
    await page.fill('#m-doc-q', '');
    // 押すとシートで読む
    await list.locator('.m-doc-row', { hasText: '新しい設計' }).click();
    await page.locator('.m-sheet.m-doc .m-doc-md h1').waitFor();
    assert.ok(askedDocs.length >= 1);
    assert.ok(askedDocs.every(u => /[?&]limit=\d+/.test(u) && !/fresh=/.test(u)), askedDocs.join(' '));
    assert.ok(askedSearch.every(u => /[?&]meta=1/.test(u)));
    assert.deepEqual(errors, []);
    console.log('Mobile docs tab lists, filters, searches and opens documents.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
