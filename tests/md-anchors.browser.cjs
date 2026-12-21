// Links to headings (app/js/core/md-anchors.js): chat-like Markdown and the memo editor jump to the heading
// without changing the address (the screens use the hash).
// With the fixture server: node tests/md-anchors.browser.cjs <playwright-core> [chromium|-] [URL]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 900, height: 500 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => typeof mdaFind === 'function' && typeof memoNew === 'function');

  // Slugs: GitHub style, Japanese kept, repeated headings get -1
  assert.deepEqual(await page.evaluate(() => [mdSlug('Next Steps!'), mdSlug('次の一手（案）'), mdSlug('A & B')]), ['next-steps', '次の一手案', 'a--b']);

  // A chat message: two of them, each with the same heading; the link finds the one in its own message
  const filler = Array.from({ length: 30 }, (_, i) => `行 ${i}`).join('\n\n');
  await page.evaluate(({ filler }) => {
    const md = `[下へ](#まとめ) [二つ目](#まとめ-1) [英語](#next-steps) [ない](#nothing)\n\n${filler}\n\n## まとめ\n\n本文\n\n## まとめ\n\n二つ目\n\n## Next Steps\n\n終わり[^1]\n\n[^1]: 注`;
    const wrap = document.createElement('div');
    wrap.id = 'chatLike'; wrap.style.cssText = 'position:fixed;inset:0;overflow:auto;background:#fff;z-index:9999';
    wrap.innerHTML = [1, 2].map((n) => `<div class="chat-msg ai" data-n="${n}"><div class="md-body chat-md">${DOMPurify.sanitize(marked.parse(md))}</div></div>`).join('');
    document.body.append(wrap);
  }, { filler });
  const hash0 = await page.evaluate(() => location.hash);
  const jump = async (n, text) => {
    await page.locator(`#chatLike [data-n="${n}"] a`, { hasText: text }).first().click();
    await page.waitForTimeout(700);
    return page.evaluate(() => {
      const h = [...document.querySelectorAll('#chatLike h2')].find((x) => x.getAnimations().length);
      return h && { msg: h.closest('.chat-msg').dataset.n, text: h.textContent, index: [...h.parentElement.querySelectorAll('h2')].indexOf(h), top: Math.round(h.getBoundingClientRect().top), hash: location.hash };
    });
  };
  let hit = await jump(2, '下へ');
  assert.equal(hit.msg, '2'); assert.equal(hit.text, 'まとめ'); assert.equal(hit.index, 0); assert.equal(hit.hash, hash0);
  assert.ok(hit.top >= -2 && hit.top < 460, `heading scrolled into view (${hit.top})`);   // the last message cannot scroll it to the very top
  await page.evaluate(() => document.querySelectorAll('#chatLike h2').forEach((x) => x.getAnimations().forEach((a) => a.cancel())));
  hit = await jump(1, '二つ目');
  assert.equal(hit.msg, '1'); assert.equal(hit.index, 1);
  await page.evaluate(() => document.querySelectorAll('#chatLike h2').forEach((x) => x.getAnimations().forEach((a) => a.cancel())));
  hit = await jump(1, '英語');
  assert.equal(hit.text, 'Next Steps');
  await page.locator('#chatLike [data-n="1"] a', { hasText: 'ない' }).click();
  assert.match(await page.locator('#toast, .toast').first().textContent(), /nothing/);
  assert.equal(await page.evaluate(() => location.hash), hash0);
  // Footnotes still jump by themselves
  await page.evaluate(() => document.querySelectorAll('.md-fn-hit').forEach((x) => x.classList.remove('md-fn-hit')));
  await page.locator('#chatLike [data-n="1"] .md-fn-ref a').click();
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.querySelector('.md-fn-hit')?.tagName), 'LI');
  await page.evaluate(() => document.querySelector('#chatLike').remove());

  // The memo editor: a plain click on the link jumps to the heading in the same note
  await page.evaluate(() => memoNew());
  await page.waitForFunction(() => MEMO.ed && document.querySelector('.memo-ed .ProseMirror'));
  await page.evaluate(({ filler }) => MEMO.ed.setMarkdown(`[決めたことへ](#決めたこと)\n\n${filler}\n\n## 決めたこと\n\n- A`), { filler });
  await page.locator('.memo-ed .ProseMirror a', { hasText: '決めたことへ' }).click();
  await page.waitForTimeout(300);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.memo-ed .ProseMirror h2')].filter((h) => h.getAnimations().length).map((h) => h.textContent)), ['決めたこと']);
  assert.equal(await page.evaluate(() => location.hash), hash0);

  // Hover a heading: the button appears after its text and copies "[text](#anchor)"; pasted, it jumps back there
  await page.evaluate(() => { window.__copied = []; window.copyText = async (s) => { __copied.push(s); return true; }; });
  await page.evaluate(() => MEMO.ed.setMarkdown('## まとめ\n\nA\n\n## まとめ\n\nB\n\n## Next Steps (案)\n\nC'));
  const heads = page.locator('.memo-ed .ProseMirror h2');
  for (const i of [1, 2]) {
    await heads.nth(i).hover();
    const btn = page.locator('.mda-copy:not([hidden])');
    await btn.waitFor();
    const [hb, bb] = await Promise.all([heads.nth(i).boundingBox(), btn.boundingBox()]);
    assert.ok(Math.abs(hb.y + hb.height / 2 - (bb.y + bb.height / 2)) < 6, 'button sits on the heading line');
    await btn.click();
  }
  assert.deepEqual(await page.evaluate(() => __copied), ['[まとめ](#まとめ-1)', '[Next Steps (案)](#next-steps-案)']);
  await page.mouse.move(5, 5); await page.waitForTimeout(400);
  assert.equal(await page.locator('.mda-copy:not([hidden])').count(), 0);
  await page.evaluate((links) => MEMO.ed.setMarkdown(`${links.join(' ')}\n\n${Array.from({ length: 30 }, (_, i) => `行 ${i}`).join('\n\n')}\n\n## まとめ\n\nA\n\n## まとめ\n\nB\n\n## Next Steps (案)\n\nC`), await page.evaluate(() => __copied));
  for (const [text, n] of [['まとめ', 1], ['Next Steps', 2]]) {
    await page.evaluate(() => scrollTo(0, 0));
    await page.locator('.memo-ed .ProseMirror a', { hasText: text }).click();
    await page.waitForTimeout(150);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.memo-ed .ProseMirror h2')].map((h, i) => h.getAnimations().length ? i : -1).filter((i) => i >= 0)), [n]);
    await page.evaluate(() => document.querySelectorAll('.memo-ed .ProseMirror h2').forEach((h) => h.getAnimations().forEach((a) => a.cancel())));
  }

  assert.deepEqual(errors, []);
  await browser.close();
  console.log('md-anchors: ok');
})().catch((e) => { console.error(e); process.exit(1); });
