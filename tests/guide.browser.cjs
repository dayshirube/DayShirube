// node tests/guide.browser.cjs <playwright-core> - <hello のフォルダ（packs リポジトリの packs/hello）> [画像の保存先]
// 使い方（#/guide）: 章の切り替え・画面の中のリンク・「パックを作る」（hello パック）が切り替えの中に入り、サイドバーに単独で出ないこと
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const launch = require("./browser-launch.cjs");
const { ownHome } = require("./own-home.cjs");

const core = path.resolve(__dirname, "..");
const pack = path.resolve(process.argv[4]);
const shots = process.argv[5];

async function run() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "guide-test-"));
  let server, browser;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    fs.cpSync(pack, path.join(ws, "packs/hello"), { recursive: true });
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ enabled: ["hello"], installed_official: [] }));
    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise((done) => probe.close(done));
    const origin = "http://127.0.0.1:" + port;
    server = spawn("python3", [path.join(core, "tools/tasks.py"), "serve", String(port)], { cwd: ws, env: { ...ownHome(), BRIDGE_HOME: ws }, stdio: "ignore" });
    for (let attempts = 0; ; attempts++) {
      try { const res = await fetch(origin + "/data.js"); await res.arrayBuffer(); if (res.ok) break; } catch {}
      if (attempts === 80 || server.exitCode !== null) throw Error("試験サーバーが起動しませんでした");
      await new Promise((done) => setTimeout(done, 100));
    }
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1568, height: 940 }, locale: "ja-JP", timezoneId: "Asia/Tokyo", reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(8000);

    await page.goto(origin + "/#/guide");
    const body = page.locator("[data-guide-body] h1");
    await body.filter({ hasText: "はじめに" }).waitFor();
    assert.equal(await page.locator(".guide-nav a").count(), 6);
    // サイドバー: 使い方はあり、hello は単独の項目にならない
    assert.equal(await page.locator('#nav a[data-route="guide"]').count(), 1);
    assert.equal(await page.locator('#nav a[data-route="hello"]').count(), 0);
    // 上の切り替え: 使い方 ／ パックを作る
    const seg = page.locator(".sub-seg a");
    assert.deepEqual(await seg.allInnerTexts(), ["使い方", "パックを作る"]);
    const view = await page.locator("#view").boundingBox();
    const chapters = await page.locator(".guide-nav").boundingBox();
    const article = await page.locator(".guide-body").boundingBox();
    const tabs = await seg.first().boundingBox();
    assert.ok(article.x > chapters.x + chapters.width, "広い幅では章一覧と本文が横に並ぶ");
    const guideCenter = (chapters.x + article.x + article.width) / 2;
    assert.ok(Math.abs(guideCenter - (view.x + view.width / 2)) <= 2, "章一覧と本文が表示領域の中央に並ぶ");
    assert.ok(Math.abs(tabs.x - chapters.x) <= 3, "切り替えと章一覧の左端がそろう");
    // Photos load (app/guide/ja/images/). Found by file name: other photos may come before it
    const figure = page.locator(".guide-shot", { has: page.locator('img[src*="start-intro.png"]') });
    const shot = figure.locator("img");
    await shot.scrollIntoViewIfNeeded();
    await page.waitForFunction((im) => im.complete && im.naturalWidth > 0, await shot.elementHandle());
    assert.match(await figure.locator("figcaption").innerText(), /セットアップを始める/);
    if (shots) await page.screenshot({ path: path.join(shots, "guide-start.png") });

    // 章を切り替える・「次へ」で進む
    await page.locator('[data-guide-chapter="ai"]').click();
    await body.filter({ hasText: "AI に頼む" }).waitFor();
    assert.match(page.url(), /#\/guide\?c=ai$/);
    await page.locator(".guide-next").click();
    await body.filter({ hasText: "スマホ" }).waitFor();
    // 画面の中のリンクは、その画面へ移る
    await page.locator('[data-guide-chapter="screens"]').click();
    await body.filter({ hasText: "画面" }).waitFor();
    if (shots) await page.screenshot({ path: path.join(shots, "guide-screens.png") });
    await page.locator("[data-guide-all]").click();   // sections start folded
    await page.locator('[data-guide-body] .guide-sec a[href="#/memo"]').first().click();
    await page.waitForFunction(() => location.hash === "#/memo");

    // パックを作る: hello の枠が開き、切り替えは使い方の中のまま
    await page.goto(origin + "/#/guide?c=packs");
    await body.filter({ hasText: "パック" }).waitFor();
    await page.locator(".sub-seg a", { hasText: "パックを作る" }).click();
    await page.locator('iframe[data-pack-frame="hello"]').waitFor();
    assert.equal(await page.locator(".pk-sub-head .sub-seg a.on").innerText(), "パックを作る");
    assert.equal(await page.locator('#nav a[data-route="guide"]').getAttribute("class"), "active");
    await page.frameLocator('iframe[data-pack-frame="hello"]').locator(".hl-flow li").first().waitFor();
    if (shots) await page.screenshot({ path: path.join(shots, "guide-hello.png") });
    await page.locator(".pk-sub-head .sub-seg a", { hasText: "使い方" }).click();
    await page.locator("[data-guide-body]").waitFor();

    // スマホの幅: 章が上に並ぶ
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + "/#/guide?c=help");
    await body.filter({ hasText: "困ったとき" }).waitFor();
    const navBox = await page.locator(".guide-nav").boundingBox(), bodyBox = await page.locator(".guide-body").boundingBox();
    assert.ok(navBox.y + navBox.height <= bodyBox.y + 1, "狭い幅では章の一覧が本文の上に並ぶ");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "狭い幅で横にはみ出さない");
    if (shots) await page.screenshot({ path: path.join(shots, "guide-mobile.png"), fullPage: false });

    assert.deepEqual(errors, []);
    console.log("ok guide");
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(ws, { recursive: true, force: true });
  }
}
run().catch((e) => { console.error(e); process.exit(1); });
