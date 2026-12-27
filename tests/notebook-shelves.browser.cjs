// node tests/notebook-shelves.browser.cjs <playwright-core> <chromium or -> [screenshot folder]
// The textbook section with 50 sample chapters: cards to read now, shelves, search, filters, the map link, and narrow screens.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const launch = require("./browser-launch.cjs");
const { ownHome } = require("./own-home.cjs");

const core = path.resolve(__dirname, "..");
const shots = process.argv[4] || os.tmpdir();
const AREAS = [["network", "ネットワーク", 20], ["identity", "ID と権限", 8], ["cost", "費用と構成", 7], ["release", "配布と公開", 6], ["security", "セキュリティ", 5], ["data", "データの扱い", 4]];
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

function sample(ws, subject, title, limit) {
  const dir = path.join(ws, "data/learning", subject), ch = path.join(dir, "chapters");
  fs.mkdirSync(ch, { recursive: true });
  const review = {}, areas = []; let n = 0;
  for (const [id, name, count] of AREAS) {
    const topics = [];
    for (let i = 1; i <= count && n < limit; i++) {
      n++; const file = `${String(n).padStart(2, "0")}_${id}-${i}`, rel = `${subject}/chapters/${file}.md`;
      fs.writeFileSync(path.join(ch, `${file}.md`), `# ${name}の基本 その${i}\n\n## ひとことで\n${name}で最初に迷うところを、架空の会社の例でまとめた章です。\n`);
      if (n === 3) { fs.mkdirSync(path.join(ch, file)); fs.writeFileSync(path.join(ch, file, "02_peering.md"), "# ピアリングの料金\n\n本文です。\n"); }
      review[rel] = { next: day(n === 2 || n === 34 ? -2 : 5), history: [{ date: day(-60 + n), result: "new" }], last: day(-60 + n) };
      topics.push({ id: `${id}-${i}`, title: `${name} ${i}`, level: n % 4, chapter: rel });
    }
    areas.push({ id, title: name, topics });
  }
  fs.writeFileSync(path.join(dir, "map.yaml"), JSON.stringify({ subject, title, areas }));
  return review;
}

async function run() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "notebook-shelves-test-"));
  let browser, server;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    const chapters = { ...sample(ws, "big", "見本50", 50), ...sample(ws, "small", "見本4", 4) };
    fs.writeFileSync(path.join(ws, "data/learning/review.yaml"), JSON.stringify({ chapters }));
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ enabled: [], installed_official: ["learning", "documents"] }));
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace(/^  # dir: .*$/m, "  dir: " + path.join(ws, "data/learning")));
    const probe = net.createServer(); probe.listen(0, "127.0.0.1"); await once(probe, "listening");
    const port = probe.address().port; await new Promise((r) => probe.close(r));
    const origin = "http://127.0.0.1:" + port;
    server = spawn("python3", [path.join(core, "tools/tasks.py"), "serve", port], { cwd: ws, env: { ...ownHome(), BRIDGE_HOME: ws }, stdio: "ignore" });
    for (let i = 0; ; i++) {
      if (server.exitCode !== null || i > 100) throw Error("the test server did not start");
      try { const r = await fetch(origin + "/data.js"); await r.arrayBuffer(); if (r.ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: "ja-JP" });
    const errors = [];
    page.on("pageerror", (e) => { if (!/ViewTransition/.test(e.message)) errors.push(e.message); });
    page.setDefaultTimeout(10000);
    await page.goto(origin + "/#/notebook");

    // Four chapters: cards alone
    await page.getByRole("button", { name: "見本4", exact: true }).click();
    assert.equal(await page.locator(".nb-card").count(), 4);
    assert.equal(await page.locator("#nbFind").count(), 0);

    // Fifty chapters: due chapters come first, the latest shelf and the shelves with due chapters are open
    await page.getByRole("button", { name: "見本50", exact: true }).click();
    const find = page.locator("#nbFind"), row = page.locator(".nb-row"), shelf = page.locator(".nb-shelf");
    await find.waitFor();
    assert.equal(await page.locator(".nb-now .nb-card").count(), 2);
    assert.equal(await shelf.count(), 6);
    assert.deepEqual(await page.locator(".nb-shelf.open .nb-shelf-n").allTextContents(), ["ネットワーク", "費用と構成", "データの扱い"]);
    const height = await page.locator(".nb-book").evaluate((el) => el.getBoundingClientRect().height);
    console.log("book height with 50 chapters:", Math.round(height));
    assert.ok(height < 1000, `the textbook section fits in one screen (${height})`);
    await page.screenshot({ path: path.join(shots, "shelves-top.png"), animations: "disabled" });
    await page.locator(".nb-book").screenshot({ path: path.join(shots, "shelves-pc.png"), animations: "disabled" });

    // Content starts at the top of both cards
    const tops = await page.locator(".nb-now .nb-card").evaluateAll((els) => els.map((el) => Math.round(el.querySelector(".nb-card-meta").getBoundingClientRect().top - el.getBoundingClientRect().top)));
    assert.equal(tops[0], tops[1]);

    // A shelf opened for its due chapter shows only that one. Opened by hand, it shows six rows, then everything; the fold survives a reload
    const network = shelf.filter({ has: page.locator('[data-nb-shelf="ネットワーク"]') });
    assert.equal(await network.locator(".nb-row").count(), 1);
    await network.getByRole("button", { name: "ほか 19章" }).waitFor();
    for (let i = 0; i < 2; i++) await page.locator('[data-nb-shelf="ネットワーク"]').click();
    assert.equal(await network.locator(".nb-row").count(), 6);
    assert.equal(await network.locator(".nb-row-main b").first().textContent(), "ネットワークの基本 その2", "an old chapter leads its shelf once it is due");
    await network.getByRole("button", { name: "ほか 14章" }).click();
    assert.equal(await network.locator(".nb-row").count(), 20);
    await page.locator('[data-nb-shelf="ネットワーク"]').click();
    await page.locator('[data-nb-shelf="ID と権限"]').click();
    await page.reload(); await find.waitFor();
    assert.deepEqual(await page.locator(".nb-shelf.open .nb-shelf-n").allTextContents(), ["ID と権限", "費用と構成", "データの扱い"]);

    // Search: focus stays, page titles count, Escape clears
    await find.pressSequentially("ピアリング");
    assert.equal(await row.count(), 1);
    assert.equal(await find.evaluate((el) => el === document.activeElement), true);
    await page.locator(".nb-row-hits button", { hasText: "ピアリングの料金" }).waitFor();
    await page.locator(".nb-row-fold").click();
    await page.locator(".nb-row-more .nb-card-pages button").nth(1).waitFor();
    assert.equal(await page.locator(".nb-row-fold").evaluate((el) => el === document.activeElement), true);
    assert.equal(await page.locator("#tooltip.show").count(), 0, "no tooltip over the summary");
    await page.locator(".nb-book").screenshot({ path: path.join(shots, "shelves-search.png"), animations: "disabled" });
    await find.press("Escape");
    assert.equal(await find.inputValue(), "");
    await find.fill("どこにもない");
    await page.getByText("0章が見つかりました").waitFor();
    await page.getByRole("button", { name: "絞り込みを外す" }).click();
    assert.equal(await shelf.count(), 6);

    // Filters and the map
    await page.locator('[data-nb-filter="due"]').click();
    assert.equal(await row.count(), 2);
    await page.locator('[data-nb-filter="all"]').click();
    const area = page.locator('.nb-map [data-nb-area="セキュリティ"]');
    await area.click();
    assert.equal(await row.count(), 5); assert.equal(await area.getAttribute("aria-pressed"), "true");
    await page.screenshot({ path: path.join(shots, "shelves-area.png"), animations: "disabled" });
    await area.click(); assert.equal(await shelf.count(), 6);

    // Dark and narrow
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await page.locator(".nb-book").screenshot({ path: path.join(shots, "shelves-dark.png"), animations: "disabled" });
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".nb-book").screenshot({ path: path.join(shots, "shelves-narrow.png"), animations: "disabled" });
    const over = await page.locator(".nb-book").evaluate((el) => [...el.querySelectorAll("*")].filter((x) => x.getBoundingClientRect().right > innerWidth + 1).map((x) => x.className));
    assert.deepEqual(over, []);

    // A row opens its chapter
    await find.fill("データの扱いの基本 その4");
    await page.locator(".nb-row-main").click();
    await page.locator(".nbl-foot").waitFor();
    assert.deepEqual(errors, []);
    console.log("PASS: notebook shelves");
  } finally {
    await browser?.close().catch(() => {});
    if (server && server.exitCode === null) { server.kill(); await once(server, "exit"); }
    fs.rmSync(ws, { recursive: true, force: true });
  }
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
