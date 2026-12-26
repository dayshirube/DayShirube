// node tests/slide-proof.browser.cjs <playwright-core> <test Chromium or -> [screenshot dir]
// Slides pack: the numbers of a page are compared with the material, and a click opens the material at those words.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const launchChromium = require("./browser-launch.cjs");

async function availablePort() {
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

(async () => {
  const app = path.resolve(__dirname, ".."), shots = process.argv[4];
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "slide-proof-test-")));
  const ws = path.join(temp, "workspace"), home = path.join(temp, "home");
  let browser, server, log = "";
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, { recursive: true });
    fs.mkdirSync(home);
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ installed_official: ["slide-deck"], enabled: [], catalogs: [] }));
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace("pack_welcome: true", "pack_welcome: false"));
    const docs = path.join(ws, "data/docs/faq"), memo = path.join(docs, "memo.md"), csv = path.join(docs, "cost.csv");
    fs.mkdirSync(docs, { recursive: true });
    const MEMO = `# 問い合わせの現状\n\n${"前置きの段落です。\n\n".repeat(60)}## 件数\n\n月の問い合わせは780件から**1,240件**に増えた。\n\n| 種類 | 件数 |\n|---|---|\n| ログイン | 434件 |\n`;
    fs.writeFileSync(memo, MEMO);
    fs.writeFileSync(csv, "item,yen\nsetup,180000\n");
    fs.writeFileSync(path.join(ws, "data/projects/web.yaml"), "id: web\nprefix: WEB\nname: 窓口\nstatus: active\ncolor: 2\ntasks:\n  - id: WEB-1\n    title: \"回答文を整える\"\n    status: todo\n    log:\n      - {date: 2026-12-01, note: \"回答文は32件そろった\"}\n");
    const store = path.join(ws, "data/pack-store/slide-deck/group-decks"), file = path.join(store, "d1.json");
    fs.mkdirSync(store, { recursive: true });
    const slides = [
      { id: "s1", kind: "bullets", title: "件数", message: "問い合わせは1,240件、1.6倍になった", body: { items: ["ログインは434件", "目標は30分"] }, comments: [], refs: [
        { text: "1,240件", from: memo, quote: "月の問い合わせは780件から1,240件に増えた" }, { text: "1.6倍", calc: "1240 / 780" },
        { text: "434件", from: memo, quote: "| ログイン | 434件 |" }, { text: "30分", note: "試行の目標" }] },
      { id: "s2", kind: "bullets", title: "準備", message: "回答文は32件、費用は19万円", body: { items: ["期間は3か月"] }, comments: [], refs: [
        { text: "32件", from: "WEB-1", quote: "回答文は32件そろった" }, { text: "19万円", from: csv, quote: "setup,180000" }] },
      { id: "s3", kind: "closing", title: "お願い", message: "進めさせてください", body: { items: ["試行の承認"] }, comments: [] }];
    fs.writeFileSync(file, JSON.stringify({ v: 1, index: { title: "提案", status: "draft", count: 3, updated: "2026-12-01T00:00:00Z" },
      deck: { id: "d1", title: "提案", audience: "部長会", goal: "承認", updated: "2026-12-01T00:00:00Z", sources: [docs], slides, qa: [] } }));

    const port = await availablePort(), origin = `http://127.0.0.1:${port}`;
    const pythonLibs = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).trim();
    server = spawn("python3", [path.join(app, "tools/tasks.py"), "serve", String(port)], { cwd: ws, stdio: ["ignore", "ignore", "pipe"],
      env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, BRIDGE_HOME: ws, BRIDGE_AUTORELOAD: "0", PYTHONUTF8: "1", PYTHONUSERBASE: pythonLibs } });
    server.stderr.on("data", chunk => { log = (log + chunk).slice(-3000); });
    for (let i = 0; i < 120 && server.exitCode === null; i++) { try { const r = await fetch(origin + "/packs.js"); await r.text(); if (r.ok) break; } catch {} await delay(150); }

    browser = await launchChromium();
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: "reduce", locale: "ja-JP" });
    context.setDefaultTimeout(10000);
    const page = await context.newPage(), errors = [];
    page.on("pageerror", e => errors.push(e.stack || e.message));
    const shot = async name => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, name + ".png") }); } };
    const root = page.locator("#view .sld-app"), card = root.locator(".sld-proof"), rows = card.locator(".num-ref");
    const openPage = id => root.locator(`.sld-tile[data-id=${id}]`).click();
    // The words marked in the open document, and whether they are in sight.
    const marked = () => page.evaluate(() => {
      const range = [...(CSS.highlights.get("num-origin") || [])][0], box = range?.getBoundingClientRect();
      return range && { text: range.toString().replace(/\s+/g, ""), seen: box.height > 0 && box.top >= 0 && box.bottom <= innerHeight };
    });
    await page.goto(origin + "/#/slide-deck");

    // Page 1: a quote, a formula, a table cell and a goal
    await rows.nth(3).waitFor();
    assert.deepEqual(await card.locator(".num-ref-h .ds-tag").allInnerTexts(), ["確認済み", "計算", "確認済み", "仮定・目標"]);
    assert.equal(await card.locator(".num-ref.bad").count(), 0);
    assert.match(await rows.first().innerText(), /memo\.md ・ 件数/);
    await shot("page");

    // A click opens the material at the words, across emphasis and table cells
    await rows.nth(0).locator("[data-act=origin]").click();
    await page.waitForFunction(() => CSS.highlights.has("num-origin"));
    await delay(400);
    assert.deepEqual(await marked(), { text: "月の問い合わせは780件から1,240件に増えた", seen: true });
    await shot("material");
    await page.keyboard.press("Escape");
    await page.evaluate(() => CSS.highlights.clear());
    await rows.nth(2).locator("[data-act=origin]").click();
    await page.waitForFunction(() => CSS.highlights.has("num-origin"));
    assert.equal((await marked()).text, "ログイン434件");
    await page.keyboard.press("Escape");

    // Page 2: a wrong number, a number without a source, and a task as the source
    await card.locator("[data-act=open][data-id=s2]").click();
    await rows.nth(1).waitFor();
    assert.match(await rows.nth(0).innerText(), /確認済み[\s\S]*回答文を整える（WEB-1）/);
    assert.match(await rows.nth(1).innerText(), /要確認[\s\S]*元の資料の数字と違います/);
    assert.match(await card.locator(".num-loose").first().innerText(), /出どころなし[\s\S]*3か月/);
    await shot("to-check");
    await rows.nth(0).locator("[data-act=origin]").click();
    await page.waitForFunction(() => document.querySelector("#drawer")?.dataset.task === "WEB-1");
    await page.keyboard.press("Escape");

    // The page without numbers names the page to look at
    await openPage("s3");
    await card.getByText("ほかの要確認").waitFor();
    assert.equal(await rows.count(), 0);

    // The AI is asked with the counts
    await page.evaluate(() => { chatOpenNew = (where, text) => { window.asked = text; }; });
    await card.locator("[data-act=prove]").click();
    await page.waitForFunction(() => window.asked);
    assert.match(await page.evaluate(() => window.asked), /要確認 1件と、出どころのない数字 1件/);

    // The material changes later: the page says so
    fs.writeFileSync(memo, MEMO.replace("**1,240件**", "**1,310件**"));
    await page.reload();
    await openPage("s1");
    await rows.first().getByText("元の資料にこの文がありません").waitFor();
    assert.equal(JSON.stringify(JSON.parse(fs.readFileSync(file, "utf8")).deck.slides), JSON.stringify(slides), "looking changes nothing");

    // Narrow and dark: nothing sticks out
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    assert(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await card.scrollIntoViewIfNeeded();
    await shot("narrow-dark");
    assert.deepEqual(errors, []);
    console.log("ok: slide-proof");
  } catch (e) {
    console.error(log);
    throw e;
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
