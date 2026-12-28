// node tests/document-organizer.browser.cjs <playwright-core> <chromium> [本文の更新PNG または -] [ツリーPNG または -] [本文診断PNG または -] [フォルダ選択PNG]
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { spawn, execFileSync } = require("node:child_process");
const launch = require("./browser-launch.cjs");
const { ownHome } = require("./own-home.cjs");
const core = path.resolve(__dirname, "..");

async function run() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "organizer-"));
  const ws = path.join(tmp, "workspace"), files = path.join(tmp, "guides");
  const cli = (args, value) => JSON.parse(execFileSync("python3", [path.join(core, "tools/tasks.py"), "organize-docs", ...args], {
    cwd: ws, env: { ...ownHome(), BRIDGE_HOME: ws }, input: value && JSON.stringify(value), encoding: "utf8",
  }));
  let server, browser;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    fs.mkdirSync(path.join(ws, "data/docs"), {recursive:true});
    fs.writeFileSync(path.join(ws, "data/docs", "週報.md"), "# 週報\n");
    fs.mkdirSync(path.join(files, "docs"), { recursive: true });
    fs.mkdirSync(path.join(files, "refs"));
    const guide = "docs/01_procedure_publish.md", loose = "月次レポート_最終.md", dest = "docs/reports/05_report_monthly.md";
    const before = "公開後の確認は担当者が翌日に行います。", after = "公開後の確認は、担当者とレビュー担当が当日中に行います。";
    const original = "# 公開手順書\n\n> 最終更新: 2020-02-01\n\n" + before + "\n";
    fs.writeFileSync(path.join(files, guide), original);
    fs.writeFileSync(path.join(files, loose), "# 月次レポート\n\n受付件数をまとめました。\n");
    fs.writeFileSync(path.join(files, "refs/運用基準.md"), "# 公開時の運用基準\n\n" + after + "\n");
    const handbook = "docs/02_procedure_review.md", duplicate = "公開前に内容を確認します。";
    const processText = "担当者が原稿を受け付けます。レビュー担当が確認し、承認なら公開します。修正が必要なら担当者に戻します。";
    const firstDeadline = "公開後の確認期限は翌日です。", secondDeadline = "公開した当日中に確認を終えます。";
    const handbookText = ["# 原稿の公開ガイド", "", duplicate + duplicate, "", "## 公開までの流れ",
      processText, "", "## 公開後の確認", firstDeadline, "", "## 担当者のチェックリスト", secondDeadline, ""].join("\n");
    fs.writeFileSync(path.join(files, handbook), handbookText);
    fs.mkdirSync(path.join(files, "scripts"));
    const script = "scripts/monthly_export.sh", settings = "report_options.toml";
    fs.writeFileSync(path.join(files, script), "#!/bin/sh\nprintf 'report complete\\n'\n", {mode: 0o755});
    fs.writeFileSync(path.join(files, settings), 'format = "csv"\n');
    fs.writeFileSync(path.join(files, "test_totals.py"), "def test_totals():\n    assert 1 + 1 == 2\n");
    fs.writeFileSync(path.join(files, "README.md"), "# 月次報告\n[集計用スクリプト](" + script + ")\n");
    fs.writeFileSync(path.join(files, "package.json"), '{"name":"monthly-report"}\n');
    fs.writeFileSync(path.join(ws, "data/folders.yaml"), JSON.stringify({ folders: [{ path: files, name: "運用チームの資料", role: "作業" }] }));
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ installed_official: ["documents"], catalogs: [] }));
    // 使い始めの紹介チャットだけ切り離す。パックの「AI に整理案を頼む」は通常の送信経路を使う。
    execFileSync("python3", ["-c", "from pathlib import Path; import yaml; p=Path('data/profile.yaml'); d=yaml.safe_load(p.read_text()); d.setdefault('preferences', {})['pack_welcome']=False; p.write_text(yaml.safe_dump(d,allow_unicode=True))"], { cwd: ws });
    const probe = net.createServer();
    probe.listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const origin = "http://127.0.0.1:" + port;
    server = spawn("python3", [path.join(core, "tools/tasks.py"), "serve", String(port)], {
      cwd: ws, env: { ...ownHome(), BRIDGE_HOME: ws }, stdio: "ignore",
    });
    for (let i = 0; ; i++) {
      if (server.exitCode !== null || i > 140) throw Error("試験サーバーの起動に失敗しました");
      try {
        const response = await fetch(origin + "/data.js");
        await response.arrayBuffer();
        if (response.ok) break;
      } catch {}
      await new Promise(r => setTimeout(r, 100));
    }
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1350, height: 850 }, reducedMotion: "reduce" });
    const errors = [], sent = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(12000);
    await page.addInitScript(() => localStorage.setItem("focus-edit", "on"));
    const agents = [{ id: "codex", label: "Codex", ok: true, models: [["", "既定"]], modes: [["safe", "編集だけ"]] }];
    await page.route(u => u.pathname === "/api/chat", async route => {
      const req = route.request(), query = new URL(req.url()).searchParams;
      if (req.method() === "POST" && req.postDataJSON().message) {
        sent.push(req.postDataJSON().message);
        return route.fulfill({ json: { job: "fixture-organizer" } });
      }
      const result = query.has("job") ? { done: true, next: 0, events: [] } : { agents, sessions: [], running: [], cli: true };
      return route.fulfill({ json: result });
    });
    await page.route(u => u.pathname === "/api/chat/stream", route => route.fulfill({
      contentType: "text/event-stream", body: 'data: {"done":true,"next":0,"events":[]}\n\n',
    }));
    // A request waits as a draft, beside the conversations that are already open: send it from the box that holds it
    const sendDraft = async text => {
      await page.waitForFunction(text => CH.panes[CH.ap].draft.includes(text), text);
      const boxes = page.locator(".chat-input").filter({ visible: true });
      const at = await boxes.evaluateAll((all, text) => all.flatMap((el, i) => el.value.includes(text) ? [i] : []), text);
      assert.equal(at.length, 1, "one box holds the request");
      await boxes.nth(at[0]).press("Enter");
    };
    await page.goto(origin + "/#/packs");
    await page.locator('[data-pk-doc="document-organizer"] [data-pk-doc-open]').first().click();
    await page.locator("#drawer.open .pk-doc table").getByText("改訂メモ", { exact: true }).waitFor();
    // Every README image is shown once, in the gallery at the top or beside a thing to say, and not again in the text
    for (const file of ["layout.png", "editorial.png", "review.png"]) {
      const img = page.locator('#drawer.open img[src="/pack-doc/document-organizer/docs/' + file + '"]');
      assert.equal(await img.count(), 1, file);
      await img.scrollIntoViewIfNeeded();
      assert.ok(await img.evaluate(async im => { await im.decode(); return im.naturalWidth > 0; }));
    }
    await page.locator('#drawer.open [data-pack-install="document-organizer"]').click();
    const nav = page.locator('#nav a[data-route="document-organizer"]');
    await nav.waitFor({ timeout: 45000 });   // the whole screen loads again after a pack is added
    const openPack = async () => {
      if (await page.locator("#screenChat").count()) {
        await page.reload();
        await page.locator(".org").waitFor();
        return;
      }
      await page.mouse.move(5, 120);
      await page.waitForFunction(() => getComputedStyle(document.querySelector(".sidebar")).opacity === "1");
      await nav.click();
      await page.mouse.move(650, 400);
    };
    await openPack();
    assert.equal(await page.locator(".org > :first-child").getAttribute("class"), "page-head org-head");
    assert.equal(await page.getByRole("heading", {name:"資料の自動整理", exact:true}).count(), 0);
    const picker = caption => page.locator(".org").getByRole("button", {name: new RegExp("^" + caption)});
    const menu = caption => page.getByRole("listbox", {name:caption, exact:true});
    const choose = async (caption, name) => {
      await picker(caption).click();
      await menu(caption).getByRole("option", {name, exact:true}).click();
    };
    const folderPick = picker("対象フォルダ"), folderMenu = menu("対象フォルダ");
    const checkFolder = async width => {
      await page.setViewportSize({ width, height: 850 });
      await folderPick.click();
      await folderMenu.waitFor();
      const rect = await folderMenu.boundingBox();
      assert.ok(rect.x >= 0 && rect.x + rect.width <= width, JSON.stringify({ width, rect }));
      assert.ok(await folderMenu.evaluate(el => el.scrollWidth === el.clientWidth), "full folder paths fit");
      await page.keyboard.press("Escape");
      await folderMenu.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, "closed at " + width);
    };
    for (const width of [1280, 960, 768, 600]) await checkFolder(width);
    await page.setViewportSize({ width: 1350, height: 850 });
    await folderPick.click();
    const currentFolder = folderMenu.getByRole("option", {selected:true});
    assert.match(await currentFolder.innerText(), /ワークスペースの資料/);
    assert.ok(await currentFolder.evaluate(el => el === document.activeElement));
    if (process.argv[7] && process.argv[7] !== "-") {
      await folderMenu.getByText("運用チームの資料", {exact:true}).waitFor();
      await page.evaluate(() => document.fonts.ready);
      await page.mouse.move(650, 400);
      const top = await folderPick.boundingBox(), list = await folderMenu.boundingBox();
      const x = Math.floor(Math.min(top.x, list.x)) - 8, y = Math.floor(top.y) - 8;
      await page.screenshot({path:process.argv[7], animations:"disabled", clip:{x, y,
        width:Math.ceil(Math.max(top.x + top.width, list.x + list.width)) - x + 8,
        height:Math.ceil(list.y + list.height) - y + 10}});
    }
    await page.keyboard.press("Escape");
    assert.equal(await folderPick.getAttribute("aria-expanded"), "false");
    assert.ok(await folderPick.evaluate(el => el === document.activeElement));
    await folderPick.press("Enter");
    await page.keyboard.press("ArrowDown");
    assert.match(await page.locator(":focus").innerText(), /運用チームの資料/);
    await page.keyboard.press("Enter");
    await page.locator(".org-tree-pane.current .org-tree-root").getByText("運用チームの資料").waitFor();
    assert.ok(await folderPick.evaluate(el => el === document.activeElement));
    await checkFolder(390);
    await page.locator('[data-org-tab="scan"]').click();
    await checkFolder(600);
    await page.setViewportSize({ width: 1350, height: 850 });
    await choose("古い資料の目安", "180 日");
    await picker("古い資料の目安").getByText("180 日", {exact:true}).waitFor();
    // 日数を変えた読み込みが終わってから開く（途中で描き直すと画像が差し替わり、decode が失敗する）
    await page.locator(".org-panel .org-empty[role=status]").waitFor({state:"detached"});
    await page.locator(".org-example summary").click();
    await page.waitForFunction(() => { const im = document.querySelector(".org-example[open] img"); return im?.complete && im.naturalWidth > 0; });
    await page.locator(".org-example summary").click();
    const item = page.locator(".org-candidate").filter({ hasText: "公開手順書" });
    await item.getByText("更新から日数が経過").waitFor();
    await item.getByRole("button", { name: "この資料を調べる" }).click();
    await page.locator("#screenChat .chat-input").waitFor();
    // 既定は下書き。本人が送る
    await sendDraft("organize-documents");
    for (let i = 0; !sent.length && i < 60; i++) await page.waitForTimeout(100);
    const key = cli(["folders"]).find(f => f.name === "運用チームの資料").id;
    assert.ok(sent.some(text => text.includes(key) && text.includes(guide) && text.includes("propose") && text.includes("180 日")));
    // AI の結果を模した2件を、本番の CLI と版検査を通して登録する。
    const propose = (file, spec) => cli(["propose", key], { path: file, revision: cli(["inspect", key, file]).revision, ...spec });
    propose(loose, { kind: "move", to: dest, reason: "月次レポートを他の定期報告と同じ場所にまとめます。" });
    propose(guide, { kind: "update", before, after, reason: "現行の運用基準では、公開当日に二人で確認します。手順書の確認日と担当者をそろえます。",
      sources: [{ title: "公開時の運用基準", path: "refs/運用基準.md", checked: new Date().toLocaleDateString("sv-SE") }] });
    assert.equal(fs.readFileSync(path.join(files, guide), "utf8"), original);
    await openPack();
    const tab = key => page.locator('[data-org-tab="' + key + '"]');
    await page.waitForFunction(() => document.querySelector('[data-org-tab="pending"] .org-seg-n')?.textContent === "2");
    await tab("pending").click();
    await page.getByRole("heading", { name: "公開手順書" }).waitFor();
    await page.locator(".org-diff").getByText(before, { exact: true }).waitFor();
    await page.locator(".org-diff").getByText(after, { exact: true }).waitFor();
    await page.getByRole("button", { name: "公開時の運用基準" }).click();
    await page.locator("#drawer.open").waitFor();
    await page.locator("#drawer .mdoc-main").getByText(after, { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".org-detail h3").click();
    if (process.argv[4] && process.argv[4] !== "-") await page.locator(".org-review").screenshot({ path: process.argv[4] });
    const button = name => page.locator(".org").getByRole("button", { name, exact: true });
    const confirm = (name) => page.locator("dialog[open]").getByRole("button", { name, exact: true }).click();
    await button("この案を適用").click(); await confirm("キャンセル");
    assert.equal(fs.readFileSync(path.join(files, guide), "utf8"), original);
    await button("この案を適用").click(); await confirm("適用する");
    await page.waitForFunction(() => document.querySelector('[data-org-tab="pending"] .org-seg-n')?.textContent === "1");
    assert.ok(fs.readFileSync(path.join(files, guide), "utf8").includes(after));
    await page.reload();
    await folderPick.getByText("運用チームの資料", {exact:true}).waitFor();
    await tab("history").click();
    await button("この操作を元に戻す").click(); await confirm("元に戻す");
    await page.getByText("元に戻した ·", { exact: false }).last().waitFor();
    assert.equal(fs.readFileSync(path.join(files, guide), "utf8"), original);
    await tab("pending").click();
    await page.locator(".org-diff").getByText(dest, { exact: true }).waitFor();
    await button("この案を適用").click(); await confirm("適用する");
    await page.waitForFunction(() => document.querySelector('[data-org-tab="pending"] .org-seg-n')?.textContent === "0");
    assert.ok(fs.existsSync(path.join(files, dest)));
    assert.ok(!fs.existsSync(path.join(files, loose)));
    await tab("history").click();
    await button("この操作を元に戻す").click(); await confirm("元に戻す");
    await page.waitForFunction(() => !document.querySelector('[data-org="undo"]'));
    assert.ok(!fs.existsSync(path.join(files, dest)) && fs.existsSync(path.join(files, loose)));
    propose(guide, { kind: "update", before, after, reason: "現行の運用基準と照合しました。",
      sources: [{ title: "公開時の運用基準", path: "refs/運用基準.md", checked: new Date().toLocaleDateString("sv-SE") }] });
    fs.writeFileSync(path.join(files, guide), original + "編集中の追記\n");
    await page.waitForFunction(() => {   // coming back to the window reads again, unless it is still reading after the undo
      if (document.querySelector('[data-org-tab="pending"] .org-seg-n')?.textContent === "1") return true;
      window.dispatchEvent(new Event("focus"));
      return false;
    }, null, { polling: 500 });
    await tab("pending").click();
    await button("この案を適用").click(); await confirm("適用する");
    const refusal = page.getByRole("alert").filter({ hasText: "資料が提案時から変わりました。" });
    await refusal.waitFor();
    const readAgain = page.waitForResponse(res => res.url().includes("/api/document-organizer?root="));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await readAgain;
    await page.waitForTimeout(200);
    assert.ok(await refusal.isVisible(), "the reason stays when the list is read again in the background");
    await button("見送る").click(); await confirm("見送る");
    await page.waitForFunction(() => document.querySelector('[data-org-tab="pending"] .org-seg-n')?.textContent === "0");
    assert.ok(fs.readFileSync(path.join(files, guide), "utf8").endsWith("編集中の追記\n"));
    await tab("layout").click();
    const checkedFile = name => page.getByRole("checkbox", { name, exact: true });
    const tree = side => page.locator(".org-tree-pane." + side);
    const leaf = (side, file) => tree(side).locator('[data-org-origin="' + file + '"]');
    const parentOf = (side, file) => leaf(side, file).evaluate(el => el.closest("details")?.dataset.orgDir || "");
    assert.equal(await parentOf("current", script), "current/scripts");
    assert.equal(await parentOf("future", script), "future/tools");
    await tree("future").locator(".org-tree-protected").filter({hasText:"scripts/"}).getByText("対象ファイルなし").waitFor();
    await tree("future").getByText("tests/", {exact:true}).waitFor();
    await leaf("current", "package.json").getByText("固定").waitFor();
    assert.equal(await checkedFile("package.json").count(), 0);
    if (process.argv[5] && process.argv[5] !== "-") {
      await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector("#toast")).opacity) < 0.01);
      await page.locator(".org-layout").screenshot({path: process.argv[5]});
    }
    await checkedFile(settings).check();
    assert.equal(await parentOf("future", script), "future/scripts");
    await checkedFile(settings).uncheck();
    await checkedFile("scripts 配下を選ぶ").focus();
    await page.keyboard.press("Space");
    assert.ok(await checkedFile(script).isChecked());
    await page.locator("#org-tree-query").fill("monthly_export");
    assert.equal(await tree("current").locator(".org-leaf").count(), 1);
    await page.locator("#org-tree-query").fill("");
    await choose("ファイルの種類", "コード");
    await checkedFile(script).check();
    await choose("ファイルの種類", "設定");
    await checkedFile(settings).check();
    await choose("ファイルの種類", "すべて");
    assert.ok(await checkedFile(script).isChecked());
    assert.equal(await checkedFile("test_totals.py").isChecked(), false);
    await button("選んだ 2 件の構成案を頼む").click();
    await page.locator("#screenChat .chat-input").waitFor();
    await sendDraft("organize-docs selection");
    for (let i = 0; !sent.some(s => s.includes("organize-docs selection")) && i < 60; i++) await page.waitForTimeout(100);
    const request = sent.find(s => s.includes("organize-docs selection"));
    const [, selectedRoot, selection] = request.match(/organize-docs selection (\S+) ([a-f0-9]{32})/);
    assert.equal(selectedRoot, key);
    const versions = cli(["selection", key, selection]);
    assert.deepEqual(Object.keys(versions).sort(), [script, settings].sort());
    const move = (file, to) => cli(["propose", key], {kind: "relocate", path: file, to, selection,
      revision: cli(["inspect", key, file, "--layout"]).revision, reason: "月次集計のファイルを用途に合わせて配置します。"});
    move(script, "tools/monthly_export.sh");
    move(settings, "tools/report_options.toml");
    await openPack(); await tab("layout").click();
    assert.equal(await parentOf("future", settings), "future/tools");
    await leaf("future", settings).getByRole("button", {name:"案を見る"}).click();
    await page.locator(".org-detail").getByText("tools/report_options.toml", {exact:true}).waitFor();
    const proposal = file => page.locator(".org-choice").filter({has: page.getByText(file, {exact: true})}).first();
    await proposal(script).click();
    await page.locator(".org-evidence").getByRole("button", {name: "README.md:2"}).click();
    await page.locator("#drawer.open .mdoc-main").getByText("集計用スクリプト", {exact: true}).waitFor();
    await page.keyboard.press("Escape");
    assert.ok(await button("この案を適用").isDisabled());
    await proposal(settings).click();
    await button("この案を適用").click(); await confirm("適用する");
    await page.waitForFunction(() => document.querySelector('[data-org-tab="pending"] .org-seg-n')?.textContent === "1");
    assert.ok(fs.existsSync(path.join(files, script)));
    assert.equal(fs.readFileSync(path.join(files, "tools/report_options.toml"), "utf8"), 'format = "csv"\n');
    fs.writeFileSync(path.join(files, "README.md"), "# 月次報告\n[集計用スクリプト](tools/monthly_export.sh)\n");
    await button("参照を再確認").click();
    await page.locator(".org-detail").getByText("最新の参照確認").waitFor();
    const listed = page.waitForResponse(res => res.url().includes("/api/document-organizer?root=") && res.url().includes("days="));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));   // the result also stays when the list is read again
    await listed;
    await page.waitForTimeout(200);
    assert.ok(await button("この案を適用").isEnabled());
    await button("この案を適用").click(); await confirm("適用する");
    await page.waitForFunction(() => document.querySelector('[data-org-tab="pending"] .org-seg-n')?.textContent === "0");
    assert.ok(fs.existsSync(path.join(files, "tools/monthly_export.sh")));
    assert.ok(fs.existsSync(path.join(files, "test_totals.py")));
    await tab("history").click();
    await proposal(settings).click();
    await button("この操作を元に戻す").click(); await confirm("元に戻す");
    await page.waitForFunction(() => !document.querySelector('[data-org="undo"]'));
    assert.ok(fs.existsSync(path.join(files, settings)));
    await tab("layout").click();
    await page.setViewportSize({ width: 430, height: 800 });
    assert.ok(await page.locator(".org").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await tab("scan").click();
    const candidate = page.locator(".org-candidate").filter({hasText:"原稿の公開ガイド"});
    await candidate.getByText("同じ文が続いています").waitFor();
    await candidate.getByText(duplicate, {exact:true}).waitFor();
    await picker("診断する観点").click();
    const focusMenu = menu("診断する観点");
    const bounds = await focusMenu.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width, "狭い画面でも選択肢を読める");
    await focusMenu.getByRole("option", {name:"図解",exact:true}).click();
    await candidate.getByRole("button", {name:"この資料を調べる"}).click();
    await page.locator("#screenChat .chat-input").waitFor();
    await sendDraft("kind=editorial");
    for (let i = 0; !sent.some(s => s.includes(handbook) && s.includes("診断する観点は 図解")) && i < 60; i++) await page.waitForTimeout(100);
    assert.ok(sent.some(s => s.includes(handbook) && s.includes("診断する観点は 図解") && s.includes("kind=editorial")));
    const duplicateTitle = "冒頭で同じ説明が二度続く", contradictionTitle = "公開直後の確認期限が二通りある";
    const diagramTitle = "承認と差し戻しの分岐を図で示す";
    const diagramBlock = ["\x60\x60\x60mermaid", "flowchart TD", " A[担当者が原稿を受付] --> B{レビュー担当が確認}",
      " B -->|承認| C[公開]", " B -->|要修正| D[担当者が修正]", " D --> B", "\x60\x60\x60"].join("\n");
    propose(handbook, {kind:"editorial", focus:"redundancy", headline:duplicateTitle, reason:"同じ注意を一度にまとめ、すぐに手順に進めます。", before:duplicate+duplicate, after:duplicate});
    propose(handbook, {kind:"editorial", focus:"contradiction", mode:"question", headline:contradictionTitle,
      reason:"担当者が当日中に対応すべきか、翌日まで待てるか判断できません。", before:firstDeadline, related:secondDeadline, after:"今回の公開で採用する期限はどちらですか？"});
    propose(handbook, {kind:"editorial", focus:"diagram", headline:diagramTitle, reason:"文章では、差し戻した原稿がどの工程に戻るかを読み手が補う必要があります。",
      before:processText, after:"承認された原稿は公開し、修正した原稿はもう一度レビューします。\n\n"+diagramBlock});
    await page.setViewportSize({width:1350,height:850});
    await openPack();
    // 閉じた資料パネルは、その資料が更新されても開き直さない。
    await page.waitForTimeout(500);
    assert.equal(await page.locator("#drawer.open").count(), 0);
    await tab("scan").click();
    await candidate.getByRole("button", {name:new RegExp(contradictionTitle)}).click();
    const issue = page.locator(".org-detail");
    await issue.getByText(firstDeadline, {exact:true}).waitFor();
    await issue.getByText(secondDeadline, {exact:true}).waitFor();
    await issue.getByText("原文 9 行目", {exact:true}).waitFor();
    await button("確認結果を記録").click(); await confirm("記録する");
    await page.waitForFunction(() => document.querySelector('[data-org-tab="pending"] .org-seg-n')?.textContent === "2");
    assert.equal(fs.readFileSync(path.join(files, handbook),"utf8"), handbookText);
    await tab("scan").click();
    await candidate.getByRole("button", {name:new RegExp(diagramTitle)}).click();
    const diagram = issue.locator(".org-proposed .org-drawing img");
    await diagram.waitFor();
    assert.ok(await diagram.evaluate(async img => { await img.decode(); return img.naturalWidth > 0 && decodeURIComponent(img.src).includes("担当者が修正"); }));
    const diagramFits = await diagram.evaluate(img => {
      const data = decodeURIComponent(img.src.split(",").slice(1).join(","));
      const svg = new DOMParser().parseFromString(data, "image/svg+xml").documentElement;
      const stage = document.createElement("div");
      stage.style.cssText = "position:fixed;top:-3000px;left:0;background:white";
      document.body.appendChild(stage);
      const el = document.importNode(svg, true);
      stage.attachShadow({mode:"closed"}).append(el);
      const box = el.getBoundingClientRect();
      const nodes = [...el.querySelectorAll(".node")];
      const fits = nodes.length === 4 && nodes.every(n => {
        const r = n.getBoundingClientRect();
        return r.width > 0 && r.left >= box.left && r.top >= box.top && r.right <= box.right && r.bottom <= box.bottom;
      });
      stage.remove();
      return fits;
    });
    assert.ok(diagramFits, "四つの工程を切れずに表示する");
    await issue.getByRole("button", {name:/図を拡大/}).click();
    await page.locator("#zoomOv .zoom-img").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#zoomOv").waitFor({state:"detached"});
    assert.ok(await button("この案を適用").isEnabled());
    if (process.argv[6] && process.argv[6] !== "-") {
      await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector("#toast")).opacity) < 0.01);
      await issue.getByRole("heading", {name:diagramTitle}).click();
      await page.locator(".org-review").screenshot({path:process.argv[6]});
    }
    await page.setViewportSize({width:390,height:800});
    assert.ok(await issue.evaluate(el=>el.scrollWidth <= el.clientWidth+1));
    await button("この案を適用").click(); await confirm("適用する");
    await page.waitForFunction(() => document.querySelector('[data-org-tab="pending"] .org-seg-n')?.textContent === "1");
    await issue.getByRole("heading", {name:duplicateTitle}).waitFor();
    await button("この案を適用").click(); await confirm("適用する");
    await page.waitForFunction(() => document.querySelector('[data-org-tab="pending"] .org-seg-n')?.textContent === "0");
    assert.ok(fs.readFileSync(path.join(files, handbook),"utf8").includes(diagramBlock));
    await tab("history").click();
    for (const title of [diagramTitle, duplicateTitle]) {
      await page.locator(".org-choice").filter({hasText:title}).click();
      await button("この操作を元に戻す").click(); await confirm("元に戻す");
      await page.waitForFunction(() => !document.querySelector('[data-org="undo"]'));
    }
    assert.equal(fs.readFileSync(path.join(files, handbook),"utf8"), handbookText);
    // 既存の図を直す場合は両側を描く。Mermaid の構文が壊れた案は理由を表示して適用を止める。
    fs.writeFileSync(path.join(files, handbook), handbookText + "\n" + diagramBlock + "\n");
    const newDiagram = diagramBlock.replace("担当者が修正", "指摘を確認して修正");
    propose(handbook, {kind:"editorial", focus:"diagram", headline:"差し戻しの担当を明記", reason:"担当者が何を確認するかを図に加えます。", before:diagramBlock, after:newDiagram});
    propose(handbook, {kind:"editorial", focus:"diagram", headline:"図を読み込めない例", reason:"表示できるかを確認します。", before:diagramBlock,
      after:"\x60\x60\x60mermaid\nflowchart TD\n A[unfinished\n\x60\x60\x60"});
    // The list may still be loading after the undo: returning to the window then must read it once more
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await tab("scan").click();
    await candidate.getByRole("button", {name:/差し戻しの担当を明記/}).click();
    await page.waitForFunction(() => document.querySelectorAll(".org-editorial-diff [data-drawn=yes] img").length === 2);
    assert.ok(await button("この案を適用").isEnabled());
    await page.locator(".org-choice").filter({hasText:"図を読み込めない例"}).click();
    await issue.getByText("図を表示できません。図の原文を確認してください。").waitFor();
    assert.ok(await button("この案を適用").isDisabled());
    assert.ok(fs.readFileSync(path.join(files, handbook),"utf8").includes(diagramBlock));
    assert.deepEqual(errors, []);
    console.log("資料の選択とAI依頼、矛盾の二か所、図の描画、同一原本の複数案の適用・復元、現在と整理後のツリー・選択・参照再確認・個別移動を確認");
  } finally {
    if (browser) await browser.close();
    if (server && server.exitCode === null) { const ended = once(server, "exit"); server.kill(); await ended; }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

run().catch(e => { console.error(e); process.exitCode = 1; });
