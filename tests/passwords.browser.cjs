// node tests/passwords.browser.cjs <playwright-core> <test Chromium or -> [directory for README screenshots]
// Password ledger in a temporary workspace: passphrase, entries, locking, backup, moving from the memo vault, and the Mac app link (stand-in).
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
      try { if ((await fetch(origin + "/packs.js")).ok) break; } catch {}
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
    if (shots) { await delay(5500); await page.screenshot({path: path.join(shots, "list.png")}); }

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

    // Another window saved meanwhile: refuse instead of overwriting
    const other = await context.newPage();
    await other.goto(origin + "/#/passwords");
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
    await menu("export");
    await fillIn({pass: PASS}); await save();
    await modal.locator('[name="again"]').waitFor();
    await fillIn({pass: BACKUP, again: BACKUP});
    const [download] = await Promise.all([page.waitForEvent("download"), save()]);
    const file = path.join(temp, "backup.dsvault");
    await download.saveAs(file);
    assert.equal(/bank-pass-1|taro|さくら/.test(fs.readFileSync(file, "utf8")), false);
    await bank.locator("[data-pw-edit]").click(); await fillIn({value: "bank-pass-2"}); await save(); await closed();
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

    // New passphrase: the old one stops working
    await menu("pass");
    await fillIn({pass: PASS}); await save();
    await modal.locator('[name="again"]').waitFor();
    await fillIn({pass: NEXT, again: NEXT}); await save(); await closed();
    await root.locator("[data-pw-close]").click();
    await unlock(PASS); await refused();
    await fillIn({pass: NEXT}); await save(); await closed();
    assert.equal(await rows.count(), 5);

    // Move from the memo vault; keys the app uses are not offered
    await page.evaluate(async () => { await api("/api/secrets", {action: "set", name: "router", value: "router-pass"}); await api("/api/secrets", {action: "set", name: "openai-api", value: "app-key"}); });
    await menu("memo");
    await modal.locator('[name="names"]').first().waitFor();
    assert.equal(await modal.locator('[name="names"]').count(), 1);
    await modal.locator('[name="names"]').check(); await save(); await closed();
    assert.equal(await rows.count(), 6);
    assert.deepEqual(await page.evaluate(async () => (await loadSecrets(true)).map((x) => x.name)), ["openai-api"]);

    // In the Mac app (stand-in for tools/mac_desktop): Touch ID, clipboard, filling and saving logins in the right-panel Web
    await page.addInitScript(() => {
      const app = window.fakeApp = {sent: [], key: null, finger: true, quick: true, taken: false, page: {host: "www.new.example.com", user: ""}, keychain: [{host: "old.example.com", user: "taro", pw: "old-pass"}]};
      const answer = (name, v) => setTimeout(() => window.DayShirubeHost[name]?.(v), 5);
      window.webkit = {messageHandlers: {dsWeb: {postMessage: (m) => {
        app.sent.push(m);
        if (m.op === "vaultState") answer("vaultState", {touch: true, enrolled: !!app.key, quickKey: "⇧⌘Space", quickOn: app.quick});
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
    assert.equal(await rows.count(), 8);

    // The quick window of the Mac app: names for the list, one value at a time, nothing while closed
    const quick = (pass = null) => page.evaluate((p) => DayShirubeHost.quickOpen(p), pass), get = (id, field) => page.evaluate(([i, f]) => DayShirubeHost.quickGet(i, f), [id, field]);
    const names = await quick();
    assert.equal(names.state, "open"); assert.equal(names.items.length, 8);
    for (const secret of ["bank-pass-2", "hub-pass-1", "shop-pass", "家族用", "2段階認証"]) assert.equal(JSON.stringify(names).includes(secret), false, "the list has no secrets");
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
      assert.deepEqual(await result(), {status:"missing"});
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
    await chromeLogin(site, "create");
    await modal.locator('[name="value"]').waitFor();
    await fillIn({user:"taro-tanaka"});
    await save(); await closed();
    const created = await result();
    assert.ok(created.status === "fill" && created.pw.length === 18 && !created.user);
    assert.equal(await known({host:"new.example.com",user:"taro-tanaka",pw:"bank-pass-2"}), "same");
    assert.equal(await page.evaluate(() => PasswordVault.generatedHost), "new.example.com");
    await chromeLogin(site);
    await modal.locator('[name="id"]').waitFor({state:"attached"});
    await page.evaluate(() => PasswordVault.lock());
    await closed();
    assert.deepEqual(await result(), {status:"cancel"});
    assert.equal(await page.evaluate(() => PasswordVault.generatedHost), "");
    await page.evaluate(() => PasswordVault.open());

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
    await fillIn({user: "second"});
    await save(); await closed();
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
