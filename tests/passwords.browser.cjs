// node tests/passwords.browser.cjs <playwright-core> <test Chromium or -> [directory for README screenshots]
// Password ledger in a temporary workspace: add, copy, search, edit, lock, backup export/import, delete, narrow screen, English.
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
    // BRIDGE_VAULT_PLAIN keeps the test away from the real Keychain. Encryption is covered by test_secrets_vault.py.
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
    const save = () => modal.locator('[data-r="1"]').click();
    const lastCopy = () => page.evaluate(() => window.copied.at(-1));
    const add = async (v) => {
      await root.locator("[data-pw-add]").first().click();
      for (const key of ["title", "user", "value", "url", "note"]) if (v[key]) await modal.locator(`[name="${key}"]`).fill(v[key]);
      if (v.category) await modal.locator('[name="category"]').evaluate((el, x) => { el.value = x; el.dispatchEvent(new Event("change", {bubbles: true})); }, v.category);
      await save(); await modal.waitFor({state: "detached"});
    };

    await page.goto(origin + "/#/passwords");
    await root.locator(".ds-empty").waitFor();

    // Generated password, revealed for checking
    await root.locator("[data-pw-add]").first().click();
    await modal.locator('[name="title"]').fill("会社の Wi-Fi");
    assert.equal(await modal.locator('[name="value"]').getAttribute("type"), "password");
    await modal.locator('[data-k="make"]').click();
    const made = await modal.locator('[name="value"]').inputValue();
    assert.match(made, /^(?=.*[A-Z])(?=.*[a-z])(?=.*\d)(?=.*[-_.!])[A-Za-z0-9._!-]{20}$/);
    if (shots) await page.screenshot({path: path.join(shots, "add.png")});
    await save(); await modal.waitFor({state: "detached"});
    await add({title: "さくら銀行", user: "taro-tanaka", value: "bank-pass-1", url: "bank.example.com/login", category: "private"});
    await add({title: "GitHub", user: "taro@example.com", value: "hub-pass-1", url: "https://github.example.com", category: "dev", note: "2段階認証あり"});
    await add({title: "経費精算", user: "t.tanaka", value: "cost-pass-1", url: "https://keihi.example.com", category: "work"});
    assert.equal(await rows.count(), 4);
    assert.equal((await page.content()).includes("bank-pass-1"), false, "values must not be in the page");
    const bank = rows.filter({hasText: "さくら銀行"});
    assert.equal(await bank.locator("a").getAttribute("href"), "https://bank.example.com/login");
    await page.locator(".toast, #toast").first().waitFor({state: "hidden"}).catch(() => {});
    if (shots) await page.screenshot({path: path.join(shots, "list.png")});

    // Copy
    await bank.locator("[data-pw-user]").click();
    await page.waitForFunction(() => window.copied.length === 1);
    assert.equal(await lastCopy(), "taro-tanaka");
    await bank.locator("[data-pw-copy]").click();
    await page.waitForFunction(() => window.copied.length === 2);
    assert.equal(await lastCopy(), "bank-pass-1");

    // Search and category
    await root.locator("[data-pw-q]").fill("example.com taro@");
    assert.equal(await rows.count(), 1);
    await root.locator("[data-pw-q]").fill("");
    await root.locator('[data-pw-cats] [data-v="private"]').click();
    assert.equal(await rows.count(), 1);
    await root.locator('[data-pw-cats] [data-v="private"]').click();

    // A rejected address keeps the dialog open; an empty password keeps the old one
    await bank.locator("[data-pw-edit]").click();
    await modal.locator('[name="url"]').fill("javascript://x");
    await save();
    await modal.locator(".ds-error:not([hidden])").waitFor();
    await modal.locator('[name="url"]').fill("https://new.example.com");
    await save(); await modal.waitFor({state: "detached"});
    await bank.locator("[data-pw-copy]").click();
    await page.waitForFunction(() => window.copied.length === 3);
    assert.equal(await lastCopy(), "bank-pass-1");
    assert.equal(await bank.locator("a").getAttribute("href"), "https://new.example.com");

    // Backup: export, change one, delete one, import
    await root.locator("[data-pw-export]").click();
    await modal.locator('[name="password"]').fill("backup-pass");
    await modal.locator('[name="again"]').fill("different");
    await save();
    await modal.locator(".ds-error:not([hidden])").waitFor();
    await modal.locator('[name="again"]').fill("backup-pass");
    const [download] = await Promise.all([page.waitForEvent("download"), save()]);
    const file = path.join(temp, download.suggestedFilename());
    assert.match(file, /\.dsvault$/);
    await download.saveAs(file);
    assert.equal(/bank-pass-1|taro|さくら/.test(fs.readFileSync(file, "utf8")), false);
    await bank.locator("[data-pw-edit]").click();
    await modal.locator('[name="value"]').fill("bank-pass-2");
    await save(); await modal.waitFor({state: "detached"});
    await rows.filter({hasText: "GitHub"}).locator("[data-pw-edit]").click();
    await modal.locator('[data-r="more"]').click();
    await page.locator('dialog.ask-ok button[value="ok"]').click();
    await page.waitForFunction(() => document.querySelectorAll(".pw-row").length === 3);
    const choose = async () => { const [c] = await Promise.all([page.waitForEvent("filechooser"), root.locator("[data-pw-import]").click()]); await c.setFiles(file); };
    await choose();
    await modal.locator('[name="password"]').fill("wrong-pass");
    await save();
    await modal.locator(".ds-error:not([hidden])").waitFor();
    await modal.locator('[name="password"]').fill("backup-pass");
    await save();
    await modal.filter({hasText: "新しい 1件・同じ 2件・内容がちがう 1件（さくら銀行）"}).waitFor();
    await save(); await modal.waitFor({state: "detached"});
    assert.equal(await rows.count(), 4);
    await bank.locator("[data-pw-copy]").click();
    await page.waitForFunction(() => window.copied.length === 4);
    assert.equal(await lastCopy(), "bank-pass-2", "keeps the current value by default");

    // Lock: copying asks for the vault password first
    await root.locator("[data-pw-lock]").click();
    const lock = page.locator("dialog.sec-pw");
    await lock.locator("[name=password]").fill("pass1234");
    await lock.locator("[name=password2]").fill("pass1234");
    await lock.locator("button[value=ok]").click();
    await root.locator("[data-pw-close]").click();
    await root.locator("[data-pw-close]").waitFor({state: "detached"});
    await bank.locator("[data-pw-copy]").click();
    await lock.locator("[name=password]").fill("pass1234");
    await lock.locator("button[value=ok]").click();
    await page.waitForFunction(() => window.copied.length === 5);
    assert.equal(await lastCopy(), "bank-pass-2");

    // Narrow and dark
    await page.emulateMedia({colorScheme: "dark", reducedMotion: "reduce"});
    if (shots) { await delay(800); await page.screenshot({path: path.join(temp, "dark.png")}); }
    await page.setViewportSize({width: 390, height: 800});
    assert.ok(await root.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "no sideways overflow");
    if (shots) { await page.screenshot({path: path.join(temp, "narrow.png")}); for (const f of ["dark.png", "narrow.png"]) fs.copyFileSync(path.join(temp, f), path.join(shots, f)); }
    assert.deepEqual(errors, []);
    console.log("ok passwords");
  } catch (e) {
    console.error(serverLog); throw e;
  } finally {
    await browser?.close(); server?.kill(); fs.rmSync(temp, {recursive: true, force: true});
  }
})().catch(e => { console.error(e); process.exit(1); });
