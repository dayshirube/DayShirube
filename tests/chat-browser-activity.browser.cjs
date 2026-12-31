// Usage: node tests/chat-browser-activity.browser.cjs <playwright-core> [-] [url] [pc|mobile]
const assert = require("node:assert/strict");
const path = require("node:path");
const launchChromium = require("./browser-launch.cjs");

(async () => {
  const browser = await launchChromium();
  try {
    const mobile = process.argv[5] === "mobile";
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    const page = await browser.newPage({
      viewport: mobile ? { width: 360, height: 780 } : { width: 1280, height: 800 },
      isMobile: mobile, hasTouch: mobile, reducedMotion: "reduce",
    });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const sid = "browser-fixture", job = "job-browser";
    const tool = { name: "cua_repl.js", text: "" };
    const savedTitle = '公開ページの「お問い合わせ」を確認';
    const liveTitle = 'フォームの <確認> 画面を表示';
    const notice = title => `::browser-complete{title=${JSON.stringify(title)}}`;
    const history = [
      { role: "user", text: "公開ページを確認して" },
      { role: "tool", ...tool }, { role: "tool", ...tool },
      { role: "assistant", text: notice(savedTitle) },
      { role: "assistant", text: "お問い合わせへのリンクがありました。" },
      { role: "user", text: "フォームの確認画面も見て" },
    ];
    const events = [{ k: "init", session: sid, agent: "codex" }, { k: "tool", ...tool }];
    let done = false;
    await page.addInitScript(id => {
      if (window !== top) return;
      localStorage.setItem("focus-chat-panes", JSON.stringify([{ cur: id, agent: "codex" }]));
      localStorage.setItem("m-tab", "chat");
      localStorage.setItem("m-chat", JSON.stringify({ sid: id, agent: "codex" }));
    }, sid);
    await page.route(url => url.pathname === "/api/chat", route => {
      const query = new URL(route.request().url()).searchParams;
      if (query.has("job"))
        return route.fulfill({ json: { events: events.slice(+query.get("since")), next: events.length, done, session: sid } });
      return route.fulfill({ json: query.has("session") ? { history } : {
        sessions: [{ id: sid, cwd: "/tmp", title: "公開ページの確認", agent: "codex" }],
        running: done ? [] : [{ job, session: sid, started: new Date().toISOString(), agent: "codex" }],
        agents: [{ id: "codex", label: "Codex", ok: true, models: [["", "既定"]], modes: [["safe", "許可"]] }],
        cli: true,
      } });
    });
    await page.route(url => url.pathname === "/api/chat/stream",
      route => route.fulfill({ contentType: "text/event-stream", body: "" }));
    await page.goto(origin + (mobile ? "/m.html" : "/#/chat"), { waitUntil: "commit" });
    const log = page.locator(mobile ? "#m-chat-log" : ".chat-log").first();
    const groups = log.locator(".chat-browser-activity");
    const saved = groups.nth(0), live = groups.nth(1);
    const visibleText = el => el.innerText();
    await live.getByText("ブラウザーで操作中").waitFor().catch(async error => {
      console.error("Chat log:", await log.allTextContents(), "Page errors:", errors,
        "View:", await page.evaluate(() => [location.href, document.querySelector("#view")?.innerText.slice(0, 250)]));
      throw error;
    });
    assert.equal(await groups.count(), 2);
    assert.match(await visibleText(saved.locator("summary")), /ブラウザー操作\s*公開ページの/);
    assert.equal(await saved.locator("summary").getByText("cua_repl.js").count(), 0);
    assert.equal(await saved.evaluate(el => el.open), false);
    await saved.locator("summary").click();
    assert.match(await visibleText(saved), /cua_repl\.js\s*· 2 回/);
    await saved.locator("summary").click();
    assert.equal(await live.evaluate(el => el.open), false);

    events.push({ k: "tool", ...tool }, { k: "delta", id: "notice", text: '::browser-complete{title="フォーム' });
    await page.waitForFunction(isMobile =>
      (isMobile ? M.msgs : CH.panes[0].msgs).at(-1)?.text?.endsWith('"フォーム'), mobile);
    assert.equal(await live.evaluate(el => el.open), false);
    assert.doesNotMatch(await visibleText(log), /::browser-complete|cua_repl\.js/);
    assert.match(await visibleText(live.locator("summary")), /ブラウザーで操作中/);
    if (process.env.SHOT_DIR) await log.screenshot({ path: path.join(process.env.SHOT_DIR, `chat-browser-${mobile ? "mobile" : "pc"}-running.png`) });

    events.push({ k: "text", id: "notice", text: notice(liveTitle) },
      { k: "tool", name: "Bash", text: "ls" },
      { k: "text", id: "reply", text: "確認画面まで進みました。" }, { k: "done", ok: true });
    done = true;
    await log.locator(".chat-progress > summary").click();   // the finished reply folds its browser and tool rows together
    await live.getByText(liveTitle, { exact: true }).waitFor();
    await log.getByText("確認画面まで進みました。").waitFor();
    assert.equal(await groups.count(), 2);
    assert.equal(await live.evaluate(el => el.open), false);
    assert.doesNotMatch(await visibleText(log), /::browser-complete|cua_repl\.js/);
    assert.equal(await log.locator("details:not(.chat-browser-activity) > summary", { hasText: "ターミナル" }).count(), 1);
    assert.ok(await live.locator("summary").evaluate(el => el.getBoundingClientRect().right <= innerWidth));
    if (process.env.SHOT_DIR) await log.screenshot({ path: path.join(process.env.SHOT_DIR, `chat-browser-${mobile ? "mobile" : "pc"}.png`) });
    await live.locator("summary").click();
    assert.match(await visibleText(live), /cua_repl\.js\s*· 2 回/);
    assert.deepEqual(errors, []);
    console.log(`chat-browser-activity ${mobile ? "mobile" : "pc"}: ok`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
