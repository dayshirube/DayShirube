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
    assert.deepEqual(errors, []);
    console.log("ok settings-remote-qr");
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
