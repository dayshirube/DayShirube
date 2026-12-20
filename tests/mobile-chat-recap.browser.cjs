// Run against code-viewer-server.py with the standard Playwright arguments.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = [], asked = [];
    let release, answer = { text: "旅行の予約を変える相談です。宿は取り直しました。次は帰りの便を決めてください。" };
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem("m-tab", "chat");
      localStorage.setItem("m-chat", JSON.stringify({ sid: "s1", agent: "claude" }));
      window.said = []; window.cancelled = 0; window.voiceList = [{ name: "Local", lang: "ja-JP", localService: true, default: true }];
      window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
      Object.defineProperty(window, "speechSynthesis", { value: {
        getVoices: () => voiceList, cancel: () => { cancelled++; },
        speak: u => { if (u.text.trim()) { said.push(u.text); window.last = u; } },
      } });
    });
    const json = body => ({ contentType: "application/json", body: JSON.stringify(body) });
    const data = { ui: { language: "ja" }, projects: [] };
    await page.route("**/data.js", r => r.fulfill({ contentType: "text/javascript", body: "window.TASK_DATA = " + JSON.stringify(data) + ";" }));
    await page.route("**/api/data", r => r.fulfill(json({ data })));
    await page.route("**/api/status", r => r.fulfill(json({})));
    const history = [{ role: "user", text: "宿の予約を変えて" }, { role: "assistant", text: "調べます。" }];
    for (let i = 0; i < 12; i++) history.push({ role: "assistant", text: "宿を比べました。" });
    history.push({ role: "assistant", text: "取り直しました。" });
    await page.route("**/api/chat?**", r => r.fulfill(json({ history })));
    await page.route("**/api/chat", async r => {
      if (r.request().method() !== "POST") return r.fulfill(json({ agents: [{ id: "claude", label: "Claude", ok: true, models: [["", "モデル: 既定"]] }],
        sessions: [{ id: "s1", cwd: "/w", title: "旅行", agent: "claude" }, { id: "s2", cwd: "/w", title: "別の話", agent: "claude" }], running: [] }));
      asked.push(r.request().postDataJSON());
      await new Promise(resolve => { release = resolve; });
      return r.fulfill(json(answer));
    });
    const released = async () => { while (!release) await page.waitForTimeout(20); release(); release = null; };
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/m.html");
    const button = page.locator("[data-reply-act=recap]"), strip = page.locator(".m-recap"), speak = page.locator("[data-recap-speak]");
    await button.waitFor();
    assert.deepEqual([asked.length, await page.evaluate(() => said.length)], [0, 0]);
    await button.tap();
    await strip.waitFor();
    await released();
    await page.waitForFunction(() => said.length === 1);
    assert.deepEqual(asked[0].turns, [{ user: "宿の予約を変えて", reply: "取り直しました。" }]);
    assert.deepEqual([asked[0].action, asked[0].agent, asked[0].language], ["recap", "claude", "ja-JP"]);
    assert.ok((await strip.textContent()).includes(answer.text));
    // The whole summary is on screen above the message box.
    await page.waitForTimeout(400);
    const [bottom, bar] = await page.evaluate(() => [document.querySelector(".m-recap").getBoundingClientRect().bottom, document.querySelector(".m-chat-row").getBoundingClientRect().top]);
    assert.ok(bottom <= bar, `summary ends at ${bottom}, message box starts at ${bar}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    // Sentences follow one another, and a redraw does not cut the voice.
    await page.evaluate(() => last.onend());
    assert.deepEqual(await page.evaluate(() => said), ["旅行の予約を変える相談です。", "宿は取り直しました。"]);
    await page.evaluate(() => render());
    await page.waitForTimeout(200);
    assert.equal(await speak.getAttribute("aria-label"), "読み上げを停止");
    await speak.tap();
    assert.equal(await speak.getAttribute("aria-label"), "まとめを読み上げる");
    await page.evaluate(() => last.onend());
    assert.equal(await page.evaluate(() => said.length), 2);
    // Reading again and reopening use the same text.
    await speak.tap();
    await page.waitForFunction(() => said.length === 3);
    await page.locator("[data-recap-close]").tap();
    assert.equal(await strip.count(), 0);
    await button.tap();
    await page.waitForFunction(() => said.length === 4);
    assert.equal(asked.length, 1);
    // Another tab stops the voice; another chat also removes the summary.
    const before = await page.evaluate(() => cancelled);
    await page.evaluate(() => mSwitchTab("memo"));
    await page.waitForFunction(n => cancelled > n, before);
    await page.evaluate(() => mSwitchTab("chat"));
    await page.evaluate(() => openSession("s2"));
    await button.waitFor();
    assert.equal(await strip.count(), 0);
    // Without a voice on the phone only the text appears.
    await page.evaluate(() => { voiceList = []; });
    await button.tap();
    await released();
    await page.waitForFunction(() => document.querySelector(".m-recap span").textContent.startsWith("旅行"));
    await speak.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => said.length), 4);
    // A failure removes the strip and says so.
    await page.evaluate(() => openSession("s1").then(() => M.msgs.push({ role: "ai", text: "追記です。" }) && paintLog()));
    answer = { text: "" };
    await button.tap();
    await released();
    await strip.waitFor({ state: "detached" });
    assert.match(await page.locator("#m-toast").textContent(), /まとめを作れませんでした/);
    assert.deepEqual(errors, []);
    console.log("mobile chat recap ok");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
