// node tests/pack-save-timeout.browser.cjs <playwright-core> <headless shell or ->
// Use the real dialog, frame SDK and broker. Only the store is a delayed test double.
const assert = require("node:assert/strict");
const path = require("node:path");
const launchChromium = require("./browser-launch.cjs");

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
    await page.clock.pauseAt(new Date("2026-01-01T00:00:01Z"));
    await page.route("**/*", route => {
      const file = new URL(route.request().url()).pathname;
      if (["/pack-sdk.js", "/pack-ui.js", "/js/core/pack-frame.js", "/js/core/loading.js", "/loading.css"].includes(file))
        return route.fulfill({ path: path.join(__dirname, "../app", file) });
      const body = file === "/" ? `<script src="/js/core/pack-frame.js"></script>
        <script>
          const calls = [];
          function api(path, body) {
            return new Promise((resolve, reject) => calls.push({ body, resolve, reject }));
          }
          listenPackBroker("iframe", id => ({id, enabled:true, permissions:["records"]}), packStoreBroker());
        </script>
        <iframe sandbox="allow-scripts" data-pack-frame="bookkeeping" src="/pack-frame/bookkeeping/index.html"></iframe>
        <iframe sandbox="allow-scripts" data-pack-frame="other" src="/pack-frame/other/index.html"></iframe>`
        : '<script src="/pack-sdk.js"></script><script src="/pack-ui.js"></script><body></body>';
      return route.fulfill({ contentType: "text/html; charset=utf-8", body });
    });
    await page.goto("http://localhost/");
    const book = page.frame({url:"**/pack-frame/bookkeeping/index.html"});
    const other = page.frame({url:"**/pack-frame/other/index.html"});
    await book.evaluate(() => {
      DSUI.dialog({ title: "Edit", fields: [{name:"memo", value:"Updated"}],
        onSave: value => DayShirube.call("store.set", {group:"journal", key:"2026-01", value})
      }).then(value => window.saved = value);
    });
    const submit = book.locator('[data-r="1"]');
    await submit.click();
    const waitCalls = n => page.waitForFunction(count => calls.length >= count, n, { polling: 10 });
    await waitCalls(1);
    await page.clock.fastForward(16000);
    assert.ok(await submit.isDisabled(), "The dialog must stay busy while the owner is authenticating");
    await page.clock.fastForward(79000);
    assert.ok(await submit.isDisabled(), "Allow 90 seconds for authentication plus time to save");
    await page.evaluate(() => calls[0].resolve({value:calls[0].body.value}));
    await book.locator(".ds-modal").waitFor({state:"detached"});
    assert.deepEqual(await book.evaluate(() => window.saved), {memo:"Updated"});
    assert.equal(await page.evaluate(() => calls.length), 1);

    // Keep normal requests short even while other writes are pending.
    await book.evaluate(() => {
      window.results = {};
      for (const [name, method, group] of [
        ["opening", "store.set", undefined], ["seal", "store.set", "seal"],
        ["read", "store.get", "journal"], ["otherGroup", "store.set", "preopening"]
      ]) DayShirube.call(method, {group}).catch(e => results[name] = e.message);
    });
    await other.evaluate(() => { DayShirube.call("store.set", {group:"journal"}).catch(e => window.error = e.message); });
    await waitCalls(6);
    await page.clock.fastForward(15000);
    assert.deepEqual(await book.evaluate(() => results), {read:"応答がありません", otherGroup:"応答がありません"});
    assert.equal(await other.evaluate(() => window.error), "応答がありません");
    await page.evaluate(() => calls.find(c => c.body.group === "seal").reject(new Error("Cancelled")));
    await book.waitForFunction(() => results.seal, null, { polling: 10 });
    assert.equal(await book.evaluate(() => results.seal), "Cancelled");
    await page.clock.fastForward(105000);
    assert.match(await book.evaluate(() => results.opening), /再度保存する前に、会計帳簿を開き直して/);
    assert.equal(await page.evaluate(() => calls.length), 6);
    assert.deepEqual(errors, []);
    console.log("pack-save-timeout: ok");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
