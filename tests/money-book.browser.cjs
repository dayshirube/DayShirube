// node tests/money-book.browser.cjs <playwright-core> - <money-book のフォルダ> [画像の保存先]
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
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const fixture = {
  v: 1, accounts: [{ id: "cash", name: "財布", open: 10000 }, { id: "bank", name: "銀行", open: 80000 }],
  categories: { out: ["食費", "住居", "外食"], in: ["給与"], biz: ["通信費"] },
  budgets: { default: { total: 120000, cat: { "食費": 35000 } } }, last: { acc: "cash" },
  items: [
    { id: "salary", d: "2026-12-01", k: "in", amt: 240000, cat: "給与", acc: "bank", biz: false, memo: "12月の給与" },
    { id: "food", d: "2026-12-14", k: "out", amt: 2460, cat: "食費", acc: "cash", biz: false, memo: "夕食の買い物" },
    { id: "lunch", d: "2026-12-14", k: "out", amt: 850, cat: "外食", acc: "cash", biz: false, memo: "昼の定食" },
  ],
};

async function checkAnalysis(page, store, iframe, frame) {
  const items = [];
  function entry(date, k, cat, amt, biz = false, memo = "") {
    items.push({ id: String(items.length), d: date, k, cat, amt, biz, memo, acc: "bank", to: k === "move" ? "cash" : null });
  }
  for (let i = 0; i < 6; i++) {
    const m = "2026-" + String(7 + i).padStart(2, "0");
    entry(m + "-01", "in", "給与", [265000, 260000, 280000, 270000, 280000, 280000][i]);
    entry(m + "-03", "out", "住居", 72000, false, "定例の住居費");
    if (i < 4) entry(m + "-07", "out", "食費", [29000, 36000, 33500, 31000][i]);
    entry(m + "-11", "out", "外食", [8400, 13000, 14200, 10000, 12500, 10500][i]);
    entry(m + "-13", "out", "交通", [5800, 7600, 5000, 6500, 6000, 9000][i], false, "乗車料金");
    entry(m + "-22", "out", i >= 4 ? "食費" : "買い物", [18000, 46000, 26000, 53000, 22000, 91000][i]);
  }
  for (const [date, amount, memo] of [
    ["11-02", 5500, "お米と調味料"], ["11-06", 6400, "週末の食材"], ["11-10", 7200, "まとめ買い"], ["11-14", 4900, "野菜と果物"],
    ["12-01", 4800, "野菜と果物"], ["12-04", 7400, "週末の食材"], ["12-08", 5900, "お米と調味料"], ["12-12", 8600, "まとめ買い"], ["12-15", 3800, "生鮮食品"],
  ]) entry("2026-" + date, "out", "食費", amount, false, memo);
  entry("2026-11-05", "out", "図書", 4500);
  entry("2026-11-26", "in", "臨時収入", 35000);
  entry("2026-12-10", "out", "日用品", 8000);
  entry("2026-12-08", "out", "食費", 4200, true, "事業用の食材");
  entry("2026-12-10", "move", "", 1000000);
  const data = { ...fixture, items, recurring: [{ id: "plan", start: "2026-08", day: 8, name: "未記録", values: { amt: 100000, k: "out" } }] };
  write(store, data);
  await page.reload();
  const el = s => frame.locator(s);
  const click = s => el(s).click();
  async function chooseTrend(name) {
    const picker = el("#trendMode");
    await picker.getByRole("button").click();
    await picker.getByRole("option", { name, exact: true }).click();
  }
  await el('#list [data-id]').first().waitFor();
  await el("#amt").fill("123");
  await click('#ledgerView [data-v="analysis"]');
  await click('#scope [data-v="home"]');
  const amount = field => el("#analysisTotals ." + field + " b").innerText();
  const delta = field => el("#analysisTotals ." + field + " small").innerText();
  assert.equal(await amount("expense"), "¥130,000");
  const patterns = el("#observedRows");
  assert.equal(await patterns.locator("li").count(), 2);
  assert.match(await patterns.innerText(), /定例の住居費[\s\S]*2026年7月〜2026年11月（5回）[\s\S]*毎月 ¥72,000/);
  assert.match(await patterns.innerText(), /乗車料金[\s\S]*¥5,000〜¥7,600/);
  assert.equal(await amount("income"), "¥280,000");
  assert.equal(await amount("net"), "¥150,000");
  assert.equal(await delta("expense"), "前月差 +¥11,000");
  assert.equal(await delta("income"), "前月差 ¥0");
  assert.match(await el("#analysisPeriod").innerText(), /12月1日〜15日.*11月1日〜15日/);
  assert.match(await el("#categoryFinding").innerText(), /日用品.*8,000円増/);
  const olderCategory = el("#categoryChart tr").filter({hasText: "図書"});
  assert.deepEqual(await olderCategory.locator("td").allTextContents(), ["¥0", "-¥4,500"]);
  if (process.argv[5]) await page.locator(iframe).screenshot({path: path.join(process.argv[5], "analysis.png")});
  await chooseTrend("カテゴリ別支出");
  const stack = el("#categoryTrend");
  assert.equal(await stack.locator(".stack-month").count(), 6);
  assert.match(await stack.locator(".stack-detail").innerText(), /130,000円/);
  const stackFood = stack.locator(".stack-values li").filter({hasText:"食費"});
  assert.match(await stackFood.innerText(), /30,500円/);
  await stack.locator(".stack-month").nth(4).click();
  assert.match(await stackFood.innerText(), /46,000円/);
  await stackFood.getByRole("button").click();
  assert.match(await el("#detailComparison").innerText(), /46,000/);
  assert.match(await el("#detailComparison").innerText(), /11月1日〜30日/);
  await click("#closeCategory");
  await chooseTrend("収入と支出");
  const detail = el("#categoryDetail");
  const category = name => frame.getByRole("button", { name: name + "の詳細", exact: true });
  const metrics = label => detail.getByRole("rowheader", {name: label, exact: true}).locator("..").locator("td").allTextContents();
  await category("食費").focus();
  await page.keyboard.press("Enter");
  await detail.waitFor();
  assert.match(await detail.innerText(), /私用の支出/);
  assert.deepEqual(await metrics("支出合計"), ["¥30,500", "¥24,000"]);
  assert.deepEqual(await metrics("件数"), ["5件", "4件"]);
  assert.deepEqual(await metrics("1件平均"), ["¥6,100", "¥6,000"]);
  const selectedList = el("#detailLists section").first();
  assert.deepEqual(await selectedList.locator("li:visible b").allTextContents(), ["¥8,600", "¥7,400", "¥5,900"]);
  if (process.argv[5]) await detail.screenshot({path: path.join(process.argv[5], "category-detail.png")});
  await selectedList.locator("summary").click();
  assert.deepEqual(await selectedList.locator("li:visible b").allTextContents(), ["¥8,600", "¥7,400", "¥5,900", "¥4,800", "¥3,800"]);
  await page.keyboard.press("Escape");
  assert.ok(await category("食費").evaluate(node => node === document.activeElement));
  await olderCategory.locator("td").last().click();
  assert.deepEqual(await metrics("件数"), ["0件", "1件"]);
  assert.deepEqual(await metrics("1件平均"), ["—", "¥4,500"]);
  await click("#closeCategory");
  await click('#monthlyChart [data-index="4"]');
  assert.match(await el("#chartDetail").innerText(), /2026年11月.*315,000.*141,000/);
  await click('#scope [data-v="all"]');
  assert.equal(await amount("expense"), "¥134,200");
  await click('#scope [data-v="biz"]');
  assert.equal(await amount("net"), "-¥4,200");
  assert.ok(await el("#observedRecurring").isHidden());
  assert.match(await delta("expense"), /比較期間の記録なし/);
  assert.equal(await el("#categoryChart tbody tr").count(), 1);
  await category("食費").click();
  assert.deepEqual(await metrics("支出合計"), ["¥4,200", "—"]);
  assert.deepEqual(await metrics("件数"), ["1件", "—"]);
  assert.match(await el("#detailLists").innerText(), /事業用の食材/);
  assert.match(await el("#detailLists").innerText(), /未記録/);
  await click("#closeCategory");
  await click('#month [data-m="-1"]');
  assert.equal(await amount("expense"), "—");
  await click('#scope [data-v="home"]');
  assert.equal(await amount("income"), "¥315,000");
  assert.match(await el("#analysisPeriod").innerText(), /11月1日〜30日.*10月1日〜31日/);
  await click('#month [data-m="1"]');
  await click('#month [data-m="1"]');
  assert.equal(await amount("income"), "—");
  assert.match(await el("#analysisPeriod").innerText(), /集計開始前/);
  await click('#month [data-m="-1"]');
  // 狭い画面でも両方のグラフと金額を読める。
  await page.setViewportSize({width: 440, height: 900});
  assert.ok(await el("#analysis").evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await category("食費").click();
  assert.ok(await detail.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await click("#closeCategory");
  await click('#ledgerView [data-v="ledger"]');
  assert.equal(await el("#amt").inputValue(), "123");
  assert.deepEqual(JSON.parse(fs.readFileSync(store)), data);

  // 3月30日の前月比較は、うるう年の2月末まで。前月末の支出も含める。
  await page.clock.setFixedTime(new Date("2028-03-30T12:00:00+09:00"));
  const custom = '交通 & "通勤"';
  entry("2028-02-29", "out", custom, 3300);
  entry("2028-03-30", "out", custom, 3200, false, "精算 <確認済み>");
  entry("2028-03-31", "out", custom, 9900);
  write(store, data);
  await page.reload();
  await click('#ledgerView [data-v="analysis"]');
  assert.match(await el("#analysisPeriod").innerText(), /3月1日〜30日.*2月1日〜29日/);
  assert.equal(await delta("expense"), "前月差 -¥100");
  await category(custom).click();
  assert.deepEqual(await metrics("支出合計"), ["¥3,200", "¥3,300"]);
  assert.match(await detail.innerText(), /精算 <確認済み>/);
  await click("#closeCategory");
  await click('#scope [data-v="biz"]');
  assert.match(await el("#monthlyChart").innerText(), /この6か月に記録された収入・支出はありません/);
  await chooseTrend("カテゴリ別支出");
  assert.match(await stack.innerText(), /この期間の記録はありません/);
}

async function run() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "money-book-test-"));
  let server, browser;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    fs.cpSync(pack, path.join(ws, "packs/money-book"), { recursive: true });
    write(path.join(ws, "data/packs.yaml"), { enabled: ["money-book"], installed_official: [] });
    const store = path.join(ws, "data/pack-store/money-book.json");
    fs.mkdirSync(path.dirname(store));
    write(store, fixture);
    const saved = () => JSON.parse(fs.readFileSync(store));
    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise(done => probe.close(done));
    const origin = "http://127.0.0.1:" + port;
    server = spawn("python3", [path.join(__dirname, "pack-browser-server.py"), "serve", String(port)], {
      cwd: ws, env: { ...ownHome(), BRIDGE_HOME: ws }, stdio: "ignore",
    });
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 }, locale: "ja-JP", timezoneId: "Asia/Tokyo", reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.clock.setFixedTime(new Date("2026-12-15T12:00:00+09:00"));
    page.setDefaultTimeout(7000);
    for (let attempts = 0; ; attempts++) {
      try {
        const response = await fetch(origin + "/data.js");
        await response.arrayBuffer();
        if (response.ok) break;
      } catch {}
      if (attempts === 80 || server.exitCode !== null) throw Error("試験サーバーが起動しませんでした");
      await new Promise(done => setTimeout(done, 100));
    }
    await page.goto(origin + "/#/money-book");
    const iframe = 'iframe[data-pack-frame="money-book"]';
    const frame = page.frameLocator(iframe);
    const el = selector => frame.locator(selector);
    const click = selector => el(selector).click();
    const fill = (selector, value) => el(selector).fill(value);
    const pick = async (root, value) => { await click(root + " .ds-pick-btn"); await click(root + ' [data-v="' + value + '"]'); };
    const afterWrite = async action => {
      await Promise.all([page.waitForResponse(res => res.url().endsWith("/api/pack-store") && res.request().postDataJSON().action === "set" && res.ok()), action()]);
    };
    const createRecurring = async (name, amount, category, day) => {
      await fill("#amt", amount);
      await fill("#memo", name);
      await pick("#acc", "bank");
      await pick("#cat", category);
      await click("#makeRecurring");
      await fill("#payDay", day);
      await afterWrite(() => click("#confirmSaved"));
      await el("#savedDialog").waitFor({ state: "hidden" });
    };

    // v1 の明細から型を作る。型の呼び出し・書き換えは新しい明細だけに効く。
    await click('[data-id="lunch"]');
    await click("#makeTemplate");
    await afterWrite(() => click("#confirmSaved"));
    await click("[data-template]");
    assert.equal(await el("#amt").inputValue(), "850");
    assert.equal(await el("#date").inputValue(), "2026-12-15");
    assert.equal(await el("#cat .ds-pick-btn b").innerText(), "外食");
    await fill("#amt", "900");
    await afterWrite(() => click("#submit"));
    assert.deepEqual(saved().items.slice(0, 3), fixture.items);
    assert.equal(saved().items[3].amt, 900);
    assert.equal(saved().templates[0].values.amt, 850);
    assert.equal(saved().v, 2);

    await createRecurring("家賃", "68000", "住居", "10");
    await el("#biz").check();
    await createRecurring("クラウド月額", "1500", "通信費", "31");
    await el("#biz").uncheck();
    const book = name => frame.getByRole("button", { name: name + "を記録する" });
    assert.equal(await el("#kOut").innerText(), "¥4,210");
    await afterWrite(() => book("家賃").dblclick());
    assert.equal(saved().items.filter(x => x.repeatId).length, 1);
    await page.reload();
    await el("#recurring .ds-tag").waitFor();
    assert.equal(await book("家賃").count(), 0);
    assert.equal(await el("#kOut").innerText(), "¥72,210");
    await click('#scope [data-v="biz"]');
    assert.doesNotMatch(await el("#recurring").innerText(), /家賃/);
    assert.equal(await el("#kOut").innerText(), "¥0");
    await click('#scope [data-v="all"]');

    if (process.argv[5]) {
      const shot = name => page.locator(iframe).screenshot({ path: path.join(process.argv[5], name) });
      await el("#amt").blur();
      await shot("screen.png");
      await click("#month .ds-pick-btn");
      await el("#month .ds-month-grid").waitFor();
      await page.waitForTimeout(180);
      await shot("month.png");
      await page.keyboard.press("Escape");
    }
    const step = n => click('#month [data-m="' + n + '"]');
    await step(-1);
    assert.equal(await el("#recurringCard").isVisible(), false);
    await step(1); await step(1); await step(1);
    assert.match(await el("#recurring").innerText(), /2月28日/);

    // 保存失敗後の再試行。成功するまで支出と残高を増減させない。
    await page.route("**/api/pack-store", async route => {
      if (route.request().postDataJSON()?.action === "set") {
        await route.fulfill({ status: 400, json: { error: "試験用の保存失敗" } });
      } else await route.continue();
    });
    await book("クラウド月額").click();
    await frame.getByRole("status").filter({hasText: "保存できませんでした"}).waitFor();
    assert.equal(await el("#kOut").innerText(), "¥0");
    await page.unroute("**/api/pack-store");
    await afterWrite(() => book("クラウド月額").click());
    const feb = saved().items.find(item => item.repeatMonth === "2027-02");
    assert.equal(feb.d, "2027-02-28");
    await click('[data-id="' + feb.id + '"]');
    await fill("#amt", "1450");
    await afterWrite(() => click("#submit"));
    assert.equal(saved().items.find(x => x.id === feb.id).repeatMonth, "2027-02");
    assert.equal(await book("クラウド月額").count(), 0);

    // 記録から定期支出を作ると翌月開始。うるう年にも支払日が収まる。
    await click('[data-id="' + feb.id + '"]');
    await click("#makeRecurring");
    assert.equal(await el("#firstMonth").inputValue(), "2027-03");
    await click("#dismissSaved");
    await click("#cancelEdit");
    await click("#month .ds-pick-btn");
    await click('#month [data-y="1"]');
    await click('#month [data-v="2028-02"]');
    assert.match(await el("#recurring").innerText(), /2月29日/);

    await click("#openSettings");
    await el("#savedList .repeat-row").filter({hasText:"家賃"}).getByRole("button", {name:"削除"}).click();
    await afterWrite(() => click('.ds-modal [data-r="1"]'));
    await click("#closeSettings");
    assert.equal(saved().recurring.length, 1);
    assert.ok(saved().items.some(x => x.memo === "家賃"));

    // 同じ版を読み込んだ二つの保存は、片方だけが成功する。
    const expected = saved();
    const request = marker => page.request.post(origin + "/api/pack-store", {
      headers: { "X-Focus": "1" }, data: { id: "money-book", action: "set", expected, value: { ...expected, marker } },
    });
    const responses = await Promise.all([request(1), request(2)]);
    assert.deepEqual(responses.map(r => r.status()).sort(), [200, 409]);
    await checkAnalysis(page, store, iframe, frame);
    // 関連付けた資料はサイドバーの家計簿を開いた直後に出る。確認中の明細で記帳しない。
    const links = path.join(ws, "data/pack-reports");
    const docs = path.join(ws, "data/docs");
    fs.mkdirSync(links, {recursive:true});
    fs.mkdirSync(docs, {recursive:true});
    fs.writeFileSync(path.join(docs, "sample-statement.html"), "<h1>試験口座の明細</h1>");
    const registry = path.join(links, "money-book.json");
    write(registry, {"money-book": {file:"sample-statement.html", title:"口座明細", screen_title:"記帳・分析"}});
    const ledgerBefore = saved();
    await page.reload();
    await page.frameLocator("iframe[data-pack-report]").getByRole("heading", {name:"試験口座の明細"}).waitFor();
    await page.getByRole("button", {name:"記帳・分析",exact:true}).click();
    await el("#amt").fill("321");
    await page.getByRole("button", {name:"口座明細",exact:true}).click();
    await page.getByRole("button", {name:"記帳・分析",exact:true}).click();
    assert.equal(await el("#amt").inputValue(), "321");
    assert.deepEqual(saved(), ledgerBefore);
    write(registry, {"money-book": {file:"missing.html"}});
    await page.reload();
    await el("#amt").waitFor();
    assert.equal(await page.locator("iframe[data-pack-report]").count(), 0);
    assert.deepEqual(errors, []);
    console.log("家計簿 — 記帳、月次分析、関連付けた明細の初期表示と切り替えを確認");
  } finally {
    if (browser) await browser.close();
    if (server && server.exitCode === null) { const stopped = once(server, "exit"); server.kill(); await stopped; }
    fs.rmSync(ws, { recursive: true, force: true });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
