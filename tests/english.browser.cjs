// node tests/english.browser.cjs <playwright-core> <テスト専用 Chromium または ->
// 一時ワークスペースでストアから英会話パックを入れ、文字で会話して振り返り・表現帳の復習・動画・設定を通す。
// AI の返事（talk・finish の振り返り）は画面の通信を差し替える。保存は本物のサーバーを通す。
const assert = require("node:assert/strict");
const {execFile, execFileSync, spawn} = require("node:child_process");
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
    try { if ((await fetch(origin + "/packs.js")).ok) return; } catch {}
    await delay(150);
  }
  throw Error("試験サーバーが起動しませんでした");
}

(async () => {
  const app = path.resolve(__dirname, "..");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "english-test-"));
  const ws = path.join(temp, "workspace"), testHome = path.join(temp, "home");
  let browser, server, serverLog = "";
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, {recursive: true});
    fs.mkdirSync(testHome);
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({installed_official: [], enabled: [], catalogs: []}));
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace("pack_welcome: true", "pack_welcome: false"));
    const port = await availablePort();
    const origin = `http://127.0.0.1:${port}`;
    const pythonLibs = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], {encoding: "utf8"}).trim();
    server = spawn("python3", [path.join(app, "tools/tasks.py"), "serve", String(port)], {
      cwd: ws, env: {PATH: process.env.PATH, HOME: testHome, USERPROFILE: testHome, BRIDGE_HOME: ws,
        BRIDGE_AUTORELOAD: "0", PYTHONUTF8: "1", PYTHONUSERBASE: pythonLibs}, stdio: ["ignore", "ignore", "pipe"],
    });
    server.stderr.on("data", chunk => { serverLog = (serverLog + chunk).slice(-3000); });
    await waitForServer(origin, server);
    browser = await launchChromium();
    const page = await browser.newPage({viewport: {width: 1280, height: 900}, reducedMotion: "reduce", locale: "ja-JP"});
    page.setDefaultTimeout(10000);
    // 声の聞き取りの代わり: window.__say に入れた文を、次に聞き始めたときに1回だけ聞き取ったことにする
    await page.addInitScript(() => {
      if (!localStorage.getItem("english-voice")) localStorage.setItem("english-voice", JSON.stringify({pause: 0.2}));
      window.webkitSpeechRecognition = window.SpeechRecognition = class {
        start() {
          const said = window.__say;
          window.__say = "";
          if (said) setTimeout(() => this.onresult?.({resultIndex: 0, results: [Object.assign([{transcript: said}], {isFinal: true})]}), 50);
        }
        stop() { setTimeout(() => this.onend?.(), 0); }
        abort() { this.stop(); }
      };
    });
    const errors = [];
    page.on("pageerror", e => errors.push(e.stack || e.message));
    // Without blocking this process: a click whose answer runs a command here would not hear that it is done
    const tasks = (args, body) => new Promise((resolve, reject) => {
      const child = execFile("python3", [path.join(app, "tools/tasks.py"), "english", ...args], {cwd: ws, env: {...process.env, BRIDGE_HOME: ws, HOME: testHome}, encoding: "utf8"},
        (error, out) => error ? reject(error) : resolve(out));
      child.stdin.end(body && JSON.stringify(body));
    });
    const apply = body => execFileSync("python3", [path.join(app, "tools/tasks.py"), "english", "apply"],
      {cwd: ws, env: {...process.env, BRIDGE_HOME: ws, HOME: testHome}, input: JSON.stringify(body), encoding: "utf8"});

    // AI の返事を差し替える: talk は決まった返事、finish は振り返りの代わりに phrase-add と同じ形で保存させる
    const replies = ["Hi! What did you do last weekend?", "Nice! What was the best part of the trip?"];
    let talks = 0;
    await page.route("**/api/english", async route => {
      const body = route.request().postDataJSON?.() || null;
      if (body?.action === "talk") {
        assert.equal(body.mode, "work");
        const reply = replies[Math.min(talks++, replies.length - 1)];
        if (body.history.length) assert.deepEqual(body.targets, ["t1"], "使ってみる表現を毎回送り返す");
        const targets = body.history.length ? undefined : [{id: "t1", en: "I went to", ja: "〜に行った"}];
        return route.fulfill({json: {reply, ja: "（訳）" + reply, hint: "I went to Kyoto.", targets}});
      }
      if (body?.action === "finish") {
        assert.equal(body.turns.filter(t => t.role === "me").length, 1);
        assert.ok(body.minutes >= 0);
        assert.deepEqual(body.targets, ["t1"]);
        // サーバーで AI を呼ばないよう、振り返り済みの会話として CLI で同じ記録を作る
        await tasks(["apply"], {action: "phrase-add", en: "It was a nice change of pace.", ja: "いい気分転換になった", source: "テストの会話"});
        const state = JSON.parse(await tasks([]));
        const session = {id: "s1", date: new Date().toLocaleDateString("sv-SE"), minutes: 1, mode: body.mode, topic: body.topic, videoId: null,
          turns: body.turns, review: {summary: "週末の京都旅行について話した。", good: ["質問に答えられた"],
            better: [{said: "I go to Kyoto.", natural: "I went to Kyoto.", ja: "京都に行きました", note: "過去のことは過去形", kind: "tense"}],
            phrases: [{en: "It was a nice change of pace.", ja: "いい気分転換になった", example: ""}],
            targets: [{id: "t1", en: "I went to", ja: "〜に行った", used: false}]}};
        // 本物と同じく会話を記録に残す（このあと表現帳に入れても振り返りが消えない）
        const file = path.join(ws, "data/english.json");
        fs.writeFileSync(file, JSON.stringify({...state, sessions: [session], revision: state.revision + 1}));
        return route.fulfill({json: {...state, sessions: [session], revision: state.revision + 1, sessionId: "s1", added: 1}});
      }
      return route.continue();
    });

    // ストアから入れて開く
    const nav = page.locator('#nav a[data-route="english"]');
    await page.goto(origin + "/#/packs");
    await Promise.all([page.waitForNavigation(), page.locator('[data-pk-doc="english"] [data-pack-install]').click()]);
    await nav.waitFor({state: "attached"});
    await page.goto(origin + "/#/english");
    const app$ = page.locator(".en-app");
    await app$.locator(".en-setup").waitFor();
    const smallTalk = app$.getByRole("button", {name: "雑談", exact: true});
    assert.equal(await smallTalk.getAttribute("aria-pressed"), "true");
    const start = app$.getByRole("button", {name: "10分話す", exact: true});
    await start.waitFor();

    // 場面「仕事」で始め、文字で1往復して振り返る
    await app$.locator('[data-en-mode="work"]').click();
    assert.equal(await app$.locator('[data-en-mode="work"]').getAttribute("aria-pressed"), "true");
    assert.equal(await app$.locator('[data-en-mode="video"]').isDisabled(), true, "見た動画が無いと動画は選べない");
    await app$.locator("[data-en-topic]").fill("出張の報告");
    await start.click();
    await app$.locator(".en-msg.ai").first().getByText(replies[0]).waitFor();
    await app$.locator(".en-target").getByText("I went to").waitFor();   // 使ってみる表現
    assert.match(await app$.locator("[data-en-clock]").textContent(), /\/ 10:00$/);
    await app$.locator('.en-msg.ai [data-en-action="ja"]').first().click();
    await app$.locator(".en-ja").getByText("（訳）" + replies[0]).waitFor();
    const text = app$.locator("[data-en-text]");
    await text.fill("I go to Kyoto.");
    await text.press("Enter");
    await app$.locator(".en-msg.me").getByText("I go to Kyoto.").waitFor();
    await app$.locator(".en-msg.ai").nth(1).getByText(replies[1]).waitFor();
    await app$.locator(".en-hint summary").click();
    await app$.locator(".en-hint p").getByText("I went to Kyoto.").waitFor();
    await app$.locator('[data-en-action="mic-ja"]').waitFor({state: "attached"});   // 日本語で言い方を聞くボタン
    // 読み直しても、途中の会話から続けられる（AI をもう一度呼ばない）
    await page.reload();
    await app$.locator(".en-resume").getByText("1往復").waitFor();
    await app$.locator('[data-en-action="resume"]').click();
    await app$.locator(".en-msg.ai").nth(1).getByText(replies[1]).waitFor();
    assert.equal(await app$.locator(".en-msg.me").count(), 1);
    assert.equal(talks, 2, "最後が AI の返事なら、続きから話すときに AI を呼ばない");
    assert.equal(await app$.locator(".en-tag").first().textContent(), "仕事 · 出張の報告");
    await app$.locator('[data-en-action="finish"]').click();
    await app$.locator(".en-review h2").getByText("おつかれさまでした！").waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("english-draft")), null, "振り返ったら途中の会話は消す");
    await app$.locator(".en-better .natural").getByText("I went to Kyoto.").waitFor();
    await app$.locator(".en-better .ja").getByText("京都に行きました").waitFor();
    await app$.locator(".en-better .en-kind").getByText("時制").waitFor();
    await app$.locator(".en-used li").getByText("次の会話でも").waitFor();
    await app$.locator("[data-en-try]").waitFor({state: "attached"});   // 言ってみる
    // 聞き取りとお手本を単語で比べる（大文字小文字・句読点は無視）
    const cmp = await page.evaluate(() => EnglishPractice.compare("I went to Kyoto last week.", "i went kyoto last week"));
    assert.deepEqual(cmp.words.filter(w => !w.ok).map(w => w.w), ["to"]);
    assert.equal(Math.round(cmp.score * 100), 83);
    // 言い直しを表現帳に入れる
    await app$.locator("[data-en-keep]").click();
    await app$.locator(".en-better .en-kept").waitFor();

    // 表現帳: 足す・消す確認（2回押す）
    await app$.locator('.en-tabs [data-en-tab="phrases"]').click();
    await app$.locator(".en-book").getByText("It was a nice change of pace.").waitFor();
    await app$.locator("[data-en-new-en]").fill("Let me double-check.");
    await app$.locator("[data-en-new-ja]").fill("確認させてください");
    await app$.locator("[data-en-new-ja]").press("Enter");
    await app$.locator(".en-book").getByText("Let me double-check.").waitFor();
    assert.equal(await app$.locator(".en-book li").count(), 3);
    await app$.locator(".en-search").fill("double");
    await page.waitForFunction(() => document.querySelectorAll(".en-book li").length === 1);
    await app$.locator(".en-search").fill("");
    await page.waitForFunction(() => document.querySelectorAll(".en-book li").length === 3);

    // 今日が期日の表現を作って、復習カードで「言えた」
    const st = JSON.parse(execFileSync("python3", [path.join(app, "tools/tasks.py"), "english"], {cwd: ws, env: {...process.env, BRIDGE_HOME: ws, HOME: testHome}, encoding: "utf8"}));
    const file = path.join(ws, "data/english.json");
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    raw.phrases[0].recall.due = new Date().toLocaleDateString("sv-SE");
    raw.revision += 1;   // CLI で書いたときと同じく版を上げる（画面は版が変わったときだけ描き直す）
    fs.writeFileSync(file, JSON.stringify(raw));
    assert.equal(st.phrases.length, 3);
    await app$.locator('.en-tabs [data-en-tab="videos"]').click();
    await app$.locator('.en-tabs [data-en-tab="phrases"]').click();
    await app$.locator(".en-quiz").first().waitFor();
    // 声で答える: 聞き取れた語が足りなければ「まだ」をすすめ、答えを開く
    await page.evaluate(() => { window.__say = "It was a change"; });
    await app$.locator(".en-quiz [data-en-try]").click();
    await app$.locator(".en-quiz.open .en-try-res mark").first().waitFor();
    assert.match(await app$.locator('.en-quiz [data-en-recall][data-ok="0"]').getAttribute("class"), /primary/);
    await app$.locator('.en-quiz [data-en-recall][data-ok="1"]').click();
    await app$.locator(".ds-empty").getByText("今日の復習はありません。").waitFor();
    // もう一度期日にして、ぴったり言えたら「言えた」をすすめる
    const again = JSON.parse(fs.readFileSync(file, "utf8"));
    Object.assign(again.phrases[0].recall, {due: new Date().toLocaleDateString("sv-SE"), last: null});
    again.revision += 1;
    fs.writeFileSync(file, JSON.stringify(again));
    await app$.locator('.en-tabs [data-en-tab="videos"]').click();
    await app$.locator('.en-tabs [data-en-tab="phrases"]').click();
    await page.evaluate(() => { window.__say = "it was a nice change of pace"; });
    await app$.locator(".en-quiz [data-en-try]").click();
    await app$.locator(".en-quiz.open .en-try-res.great").waitFor();
    assert.match(await app$.locator('.en-quiz [data-en-recall][data-ok="1"]').getAttribute("class"), /primary/);
    await app$.locator('[data-en-recall][data-ok="1"]').first().click();
    await app$.locator(".ds-empty").getByText("今日の復習はありません。").waitFor();

    // 言い直しで同じ種類が続くと、次の会話の前に「今日意識すること」が出る
    const withKinds = JSON.parse(fs.readFileSync(file, "utf8"));
    const better = (kind, n) => ({said: `I go to Osaka ${n}.`, natural: `I went to Osaka ${n}.`, note: "", kind});
    withKinds.sessions.push(...[1, 2].map(n => ({id: "k" + n, date: new Date().toLocaleDateString("sv-SE"), minutes: 5, mode: "chat", topic: "", videoId: null,
      turns: [{role: "me", text: "Hi"}], targets: [], focus: null,
      review: {summary: "", good: [], better: [better("tense", n)], phrases: [], targets: []}})));
    withKinds.revision += 1;
    fs.writeFileSync(file, JSON.stringify(withKinds));
    await app$.locator('.en-tabs [data-en-tab="talk"]').click();
    if (await app$.locator('[data-en-action="again"]').count()) await app$.locator('[data-en-action="again"]').click();
    await app$.locator(".en-focus").getByText("時制（過去形など）").waitFor();
    await app$.locator(".en-focus").getByText("I went to Osaka 2.").waitFor();

    // 動画: スキルが登録したおすすめを「見た」にすると、見た動画に移り、話す場面で選べる
    apply({action: "video-add", url: "https://www.ted.com/talks/example", title: "A test talk", channel: "TED", minutes: 12, level: "B1", why: "仕事に効く"});
    await app$.locator('.en-tabs [data-en-tab="videos"]').click();
    await app$.locator(".en-video").getByText("A test talk").waitFor();
    await app$.locator('[data-en-video-act="watched"]').click();
    await app$.locator(".en-video.done").getByText("A test talk").waitFor();
    await app$.locator('.en-video.done [data-en-video-act="talk"]').click();
    await app$.locator('[data-en-mode="video"][aria-pressed="true"]').waitFor();
    assert.equal(await app$.locator("[data-en-video]").inputValue() !== "", true);

    // 記録と設定
    await app$.locator('.en-tabs [data-en-tab="history"]').click();
    await app$.locator('[data-en-set="level"]').selectOption("B2");
    await page.waitForFunction(() => document.querySelector('[data-en-set="level"]')?.value === "B2");
    await delay(300);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).settings.level, "B2");
    assert.ok(await app$.locator(".en-stats").isVisible());

    // スマホ幅でも崩れない（横にはみ出さない）
    await page.setViewportSize({width: 390, height: 844});
    await app$.locator('.en-tabs [data-en-tab="phrases"]').click();
    const overflow = await page.evaluate(() => document.querySelector(".en-app").scrollWidth - document.querySelector(".en-app").clientWidth);
    assert.ok(overflow <= 1, "スマホ幅で横にはみ出さない: " + overflow);
    assert.deepEqual(errors, []);
    console.log("英会話: 導入、文字での会話と訳・ヒント、振り返り、表現帳の追加・検索・復習、動画の視聴と話す場面、設定、スマホ幅を確認");
  } catch (error) {
    console.error(serverLog);
    throw error;
  } finally {
    await browser?.close();
    if (server && server.exitCode === null && server.signalCode === null) {
      const stopped = once(server, "exit"); server.kill(); await stopped;
    }
    fs.rmSync(temp, {recursive: true, force: true});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
