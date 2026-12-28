// node tests/security-watch.browser.cjs <playwright-core> <テスト専用Chromium または -> <パックのフォルダ> [画面写真.png]
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const launch = require("./browser-launch.cjs");
const { ownHome } = require("./own-home.cjs");

async function test() {
  const root = path.resolve(__dirname, ".."), ws = fs.mkdtempSync(path.join(os.tmpdir(), "security-watch-test-"));
  const cli = path.join(root, "tools/tasks.py"), env = { ...ownHome(), BRIDGE_HOME: ws };
  let server, browser;
  try {
    fs.cpSync(path.join(root, "template/workspace"), ws, { recursive: true });
    fs.cpSync(path.resolve(process.argv[4]), path.join(ws, "packs/security-watch"), { recursive: true });
    execFileSync("python3", [cli, "pack", "on", "security-watch", "--yes"], { cwd: ws, env, stdio: "pipe" });
    const fixture = path.join(ws, "alerts.json");
    if (process.platform !== "win32") {
      const bin = path.join(ws,"fixture-bin");
      fs.mkdirSync(bin);
      fs.writeFileSync(path.join(bin,"gh"), '#!/bin/sh\ncase "$*" in *code-scanning/alerts*) cat "$GH_TEST_RESPONSE.code"; exit 0;; esac\ncat "$GH_TEST_RESPONSE"\nif grep -q "alerts are disabled" "$GH_TEST_RESPONSE"; then exit 1; fi\n', {mode:0o700});
      env.GH_TEST_RESPONSE = fixture;
      env.PATH = bin + path.delimiter + env.PATH;
    }
    const probe = net.createServer(); probe.listen(0, "127.0.0.1"); await once(probe, "listening");
    const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
    const origin = "http://127.0.0.1:" + port;
    server = spawn("python3", [cli, "serve", String(port)], { cwd: ws, env, stdio: "ignore" });
    for (let n = 0; ; n++) {
      if (n > 100 || server.exitCode !== null) throw Error("試験サーバーが起動しませんでした");
      try { if ((await fetch(origin + "/data.js")).ok) break; } catch {}
      await new Promise(r => setTimeout(r, 100));
    }
    const remote = await fetch(origin + "/api/security-github",{method:"POST",headers:{"X-Focus":"1","X-Bridge-Remote":"1"},body:'{"action":"list"}'});
    assert.equal(remote.status,403);
    browser = await launch();
    const context = await browser.newContext({ viewport: { width: 1400, height: 980 }, locale: "ja-JP", reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [], queries = [], external = [];
    page.on("request", req => { if (req.url().startsWith("https://")) external.push([req.url(), req.postData()]); });
    page.on("pageerror", e => errors.push(e.message));
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" };
    const cve = "CVE-2099-0001";
    await page.route("https://api.osv.dev/**", route => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ headers: { ...cors, "access-control-allow-methods": "POST, OPTIONS" } });
      const body = route.request().postDataJSON(); queries.push(body);
      if (body.package.name === "offline-demo") return route.fulfill({ status: 503, headers: cors });
      const affected = name => ({ package: { ecosystem: "npm", name }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: name === "example-ledger" ? "1.0.1" : "99.0.0" }] }] });
      const vulns = body.version === "2.0.0" || body.page_token ? [] : [{ id: "DEMO-101", aliases: [cve], summary: "請求書PDFの生成に時間がかかる問題（架空例）",
        database_specific: { severity: "HIGH", cwe_ids: ["CWE-400"] }, published: "2026-11-30T12:00:00Z", affected: [affected("example-ledger"), affected("other")] }];
      return route.fulfill({ headers: cors, json: body.page_token || !vulns.length ? { vulns } : { vulns, next_page_token: "next" } });
    });
    await page.route("https://raw.githubusercontent.com/cisagov/**", r => r.fulfill({ headers: cors, json: { dateReleased: "2026-12-01", count: 1, vulnerabilities: [{ cveID: cve }] } }));
    await page.route("https://api.first.org/**", r => r.fulfill({ headers: cors, json: { status: "OK", data: [{ cve, epss: "0.12", date: "2026-12-01" }] } }));
    await page.goto(origin + "/#/packs?tab=installed");
    const card = page.locator('.pk-row[data-pk-doc="security-watch"]');
    await card.locator("[data-pk-doc-open]").click();
    const talk = page.locator("#drawerBody .pk-talk-item");
    await talk.first().waitFor();
    assert.equal(await talk.count(), 3);
    for (const theme of ["dark","light"]) {
      await page.evaluate(t => document.documentElement.dataset.theme = t,theme);
      await page.setViewportSize({width:theme === "dark" ? 390 : 1400,height:980});
      await talk.last().scrollIntoViewIfNeeded();
      assert.equal(await talk.locator("img").count(),3);
      await talk.locator("img").evaluateAll(images => Promise.all(images.map(image => image.decode())));
      if (process.argv[5]) await page.screenshot({path:path.join(path.dirname(process.argv[5]),"pack-" + theme + ".png")});
    }
    await page.keyboard.press("Escape");
    await card.getByRole("link",{name:"開く"}).click();
    const fr = page.frameLocator('iframe[data-pack-frame="security-watch"]');
    const click = act => fr.locator('[data-act="' + act + '"]').first().click();
    const fill = (id, text) => fr.locator("#" + id).fill(text);
    const tab = value => fr.locator('#tabs [data-v="' + value + '"]').click();
    const notice = text => fr.locator("#notice").filter({ hasText: text }).waitFor();
    const stored = () => JSON.parse(fs.readFileSync(path.join(ws, "data/pack-store/security-watch.json"), "utf8"));
    const upload = data => fr.locator("#report-file").setInputFiles({ name: "scan.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
    const pick = async (id, value) => {
      await fr.locator("#" + id + " .ds-pick-btn").click();
      await fr.locator("#" + id + ' [role="option"][data-v="' + value + '"]').click();
    };
    const shot = async name => {
      if (process.argv[5]) {
        fs.mkdirSync(path.dirname(process.argv[5]), {recursive:true});
        await fr.locator("main").screenshot({path:path.join(path.dirname(process.argv[5]), name + ".png")});
      }
    };
    await fr.getByText("まだ点検していません").waitFor();   // the full check is the first tab
    await tab("home"); await fr.locator('[data-act="asset-new"]').waitFor();
    await page.addStyleTag({content:"#pkStart, #toast { visibility: hidden !important }"});
    await shot("welcome");
    const scenarios = await fr.locator("main").evaluate(() => {
      const record = { revision:"r", status:"ok", count:0, at:"2026-12-12T14:00Z", next:"2099-12-19T14:00Z" };
      const watches = Array.from({length:7}, () => ({assetId:"demo",enabled:true,revision:"r",result:{...record}}));
      const render = () => SecurityDashboard.overview(SecurityDashboard.coverage({watches,runs:[]},"demo",true),[],12,true);
      const ok = render();
      watches[2].result.status = "partial"; const partial = render();
      watches[2].revision = "changed"; const pending = render();
      watches[2].result = {...record, revision:"changed", next:"2000-01-01T00:00Z"};
      return [ok,partial,pending,render()];
    });
    assert.match(scenarios[0],/7 .* 7 部品で照会成功/);
    assert.match(scenarios[0],/該当する告知 0件/);
    assert.match(scenarios[1],/一部取得・失敗/);
    assert.match(scenarios[2],/取得待ち/);
    assert.match(scenarios[3],/予定時刻を超過/);
    await click("asset-new"); await fill("asset-name", "受注ポータル（架空例）");
    assert.equal(await fr.locator("#owner").count(), 0);   // the fields for a team are hidden at first
    await click("save-asset"); await tab("home"); await click("team"); await fr.locator('#tabs [data-v="controls"]').waitFor();
    await click("asset-edit"); await fill("owner", "開発チーム");
    await fr.locator("#exposure").selectOption("外部公開"); await fr.locator("#importance").selectOption("高"); await click("save-asset");
    await tab("home"); await fr.getByText("最初のチェックを始めましょう").waitFor();
    await click("intake"); await fill("pkg-name", "example-ledger"); await fill("pkg-version", "1.0.0"); await click("lookup"); await notice("新規 1件");
    assert.deepEqual(queries[0], { package: { name: "example-ledger", ecosystem: "npm" }, version: "1.0.0" });
    assert.equal(queries[1].page_token, "next");
    await fr.locator(".received-row").filter({ hasText: "High" }).waitFor(); await click("review");
    const brief = fr.locator("#editor .brief");
    assert.equal(await brief.locator(".flow li").count(), 3);
    assert.match(await brief.innerText(), /時間・メモリ/);
    assert.match(await brief.innerText(), /1\.0\.1/); assert.ok(!(await brief.innerText()).includes("99.0.0"));
    assert.match(await brief.innerText(), /未判定/); assert.match(await brief.innerText(), /修正後の確認/);
    if (process.argv[5]) {
      fs.mkdirSync(path.dirname(process.argv[5]), { recursive: true });
      await brief.screenshot({ path: path.join(path.dirname(process.argv[5]), "explanation.png") });
    }
    await click("ai-finding"); const consent = page.locator("dialog.ask-ok[open]");
    await consent.waitFor(); assert.ok((await consent.textContent()).includes(cve)); assert.ok(!(await consent.textContent()).includes("受注ポータル"));
    await consent.locator("button[value=ok]").click(); await page.waitForFunction(() => CH.panes[CH.ap].draft.includes("CVE-2099-0001"));
    await fill("action", "修正済みの版を検証環境で確認する"); await click("intel");
    await fr.getByText(/掲載あり.*12%/).waitFor();
    assert.equal(await fr.locator("#action").inputValue(), "修正済みの版を検証環境で確認する");
    await fr.locator("#impact").selectOption("影響あり"); await fr.locator("#phase").selectOption("完了"); await click("save-review");
    await fr.locator("#form-error").filter({ hasText: "根拠" }).waitFor();
    await fill("decision", "本番の部品表で対象版を確認"); await click("save-review");
    await fr.locator("#form-error").filter({ hasText: "証跡" }).waitFor();
    await fr.locator("#phase").selectOption("対応中"); await click("save-review"); await notice("対応を保存");
    await tab("intake");
    const deps = { checked_at: "2026-11-18T12:00:00Z", errors: ["metadata failed"], items: [
      { name: "example-ledger", version: "1.0.0", kind: "vendor", vulns: [{ id: cve, summary: "同じ指摘", fixed: "1.0.1" }] },
      { name: "partial", version: "1", vulns: null },
    ] };
    await upload(deps); await notice("欠損・照会失敗"); assert.equal(stored().findings.length, 1);
    assert.equal(stored().findings[0].phase, "対応中");
    const sarif = { version: "2.1.0", runs: [{ tool: { driver: { name: "サンプル静的検査", rules: [{ id: "CFG-201", shortDescription: { text: "監査ログの保存期間を確認" } }] } },
      results: [{ ruleId: "CFG-201", message: { text: "raw-message-excluded" }, partialFingerprints: { locationHash: "abc" }, locations: [{ physicalLocation: { artifactLocation: { uri: "config/log.yaml" }, region: { startLine: 8 } } }] }] }] };
    await upload(sarif); await notice("新規 1件"); await upload(sarif); await notice("新規 0件");
    assert.equal(stored().findings.length, 2); assert.ok(!JSON.stringify(stored()).includes("raw-message-excluded"));
    await fill("pkg-name", "offline-demo"); await fill("pkg-version", "1.0.0"); await click("lookup"); await notice("照会が完了していません");
    assert.equal(stored().findings.length, 2);
    await fill("pkg-name", "example-ledger"); await fill("pkg-version", "2.0.0"); await click("lookup"); await notice("抽出 0件");
    assert.equal(stored().findings[0].phase, "対応中");
    await tab("controls"); assert.equal(await fr.locator(".control").count(), 12);
    await fr.locator('[data-act="control"][data-id="recovery"]').click(); await fr.locator("#outcome").selectOption("要対応"); await click("save-control");
    await fr.locator("#form-error").filter({ hasText: "根拠" }).waitFor(); await fill("evidence", "復元訓練の記録を運用担当と照合する"); await click("save-control"); await notice("対応一覧に反映");
    await tab("queue"); assert.equal(await fr.locator(".record").count(), 3);
    if (process.argv[5]) {
      fs.mkdirSync(path.dirname(process.argv[5]), { recursive: true }); await fr.locator("main").screenshot({ path: process.argv[5] });
    }
    await tab("home"); await shot("overview");
    await fr.locator('[data-act="severity"][data-id="High"]').click();
    assert.equal(await fr.locator(".record").count(), 1);
    await pick("level-filter", "すべて");
    await click("report"); assert.match(await fr.locator("#report-text").inputValue(), /未点検 11/); await click("close");
    await click("review"); await fr.locator("#phase").selectOption("完了"); await fill("verification", "配備版2.0.0、照会記録を照合"); await click("save-review"); await notice("対応を保存");
    await page.reload(); await tab("queue"); await fr.locator(".record").first().waitFor(); assert.equal(await fr.locator(".record").count(), 2);
    await tab("intake"); await upload({ ...deps, checked_at: new Date().toISOString() }); await notice("新規 0件");
    const reopened = stored().findings[0]; assert.equal(reopened.phase, "再確認待ち");
    assert.ok(reopened.history.some(h => h.phase === "完了" && h.verification.includes("配備版2.0.0")));
    const other = await context.newPage(); await other.goto(origin + "/#/security-watch");
    const stale = other.frameLocator('iframe[data-pack-frame="security-watch"]');
    await stale.locator('#tabs [data-v="home"]').click(); await stale.locator('[data-act="asset-edit"]').click();
    await click("asset-new"); await fill("asset-name", "経理端末（架空例）"); await click("save-asset"); await notice("対象を保存");
    await stale.locator("#owner").fill("上書きしない"); await stale.locator('[data-act="save-asset"]').click();
    await stale.locator("#form-error").filter({hasText:"別の画面"}).waitFor();
    assert.equal(stored().assets.length, 2); assert.equal(stored().assets[0].owner, "開発チーム");
    await other.close();
    await tab("queue"); assert.equal(await fr.locator(".record").count(), 0); await tab("controls");
    assert.equal(await fr.getByRole("button", { name: "未点検", exact: true }).count(), 12);
    await tab("intake");
    const severities = await fr.locator("main").evaluate(() => [
      { severity: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H" },
      { severity: "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H" },
      { severity: "CVSS:4.0/AV:N" }, { severity: "MODERATE" }, { severity: 0 }, { severity: "unclassified" },
      { cvss: "9.5", cvssVersion: "v2.0" }, { cvss: "3.9", cvssVersion: "v3.1" },
    ].map(f => SecurityGuidance.severity(f).level));
    assert.deepEqual(severities, ["Critical", "Critical", "未評価", "Medium", "None", "未評価", "High", "Low"]);
    const code = (name, contents) => ({ name, mimeType: "text/plain", buffer: Buffer.from(contents) });
    const files = [
      code("client.py", "import requests\n# requests.get(url, verify=False)\nlabel = 'private-sentinel'\nrequests.get(endpoint,\n verify=False)\n"),
      code("settings.ts", "const secure = { rejectUnauthorized: true };\nconst other = { rejectUnauthorized: false };"),
      code("readme.txt", "private-sentinel"),
    ];
    const externalBefore = external.length;
    await fr.locator("#code-files").setInputFiles(files); await notice("新規 2件");
    const codeFindings = stored().findings.filter(f => f.kind === "ローカルコード");
    assert.deepEqual(codeFindings.map(x => x.location).sort(), ["client.py#4", "settings.ts#2"]);
    assert.ok(!JSON.stringify(stored()).includes("private-sentinel")); assert.equal(externalBefore, external.length);
    await fr.locator(".received-row").filter({ hasText: "HTTPクライアント" }).locator("button").click();
    assert.match(await brief.innerText(), /通信相手の身元/); assert.match(await brief.innerText(), /信頼できない証明書/);
    await click("ai-finding"); await consent.waitFor();
    const prompt = await consent.innerText(); assert.match(prompt, /CWE-295/); assert.ok(!prompt.includes("client.py"));
    await consent.locator("button[value=ok]").click(); await click("close");
    await fr.locator("#code-files").setInputFiles(files); await notice("新規 0件");
    // フォルダ選択の経路で6種のルールと、除外・安全な設定を確かめる。
    const folder = path.join(ws, "example-project");
    fs.mkdirSync(path.join(folder, "vendor"), { recursive: true });
    fs.writeFileSync(path.join(folder, "vendor/ignored.py"), "yaml.unsafe_load(data)");
    fs.writeFileSync(path.join(folder, "entries.py"), "import flask, ssl, yaml\nssl._create_unverified_context()\nyaml.unsafe_load(source)\napp.run(debug=True)\nyaml.safe_load(source)");
    fs.writeFileSync(path.join(folder, "client.js"), "process.env.NODE_TLS_REJECT_UNAUTHORIZED='0';\nprocess.env.NODE_TLS_REJECT_UNAUTHORIZED='0' + suffix;");
    await fr.locator("#code-folder").setInputFiles(folder); await notice("新規 4件");
    const summaries = stored().findings.filter(f => f.kind === "ローカルコード");
    assert.equal(new Set(summaries.map(x => x.ref)).size, 6); assert.ok(!summaries.some(x => x.location.includes("vendor/")));
    await tab("queue"); await pick("level-filter", "Medium"); assert.equal(await fr.locator(".record").count(), 1);
    await pick("level-filter", "Critical"); assert.equal(await fr.locator(".record").count(), 0);
    await pick("level-filter", "すべて"); await tab("intake"); await fill("pkg-name", "public-demo"); await fill("pkg-version", "1.0.0");
    await fr.locator("#watch-hours").selectOption("168"); await click("watch-add"); await notice("定期取得を登録");
    const monitor = stored().watches[0]; assert.equal(monitor.hours, 168);
    await page.goto(origin + "/#/packs");
    const worker = [
      "from pathlib import Path", "import sys, threading, security_watch as sw",
      "row = dict(id='DEMO-SCHEDULED', summary='定期取得した架空の告知', database_specific=dict(severity='CRITICAL', cwe_ids=['CWE-400']))",
      "result = sw.tick(Path(sys.argv[1]), threading.Lock(), lookup=lambda w: ({row['id']: row}, []))",
      "assert result == 1",
    ].join("\n");
    execFileSync("python3", ["-c", worker, ws], { cwd: root, env: { ...env, PYTHONPATH: path.join(root, "tools") } });
    assert.ok(!stored().findings.some(f => f.ref === "DEMO-SCHEDULED"));
    await page.goto(origin + "/#/security-watch");
    await tab("home"); await fr.locator("#asset-pick").waitFor(); await pick("asset-pick", monitor.assetId); await tab("queue");
    await fr.locator(".record").filter({ hasText: "定期取得した架空の告知" }).waitFor();
    await tab("home"); await fr.getByText(/1 .* 1 部品で照会成功/).first().waitFor();
    await click("history"); await fr.getByText(/毎週.*取得 1件.*次回/).waitFor();
    await click("watch-sync"); await notice("新しい受信結果はありません");
    assert.equal(stored().findings.filter(f => f.ref === "DEMO-SCHEDULED").length, 1);
    await click("watch-toggle"); await fr.getByRole("button", { name: "再開", exact: true }).waitFor();
    assert.equal(stored().watches[0].enabled, false);
    await click("watch-toggle"); await fr.getByRole("button", { name: "停止", exact: true }).waitFor();
    await click("watch-toggle"); await notice("定期取得の設定を更新");
    await fr.getByRole("button", { name: "再開", exact: true }).waitFor();
    const beforeImport = external.length;
    const inventory = async (name, data) => fr.locator("#inventory-file").setInputFiles(code(name,data));
    await inventory("requirements.txt", "demo==1.2.3\ndemo==1.2.3\nother>=2\n# excluded");
    await fr.locator("#candidates button").first().waitFor().catch(async error => {
      console.error(await fr.locator("#notice").textContent(), errors); throw error;
    });
    assert.equal(await fr.locator("#candidates button").count(),1);
    assert.ok(await fr.locator('[data-act="register"]').isDisabled());
    await click("close");
    await inventory("package-lock.json", JSON.stringify({lockfileVersion:3,packages:{
      "":{name:"private-sentinel"}, "node_modules/example":{version:"2.0.0"},
      "node_modules/internal":{version:"1.0.0",resolved:"https://example.org/internal"},
      "node_modules/other":{version:"1.0.0"}
    }}));
    await fr.locator("#candidates button").first().waitFor().catch(async error => {
      console.error(await fr.locator("#notice").textContent(), errors); throw error;
    });
    assert.equal(await fr.locator("#candidates button").count(),2);
    assert.equal(external.length, beforeImport);
    await fr.locator("#candidates button").first().click();
    await click("register"); await notice("1部品を登録");
    assert.equal(stored().watches.length,2);
    assert.equal(stored().watches[1].name,"example");
    await tab("projects"); await fr.locator('[data-act="project"]').first().click();
    await fr.locator(".lead").waitFor();
    await click("review");
    await click("ai-task"); await consent.waitFor();
    assert.match(await consent.innerText(), /タスクの案/);
    assert.ok(!(await consent.innerText()).includes("受注ポータル"));
    await consent.locator("button[value=ok]").click(); await click("close");
    await page.addStyleTag({content:"#pkStart, #toast { visibility: hidden !important }"});
    await page.evaluate(() => document.documentElement.dataset.theme = "dark");
    await fr.locator("main").evaluate(() => DSUI.theme());
    await shot("dark");
    await page.setViewportSize({ width: 390, height: 840 });
    await page.locator('iframe[data-pack-frame="security-watch"]').evaluate(el => el.style.height = "1650px");
    await shot("mobile");
    for (const view of ["home","projects","queue","controls","intake"]) {
      await tab(view);
      const overflow = await fr.locator("main").evaluate(el => el.scrollWidth <= el.clientWidth + 1 ? [] :
        [...el.querySelectorAll("*")].filter(x => x.getBoundingClientRect().right > el.clientWidth + 1).map(x => x.id || x.className || x.tagName).slice(0,8));
      assert.deepEqual(overflow,[],view + " overflow " + overflow.join(","));
    }
    await page.setViewportSize({ width: 470, height: 840 }); await fr.locator("main").waitFor();
    assert.ok(await fr.locator("main").evaluate(el => el.scrollWidth <= el.clientWidth + 1), "狭い画面で横にはみ出さない");
    if (process.platform !== "win32") {
      await page.setViewportSize({width:1400,height:980});
      await page.locator('iframe[data-pack-frame="security-watch"]').evaluate(el => el.style.removeProperty("height"));
      await page.evaluate(() => document.documentElement.dataset.theme = "light");
      await fr.locator("main").evaluate(() => DSUI.theme());
      await click("asset-new"); await fill("asset-name","注文アプリ（架空例）"); await click("save-asset");
      await fr.locator("#asset-pick .ds-pick-btn").filter({hasText:"注文アプリ"}).waitFor();
      await fill("github-repo","https://github.com/example/orders.git");
      await fr.locator('#github-frequency [data-v="168"]').click();
      const alert = {number:42, state:"open",dependency:{package:{name:"example-package",ecosystem:"npm"}},
        security_advisory:{severity:"high",summary:"依存部品の更新が必要です（架空例）",ghsa_id:"GHSA-xxxx-yyyy-zzzz",description:"private-sentinel"},
        security_vulnerability:{first_patched_version:{identifier:"2.0.1"}}};
      fs.writeFileSync(fixture,JSON.stringify([alert]));
      await click("github-connect");
      await consent.waitFor().catch(async err=>{console.error(await fr.locator("#notice").textContent(),errors);throw err;});
      assert.match(await consent.innerText(), /example\/orders/);
      await consent.locator("button[value=cancel]").click();
      assert.ok(!fs.existsSync(path.join(ws,".bridge","security-github.json")));
      await click("github-connect"); await consent.locator("button[value=ok]").click();
      await notice("未解決 1件").catch(async err=>{console.error(await fr.locator("#notice").textContent(),errors);throw err;});
      assert.ok(!JSON.stringify(stored()).includes("private-sentinel"));
      assert.equal(stored().findings.filter(f=>f.githubRepo).length,1);
      const code = {number:42, state:"open", tool:{name:"CodeQL"},
        rule:{id:"demo/check",description:"入力の確認が必要です（架空例）",security_severity_level:"critical"},
        most_recent_instance:{location:{path:"src/orders.js",start_line:21},message:{text:"private-sentinel"}}};
      const high = (number, id, description, file) => ({...code,number,
        rule:{id,description,security_severity_level:"high"},
        most_recent_instance:{location:{path:file,start_line:10}}});
      const alerts = [code, high(43,"py/path-injection","保存先の範囲を確認","src/orders.py"),
        high(44,"js/tainted-format-string","書式の扱いを確認","src/display.js"),
        high(45,"demo/check","テストデータを確認","tests/orders.js")];
      fs.writeFileSync(fixture + ".code", JSON.stringify(alerts));
      await click("github-enable-codeql");
      await consent.waitFor();
      assert.match(await consent.innerText(), /CodeQL.*[\s\S]*example\/orders/);
      await consent.locator("button[value=ok]").click();
      await notice("CodeQL 未解決 4件");
      const fromCode = () => stored().findings.filter(f => f.kind === "GitHub CodeQL");
      assert.equal(fromCode().length,alerts.length);
      assert.equal(fromCode()[0].location,"src/orders.js:21");
      assert.equal(fromCode()[0].url,"https://github.com/example/orders/security/code-scanning/42");
      assert.ok(!JSON.stringify(stored()).includes("private-sentinel"));
      await page.setViewportSize({width:1400,height:1450});
      await tab("home"); await shot("github");
      const unchanged = stored();
      const grouped = await fr.locator("main").evaluate(() => {
        const sample = {kind:"GitHub CodeQL", ref:"demo/type", title:"Example", severity:"high", githubRepo:"demo/orders"};
        const rows = Array.from({length:11}, (_,i) => ({f:{...sample, id:String(i), location:i < 8 ? "a.js:1" : "b.js:2"}}));
        const groups = SecurityGroups.collect([...rows, {f:{...sample, githubRepo:"demo/other"}},
          {f:{...sample,kind:"GitHub Dependabot"}}]);
        const panel = document.createElement("section");
        panel.innerHTML = SecurityGroups.list(groups, () => "<button></button>", new Set(), x=>x);
        return [groups.length, groups[0].items.length, groups[0].files.size,
          panel.querySelectorAll(".group-file").length, panel.querySelectorAll(".group-file button").length];
      });
      assert.deepEqual(grouped, [3,11,2,2,11]);
      const group = fr.locator(".finding-group");
      await click("show-group");
      await fr.locator(".finding-group[open]").waitFor();
      assert.match(await fr.locator("#group-count").innerText(), /4種類 · 5件/);
      assert.match(await group.locator("summary").innerText(), /P0 1件.*P3 1件/);
      assert.equal(await group.locator(".record:visible").count(),2);
      const planPath = path.join(ws,"data/pack-store/security-watch/group-plans/by-rule.json");
      const plans = () => JSON.parse(fs.readFileSync(planPath,"utf8"));
      const editPlan = group.locator('[data-act="group-plan"]');
      const dialog = fr.locator(".ds-modal").first();
      const planText = dialog.locator('[name="text"]');
      const submitPlan = dialog.locator('[data-r="1"]');
      const policy = "共通部品を先に修正する。\n注文画面とサンプルで動作を確認する。";
      await editPlan.click();
      await submitPlan.click();
      await dialog.locator(".ds-error:visible").waitFor();
      await planText.fill("<b>メモ</b>");
      await dialog.locator('[name="owner"]').fill("開発チーム");
      await dialog.locator('[name="reviewOn"]').fill("2026-12-21");
      await submitPlan.click();
      await notice("方針を保存");
      assert.equal(await group.locator(".plan-text").innerText(),"<b>メモ</b>");
      assert.equal(await group.locator(".plan-text b").count(),0);
      await editPlan.click();
      assert.equal(await planText.inputValue(),"<b>メモ</b>");
      await planText.fill(policy);
      await submitPlan.click();
      await dialog.waitFor({state:"hidden"});
      assert.equal(Object.values(plans())[0].text,policy);
      assert.match(await group.locator(".plan-preview").innerText(),/開発チーム.*2026-12-21/);
      assert.equal(await fr.locator(".has-plan").count(),1);
      await shot("groups");
      await group.locator("summary").click();
      assert.equal(await group.locator(".record:visible").count(),0);
      await tab("home");
      const ranks = await fr.locator("main").evaluate(el => {
        const row = {kind:"GitHub CodeQL", severity:"high", ref:"demo/check", location:"docs/demo.html:1"};
        return [row, {...row, impact:"影響あり"}, {...row,severity:"medium"}, {...row,kind:"GitHub Dependabot"}]
          .map(f => SecurityReview.priority(f)?.code || null);
      });
      assert.deepEqual(ranks, ["P3","P1",null,null]);
      assert.equal(await fr.locator('[data-act="priority"]').count(),4);
      await click("report");
      assert.match(await fr.locator("#report-text").inputValue(),/P0 最優先 1件.*P3 利用状況を確認 1件/);
      assert.equal((await fr.locator("#report-text").inputValue()).split(policy).length,2);
      await click("close");
      await page.setViewportSize({width:390,height:1950});
      await page.evaluate(() => document.documentElement.dataset.theme = "dark");
      await fr.locator("main").evaluate(() => DSUI.theme());
      await shot("priority-dark");
      assert.ok(await fr.locator("main").evaluate(el=>el.scrollWidth <= el.clientWidth+1));
      await fr.locator('[data-act="priority"][data-id="P1"]').click();
      await fr.locator(".record").filter({hasText:"CodeQL #43"}).waitFor();
      assert.equal(await fr.locator(".record").count(),1);
      await pick("priority-filter","P3");
      assert.match(await fr.locator(".record").innerText(),/CodeQL #45/);
      assert.equal(await fr.locator(".single-group .plan-text").innerText(),policy);
      await click("group-plan");
      await dialog.getByText(/全2件/).waitFor();
      await planText.fill("取り消す変更");
      await dialog.locator('[data-r="0"]').click();
      assert.equal(Object.values(plans())[0].text,policy);
      await pick("priority-filter","すべて");
      await pick("source-filter","GitHub CodeQL");
      assert.match(await fr.locator("#group-count").innerText(), /3種類 · 4件/);
      await group.locator("summary").click();
      await shot("groups-dark");
      assert.ok(await fr.locator("main").evaluate(el=>el.scrollWidth <= el.clientWidth+1));
      await fr.locator('#queue-mode [data-v="list"]').click();
      assert.equal(await group.count(),0);
      assert.deepEqual(await fr.locator(".record .priority-badge").allTextContents(),["P0","P1","P2","P3"]);
      await fr.locator('#queue-mode [data-v="group"]').click();
      await fr.locator(".finding-group[open]").waitFor();
      assert.deepEqual(stored(), unchanged);
      assert.ok(await fr.locator("main").evaluate(el=>el.scrollWidth <= el.clientWidth+1));
      await page.setViewportSize({width:1400,height:980});
      await fr.locator(".record").filter({hasText:"CodeQL #42"}).click();
      await fr.locator(".priority-note").filter({hasText:"P0 · 最優先"}).waitFor();
      assert.equal(await fr.locator("#editor .plan-text").innerText(),policy);
      await fill("action","Review notes"); await click("save-review"); await notice("対応を保存");
      await fr.locator(".finding-group[open]").waitFor();
      assert.equal(fromCode().find(f=>f.component==="CodeQL #45").action,"");
      await tab("home");
      await click("github"); await click("github-refresh");
      await fr.locator('[data-act="github-refresh"]:enabled').waitFor();
      assert.equal(stored().findings.filter(f=>f.githubRepo).length,alerts.length + 1);
      fs.writeFileSync(fixture,JSON.stringify({message:"Dependabot alerts are disabled for this repository."}));
      await click("github-refresh"); await notice("Dependabot alerts が無効");
      assert.ok(!stored().findings.find(f=>f.githubRepo).githubAbsent);
      await tab("home"); await fr.getByText(/Dependabot alerts が無効/).first().waitFor();
      await click("github");
      fs.writeFileSync(fixture,"[]");
      await click("github-refresh"); await notice("未解決 0件");
      const goneDir = path.join(ws,"data/pack-store/security-watch/group-gone");
      const archived = () => fs.existsSync(goneDir) ? fs.readdirSync(goneDir).flatMap(name => JSON.parse(fs.readFileSync(path.join(goneDir,name),"utf8")).findings) : [];
      assert.deepEqual(archived().map(f=>f.kind),["GitHub Dependabot"]);   // nobody had handled it, so it moved to the history
      assert.ok(archived()[0].githubAbsent && !stored().findings.some(f=>f.kind === "GitHub Dependabot"));
      assert.equal(fromCode().length,alerts.length);
      assert.equal(fromCode()[0].action,"Review notes");
      assert.ok(!fromCode()[0].githubAbsent);
      // An unhandled finding that left GitHub's open list moves to the history; a handled one stays in the queue.
      const leftCount = () => fr.locator('#tabs [data-v="queue"]').innerText().then(s=>Number(s.match(/\d+/)?.[0] || 0));
      const codeAlerts = fs.readFileSync(fixture + ".code","utf8");
      const before = await leftCount();
      fs.writeFileSync(fixture + ".code",JSON.stringify(alerts.slice(-1)));
      await tab("home"); await click("github"); await click("github-refresh"); await notice("CodeQL 未解決 1件");
      assert.deepEqual(stored().findings.filter(f=>f.githubAbsent).map(f=>f.action),["Review notes"]);
      const untouched = archived();
      assert.equal(untouched.length,3);
      await tab("queue");
      await fr.locator(".gone-history > summary").filter({hasText:"3件"}).click();
      assert.equal(await fr.locator(".gone-group").count(),3);
      await shot("gone");
      const left = await leftCount();
      assert.ok(left < before);
      await click("report");
      assert.match(await fr.locator("#report-text").inputValue(), /GitHub から消えた指摘　\d+件/);
      await fr.locator("#editor").press("Escape");
      fs.writeFileSync(fixture + ".code",codeAlerts);
      await tab("home"); await click("github"); await click("github-refresh"); await notice("CodeQL 未解決 " + alerts.length + "件");
      assert.ok(!fromCode()[0].githubAbsent);
      assert.deepEqual([fromCode().length,archived().length],[alerts.length,1]);   // back in the ledger, once
      assert.ok(untouched.filter(f=>f.kind === "GitHub CodeQL").every(f=>fromCode().some(x=>x.id === f.id && !x.githubAbsent)));
      assert.equal(await leftCount(), before);
      await tab("home"); await click("to-queue");
      await tab("queue");
      await fr.locator(".record").filter({hasText:"CodeQL #42"}).click();
      await fr.locator("#impact").selectOption("影響なし");
      await fill("decision","Example review"); await click("save-review"); await notice("対応を保存");
      await tab("home");
      assert.ok(await fr.locator('[data-act="priority"][data-id="P0"]').isDisabled());
      await click("github");
      await click("github-disable-codeql"); await consent.locator("button[value=ok]").click();
      await fr.locator('[data-act="github-enable-codeql"]').waitFor();
      await click("github-disconnect"); await consent.locator("button[value=ok]").click();
      await notice("解除しました");
      // A second plan added from chat must survive edits and deletion of the first one.
      const other = fromCode().find(f=>f.component==="CodeQL #43");
      const otherKey = JSON.stringify([other.assetId,other.kind,other.githubRepo.toLowerCase(),"",other.ref,null]);
      const fromChat = {[otherKey]:{text:"別のルールの対応方針",owner:"",reviewOn:"",updatedAt:new Date().toISOString()}};
      fs.writeFileSync(planPath,JSON.stringify({...plans(),...fromChat}));
      await page.reload();
      await page.addStyleTag({content:"#pkStart, #toast { visibility: hidden !important }"});
      await tab("home"); await pick("asset-pick",fromCode()[0].assetId);
      await tab("queue");
      const single = fr.locator(".single-group").filter({hasText:"CodeQL #45"});
      await single.locator(".plan-text").waitFor();
      assert.equal(await single.locator(".plan-text").innerText(),policy);
      assert.equal(await fr.locator(".single-group").filter({hasText:"CodeQL #43"}).locator(".plan-text").innerText(),fromChat[otherKey].text);
      const afterRefresh = stored();
      const editSingle = single.locator('[data-act="group-plan"]');
      await editSingle.click();
      await planText.fill("保存中の下書き");
      const changed = plans();
      Object.values(changed)[0].text = "別画面の変更";
      fs.writeFileSync(planPath,JSON.stringify(changed));
      await submitPlan.click();
      await dialog.locator(".ds-error").filter({hasText:"別の画面"}).waitFor();
      assert.equal(await planText.inputValue(),"保存中の下書き");
      assert.deepEqual(plans(),changed);
      await dialog.locator('[data-r="0"]').click();
      await editSingle.click();
      assert.equal(await planText.inputValue(),"別画面の変更");
      await dialog.locator('[data-r="more"]').click();
      await fr.locator('.ds-modal').last().locator('[data-r="1"]').click();
      await notice("方針を削除");
      assert.deepEqual(plans(),fromChat);
      assert.deepEqual(stored(),afterRefresh);
      assert.equal(stored().findings.filter(f=>f.githubRepo).length,alerts.length);
    }
    if (process.env.SECURITY_WATCH_LIVE === "1") {
      await page.unrouteAll(); await tab("intake");
      await fr.locator("#eco").selectOption("PyPI"); await fill("pkg-name", "packaging"); await fill("pkg-version", "24.2");
      await click("lookup"); await notice("PyPI / packaging"); assert.deepEqual(stored().runs[0].notes, []);
      await click("manual"); await fill("title", "公開指標の接続確認"); await fill("ref", "CVE-2021-44228");
      await click("save-manual"); await click("intel"); await fr.getByText(/掲載あり.*FIRST EPSS.*%/).waitFor({timeout:20000});
      console.log("OSV / CISA KEV / FIRST EPSS 実接続をパック画面で確認");
    }
    assert.deepEqual(errors, []);
    console.log("security-watch: GitHub and group plans (POSIX only), installation, severity and diagram, remediation, six local rules, folder and file scan, weekly watch while closed, pause/resume, OSV/KEV/EPSS, reports, recheck and mobile OK");
  } finally {
    try { await browser?.close(); } finally { if (server) { const stopped = once(server, "exit"); server.kill(); await stopped; } fs.rmSync(ws, { recursive: true, force: true }); }
  }
}
test().catch(e => { console.error(e); process.exitCode = 1; });
