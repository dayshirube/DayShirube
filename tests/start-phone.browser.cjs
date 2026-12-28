// Run with a fresh code-viewer-server.py --starter-packs --chat-agents --start-folders.
// Only the Cloud account and relay are simulated. Registration uses the fixture's loopback phone server.
// Outside: a real port for the phone
const assert = require("node:assert/strict");
const path = require("node:path");
const launch = require("./browser-launch.cjs");

(async () => {
  const base = process.argv[4], out = process.argv[5];
  assert.equal(new URL(base).hostname, "127.0.0.1");
  const browser = await launch();
  const context = await browser.newContext({ viewport: { width: 1160, height: 900 }, locale: "ja-JP", reducedMotion: "reduce" });
  const pc = await context.newPage();
  const errors = [], writes = [];
  pc.on("pageerror", e => errors.push(e.message));
  pc.setDefaultTimeout(10000);
  const go = id => pc.click(`.start-wizard-actions [data-start-go="${id}"]`);
  const phone = id => pc.click(`[data-start-phone="${id}"]`);
  const stage = id => pc.waitForSelector(`[data-phone-stage="${id}"]`);
  const shot = async name => {
    if (out) await pc.locator(".start-wizard").screenshot({ animations: "disabled", path: path.join(out, name + ".png") });
  };
  let linked = false, plan = false, access, origin, expire = false, reads = 0, fail = false;
  try {
    const account = () => ({ linked, cloud_access: access, plan: linked ? { cloud: plan } : null, billing: true, billing_url: "https://cloud.example/billing",
      plans: [{ id: "free", name: "無料", price: 0 }, { id: "cloud", name: "Cloud", price: 980 }, { id: "set", name: "AI ＋ Cloud", price: 1780 }],
      cloud_url: "https://cloud.example" });
    await context.route("https://cloud.example/**", r => r.fulfill({ body: "fixture" }));
    await pc.route("**/api/account*", r => {
      const action = r.request().postDataJSON()?.action;
      if (action === "connect") return r.fulfill({ json: { account: { ...account(), pairing: {
        code: "12345678", verify_url: "https://cloud.example/link?code=12345678", expires: Date.now() / 1000 + 360 } },
        open: "https://cloud.example/link?code=12345678&new=1" } });
      if (action === "poll") { linked = true; return r.fulfill({ json: { account: account(), result: "ok" } }); }
      return r.fulfill({ json: action ? { account: account() } : account() });
    });
    await pc.route("**/api/remote", async r => {
      const req = r.request().postDataJSON();
      if (req) writes.push(req.action || req.pref);
      else reads++;
      if (fail) return r.fulfill({ status: 500, json: { error: "offline" } });
      const res = await r.fetch(), json = await res.json(), state = req ? json.remote : json;
      origin = "http://127.0.0.1:" + state.port;
      state.cloud_ready = linked;
      state.cloud_connected = !!(state.running && state.remote_cloud);
      state.cloud_url = origin;
      if (expire && !req) state.pair_expires = null;
      await r.fulfill({ response: res, json });
    });
    await pc.goto(base + "/#/start?step=welcome");
    await pc.waitForSelector("[data-start-page=welcome]");
    assert.ok(path.basename(path.dirname(await pc.evaluate(() => D.root))).startsWith("bridge-code-viewer-fixture-"));
    await go("ai");
    await go("manual");
    await go("defer-hours");
    await pc.fill("[data-start-form=projects] [name=name]", "Website");
    await pc.fill("[name=task]", "Check the welcome page");
    await pc.click("[form=start-main-form]");
    // Without Cloud the phone step only records the wish.
    await stage("wish");
    assert.equal(await pc.locator('[data-start-phone="wish"]').isDisabled(), true);
    await shot("start-phone");
    await pc.click('[data-start-wish="cloud"]');
    await phone("wish");
    // The last step links the PC and subscribes once.
    await pc.waitForSelector("[data-start-buy-page]");
    assert.match(await pc.innerText(".start-buy-total"), /Cloud[\s\S]*980/);
    await shot("start-buy");
    // One browser visit: the link page carries the plan and continues to checkout after linking.
    const [link] = await Promise.all([context.waitForEvent("page"), pc.click('[data-start-buy="link-new"]')]);
    await link.waitForURL("https://cloud.example/link?code=12345678&new=1&plan=cloud");
    await pc.waitForSelector("[data-start-account] .start-account-code");
    assert.equal(await pc.getAttribute("[data-start-account] a[target=_blank]", "href"), "https://cloud.example/link?code=12345678&plan=cloud");
    await pc.waitForSelector('[data-start-buy="check"]');
    plan = true;
    await link.close();
    await pc.evaluate(() => window.dispatchEvent(new Event("focus")));
    await pc.waitForSelector(".start-buy-done");
    assert.deepEqual(writes, []);
    await pc.click('.start-wizard-actions [data-start-go="phone"].primary');
    await stage("ready");
    assert.match(await pc.evaluate(() => location.hash), /^#\/start/);
    await phone("connect");
    await pc.waitForSelector(".remote-qr svg");
    assert.deepEqual(writes, ["remote", "remote_cloud", "pair"]);
    // The app can ask without a code while registration is open (tools/remote_approve.py).
    await pc.locator(".remote-approve-hint").waitFor();
    expire = true;
    await stage("expired");
    assert.equal(await pc.locator(".pair-code").count(), 0);
    expire = false;
    await phone("connect");
    await stage("scan");
    await phone("later");
    await pc.waitForSelector("[data-start-page=complete]");
    await pc.waitForTimeout(250);
    assert.equal(writes.at(-1), "cancel_setup_pair");
    const before = reads;
    await pc.waitForTimeout(1700);
    assert.equal(reads, before);
    fail = true;
    await pc.click(".start-review [data-start-go=phone]");
    await stage("error");
    fail = false;
    await phone("retry");
    await stage("ready");
    // An invitation gives Cloud without a plan: nothing to subscribe to. Neither of them: the wish again.
    for (const [has, may, want] of [[false, true, "ready"], [false, false, "wish"], [true, undefined, "ready"]]) {
      plan = has;
      access = may;
      await phone("later");   // not a reload: that would drop the plan offered at the end
      await pc.click(".start-review [data-start-go=phone]");
      await stage(want);
    }
    await pc.setViewportSize({ width: 390, height: 844 });
    await pc.emulateMedia({ colorScheme: "dark" });
    await phone("connect");
    await pc.waitForSelector(".remote-qr svg");
    assert.ok(await pc.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await pc.locator(".remote-qr").evaluate(el => getComputedStyle(el).backgroundColor), "rgb(255, 255, 255)");
    const code = (await pc.innerText(".pair-code code")).replace(/\s/g, "");
    assert.match(code, /^\d{8}$/);
    assert.ok(await pc.evaluate(() => !JSON.stringify([localStorage, sessionStorage]).includes(startPhone.code)));
    const url = origin + "/pair?code=" + code;
    assert.ok(await pc.evaluate(url => {
      const qr = window.qrcode(0, "M");
      qr.addData(url); qr.make();
      const expected = document.createElement("div");
      expected.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
      return expected.innerHTML === document.querySelector(".remote-qr").innerHTML;
    }, url));
    const mobile = await context.newPage();
    await mobile.setViewportSize({ width: 390, height: 844 });
    mobile.on("pageerror", e => errors.push(e.message));
    mobile.setDefaultTimeout(10000);
    await mobile.goto(url);
    assert.equal(await mobile.inputValue("#code"), code);
    await mobile.evaluate(() => localStorage.setItem("m-tab", "chat"));
    await mobile.fill("[name=name]", "Test phone");
    await pc.emulateMedia({ reducedMotion: "no-preference" });
    await mobile.click("form button");
    await stage("success");
    assert.equal(await pc.locator(".remote-qr, .pair-code").count(), 0);
    await pc.waitForFunction(() => document.querySelector(".start-phone-check")?.getAnimations()
      .some(a => a.animationName === "start-phone-glow"));
    await pc.emulateMedia({ reducedMotion: "reduce" });
    // Only keyframe animations: changing the setting also starts a 0.01 ms scrollbar-color transition in Chromium
    assert.deepEqual(await pc.locator(".start-phone-check").evaluate(el => el.getAnimations().map(a => a.animationName).filter(Boolean)), []);
    await shot("phone-success");
    await mobile.waitForSelector("#m-view .m-hero");
    await mobile.getByText("Check the welcome page", { exact: false }).first().waitFor();
    assert.equal(await mobile.evaluate(() => location.hash), "");
    await phone("registered");
    await pc.waitForSelector("[data-start-accept]");
    assert.match(await pc.innerText(".start-review [data-start-go=phone]"), /登録済み/);
    await pc.reload();
    await pc.waitForSelector("[data-start-page=complete]");
    await pc.click(".start-review [data-start-go=phone]");
    await stage("existing");
    assert.equal(await pc.locator(".remote-qr").count(), 0);
    await phone("registered");
    await go("today");
    await pc.waitForSelector('#view[data-route="today"]');
    assert.deepEqual(errors, []);
    console.log("start-phone: ok");
  } catch (e) {
    console.error(errors, await pc.evaluate(() => [location.hash, document.querySelector(".start-phone")?.dataset.phoneStage]).catch(() => "closed"));
    throw e;
  } finally {
    await browser.close();
  }
})();
