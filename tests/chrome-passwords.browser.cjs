// macOS: node tests/chrome-passwords.browser.cjs <playwright-core> <Chrome for Testing executable>
// A temporary profile and a fixture-only native host; no running Dev instance required.
const assert = require("node:assert/strict");
const {execFileSync, spawn} = require("node:child_process");
const {mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync} = require("node:fs");
const path = require("node:path");
const {tmpdir} = require("node:os");
const vm = require("node:vm");
const {setTimeout: delay} = require("node:timers/promises");
const {chromium} = require(process.argv[2]);
const root = path.resolve(__dirname, "..");
const caller = "aedhahkimjhjkceglmncbiolejgkcidb";
const temp = mkdtempSync(path.join(tmpdir(), "ds-extension-"));
const profile = path.join(temp, "profile"), extension = path.join(temp, "extension"), exe = path.join(temp, "fixture");
const origin = "https://login.example.test";
const login = '<form method="post"><input type="email" autocomplete="username"><input type="password" autocomplete="current-password"></form>';
const create = '<form method="post"><input type="password" autocomplete="current-password" value="old"><input type="password" autocomplete="new-password"><input type="password" aria-label="確認"></form>';
(async () => {
  let server, context;
  try {
    assert.ok(process.argv[3].includes("Google Chrome for Testing.app/"));
    cpSync(path.join(root, "chrome/passwords"), extension, {recursive:true});
    const source = readFileSync(path.join(extension, "strings.js"), "utf8");
    const labels = new Set();
    for (const locale of ["en","ja","zh-CN","zh-TW","ko","vi","es","pt-BR","de","fr"]) {
      const copy = vm.runInNewContext(source + "\nwords", {chrome:{i18n:{getUILanguage:()=>locale}}});
      assert.equal(Object.keys(copy).length, 10);
      assert.ok(Object.values(copy).every(label => typeof label === "string" && label.trim()));
      labels.add(copy.open);
    }
    assert.equal(labels.size, 10);
    const manifestPath = path.join(extension, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "nativeMessaging"]);
    assert.ok(!manifest.host_permissions && !manifest.content_scripts);

    execFileSync("swiftc", ["-D","CHROME_FIXTURE","tools/mac_desktop/ChromeBridge.swift","tests/ChromeFixture.swift","-o",exe], {cwd:root});
    execFileSync("codesign", ["--force", "--sign", "-", exe]);
    execFileSync("python3", ["-c","from chrome_dev import register,Path; import sys; register(Path(sys.argv[1]),Path(sys.argv[2]))",exe,profile], {cwd:path.join(root,"tools")});
    server = spawn(exe, [], {stdio:"inherit"});
    await delay(150);
    const fixture = {origin, mode:"login", count:1, length:0};
    const relay = (program, id, msg) => {
      const bytes = Buffer.from(JSON.stringify(msg)), header = Buffer.alloc(4);
      header.writeUInt32LE(bytes.length);
      return execFileSync(program, ["chrome-extension://" + id + "/"], {input:Buffer.concat([header,bytes]), timeout:3000});
    };
    assert.ok(relay(exe, caller, fixture).length > 0);
    assert.equal(relay(exe, "a".repeat(32), fixture).length, 0);
    assert.equal(relay(exe, caller, {...fixture, origin:origin + "/path"}).length, 0);
    assert.equal(relay(exe, caller, {...fixture, origin:"http://login.example.test"}).length, 0);
    const otherBuild = path.join(temp,"different");
    cpSync(exe, otherBuild);
    execFileSync("codesign", ["--force","--sign","-","--identifier","example.different",otherBuild]);
    assert.equal(relay(otherBuild, caller, fixture).length, 0);
    context = await chromium.launchPersistentContext(profile, {executablePath: process.argv[3], headless:true, locale:"ja-JP",
      args:["--enable-unsafe-extension-debugging",`--disable-extensions-except=${extension}`,`--load-extension=${extension}`, "--disable-background-networking"]});
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker",{timeout:8000});
    assert.equal(worker.url(), "chrome-extension://" + caller + "/worker.js");
    const page = context.pages()[0];
    let body = login;
    await context.route("**/*", route => route.request().url().startsWith(origin + "/") ?
      route.fulfill({contentType:"text/html; charset=utf-8",body}) : route.abort());
    await page.goto(origin + "/login?q=omit#private");
    const begin = () => worker.evaluate(async () => start((await chrome.tabs.query({active:true,currentWindow:true}))[0]));
    const finished = async () => {
      for (let i=0;i<100;i++) {
        if (await worker.evaluate(() => !pending)) return;
        await delay(50);
      }
      throw Error("Native reply timeout");
    };
    const values = () => page.locator("input").evaluateAll(els => els.map(e => e.value));
    const status = () => worker.evaluate(async () => chrome.action.getTitle({tabId:(await chrome.tabs.query({active:true,currentWindow:true}))[0].id}));
    const cdp = await context.newCDPSession(page);
    const browserCDP = await context.browser().newBrowserCDPSession();
    const [target] = (await browserCDP.send("Target.getTargets",{filter:[{type:"tab"}]})).targetInfos;
    await browserCDP.send("Extensions.triggerAction",{id:caller,targetId:target.targetId});
    await delay(500);
    const popup = (await cdp.send("Target.getTargets")).targetInfos.find(t => t.url.endsWith("/popup.html"));
    assert.ok(popup);
    const {sessionId} = await cdp.send("Target.attachToTarget", {targetId:popup.targetId});
    let seq = 0;
    async function command(method, params={}) {
      const id = ++seq;
      const result = new Promise((resolve,reject) => {
        const timer=setTimeout(()=>reject(Error(method + " timed out")),3500);
        function listen(e) {
          if (e.sessionId !== sessionId || JSON.parse(e.message).id !== id) return;
          clearTimeout(timer);
          cdp.off("Target.receivedMessageFromTarget",listen);
          const r=JSON.parse(e.message);
          if(r.error) reject(Error(r.error.message)); else resolve(r.result);
        }
        cdp.on("Target.receivedMessageFromTarget",listen);
      });
      await cdp.send("Target.sendMessageToTarget",{sessionId,message:JSON.stringify({id,method,params})});
      return result;
    }
    const text = (await command("Runtime.evaluate",{expression:"document.body.innerText"})).result.value;
    assert.ok(text.includes(origin) && !text.includes("private"));
    if (process.argv[4]) writeFileSync(process.argv[4],Buffer.from((await command("Page.captureScreenshot")).data,"base64"));
    await command("Runtime.evaluate",{expression:"document.querySelector('button').click()"});
    await delay(120);
    await finished();
    await browserCDP.send("Target.closeTarget",{targetId:popup.targetId});
    assert.deepEqual(await values(),["demo","fixture-login"], await status());
    assert.equal(await begin(),"unsupported");
    body = create;
    await page.goto(origin + "/change");
    assert.equal(await begin(),"waiting");
    await finished();
    assert.deepEqual(await values(),["old","fixture-new","fixture-new"]);
    body = login;
    await page.goto(origin+"/swap");
    assert.equal(await begin(),"waiting");
    await page.evaluate(() => { document.body.innerHTML = document.body.innerHTML; });
    await finished();
    assert.deepEqual(await values(),["",""]);
    assert.equal(await begin(),"waiting");
    await page.goto(origin + "/other");
    await finished();
    assert.deepEqual(await values(),["",""]);
    assert.equal(await begin(),"waiting");
    const other = await context.newPage();
    await other.bringToFront();
    await finished();
    await page.bringToFront();
    await other.close();
    assert.deepEqual(await values(),["",""]);
    assert.equal(await begin(),"waiting");
    await page.locator("input[type=password]").fill("typed");
    await finished();
    assert.deepEqual(await values(),["","typed"]);
    await page.goto(origin + "/stopped");
    server.kill();
    await delay(150);
    assert.equal(await begin(),"waiting");
    await finished();
    assert.deepEqual(await values(),["",""]);
    assert.equal(await status(), await worker.evaluate(() => words.offline));
    console.log("Chrome fixture passed: login, generation, replacement, navigation, tab change, typing, offline");
  } finally {
    await context?.close();
    server?.kill();
    rmSync(temp,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
