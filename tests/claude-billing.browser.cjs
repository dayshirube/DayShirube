const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async () => {
  const browser = await launch();
  const shots = process.argv[5];
  const day = (at) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
  const now = new Date(), today = day(now);
  const plan = { billing: "subscription", at: now.toISOString(), login: { state: "in", expires: new Date(Date.now() + 30 * 86400e3).toISOString() },
    unifiedWindows: { five_hour: { utilization: 0.01, status: "allowed", resetsAt: Date.now() / 1000 + 9000, at: now.toISOString() } } };
  const switched = { billing: "api", payg_since: "2026-01-05T08:48:00", payg_cost: 0, at: now.toISOString() };
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1280, height: 860 } });
    page.setDefaultTimeout(10000);
    const errors = [], posts = [];
    page.on("pageerror", (e) => errors.push(e.message));
    let limits = plan, kind = "claude-login", stop = false;
    await page.route("**/api/notify-history", (r) => r.fulfill({ json: { unread: 1, through: 1, items: [
      { kind, id: kind, title: "Claude Code", link: "claude", created: Date.now() / 1000, seen: 0 }] } }));
    await page.route("**/api/agent-setup", (r) => { posts.push("open-login"); return r.fulfill({ json: { ok: true } }); });
    await page.route("**/api/claude", (r) => r.fulfill({ json: { agent: "claude", sessions: [], home: "~/.claude", limits,
      tabs: [{ id: "claude", label: "Claude Code", ok: true }] } }));
    await page.route("**/api/chat", async (r) => {
      const body = r.request().method() === "GET" ? null : r.request().postDataJSON();
      if (body) {
        posts.push(body.action || "send");
        if (body.action === "claude-payg-ok") { stop = false; limits = { ...limits, payg_ok: limits.payg_since }; }
        if (body.action === "claude-login") limits = plan;
        if (body.action) return r.fulfill({ json: { limits } });
        return stop ? r.fulfill({ status: 400, json: { error: "送信を止めました", code: "claude-payg" } }) : r.fulfill({ status: 400, json: { error: "テストはここまで" } });
      }
      const data = await (await r.fetch()).json();
      data.limits = limits; data.cli = true;
      for (const a of data.agents) if (a.id === "claude") a.ok = true;
      await r.fulfill({ json: data });
    });
    const show = (next) => page.evaluate((value) => { setClaudeLimits(value); chatPaintLimits(); }, limits = next);
    const banner = page.locator("[data-claude-billing] .notice").first();
    const foot = page.locator(".chat-side-foot"), input = page.locator(".chat-box textarea").first(), dialog = page.locator("dialog.secret-ask");

    // A lost sign-in is told on whatever screen opens first.
    await page.goto(process.argv[4] + "/#/settings");
    await page.locator("#toast.warn").filter({ hasText: "Claude のログインを確認してください" }).waitFor();
    await page.evaluate(() => { toastHide(); location.hash = "#/chat"; });
    await foot.waitFor();
    await page.evaluate(() => { CH.panes[0].agent = "claude"; render(false); });
    assert.equal(await banner.count(), 0);
    await show({ ...plan, login: { state: "out" } });
    assert.match(await banner.innerText(), /ログインが切れています/);
    await show({ ...plan, login: { state: "in", expires: new Date(Date.now() + 86400e3).toISOString() } });
    assert.match(await banner.innerText(), /まもなく切れます/);
    await banner.locator("[data-claude-login-later]").click();
    await banner.waitFor({ state: "detached" });

    // Switched to pay as you go: the send stops, and nothing is lost by going back.
    await show(switched);
    stop = true;
    await input.fill("これを調べて");
    await input.press("Enter");
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /従量課金になります[\s\S]*まだ送っていません/);
    if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: shots + "/ask.png" }); }
    await dialog.locator('[value="cancel"]').click();
    await page.waitForFunction(() => document.querySelector(".chat-box textarea")?.value === "これを調べて");
    assert.deepEqual(posts.filter((x) => x !== "read-chat"), ["send"]);
    await input.press("Enter");
    await dialog.locator('[value="send"]').click();
    await page.getByText("テストはここまで").first().waitFor();
    assert.deepEqual(posts.slice(1), ["send", "claude-payg-ok", "send"]);
    await show(limits);
    assert.equal(await banner.count(), 0);

    // The price by day, for people who always pay by usage too.
    await show({ billing: "api", at: now.toISOString(), payg_days: { "2020-01-01": 99, [today]: 1.234 } });
    assert.equal(await banner.count(), 0);
    assert.match(await foot.innerText(), /代金（目安）[\s\S]*今日 \$1\.23 · 今月 \$1\.23/);
    if (shots) await page.screenshot({ path: shots + "/side.png" });
    await page.evaluate(() => { CL.agent = "claude"; location.hash = "#/claude?tab=usage"; });
    const panel = page.locator("[data-claude-cost]");
    await panel.waitFor();
    assert.match(await panel.innerText(), /今日 \$1\.23[\s\S]*Claude Console/);
    if (shots) await page.screenshot({ path: shots + "/agents.png" });

    // Signing in brings the plan back without a reload.
    await page.evaluate(() => { location.hash = "#/chat"; });
    await foot.waitFor();
    await show(switched);
    await banner.locator("[data-claude-relogin]").click();
    await banner.waitFor({ state: "detached" });
    await page.waitForFunction(() => /5時間/.test(document.querySelector(".chat-side-foot").innerText));
    assert.ok(posts.includes("open-login") && posts.includes("claude-login"));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
