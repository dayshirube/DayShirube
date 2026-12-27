// node tests/settings-remote-qr.browser.cjs <playwright-core> <chromium> <test server URL>
// Settings → Mobile: "Add device" shows a QR code of <Cloud URL>/pair?code=… when the PC is connected through Cloud,
// and only the typed code otherwise.
const assert = require("node:assert/strict");
const launchChromium = require("./browser-launch.cjs");

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, colorScheme: "dark" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const base = { remote: true, remote_cloud: true, cloud_ready: true, cloud_connected: true,
      cloud_url: "https://cloud.example/", devices: [], pair_expires: null };
    let remote = { ...base };
    let account = { linked: true, plan: { cloud: true } };
    await page.route("**/api/account", r => r.fulfill({ json: r.request().method() === "GET" ? account : { account } }));
    await page.route("**/api/remote", r => {
      if (r.request().method() === "GET") return r.fulfill({ json: remote });
      assert.equal(r.request().postDataJSON().action, "pair");
      remote = { ...remote, pair_expires: Date.now() / 1000 + 600 };
      return r.fulfill({ json: { code: "12345678", remote } });
    });
    await page.goto(process.argv[4] + "/#/settings?tab=remote");
    await page.getByRole("button", { name: "端末を追加" }).click();
    const qr = page.getByRole("img", { name: "登録用の QR コード" });
    await qr.locator("svg").waitFor();
    // The drawn QR must encode the pair URL (compare with the library's own output for the expected URL)
    const same = await page.evaluate(() => {
      const q = window.qrcode(0, "M"); q.addData("https://cloud.example/pair?code=12345678"); q.make();
      const expected = document.createElement("div"); expected.innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
      return document.querySelector(".remote-qr").innerHTML === expected.innerHTML;
    });
    assert.ok(same, "QR code does not encode the pair URL");
    assert.equal(await qr.evaluate(el => getComputedStyle(el).backgroundColor), "rgb(255, 255, 255)");   // scannable in dark mode
    await page.locator(".remote-pair").getByText("スマホのカメラで QR コードを読み取ってください", { exact: false }).waitFor();
    await page.locator(".remote-pair").screenshot({ path: (process.env.TMPDIR || "/tmp") + "/remote-qr.png" });

    // Without Cloud there is no URL the phone could open, so only the code is shown
    remote = { ...base, remote_cloud: false, cloud_connected: false };
    await page.reload();
    await page.getByRole("button", { name: "端末を追加" }).click();
    await page.locator(".remote-code .pair-code").waitFor();
    assert.equal(await page.locator(".remote-qr").count(), 0);
    remote = { ...base, cloud_connected: false, cloud_key_rejected: true };
    await page.reload();
    await page.getByRole("link", { name: "アカウントを開く" }).click();
    await page.locator('[data-set-main="account"]').waitFor();
    remote = { ...base, remote_cloud: false, cloud_connected: false };
    const toggle = page.locator('[data-remote-pref="remote_cloud"]');
    for (const plan of ["free", "ai"]) {
      account = { linked: true, plan: { plan, cloud: false }, cloud_access: false };
      await page.goto(process.argv[4] + "/#/settings?tab=remote");
      await page.reload();
      const compare = page.getByRole("link", { name: "プランを比較" });
      await compare.waitFor();
      assert.equal(await toggle.count(), 0);
      assert.equal(await page.locator(".cloud-phone").count(), 0);
      await compare.click();
      await page.locator('[data-set-main="account"] > .acct-catalog:first-child').waitFor();
    }
    account.cloud_access = true;
    await page.goto(process.argv[4] + "/#/settings?tab=remote");
    await page.reload();
    await toggle.waitFor();
    assert.ok(await toggle.isEnabled());
    delete account.cloud_access;
    await page.reload();
    await page.locator("[data-cloud-invite] summary").waitFor();
    assert.equal(await toggle.isVisible(), false);
    await page.locator("[data-cloud-invite] summary").click();
    await toggle.waitFor();
    account = { linked: true, plan: null };
    remote.remote_cloud = true;
    await page.reload();
    await page.getByText("プランを確認できません").waitFor();
    assert.equal(await toggle.count(), 0);
    assert.ok(await page.locator("[data-cloud-stop]").isVisible());
    account = { linked: true, plan: { cloud: true }, cloud_access: true };
    await page.getByRole("button", { name: "再試行" }).click();
    await toggle.waitFor();
    assert.ok(await toggle.isChecked());
    assert.deepEqual(errors, []);
    console.log("ok settings-remote-qr");
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
