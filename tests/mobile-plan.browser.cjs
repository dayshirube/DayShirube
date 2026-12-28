// node tests/mobile-plan.browser.cjs <playwright-core> <headless shell or -> [origin]
// Empty workdays must offer a usable next step. Opening an afternoon draft never sends it.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true,
      timezoneId: "Asia/Tokyo", locale: "ja-JP", reducedMotion: "reduce" });
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    const errors = [], sent = [];
    page.on("pageerror", e => errors.push(e.message));
    let available = true, language = "ja", daily = {};
    await page.route("**/api/data", r => r.fulfill({ json: { data: { projects: [], daily, ui: { language } } } }));
    await page.route("**/api/chat", r => {
      if (r.request().method() === "POST") sent.push(r.request().postDataJSON());
      return r.fulfill({ json: { agents: [{ id: "codex", label: "Codex", ok: available }], sessions: [], running: [] } });
    });
    await page.addInitScript(() => localStorage.setItem("m-tab", "today"));
    const open = async (time, day = "2026-12-28") => {
      await page.clock.setFixedTime(new Date(day + "T" + time + ":00+09:00"));
      await page.goto(origin + "/m.html");
      await page.waitForFunction(() => M.freshD);
    };
    const morning = page.locator('[data-day-skill="morning"]'), rest = page.locator("[data-plan-rest]");
    const hero = page.locator(".m-hero");
    await open("12:59");
    await morning.waitFor();
    assert.match(await hero.innerText(), /「朝の確認」で/);
    assert.equal(await rest.count(), 0);

    await page.clock.setFixedTime(new Date("2026-12-28T13:00:00+09:00"));
    await page.evaluate(() => render());
    await rest.waitFor();
    assert.doesNotMatch(await hero.innerText(), /朝の確認/);
    await rest.tap();
    const input = page.locator("#m-chat-in");
    assert.match(await input.inputValue(), /^今から終業まで.*計画案/);
    await page.waitForFunction(() => document.querySelector("#m-chat-in")?.clientHeight > 44);
    await input.fill("Keep my draft");
    await page.locator('.m-tabs [data-tab="today"]').tap();
    await rest.tap();
    await page.locator("#m-toast button").tap();
    assert.equal(await input.inputValue(), "Keep my draft");

    await open("15:00", "2027-01-02");
    assert.match(await hero.innerText(), /休日/);
    assert.doesNotMatch(await hero.innerText(), /朝の確認|今日の残りを計画する/);
    available = false;
    for (const time of ["09:00", "15:00"]) {
      await open(time);
      await hero.getByText("使える AI がありません").waitFor();
      assert.doesNotMatch(await hero.innerText(), /朝の確認|今日の残りを計画する/);
    }
    available = true;
    language = "en";
    await open("15:00");
    assert.equal(await rest.innerText(), "Plan the rest of today");
    await rest.tap();
    assert.match(await input.inputValue(), /end of my workday/);
    daily = { "2026-12-28": { blocks: [{ start: "14:30", end: "15:30", title: "Review" }] } };
    await open("15:00");
    assert.match(await hero.innerText(), /Review/);
    assert.equal(await rest.count(), 0);
    assert.deepEqual(sent, []);
    assert.deepEqual(errors, []);
    console.log("Passed empty-day actions, availability and unsent drafts.");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
