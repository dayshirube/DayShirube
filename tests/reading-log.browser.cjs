// node tests/reading-log.browser.cjs <playwright-core> <テスト専用 Chromium または ->
// 一時ワークスペースでストアから導入し、実際の画面と API を通して読書を記録する。
const assert = require("node:assert/strict");
const {execFileSync, spawn} = require("node:child_process");
const {once} = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const {setTimeout: delay} = require("node:timers/promises");
const launchChromium = require("./browser-launch.cjs");

async function availablePort() {
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function waitForServer(origin, server) {
  for (let i = 0; i < 120 && server.exitCode === null; i++) {
    try {
      if ((await fetch(origin + "/packs.js")).ok) return;
    } catch {}
    await delay(150);
  }
  throw Error("試験サーバーが起動しませんでした");
}

(async () => {
  const app = path.resolve(__dirname, "..");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "reading-log-test-"));
  const ws = path.join(temp, "workspace"), testHome = path.join(temp, "home");
  let browser, server, serverLog = "";
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, {recursive:true});
    fs.mkdirSync(testHome);
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({installed_official:[], enabled:[], catalogs:[]}));
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace("pack_welcome: true", "pack_welcome: false"));
    const port = await availablePort();
    const origin = `http://127.0.0.1:${port}`;
    // 個人設定は隔離しつつ、ユーザー領域に入れた PyYAML も読み込めるようにする。
    const pythonLibs = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], {encoding:"utf8"}).trim();
    server = spawn("python3", [path.join(app, "tools/tasks.py"), "serve", String(port)], {
      cwd:ws, env:{PATH:process.env.PATH, HOME:testHome, USERPROFILE:testHome, BRIDGE_HOME:ws,
        BRIDGE_AUTORELOAD:"0", PYTHONUTF8:"1", PYTHONUSERBASE:pythonLibs}, stdio:["ignore", "ignore", "pipe"],
    });
    server.stderr.on("data", chunk => { serverLog = (serverLog + chunk).slice(-3000); });
    await waitForServer(origin, server);
    browser = await launchChromium();
    const page = await browser.newPage({viewport:{width:1340, height:920}, reducedMotion:"reduce", locale:"ja-JP"});
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.stack || e.message));
    const api = () => fetch(origin + "/api/reading-log", {headers:{"X-Focus":"1"}});
    const state = async () => {
      const response = await api(); assert.equal(response.status, 200);
      return response.json();
    };
    const main = page.locator(".rl-main"), dialog = page.locator("dialog.rl-editor[open]");
    const field = name => dialog.locator(`[name="${name}"]`);
    const button = (container, name) => container.getByRole("button", {name, exact:true});
    const commit = async label => {
      await button(dialog, label).click();
      await dialog.waitFor({state:"detached"});
    };
    const title = "架空の散歩帳", note = "道ばたの落ち葉を一枚ずつ比べてみる。", next = "次は四季の章から";
    const nav = page.locator('#nav a[data-route="reading-log"]');
    const store = page.locator('[data-pk-doc="reading-log"]');
    async function install() {
      await page.goto(origin + "/#/packs");
      await Promise.all([page.waitForNavigation(), store.locator("[data-pack-install]").click()]);
      await nav.waitFor({state:"visible"});
      await page.locator(".sidebar-dock").hover({position:{x:2, y:250}});
      await nav.click();
      await page.mouse.move(700, 500);
      await main.locator(".rl-hero").waitFor();
    }

    assert.equal((await api()).status, 404);
    await install();
    await main.getByRole("heading", {name:"最初の一冊を、本棚へ。"}).waitFor();
    assert.deepEqual(await state(), {revision:0, goal:3, goalRev:0, books:[]});

    // 書名で探して、候補から書誌を入れる（外部の検索は試験用の答えに差し替える）。
    await page.route("**/api/reading-search?*", request => request.fulfill({json:{status:"ok", candidates:[{
      title, author:"散歩会", publisher:"架空書房", published:"2024-05", totalPages:120, isbn:"9784000000002", coverUrl:"",
      pressReviews:[{source:"架空新聞", reviewer:"", date:"2024-06-01", link:""}]}]}}));
    await button(main, "本を登録する").click();
    await field("lookup").fill("散歩帳");
    await field("lookup").press("Enter");
    await dialog.locator("[data-ed-pick]").click();
    assert.equal(await field("title").inputValue(), title);
    assert.equal(await field("totalPages").inputValue(), "120");
    await field("intention").fill("散歩で見つけた植物を覚えたい");
    await dialog.locator('label:has(input[value="ochre"])').click();
    await commit("本棚に追加");
    await main.locator(".rl-queue-row").getByText(title, {exact:true}).last().waitFor();
    const book = (await state()).books[0];
    assert.deepEqual([book.status, book.color, book.isbn, book.publisher, book.pressReviews.length], ["queued", "ochre", "9784000000002", "架空書房", 1]);

    // ワンタップで今日の読書を記録し、あとからひと言を足す。
    await button(main, "読み始める").click();
    await button(main, "今日読んだ").click();
    await button(main, "ひと言を残す").click();
    await field("note").fill("今日は表紙だけ眺めた。");
    await button(dialog, "メモを保存").click();
    await dialog.getByRole("heading", {name:"本の詳細"}).waitFor();
    await dialog.getByRole("button", {name:"閉じる", exact:true}).click();
    const today = (await state()).books[0].sessions[0].date;
    const yesterday = new Date(Date.parse(today + "T00:00:00Z") - 86400000).toISOString().slice(0,10);
    assert.equal((await state()).books[0].sessions[0].note, "今日は表紙だけ眺めた。");

    await button(main, "ページも記録").click();
    await field("date").fill(yesterday);
    await field("page").fill("47");
    await field("note").fill(note);
    await field("next").fill(next);
    await commit("記録を保存");
    await main.locator(".rl-hero-hint").getByText(next, {exact:false}).waitFor();
    await button(main, "週の目標を変更").click();
    await dialog.locator('label:has(input[name="goal"][value="4"])').click();
    await commit("目標を保存");
    assert.match(await main.locator(".rl-week-total").innerText(), /目標 4 日/);

    // 10分タイマーは画面を読み直しても続き、途中で終えると読んだ時間を記録に入れる。
    await button(main, "10分だけ読む").click();
    await main.locator(".rl-timer [data-rl-timer-left]").waitFor();
    await page.reload();
    await main.locator(".rl-timer").getByText(title).waitFor();
    await button(main, "ここまでで記録").click();
    assert.equal(await field("minutes").inputValue(), "1");
    await button(dialog, "キャンセル").click();
    assert.equal(await main.locator(".rl-timer").count(), 0);

    // 昨日のメモが今日の振り返りに届き、思い出せたら1週間後へ。
    await button(main, "思い出してみる").click();
    await button(main, "メモをめくる").waitFor();
    assert.ok(!(await main.locator(".rl-lib-recall").innerText()).includes(note), "めくる前に答えを表示しない");
    await button(main, "メモをめくる").click();
    await main.locator(".rl-lib-answer").getByText(note, {exact:true}).waitFor();
    await button(main, "覚えていた").click();
    await main.getByRole("heading", {name:"いま振り返るものはありません"}).waitFor();
    const recalled = (await state()).books[0].sessions.find(s => s.note === note).recall;
    assert.deepEqual([recalled.step, recalled.last], [1, today]);

    // 抜き書きと、写真の表紙。
    await button(main, "読書の机").click();
    await main.locator(".rl-hero-title-link").click();
    await button(dialog, "抜き書きを足す").click();
    await field("text").fill("足元の小さな緑にも名前がある。");
    await field("page").fill("33");
    await button(dialog, "抜き書きを保存").click();
    await dialog.locator(".rl-ed-quotes").getByText("足元の小さな緑にも名前がある。").waitFor();
    await button(dialog, "本を編集").click();
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAMCAIAAADQ/GvKAAAAEklEQVR4nGOwyQvAihhGJdARAOtWXcE2VB2FAAAAAElFTkSuQmCC", "base64");
    await dialog.locator("[data-ed-photo]").setInputFiles({name:"cover.png", mimeType:"image/png", buffer:png});
    await dialog.locator(".rl-ed-preview img").waitFor();
    await button(dialog, "変更を保存").click();
    await dialog.getByRole("heading", {name:"本の詳細"}).waitFor();
    await dialog.getByRole("button", {name:"閉じる", exact:true}).click();
    await main.locator(".rl-hero-book img").waitFor();
    const covers = await (await fetch(origin + "/api/reading-covers", {headers:{"X-Focus":"1"}})).json();
    assert.match(covers.covers[book.id], /^data:image\/jpeg;base64,/);

    await page.setViewportSize({width:390, height:844});
    const checkWidth = async el => assert.ok(await el.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    await checkWidth(main);
    await button(main, "ページも記録").click();
    await checkWidth(dialog);
    await field("finished").check();
    await button(dialog, "記録を保存").click();
    await dialog.locator('[name="text"]').waitFor();
    await checkWidth(dialog);
    await dialog.locator(".rl-aw-memories").getByText("今日は表紙だけ眺めた。", {exact:true}).waitFor();
    await dialog.locator(".rl-aw-memories").getByText(note, {exact:true}).waitFor({state:"attached"});
    const afterword = "次の散歩では、足元を見る時間をつくりたい。";
    await field("text").fill(afterword);
    await field("passage").fill("最終章の並木道");
    await button(dialog, "あとがきを保存").click();
    await dialog.locator(".rl-aw-prose").getByText(afterword, {exact:true}).waitFor();
    await commit("完了");
    const finished = (await state()).books[0];
    assert.deepEqual([finished.page, finished.status, finished.finishes, finished.afterword.text], [120, "finished", [today], afterword]);
    await main.locator('[data-rl-tab="review"]').click();
    await main.locator(".rl-keepsake").click();
    await dialog.locator(".rl-aw-prose").getByText(afterword, {exact:true}).waitFor();
    await commit("完了");
    await main.locator('[data-rl-tab="activity"]').click();
    await main.locator(".rl-ac-wall [data-rl-ac-book]").waitFor();
    await main.locator(".rl-ac-entry").first().click();
    await dialog.getByRole("heading", {name:"本の詳細"}).waitFor();
    assert.equal(await dialog.locator('a[href^="https://bookmeter.com/search?"]').count(), 1);
    await dialog.locator(".rl-reception-press").getByText("架空新聞").waitFor();
    await dialog.getByRole("button", {name:"閉じる", exact:true}).click();
    await main.locator('[data-rl-tab="shelf"]').click();
    await main.locator('[data-rl-lib-status="finished"]').click();
    await main.getByRole("searchbox").fill("散歩会");
    await button(main, title + "の詳細").click();
    await dialog.getByText("120 / 120 ページ", {exact:true}).waitFor();
    await dialog.getByText(note, {exact:true}).waitFor();
    await dialog.getByRole("button", {name:"閉じる", exact:true}).click();
    await checkWidth(main);

    // 別の画面で同じ項目が変わったら知らせ、入力を残したまま、もう一度保存できる。
    await button(main, "読書の机").click();
    await button(main, "週の目標を変更").click();
    const current = await state();
    const changed = await fetch(origin + "/api/reading-log", {method:"POST", headers:{"X-Focus":"1"},
      body:JSON.stringify({action:"goal", revision:current.revision, goal:5})});
    assert.equal(changed.status, 200);
    await dialog.locator('label:has(input[name="goal"][value="6"])').click();
    await button(dialog, "目標を保存").click();
    await dialog.getByRole("alert").getByText(/別の画面/).waitFor();
    assert.equal((await state()).goal, 5);
    await commit("目標を保存");
    await main.locator(".rl-week-total").getByText(/目標 6 日/).waitFor();
    const saved = await state();

    await page.setViewportSize({width:1340, height:920});
    await page.goto(origin + "/#/packs?tab=installed");
    // The switch only pauses a built-in pack. Removing it is in the "…" menu, with a question first.
    const card = page.locator('.pk-row[data-pk-doc="reading-log"]');
    await card.getByLabel("「読書記録」のその他の操作").click();
    await card.getByRole("button", {name:"外す"}).click();
    const ask = page.getByRole("dialog").filter({hasText:"「読書記録」を外しますか？"});
    await ask.getByText("記録は残ります。").waitFor();
    await Promise.all([page.waitForNavigation(), ask.getByRole("button", {name:"外す", exact:true}).click()]);
    await page.waitForFunction(() => D.packs.find(p => p.id === "reading-log")?.owned === false);
    assert.equal(await card.count(), 0, "外したパックはマイパックに出ない");
    assert.equal((await api()).status, 404);
    await install();
    assert.deepEqual(await state(), saved, "外して再び入れた本棚・メモ・目標が一致する");
    await main.locator('[data-rl-tab="shelf"]').click();
    await button(main, title + "の詳細").waitFor();
    assert.deepEqual(errors, []);
    console.log("読書記録: 導入、本探し、今日読んだ、タイマー、振り返り、抜き書き、表紙の写真、読了、競合後の再保存、再導入、スマホ幅を確認");
  } catch (error) {
    console.error(serverLog);
    throw error;
  } finally {
    await browser?.close();
    if (server && server.exitCode === null && server.signalCode === null) {
      const stopped = once(server, "exit"); server.kill(); await stopped;
    }
    fs.rmSync(temp, {recursive:true, force:true});
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
