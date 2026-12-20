// Isolated vault with the Mac host stand-in. The extension runs separately in Chrome for Testing.
const assert = require("node:assert/strict");
const path = require("node:path");
module.exports = async ({page, root, modal, chromeLogin, ack, result, save, closed, refused, sent, shots}) => {
  const site = "https://accounts.example.test";
  const rotate = name => root.locator(`[data-pw-rotate="${name}"]`);
  const click = name => rotate(name).click();
  const cancel = async () => { await modal.locator('[data-r="0"]').click(); await closed(); };
  const progress = () => root.locator("progress").evaluate(p => p.value);
  const seed = await page.evaluate(site => {
    const V = PasswordVault;
    const rows = ["あおぞら商店","旅行予約"].map((title, i) => V.entry({
      title, url:site + "/login", user:"demo@example.org", value:i ? "another-demo" : "abcdabcd",
    }));
    return V.save(items => [...items,...rows]).then(() => rows.map(x => x.id));
  }, site);
  const current = () => page.evaluate(id => PasswordVault.items.find(x => x.id === id), seed[0]);
  const generate = async (origin = site, title = "あおぞら商店") => {
    await chromeLogin(origin,"create");
    await modal.locator('[name="value"]').waitFor();
    assert.equal(await modal.locator('[name="autosave"],[name="user"]').count(),0);
    const body = await modal.innerText();
    assert.ok(body.includes(title) && body.includes(origin) && body.includes("demo@example.org"));
    await save(); await closed();
    const answer = await result();
    assert.ok(answer.status === "fill" && !answer.user && answer.pw.length === 18 && answer.receipt);
    return answer;
  };
  await page.setViewportSize({width:1280,height:820});
  await page.emulateMedia({colorScheme:"light"});
  await root.locator("[data-pw-safety]").click();
  await root.locator('[data-pw-filter="simple"]').click();
  await click("start");
  for (let i = 0; i < 15 && await root.locator(".pr-account h3").innerText() !== "あおぞら商店"; i++) await click("skip");
  assert.equal(await progress(),0);
  if (shots) {
    await page.locator("#toast.show").waitFor({state:"detached"});
    await root.locator(".pw-rotation").screenshot({path:path.join(shots,"rotation-start.png")});
  }
  await click("chrome");
  assert.deepEqual((await sent("vaultOpenChrome")).at(-1),{op:"vaultOpenChrome",url:site + "/login"});
  await chromeLogin(site);
  await modal.locator('[name="id"]').waitFor({state:"attached"});
  assert.equal(await modal.locator('[name="id"]').inputValue(),seed[0]);
  assert.equal(await modal.locator('[name="id"] option').count(),1);
  await save(); await closed();
  assert.ok((await result()).pw === (await current()).value);
  for (const other of [site + ":8443", "https://www.accounts.example.test"]) {
    await chromeLogin(other,"create");
    await modal.locator('[name="user"]').waitFor();
    assert.ok(!(await modal.innerText()).includes("あおぞら商店"));
    await cancel(); await result();
  }
  const aborted = await generate();
  await ack(site,aborted.receipt,"aborted");
  assert.equal((await ack(site,aborted.receipt)).status,"unsaved");
  assert.equal(await rotate("saveChrome").count(),0);
  const stale = await generate();
  await click("pause");
  assert.equal((await ack(site,stale.receipt)).status,"unsaved");
  await click("resume"); await click("chrome");
  const paused = await generate();
  const pausedAck = await ack(site,paused.receipt);
  await click("pause"); await click("resume");
  assert.equal((await ack(site,pausedAck.outcome,"changed")).status,"unsaved");
  await click("discard");
  await page.locator('dialog.ask-ok button:not([value="cancel"])').last().click();
  await page.locator("dialog.ask-ok").waitFor({state:"detached"});
  assert.equal((await ack(site,pausedAck.outcome,"changed")).status,"unsaved");
  await click("chrome");
  // Exercise the same form reader and writer the extension injects, on a local fixture.
  const form = await page.context().newPage();
  await form.route(site + "/change", r => r.fulfill({contentType:"text/html; charset=utf-8",body:
    '<form method="post"><input type="password" autocomplete="current-password" value="old">' +
    '<input type="password" autocomplete="new-password" maxlength="18"><input type="password" aria-label="確認"></form>'}));
  await form.goto(site + "/change");
  await form.bringToFront();
  await form.addScriptTag({path:path.resolve(__dirname,"../chrome/passwords/form.js")});
  const probe = await form.evaluate(() => inspectForm("fixture",location.origin));
  assert.deepEqual(probe,{origin:site,mode:"create",count:2,length:18});
  const filled = await generate();
  assert.ok(await form.evaluate(pw => completeForm("fixture",{pw}), filled.pw));
  assert.ok(await form.evaluate(pw => {
    const [old, next, repeat] = document.querySelectorAll("input");
    return old.value === "old" && next.value === pw && repeat.value === pw;
  },filled.pw));
  await form.close();
  await page.bringToFront();
  assert.equal((await ack(site + ":8443",filled.receipt)).status,"unsaved");
  assert.equal(filled.rotation,true);
  const {status, outcome} = await ack(site,filled.receipt);
  assert.equal(status,"kept");
  assert.match(outcome,/^[A-Za-z0-9+/]{24}$/);
  assert.notEqual(outcome,filled.receipt);
  assert.equal((await ack(site,filled.receipt)).status,"unsaved");
  assert.equal(await progress(),0);
  assert.equal((await current()).value,"abcdabcd");
  assert.ok(!(await root.innerHTML()).includes(filled.pw));
  if (shots) {
    await page.locator("#toast.show").waitFor({state:"detached"});
    await root.locator(".pw-rotation").screenshot({path:path.join(shots,"rotation-chrome.png")});
  }
  await click("discard");
  await page.locator('dialog.ask-ok button[value="cancel"]').click();
  await page.locator("dialog.ask-ok").waitFor({state:"detached"});
  await click("saveChrome"); await save(); await refused();
  assert.equal(await progress(),0);
  await cancel();
  for (const [origin, token] of [[site + ":8443",outcome],[site,filled.receipt],[site,""]]) {
    assert.equal((await ack(origin,token,"changed")).status,"unsaved");
  }
  assert.equal((await ack(site,outcome,"changed")).status,"detected");
  assert.equal((await ack(site,outcome,"changed")).status,"unsaved");
  assert.equal(await progress(),0);
  assert.equal((await current()).value,"abcdabcd");
  assert.ok((await root.locator(".pr-detected").innerText()).includes("変更完了"));
  assert.ok(!(await root.innerHTML()).includes(filled.pw));
  if (shots) await root.locator(".pw-rotation").screenshot({path:path.join(shots,"rotation-success.png")});
  await rotate("saveDetected").evaluate(el => el.click());
  assert.equal((await current()).value,"abcdabcd");
  await click("pause"); await click("resume");
  await click("saveDetected");
  await root.locator(".pr-detected").waitFor({state:"detached"});
  assert.equal(await progress(),1);
  const saved = await current();
  assert.ok(saved.value === filled.pw && saved.history[0].value === "abcdabcd");
  assert.ok(await page.evaluate(id => PasswordVault.items.find(x => x.id === id).value === "another-demo", seed[1]));
  await click("end");
  // A shortcut selects a fixed destination, never a new origin for old credentials.
  const login = "https://accounts.google.com";
  const settings = "https://myaccount.google.com";
  await page.evaluate(([id,login]) => {
    const V = PasswordVault, old = V.items.find(x => x.id === id);
    return V.put(V.entry({...old,title:"Google（見本）",url:login + "/login?demo=1",value:"56565656"},old),old);
  },[seed[0],login]);
  await root.locator('[data-pw-filter="simple"]').click();
  await click("start");
  for (let i = 0; i < 25 && await root.locator(".pr-account h3").innerText() !== "Google（見本）"; i++) await click("skip");
  assert.match(await root.locator(".pr-destination").innerText(), /myaccount\.google\.com/);
  if (shots) {
    await page.locator("#toast.show").waitFor({state:"detached"});
    await root.locator(".pw-rotation").screenshot({path:path.join(shots,"change-sites.png")});
  }
  await page.setViewportSize({width:390,height:840});
  await page.emulateMedia({colorScheme:"dark"});
  // The foreground transitions after the card background changes.
  await page.waitForFunction(() => [".pr-account h3",'[data-pw-rotate="chrome"]'].every(selector =>
    Number(getComputedStyle(document.querySelector(selector)).color.match(/[0-9]+/)[0]) > 180));
  assert.ok(await root.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  if (shots) await root.locator(".pw-rotation").screenshot({path:path.join(shots,"change-sites-dark.png")});
  await page.setViewportSize({width:1280,height:820});
  await page.emulateMedia({colorScheme:"light"});
  const before = (await sent("vaultOpenChrome")).length;
  await rotate("chromeChange").evaluate(b => b.click());
  assert.equal((await sent("vaultOpenChrome")).length,before);
  await click("chrome");
  assert.equal((await sent("vaultOpenChrome")).at(-1).url,login + "/login?demo=1");
  await chromeLogin(settings,"create");
  await modal.locator('[name="user"]').waitFor();
  await cancel(); await result();
  await click("chromeChange");
  assert.deepEqual((await sent("vaultOpenChrome")).at(-1),{op:"vaultOpenChrome",url:settings + "/intro/signinoptions/password"});
  await chromeLogin(settings);
  await modal.locator('[name="user"]').waitFor();
  assert.equal(await modal.locator('[name="id"]').count(),0);
  await cancel(); await result();
  await chromeLogin(login);
  await modal.locator('[name="id"]').waitFor({state:"attached"});
  assert.equal(await modal.locator('[name="id"]').inputValue(),seed[0]);
  await cancel(); await result();
  const candidate = await generate(settings,"Google（見本）");
  const reply = await ack(settings,candidate.receipt);
  assert.equal(reply.status,"kept");
  assert.equal((await ack(login,reply.outcome,"changed")).status,"unsaved");
  assert.equal((await ack(settings,reply.outcome,"changed")).status,"detected");
  assert.equal((await current()).value,"56565656");
  await click("saveDetected");
  await root.locator(".pr-detected").waitFor({state:"detached"});
  assert.ok((await current()).value === candidate.pw);
  assert.equal((await current()).url,login + "/login?demo=1");
  await click("end");
  // A lock cancels the outstanding request and clears the staged account.
  await page.evaluate(id => {
    const V = PasswordVault, old = V.items.find(x => x.id === id);
    return V.put(V.entry({...old,title:"あおぞら商店",url:"https://accounts.example.test/login",value:"11112222"},old),old);
  },seed[0]);
  await root.locator('[data-pw-filter="short"]').click();
  await click("start");
  for (let i = 0; i < 25 && await root.locator(".pr-account h3").innerText() !== "あおぞら商店"; i++) await click("skip");
  await click("chrome");
  const interrupted = await generate();
  const interruptedAck = await ack(site,interrupted.receipt);
  await page.evaluate(() => PasswordVault.lock());
  assert.equal((await ack(site,interruptedAck.outcome,"changed")).status,"unsaved");
  await page.evaluate(() => PasswordVault.open());
  assert.ok((await current()).value !== interrupted.pw);
  await page.evaluate(ids => PasswordVault.save(items => items.filter(x => !ids.includes(x.id))), seed);
  assert.equal(await root.locator(".pw-rotation").count(),0);
};
