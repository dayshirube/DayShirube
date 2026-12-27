// macOS: node tests/chrome-passwords.browser.cjs <playwright-core> <Chrome for Testing executable>
// Needs: the full Chrome for Testing (extensions do not load in the headless shell)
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
  let server, context, popupChecked = false;
  try {
    assert.ok(process.argv[3].includes("Google Chrome for Testing.app/"));
    cpSync(path.join(root, "chrome/passwords"), extension, {recursive:true});
    const source = readFileSync(path.join(extension, "strings.js"), "utf8");
    const labels = new Set();
    for (const locale of ["en","ja","zh-CN","zh-TW","ko","vi","es","pt-BR","de","fr"]) {
      const copy = vm.runInNewContext(source + "\nwords", {chrome:{i18n:{getUILanguage:()=>locale}}});
      assert.equal(Object.keys(copy).length, 26);
      assert.ok(Object.values(copy).every(label => typeof label === "string" && label.trim()));
      labels.add(copy.open);
    }
    assert.equal(labels.size, 10);
    const manifestPath = path.join(extension, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "nativeMessaging"]);
    assert.ok(!manifest.host_permissions && !manifest.content_scripts);

    assert.deepEqual(manifest.optional_host_permissions, ["https://*/*"]);
    // Only the disposable test profile pre-grants this fixture host. No user profile is modified.
    manifest.host_permissions = [origin + "/*"];
    writeFileSync(manifestPath, JSON.stringify(manifest));

    execFileSync("swiftc", ["-D","CHROME_FIXTURE","tools/mac_desktop/ChromeBridge.swift","tests/ChromeFixture.swift","-o",exe], {cwd:root});
    execFileSync("codesign", ["--force", "--sign", "-", exe]);
    execFileSync("python3", ["-c","from chrome_dev import register,Path; import sys; register(Path(sys.argv[1]),Path(sys.argv[2]))",exe,profile], {cwd:path.join(root,"tools")});
    server = spawn(exe, [], {stdio:"inherit"});
    const fixture = {origin, mode:"login", count:1, length:0};
    const relay = (program, id, msg) => {
      const bytes = Buffer.from(JSON.stringify(msg)), header = Buffer.alloc(4);
      header.writeUInt32LE(bytes.length);
      return execFileSync(program, ["chrome-extension://" + id + "/"], {input:Buffer.concat([header,bytes]), timeout:3000});
    };
    // A newly signed host may take longer than 150 ms to begin listening.
    const deadline = Date.now() + 5000;
    while (!relay(exe, caller, fixture).length) {
      assert.ok(server.exitCode === null && Date.now() < deadline, "Native fixture did not become ready");
      await delay(100);
    }
    assert.equal(relay(exe, "a".repeat(32), fixture).length, 0);
    assert.equal(relay(exe, caller, {...fixture, origin:origin + "/path"}).length, 0);
    assert.equal(relay(exe, caller, {...fixture, origin:"http://login.example.test"}).length, 0);
    const receipt = {origin, mode:"filled", receipt:"0123456789abcdefghijklmn"};
    assert.equal(JSON.parse(relay(exe, caller, receipt).subarray(4)).status, "saved");
    assert.equal(relay(exe, caller, {...receipt, receipt:"too-short"}).length, 0);
    assert.equal(relay(exe, caller, {...receipt, user:"unexpected"}).length, 0);
    assert.equal(relay(exe, caller, {...receipt,mode:"changed",pw:"unexpected"}).length, 0);
    const direct = {...receipt, mode:"store"};
    assert.equal(relay(exe, caller, {origin, mode:"requestSave", pw:"unexpected"}).length, 0);
    for (const msg of [direct, {...direct, pw:""}, {...direct, pw:"x".repeat(4097)}, {...receipt, pw:"unexpected"}]) {
      assert.equal(relay(exe, caller, msg).length, 0);
    }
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
    async function usePopup(action, fromField = false, expected = true, offering = false, feedback = null) {
      if (!fromField) await browserCDP.send("Extensions.triggerAction",{id:caller,targetId:target.targetId});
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
      if (action === "fill" && !popupChecked) {
        const state = await command("Runtime.evaluate",{awaitPromise:true,expression:`(async()=>{
          for(let n=0;n<30;n++){
            const state=document.querySelector("#connection")?.dataset.state;
            if(state)return state;
            await new Promise(r=>setTimeout(r,100));
          }
        })()`});
        assert.equal(state.result.value,"connected");
        popupChecked = true;
      }
      if (action === "fill" && process.argv[4]) writeFileSync(process.argv[4],Buffer.from((await command("Page.captureScreenshot")).data,"base64"));
      if (action === "suggest") {
        assert.equal((await command("Runtime.evaluate",{expression:"document.querySelector('#suggest').offsetWidth > 0 && document.querySelector('#suggest').checked"})).result.value, !expected);
      }
      if (offering) {
        assert.ok(text.includes(await worker.evaluate(() => words.offer)));
        if (process.argv[6]) writeFileSync(path.join(path.dirname(process.argv[6]), "confirmation.png"),Buffer.from((await command("Page.captureScreenshot")).data,"base64"));
        assert.equal((await command("Runtime.evaluate",{expression:"document.querySelector('button').id"})).result.value, "save");
      }
      if (action === "unresponsive") {
        // A failed worker registration can leave the popup with no reply.
        const read = async expression => (await command("Runtime.evaluate",{expression})).result.value;
        assert.equal(await read(`(() => {
          const timer = window.setTimeout;
          window.setTimeout = fn => timer(fn, 80);
          chrome.runtime.sendMessage = () => new Promise(() => {});
          document.querySelector('#fill').click();
          return document.querySelector('#fill').disabled && document.querySelector('p').textContent === words.checking;
        })()`), true);
        await delay(250);
        assert.equal(await read("document.querySelector('p').textContent"), await worker.evaluate(() => words.reload), "Show how to recover if the worker never answers");
        await browserCDP.send("Target.closeTarget",{targetId:popup.targetId});
        return;
      }
      if (action === "reopen") {
        assert.ok(text.includes(await worker.evaluate(key => words[key], feedback)));
        await browserCDP.send("Target.closeTarget",{targetId:popup.targetId});
        return;
      }
      await command("Runtime.evaluate",{userGesture:true,expression:"document.getElementById('"+action+"').click()"});
      if (action === "inline" || action === "suggest") {
        await delay(350);
        const result = await command("Runtime.evaluate",{expression:"document.getElementById('"+action+"').checked"});
        assert.equal(result.result.value, expected);
      }
      await delay(120);
      await finished();
      if (feedback) {
        const expectedText = await worker.evaluate(key => words[key], feedback);
        const read = async expression => (await command("Runtime.evaluate",{expression})).result.value;
        for (let i = 0; i < 25 && await read("document.querySelector('p').textContent") !== expectedText; i++) await delay(60);
        assert.equal(await read("document.querySelector('p').textContent"), expectedText, "Popup must show the final result");
        assert.equal(await status(), expectedText, "Reopening must show the failure on the same tab");
        assert.equal(await worker.evaluate(async () => chrome.action.getBadgeText({tabId:(await chrome.tabs.query({active:true,currentWindow:true}))[0].id})), "!");
        assert.ok(await read("!document.querySelector('#fill').hidden && !document.querySelector('#fill').disabled"), "Allow a manual retry");
      }
      await browserCDP.send("Target.closeTarget",{targetId:popup.targetId});
    }
    const key = page.locator("dayshirube-key");
    const password = page.locator('input[type="password"]');
    body = "<main>No password form</main>";
    await page.goto(origin + "/no-form");
    await usePopup("unresponsive");
    assert.deepEqual(await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
      const execute = chrome.scripting.executeScript;
      try {
        chrome.scripting.executeScript = () => new Promise(() => {});
        const expired = await start(tab, false, Date.now() - 1);
        const stalled = await Promise.race([start(tab, false, Date.now() + 100), new Promise(r => setTimeout(() => r("stuck"), 1500))]);
        return [expired, stalled, !!pending];
      } finally { chrome.scripting.executeScript = execute; }
    }), ["reload", "inaccessible", false]);
    await usePopup("fill", false, true, false, "unsupported");
    await usePopup("reopen", false, true, false, "unsupported");
    body = login;
    await page.goto(origin + "/login?q=omit#private");
    await password.focus();
    assert.equal(await key.count(), 0);
    await usePopup("inline");
    await key.waitFor({state:"visible",timeout:3000});
    await page.locator("input[type=email]").focus();
    await key.waitFor({state:"detached",timeout:2000});
    await password.focus();
    await key.click({timeout:3000});
    assert.deepEqual(await values(), ["",""]);
    await usePopup("fill", true);
    assert.deepEqual(await values(),["demo","fixture-login"], await status());
    assert.equal(await status(), await worker.evaluate(() => words.saved));
    assert.equal(await begin(),"unsupported");
    body = create;
    await page.goto(origin + "/change");
    assert.equal(await begin(),"waiting");
    await finished();
    assert.deepEqual(await values(),["old","fixture-new","fixture-new"]);
    assert.equal(await status(), await worker.evaluate(() => words.separate));
    body = create.replace('autocomplete="new-password"', 'autocomplete="new-password" maxlength="16"');
    await page.goto(origin + "/unsaved");
    assert.equal(await begin(),"waiting");
    await finished();
    assert.deepEqual(await values(),["old","fixture-new","fixture-new"]);
    assert.equal(await status(), await worker.evaluate(() => words.unsaved));
    const hint = await worker.evaluate(() => words.detected);
    const done = await worker.evaluate(() => words.done);
    const success = "パスワードを変更しました。";
    const stage = async (initial="", navigate=false) => {
      body = create.replace('autocomplete="new-password"', 'autocomplete="new-password" maxlength="17"')
        .replace("</form>",'<button type="submit">変更</button></form><div role="status">'+initial+'</div>');
      await page.goto(origin+"/rotation");
      if (!navigate) await page.evaluate(() => document.querySelector("form").onsubmit = e => e.preventDefault());
      assert.equal(await begin(),"waiting");
      await finished();
      assert.equal(await status(),done);
    };
    const message = text => page.locator('[role="status"]').evaluate((e,t) => {e.textContent=t;},text);
    async function detected(test) {
      for (let i=0;i<60 && await status() !== hint;i++) await delay(50);
      assert.equal(await status(),hint,test);
    }
    await stage();
    await page.locator("button").click();
    await message(success);
    await detected("inline Japanese success");
    await stage();
    await page.locator("button").click();
    await message("Password change failed.");
    await delay(250);
    await message(success);
    await delay(300);
    assert.equal(await status(),done);
    await stage();
    await page.locator("button").click();
    await page.evaluate(text => {
      document.querySelector('[role="status"]').textContent=text;
      const error = document.createElement("div");
      error.setAttribute("role","alert");
      error.textContent="変更に失敗しました";
      document.body.append(error);
    },success);
    await delay(300);
    assert.equal(await status(),done);
    await stage();
    await page.locator("button").evaluate(b => b.formAction="https://other.example.test/change");
    await page.locator("button").click();
    await message(success);
    await delay(300);
    assert.equal(await status(),done);
    await stage(success);
    await page.locator("button").click();
    await delay(300);
    assert.equal(await status(),done);
    await stage();
    await password.nth(1).fill("fixture-edited");
    await page.locator("button").click();
    await message(success);
    await delay(300);
    assert.equal(await status(),done);
    await stage();
    await page.evaluate(() => document.querySelector("form").requestSubmit());
    await message(success);
    await delay(300);
    assert.equal(await status(),done);
    await stage("",true);
    body = "<h2>Your password has been changed successfully!</h2>";
    await page.locator("button").click();
    await detected("same-origin navigation");
    await stage("",true);
    body = "<h2>Welcome</h2>";
    await page.locator("button").click();
    await delay(300);
    assert.notEqual(await status(),hint);
    await require("./chrome-password-outcomes.cjs")({
      page, stage, message, detected, done, hint, status, create,
      async load(markup) {
        body = markup;
        await page.goto(origin+"/inline");
        assert.equal(await begin(),"waiting");
        await finished();
        assert.equal(await status(), done);
      },
    });
    console.log("rotation outcome ok");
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
    assert.equal(await status(), await worker.evaluate(() => words.cancel));
    // The save route requires a specific focused field and Dev's approval.
    const saveSelected = () => worker.evaluate(async () => start((await chrome.tabs.query({active:true,currentWindow:true}))[0], true));
    await page.goto(origin + "/manual");
    assert.equal(await saveSelected(), "select");
    const field = page.locator('input[type="password"]');
    await field.fill("fixture-decline");
    assert.equal(await saveSelected(), "waiting");
    await finished();
    assert.equal(await status(), await worker.evaluate(() => words.kept));
    assert.equal(await worker.evaluate(async () => chrome.action.getBadgeText({tabId:(await chrome.tabs.query({active:true,currentWindow:true}))[0].id})), "");
    await field.fill("fixture-direct");
    // A cancelled approval releases the selection without returning the field.
    assert.ok(await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
      const run = async (func, args) => (await chrome.scripting.executeScript({target:{tabId:tab.id},func,args}))[0].result;
      const ticket = crypto.randomUUID(), origin = new URL(tab.url).origin;
      const info = await run(selectPasswordField, [ticket,origin]);
      return info.mode === "requestSave" && info.origin === origin && Object.keys(info).length === 2 &&
        await run(releasePasswordField, [ticket,false]) === null && await run(releasePasswordField, [ticket,true]) === null;
    }));
    await key.click({timeout:3000});
    await usePopup("save", true);
    assert.equal(await status(), await worker.evaluate(() => words.saved));
    assert.deepEqual(await values(), ["","fixture-direct"]);
    assert.equal(await saveSelected(), "waiting");
    await field.fill("changed");
    await finished();
    assert.equal(await status(), await worker.evaluate(() => words.select));
    assert.equal(await saveSelected(), "waiting");
    await page.evaluate(() => { document.body.innerHTML = document.body.innerHTML; });
    await finished();
    assert.equal(await status(), await worker.evaluate(() => words.select));
    await field.fill("fixture-direct");
    assert.equal(await saveSelected(), "waiting");
    await page.goto(origin + "/moved");
    await finished();
    assert.notEqual(await status(), await worker.evaluate(() => words.saved));
    await field.fill("fixture-direct");
    await field.evaluate(e => { e.autocomplete = "one-time-code"; });
    assert.equal(await saveSelected(), "select");
    await key.waitFor({state:"detached",timeout:2000});
    body = `<!doctype html><html lang="ja"><meta charset="utf-8"><style>
      body {background:#f2f5fb; color:#182740; margin:0; font:15px system-ui}
      form {width:320px; margin:50px auto; padding:36px 52px; border-radius:18px; background:white;
        box-shadow:0 5px 22px #18274012} input {display:block; box-sizing:border-box; margin:7px 0 20px; padding:12px;
        width:100%; border:1px solid #acbcd2; border-radius:8px; font:inherit} input:focus {outline:2px solid #245dcd}
      h2 {margin:0 0 24px} button {width:100%; border:none; color:white; font:inherit; background:#1d365a;
        padding:11px; border-radius:8px} small {color:#526682}
    </style><form method="post"><small>サンプルサイト</small><h2>ログイン</h2><label>メールアドレス<input type=email></label>
    <label>パスワード<input type=password></label><button>ログイン</button></form></html>`;
    await page.goto(origin + "/key");
    await page.setViewportSize({width:540,height:510});
    await field.focus();
    await key.waitFor({state:"visible",timeout:2000});
    const box = await field.boundingBox(), icon = await key.boundingBox();
    assert.ok(icon.x >= box.x + box.width && Math.abs(icon.y + icon.height/2 - box.y - box.height/2) < 1);
    if (process.argv[5]) await page.screenshot({path:process.argv[5]});
    const prompt = page.locator("dayshirube-save");
    const noPrompt = async () => {
      await delay(120);
      assert.equal(await prompt.count(), 0);
    };
    await page.keyboard.type("fixture-direct");
    await noPrompt();
    await field.clear();
    await usePopup("suggest");
    await field.focus();
    await field.evaluate(e => e.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText"})));
    await noPrompt();
    const previous = await status();
    await page.keyboard.type("fixture-direct");
    await prompt.waitFor({state:"visible",timeout:2000});
    assert.equal(await status(), previous);
    assert.equal(await worker.evaluate(() => !!pending), false);
    if (process.argv[6]) await page.screenshot({path:process.argv[6]});
    await prompt.click({position:{x:34,y:15},timeout:2000});
    await usePopup("save",true,true,true);
    await noPrompt();
    assert.equal(await status(), await worker.evaluate(() => words.saved));
    assert.deepEqual(await values(), ["","fixture-direct"]);
    // A new document on the same host inherits the setting.
    await page.reload();
    await field.focus();
    await page.keyboard.type("demo");
    await prompt.waitFor({state:"visible",timeout:2000});
    const pill = await prompt.boundingBox();
    await prompt.click({position:{x:pill.width-14,y:15},timeout:2000});
    await page.keyboard.type("more");
    await noPrompt();
    assert.deepEqual(await values(), ["","demomore"]);
    await page.reload();
    await field.focus();
    await page.keyboard.type("a");
    await prompt.waitFor({state:"visible",timeout:2000});
    await page.keyboard.press("Escape");
    await noPrompt();
    await page.reload();
    await field.focus();
    await field.evaluate(e => {e.form.action="https://other.example.test/";});
    await page.keyboard.type("a");
    await noPrompt();
    await field.evaluate(e => {e.form.removeAttribute("action");e.autocomplete="new-password";});
    await page.keyboard.type("a");
    await noPrompt();
    await field.evaluate(e => {e.autocomplete="one-time-code";});
    await page.keyboard.type("b");
    await noPrompt();
    await field.evaluate(e => {e.autocomplete="current-password";e.after(e.cloneNode());});
    await page.keyboard.type("c");
    await noPrompt();
    await page.reload();
    await field.focus();
    await page.keyboard.type("a");
    await prompt.waitFor({state:"visible",timeout:2000});
    await field.evaluate(e => e.form.addEventListener("submit", ev => {ev.preventDefault();e.form.dataset.sent="yes";}));
    await page.keyboard.press("Enter");
    await noPrompt();
    assert.equal(await page.locator("form").getAttribute("data-sent"), "yes");
    await page.keyboard.type("b");
    await prompt.waitFor({state:"visible",timeout:2000});
    await usePopup("suggest",false,false);
    await page.keyboard.type("c");
    await noPrompt();
    await page.reload();
    await field.focus();
    await page.keyboard.type("a");
    await noPrompt();
    await key.waitFor({state:"visible",timeout:2000});
    await page.evaluate(() => {
      const form = document.querySelector("form");
      form.style.cssText = "width:auto;padding:12px;margin:0";
      document.body.style.height = "1600px";
    });
    await page.setViewportSize({width:320,height:460});
    await page.waitForFunction(() => {
      const box = document.querySelector("dayshirube-key")?.getBoundingClientRect();
      return box && box.x > 0 && box.right <= innerWidth;
    }, null, {timeout:2000});
    await page.evaluate(() => window.scrollTo(0,700));
    await key.waitFor({state:"detached",timeout:2000});
    await page.evaluate(() => window.scrollTo(0,0));
    await key.waitFor({state:"visible",timeout:2000});
    await field.evaluate(e => e.form.method = "get");
    await key.waitFor({state:"detached",timeout:2000});
    await field.evaluate(e => {e.form.method="post"; e.form.action="https://other.example.test/";});
    await delay(100);
    assert.equal(await key.count(), 0);
    await field.evaluate(e => e.form.removeAttribute("action"));
    await key.waitFor({state:"visible",timeout:2000});
    await field.evaluate(e => { e.readOnly = true; });
    await key.waitFor({state:"detached",timeout:2000});
    await field.evaluate(e => { e.readOnly = false; e.focus(); });
    await key.waitFor({state:"visible",timeout:2000});
    assert.equal(await worker.evaluate(() => fieldAction({action:"fieldDisable"}, {url:"https://login.example.test/"})), false);
    await worker.evaluate(() => removeKey(siteKey("login.example.test")));
    await key.waitFor({state:"detached",timeout:2000});
    body = login;
    await page.setViewportSize({width:1000,height:760});
    await page.goto(origin + "/stopped");
    await field.focus();
    assert.equal(await key.count(), 0);
    server.kill();
    await delay(150);
    await usePopup("fill", false, true, false, "offline");
    await usePopup("reopen", false, true, false, "offline");
    assert.deepEqual(await values(),["",""]);
    assert.equal(await status(), await worker.evaluate(() => words.offline));
    assert.equal(popupChecked,true);
    console.log("Chrome fixture passed: inline key, opt-in sign-in prompt, save, dismissal, submit, exclusions, opt-out, login, generation, autosave receipts, direct save, replacement, navigation, tab change, typing, offline");
  } finally {
    await context?.close();
    server?.kill();
    rmSync(temp,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
