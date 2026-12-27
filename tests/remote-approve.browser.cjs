// node tests/remote-approve.browser.cjs <playwright-core> <chromium> <test server URL> [screenshot folder]
// Settings → Mobile: after "Add device", a phone that asked from the DayShirube app (through Cloud) shows up as a
// request with its check number; Allow registers it. The phone side is covered by tests/test_remote_approve.py.
const assert = require("node:assert/strict");
const launchChromium = require("./browser-launch.cjs");

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(9000);
    const errors = [], posts = [];
    page.on("pageerror", error => errors.push(error.message));
    let remote = { remote: true, remote_cloud: true, cloud_ready: true, cloud_connected: true,
      cloud_url: "https://cloud.example/", devices: [], pair_expires: null, approve: null };
    const account = { linked: true, plan: { cloud: true } };
    await page.route("**/api/account", r => r.fulfill({ json: account }));
    await page.route("**/api/remote", r => {
      if (r.request().method() === "GET") return r.fulfill({ json: remote });
      const body = r.request().postDataJSON();
      posts.push(body);
      if (body.action === "pair") {
        remote = { ...remote, pair_expires: Date.now() / 1000 + 600, approve: { expires: Date.now() / 1000 + 600, requests: [] } };
        return r.fulfill({ json: { code: "12345678", remote } });
      }
      if (body.action === "approve") {
        remote = { ...remote, approve: { ...remote.approve, requests: [] } };
        return r.fulfill({ json: { remote } });
      }
      return r.fulfill({ status: 400, json: { error: "unexpected" } });
    });
    await page.goto(process.argv[4] + "/#/settings?tab=remote");
    await page.getByRole("button", { name: "端末を追加" }).click();
    // Waiting: the code and QR stay, with how to skip them in the app.
    await page.locator(".remote-approve-hint").getByText("番号なしで申請できます", { exact: false }).waitFor();
    await page.locator(".remote-qr svg").waitFor();
    // A phone asks: the request appears by itself (Settings checks every 2 seconds while registration is open).
    remote = { ...remote, approve: { ...remote.approve, requests: [{ id: "r1", name: "iPhone", number: 7, created: Date.now() / 1000 }] } };
    const card = page.locator('[data-remote-ask="r1"]');
    await card.waitFor({ timeout: 6000 });
    assert.equal(await card.locator(".remote-ask-num").innerText(), "07");
    assert.match(await card.innerText(), /iPhone から登録の申請/);
    if (process.argv[5]) await page.locator(".remote-approve").screenshot({ path: process.argv[5] + "/remote-approve.png" });
    await card.getByRole("button", { name: "許可" }).click();
    await page.getByText("許可しました", { exact: false }).waitFor();
    assert.deepEqual(posts.map(p => p.action), ["pair", "approve"]);
    assert.equal(posts[1].id, "r1");
    await card.waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    console.log("remote-approve: ok");
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
