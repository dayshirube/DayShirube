// node tests/focus-timer.browser.cjs <playwright-core> - <focus-timer のフォルダ> [画像の保存先]
// 集中タイマー（公式の置き場のパック）: 計る・この1回でやること・浮かんだこと・ふりかえり・段取り・集中モード・閉じても続く・記録の直し・設定・明暗とスマホ幅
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
const MIN = 60000;
const NOW = new Date("2026-12-15T09:00:00+09:00");

const history = [];
for (let i = 1; i <= 13; i++) {
  const date = `2026-12-${String(15 - i).padStart(2, "0")}`;
  const n = [3, 5, 2, 0, 6, 4, 1, 0, 7, 3, 2, 5, 4][i - 1];
  for (let k = 0; k < n; k++) {
    const h = [9, 10, 11, 14, 15, 16, 20][k];
    history.push({ id: `h${i}-${k}`, date, start: `${String(h).padStart(2, "0")}:10`, end: `${String(h).padStart(2, "0")}:35`, min: 25,
      task: k % 2 ? "REL-2" : "REL-1", title: k % 2 ? "紹介記事を書く" : "利用者に公開する", note: k === 0 ? "見出しを決めた" : "" });
  }
}

async function run() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "focus-timer-test-"));
  let server, browser;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    fs.cpSync(pack, path.join(ws, "packs/focus-timer"), { recursive: true });
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ enabled: ["focus-timer"], installed_official: [] }));
    fs.writeFileSync(path.join(ws, "data/projects/release.yaml"), `id: release
name: 公開準備
prefix: REL
status: active
tasks:
  - id: REL-1
    title: 利用者に公開する
    status: doing
    priority: high
  - id: REL-2
    title: 紹介記事を書く
    status: todo
  - id: REL-3
    title: 終わったこと
    status: done
`);
    const store = path.join(ws, "data/pack-store/focus-timer.json");
    fs.mkdirSync(path.dirname(store));
    // 初版（v1）の記録を読めるか
    fs.writeFileSync(store, JSON.stringify({ log: [{ date: "2026-12-14", time: "21:30", task: "REL-1", title: "利用者に公開する" }] }));
    const saved = () => JSON.parse(fs.readFileSync(store, "utf8"));
    const until = async (pred, why) => { for (let i = 0; i < 100; i++) { try { if (pred(saved())) return; } catch {} await new Promise((d) => setTimeout(d, 50)); } assert.fail(why); };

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
    const iframe = 'iframe[data-pack-frame="focus-timer"]';
    const errors = [];
    const open = async (opts = {}) => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: "ja-JP", timezoneId: "Asia/Tokyo", reducedMotion: "reduce", ...opts });
      page.on("pageerror", (e) => errors.push(e.message));
      // 単一プロセスの試験用ブラウザは音を鳴らすと落ちることがあるので、音の部品は鳴らしたことだけ数える
      await page.addInitScript(() => {
        window.__chimes = 0;
        window.AudioContext = class { constructor() { this.state = "running"; this.currentTime = 0; this.destination = {}; }
          resume() {} createOscillator() { window.__chimes++; return { frequency: {}, connect: (g) => g, start() {}, stop() {} }; }
          createGain() { return { gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} }, connect: (x) => x, disconnect() {} }; }
          get sampleRate() { return 8000; } createBuffer(c, n) { const d = new Float32Array(n); return { getChannelData: () => d }; }
          createBufferSource() { window.__ambient = (window.__ambient || 0) + 1; return { connect: (x) => x, start() {}, stop() {} }; }
          createBiquadFilter() { return { frequency: { value: 0 }, Q: { value: 0 }, connect: (x) => x }; } };
      });
      page.setDefaultTimeout(8000);
      return page;
    };
    const waitSaved = (page, pred) => page.waitForResponse((res) => res.url().endsWith("/api/pack-store") && res.request().postDataJSON().action === "set" && res.ok())
      .then(async () => { for (let i = 0; i < 40 && !pred(saved()); i++) await new Promise((d) => setTimeout(d, 50)); assert.ok(pred(saved()), "保存されていません"); });

    // 1. 計る
    const page = await open();
    await page.clock.install({ time: new Date(NOW.getTime() - 1000) });
    await page.clock.pauseAt(NOW);
    await page.goto(origin + "/#/focus-timer");
    let f = page.frameLocator(iframe);
    await f.locator("#clock").filter({ hasText: "25:00" }).waitFor();
    await until((d) => d.v === 3, "古い形を今の形で保存し直す");
    assert.equal(saved().sessions[0].start, "21:05");
    await f.locator("#taskPick .ds-pick-btn").click();
    const opts = await f.locator("#taskPick .ds-pick-opt").allInnerTexts();
    assert.ok(opts.some((x) => x.includes("REL-1")) && !opts.some((x) => x.includes("REL-3")), "終わったタスクは出さない");
    await f.locator("#taskPick .ds-pick-opt", { hasText: "REL-1" }).click();
    await waitSaved(page, (d) => d.run.task === "REL-1");
    // この1回でやること
    await f.locator("#intent").fill("公開手順の確認表を作る");
    await Promise.all([waitSaved(page, (d) => d.run.intent === "公開手順の確認表を作る"), f.locator("#intent").press("Enter")]);
    assert.ok(await f.locator("#park").isHidden(), "始める前は浮かんだことの欄を出さない");
    await Promise.all([waitSaved(page, (d) => d.run.end === NOW.getTime() + 25 * MIN), f.locator("#start").click()]);
    await page.clock.runFor(10 * MIN);
    await f.locator("#clock").filter({ hasText: "15:00" }).waitFor();
    assert.match(await f.locator("#endsAt").innerText(), /09:25 に終わる/);
    assert.equal(await f.locator("#intentShow").innerText(), "公開手順の確認表を作る");
    assert.ok(await f.locator("#intent").isHidden(), "集中中は書き換えずに見せる");
    // 浮かんだことを書き留めて集中に戻る（/ で欄へ）
    await f.locator("body").press("/");
    await f.locator("#parkInput").pressSequentially("請求書の件を確認");
    await Promise.all([waitSaved(page, (d) => d.inbox.length === 1 && d.run.parked === 1), f.locator("#parkInput").press("Enter")]);
    assert.equal(saved().inbox[0].task, "REL-1");
    assert.match(await f.locator("#inboxList").innerText(), /請求書の件を確認/);
    // 集中モード
    await f.locator("body").press("f");
    assert.ok(await f.locator("body.ft-immersive").count(), "F で集中モード");
    assert.ok(await f.locator(".ft-aside").isHidden(), "集中モードでは横の欄を隠す");
    if (shots) await page.locator(iframe).screenshot({ path: path.join(shots, "immersive.png") });
    await f.locator("body").press("Escape");
    assert.equal(await f.locator("body.ft-immersive").count(), 0, "Esc で戻る");
    if (shots) await page.locator(iframe).screenshot({ path: path.join(shots, "timer-running.png") });
    await page.clock.runFor(15 * MIN + 1000);
    await f.locator("#reflect").waitFor();
    await until((d) => d.sessions.length === 2 && d.run.phase === "short", "集中の1回が保存されていません");
    const s = saved().sessions.at(-1);
    assert.deepEqual([s.date, s.start, s.end, s.min, s.task, s.intent, s.parked], ["2026-12-15", "09:00", "09:25", 25, "REL-1", "公開手順の確認表を作る", 1]);
    assert.equal(await f.locator("#phaseLabel").innerText(), "短い休み");
    await f.locator("#reflectResult").getByRole("button", { name: "やりきった" }).click();
    await f.locator("#reflectDepth").getByRole("button", { name: "深い" }).click();
    await f.locator("#reflectNote").fill("公開手順の確認表を作った");
    await Promise.all([waitSaved(page, (d) => d.sessions.at(-1).note === "公開手順の確認表を作った"), f.locator("#reflectNote").press("Enter")]);
    assert.deepEqual([saved().sessions.at(-1).result, saved().sessions.at(-1).depth, saved().run.intent], ["done", 3, ""], "やりきったら次の1回は空から");
    assert.match(await f.locator("#todayList").innerText(), /公開手順の確認表を作った/);
    await page.goto("about:blank");

    // 2. 閉じている間に休みまで終わったら、次の集中は始めずに待つ（単一プロセスの試験用ブラウザは2つ目のページを開けないので、同じページで離れて戻る）
    await page.clock.pauseAt(new Date(NOW.getTime() + 3 * 60 * MIN));
    await page.goto(origin + "/#/focus-timer");
    await page.clock.resume();
    f = page.frameLocator(iframe);
    await f.locator("#phaseLabel").filter({ hasText: "集中" }).waitFor();
    await until((d) => d.run.phase === "focus" && d.run.end === null, "閉じていた間の区切りが進んでいません");
    assert.equal(saved().sessions.length, 2, "閉じていた間に記録を増やさない");
    assert.equal(await f.locator("#clock").innerText(), "25:00");
    await page.goto("about:blank");

    // 3. 記録・直す・設定（試験用の履歴で）
    const cur = saved();
    const plan = { date: "2026-12-15", items: [
      { id: "q1", task: "REL-1", title: "利用者に公開する", intent: "公開手順の確認表を作る", rounds: 1 },
      { id: "q2", task: "REL-2", title: "紹介記事を書く", intent: "見出しと構成を決める", rounds: 2 },
      { id: "q3", task: "", title: "資料を読む", intent: "", rounds: 1 }] };
    fs.writeFileSync(store, JSON.stringify({ ...cur, sessions: [...history, ...cur.sessions], plan,
      inbox: [...cur.inbox, { id: "p2", at: "2026-12-15 09:40", text: "来週の定例の議題を考える", task: "", done: false }] }));
    for (const theme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(origin + "/#/focus-timer");
      f = page.frameLocator(iframe);
      await f.locator("#todayList li").first().waitFor();
      await f.locator("#planList li").first().waitFor();
      assert.equal(await f.locator("#planList li.fin").count(), 1, "1回終えた件に印");
      assert.equal(await f.locator("#planSum").innerText(), "1 / 3");
      if (shots) await page.locator(iframe).screenshot({ path: path.join(shots, `timer-${theme}.png`) });
      await f.getByRole("tab", { name: "記録" }).click();
      await f.locator("#recChart rect").first().waitFor();
      assert.equal(await f.locator("#recChart rect").count(), 7);
      assert.match(await f.locator("#recKpis").innerText(), /集中した日\s*6\s*\/ 7日[\s\S]*続けて\s*4\s*日/);
      if (shots) await page.locator(iframe).screenshot({ path: path.join(shots, `records-${theme}.png`) });
      if (theme === "dark") { await page.goto("about:blank"); break; }
      // 段取りから選ぶと、タスクとこの1回でやることが入る
      await f.getByRole("tab", { name: "タイマー" }).click();
      await Promise.all([waitSaved(page, (d) => d.run.task === "REL-2" && d.run.intent === "見出しと構成を決める"), f.locator('[data-plan="q2"]').click()]);
      assert.equal(await f.locator("#intent").inputValue(), "見出しと構成を決める");
      // 浮かんだことを片付ける
      await Promise.all([waitSaved(page, (d) => d.inbox.find((x) => x.id === "p2").done), f.locator('[data-inbox="p2"]').click()]);
      // 環境音を切り替える（止まっている間は鳴らさない）
      await Promise.all([waitSaved(page, (d) => d.settings.ambient === "rain"), f.locator("#ambient").click()]);
      assert.equal(await f.locator("#ambientLabel").innerText(), "雨");
      assert.equal(await f.locator("body").evaluate(() => window.__ambient || 0), 0, "止まっている間は環境音を作らない");
      await f.getByRole("tab", { name: "記録" }).click();
      await f.locator('#recRange [data-v="quarter"]').click();
      assert.equal(await f.locator("#recChart rect").count(), 12);
      // 1件を直す
      await f.locator('#recList [data-session="h1-0"]').click();
      await f.locator('.ds-modal [name="min"]').fill("40");
      await Promise.all([waitSaved(page, (d) => d.sessions.find((x) => x.id === "h1-0").min === 40), f.getByRole("button", { name: "保存" }).click()]);
      assert.equal(saved().sessions.find((x) => x.id === "h1-0").end, "09:50");
      // 設定
      await f.getByRole("tab", { name: "設定" }).click();
      await Promise.all([waitSaved(page, (d) => d.settings.focus === 50 && d.settings.every === 3), f.locator('#setPresets [data-v="deep"]').click()]);
      if (shots) await page.locator(iframe).screenshot({ path: path.join(shots, "settings-light.png") });
      await f.getByRole("tab", { name: "タイマー" }).click();
      assert.equal(await f.locator("#clock").innerText(), "50:00");
      assert.ok(await f.locator("#view-records").isHidden(), "ほかのタブは隠す");
      assert.equal(await f.locator("#cycle i").count(), 3);
      await page.goto("about:blank");
    }

    // 4. スマホ幅で横にはみ出さない
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + "/#/focus-timer");
    f = page.frameLocator(iframe);
    await f.locator("#clock").waitFor();
    const over = await f.locator("body").evaluate((b) => b.scrollWidth - b.clientWidth);
    assert.ok(over <= 0, `横にはみ出しています（${over}px）`);
    if (shots) await page.locator(iframe).screenshot({ path: path.join(shots, "timer-phone.png") });
    await page.goto("about:blank");

    assert.deepEqual(errors, []);
    console.log("focus-timer: ok");
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(ws, { recursive: true, force: true });
  }
}
run().catch((e) => { console.error(e); process.exit(1); });
