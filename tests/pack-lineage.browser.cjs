// node tests/pack-lineage.browser.cjs <playwright-core> <試験専用 Chromium> [スクリーンショット先]
// パックの説明の「版の履歴」「派生」（features/pack-lineage.js）: 置き場の派生を木で見せ、派生の派生・版ごとの派生・公開範囲を確かめる
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const launch = require("./browser-launch.cjs");

(async () => {
  const repo = path.resolve(__dirname, "..");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pack-lineage-"));
  const ws = path.join(root, "workspace");
  const home = path.join(root, "home");
  const shots = process.argv[4];
  let server, browser;
  let output = "";
  try {
    const catalog = "https://packs.example.com/catalog.json";
    const local = path.join(root, "catalog.json");
    fs.mkdirSync(home);
    fs.cpSync(path.join(repo, "template/workspace"), ws, { recursive: true });
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), `installed_official: [reading-log, learning]\ncatalogs: [${JSON.stringify(local)}]\n`);
    fs.appendFileSync(path.join(ws, "data/ui.yaml"), "\nlanguage: ja\n");
    // 自分の値の派生（手元）と、自分で作ったパック
    const mine = path.join(ws, "packs/my-reading");
    fs.mkdirSync(mine, { recursive: true });
    fs.writeFileSync(path.join(mine, "pack.yaml"), "id: my-reading\nname: 夜の読書（自分用）\nkind: customization\nversion: '1'\n"
      + "description: 最初に本棚を開く\nbased_on: {id: reading-log, source: official, version: '1.2.0', mode: values}\n");
    fs.writeFileSync(path.join(mine, "overrides.yaml"), "opening-tab: shelf\n");
    const own = path.join(ws, "packs/my-notes");
    fs.mkdirSync(own, { recursive: true });
    fs.writeFileSync(path.join(own, "pack.yaml"), "id: my-notes\nname: 気づきメモ\nversion: '0.2.0'\ndescription: 思いついたことを1行ずつ残す\n");
    fs.writeFileSync(path.join(own, "CHANGELOG.md"), "## 0.2.0 — 2026-12-04\n- タグを付けられる\n\n## 0.1.0 — 2026-12-01\n- 初版\n");
    // 学習パックに、たくさんの人が派生を出したとき（28本。派生の派生も混ぜる）
    const many = () => {
      const people = ["田中さん", "佐藤さん", "鈴木さん", "高橋さん", "伊藤さん", "渡辺さん", "山本さん", "中村さん", "小林さん"];
      const topics = ["英単語", "資格の過去問", "読書会", "数学", "プログラミング", "歴史", "朝の10分", "通勤中", "子ども向け", "復習を多めに"];
      return Array.from({ length: 28 }, (_, i) => {
        const nested = i >= 20;
        const v = ["1", "2", "3"][i % 3];
        const hist = Array.from({ length: 1 + (i % 4) }, (_, k) => ({ version: `1.${k}.0`, date: `2026-12-0${1 + k}`, notes: [`${topics[i % 10]}の欄を整えた（${k + 1}）`] })).reverse();
        return pack(`learn-${i}`, `学習（${topics[i % 10]}${i >= 10 ? "・" + (i + 1) : ""}）`, people[i % 9], hist[0].version, {
          kind: i % 5 === 0 ? "skin" : "customization", sharing: i % 2 ? "open" : "personal", history: hist,
          description: `${topics[i % 10]}向けに並びと文言を変えた`,
          based_on: nested ? { id: `learn-${i - 20}`, source: "catalog", catalog: local, version: "1.0.0" } : { id: "learning", source: "official", version: v },
        });
      });
    };
    const pack = (id, name, author, version, extra) => ({ id, name, author, version, source: `owner/repo/${id}`, sha256: "0".repeat(64), ...extra });
    fs.writeFileSync(local, JSON.stringify({ name: "みんなの置き場", packs: [
      pack("morning-reading", "朝の読書", "田中さん", "1.1.0", { kind: "customization", sharing: "open",
        description: "読書の机を朝型に。最初に「今日読んだ」を出し、振り返りを上にした",
        based_on: { id: "reading-log", source: "official", version: "1.2.0" },
        history: [{ version: "1.1.0", date: "2026-12-05", notes: ["振り返りの欄を上にした"] }, { version: "1.0.0", date: "2026-12-04", notes: ["初版"] }] }),
      pack("morning-reading-kids", "親子の朝読書", "佐藤さん", "0.1.0", { kind: "customization",
        description: "朝の読書をもとに、子どもと読む本の欄を足した",
        based_on: { id: "morning-reading", source: "catalog", catalog: local, version: "1.1.0" } }),
      pack("reading-classic", "読書記録（文庫の棚）", "鈴木さん", "2.0.0", { kind: "customization", sharing: "open",
        description: "本棚のタブ名を「文庫の棚」にし、積読の欄を隠した",
        based_on: { id: "reading-log", source: "official", version: "1.1.0" } }),
      ...many(),
    ] }));

    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const origin = `http://127.0.0.1:${port}`;
    server = spawn("python3", [path.join(repo, "tests/pack-browser-server.py"), "serve", String(port)], {
      cwd: ws, env: { ...process.env, BRIDGE_HOME: ws, HOME: home, CODEX_HOME: path.join(home, ".codex") },
      stdio: ["ignore", "ignore", "pipe"],
    });
    server.stderr.on("data", chunk => { output = (output + chunk).slice(-6000); });
    for (let retries = 60; ; retries--) {
      const res = await fetch(origin + "/packs.js").catch(() => null);
      if (res?.ok) { await res.arrayBuffer(); break; }   // 本文を読み切る（読み残すと Node の fetch が後で落ちる）
      if (!retries || server.exitCode !== null) throw new Error("試験サーバーを起動できません");
      await delay(100);
    }
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1220, height: 900 } });   // 試験用の Chromium は1ページで明暗を切り替える
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    for (const scheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });   // 写真は伸びきった枝で
      const drawer = page.locator("#drawerBody");
      await page.goto(origin + "/#/packs");
      await page.locator('.pk-card[data-pk-doc="morning-reading"]').waitFor();   // 置き場を読み終えた
      await page.goto(origin + "/#/packs?tab=create");   // 版の履歴と派生は作る人向け
      await page.locator('#view .pk-card[data-pk-doc="reading-log"] [data-pk-doc-open]').click();
      await drawer.getByRole("tab", { name: /版の履歴/ }).waitFor();
      assert.match(await drawer.locator(".pk-sharing").textContent(), /改造して公開できます/);

      // 派生（枝）: 幹＝読書記録の版。田中さんの枝から佐藤さんの枝が分かれる。自分の値の派生も同じ木に
      await drawer.getByRole("tab", { name: /派生/ }).click();
      const tree = drawer.locator('[data-pk-panel="derived"]');
      assert.match(await drawer.getByRole("tab", { name: /派生/ }).textContent(), /4/);
      assert.equal(await tree.locator(".pk-br-b.lab").count(), 4);
      // Read the versions from the changelog so that a pack release does not break this test.
      const versions = [...fs.readFileSync(path.join(repo, "packs/reading-log/CHANGELOG.md"), "utf8").matchAll(/^## (\S+)/gm)].map(m => m[1]);
      assert.equal(await tree.locator(".pk-br-pt.trunk").count(), versions.length);
      const kids = tree.locator(".pk-br-b.lab", { hasText: "親子の朝読書" });
      assert.notEqual(await kids.getAttribute("data-anc"), "");   // 派生の派生は枝から出る
      await tree.locator(".pk-br-label", { hasText: "朝の読書" }).first().click();
      const detail = tree.locator("[data-br-detail]");
      assert.match(await detail.textContent(), /朝の読書[\s\S]*田中さん[\s\S]*「読書記録」v1\.2\.0 から枝分かれ/);
      await detail.getByRole("button", { name: "追加", exact: true }).waitFor();
      await tree.locator('.pk-br-pt[data-br-pt="t:1"]').click();
      assert.match(await detail.textContent(), /v1\.1\.0[\s\S]*この版から 1 本の枝/);
      await tree.locator('.pk-br-pt[data-br-pt="t:2"]').click();
      if (shots) await page.locator("#drawer").evaluate(() => [...document.querySelectorAll("#drawer [role=tab], #drawer button")].find(el => el.textContent.trim().startsWith("版の履歴")).scrollIntoView({ block: "start" }));   // past the cover
      if (shots) await page.locator("#drawer").screenshot({ path: path.join(shots, scheme === "light" ? "pack-lineage-derived.png" : "pack-lineage-derived-dark.png") });
      await tree.getByRole("button", { name: "一覧", exact: true }).click();
      const nested = tree.locator('.pk-tree-row[data-pk-doc="morning-reading"] + .pk-tree [data-pk-doc="morning-reading-kids"]');
      await nested.waitFor();
      assert.match(await tree.locator('.pk-tree-row[data-pk-doc="my-reading"]').textContent(), /自分の派生/);
      assert.match(await tree.locator('.pk-tree-row[data-pk-doc="morning-reading"]').textContent(), /元の v1\.2\.0 から/);
      await tree.getByRole("button", { name: "値の派生を作る" }).waitFor();

      // 版の履歴: 版ごとにその版から生まれた派生
      await drawer.getByRole("tab", { name: /版の履歴/ }).click();
      const hist = drawer.locator('[data-pk-panel="history"]');
      const latest = await hist.locator(".pk-hist-item").first().textContent();
      assert.ok(latest.includes("v" + versions[0]));
      assert.match(latest, /最新[\s\S]*使っている版/);
      assert.match(await hist.locator(".pk-hist-item", { hasText: "v1.1.0" }).textContent(), /読書記録（文庫の棚）/);
      if (shots && scheme === "light") await page.locator("#drawer").screenshot({ path: path.join(shots, "pack-lineage-history.png") });

      // 派生のページへ: 元のパックの並び（公式 → 田中さん → 佐藤さん）
      await hist.getByRole("button", { name: /朝の読書/ }).click();
      await drawer.locator(".pk-doc-hero", { hasText: "朝の読書" }).waitFor();
      await drawer.getByRole("tab", { name: /派生/ }).click();
      await drawer.locator('[data-pk-panel="derived"] .pk-tree-row[data-pk-doc="morning-reading-kids"]').click();
      await drawer.locator(".pk-doc-hero", { hasText: "親子の朝読書" }).waitFor();
      assert.match(await drawer.locator(".pk-sharing").textContent(), /自分用の改造まで/);
      await drawer.getByRole("tab", { name: /派生/ }).click();
      const chain = drawer.locator(".pk-chain li");
      assert.deepEqual((await chain.allTextContents()).map(x => x.replace(/\s*v\d[\s\S]*$/, "").trim()),
        ["読書記録", "朝の読書", "親子の朝読書"]);
      assert.equal(await drawer.getByRole("button", { name: "追加", exact: true }).count(), 1);   // 上の操作（追加）を引き継ぐ
      await page.keyboard.press("Escape");

      // 28本の派生: 名前が重ならない・探すと合う枝だけ濃く・全体を見る
      await drawer.waitFor({ state: "hidden" }).catch(() => {});
      await page.goto(origin + "/#/packs");
      await page.locator('.pk-card[data-pk-doc="morning-reading"]').waitFor();
      await page.goto(origin + "/#/packs?tab=create");
      await page.locator('#view .pk-card[data-pk-doc="learning"] [data-pk-doc-open]').click();
      await drawer.getByRole("tab", { name: /派生/ }).click();
      await drawer.getByRole("button", { name: "枝", exact: true }).click();
      const big = drawer.locator('[data-pk-panel="derived"]');
      assert.equal(await big.locator(".pk-br-b.lab").count(), 28);
      const boxes = await big.locator(".pk-br-label").evaluateAll(els => els.map(e => e.getBoundingClientRect().toJSON()));
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `名前が重なる: ${i} ${j}`);
      }
      if (shots && scheme === "light") await page.locator("#drawer").screenshot({ path: path.join(shots, "pack-lineage-many.png") });
      await big.locator("[data-br-q]").fill("佐藤");
      const lit = await big.locator(".pk-br-b.lab:not(.off)").count();
      assert.ok(lit >= 3 && lit < 28, String(lit));
      await big.locator("[data-br-q]").fill("");
      const fitted = await big.locator(".pk-br.fit").count();   // 前の回の「全体を見る」は残る
      await big.locator("[data-br-fit]").click();
      assert.equal(await big.locator(".pk-br.fit").count(), 1 - fitted);
      await page.keyboard.press("Escape");

      // 自分のパック: 公開範囲を選ぶ。版の履歴は CHANGELOG.md から
      if (scheme === "light") {
        await page.goto(origin + "/#/packs?tab=create");
        await page.locator('.pk-card[data-pk-doc="my-notes"] [data-pk-doc-open]').click();
        assert.match(await drawer.locator(".pk-sharing").textContent(), /自分用の改造まで/);
        await drawer.getByRole("tab", { name: /版の履歴/ }).click();
        assert.equal(await drawer.locator(".pk-hist-item").count(), 2);
        await drawer.getByRole("tab", { name: /派生/ }).click();
        const saved = page.waitForResponse(r => r.url().endsWith("/api/pack-sharing"));
        await drawer.locator("[data-pk-sharing]").selectOption("open");
        assert.ok((await saved).ok());
        await drawer.locator(".pk-sharing.open").waitFor();
        assert.match(fs.readFileSync(path.join(own, "pack.yaml"), "utf8"), /sharing: open/);
      }
    }
    assert.deepEqual(errors, []);
    console.log("OK: 説明の版の履歴・派生の木・派生の派生・元の並び・公開範囲の変更（明暗）");
  } catch (error) {
    console.error(output);
    throw error;
  } finally {
    await browser?.close();
    if (server?.exitCode === null) {
      server.kill();
      await once(server, "exit");
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
