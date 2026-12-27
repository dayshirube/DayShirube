// node tests/team-ops.browser.cjs <playwright-core> - <team-ops パックのフォルダ> [ホーム画像の保存先] [分析画像の保存先] [議論ボード画像の保存先] [案件画像の保存先] [議論一覧の画像] [追記履歴の画像]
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
const pack = path.resolve(process.argv[4]);
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data));
function day(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return [d.getFullYear(), ...[d.getMonth() + 1, d.getDate()].map(v => String(v).padStart(2, "0"))].join("-");
}

function fixture(ws) {
  fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
  fs.cpSync(pack, path.join(ws, "packs/team-ops"), { recursive: true });
  const data = path.join(ws, "data");
  write(path.join(data, "packs.yaml"), { enabled: ["team-ops"], installed_official: ["pm"] });
  const task = (id, title, status, assignee, due, more = {}) => ({
    id, title, status, assignee, due, priority: "mid", last_touched: day(0), ...more,
  });
  const projects = [
    ["guide", "利用ガイドの改善", [
      task("GUIDE-1", "初回ガイドを改訂する", "doing", "田中", day(4), { start: day(-2), resume_note: "初稿が完成し、図版の校正開始を待っている。", milestones: [{title:"編集レビュー", date: day(1)}], links:[{title:"改訂メモ", url:"https://example.org/revision"}] }),
      task("GUIDE-2", "図版を校正する", "todo", "田中", day(7), { start: day(3), parent: "GUIDE-1",
        log: [{ date: day(0), note: "[作業] 校正用の見本を受領" }] }),
      task("GUIDE-3", "公開手順をレビューする", "waiting", "青木", day(-2), { waiting_since: day(-6), waiting_for: "配布担当からのレビュー回答" }),
      task("GUIDE-4", "検証会の日程を決める", "todo", "", day(2), { next_action: "会場の候補日を確認する" }),
      task("GUIDE-5", "公開用の見本を作る", "todo", "青木", null),
      task("GUIDE-6", "前の版を配布する", "done", "田中", day(-4), { log: [
        { date: day(-9), note: "[ボード] 進行中 → 完了" },
        { date: day(-8), note: "[ボード] 完了 → 進行中" },
        { date: day(-4), note: "[ボード] 進行中 → 完了" }] }),
      task("GUIDE-8", "完了日を引き継げなかった仕事", "done", "青木", day(-2)),
      task("GUIDE-7", "中止した作業", "dropped", "", day(0)),
    ]],
    ["other", "別チーム", [
      task("OTHER-1", "兼務先の限定タスク", "doing", "田中", day(1)),
      ...[1, 2, 3, 4].map(n => task("OTHER-" + (n + 1), "担当未定の仕事" + n, "todo", "", day(n))),
    ]],
  ];
  for (const [id, name, tasks] of projects) {
    write(path.join(data, "projects", id + ".yaml"), { id, name, prefix: id.toUpperCase(), status: "active", goal: id === "guide" ? "初めての利用者が自分で初期設定を終えられるようにする" : "", tasks });
  }
  const term = { id: "current", name: "利用ガイド改善チーム", phase: "run", start: day(-15), end: day(45),
    charter: { purpose: "初めて使う人が、自分で最初の設定を終えられるようにする。",
      goals: [{ id: "onboarding", text: "初回設定の完了率を上げる", metric: "利用テスト完了率", target: "90%", actual: "" }],
      members: [{ name: "田中", role: "ガイド編集" }, { name: "青木", role: "品質確認" }], rules: { meetingDay: "2" } },
    milestones: [{ id: "ms", title: "改訂版の利用テスト", date: day(8), done: false }],
    events: [{ id: "ev1", title: "ガイドの試読会", date: day(-5), status: "done", todos: [], retro: { good: "図で理解できた" } }],
    meetings: [], decisions: [], issues: [], close: { good: "共有手順を統一", next: "", handover: "議事録の置き場を共有" } };
  fs.mkdirSync(path.join(data, "pack-store"));
  const file = path.join(data, "pack-store/team-ops.json");
  fs.mkdirSync(path.join(ws, "wiki/guide"), { recursive: true });
  fs.writeFileSync(path.join(ws, "wiki/guide/README.md"), "# ガイドの資料室\n\nGUIDE-1 の資料\n");
  term.board = { cards: [], links: [] };
  term.review = { date: day(-14), projects: ["guide"], alerts: 0,
    goals: [{ id: "onboarding", metric: "利用テスト完了率", actual: "65%" }] };
  write(file, { v: 3, current: term.id, terms: [term, { ...term, id: "past", name: "前の期",
    charter:{...term.charter, goals:[{id:"trial",text:"手順を試す",metric:"",actual:"最初の試読を終えた",target:""}]},
    review:{date:day(-8),goals:[{id:"trial",metric:"",actual:"試読の準備をした"}]} }] });
  return file;
}

async function run() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "team-ops-test-"));
  let browser, server;
  try {
    const store = fixture(ws);
    const portProbe = net.createServer();
    portProbe.listen(0, "127.0.0.1");
    await once(portProbe, "listening");
    const port = portProbe.address().port;
    await new Promise(resolve => portProbe.close(resolve));
    const origin = "http://127.0.0.1:" + port;
    server = spawn("python3", [path.join(__dirname, "pack-browser-server.py"), "serve", String(port)], {
      cwd: ws, env: { ...ownHome(), BRIDGE_HOME: ws }, stdio: "ignore",
    });
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1020 }, reducedMotion: "reduce", locale: "ja-JP" });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(8000);
    await assert.doesNotReject(async () => {
      for (let i = 0; i < 100; i++) {
        if (server.exitCode !== null) throw Error("試験サーバーが終了しました");
        try {
          const response = await fetch(origin + "/data.js");
          await response.arrayBuffer();
          if (response.ok) return;
        } catch {}
        await new Promise(r => setTimeout(r, 100));
      }
      throw Error("試験サーバーが起動しませんでした");
    });
    await page.goto(origin + "/#/team-ops");
    const frameEl = page.locator('iframe[data-pack-frame="team-ops"]');
    const fr = page.frameLocator('iframe[data-pack-frame="team-ops"]');
    const home = fr.locator("#v-home");
    const tab = key => fr.locator('#tab [data-v="' + key + '"]').click();
    const settings = async () => { await tab("home"); await fr.locator('#v-home [data-go="charter"]').first().click(); };
    const workMode = async key => { await tab("progress"); await fr.locator('#workBar [data-go="' + key + '"]').click(); };
    const noOther = async sel => assert.doesNotMatch(await sel.innerText(), /兼務先の限定タスク|中止した作業/);
    const ready = async () => home.getByText("チームの現在地").waitFor();
    await ready();
    assert.deepEqual(await fr.locator("#tab button").allTextContents(), ["ホーム", "案件", "進捗・分析", "議論ボード"]);
    assert.equal(await page.locator('#nav [data-route="pm"]').count(), 0);
    await tab("cases");
    await fr.locator('#v-cases [data-go="charter"]').waitFor();
    await tab("home");
    assert.match(await home.innerText(), /情報不足/);
    assert.match(await home.innerText(), /ガイド編集/);
    const sdk = await (await frameEl.elementHandle()).contentFrame();
    assert.deepEqual(await sdk.evaluate(() => DayShirube.call("tasks.list", { projectIds: [] })), []);
    const unscoped = await sdk.evaluate(() => DayShirube.call("tasks.list"));
    assert.ok(unscoped.some(task => task.id === "OTHER-1"));
    assert.ok(unscoped.every(task => !Object.hasOwn(task, "assignee")));
    assert.doesNotMatch(await home.innerText(), /順調|初回ガイドを改訂する/);
    await settings();
    await fr.locator('[data-project="guide"]').check();
    await tab("cases");
    const cases = fr.locator("#v-cases");
    await cases.getByText("会場の候補日を確認する").waitFor();
    await noOther(cases);
    assert.match(await cases.innerText(), /校正用の見本を受領/);
    if (process.argv[8]) await cases.locator(".case-page").screenshot({ path: process.argv[8] });
    await cases.locator("#casePick").selectOption("task:GUIDE-1");
    assert.doesNotMatch(await cases.innerText(), /会場の候補日|公開手順をレビュー/);
    assert.match(await cases.locator(".case-current").innerText(), /初稿が完成/);
    assert.match(await cases.locator(".case-dates").innerText(), /編集レビュー/);
    assert.doesNotMatch(await cases.innerText(), /改訂版の利用テスト/);
    await cases.getByText("今着手できる候補はありません。", {exact:false}).waitFor();
    await cases.getByRole("button", {name:"改訂メモ", exact:true}).click();
    await page.locator('#drawer a[href="https://example.org/revision"]').waitFor();
    await page.locator("#drawer [data-doc-close]").click();
    await cases.locator('.case-work [data-case-issue="GUIDE-2"]').click();
    await page.locator('#drawer.open[data-pm="GUIDE-2"] .pm-fields').waitFor();
    await page.locator("#drawerClose").click();
    await cases.getByRole("button", { name: "大枠のWiki" }).click();
    await page.locator('#drawer.open .pm-whome').getByText("ガイドの資料室").waitFor();
    await page.locator("#drawerClose").click();
    await page.reload();
    await cases.locator("#casePick").waitFor();
    assert.equal(await cases.locator("#casePick").inputValue(), "task:GUIDE-1");
    await tab("home");
    const plan = fr.locator('[data-plan="田中"]');
    await plan.waitFor();
    assert.match(await plan.innerText(), /次は未定/);
    assert.match(await home.innerText(), /担当未定/);
    assert.match(await home.innerText(), /2日超過/);
    await noOther(home);
    await plan.click();
    await page.keyboard.press("Escape");
    assert.equal(await fr.locator("dialog[open]").count(), 0);
    assert.match(await plan.innerText(), /次は未定/);
    await plan.click();
    await fr.locator('dialog[open] [data-choice="GUIDE-2"]').click();
    await workMode("schedule");
    const gantt = fr.locator("#v-schedule");
    assert.match(await gantt.innerText(), /初回ガイドを改訂する/);
    assert.ok(await gantt.locator(".work-bar").count() >= 3);
    assert.match(await gantt.locator(".undated-work").innerText(), /公開用の見本を作る/);
    await noOther(gantt);
    await fr.getByRole("button", {name: "次の8週間"}).click();
    assert.doesNotMatch(await gantt.innerText(), /初回ガイドを改訂する/);
    await fr.getByRole("button", {name: "今週へ"}).click();
    await workMode("wbs");
    const wbs = fr.locator("#v-wbs");
    await noOther(wbs);
    assert.ok(await fr.locator("#v-work").isVisible() && await gantt.isVisible() && await wbs.isVisible());
    assert.equal(await wbs.locator('li:has(> .wbs-card [data-work="GUIDE-1"]) > ul [data-work="GUIDE-2"]').count(), 1);
    const parentGoal = fr.locator('[data-goal-task="GUIDE-1"]');
    await parentGoal.click();
    await fr.locator('dialog[open] [data-choice="onboarding"]').click();
    assert.match(await fr.locator('[data-goal-task="GUIDE-2"]').innerText(), /上位と同じ・初回設定/);
    await settings();
    const actual = fr.locator('[data-list="charter.goals"] [data-k="actual"]');
    await actual.fill("65%");
    await tab("home");
    await fr.locator("[data-review]").click();
    await settings();
    const savedActual = page.waitForResponse(r => r.url().endsWith("/api/pack-store") &&
      r.request().postDataJSON()?.value?.teams[0].charter.goals[0].actual === "78%" && r.ok());
    await actual.fill("78%");
    await tab("home");
    assert.match(await home.innerText(), /-12ポイント/);
    assert.match(await home.innerText(), /\+13ポイント/);
    await savedActual;
    await page.reload();
    await ready();
    await plan.waitFor();
    assert.match(await plan.innerText(), /図版を校正する/);
    const saved = JSON.parse(fs.readFileSync(store));
    assert.equal(saved.v, 4);
    assert.equal(saved.teams[0].charter.goals[0].actual, "78%");
    assert.match(await home.innerText(), /\+13ポイント/);
    assert.deepEqual(saved.teams[0].charter.goals[0].roots, ["GUIDE-1"]);
    assert.equal(saved.teams[1].name, "前の期");
    assert.match(await home.locator(".goal-trend").innerText(), /65%/);
    assert.equal(await home.locator(".goal-trend circle").count(), 2);
    assert.match(await home.locator(".state-key").innerText(), /待ち\s*1件/);
    if (process.argv[5]) await frameEl.screenshot({ path: process.argv[5] });
    assert.ok(!Object.hasOwn(saved, "terms"));
    await tab("progress");
    const summary = fr.locator("#v-work"), work = fr.locator("#backlogDialog");
    assert.equal(await summary.locator("table").count(), 0);
    const openBacklog = summary.getByRole("button", {name:/バックログ/});
    await openBacklog.click();
    assert.equal(await work.locator('[data-work-filter="all"]').getAttribute("aria-pressed"), "true");
    assert.match(await work.innerText(), /初回ガイドを改訂する/);
    assert.match(await work.innerText(), /改訂版の利用テスト/);
    assert.match(await work.innerText(), /ガイドの試読会/);
    await work.locator('[data-work-filter="done"]').click();
    assert.doesNotMatch(await work.innerText(), /初回ガイドを改訂する/);
    assert.match(await work.innerText(), /ガイドの試読会/);
    await noOther(work);
    await page.keyboard.press("Escape");
    assert.equal(await work.isVisible(), false);
    assert.ok(await openBacklog.evaluate(el=>el===document.activeElement));
    await openBacklog.click();
    assert.equal(await work.locator('[data-work-filter="all"]').getAttribute("aria-pressed"), "true");
    await work.getByRole("button", {name:"閉じる"}).click();
    await workMode("analysis");
    const analysis = fr.locator("#v-analysis");
    assert.match(await analysis.innerText(), /\+13ポイント/);
    assert.equal(await analysis.locator(".period-plot.trend circle").count(), 2);
    assert.equal(await analysis.locator(".period-plot polyline, .period-target").count(), 2);
    assert.match(await analysis.locator(".outcome-notes").innerText(), /78%/);
    assert.match(await analysis.locator(".outcome-target").innerText(), /90%/);
    assert.equal(await analysis.locator(".completion-chart [role=img]").count(), 6);
    assert.equal(await analysis.locator(".analysis-count").innerText(), "1件");
    assert.match(await analysis.innerText(), /完了日不明が 1件/);
    assert.match(await analysis.innerText(), /公開手順をレビューする/);
    assert.match(await analysis.innerText(), /前の版を配布する/);
    await noOther(analysis);
    assert.match(await analysis.innerText(), /共有手順を統一/);
    assert.equal(await analysis.locator("summary, details").count(), 0);
    assert.match(await analysis.innerText(), /図で理解できた/);
    if (process.argv[6]) await analysis.screenshot({ path: process.argv[6] });
    const picker = analysis.locator("#periodPick");
    assert.equal(await analysis.locator("input[type=date]").count(), 0);
    await picker.getByRole("button", {name: /直近30日/}).click();
    assert.equal(await picker.getByRole("option").count(), 3);
    await picker.getByRole("option", {name: "先月"}).click();
    const endOfPrevious = new Date(day(0).slice(0, 7) + "-01T12:00:00");
    endOfPrevious.setDate(0);
    assert.match(await analysis.locator(".analysis-period").innerText(), new RegExp(endOfPrevious.getFullYear() + "-" + String(endOfPrevious.getMonth() + 1).padStart(2, "0") + "-01"));
    await picker.getByRole("button").click();
    await picker.getByRole("option", {name: "期間指定"}).click();
    await fr.locator('[data-range="start"]').fill(day(-14));
    await fr.locator('[data-range="end"]').fill(day(-14));
    assert.match(await analysis.innerText(), /65%/);
    assert.equal(await analysis.locator(".period-plot circle").count(), 1);
    assert.equal(await analysis.locator(".period-plot polyline").count(), 0);
    assert.doesNotMatch(await analysis.innerText(), /78%|90%/);
    await fr.locator('[data-range="start"]').fill(day(-4));
    await fr.locator('[data-range="end"]').fill(day(-4));
    assert.equal(await analysis.locator(".analysis-count").innerText(), "1件");
    assert.match(await analysis.innerText(), /詰まりの明細を記録した日はありません/);
    await fr.locator('[data-range="start"]').fill(day(-3));
    assert.match(await analysis.innerText(), /開始日と終了日を順に指定/);
    await tab("board");
    const board = fr.locator("#v-board");
    await board.locator('[data-discussion="original"]').click();
    const openCard = title => board.locator(".board-card").filter({hasText: title}).click();
    const writeCard = async (action, title, kind, body) => {
      await board.locator('[data-board-action="' + action + '"]').click();
      const dialog = fr.locator(".board-editor[open]");
      await dialog.getByLabel("タイトル").fill(title);
      await dialog.locator('[name=kind][value="' + kind + '"]').check();
      await dialog.getByLabel("本文").fill(body);
      await dialog.getByRole("button", {name:"保存"}).click();
    };
    await writeCard("new", "最初の設定で迷うのはどこ？", "topic", "試読会で聞いた疑問と、AIとの壁打ちをここに集める。");
    await writeCard("branch", "手順を一枚の図にする", "idea", "最初の3ステップを一画面で見られる案。");
    await openCard("最初の設定で迷うのはどこ？");
    await writeCard("branch", "つまずきは用語かもしれない", "ai", "AIとの壁打ちでは、手順の長さと用語の難しさという二つの仮説が出た。");
    await writeCard("branch", "次の試読会で確かめる", "decision", "初めて使う人に図と説明文を試してもらう。");
    await board.locator('[data-board-action="edit"]').click();
    await fr.locator(".card-links").getByLabel("手順を一枚の図にする").check();
    await fr.locator(".board-editor [data-commit]").click();
    assert.equal(await board.locator("svg path.branch").count(), 3);
    assert.equal(await board.locator("svg path.related").count(), 1);
    await board.locator("[data-set-root]").click();
    assert.match(await board.locator("[data-card]").filter({hasText:"起点 ·"}).innerText(), /次の試読会/);
    await openCard("最初の設定で迷うのはどこ？");
    await board.locator("[data-set-root]").click();
    const rootStyle = await board.locator("[data-card]").first().evaluate(el => {
      const s = getComputedStyle(el); return [s.borderTopColor, s.borderRightColor, s.borderBottomColor, s.borderLeftColor];
    });
    assert.equal(new Set(rootStyle).size, 1);
    await board.locator('[data-board-action="edit"]').click();
    const editor = fr.locator(".board-editor[open]");
    const tiny = await page.evaluate(() => {
      const canvas = document.createElement("canvas"); canvas.width = 340; canvas.height = 90;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#e9eee4"; ctx.fillRect(0,0,340,90);
      ctx.fillStyle = "#295b4c"; ctx.font = "bold 23px sans-serif";
      ctx.fillText("読む → 試す → ふり返る", 20, 54);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    await editor.locator("[data-pick-image]").setInputFiles({name:"参考図.png",mimeType:"image/png",buffer:Buffer.from(tiny,"base64")});
    await editor.getByLabel("画像の説明").fill("試読会の説明図");
    await editor.locator("[data-add-ref]").click();
    await editor.getByLabel("資料名").fill("試読会の参考ページ");
    await editor.getByLabel("リンク先").fill("https://example.org/guide");
    await editor.locator("[data-commit]").click();
    await board.locator("[data-enlarge]").click();
    assert.ok(await fr.locator(".board-lightbox[open] img").evaluate(img => img.naturalWidth > 0));
    await page.keyboard.press("Escape");
    await board.getByRole("button",{name:"試読会の参考ページ"}).click();
    await page.locator('#drawer a[href="https://example.org/guide"]').waitFor();
    await page.locator("#drawer [data-doc-close]").click();
    if (process.argv[7]) await frameEl.screenshot({path:process.argv[7]});
    await board.locator('[data-layout="free"]').click();
    await openCard("最初の設定で迷うのはどこ？");
    const selected = board.locator('[data-card][aria-pressed="true"]');
    const pos = await selected.boundingBox();
    await page.mouse.move(pos.x + 25, pos.y + 20);
    await page.mouse.down(); await page.mouse.move(pos.x + 50, pos.y + 106, {steps: 4}); await page.mouse.up();
    await selected.press("Alt+ArrowRight");
    const cardX = await selected.evaluate(b => parseInt(b.style.left));
    assert.equal(cardX, 36 + 25 + 20);
    await board.getByRole("button", {name:"AIと壁打ち", exact:true}).click();
    const draft = page.locator("dialog.ask-ok");
    assert.match(await draft.innerText(), /最初の設定で迷うのはどこ/);
    assert.match(await draft.innerText(), /つまずきは用語かもしれない/);
    await draft.getByRole("button", {name:"キャンセル"}).click();
    const added = page.waitForResponse(r => r.url().endsWith("/api/pack-store") &&
      r.request().postDataJSON()?.value?.teams?.[0]?.board?.cards?.some(c => c.title === "削除確認用") && r.ok());
    await writeCard("branch", "削除確認用", "idea", "");
    await added;
    await board.locator('[data-board-action="edit"]').click();
    await fr.locator(".board-editor [data-remove]").click();
    const deleted = page.waitForResponse(r => r.url().endsWith("/api/pack-store") &&
      r.request().postDataJSON()?.value?.teams?.[0]?.board?.cards?.length === 4 && r.ok());
    await fr.locator(".board-editor [data-remove]").click();
    await deleted;
    await page.reload(); await ready(); await tab("board"); await board.locator('[data-discussion="original"]').click();
    assert.equal(await board.locator(".board-card").count(), 4);
    assert.equal(await board.locator("svg line").count(), 4);
    assert.equal(await board.locator(".board-card").first().evaluate(b => parseInt(b.style.left)), cardX);
    await board.locator('[data-layout="tree"]').click();
    assert.equal(await board.locator(".board-card img").count(), 1);
    assert.equal(await board.locator("svg path.branch").count(), 3);
    assert.ok(await board.locator("[data-ref]").isVisible());
    // 写真の出典と図は再読込後も残る。外部画像の検索結果だけを固定する。
    const source = "https://commons.wikimedia.org/wiki/File:Sample.jpg";
    await page.route("https://commons.wikimedia.org/w/api.php?*", route => route.fulfill({
      json:{query:{pages:{1:{index:1,title:"File:Sample.jpg",imageinfo:[{descriptionurl:source,
        thumburl:"https://upload.wikimedia.org/sample.png",
        extmetadata:{Artist:{value:"<b>Sample Artist</b>"},LicenseShortName:{value:"CC0"}}}]}}}},
      headers:{"Access-Control-Allow-Origin":"*"}
    }));
    await page.route("https://upload.wikimedia.org/sample.png", route => route.fulfill({
      body:Buffer.from(tiny,"base64"),contentType:"image/png",headers:{"Access-Control-Allow-Origin":"*"}
    }));
    await board.locator('[data-board-action="new"]').click();
    await editor.getByRole("combobox", {name:"形",exact:true}).selectOption("visual");
    await editor.locator("[data-image-query]").fill("sample");
    await editor.locator("[data-image-search]").click();
    await editor.locator(".image-result").click();
    await editor.getByLabel("画像の説明").fill("スタート地点");
    await editor.locator("[data-commit]").click();
    const artwork = board.getByRole("button", {name:"スタート地点",exact:true});
    assert.equal(await artwork.innerText(), "");
    assert.match(await board.locator(".art-credit").innerText(), /Sample Artist CC0/);
    await board.locator('[data-board-action="new"]').click();
    await editor.getByRole("combobox", {name:"形",exact:true}).selectOption("visual");
    await editor.locator("[data-media-type]").selectOption("svg");
    await editor.locator("[data-embed-code]").fill("<svg");
    await editor.locator("[data-commit]").click();
    assert.match(await editor.locator('[role="status"]').innerText(), /図のコード/);
    await editor.locator("[data-embed-code]").fill('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>');
    await editor.locator("[data-commit]").click();
    const symbol = board.getByRole("button",{name:"SVG の図",exact:true});
    assert.ok(await symbol.locator("img").evaluate(async el => {await el.decode(); return el.naturalWidth > 0;}));
    await board.locator('[data-board-action="new"]').click();
    await editor.getByLabel("タイトル").fill("比較図");
    await editor.getByRole("combobox", {name:"形",exact:true}).selectOption("oval");
    await editor.locator("[data-media-type]").selectOption("html");
    await editor.locator("[data-embed-code]").fill('<section style="background-color:teal;border-radius:12px"><b>案A</b> ／ <b>案B</b></section>');
    await editor.locator("[data-commit]").click();
    assert.equal(await board.locator(".shape-oval board-html b").count(), 2);
    await board.locator('[data-layout="free"]').click();
    const canvas = board.locator(".board-viewport");
    await canvas.evaluate(el=>el.scrollTo(0,0));
    await board.locator("[data-pen]").click();
    const area = await canvas.boundingBox();
    const draw = async (x1,y1,x2,y2) => {
      await page.mouse.move(x1,y1); await page.mouse.down();
      await page.mouse.move(x2,y2,{steps:8}); await page.mouse.up();
    };
    await draw(area.x+12,area.y+8,area.x+140,area.y+18);
    assert.equal(await board.locator("polyline").count(), 1);
    const idea = await board.locator(".board-card").filter({hasText:"手順を一枚の図にする"}).boundingBox();
    const ai = await board.locator(".board-card").filter({hasText:"つまずきは用語かもしれない"}).boundingBox();
    await draw(idea.x+50,idea.y+22,ai.x+50,ai.y+22);
    assert.equal(await board.locator("svg line").count(), 5);
    await (await (await frameEl.elementHandle()).contentFrame()).evaluate(()=>writing);
    await page.reload(); await ready(); await tab("board"); await board.locator('[data-discussion="original"]').click();
    assert.equal(await board.locator("polyline").count(), 1);
    assert.equal(await board.locator("svg line").count(), 5);
    await board.locator("[data-undo-stroke]").click();
    assert.equal(await board.locator("polyline").count(), 0);
    await board.locator('[data-layout="tree"]').click();
    await artwork.click();
    await board.locator("[data-credit-source]").click();
    await page.locator('#drawer a[href="' + source + '"]').waitFor();
    await page.locator("#drawer [data-doc-close]").click();
    assert.equal(await board.locator(".shape-oval board-html b").count(), 2);
    // 旧ボードをそのまま読み、新規テーマには別ファイルで追記する。
    await board.locator("[data-library-back]").click();
    await board.locator("[data-new-discussion]").click();
    const record = fr.locator(".discussion-dialog[open]");
    await record.getByLabel("テーマ", {exact:true}).fill("次回の試読会の進め方");
    await record.locator('[name="text"]').fill("参加者が困った場面を聞く");
    await record.locator('[name="source"]').fill("task:GUIDE-1");
    await record.locator("[data-record]").click();
    await board.locator("[data-append-discussion]").click();
    await record.locator('[name="source"]').fill("https://example.org/interview");
    await record.locator('[name="text"]').fill("質問を三つに絞った");
    await record.locator('[name="decision"]').fill("同じ設問で二人に聞く");
    await record.locator('[name="next"]').fill("司会を決める");
    await record.locator("[data-record]").click();
    await board.getByText("司会を決める", {exact:true}).first().waitFor();
    await board.locator("[data-append-discussion]").click();
    await record.locator('[name="text"]').fill("参加者から回答が届いた");
    await record.locator("[data-record]").click();
    await board.locator(".discussion-history summary").filter({hasText:"2"}).waitFor();
    await board.locator('[data-board-action="edit"]').click();
    await editor.locator("[data-media-type]").selectOption("svg");
    await editor.locator("[data-embed-code]").fill('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>');
    await editor.locator("[data-commit]").click();
    await board.locator("[data-close-discussion]").click();
    await board.getByRole("button",{name:"検討を再開"}).waitFor();
    await page.reload(); await ready(); await tab("board");
    const namedTile = board.locator('[data-discussion]:not([data-discussion="original"])');
    await namedTile.waitFor();
    const namedId = await namedTile.getAttribute("data-discussion");
    const request = data => page.request.post(origin+"/api/pack-store", {headers:{"X-Focus":"1","Origin":origin},data:{id:"team-ops",group:"current",...data}});
    const listing = (await (await request({action:"list"})).json()).records;
    assert.equal(listing[namedId].cards[0].embed, undefined);
    assert.equal((await request({action:"set",key:namedId,value:{},expected:null})).status(),409);
    if (process.argv[9]) await board.locator(".discussion-library").screenshot({path:process.argv[9]});
    await page.setViewportSize({width:390,height:844});
    assert.ok(await board.locator(".discussion-library").evaluate(el => el.scrollWidth <= el.clientWidth+1));
    await page.setViewportSize({width:1440,height:1020});
    await board.locator('[data-discussion-filter="closed"]').click();
    await board.getByRole("searchbox").fill("三つに絞った");
    await board.locator("[data-discussion]").click();
    await board.locator(".discussion-history[open]").waitFor();
    assert.equal(await board.locator("[data-entry-id]").count(),2);
    assert.match(await fr.locator(":focus").textContent(), /質問を三つに絞った/);
    assert.ok(await board.locator(".board-card img").first().evaluate(async el => {await el.decode(); return el.naturalWidth > 0;}));
    if (process.argv[10]) await board.locator(".discussion-header").screenshot({path:process.argv[10]});
    assert.match(await board.locator(".discussion-recap").innerText(),/同じ設問で二人に聞く/);
    await board.getByRole("button",{name:"検討を再開"}).click();
    await board.getByRole("button",{name:"ひと区切りにする"}).waitFor();
    await board.locator("[data-library-back]").click();
    await board.locator('[data-discussion-filter="all"]').click();
    await board.getByRole("searchbox").fill("");
    await board.locator('[data-discussion="original"]').click();
    assert.ok(await board.locator(".shape-oval board-html b").count() === 2);
    await tab("cases");
    await cases.locator("#casePick").selectOption("task:GUIDE-1");
    await cases.locator("[data-case-card]").filter({hasText:"次回の試読会の進め方"}).click();
    await board.getByRole("heading",{name:"次回の試読会の進め方",exact:true}).first().waitFor();

    await tab("home");
    await fr.locator('[data-team="past"]').click();
    await workMode("analysis");
    await analysis.locator("#periodPick").getByRole("button").click();
    await analysis.getByRole("option",{name:"直近30日"}).click();
    assert.equal(await analysis.locator(".note-calendar .has-entry").count(), 2);
    assert.equal(await analysis.locator(".note-calendar i").count(), 30);
    assert.equal(await analysis.locator(".period-plot polyline").count(), 0);
    assert.match(await analysis.locator(".outcome-notes").innerText(), /試読の準備をした/);
    assert.match(await analysis.locator(".outcome-latest").innerText(), /最初の試読を終えた/);
    await tab("board"); assert.equal(await board.locator(".board-card").count(), 0); await tab("home");
    assert.doesNotMatch(await home.innerText(), /初回ガイドを改訂する/);
    await workMode("wbs");
    assert.equal(await wbs.locator("[data-work]").count(), 0);
    await workMode("schedule");
    assert.equal(await gantt.locator("[data-work]").count(), 0);
    await settings();
    await fr.locator('[data-project="other"]').check();
    await tab("home");
    await home.getByRole("button", {name: "兼務先の限定タスク"}).first().waitFor();
    assert.doesNotMatch(await home.innerText(), /初回ガイドを改訂する/);
    assert.doesNotMatch(await home.innerText(), /担当未定の仕事4/);
    await home.getByRole("button", {name: "担当未定の仕事をすべて見る（4件）"}).click();
    assert.equal(await work.locator('[data-work-filter="unassigned"]').getAttribute("aria-pressed"), "true");
    assert.match(await work.innerText(), /担当未定の仕事4/);
    assert.doesNotMatch(await work.innerText(), /兼務先の限定タスク/);
    await work.getByRole("button",{name:"閉じる"}).click();
    await fr.locator('[data-team="current"]').click();
    await plan.waitFor();
    assert.match(await plan.innerText(), /図版を校正する/);
    await noOther(home);
    await home.locator('[data-work="GUIDE-1"]').first().click();
    await page.locator('#drawer[data-task="GUIDE-1"]').waitFor();
    // 旧版の保存ファイルへの差し替えは、開いている画面の保存が終わってから行う。
    const activeFrame = await (await frameEl.elementHandle()).contentFrame();
    await activeFrame.evaluate(() => writing);
    await page.goto("about:blank");
    // v0.1 の会議・イベントを残し、範囲は明示的に選ぶまで空にする。
    write(store, { events: [{ id: "old-event", title: "以前の利用テスト", date: day(1), status: "plan", todos: [] }],
      meetings: [{ id: "old-meeting", date: day(-3), members: "田中", agenda: "以前の議題" }] });
    await page.goto(origin + "/#/team-ops");
    await ready();
    await tab("progress"); await fr.locator('#workBar [data-go="events"]').click();
    assert.equal(await fr.locator(".ev-title").inputValue(), "以前の利用テスト");
    await fr.locator('#evStatus [data-v="prep"]').click();
    await fr.locator("#tplPick button").click();
    await fr.locator('dialog[open] [data-choice="0"]').click();
    assert.ok(await fr.locator("#evDetail [data-todo]").count() > 0);
    await tab("home"); await fr.getByRole("button", { name: "定例の記録" }).click();
    assert.equal(await fr.locator('[data-mf="agenda"]').inputValue(), "以前の議題");
    await fr.getByRole("button", { name: "＋ 決定事項" }).click();
    const savedDecision = page.waitForResponse(r => r.url().endsWith("/api/pack-store") &&
      r.request().postDataJSON()?.value?.teams?.[0]?.decisions?.some(d => d.text === "来週公開する") && r.ok());
    await fr.getByLabel("決定事項").fill("来週公開する");
    const meetingFrame = await (await frameEl.elementHandle()).contentFrame();
    await meetingFrame.evaluate(() => { Object.defineProperty(navigator, "clipboard", { value: {
      write: async ([item]) => { window.copiedTable = await (await item.getType("text/html")).text(); },
      writeText: text => { window.copiedTable = text; } } }); });
    await fr.locator("#copyMt").click();
    await meetingFrame.waitForFunction(() => window.copiedTable?.includes("来週公開する"));
    await savedDecision;
    await tab("home");
    await home.getByRole("button", { name: "課題と決定" }).click();
    assert.equal(await fr.locator('#v-issues [data-list="decisions"] [data-k="text"]').inputValue(), "来週公開する");
    await tab("home");
    assert.match(await home.innerText(), /このチームの大枠を選ぶ/);
    // v0.2 の期にはレビュー・目標 ID・大枠がない場合がある。
    const v2 = { id: "old", name: "旧年度", phase: "run", start: "", end: "",
      charter: { purpose: "", goals: [{ text: "前の目標", metric: "指標", actual: "0", target: "1" }], members: [], rules: {} },
      milestones: [], events: [], issues: [], decisions: [], meetings: [], close: { next: "次回は日程を早めに決める" } };
    write(store, { v: 2, current: "old", terms: [v2] });
    await page.reload(); await ready();
    assert.match(await home.innerText(), /前の目標/);
    assert.ok(JSON.parse(fs.readFileSync(store)).teams[0].charter.goals[0].id);
    fs.unlinkSync(store);
    await page.reload();
    await ready();
    assert.match(await home.innerText(), /情報不足/);
    await settings();
    await fr.locator('[data-add="charter.tools"]').click();
    await fr.getByLabel("ツール名").fill("OneNote");
    await fr.getByLabel("役割と使い方").fill("定例の議事録を共有する");
    await tab("home");
    await fr.locator("#addTeam").click();
    await fr.locator("#cancelTeam").click();
    assert.equal(await fr.locator("#addTeamBox[open]").count(), 0);
    await fr.locator("#addTeam").click();
    await fr.locator("#newTeamName").fill("品質チーム");
    const savedTeam = page.waitForResponse(r => r.url().endsWith("/api/pack-store") &&
      r.request().postDataJSON()?.value?.teams?.some(t => t.name === "品質チーム") && r.ok());
    await fr.locator("#createTeam").click();
    await savedTeam;
    assert.equal(await fr.locator('[data-bind="name"]').inputValue(), "品質チーム");
    assert.equal(await fr.locator('#v-charter [data-k="use"]').count(), 0);
    assert.equal(await fr.locator('#v-charter [data-project]:checked').count(), 0);
    await page.reload();
    await ready();
    assert.match(await fr.locator('#teamPick [aria-pressed="true"]').innerText(), /品質チーム/);
    // プロジェクト管理単体は従来どおりサイドバーとブックマークから使える。
    await page.evaluate(() => api("/api/packs", { id: "team-ops", enabled: false }));
    await page.goto(origin + "/#/pm");
    await page.reload();
    await page.locator('#nav [data-route="pm"]').waitFor();
    await page.locator(".pm-dash").waitFor();
    assert.deepEqual(errors, []);
    console.log("team-ops: home trends, backlog popup and filters, period charts and picker, linked discussion cards, credited image search, SVG/HTML embeds, freehand and card connectors, draft, scoped data and v1–v3 migration OK");
  } finally {
    if (browser) await browser.close();
    if (server && server.exitCode === null && server.signalCode === null) {
      const closed = once(server, "close");
      server.kill();
      await closed;
    }
    fs.rmSync(ws, { recursive: true, force: true });
  }
}

run().catch(e => { console.error(e); process.exitCode = 1; });
