// node tests/notebook-lesson.browser.cjs <playwright-core> - [画像の保存先のフォルダ]
// 学習ノートの章を「レッスン」として読む画面（packs/learning/lesson.js）を、見本の章で確かめる:
// 章のカードから開く・問い・数字で・動く図解・Mermaid・試算・選ぶ問題・答えを見る（再生中の図解が止まらない）・ページをめくる・今までの書き方の章・資料として開く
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

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 200" role="img" aria-label="注文して、届く" data-steps="注文する|店が受ける|届く">
  <style>.a-accent{fill:#2a78d6}.a-surf2{fill:#f3f3f0}text{font-size:14px}</style>
  <g data-from="0"><rect x="40" y="70" width="180" height="60" rx="10" class="a-accent"/><text x="130" y="105" class="t-mid a-white">注文</text></g>
  <g data-from="1"><rect x="290" y="70" width="180" height="60" rx="10" class="a-surf2"/><text x="380" y="105" class="t-mid">店</text></g>
  <g data-from="2"><rect x="540" y="70" width="180" height="60" rx="10" class="a-surf2" onclick="window.hacked=1"/><text x="630" y="105" class="t-mid">届く</text></g></svg>`;
const LESSON = `# 固定費と変動費

> 科目: 見本 ／ 分野: お金の基本 ／ 最終更新: 2026-12-01 ／ 理解度: 未 ／ 型: レッスン
> 問い: 売上が増えても、利益が同じ割合で増えないのはなぜか。

## ひとことで
固定費は売上に関係なくかかり、**変動費（仕入れなど）**は売上に応じて増えます。

## 数字で
- 家賃: 月10万円（固定費）
- 仕入れ: 売上の40%
- 損益分岐点: 月17万円

## 地図の中の位置
- 見本 → お金の基本 → 固定費と変動費

## 仕組み
![注文から届くまで](figures/flow.svg)

\`\`\`mermaid
flowchart LR
  A[売上] --> B[変動費]
\`\`\`

\`\`\`calc
title: 売上を動かすと、利益はどうなる？
inputs:
  - {id: sales, label: 売上, min: 0, max: 100, value: 30, unit: 万円}
outputs:
  - {label: 利益, expr: sales * 0.6 - 10, unit: 万円}
\`\`\`

\`\`\`diagram
title 注文処理
customer "顧客" @browser
order "受注" @api
customer -> order
\`\`\`

## 現場では
- 見積もりの相談（PROJ-123）で出てきました。

## よくある誤解・落とし穴
- **固定費は下げられない**: 契約を見直せば下がります。

## 確認問題
1. 売上がゼロの月に、かかる費用はどれですか。
   - [x] 固定費
   - [ ] 変動費
2. \`損益分岐点\` を超えると、何が起きますか。

<details>
<summary>解答の例</summary>

1. 固定費です。売上に関係なくかかります。
2. 売上が費用の合計を上回り、利益が出はじめます。

</details>

## ことば
- **損益分岐点**: 利益がちょうどゼロになる売上。

## 次に学ぶなら
- 限界利益

## 学んだ日
- 2026-12-01 初めて（/learn）

## 続きのページ
- [2. 値付け](01_fixed-cost/02_pricing.md)
`;
const PAGE2 = `# 値付けの考え方

> 章: 固定費と変動費 ／ 2ページ目 ／ 前のページから: 損益分岐点

値付けの話を続けます。

## 仕組み
値段は、変動費に**上乗せする分（利益と固定費の回収）**を足して決めます。

## 確認問題
1. 値段を下げると、損益分岐点はどう動きますか。

<details>
<summary>解答の例</summary>

上がります。1つ売れるごとに残る額が減るためです。

</details>
`;

async function run() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "notebook-lesson-test-"));
  let browser, server;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    const ch = path.join(ws, "data/learning/sample/chapters");
    fs.mkdirSync(path.join(ch, "figures"), { recursive: true }); fs.mkdirSync(path.join(ch, "01_fixed-cost"));
    fs.writeFileSync(path.join(ws, "data/learning/sample/map.yaml"), "subject: sample\ntitle: 見本\nareas:\n- id: money\n  title: お金の基本\n  topics:\n  - id: fixed-cost\n    title: 固定費と変動費\n    level: 0\n    chapter: sample/chapters/01_fixed-cost.md\n");
    fs.writeFileSync(path.join(ws, "data/learning/review.yaml"), JSON.stringify({
      chapters: { "sample/chapters/01_fixed-cost.md": { next: "2026-12-06", history: [{ date: "2026-12-01", result: "new" }] } },
    }));
    fs.writeFileSync(path.join(ch, "figures/flow.svg"), SVG); fs.writeFileSync(path.join(ch, "01_fixed-cost.md"), LESSON); fs.writeFileSync(path.join(ch, "01_fixed-cost/02_pricing.md"), PAGE2);
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ enabled: [], installed_official: ["learning", "documents"] }));
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace(/^  # dir: .*$/m, "  dir: " + path.join(ws, "data/learning")));
    const probe = net.createServer(); probe.listen(0, "127.0.0.1"); await once(probe, "listening");
    const port = probe.address().port; await new Promise((r) => probe.close(r));
    const origin = "http://127.0.0.1:" + port;
    server = spawn("python3", [path.join(core, "tools/tasks.py"), "serve", port], { cwd: ws, env: { ...ownHome(), BRIDGE_HOME: ws }, stdio: "ignore" });
    for (let i = 0; ; i++) {
      if (server.exitCode !== null || i > 100) throw Error("試験サーバーが起動しませんでした");
      try { const response = await fetch(origin + "/data.js"); await response.arrayBuffer(); if (response.ok) break; } catch {}   // 本文を読み切る（読まないと undici が止まることがある）
      await new Promise((r) => setTimeout(r, 100));
    }
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: "ja-JP" });
    const errors = [];
    page.on("pageerror", (e) => { if (!/ViewTransition/.test(e.message)) errors.push(e.message); });
    page.on("console", (m) => { if (m.type() === "error" && !/favicon/.test(m.text())) errors.push(`${m.text()} ${m.location().url}`); });
    page.setDefaultTimeout(10000);

    // 読み込み中に一覧へ戻って別のページを選んでも、そのページが開く
    let releaseFirst, firstRequested;
    const gate = new Promise((resolve) => { releaseFirst = resolve; });
    const requested = new Promise((resolve) => { firstRequested = resolve; });
    const holdFirst = async (request) => {
      if (!new URL(request.request().url()).searchParams.get("path").endsWith("/01_fixed-cost.md")) return request.continue();
      firstRequested();
      await gate;
      await request.continue();
    };
    await page.route("**/api/learning/lesson?*", holdFirst);
    await page.setViewportSize({ width: 820, height: 1000 });
    await page.goto(origin + "/#/notebook");
    const continueLearning = page.getByRole("button", { name: "続きを学ぶ", exact: true });
    await continueLearning.waitFor();
    assert.equal(await page.locator("#view > .nb-layout:first-child").count(), 1, "質問カードの上に操作行を置かない");
    assert.equal(await page.locator("[data-nb-refresh]").count(), 0);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator(".nb-ask").screenshot({ path: path.join(shots, "notebook.png"), animations: "disabled" });

    await page.evaluate(() => { location.hash = "#/today"; });
    await page.locator('#view[data-route="today"]').waitFor();
    const otherSubject = path.join(ws, "data/learning/other");
    fs.mkdirSync(otherSubject);
    fs.writeFileSync(path.join(otherSubject, "map.yaml"), "subject: other\ntitle: 別の科目\nareas: []\n");
    await page.evaluate(() => { location.hash = "#/notebook"; });
    await page.getByRole("button", { name: "別の科目", exact: true }).waitFor();
    assert.equal(await page.locator("#view > .nb-subjects:first-child + .nb-layout").count(), 1);
    await page.getByRole("button", { name: "見本", exact: true }).click();

    await page.setViewportSize({ width: 820, height: 1000 });
    assert.equal((await continueLearning.textContent()).trim(), "", "カードの操作はアイコンだけで表示する");
    const tip = page.locator("#tooltip.show");
    await continueLearning.hover();
    await tip.filter({ hasText: "この章の続き・隣の話題を AI と学ぶ" }).waitFor();
    await page.locator(".nb-card-main").first().hover();
    await tip.waitFor({ state: "hidden" });
    await page.locator(".nb-card-pages button").last().focus();
    await page.keyboard.press("Tab");
    assert.equal(await continueLearning.evaluate((button) => button === document.activeElement), true);
    await tip.filter({ hasText: "続きを学ぶ" }).waitFor();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator(".nb-card-main").first().click();
    await requested;
    try {
      await page.locator("[data-nbl-close]").click();
      await page.locator(".nb-card-pages button").nth(1).click();
      await page.locator(".nbl[data-mounted] h1", { hasText: "値付けの考え方" }).waitFor();
      assert.match(await page.locator(".nbl-main").textContent(), /値付けの話を続けます/);
    } finally {
      const late = page.waitForResponse((r) => new URL(r.url()).searchParams.get("path")?.endsWith("/01_fixed-cost.md"));
      releaseFirst();
      await late;   // taking the route away while it still answers would send the request past the test server
      await page.unrouteAll({ behavior: "wait" });
    }
    await page.locator("[data-nbl-close]").click();

    // ノートの章のカードから、レッスンの画面が開く
    await page.locator(".nb-card-main").first().click();
    const root = page.locator(".nbl[data-mounted]"); await root.waitFor();
    assert.equal(await root.locator("h1").textContent(), "固定費と変動費");
    assert.match(await root.locator(".nbl-q").textContent(), /売上が増えても/);
    assert.equal(await root.locator(".pb-kpi").count(), 3, "「数字で」が3つ並ぶ");
    assert.match(await root.locator(".nbl-lead").innerHTML(), /<strong>変動費（仕入れなど）<\/strong>/, "かっこで終わる太字も太字になる");
    assert.equal(await root.locator(".nbl-sec h2").first().textContent(), "仕組み");
    assert.equal(await root.locator(".nbl-rail .nbl-terms dt").count(), 1);
    assert.equal(await root.locator(".pb-callout.me").count(), 1, "「現場では」が囲みになる");
    assert.equal(await root.locator(".pb-card").count(), 1, "よくある誤解がカードになる");

    // 動く図解: 図のファイル（SVG）が手順つきのプレーヤーになる。図の中のスクリプトは落とす
    const stp = root.locator(".pb-steps");
    assert.equal(await stp.locator(".pb-bar-seg").count(), 3, "手順の数だけ再生バーが分かれる");
    assert.equal(await stp.locator("[onclick]").count(), 0); assert.equal(await stp.locator("style").count(), 0);
    await stp.locator(".pb-player-big").click();
    await page.waitForFunction(() => document.querySelector(".pb-steps").classList.contains("playing"));
    const diagram = root.locator(".nbl-md ds-diagram");
    await diagram.locator(".dg-canvas svg").waitFor();
    await diagram.locator("select").selectOption("hub");
    await diagram.locator('svg[data-layout="hub"]').waitFor();
    // Mermaid が図になる
    await root.locator(".nbl-md .mermaid svg").waitFor({ timeout: 20000 });
    // 「視差効果を減らす」でも図の大きさを正しく測る（全体の transition-duration: .01ms で、測る途中の値を拾って極端に大きくなっていた）
    await page.emulateMedia({ reducedMotion: "reduce" });
    const reducedWidth = await page.evaluate(async () => {
      const d = document.createElement("div"); d.className = "mermaid"; mmSources.set(d, mmSource(document.querySelector(".nbl-md .mermaid"))); document.body.appendChild(d);
      try { await mermaidDraw(window.mermaid, [d]); return +d.querySelector("svg").getAttribute("viewBox").split(" ")[2]; } finally { d.remove(); }
    });
    assert.ok(reducedWidth > 0 && reducedWidth < 600, `動きを減らす設定でも図が等倍で描ける（幅 ${reducedWidth}）`);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // 試算: つまみを動かすと式の結果が変わる
    const calc = root.locator(".pb-calc"), result = () => calc.locator("[data-r='0']").textContent();
    assert.equal(await result(), "8万円");
    await calc.locator("input[type=range]").evaluate((el) => { el.value = 50; el.dispatchEvent(new Event("input", { bubbles: true })); });
    assert.equal(await result(), "20万円");
    // 確認問題: 選ぶ問題は正解が示され、書く問題は「答えを見る」でその場に出る（図解は止まらない）
    const quiz = root.locator(".nbl-rail .pb-quiz");
    assert.equal(await quiz.locator(".pb-kind").textContent(), "確認問題");
    await quiz.locator(".pb-choice").nth(1).click();
    assert.equal(await quiz.locator(".pb-choice.ok").count(), 1); assert.equal(await quiz.locator(".pb-choice.ng").count(), 1);
    assert.match(await root.locator(".nbl-open .pb-quiz-q").innerHTML(), /<code>損益分岐点<\/code>/);
    await root.locator("[data-nbl-show]").click();
    assert.match(await root.locator(".nbl-open .nbl-ans").textContent(), /利益が出はじめます/);
    assert.ok(await page.evaluate(() => !document.querySelector(".pb-steps").classList.contains("poster")), "答えを見ても、図解は最初の絵に戻らない");
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    await page.waitForTimeout(600); await page.screenshot({ path: path.join(shots, "notebook-lesson.png"), fullPage: true });

    // ページをめくる: 2ページ目（今までの書き方）もそのまま読める。← で戻る
    assert.equal(await root.locator(".nbl-tabs button").count(), 2);
    await root.locator(".nbl-foot [data-nbl-open]").click();
    await page.locator(".nbl[data-mounted] h1", { hasText: "値付けの考え方" }).waitFor();
    assert.match(await page.locator("section.nbl-sec .nbl-md").first().innerHTML(), /<strong>上乗せする分（利益と固定費の回収）<\/strong>/);
    assert.match(await page.locator(".nbl-open .pb-quiz-q").textContent(), /値段を下げると/);
    await page.keyboard.press("ArrowLeft");
    await page.locator(".nbl[data-mounted] h1", { hasText: "固定費と変動費" }).waitFor();
    assert.equal(await page.locator(".nbl-rail .pb-choice.ok").count(), 1, "答えた問題は、戻っても残っている");

    // 資料として開く（編集・書き出しは今までのビューア）→ 閉じて、ノートに戻る
    await page.locator(".nbl-bar [data-doc]").click();
    await page.locator("#drawer.open .md-body").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("[data-nbl-close]").click();
    await page.locator(".nb-card-main").first().waitFor();
    assert.equal(await page.locator(".nbl").count(), 0);

    assert.deepEqual(errors, [], "画面のエラーが無い");
    console.log("notebook-lesson: ok");
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(ws, { recursive: true, force: true });
  }
}
run().catch((e) => { console.error(e); process.exit(1); });
