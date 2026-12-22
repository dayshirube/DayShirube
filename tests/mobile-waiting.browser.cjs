// Phone: "Waiting on you" on Today, and notifications that open a chat.
// Run: node tests/mobile-waiting.browser.cjs <playwright-core> - http://127.0.0.1:8976 [screenshot prefix]
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const launch = require("./browser-launch.cjs");
const origin = process.argv[4] || "http://127.0.0.1:8976";
const mobile = origin + "/m.html";
const shot = process.argv[5] || process.env.DAYSHIRUBE_TEST_SHOT;
const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222";

// Drive the real worker with test clients; no push provider needed.
async function worker(name, event, clients, { items = [], ua = "Android" } = {}) {
  const handlers = {}, shown = [];
  const self = { navigator: { userAgent: ua }, clients, addEventListener(n, fn) { handlers[n] = fn; },
    registration: { scope: origin + "/", showNotification: async (title, o) => shown.push([title, o.data.url]) } };
  vm.runInNewContext(fs.readFileSync(require.resolve("../app/sw.js"), "utf8"),
    { self, URL, fetch: async () => ({ ok: true, json: async () => ({ items }) }) });
  let work;
  handlers[name]({ ...event, waitUntil(p) { work = p; } });
  await work;
  return shown;
}

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(8000);
    const errors = [], reads = [], answers = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const now = Math.floor(Date.now() / 1000);
    let items = [
      { kind: "approval", session: A, title: "見積書を直す <img src=x>", at: now },
      { kind: "failed", session: "s3", title: "資料の取り込み", at: now - 600 },
      { kind: "done", session: B, title: "会議メモの整理", at: now - 1200 },
    ];
    await page.route("**/api/chat-waiting", (route) => {
      const body = route.request().method() === "POST" && route.request().postDataJSON();
      if (body) { reads.push(body.sessions); items = items.filter((x) => x.kind === "approval" || !body.sessions.includes(x.session)); }
      return route.fulfill({ json: { items } });
    });
    await page.route(/\/api\/chat(\?|$)/, (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() === "POST") {
        answers.push(route.request().postDataJSON());
        items = items.filter((x) => x.kind !== "approval");
        return route.fulfill({ json: { ok: true } });
      }
      if (url.searchParams.get("job")) {
        const since = +url.searchParams.get("since");
        const events = [{ k: "approve", id: "r1", name: "Bash", summary: "変更を確認します。", text: "git status" }];
        if (answers.length) events.push({ k: "approved", id: "r1", allow: true });
        return route.fulfill({ json: { events: events.slice(since), next: events.length, done: false, session: A } });
      }
      if (url.searchParams.get("session")) {
        return route.fulfill({ json: { history: [{ role: "user", text: "お願いします" }, { role: "assistant", text: "整理が終わりました" }] } });
      }
      return route.fulfill({ json: { agents: [{ id: "claude", label: "Claude Code", ok: true }],
        sessions: [{ id: A, title: "A", agent: "claude" }, { id: B, title: "B", agent: "claude" }],
        running: [{ job: "j1", session: A, agent: "claude", started: new Date().toISOString() }] } });
    });

    await page.goto(mobile);
    const panel = page.locator(".m-wait");
    await panel.waitFor();
    assert.equal(await panel.locator(".m-wait-row").count(), 3);
    assert.equal(await panel.locator("img").count(), 0);
    assert.match(await panel.locator(".m-wait-row").first().innerText(), /許可待ち/);
    // Directly under the day card, before the focus list
    assert.ok(await page.evaluate(() => document.querySelector(".m-hero").nextElementSibling.classList.contains("m-wait")));
    if (shot) await page.screenshot({ animations: "disabled", path: shot + "-light.png" });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: 320, height: 640 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (shot) await page.screenshot({ animations: "disabled", path: shot + "-dark.png" });

    // An approval opens its chat with a card that can be answered
    await panel.locator(".m-wait-row.approval").click();
    await page.locator(".m-approve.open [data-m-approve='1']").click();
    await page.getByText("許可しました").waitFor();
    assert.deepEqual(answers, [{ action: "approve", job: "j1", id: "r1", allow: true }]);

    // Reading a finished chat takes it off the list
    await page.evaluate(() => mSwitchTab("today"));
    await panel.locator(`[data-wait-open="${B}"]`).click();
    await page.getByText("整理が終わりました").waitFor();
    await page.waitForFunction(() => !mWait.items.some((x) => x.kind === "done"));
    assert.ok(reads.flat().includes(B));
    await page.evaluate(() => mSwitchTab("today"));
    await page.locator("[data-wait-read]").click();
    await panel.waitFor({ state: "detached" });

    // A tapped notification: cold start, then with the screen already open
    items = [{ kind: "done", session: B, title: "会議メモの整理", at: now }];
    const url = mobile + "#pc-chat=" + B;
    await worker("notificationclick", { notification: { data: { url }, close() {} } }, { matchAll: async () => [], openWindow: (u) => page.goto("about:blank").then(() => page.goto(u)) });
    await page.getByText("整理が終わりました").waitFor();
    assert.equal(page.url(), mobile);
    await page.evaluate(() => mSwitchTab("tasks"));
    const post = (data) => page.evaluate((data) => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data })), data);
    const warm = { matchAll: async () => [{ url: mobile, visibilityState: "visible", focus() {}, postMessage: post }], openWindow() { throw Error("opened twice"); } };
    await worker("notificationclick", { notification: { data: { url }, close() {} } }, warm);
    await page.getByText("整理が終わりました").waitFor();

    // A push while the screen is open is a line in the page, except on iOS
    await page.evaluate(() => mSwitchTab("tasks"));
    const news = [{ title: "PC の AI が承認を待っています", body: "", tag: "t", url: "m.html#pc-chat=" + A }];
    assert.deepEqual(await worker("push", {}, warm, { items: news }), []);
    await page.locator("#m-toast.show").getByText("承認を待っています").waitFor();
    assert.equal((await worker("push", {}, warm, { items: news, ua: "iPhone" })).length, 1);
    assert.equal((await worker("push", {}, { matchAll: async () => [] }, { items: news })).length, 1);
    assert.deepEqual(errors, []);
    console.log("ok mobile-waiting");
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
