// node tests/doc-proof.browser.cjs <playwright-core> <test Chromium or -> [screenshot dir]
// A document tells where its numbers come from: a click opens the material (Markdown, Excel) at the words. Its Word file has a cover, contents and page numbers.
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
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "doc-proof-test-")));
  const ws = path.join(temp, "workspace"), home = path.join(temp, "home");
  let browser, server, log = "";
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, { recursive: true });
    fs.mkdirSync(home);
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace("pack_welcome: true", "pack_welcome: false"));
    const docs = path.join(ws, "data/docs/faq"), memo = path.join(docs, "memo.md"), sheet = path.join(docs, "cost.xlsx"), file = path.join(docs, "proposal.md");
    fs.mkdirSync(docs, { recursive: true });
    fs.writeFileSync(memo, `# 問い合わせの現状\n\n${"前置きの段落です。\n\n".repeat(60)}## 件数\n\n問い合わせは**1,240件**。2年前は780件。\n`);
    execFileSync("python3", [path.join(__dirname, "make_xlsx.py"), sheet, JSON.stringify({ 見積もり: [["項目", null, "金額"], ...Array.from({ length: 60 }, (_, i) => [`予備${i}`, null, 1]), ["設定", null, 180000], ["教育", null, 90000]] })]);
    const FACTS = `
<!-- doc
cover: {label: 提案書, subtitle: 3か月の試行と費用のお願い, to: 部長会, by: サポート課, date: 2026年12月18日}
sources: [memo.md, cost.xlsx]
refs:
  - {text: "1,240件", from: memo.md, quote: "問い合わせは1,240件。2年前は780件"}
  - {text: "1.6倍", calc: "1240 / 780"}
  - {table: 費用の内訳, from: cost.xlsx}
  - {text: "180,000円", from: cost.xlsx, quote: "設定 180000"}
  - {text: "270,000円", calc: "180000 + 90000"}
  - {text: "3か月", note: 試行の期間}
  - {text: "月20日", note: 使う日数の仮定}
-->
`;
    const TEXT = `# 質問窓口の試行のお願い

問い合わせは**1,240件**、2年前の1.6倍になった。[件数の記録](memo.md)。

> [!IMPORTANT]
> 3か月の試行を承認してください。
> - 費用は270,000円
> - 12月20日から、月20日使う

## 費用の内訳

| 項目 | 金額 | 備考 |
|---|---|---|
| 設定 | 180,000円 | 初回だけ |
| 教育 | 90,000円 | 2回 |
| 合計 | 270,000円 | |

## 進め方

### 準備

1. 回答文をそろえる
2. 窓口を開く
${FACTS}`;
    fs.writeFileSync(file, TEXT);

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
    const body = page.locator("#drawer .md-body"), panel = page.locator("#drawer .doc-origin"), nums = body.locator(".doc-num");
    const open = async name => { await page.evaluate(p => openDoc(p), name); };
    // The words marked in the open document, and whether they are in sight.
    const marked = async () => {
      await page.waitForFunction(() => CSS.highlights.has("num-origin"));
      await delay(300);
      const got = await page.evaluate(() => {
        const range = [...CSS.highlights.get("num-origin")][0], box = range.getBoundingClientRect();
        CSS.highlights.clear();
        return { text: range.toString().replace(/\s+/g, ""), seen: box.height > 0 && box.top >= 0 && box.bottom <= innerHeight };
      });
      return got;
    };
    await page.goto(origin + "/#/docs");
    await page.waitForFunction(() => typeof openDoc === "function");

    // One line tells that all numbers agree; the comment itself is never shown
    await open(file);
    await panel.waitFor();
    assert.match(await panel.locator("summary").innerText(), /数字の出どころ\s*7件 すべて確認済み/);
    assert(!(await body.innerText()).includes("sources"));
    assert.deepEqual(await nums.allInnerTexts(), ["1,240件", "1.6倍", "3か月", "270,000円", "月20日", "180,000円", "270,000円"]);
    await shot("document");

    // A number opens its material at the words, and Back returns to the document
    await nums.nth(0).click();
    assert.deepEqual(await marked(), { text: "1,240件。2年前は780件".replace(/^/, "問い合わせは"), seen: true });
    await shot("material");
    await page.locator("#drawer [data-doc-back]").click();
    await panel.waitFor();

    // A cell of an Excel file, far down the sheet
    await nums.nth(5).focus();
    await page.keyboard.press("Enter");
    assert.deepEqual(await marked(), { text: "設定180000", seen: true });
    assert.equal(await page.locator("#drawer .sheet-view h3").innerText(), "見積もり");
    await shot("sheet");

    // A workbook made by the AI: inputs, formulas, and what a result is made of
    const estimate = path.join(docs, "estimate.xlsx"), grid = page.locator("#drawer .sheet-view"), bar = grid.locator(".sheet-bar");
    execFileSync("python3", [path.join(app, "tools/tasks.py"), "sheet", "make", "-", estimate], { input: `
sheets:
  - name: 見積もり
    blocks:
      - inputs:
          - {name: 件数, value: 1240, unit: 件, from: memo.md, quote: "問い合わせは1,240件"}
          - {name: 上限, value: 200000, unit: 円, note: 仮定}
      - table: 費用
        columns: [項目, {name: 単価, unit: 円}, 数量, {name: 金額, unit: 円, formula: "=[単価]*[数量]"}]
        rows: [[教育, 90000, =件数]]
        total: {金額: sum}
        from: cost.xlsx
  - name: 判定
    blocks: [{checks: [{name: 上限に収まる, formula: "=費用[合計,金額]<=上限"}]}]
`, env: { ...process.env, BRIDGE_HOME: ws, PYTHONUTF8: "1" } });
    await page.evaluate(p => openDoc(p), estimate);
    await grid.locator("table").first().waitFor();
    assert.match(await page.locator("#drawer .doc-origin summary").innerText(), /3件 すべて確認済み/);
    assert.deepEqual(await grid.locator("td.k-i").allInnerTexts(), ["1,240件", "200,000円", "90,000円"]);
    assert.deepEqual(await grid.locator("td.k-f").allInnerTexts(), ["1,240", "111,600,000円", "111,600,000円", "要確認"]);
    assert.deepEqual(await grid.locator("td.k-h.n").allInnerTexts(), ["値", "単価", "数量", "金額"]);   // headings stand over their numbers
    assert.equal(await grid.locator("td.warn").innerText(), "要確認");
    await grid.locator("td.warn").click();
    assert.match(await bar.innerText(), /B2\s*上限に収まる 要確認\s*=IF\(見積もり!D8<=上限,"OK","要確認"\)\s*合計・金額\s*111,600,000円\s*上限\s*200,000円/);
    assert.deepEqual(await grid.locator("td.used").allInnerTexts(), ["200,000円", "111,600,000円"]);
    await shot("sheet-formula");
    await bar.locator(".sheet-chip").first().click();   // on to the total, and what that is made of
    assert.match(await bar.innerText(), /D8\s*合計・金額 111,600,000円\s*=SUM\(D7:D7\)/);
    assert(await grid.locator("td.on").evaluate((el, top) => el.getBoundingClientRect().bottom <= top, (await bar.boundingBox()).y));
    await page.locator("#drawer [data-doc-back]").click();
    await grid.waitFor();

    // A document that follows the workbook: the change is told, one press writes the numbers again, and Undo brings them back
    const linked = path.join(docs, "linked.md"), LINKED = `# 件数は1,240件

教育の費用は11,160万円。上限は20万円。

<!-- doc
refs:
  - {text: "1,240件", from: estimate.xlsx, cell: 件数}
  - {text: "11,160万円", from: estimate.xlsx, cell: "費用[合計,金額]"}
  - {text: "20万円", from: estimate.xlsx, cell: 上限}
-->
`;
    fs.writeFileSync(linked, LINKED);
    execFileSync("python3", [path.join(app, "tools/tasks.py"), "sheet", "set", estimate, "件数=2"], { env: { ...process.env, BRIDGE_HOME: ws, PYTHONUTF8: "1" } });
    await page.evaluate(p => openDoc(p), estimate);
    const follower = page.locator("#drawer .sheet-docs button");
    assert.match(await follower.innerText(), /^\s*linked\s*要確認 2件\s*$/);
    await follower.click();
    await panel.waitFor();
    assert.match(await panel.innerText(), /1,240件[\s\S]*Excel の数字が変わりました（1,240件 → 2件）/);
    await shot("moved");
    await panel.locator("[data-origin-sync]").click();
    await page.locator("#drawer .num-synced").waitFor();
    assert.match(await body.innerText(), /件数は2件\s+教育の費用は18万円。上限は20万円。/);
    assert.match(await panel.locator("summary").innerText(), /3件 すべて確認済み/);
    assert.deepEqual(await page.evaluate(() => [...CSS.highlights.get("num-origin")].map(String)), ["2件", "18万円"]);
    assert.match(fs.readFileSync(linked, "utf8"), /text: "18万円", from/);
    await shot("synced");
    await page.locator("#toast .toast-act").click();
    await panel.locator("[data-origin-sync]").waitFor();
    assert.equal(fs.readFileSync(linked, "utf8"), LINKED);
    await nums.nth(1).click();   // the number opens its cell
    assert.equal(await grid.locator("td.on").innerText(), "180,000円");

    await open(file);
    await panel.waitFor();

    // A formula has no file: its line in the list is shown
    await nums.nth(1).click();
    assert(await panel.evaluate(el => el.open));
    assert.match(await panel.locator(".num-ref.flash").innerText(), /1\.6倍[\s\S]*1240 \/ 780/);
    await shot("list");

    // Word: cover, linked contents, page numbers, and the look of the table
    const word = await page.evaluate(async () => {
      const r = await docWordSave(false), zip = await (await officeScript("vendor/jszip.min.js")).loadAsync(await officeBuffer(r.path));
      const read = async re => (await Promise.all(Object.keys(zip.files).filter(n => re.test(n)).map(n => zip.file(n).async("string")))).join("\n");
      return { ...r, main: await read(/^word\/document\.xml$/), foot: await read(/^word\/footer/), head: await read(/^word\/header/) };
    });
    assert.equal(word.path, path.join(docs, "proposal.docx"));
    assert.equal((word.main.match(/<w:sectPr/g) || []).length, 2);
    const text = word.main.replace(/<w:instrText[^>]*>[^<]*<\/w:instrText>/g, "").replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "");
    assert.equal(text.split("質問窓口の試行のお願い").length - 1, 1, "the title is on the cover only");
    for (const x of ["提案書", "部長会", "サポート課", "3か月の試行と費用のお願い", "重要"]) assert(text.includes(x), x);
    assert(!/sources|refs/.test(text), "what only the app reads stays out");
    assert.match(word.main, /TOC \\h \\o (?:"|&quot;)1-2/);
    assert(!/w:dirty="(?:true|1)"/.test(word.main), "Word asks nothing when it opens the file");
    assert.equal(text.split("費用の内訳").length - 1, 2, "in the contents and in the text");
    assert.match(word.main, /<w:pStyle w:val="Heading1"\/>[\s\S]*?費用の内訳/);
    assert.match(word.main, /w:jc w:val="(?:right|end)"[\s\S]{0,400}180,000円/);
    assert.match(word.main, /<w:cantSplit/);
    assert.match(word.foot, /PAGE[\s\S]*SECTIONPAGES/);
    assert.match(word.head, /質問窓口の試行のお願い/);
    await open(word.path);
    await page.waitForFunction(() => document.querySelector("#drawer .office-view")?.shadowRoot?.querySelector("section.docx"));
    await delay(300);
    await shot("word");

    // The number in the text was changed by hand, and one has no origin
    fs.writeFileSync(file, TEXT.replace("**1,240件**", "**1,420件**").replace("窓口を開く", "窓口を4.5時間開く"));
    await page.reload();
    await open(file);
    await panel.waitFor();
    assert.match(await panel.locator("summary").innerText(), /要確認 1件・出どころなし 2件/);
    await panel.locator("summary").click();
    assert.match(await panel.locator(".num-ref.bad").innerText(), /1,240件[\s\S]*本文の数字が変わりました/);
    await panel.locator("[data-origin-find]").last().click();
    assert.deepEqual(await marked(), { text: "4.5時間", seen: true });
    await page.evaluate(() => { chatOpenNew = (where, text) => { window.asked = text; }; });
    await panel.locator("[data-origin-ask]").click();
    await page.waitForFunction(() => window.asked);
    assert.match(await page.evaluate(() => window.asked), /proposal\.md」[\s\S]*要確認 1件と、出どころのない数字 2件/);

    // The comment cannot be read; a document without it stays as it was
    fs.writeFileSync(file, TEXT.replace("refs:", "refs: {"));
    await page.reload();
    await open(file);
    await panel.getByText("文書の情報を読めません").waitFor({ state: "attached" });
    fs.writeFileSync(file, TEXT.slice(0, -FACTS.length));
    await page.reload();
    await open(file);
    await body.getByText("回答文をそろえる").waitFor();
    await delay(400);
    assert.equal(await panel.count() + await nums.count(), 0);

    // tasks.py doc word: the same file without a person at the screen, with its diagram
    const auto = path.join(docs, "auto.md");
    fs.writeFileSync(auto, "# 流れ\n\n```mermaid\nflowchart LR\n  A[問い合わせ] -->|はい| B[回答]\n```\n");
    await page.goto(`${origin}/?shot=${encodeURIComponent(auto)}&word=1#/docs`);
    const info = JSON.parse(await page.locator("meta[name=doc-shot]").getAttribute("content"));
    assert.deepEqual([info.word?.path, info.problems], [path.join(docs, "auto.docx"), []]);
    const picture = await page.evaluate(async p => {
      const zip = await (await officeScript("vendor/jszip.min.js")).loadAsync(await officeBuffer(p));
      return (await zip.file(Object.keys(zip.files).find(n => n.startsWith("word/media/") && !n.endsWith("/"))).async("uint8array")).length;
    }, info.word.path);
    assert(picture > 2000, "the diagram is not empty");
    await page.goto(origin + "/#/docs");

    // Narrow and dark: nothing sticks out
    fs.writeFileSync(file, TEXT);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await open(file);
    await panel.waitFor();
    await panel.locator("summary").click();
    assert(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await shot("narrow-dark");
    assert.deepEqual(errors, []);
    console.log("ok: doc-proof");
  } catch (e) {
    console.error(log);
    throw e;
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
