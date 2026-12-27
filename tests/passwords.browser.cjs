// node tests/passwords.browser.cjs <playwright-core> <test Chromium or -> [directory for README screenshots]
// Password ledger in a temporary workspace, including stand-ins for both desktop hosts.
// Outside: a download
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

(async () => {
  const app = path.resolve(__dirname, ".."), shots = process.argv[4];
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "passwords-test-"));
  const ws = path.join(temp, "workspace"), testHome = path.join(temp, "home");
  let browser, server, serverLog = "";
  const errors = [];
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, {recursive: true});
    fs.mkdirSync(testHome);
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({installed_official: ["passwords"], enabled: ["passwords"], catalogs: []}));
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace("pack_welcome: true", "pack_welcome: false"));
    const port = await availablePort(), origin = `http://127.0.0.1:${port}`;
    const pythonLibs = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], {encoding: "utf8"}).trim();
    // BRIDGE_VAULT_PLAIN keeps the memo vault away from the real Keychain.
    server = spawn("python3", [path.join(app, "tools/tasks.py"), "serve", String(port)], {
      cwd: ws, env: {PATH: process.env.PATH, HOME: testHome, USERPROFILE: testHome, BRIDGE_HOME: ws, BRIDGE_VAULT_PLAIN: "1",
        BRIDGE_AUTORELOAD: "0", PYTHONUTF8: "1", PYTHONUSERBASE: pythonLibs}, stdio: ["ignore", "ignore", "pipe"],
    });
    server.stderr.on("data", chunk => { serverLog = (serverLog + chunk).slice(-3000); });
    for (let i = 0; ; i++) {
      try {
        const probe = await fetch(origin + "/packs.js");
        await probe.arrayBuffer(); // Drain the response before the local server closes its socket.
        if (probe.ok) break;
      } catch {}
      if (i > 120 || server.exitCode !== null) throw Error("The test server did not start");
      await delay(150);
    }
    browser = await launchChromium();
    const context = await browser.newContext({viewport: {width: 1280, height: 820}, reducedMotion: "reduce", locale: "ja-JP", acceptDownloads: true});
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", e => errors.push(e.stack || e.message));
    page.on("console", m => { if (m.type() === "error" && !/status of (400|423)/.test(m.text())) errors.push(m.text()); });
    await page.addInitScript(() => {
      window.copied = [];
      Object.defineProperty(navigator, "clipboard", {value: {writeText: async (s) => { window.copied.push(s); }}});
    });
    const modal = page.locator(".ds-modal"), root = page.locator("[data-pw-root]"), rows = root.locator(".pw-row");
    const save = () => modal.locator('[data-r="1"]').click(), closed = () => modal.waitFor({state: "detached"});
    const refused = () => modal.locator(".ds-error:not([hidden])").waitFor();
    const fillIn = async (v) => { for (const [k, x] of Object.entries(v)) await modal.locator(`[name="${k}"]`).fill(x); };
    const pickSelect = (name, v) => modal.locator(`[name="${name}"]`).evaluate((el, x) => { el.value = x; el.dispatchEvent(new Event("change", {bubbles: true})); }, v);
    const copied = async (n) => { await page.waitForFunction((x) => window.copied.length === x, n); return page.evaluate(() => window.copied.at(-1)); };
    const menu = async (act) => { await root.locator(".pw-menu [data-chat-pick]").click(); await root.locator(`[data-pw-do="${act}"]`).click(); };
    const boxFile = path.join(ws, "data/passwords.private.yaml");
    const PASS = "correct horse battery", NEXT = "purple river seven lamps", BACKUP = "another four word phrase";

    // First run: weak or mismatched passphrases are refused
    await page.goto(origin + "/#/passwords");
    await page.mouse.move(640, 400);  // Start away from the hover-triggered sidebar.
    await root.locator("[data-pw-setup]").click();
    const marks = () => modal.locator(".pw-rules li").evaluateAll((els) => els.map((e) => e.className || "-").join(" "));   // length, mixed, kinds, same
    for (const [pass, again, want] of [["", "", "- - - -"], ["short", "", "ng ok ng -"], ["123456789012", "1", "ok ng ok ng"], ["aaaaaaaaaaaa", "aaaaaaaaaaaa", "ok ok ng ok"], [PASS, PASS, "ok ok ok ok"]]) {
      await fillIn({pass, again}); assert.equal(await marks(), want);
      if (shots && want.startsWith("ok ng")) await page.screenshot({path: path.join(shots, "rules.png")});
    }
    for (const [pass, again] of [["short", "short"], ["123456789012", "123456789012"], [PASS, "different"]]) { await fillIn({pass, again}); await save(); await refused(); }
    if (shots) await page.screenshot({path: path.join(shots, "setup.png")});
    await fillIn({pass: PASS, again: PASS}); await save(); await closed();
    await root.locator(".ds-empty [data-pw-add]").waitFor();

    // A Windows desktop starts with no cached key. Enrollment requires the passphrase again.
    const win = await browser.newPage({locale:"ja-JP"});
    win.setDefaultTimeout(10000);
    await win.addInitScript(() => {
      let stored;
      window.dayShirubeWeb = {postMessage(m) {
        const host = window.DayShirubeHost;
        if (m.op === "vaultState") host.vaultState({windows:true,touch:true,enrolled:!!stored});
        if (m.op === "vaultEnroll") { stored = m.key; host.vaultEnrolled({ok:true}); }
        if (m.op === "vaultForget") stored = null;
        if (m.op === "vaultOpen") host.vaultKey({ticket:window.badTicket ? "old" : m.ticket,key:stored});
      }};
    });
    await win.goto(origin + "/#/passwords");
    await win.mouse.move(640, 400);
    await win.waitForFunction(() => PasswordVault.state.windows && PasswordVault.state.touch);
    const enterPass = async () => {
      await win.locator('.ds-modal [name="pass"]').fill(PASS);
      await win.locator('.ds-modal [data-r="1"]').click();
      await win.locator('.ds-modal').waitFor({state:"detached"});
    };
    await win.locator("[data-pw-open]").click();
    await enterPass();
    await win.waitForFunction(() => PasswordVault.state.open);
    assert.equal(await win.evaluate(() => PasswordVault.state.enrolled), false);
    await win.evaluate(() => { PasswordVault.setTouch(true); });
    await enterPass();
    await win.waitForFunction(() => PasswordVault.state.enrolled);
    await win.evaluate(() => PasswordVault.lock());
    await win.locator("[data-pw-open]").click();
    await win.waitForFunction(() => PasswordVault.state.open);
    await win.evaluate(() => { window.badTicket = true; DayShirubeHost.vaultLock(); });
    await win.locator("[data-pw-open]").click();
    await win.locator('.ds-modal [name="pass"]').waitFor();
    assert.equal(await win.evaluate(() => PasswordVault.state.open), false);
    await enterPass();
    await win.waitForFunction(() => PasswordVault.state.open);
    await win.evaluate(() => PasswordVault.setTouch(false));
    assert.equal(await win.evaluate(() => PasswordVault.state.enrolled), false);
    await win.close();

    // The report is vault-wide, even when opened from a filtered list.
    const safety = root.locator(".pw-safety"), report = root.locator("[data-pw-safety]");
    const checkCards = safety.locator("[data-pw-filter] b");
    const checkRows = safety.locator(".ps-results li");
    const filterBy = key => safety.locator(`[data-pw-filter="${key}"]`).click();
    await report.click();
    assert.deepEqual(await checkCards.allTextContents(), ["0","0","0","0"]);
    assert.match(await safety.innerText(), /まだ何も/);
    await safety.locator("[data-pw-back]").click();
    await page.evaluate(() => {
      const V = PasswordVault;
      return V.save(() => [
        V.entry({title:"さくら銀行", user:"taro", url:"bank.example.com", value:"same-demo"}),
        V.entry({title:"旅行予約", user:"demo", url:"trip.example.com", value:"same-demo"}),
        V.entry({title:"動画サービス", user:"viewer", value:"12345678"}),
        V.entry({title:"ショッピング", user:"shop", url:"shop.example.com", value:"abcd".repeat(4)}),
        V.entry({title:"開発ノート", user:"notes", value:"aBcDeFgHijklmN🚀"}),
        V.entry({title:"経費精算", user:"expense", value:"1234-other-5678"}),
        V.entry({title:"写真アルバム", user:"images", value:"Ab?9kl!23wxyz🌻"}),
      ]);
    });
    await root.locator("[data-pw-q]").fill("開発ノート");
    assert.equal(await rows.count(), 1);
    const beforeReport = fs.readFileSync(boxFile, "utf8");
    await report.click();
    assert.deepEqual(await checkCards.allTextContents(), ["5","2","4","2"]);
    assert.equal(await checkRows.count(), 5);
    assert.equal(await safety.locator(".ps-tags .badge").count(), 8);
    const html = await safety.innerHTML();
    for (const secret of ["same-demo","12345678","abcdabcd","Ab?9kl","aBcDeFg","1234-other"]) assert.ok(!html.includes(secret));
    if (shots) {
      await page.locator("#toast.show").waitFor({state:"detached"});
      await safety.screenshot({path:path.join(shots, "safety.png")});
    }
    await page.setViewportSize({width:390, height:840});
    await page.emulateMedia({colorScheme:"dark"});
    await filterBy("reuse");
    assert.equal(await checkRows.count(), 2);
    assert.ok(await root.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    if (shots) {
      await page.locator("#toast.show").waitFor({state:"detached"});
      await safety.screenshot({path:path.join(shots, "safety-dark.png")});
    }
    await filterBy("simple");
    assert.equal(await checkRows.count(), 2);
    await filterBy("short");
    assert.equal(await checkRows.count(), 4);
    await page.setViewportSize({width:1280,height:820});
    await page.emulateMedia({colorScheme:"light"});
    await safety.locator("[data-pw-back]").click();
    assert.equal(await rows.count(), 1);
    await root.locator("[data-pw-q]").fill("");
    assert.ok(beforeReport === fs.readFileSync(boxFile, "utf8"), "report is read-only");
    await report.click();
    await require("./password-breach.cjs")({page, root, safety, report, modal, closed, save, filterBy, checkRows, checkCards, shots, PASS});
    assert.ok(beforeReport === fs.readFileSync(boxFile, "utf8"), "breach results must not persist");
    await filterBy("reuse");
    await checkRows.filter({hasText:"旅行予約"}).locator("[data-pw-edit]").click();
    await fillIn({value:"new-demo-abcdef!"}); await save(); await closed();
    assert.equal(await safety.locator(".ps-breach").getAttribute("data-check"), "idle");
    assert.deepEqual(await checkCards.allTextContents(), ["4","0","3","2"]);
    assert.equal(await checkRows.count(), 0, "old values are ignored");
    await filterBy("review");
    await safety.locator("[data-pw-close]").click();
    assert.equal(await safety.count(), 0);
    assert.ok(!(await root.innerHTML()).includes("さくら銀行"));
    await root.locator("[data-pw-open]").click(); await fillIn({pass:PASS}); await save(); await closed();
    await report.click();
    assert.equal(await checkRows.count(), 4);
    await page.evaluate(() => PasswordVault.save(items => items.filter(x => x.title === "開発ノート")));
    assert.match(await safety.innerText(), /今回の3項目/);
    await page.evaluate(() => PasswordVault.save(() =>
      ["1234567890123456", "2109876543210987", "1234567890123457", "poiuytrewq"].map((value, i) =>
        PasswordVault.entry({title:"Run " + i, value}))));
    assert.deepEqual(await checkCards.allTextContents(), ["3","0","1","3"]);
    await page.evaluate(() => PasswordVault.save(() => []));
    await safety.locator("[data-pw-back]").click();

    await require("./password-rotation.cjs")({page, root, report, safety, filterBy, modal, fillIn, save, refused, closed, PASS, shots});

    // Add, with a generated password
    await root.locator("[data-pw-add]").first().click();
    await fillIn({title: "会社の Wi-Fi"});
    assert.equal(await modal.locator('[name="value"]').getAttribute("type"), "password");
    await modal.locator('[data-k="make"]').click();
    assert.match(await modal.locator('[name="value"]').inputValue(), /^(?=.*[A-Z])(?=.*[a-z])(?=.*\d)(?=.*[-_.!])[A-Za-z0-9._!-]{20}$/);
    if (shots) await page.screenshot({path: path.join(shots, "add.png")});
    await save(); await closed();
    const add = async (v, category) => { await root.locator("[data-pw-add]").first().click(); await fillIn(v); if (category) await pickSelect("category", category); await save(); await closed(); };
    await add({title: "さくら銀行", user: "taro-tanaka", value: "bank-pass-1", url: "bank.example.com/login"}, "private");
    await add({title: "GitHub", user: "taro@example.com", value: "hub-pass-1", url: "https://github.example.com", note: "2段階認証あり"}, "dev");
    await add({title: "経費精算", user: "t.tanaka", value: "cost-pass-1", url: "https://keihi.example.com"}, "work");
    assert.equal(await rows.count(), 4);
    assert.equal((await page.content()).includes("bank-pass-1"), false, "values must not be in the page");
    const onDisk = fs.readFileSync(boxFile, "utf8");
    for (const secret of ["bank-pass-1", "taro", "さくら", "example.com", PASS]) assert.equal(onDisk.includes(secret), false, "nothing readable on disk");
    assert.equal(fs.statSync(boxFile).mode & 0o777, 0o600);
    const bank = rows.filter({hasText: "さくら銀行"});
    if (shots) await page.screenshot({path:path.join(shots, "list.png"), clip:{x:0, y:0, width:1280, height:420}});

    // Copy, search, category
    await bank.locator("[data-pw-user]").click(); assert.equal(await copied(1), "taro-tanaka");
    await bank.locator("[data-pw-copy]").click(); assert.equal(await copied(2), "bank-pass-1");
    await root.locator("[data-pw-q]").fill("example.com taro@"); assert.equal(await rows.count(), 1);
    await root.locator("[data-pw-q]").fill("");
    await root.locator('[data-pw-cats] [data-v="private"]').click(); assert.equal(await rows.count(), 1);
    await root.locator('[data-pw-cats] [data-v="private"]').click();

    // A refused address keeps the dialog open; an empty password keeps the old one
    await bank.locator("[data-pw-edit]").click();
    await fillIn({url: "javascript://x"}); await save(); await refused();
    await fillIn({url: "https://new.example.com/"}); await save(); await closed();
    await bank.locator("[data-pw-copy]").click(); assert.equal(await copied(3), "bank-pass-1");

    // The vault closes while the edit dialog is open: saving asks for the passphrase and must keep every other entry
    await bank.locator("[data-pw-edit]").click();
    await fillIn({note: "家族用"});
    await page.evaluate(() => PasswordVault.lock());
    await modal.locator('[data-r="1"]').last().click();
    await page.locator('.ds-modal [name="pass"]').fill(PASS);
    await page.locator('.ds-modal [data-r="1"]').last().click();
    await page.waitForFunction(() => !document.querySelector(".ds-modal"));
    assert.equal(await rows.count(), 4, "no entry is lost");
    assert.match(await bank.innerText(), /家族用/);

    // Close, wrong passphrase, open again. Reloading also closes it.
    await root.locator("[data-pw-close]").click();
    await root.locator("[data-pw-open]").waitFor();
    assert.equal((await page.content()).includes("さくら銀行"), false, "names are hidden while closed");
    assert.equal(await page.evaluate(() => PasswordVault.items.length), 0);
    if (shots) await page.screenshot({path: path.join(shots, "locked.png")});
    const unlock = async (pass) => { await root.locator("[data-pw-open]").click(); await fillIn({pass}); await save(); };
    await unlock("wrong horse battery"); await refused();
    await fillIn({pass: PASS}); await save(); await closed();
    assert.equal(await rows.count(), 4);

    // Exact current values only, grouped across sites, IDs and categories.
    const reuse = root.locator("[data-pw-reuse]"), tags = root.locator(".pw-reuse-tag");
    assert.equal(await reuse.count(), 0);
    const originals = await page.evaluate(() => PasswordVault.items.map(x => x.id));
    const keepOriginals = (extra = "") => page.evaluate(([keys, extra]) =>
      PasswordVault.save(items => items.filter(x => keys.includes(x.id) || x.title === extra)), [originals, extra]);
    await page.evaluate(() => {
      const V = PasswordVault;
      return V.save(items => items.concat([
        V.entry({title:"旅行予約", user:"demo", url:"trip.example.com", category:"work", value:"bank-pass-1"}),
        V.entry({title:"開発ノート", user:"dev", url:"notes.example.com", category:"dev", value:"hub-pass-1"}),
        V.entry({title:"動画サービス", user:"viewer", category:"private", value:"bank-pass-1"}),
        V.entry({title:"Case", value:"Bank-pass-1"}),
        V.entry({title:"Space", value:"bank-pass-1 "}),
      ]));
    });
    assert.equal(await tags.count(), 5);
    assert.match(await root.locator(".pw-reuse strong").innerText(), /5件/);
    await reuse.click();
    assert.equal(await rows.count(), 5);
    const labels = await tags.allTextContents();
    assert.equal(new Set(labels).size, 2);
    assert.deepEqual(labels, [...labels].sort());
    assert.equal(await bank.locator(".pw-reuse-tag").innerText(), await rows.filter({hasText:"旅行予約"}).locator(".pw-reuse-tag").innerText());
    assert.ok(!(await root.innerHTML()).includes("bank-pass-1"));
    if (shots) await root.screenshot({path:path.join(shots, "reuse.png")});
    await page.setViewportSize({width:390, height:800});
    await page.emulateMedia({colorScheme:"dark"});
    assert.ok(await root.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    if (shots) await root.screenshot({path:path.join(shots, "reuse-narrow.png")});
    await reuse.click();
    assert.equal(await rows.count(), 9);
    await page.setViewportSize({width:1280, height:820});
    await page.emulateMedia({colorScheme:"light"});
    await reuse.click();
    await root.locator('[data-pw-cats] [data-v="work"]').click();
    assert.equal(await rows.count(), 1);
    await root.locator("[data-pw-q]").fill("GitHub");
    assert.equal(await rows.count(), 0);
    await reuse.click();
    await root.locator("[data-pw-q]").fill("");
    await root.locator('[data-pw-cats] [data-v="work"]').click();
    await reuse.click();
    await root.locator("[data-pw-close]").click();
    assert.equal(await root.locator(".pw-reuse, .pw-reuse-tag").count(), 0);
    await unlock(PASS); await closed();
    assert.equal(await reuse.getAttribute("aria-pressed"), "false");
    assert.equal(await tags.count(), 5);
    await keepOriginals("旅行予約");
    assert.equal(await tags.count(), 2);
    await reuse.click();
    const trip = rows.filter({hasText:"旅行予約"});
    await trip.locator("[data-pw-edit]").click();
    await fillIn({value:"trip-pass-2"}); await save(); await closed();
    assert.equal(await trip.locator("[data-pw-history]").count(), 1);
    assert.equal(await reuse.count(), 0, "history alone does not count");
    assert.equal(await rows.count(), 5, "resolving the last match clears the filter");
    await trip.locator("[data-pw-history]").click();
    await trip.locator('[data-pw-past="restore"]').click();
    await page.locator('dialog.ask-ok button[value="ok"]').click();
    await reuse.waitFor();
    assert.equal(await tags.count(), 2, "restoring a shared password brings the warning back");
    await keepOriginals();
    assert.equal(await reuse.count(), 0, "removing a matching entry clears the warning");

    // Another window saved meanwhile: refuse instead of overwriting
    const other = await context.newPage();
    await other.goto(origin + "/#/passwords");
    await other.mouse.move(640, 400);
    await other.locator("[data-pw-open]").click(); await other.locator('.ds-modal [name="pass"]').fill(PASS); await other.locator('.ds-modal [data-r="1"]').click();
    await other.locator(".pw-row").first().waitFor();
    await other.evaluate(() => PasswordVault.put(PasswordVault.entry({title: "別の窓", value: "other-pass"})));
    await other.close();
    await bank.locator("[data-pw-edit]").click(); await fillIn({note: "x"}); await save(); await refused();
    await modal.locator('[data-r="0"]').click(); await closed();
    await page.reload();
    await unlock(PASS); await closed();
    assert.equal(await rows.count(), 5);

    // Backup: export, change one, delete one, import
    await rows.filter({hasText: "GitHub"}).locator("[data-pw-edit]").click();
    await fillIn({value: "hub-pass-2"}); await save(); await closed();
    await menu("export");
    await fillIn({pass: PASS}); await save();
    await modal.locator('[name="again"]').waitFor();
    await fillIn({pass: BACKUP, again: BACKUP});
    const [download] = await Promise.all([page.waitForEvent("download"), save()]);
    const file = path.join(temp, "backup.dsvault");
    await download.saveAs(file);
    assert.equal(/bank-pass-1|hub-pass|taro|さくら/.test(fs.readFileSync(file, "utf8")), false);
    await bank.locator("[data-pw-edit]").click(); await fillIn({value: "bank-pass-2"}); await save(); await closed();
    // Editing the password captures a timestamped version, without rendering its value.
    const past = action => bank.locator(`[data-pw-past="${action}"]`).first();
    const bankMatches = args => page.evaluate(([current, ...previous]) => {
      const x = PasswordVault.items.find(x => x.title === "さくら銀行");
      return x.value === current && x.history.length === previous.length && previous.every((v,i) => x.history[i].value === v);
    }, args);
    const rotate = async value => {
      await bank.locator("[data-pw-edit]").click();
      await fillIn({value}); await save(); await closed();
    };
    const decide = async (action, ok = true) => {
      await past(action).click();
      await page.locator(`dialog.ask-ok button[value="${ok ? "ok" : "cancel"}"]`).click();
      await page.locator("dialog.ask-ok").waitFor({state:"detached"});
    };
    assert.ok(await bankMatches(["bank-pass-2","bank-pass-1"]));
    await rotate("bank-pass-2");
    await rotate("bank-pass-3");
    await bank.locator("[data-pw-history]").click();
    assert.equal(await bank.locator(".pw-history time").count(), 2);
    assert.ok(!(await page.content()).includes("bank-pass-"));
    assert.ok(!fs.readFileSync(boxFile, "utf8").includes("bank-pass-"));
    if (shots) await bank.screenshot({path:path.join(shots,"history.png")});
    await page.setViewportSize({width:390,height:800});
    assert.ok(await root.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    if (shots) await bank.screenshot({path:path.join(shots,"history-small.png")});
    await page.setViewportSize({width:1400,height:900});
    const copiedBefore = await page.evaluate(() => window.copied.length);
    await past("copy").click();
    assert.equal(await copied(copiedBefore + 1), "bank-pass-2");
    await decide("delete", false);
    assert.ok(await bankMatches(["bank-pass-3","bank-pass-2","bank-pass-1"]));
    await decide("restore");
    await page.waitForFunction(() => PasswordVault.items.some(x => x.value === "bank-pass-2"));
    assert.ok(await bankMatches(["bank-pass-2","bank-pass-3","bank-pass-1"]));
    await decide("delete");
    await page.waitForFunction(() => document.querySelectorAll(".pw-history time").length === 1);
    assert.ok(await bankMatches(["bank-pass-2","bank-pass-1"]));
    await decide("clear");
    await bank.locator("[data-pw-history]").waitFor({state:"detached"});
    assert.ok(await bankMatches(["bank-pass-2"]));
    await rotate("bank-pass-1");
    await rotate("bank-pass-2");
    await bank.locator("[data-pw-history]").click();
    await past("restore").click();
    await page.locator("dialog.ask-ok").waitFor();
    await page.evaluate(() => PasswordVault.lock());
    await page.locator('dialog.ask-ok button[value="ok"]').click();
    await root.locator("[data-pw-open]").waitFor();
    assert.equal(await root.locator(".pw-history").count(), 0);
    await unlock(PASS); await closed();
    assert.ok(await bankMatches(["bank-pass-2","bank-pass-1"]));
    assert.equal(await bank.locator(".pw-history").count(), 0);
    assert.ok(await page.evaluate(() => {
      let x = PasswordVault.entry({title:"limits",value:"v0"});
      for(let i=1;i<=12;i++) x = PasswordVault.entry({...x,value:"v"+i}, x);
      const restored = PasswordVault.fromBackup(x);
      const replaced = PasswordVault.fromBackup({...x, value:"backup"}, x);
      return restored.history.length === 10 && restored.history[9].value === "v2" &&
        replaced.history.length === 10 && replaced.history[0].value === "v12" &&
        !PasswordVault.fromBackup({...x, history:[null, {value:"v1", at:"bad"}]}).history.length;
    }));
    await rows.filter({hasText: "GitHub"}).locator("[data-pw-edit]").click();
    await modal.locator('[data-r="more"]').click();
    await page.locator('dialog.ask-ok button[value="ok"]').click();
    await page.waitForFunction(() => document.querySelectorAll(".pw-row").length === 4);
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), menu("import")]);
    await chooser.setFiles(file);
    await fillIn({pass: PASS}); await save(); await refused();
    await fillIn({pass: BACKUP}); await save();
    await modal.filter({hasText: "新しい 1件・同じ 3件・内容がちがう 1件（さくら銀行）"}).waitFor();
    await save(); await closed();
    assert.equal(await rows.count(), 5);
    let n = await page.evaluate(() => window.copied.length);
    await bank.locator("[data-pw-copy]").click(); assert.equal(await copied(n + 1), "bank-pass-2", "keeps the current value by default");

    assert.ok(await page.evaluate(() => PasswordVault.items.some(x =>
      x.title === "GitHub" && x.value === "hub-pass-2" && x.history[0].value === "hub-pass-1")));
    // New passphrase: the old one stops working
    await menu("pass");
    await fillIn({pass: PASS}); await save();
    await modal.locator('[name="again"]').waitFor();
    await fillIn({pass: NEXT, again: NEXT}); await save(); await closed();
    await root.locator("[data-pw-close]").click();
    await unlock(PASS); await refused();
    await fillIn({pass: NEXT}); await save(); await closed();
    assert.equal(await rows.count(), 5);

    // Copy from the memo vault; keys the app uses are not offered
    await page.evaluate(async () => { await api("/api/secrets", {action: "set", name: "router", value: "router-pass"}); await api("/api/secrets", {action: "set", name: "openai-api", value: "app-key"}); });
    await menu("memo");
    await modal.locator('[name="names"]').first().waitFor();
    assert.equal(await modal.locator('[name="names"]').count(), 1);
    await modal.locator('[name="names"]').check(); await save(); await closed();
    assert.equal(await rows.count(), 6);
    assert.deepEqual(await page.evaluate(async () => (await loadSecrets(true)).map((x) => x.name).sort()), ["openai-api","router"]);

    // In the Mac app (stand-in for tools/mac_desktop): Touch ID, clipboard, filling and saving logins in the right-panel Web
    await page.addInitScript(() => {
      const app = window.fakeApp = {sent: [], key: null, finger: true, quick: true, taken: false, page: {host: "www.new.example.com", user: ""}, keychain: [{host: "old.example.com", user: "taro", pw: "old-pass"}]};
      const answer = (name, v) => setTimeout(() => window.DayShirubeHost[name]?.(v), 5);
      window.webkit = {messageHandlers: {dsWeb: {postMessage: (m) => {
        app.sent.push(m);
        if (m.op === "vaultState") answer("vaultState", {chrome:true, touch: true, enrolled: !!app.key, quickKey: "⇧⌘Space", quickOn: app.quick});
        if (m.op === "vaultOpenChrome") answer("vaultChromeOpened", {ok:!app.noChrome});
        if (m.op === "vaultQuick") { app.quick = m.on && !app.taken; answer("vaultQuick", {on: app.quick}); }
        if (m.op === "vaultEnroll") { app.key = m.key; answer("vaultEnrolled", {ok: true}); }
        if (m.op === "vaultForget") app.key = null;
        if (m.op === "vaultOpen") answer("vaultKey", {key: app.finger ? app.key : "", gone: false});
        if (m.op === "fillNewPassword") answer("webPwCreated", {ok:true});
        if (m.op === "pageHost") answer("webPwHost", app.page);
        if (m.op === "takePasswords") answer("webPwTake", {items: app.keychain});
      }}}};
    });
    await page.reload();
    await page.waitForFunction(() => PasswordVault.state.app);
    await unlock(NEXT); await closed();
    await page.waitForFunction(() => PasswordVault.state.enrolled);
    const sent = (op) => page.evaluate((x) => window.fakeApp.sent.filter((m) => m.op === x), op);
    await root.locator("[data-pw-close]").click();
    await root.locator("[data-pw-open]").click();   // Touch ID, no passphrase
    await rows.first().waitFor();
    assert.equal(await modal.count(), 0);
    await bank.locator("[data-pw-copy]").click();
    await page.waitForFunction(() => window.fakeApp.sent.some((m) => m.op === "copySecret"));
    assert.equal((await sent("copySecret"))[0].text, "bank-pass-2");
    await page.evaluate(() => { PasswordVault.lock(); PasswordVault.fill("t1"); });
    await page.waitForFunction(() => window.fakeApp.sent.some((m) => m.op === "fillWith"));
    assert.deepEqual((await sent("fillWith"))[0], {op: "fillWith", id: "t1", host: "www.new.example.com", user: "taro-tanaka", pw: "bank-pass-2"});
    for (const host of ["evil.new.example.com", "new.example.com.evil.test", "example.com"]) {   // another site never gets it
      const before = (await sent("fillPassword")).length;
      await page.evaluate((h) => { window.fakeApp.page = {host: h, user: ""}; PasswordVault.fill("t1"); }, host);
      await page.waitForFunction((x) => window.fakeApp.sent.filter((m) => m.op === "fillPassword").length > x, before);
    }
    assert.equal((await sent("fillWith")).length, 1);
    const known = (m) => page.evaluate((x) => DayShirubeHost.webPwKnown(x), m);
    assert.equal(await known({host: "new.example.com", user: "taro-tanaka", pw: "bank-pass-2"}), "same");
    assert.equal(await known({host: "new.example.com", user: "taro-tanaka", pw: "changed"}), "update");
    assert.equal(await known({host: "shop.example.com", user: "taro", pw: "shop-pass"}), "new");
    await page.evaluate(() => DayShirubeHost.webPwSave({host: "shop.example.com", user: "taro", pw: "shop-pass"}));
    await rows.filter({hasText: "shop.example.com"}).waitFor();
    await menu("keychain");
    await rows.filter({hasText: "old.example.com"}).waitFor();
    await page.waitForFunction(() => window.fakeApp.sent.some((m) => m.op === "forgetPassword" && m.host === "old.example.com"));
    await page.evaluate(() => { window.fakeApp.finger = false; DayShirubeHost.vaultLock(""); });   // the Mac was locked
    await root.locator("[data-pw-open]").click();
    await modal.locator('[name="pass"]').waitFor();   // no finger: the passphrase still opens it
    await fillIn({pass: NEXT}); await save(); await closed();
    await rows.nth(7).waitFor({state:"attached"}); // The unlocked list renders after the dialog closes.
    assert.equal(await rows.count(), 8);

    // The quick window of the Mac app: names for the list, one value at a time, nothing while closed
    const quick = (pass = null) => page.evaluate((p) => DayShirubeHost.quickOpen(p), pass), get = (id, field) => page.evaluate(([i, f]) => DayShirubeHost.quickGet(i, f), [id, field]);
    const names = await quick();
    assert.equal(names.state, "open"); assert.equal(names.items.length, 8);
    for (const secret of ["bank-pass-1", "bank-pass-2", "hub-pass-1", "hub-pass-2", "shop-pass", "家族用", "2段階認証"]) assert.equal(JSON.stringify(names).includes(secret), false, "the list has no secrets");
    const bankItem = names.items.find((x) => x.title === "さくら銀行");
    assert.deepEqual([bankItem.user, bankItem.host, await get(bankItem.id, "value"), await get(bankItem.id, "user")], ["taro-tanaka", "new.example.com", "bank-pass-2", "taro-tanaka"]);
    assert.equal(await get("nothing", "value"), null);
    await page.evaluate(() => PasswordVault.lock());
    assert.equal(await get(bankItem.id, "value"), null, "nothing while closed");
    const shut = await quick();   // the finger is refused: ask for the passphrase
    assert.equal(shut.state, "pass"); assert.equal(shut.items, undefined);
    const bad = await quick("wrong horse battery");
    assert.equal(bad.state, "pass"); assert.ok(bad.error);
    assert.equal((await quick(NEXT)).state, "open");
    await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 6 * 60000; });   // the timer of a hidden window is late
    assert.equal(await get(bankItem.id, "value"), null, "closed by the clock, not only by the timer");
    await page.evaluate(() => { window.fakeApp.finger = true; });
    assert.equal((await quick()).state, "open", "Touch ID");
    await menu("quick"); await page.waitForFunction(() => !PasswordVault.state.quickOn);
    await page.evaluate(() => { window.fakeApp.taken = true; });
    await menu("quick"); await page.locator(".toast", {hasText: "同じキー"}).first().waitFor();
    assert.equal(await page.evaluate(() => PasswordVault.state.quickOn), false);

    // Narrow and dark
    await page.emulateMedia({colorScheme: "dark", reducedMotion: "reduce"});
    if (shots) { await delay(800); await page.screenshot({path: path.join(temp, "dark.png")}); }
    await page.setViewportSize({width: 390, height: 800});
    assert.ok(await root.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "no sideways overflow");
    if (shots) { await page.screenshot({path: path.join(temp, "narrow.png")}); for (const f of ["dark.png", "narrow.png"]) fs.copyFileSync(path.join(temp, f), path.join(shots, f)); }
    // Chrome always requires a decision, even for a single matching account.
    const chromeLogin = (origin, mode = "login") => page.evaluate(([origin, mode]) => {
      window.chromeResult = null;
      DayShirubeHost.chromePassword({origin, mode, count: mode === "login" ? 1 : 2, length: mode === "login" ? 0 : 18})
        .then(result => { window.chromeResult = result; });
    }, [origin, mode]);
    const result = async () => {
      await page.waitForFunction(() => window.chromeResult);
      return page.evaluate(() => window.chromeResult);
    };
    const site = "https://new.example.com";
    for (const other of ["https://www.new.example.com", site + ":8443", "https://new.example.com.other.test"]) {
      await chromeLogin(other);
      await modal.locator('[name="value"]').waitFor();
      assert.equal(await modal.locator('[name="user"]').inputValue(), "");
      assert.equal(await modal.locator('[name="id"]').count(), 0);
      await modal.locator('[data-r="0"]').click(); await closed();
      assert.deepEqual(await result(), {status:"cancel"});
    }
    await chromeLogin(site);
    await modal.locator('[name="id"]').waitFor({state:"attached"});
    assert.ok((await modal.textContent()).includes(site));
    assert.equal(await page.evaluate(() => window.chromeResult), null);
    if (shots) await modal.locator('[role="dialog"]').screenshot({path: path.join(shots, "chrome-confirm.png")});
    await modal.locator('[data-r="0"]').click(); await closed();
    assert.deepEqual(await result(), {status:"cancel"});
    await chromeLogin(site);
    await save(); await closed();
    assert.deepEqual(await result(), {status:"fill", user:"taro-tanaka", pw:"bank-pass-2"});
    const ack = (origin, receipt, mode = "filled") =>
      page.evaluate(v => DayShirubeHost.chromePassword(v), {origin, receipt, mode});
    const size = () => page.evaluate(() => PasswordVault.items.length);
    const showUpdate = async (request, account, previous, next) => {
      await page.evaluate(v => {
        window.chromeResult = null;
        DayShirubeHost.chromePassword(v).then(reply => { window.chromeResult = reply; });
      }, request);
      await modal.getByRole("button", {name:"パスワードを更新", exact:true}).waitFor({timeout:3000});
      const message = await modal.textContent();
      assert.ok(message.includes(request.origin) && message.includes(account) && message.includes("履歴に残ります"));
      assert.ok(message.includes("異なります"));
      assert.equal(await page.evaluate(() => document.activeElement.dataset.r), "0");
      assert.ok(!message.includes(previous) && !message.includes(next));
      assert.equal(await modal.locator("input").count(), 0);
      assert.equal(await page.evaluate(() => window.chromeResult), null);
    };
    const beforeChrome = await size();
    await page.setViewportSize({width: 600, height: 820});
    await page.emulateMedia({colorScheme: "light"});
    await chromeLogin(site, "create");
    await modal.locator('[name="value"]').waitFor();
    assert.ok(await modal.locator('[name="autosave"]').isChecked());
    assert.ok(await modal.getByText("サイトでの変更・登録が成功したら確定してください。", {exact:true}).isVisible());
    if (shots) await modal.locator('[role="dialog"]').screenshot({path: path.join(shots, "chrome-autosave.png")});
    await fillIn({user:"taro-tanaka"});
    await save(); await closed();
    const created = await result();
    assert.ok(created.status === "fill" && created.pw.length === 18 && !created.user);
    assert.equal(await known({host:"new.example.com",user:"taro-tanaka",pw:"bank-pass-2"}), "same");
    assert.equal(await size(), beforeChrome);
    assert.match(created.receipt, /^[A-Za-z0-9+/]{24}$/);
    assert.equal((await ack(site + ":8443", created.receipt)).status, "unsaved");
    assert.equal((await ack(site,created.receipt)).status, "pending");
    assert.ok(!fs.readFileSync(boxFile,"utf8").includes(created.pw));
    await page.evaluate(() => PasswordVault.lock());
    await page.evaluate(() => PasswordVault.open());
    assert.ok(!(await root.innerHTML()).includes(created.pw));
    await root.locator('[data-pw-pending="accept"]').click();
    await modal.waitFor();
    assert.ok(await bankMatches(["bank-pass-2","bank-pass-1"]));
    if (shots) await modal.locator('[role="dialog"]').screenshot({path:path.join(shots,"chrome-update.png")});
    await save(); await closed();
    await root.locator("[data-pw-pending]").first().waitFor({state:"detached"});
    assert.equal((await ack(site, created.receipt)).status, "unsaved");
    assert.equal(await size(), beforeChrome);
    assert.ok(await page.evaluate(pw => PasswordVault.items.some(x => x.value === pw), created.pw));
    assert.ok(await bankMatches([created.pw,"bank-pass-2","bank-pass-1"]));
    assert.ok(!fs.readFileSync(boxFile,"utf8").includes(created.pw));

    const firstSite = "https://login.example.org";
    const manualLogin = async (extra, autosave = true) => {
      await chromeLogin(firstSite);
      if (extra) await modal.locator('[data-r="more"]').click();
      await fillIn({user:"demo",value:"demo-login-pass"});
      await modal.locator('[name="autosave"]').setChecked(autosave);
      await save(); await closed();
      return result();
    };
    assert.ok(!(await manualLogin(false, false)).receipt);
    const aborted = await manualLogin(false);
    assert.equal((await ack(firstSite, aborted.receipt, "aborted")).status, "unsaved");
    assert.equal((await ack(firstSite, aborted.receipt)).status, "unsaved");
    assert.equal(await size(), beforeChrome);
    const expired = await manualLogin(false);
    await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 91000; });
    assert.equal((await ack(firstSite, expired.receipt)).status, "unsaved");
    const failed = await manualLogin(false);
    await page.route("**/api/passwords", route => route.fulfill({status:400, json:{error:"fixture"}}), {times:1});
    assert.equal((await ack(firstSite, failed.receipt)).status, "unsaved");
    assert.equal(await size(), beforeChrome);
    assert.equal(await page.evaluate(() => PasswordVault.generatedHost), "login.example.org");
    const firstReply = await manualLogin(false);
    assert.equal((await ack(firstSite, firstReply.receipt)).status, "saved");
    assert.equal(await page.evaluate(() => PasswordVault.generatedHost), "");
    const duplicate = await manualLogin(true);
    assert.equal((await ack(firstSite, duplicate.receipt)).status, "saved");
    assert.equal(await size(), beforeChrome + 1);
    assert.ok(!fs.readFileSync(boxFile,"utf8").includes("demo-login-pass"));
    const interrupted = await manualLogin(true);
    await chromeLogin(site);
    await modal.locator('[name="id"]').waitFor({state:"attached"});
    await page.evaluate(() => PasswordVault.lock());
    await closed();
    assert.deepEqual(await result(), {status:"cancel"});
    assert.equal(await page.evaluate(() => PasswordVault.generatedHost), "");
    await page.evaluate(() => PasswordVault.open());

    assert.equal((await ack(firstSite, interrupted.receipt)).status, "unsaved");
    assert.equal(await known({host:"login.example.org", user:"demo", pw:"demo-login-pass"}), "same");
    assert.ok(await bankMatches([created.pw,"bank-pass-2","bank-pass-1"]));
    assert.ok(await page.evaluate(pw => PasswordVault.items.some(x => x.value === pw), created.pw));
    // A direct save is opt-in, has no secret in the request or approval,
    // and cannot be completed with a receipt for another origin or direction.
    const directSite = "https://accounts.example.org";
    const approval = async (cancel = false, account = "demo") => {
      await page.evaluate(origin => {
        window.chromeResult = null;
        DayShirubeHost.chromePassword({origin,mode:"requestSave"}).then(v => { window.chromeResult = v; });
      }, directSite);
      await fillIn({user:account});
      assert.ok((await modal.textContent()).includes(directSite));
      assert.equal(await modal.locator('input[type="password"]').count(), 0);
      if (cancel) {
        if (shots) await modal.locator('[role="dialog"]').screenshot({path:path.join(shots,"direct-save.png")});
        await modal.locator('[data-r="0"]').click();
      } else await save();
      await closed();
      return result();
    };
    const storeDirect = (receipt, origin = directSite, pw = "fixture-direct") =>
      page.evaluate(v => DayShirubeHost.chromePassword(v), {origin,receipt,mode:"store",pw});
    const directCount = await size();
    assert.deepEqual(await approval(true), {status:"cancel"});
    assert.equal((await storeDirect("D".repeat(24))).status, "unsaved");
    const wrong = await approval();
    assert.equal((await ack(directSite, wrong.receipt)).status, "unsaved");
    assert.equal((await storeDirect(wrong.receipt)).status, "unsaved");
    const permit = await approval();
    assert.deepEqual(Object.keys(permit).sort(), ["receipt","status"]);
    assert.equal(permit.status, "approved");
    assert.equal((await storeDirect(permit.receipt, firstSite)).status, "unsaved");
    assert.equal(await size(), directCount);
    assert.equal((await storeDirect(permit.receipt)).status, "saved");
    assert.equal((await storeDirect(permit.receipt)).status, "unsaved");
    assert.equal((await storeDirect((await approval()).receipt)).status, "saved");
    assert.equal(await size(), directCount + 1);
    // Matching accounts are suggested only in Dev. No change until the second approval.
    const propose = async () => {
      const {receipt} = await approval();
      await showUpdate({origin:directSite,receipt,mode:"store",pw:"other-fixture"}, "demo","fixture-direct","other-fixture");
      return receipt;
    };
    const beforeUpdate = fs.readFileSync(boxFile, "utf8");
    const declined = await propose();
    assert.deepEqual(await page.evaluate(origin => DayShirubeHost.chromePassword({origin,mode:"requestSave"}), directSite), {status:"busy"});
    await modal.locator('[data-r="0"]').click(); await closed();
    assert.deepEqual(await result(), {status:"kept"});
    assert.equal((await storeDirect(declined)).status, "unsaved");
    await propose();
    await page.evaluate(() => PasswordVault.lock());
    await closed(); assert.deepEqual(await result(), {status:"kept"});
    await page.evaluate(() => PasswordVault.open());
    await propose();
    await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 91000; });
    await save(); await closed();
    assert.deepEqual(await result(), {status:"kept"});
    assert.ok(fs.readFileSync(boxFile, "utf8") === beforeUpdate);
    await page.evaluate(origin => {
      window.chromeResult = null;
      DayShirubeHost.chromePassword({origin,mode:"requestSave"}).then(v => { window.chromeResult = v; });
    }, directSite);
    await modal.locator('[name="user"]').waitFor();
    assert.deepEqual(await modal.locator("datalist option").evaluateAll(opts => opts.map(o => o.value)), ["demo"]);
    await modal.locator('[data-r="0"]').click(); await closed();
    await propose();
    await save(); await closed();
    assert.deepEqual(await result(), {status:"saved"});
    assert.equal(await size(), directCount + 1);
    assert.equal((await storeDirect((await approval(false, "")).receipt)).status, "saved");
    assert.equal((await storeDirect((await approval(false, "")).receipt, directSite, "new-anon")).status, "separate");
    assert.equal(await size(), directCount + 3);
    const unused = await approval();
    await page.evaluate(() => PasswordVault.lock());
    await page.evaluate(() => PasswordVault.open());
    assert.equal((await storeDirect(unused.receipt)).status, "unsaved");
    assert.ok(await page.evaluate(() => PasswordVault.items.some(x => x.user === "demo" &&
      x.url === "https://accounts.example.org/" && x.value === "other-fixture" && x.history[0].value === "fixture-direct")));
    assert.ok(!fs.readFileSync(boxFile,"utf8").includes("fixture-direct"));

    // A revision made while the prompt was open must win.
    const stale = await approval();
    await showUpdate({origin:directSite,receipt:stale.receipt,mode:"store",pw:"stale-candidate"},
      "demo","other-fixture","stale-candidate");
    await page.evaluate(origin => {
      const v = PasswordVault, old = v.items.find(x => x.url === origin + "/" && x.user === "demo");
      return v.put(v.entry({...old, note:"edited while waiting", value:"concurrent-fixture"}, old), old);
    }, directSite);
    await save(); await closed();
    assert.deepEqual(await result(), {status:"unsaved"});
    assert.ok(await page.evaluate(() => PasswordVault.items.some(x => x.value === "concurrent-fixture" &&
      x.note === "edited while waiting" && x.history[0].value === "other-fixture")));

    // A generated password saved later follows the same confirmation path.
    await chromeLogin(site, "create");
    await fillIn({user:"taro-tanaka"});
    await modal.locator('[name="autosave"]').uncheck();
    await save(); await closed();
    const deferred = await result();
    assert.ok(!deferred.receipt);
    const saveLater = async () => {
      await page.evaluate(() => {window.savedLater = false; PasswordVault.saveGenerated().then(() => { window.savedLater = true; });});
      await modal.locator('[name="user"]').waitFor();
      await save();
      await modal.getByRole("button", {name:"パスワードを更新",exact:true}).waitFor({timeout:3000});
    };
    await saveLater();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.savedLater);
    assert.ok(await bankMatches([created.pw,"bank-pass-2","bank-pass-1"]));
    await saveLater(); await save(); await closed();
    await page.waitForFunction(() => window.savedLater);
    assert.ok(await bankMatches([deferred.pw,created.pw,"bank-pass-2","bank-pass-1"]));
    assert.equal(await page.evaluate(() => PasswordVault.generatedHost), "");

    // Never replace one of several entries with the same ID.
    await page.evaluate(origin => PasswordVault.put(PasswordVault.entry({
      title:"duplicate",url:origin + "/login",user:"demo",value:"second-fixture"
    })), directSite);
    const countBeforeDuplicate = await size();
    assert.equal((await storeDirect((await approval()).receipt, directSite, "third-fixture")).status, "separate");
    assert.equal(await size(), countBeforeDuplicate + 1);
    assert.ok(await page.evaluate(origin => ["concurrent-fixture","second-fixture","third-fixture"].every(pw =>
      PasswordVault.items.some(x => x.user === "demo" && x.url.startsWith(origin + "/") && x.value === pw)), directSite));
    assert.equal(await page.evaluate(async () =>
      (await DayShirubeHost.chromePassword({origin:"https://remotedesktop.google.com", mode:"login"})).status), "cancel");
    await menu("memo");
    await modal.locator('[name="pin"]').check();
    await modal.locator('[name="names"]').check();
    await save(); await closed();
    assert.ok(await page.evaluate(()=>PasswordVault.items.some(x=>x.kind==="pin" && x.title==="router")));
    await root.locator("[data-pw-pin]").click();
    await fillIn({title:"Fixture PC", value:"307291", url:"https://pin.example.org"});
    await save(); await closed();
    const pin = await page.evaluate(async () => {
      const x = PasswordVault.items.find(i => i.kind === "pin" && i.title === "Fixture PC");
      return [!!x,PasswordVault.logins.includes(x),DayShirubeHost.quickGet(x.id,"value"),
        (await DayShirubeHost.quickOpen()).items.some(i=>i.id===x.id), PasswordVault.fromBackup(x).kind,
        PasswordVault.backupState()?.stale];
    });
    assert.deepEqual(pin,[true,false,null,false,"pin",true]);
    assert.ok(!fs.readFileSync(boxFile,"utf8").includes("307291"));
    if(process.env.DS_PIN_SHOT) await root.screenshot({path:process.env.DS_PIN_SHOT});
    await page.evaluate(()=>PasswordVault.save(xs=>xs.filter(x=>x.kind!=="pin")));
    await require("./password-chrome-rotation.cjs")({page, root, modal, chromeLogin, ack, result, save, closed, refused, sent, shots});
    // The key changes only for the tab with the empty new-password form.
    await page.setViewportSize({width: 1400, height: 900});
    await page.emulateMedia({colorScheme: "light"});
    await page.goto(origin + "/#/chat");
    await page.waitForFunction(() => PasswordVault.state.app);
    await page.evaluate(() => chatOpenWeb(new URL("https://shop.example.com/change"), "Shop"));
    const web = page.locator('#drawer .chp-view[data-chp="web"]');
    const id = await web.getAttribute("data-wid");
    const offer = {token: "sample", host: "shop.example.com", length: 20, count: 2};
    await page.evaluate(([id, creation]) => {
      window.fakeApp.page = {host: creation.host, user: "", token: creation.token};
      DayShirubeHost.webEvent({id, url: "https://shop.example.com/change", creation});
    }, [id, offer]);
    const button = web.getByRole("button", {name: "パスワードを作成"});
    await button.waitFor();
    if (shots) await web.locator(".chp-webbar").screenshot({path: path.join(shots, "generator-bar.png")});
    await button.click();
    const generated = modal.locator('[name="value"]');
    await generated.waitFor();
    assert.equal(await generated.getAttribute("type"), "password");
    const first = await generated.inputValue();
    assert.equal(first.length, 20);
    if (shots) await modal.locator('[role="dialog"]').screenshot({path: path.join(shots, "generator.png")});
    await modal.locator('[data-k="make"]').click();
    assert.ok(first !== await generated.inputValue());
    await modal.locator('[data-r="0"]').click(); await closed();
    assert.equal((await sent("fillNewPassword")).length, 0);
    await page.evaluate(() => { window.fakeApp.page.token = "replaced"; });
    await button.click();
    await page.locator(".toast", {hasText: "入力欄が変わった"}).first().waitFor();
    assert.equal(await modal.count(), 0);
    assert.equal((await sent("fillNewPassword")).length, 0);
    await page.evaluate(t => { window.fakeApp.page.token = t; }, offer.token);
    await button.click();
    await fillIn({user: "taro"});
    const value = await generated.inputValue();
    await save(); await closed();
    await page.waitForFunction(() => window.fakeApp.sent.some(m => m.op === "fillNewPassword"));
    const message = (await sent("fillNewPassword"))[0];
    assert.ok(message.pw === value && message.id === id && message.host === offer.host && message.user === "taro" && message.token === offer.token);
    assert.equal(await known({host: offer.host, user: "taro", pw: "shop-pass"}), "same");
    await page.waitForFunction(host => PasswordVault.generatedHost === host, offer.host);
    await page.evaluate(m => DayShirubeHost.webPwSave(m), message);
    assert.equal(await page.evaluate(() => PasswordVault.generatedHost), "");
    assert.equal(await known(message), "same");
    assert.ok(await page.evaluate(() => PasswordVault.items.some(x => x.history?.[0]?.value === "shop-pass")));
    assert.ok(!fs.readFileSync(boxFile, "utf8").includes(value));
    await page.evaluate(id => DayShirubeHost.webEvent({id, url: "https://shop.example.com/"}), id);
    assert.equal(await button.count(), 0);
    const again = async () => {
      await page.evaluate(offer => PasswordVault.fill("t1", offer), offer);
      await generated.waitFor();
      const pw = await generated.inputValue();
      await save(); await closed();
      await page.waitForFunction(() => !!PasswordVault.generatedHost);
      return pw;
    };
    const pending = await again();
    await page.goto(origin + "/#/passwords");
    await root.locator("[data-pw-generated]").click();
    const stored = page.waitForResponse(r => r.url() === origin + "/api/passwords" && r.request().method() === "POST");
    await fillIn({user: "second"});
    await save(); await closed();
    const response = await stored;
    if (!response.ok()) throw Error("Deferred save failed: " + response.status() + " " + (await response.json()).error);
    await page.waitForFunction(() => !PasswordVault.generatedHost);
    assert.equal(await known({host: offer.host, user: "second", pw: pending}), "same");
    assert.equal(await known(message), "same");
    await again();
    await page.evaluate(() => PasswordVault.lock());
    assert.equal(await page.evaluate(() => PasswordVault.generatedHost), "");
    assert.equal(errors.join("\n"), "");
    console.log("ok passwords");
  } catch (e) {
    console.error(serverLog); throw e;
  } finally {
    await browser?.close(); server?.kill(); fs.rmSync(temp, {recursive: true, force: true});
  }
})().catch(e => { console.error(e); process.exit(1); });
