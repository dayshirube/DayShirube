// node tests/pack-code-fork.browser.cjs <playwright-core> <試験専用 Chromium または -> [スクリーンショット先]
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const launch = require("./browser-launch.cjs");

function serverReady(origin) {
  return new Promise(resolve => {
    const request = http.get(origin + "/packs.js", response => {
      response.resume();
      response.once("end", () => resolve(response.statusCode === 200));
      response.once("error", () => resolve(false));
    });
    request.setTimeout(1000, () => request.destroy());
    request.once("error", () => resolve(false));
  });
}

(async () => {
  const repo = path.resolve(__dirname, "..");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "pack-code-fork-"));
  const core = path.join(temp, "core");
  const ws = path.join(temp, "workspace");
  const home = path.join(temp, "home");
  const shots = process.argv[4];
  let browser, server;
  let logs = "";
  try {
    fs.mkdirSync(core);
    fs.mkdirSync(home);
    for (const dir of ["app", "tools", "packs", "template", "rules", "skills"]) {
      fs.cpSync(path.join(repo, dir), path.join(core, dir), { recursive: true });
    }
    const conflictFile = "reading-note.txt";
    const upstreamNote = path.join(core, "packs/reading-log", conflictFile);
    fs.writeFileSync(upstreamNote, "読み始める前に、読む目的を決める。\n");
    fs.copyFileSync(path.join(repo, "VERSION"), path.join(core, "VERSION"));
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), "installed_official: [reading-log]\n");
    fs.appendFileSync(path.join(ws, "data/ui.yaml"), "\nlanguage: ja\n");
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace("pack_welcome: true", "pack_welcome: false"));

    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const origin = `http://127.0.0.1:${port}`;
    server = spawn("python3", [path.join(core, "tools/tasks.py"), "serve", String(port)], {
      cwd: ws, env: { ...process.env, BRIDGE_HOME: ws, BRIDGE_AUTORELOAD: "0", HOME: home, CODEX_HOME: path.join(home, ".codex") },
      stdio: ["ignore", "ignore", "pipe"],
    });
    server.stderr.on("data", chunk => { logs = (logs + chunk).slice(-9000); });
    for (let retries = 70; ; retries--) {
      if (await serverReady(origin)) break;
      if (!retries || server.exitCode !== null) throw new Error("試験サーバーを起動できません");
      await delay(100);
    }

    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, colorScheme: "light", reducedMotion: "reduce" });
    page.setDefaultTimeout(20000);
    // Repeated reloads otherwise fetch hundreds of unchanged assets per switch.
    // Serve only static app files here. Pack bundles, data and APIs stay live.
    await page.route(url => url.origin === origin &&
      /^\/(?:js\/[\w/-]+\.js|(?!packs\.css$)[\w-]+\.css)$/.test(url.pathname), route => {
      const file = path.join(core, "app", new URL(route.request().url()).pathname);
      return fs.existsSync(file) ? route.fulfill({ path: file }) : route.continue();
    });
    const errors = [];
    page.on("pageerror", error => {
      // 低速な起動時に旧版の bot のタイマーがルーターより先に動くことがある。
      if (error.message === "route is not defined" && /at loadBots .*\/bots\.js:/.test(error.stack || "")) return;
      errors.push(error.stack || error.message);
    });
    page.on("response", async r => {
      if (r.status() >= 400 && /\/api\/(?:pack-code-fork|packs)$/.test(r.url())) {
        logs += `\n${r.status()} ${r.url()} ${await r.text().catch(() => "")}`;
      }
    });
    const post = async (route, data) => {
      const res = await page.request.post(origin + route, { data, headers: { "X-Focus": "1" } });
      assert.ok(res.ok(), await res.text());
      return res.json();
    };
    const get = async route => (await page.request.get(origin + route, { headers: { "X-Focus": "1" } })).json();
    const card = id => page.locator(`#view .pk-row[data-pk-doc="${id}"]`);
    const menu = async (id, action) => {
      await card(id).locator(".pk-manage-menu summary").click();
      await card(id).locator(`[data-pack-code="${action}"]`).click();
    };

    const seeded = await post("/api/reading-log", { action: "add", revision: 0, title: "試験の本" });
    const book = seeded.books[0];
    await page.goto(origin + "/#/packs?tab=create");
    await menu("reading-log", "create");
    await page.getByRole("dialog").locator("[name=name]").fill("自分の読書記録");
    await page.getByRole("dialog").getByRole("button", { name: "作る", exact: true }).click();
    await card("my-reading-log").waitFor();
    assert.equal(await card("my-reading-log").locator("input[data-pack]").isChecked(), false);

    const fork = path.join(ws, "packs/my-reading-log");
    const serverFile = path.join(fork, "server.py");
    fs.writeFileSync(serverFile, fs.readFileSync(serverFile, "utf8").replace(
      "state = json.loads(raw)", 'state = json.loads(raw)\n        if query is not None:\n            state["local_patch"] = True'));
    await card("my-reading-log").locator("input[data-pack]").check();
    // The AI review posts to the same endpoint before the actual toggle.
    const [enabled] = await Promise.all([
      page.waitForResponse(r => {
        if (!r.url().endsWith("/api/packs") || r.request().method() !== "POST") return false;
        const body = r.request().postDataJSON();
        return body?.id === "my-reading-log" && body.enabled === true;
      }),
      page.waitForEvent("load"),
      page.getByRole("dialog").getByRole("button", { name: "入れる", exact: true }).click(),
    ]);
    if (!enabled.ok()) throw new Error(await enabled.text());
    await page.waitForFunction(() => document.querySelector('[data-pack="reading-log"]')?.checked === false);
    assert.equal(await card("reading-log").locator("input[data-pack]").isChecked(), false);
    let state = await get("/api/reading-log");
    assert.equal(state.local_patch, true);
    assert.equal(state.books[0].id, book.id);
    await page.goto(origin + "/#/reading-log");
    await page.getByText("試験の本", { exact: true }).first().waitFor();

    const upstream = path.join(core, "packs/reading-log");
    const manifest = path.join(upstream, "pack.yaml");
    const before = fs.readFileSync(manifest, "utf8").match(/^version: "([\d.]+)"/m)[1];
    fs.writeFileSync(manifest, fs.readFileSync(manifest, "utf8").replace(`"${before}"`, '"99.0.0"'));
    fs.appendFileSync(path.join(upstream, "server.py"), "\n# upstream test patch\n");
    await post("/api/ui", { accent: "" });
    await page.goto(origin + "/#/packs?tab=create");
    await page.reload();
    await card("my-reading-log").getByText("元の更新あり", { exact: false }).waitFor();
    await menu("my-reading-log", "preview");
    const review = page.getByRole("dialog");
    await review.getByText(`元の版 ${before} → 99.0.0`).waitFor();
    await review.getByText("server.py", { exact: true }).click();
    await review.getByText("+# upstream test patch", { exact: false }).waitFor();
    if (shots) await page.screenshot({ path: path.join(shots, "pack-code-fork-review.png") });
    await review.getByRole("button", { name: "キャンセル", exact: true }).click();
    assert.equal(fs.readFileSync(serverFile, "utf8").includes("upstream test patch"), false);

    await menu("my-reading-log", "preview");
    await Promise.all([page.waitForEvent("load"), review.getByRole("button", { name: "元の更新を取り込む", exact: true }).click()]);
    assert.match(fs.readFileSync(serverFile, "utf8"), /upstream test patch/);
    assert.match(fs.readFileSync(serverFile, "utf8"), /local_patch/);
    await menu("my-reading-log", "undo");
    await Promise.all([page.waitForEvent("load"), review.getByRole("button", { name: "前の版に切り替える", exact: true }).click()]);
    assert.equal(fs.readFileSync(serverFile, "utf8").includes("upstream test patch"), false);
    assert.equal((await get("/api/reading-log")).books[0].id, book.id);

    // 同じ箇所を変え、専用チャットの下書きから解消案の確認を通す。
    const ownNote = path.join(fork, conflictFile);
    const ownText = "読み始める前に、知りたいことを一つ書く。\n";
    const mergedText = "読み始める前に、読む目的と知りたいことを一つ書く。\n";
    fs.writeFileSync(ownNote, ownText);
    fs.writeFileSync(upstreamNote, "読み始める前に、読む目的と時間を決める。\n");
    const conflict = await post("/api/pack-code-fork", { action: "preview", id: "my-reading-log" });
    assert.deepEqual(conflict.conflicts, [conflictFile]);
    const invalid = await post("/api/pack-code-fork", {
      action: "preview", id: "my-reading-log", source: conflict.source_token,
      choices: { [conflict.items[0].key]: { pick: "custom", text: "\0" } },
    });
    assert.match(invalid.choice_error, /テキスト案として取り込めません/);
    await menu("my-reading-log", "preview");
    await review.getByRole("heading", { name: "競合の解消案を選ぶ" }).waitFor();
    await review.getByText("元の控え", { exact: true }).click();
    await review.getByText("読み始める前に、読む目的を決める。", { exact: true }).waitFor();
    await review.getByRole("button", { name: "この競合をAIに相談", exact: true }).click();
    await page.waitForFunction(() => CH.panes[CH.ap]?.draft?.includes("pack-fork-resolution"));
    assert.equal(fs.readFileSync(ownNote, "utf8"), ownText);
    const proposal = { id: "my-reading-log", token: conflict.source_token, key: conflict.items[0].key, text: mergedText };
    await page.evaluate(proposal => {
      const text = "変更の意図を踏まえた解消案です。\n\n```pack-fork-resolution\n" + JSON.stringify(proposal) + "\n```";
      CH.panes[CH.ap].msgs.push({ role: "assistant", text });
      render(false);
    }, proposal);
    await page.getByRole("button", { name: "解消案を確認", exact: true }).click();
    await review.locator("pre").filter({ hasText: mergedText.trim() }).waitFor();
    assert.equal(await review.locator("[data-fork-choice]").inputValue(), "");
    if (shots) await review.screenshot({ path: path.join(shots, "pack-code-fork-conflict.png") });
    await review.locator("[data-fork-choice]").selectOption("custom");
    await review.getByRole("button", { name: "選んだ内容で点検", exact: true }).click();
    await review.getByRole("button", { name: "元の更新を取り込む", exact: true }).waitFor();
    assert.equal(fs.readFileSync(ownNote, "utf8"), ownText);
    await Promise.all([page.waitForEvent("load"), review.getByRole("button", { name: "元の更新を取り込む", exact: true }).click()]);
    assert.equal(fs.readFileSync(ownNote, "utf8"), mergedText);
    assert.equal((await get("/api/reading-log")).books[0].id, book.id);

    await Promise.all([page.waitForEvent("load"), card("my-reading-log").locator("input[data-pack]").uncheck()]);
    await page.waitForFunction(() => D.packs.find(p => p.id === "reading-log" && p.official)?.enabled);   // 公式版に戻る
    state = await get("/api/reading-log");
    assert.equal(state.local_patch, undefined);
    assert.equal(state.books[0].id, book.id);
    assert.deepEqual(errors, []);
    console.log("OK: 作成、読書記録の引き継ぎ、更新・復帰、競合の相談・承認・取り込み、公式版に切り替え");
  } catch (error) {
    console.error(logs);
    throw error;
  } finally {
    await browser?.close();
    if (server?.exitCode === null) {
      server.kill();
      await once(server, "exit");
    }
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
