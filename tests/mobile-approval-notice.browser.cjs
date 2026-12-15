// Run with the same Playwright arguments as mobile-app-push.browser.cjs.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const launch = require("./browser-launch.cjs");
const origin = process.argv[4] || "http://127.0.0.1:8976";
const mobile = origin + "/m.html";
const key = "a".repeat(32);
const link = mobile + "#pc-approval=" + key;

// Drive the real worker click handler with test clients; no push provider needed.
async function tap(url, clients) {
  const handlers = {};
  const self = { registration: { scope: origin + "/" }, clients,
    addEventListener(name, fn) { handlers[name] = fn; } };
  vm.runInNewContext(fs.readFileSync(require.resolve("../app/sw.js"), "utf8"), { self, URL });
  let completion;
  handlers.notificationclick({ notification: { data: { url }, close() {} },
    waitUntil(promise) { completion = promise; } });
  await completion;
}

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(5500);
    const requests = [], errors = [];
    page.on("pageerror", e => errors.push(e.message));
    let closed = false, lose = false;
    await page.route("**/api/phone-ai", route => {
      const body = route.request().postDataJSON();
      requests.push(body);
      if (body.kind === "ai_result") {
        return route.fulfill({ json: body.notice === key ? {state: "done", title: "見積書の合計を確認して",
          text: "見積書を確認しました。\n合計は税込 132,000 円で、明細の合計と一致しています。"}
          : {state: "closed"} });
      }
      if (body.kind === "ai_notice_answer") {
        if (lose) return route.abort();
        return route.fulfill({ json: { state: body.allow ? "allowed" : "denied" } });
      }
      return route.fulfill({ json: closed ? { state: "closed" } : { state: "approval",
        approval: { name: "Bash", summary: "変更されたファイルを確認します。", text: "git status <img src=x>" } } });
    });
    const cold = { matchAll: async () => [], openWindow: url => page.goto(url) };
    await tap(link, cold);
    const modal = page.locator("dialog.m-notice[open]");
    const allow = modal.getByRole("button", { name: "許可", exact: true });
    await allow.waitFor();
    assert.equal(page.url(), mobile);
    assert.deepEqual(requests, [{ kind: "ai_notice", notice: key }]);
    assert.equal(await modal.locator("img").count(), 0);
    if (process.argv[5]) await page.screenshot({animations: "disabled", path: process.argv[5] + "-light.png"});
    await allow.click();
    await modal.getByText("許可しました").waitFor();
    assert.deepEqual(requests[1], { kind: "ai_notice_answer", notice: key, allow: true });
    await modal.getByText("閉じる").click();

    let focused = 0;
    const warm = { matchAll: async () => [{ url: mobile, focus() { focused++; },
      postMessage(data) { return page.evaluate(data => navigator.serviceWorker.dispatchEvent(
        new MessageEvent("message", { data })), data); } }] };
    await page.setViewportSize({width: 320, height: 568});
    await page.emulateMedia({ colorScheme: "dark" });
    await tap(link.replace(key, "b".repeat(32)), warm);
    const deny = modal.getByRole("button", { name: "拒否", exact: true });
    await deny.waitFor();
    assert.equal(focused, 1);
    assert.equal(requests.at(-1).notice, "b".repeat(32));
    if (process.argv[5]) await page.screenshot({animations: "disabled", path: process.argv[5] + "-dark.png"});
    await deny.click();
    await modal.getByText("拒否しました").waitFor();
    assert.equal(requests.at(-1).allow, false);

    lose = true;
    await page.evaluate(() => { location.hash = "pc-approval=" + "c".repeat(32); });
    await allow.click();
    await modal.getByRole("button", { name: "再試行" }).waitFor();
    closed = true;
    await modal.getByRole("button", { name: "再試行" }).click();
    await modal.getByText("この承認の受付は終了しました。").waitFor();
    assert.equal(requests.at(-1).kind, "ai_notice");
    assert.equal(requests.filter(x => x.kind === "ai_notice_answer").length, 3);
    assert.equal(await allow.count(), 0);
    await modal.getByText("閉じる").click();
    await tap(mobile + "#tasks", warm);
    assert.equal(focused, 2);
    assert.equal(await modal.count(), 0);
    const before = requests.length;
    const result = link.replace("pc-approval", "pc-result");
    await tap(result, warm);
    await modal.getByText("作業が完了しました。").waitFor();
    assert.equal(await modal.locator("img").count(), 0);
    assert.equal(await modal.getByRole("button").count(), 1);
    assert.match(await modal.innerText(), /見積書/);
    await tap(result.replace(key, "d".repeat(32)), warm);
    await modal.getByText(/この結果は開けません/).waitFor();
    assert.doesNotMatch(await modal.innerText(), /見積書/);
    await tap(result, cold);
    await modal.getByText(/明細の合計/).waitFor();
    await modal.getByText("見積書の合計を確認して").waitFor();
    assert.equal(page.url(), mobile);
    assert.deepEqual(requests.slice(before).map(x => x.kind), ["ai_result", "ai_result", "ai_result"]);
    if (process.argv[5]) await page.screenshot({animations: "disabled", path: process.argv[5] + "-result.png"});
    assert.deepEqual(errors, []);
    console.log("PASS read-only results, cold and warm notification taps, allow/deny, lost reply, stale link, ordinary notification");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
