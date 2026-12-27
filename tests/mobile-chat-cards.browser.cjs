// Usage: node tests/mobile-chat-cards.browser.cjs <playwright-core module> [chromium executable or -] [url] [screenshot prefix]
// Phone: the cards the PC chat opens in a panel work inside the reply (js/mobile/chat-cards.js).
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const shot = process.argv[5] || process.env.DAYSHIRUBE_TEST_SHOT;
const fence = (kind, body) => "```" + kind + "\n" + (typeof body === "string" ? body : JSON.stringify(body)) + "\n```";
const day = "2026-12-14";

(async () => {
  const browser = await launch();
  try {
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(8000);
    const errors = [], chats = [], tasks = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      if (window !== top) return;
      localStorage.setItem("m-tab", "chat");
      localStorage.setItem("m-chat", JSON.stringify({ sid: "s1", agent: "claude" }));
    });
    const data = { ui: { language: "ja" }, profile: { work_hours: { start: "09:00", end: "17:30" } },
      projects: [{ id: "other", name: "別件", status: "doing", tasks: [] }, { id: "misc", name: "そのほか", status: "doing", tasks: [
        { id: "TEST-2", title: "Ａ社 12月分", status: "done", log: [{date:"2026-12-01",note:"[会議] 2026-12-01 定例｜完了"}] },
        { id: "TEST-1", title: "レビュー", status: "doing", due: "2026-12-15", log: [{ date: "2026-12-10", note: "公開日は一度白紙に戻す" }] }] }],
      capacity: { external: { at: Date.now() / 1000, first: day, stop: "2026-12-16", days: { "2026-12-15": [[825, 840]] } } },   // 13:45–14:00
      daily: { ...Object.fromEntries(["2026-12-15", "2026-12-16"].map((d) => [d, { blocks: [{ start: "13:00", end: "13:30", title: "🗓 打ち合わせ" }] }])),
        [day]: { blocks: [{ start: "13:00", end: "13:30", title: "🗓 打ち合わせ" }, { start: "13:30", end: "14:30", title: "🎯 提案書" }] } } };
    const reply = [
      fence("delegate", "to: codex\n表紙の画像を作って <img src=x>"),
      fence("taskreview", { items: [{ action: "add", project: "misc", title: "案内文を確認する", due: "2026-12-18", reason: "会議で依頼された" },
        { action: "due", id: "TEST-1", due: "2026-12-17", reason: "レビュー日が変わった", sourceMeeting: {date: "2026-12-01", name: "定例"} }, { action: "due", id: "NONE-9", due: "2026-12-17" },
        { action: "add", project: "misc", title: "Ａ社 12月分" },
        { action: "add", project: "misc", title: "A社12月分" },
        { action: "add", project: "misc", title: "Ａ社 1月分" },
        { action: "add", project: "misc", title: "棚卸", reason: "先月資料から今月分を転記" },
        { action: "add", project: "misc", title: "A社の12月分をチェック", possibleMatch: { id: "TEST-2", title: "Ａ社 12月分", why: "同じ対象 <b>12月</b>" } },
        { action: "add", project: "misc", title: "確認", possibleMatch: { id: "TEST-1", title: "以前の題名", why: "stale" } },
        { action: "add", project: "misc", title: "再確認", possibleMatch: null },
        ...["完了","再掲"].map(note => ({action:"meeting", id:"TEST-2",title:"Ａ社 12月分",meeting:{date:"2026-12-01",name:"定例",note}})),
        {action:"meeting", id:"TEST-2",title:"変更前",meeting:{date:"2026-12-02",name:"定例",note:"確認"}},
        {action:"status",id:"TEST-2",title:"Ａ社 12月分",from:"done",to:"doing",reason:"正式再開"},
        {action:"assignee",id:"TEST-2",title:"Ａ社 12月分",from:"",to:"森",reason:"新担当"}] }),
      fence("decisions", { items: [{ date: "2026-12-11", kind: "proposal", title: "月曜を再提案", source: "TEST-1", quote: "無い引用" },
        { date: "2026-12-10", kind: "withdrawn", title: "公開日を取り消し", source: "TEST-1", quote: "一度白紙に戻す" }] }),
      fence("dayplan", { date: day, start: "13:00", extra: 30 }),
      fence("map", { title: "旅程", points: [{ name: "東京駅", lat: 35.68, lng: 139.76 }] }),
      fence("guide", { title: "通知を入れる", screen: "settings", steps: [{ target: "#x", say: "［通知］を押す" }] }),
      fence("packrelease", { report: "a.json", sha256: "a".repeat(64) }),
      fence("taskreview", "{broken"),
      ...["2026-12-15", "2026-12-16"].map((date) => fence("dayplan", { date, start: "13:00", extra: 30 })),
    ].join("\n\n");
    const json = (body) => ({ json: body });
    await page.route("**/api/data", (r) => r.fulfill(json({ data })));
    await page.route("https://tile.openstreetmap.org/**", (r) => r.abort());
    let requests = [];
    await page.route(/\/api\/chat(\?|$)/, (r) => {
      const url = new URL(r.request().url());
      if (r.request().method() === "POST") {
        const body = r.request().postDataJSON(); chats.push(body);
        requests = [{ batch_id: body.request, message: body.targets[0].message, state: "queued" }];
        return r.fulfill(json({ requests }));
      }
      if (url.searchParams.get("bot_requests")) return r.fulfill(json({ sessions: { s1: requests } }));
      if (url.searchParams.get("session")) return r.fulfill(json({ history: [{ role: "user", text: "お願い" }, { role: "assistant", text: reply }] }));
      return r.fulfill(json({ agents: [{ id: "claude", label: "Claude Code", ok: true }, { id: "codex", label: "Codex", ok: true }],
        sessions: [{ id: "s1", title: "試験", agent: "claude", cwd: "/tmp/work" }], running: [] }));
    });
    await page.route("**/api/task", (r) => {
      const body = r.request().postDataJSON(); tasks.push(body);
      return r.fulfill(json({ result: { id: body.id || "MISC-7" }, data }));
    });

    await page.goto(origin + "/m.html");
    const card = (kind, n = 0) => page.locator(`m-chat-card[data-kind="${kind}"]`).nth(n);
    const shoot = async (kind, name) => { if (shot) await card(kind).screenshot({ animations: "disabled", path: `${shot}-${name}.png` }); };

    // Ask another AI: edited words are sent once, and the card stays sent after a reload
    const delegate = card("delegate");
    await delegate.getByText("Codex に頼む").waitFor();
    assert.equal(await delegate.locator("img").count(), 0);
    await shoot("delegate", "delegate");
    await delegate.getByRole("button", { name: "直してから頼む" }).click();
    await delegate.locator("textarea").fill("表紙の画像を2枚作って");
    await delegate.getByRole("button", { name: "依頼する" }).click();
    await delegate.getByRole("button", { name: "依頼しました" }).waitFor();
    assert.equal(chats.length, 1);
    assert.match(chats[0].request, /^[0-9a-f]{32}$/);
    assert.deepEqual(chats[0], { action: "delegate", session: "s1", request: chats[0].request, auto_resume: true,
      targets: [{ kind: "new-chat", id: "codex", message: "表紙の画像を2枚作って" }] });

    // Nothing is chosen or changed until the person does it
    assert.match(await card("taskreview").locator("[data-missing-meeting]").innerText(), /2026-12-01 定例/);
    const review = card("taskreview"), go = review.getByRole("button", { name: "選んだ変更を反映" });
    assert.ok(await go.isDisabled());
    assert.equal(tasks.length, 0);
    const boxes = review.locator("input[type=checkbox]");
    assert.ok(await boxes.nth(2).isDisabled());
    const hints = review.locator("[data-match]");
    assert.ok(await boxes.nth(3).isDisabled());
    assert.match(await hints.nth(1).textContent(), /登録済み.*TEST-2.*完了/);
    assert.match(await hints.nth(2).textContent(), /要確認.*TEST-2/);
    assert.ok(await boxes.nth(4).isEnabled());
    assert.equal(await hints.nth(3).textContent(), "新規候補");
    assert.match(await hints.nth(4).textContent(), /転記元/);
    const ai = hints.nth(5);
    assert.match(await ai.textContent(), /要確認.*AIの言い換え候補.*TEST-2.*完了.*同じ対象 <b>12月/);
    assert.equal(await ai.locator("b").count(), 0);
    for (const i of [6, 7]) assert.equal(await hints.nth(i).textContent(), "要確認 · AIの照合結果を確認できません");
    await review.locator("select").nth(5).selectOption("other");
    assert.equal(await ai.textContent(), "新規候補");
    await review.locator("select").nth(5).selectOption("misc");
    assert.ok(!await boxes.nth(7).isChecked());
    const project = review.locator("select").nth(1);
    await project.selectOption("other");
    await boxes.nth(3).check();
    await project.selectOption("misc");
    assert.ok(await boxes.nth(3).isDisabled());
    assert.ok(!await boxes.nth(3).isChecked());
    assert.ok(await go.isDisabled());
    assert.ok(await boxes.nth(10).isDisabled());
    assert.ok(await boxes.nth(12).isDisabled());
    assert.match(await review.locator("details").first().textContent(), /定例｜完了/);
    await boxes.nth(11).check();
    assert.match(await review.innerText(), /完了 → 進行中/);
    await boxes.nth(13).check();
    await boxes.nth(14).check();
    await boxes.nth(0).check(); await boxes.nth(1).check();
    await shoot("taskreview", "taskreview");
    await go.click();
    await review.locator(".done").nth(4).waitFor();   // the five are sent one after another
    await review.getByText("反映済み TEST-1").waitFor();
    assert.deepEqual(tasks.map(({ request_id, ...x }) => x), [
      { action: "add", project: "misc", title: "案内文を確認する", due: "2026-12-18", check_duplicate: true },
      { action: "update", id: "TEST-1", fields: { due: "2026-12-17" }, expected_due: "2026-12-15" },
      {action:"meeting", id:"TEST-2",title:"Ａ社 12月分",meeting:{date:"2026-12-01",name:"定例",note:"再掲"}},
      {action:"status",id:"TEST-2",title:"Ａ社 12月分",from:"done",to:"doing"},
      {action:"assignee",id:"TEST-2",title:"Ａ社 12月分",from:"",to:"森"}]);
    assert.ok(tasks.every((x) => /^[0-9a-f]{32}$/.test(x.request_id)));

    // Oldest first, and the quote is checked against the record
    const decisions = card("decisions").locator("details");
    await decisions.nth(0).locator("summary").click();
    await decisions.nth(0).locator("mark", { hasText: "一度白紙に戻す" }).waitFor();
    await decisions.nth(1).locator("summary").click();
    await decisions.nth(1).getByText("原文で引用を確認できません").waitFor();
    await shoot("decisions", "decisions");

    const plan = card("dayplan");
    await plan.getByText("13:30–14:30 → 14:00–15:00").waitFor();
    await plan.locator('[data-extra="60"]').click();
    await plan.getByText("13:30–14:30 → 14:30–15:30").waitFor();
    await shoot("dayplan", "dayplan");
    await plan.getByRole("button", { name: "この変更を下書きに入れる" }).click();
    assert.match(await page.locator("#m-chat-in").inputValue(), /提案書　13:30–14:30 → 14:30–15:30/);

    // Events of a connected calendar stay where they are, and nothing is tried for a day that was not read
    await card("dayplan", 1).getByText("固定予定と重なります · 外部予定").waitFor();
    await card("dayplan", 2).getByText("外部予定は未確認です").waitFor();
    assert.equal(await card("dayplan", 2).locator("[data-go]").count(), 0);

    await card("map").locator(".leaflet-container").waitFor();
    assert.equal(await card("map").locator(".cmap-list li").count(), 1);
    await card("guide").getByText("［通知］を押す").waitFor();
    await card("packrelease").getByText("PC でこの会話を開いて").waitFor();
    assert.equal(await card("taskreview", 1).locator("pre").textContent(), "{broken");

    await page.setViewportSize({ width: 320, height: 640 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.reload();
    await delegate.getByRole("button", { name: "依頼しました" }).waitFor();
    assert.ok(await boxes.nth(0).isDisabled());
    await page.emulateMedia({ colorScheme: "dark" });
    await shoot("taskreview", "dark");
    assert.equal(chats.length, 1);
    assert.deepEqual(errors, []);
    console.log("ok mobile-chat-cards");
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
