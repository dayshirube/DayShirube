// Keep the reading position through data pulls and other conversations finishing.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const sessions = ["reading", "other"].map(id => ({ id, title: id, cwd: "/example", agent: "claude" }));
    const history = Array.from({ length: 60 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: "Message " + i }));
    await page.route(u => u.pathname === "/api/chat", r => r.fulfill({ json: { sessions, history, running: [], cli: true } }));
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat?session=reading");
    const log = page.locator(".chat-log");
    await log.getByText("Message 59").waitFor();
    await page.waitForFunction(() => CH.restored && !DOCS.loading);
    const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const data = await page.evaluate(() => D);
    await page.route(u => u.pathname === "/api/data", r => r.fulfill({ json: { data } }));
    const appendReply = async () => {
      await page.evaluate(() => {
        CH.panes[0].msgs.push({ role: "assistant", text: "More text\n\n".repeat(12) });
        chatPaintLog(0);
      });
      await settle();
    };
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(() => {
        const pane = CH.panes[0];
        CH.runs.here = { job: "here", sid: pane.cur, msgs: pane.msgs, started: Date.now() };
        CH.unread.delete("other");
        CH.runs.other = { job: "other", sid: "other", msgs: [] };
        render(false);
        chatScroll(0);
      });
      await settle();
      await log.hover({ position: { x: 70, y: 80 } });
      await page.mouse.wheel(0, -640);
      await page.waitForFunction(() => !chatPinned("0"));
      await settle();
      await page.locator(".chat-input").fill("Unsent draft " + width);
      for (const trigger of ["other", "pull"]) {
        const before = await log.evaluate(el => {
          window.readingRow = [...el.children].find(x => x.getBoundingClientRect().bottom > el.getBoundingClientRect().top);
          return el.scrollTop;
        });
        if (trigger === "pull") data.daily = { ...data.daily, revision: width };
        await page.evaluate(trigger => {
          CH.runs.here.started -= 5000;
          chatStatusPaint();
          if (trigger === "other") chatApply(CH.runs.other, { done: true, events: [{ k: "done", ok: true }] });
          else {
            toastHide();
            window.dispatchEvent(new Event("focus"));
          }
        }, trigger);
        if (trigger === "pull") {
          await page.waitForFunction(w => D.daily?.revision === w, width);
          assert.equal(await page.locator("#toast.show").count(), 0, width + " background refresh interrupted chat");
        } else {
          await page.locator(".chat-side .chat-new").first().waitFor();
        }
        await settle();
        assert.equal(await log.evaluate(el => el.scrollTop), before, width + " " + trigger);
        assert.ok(await page.evaluate(() => window.readingRow.isConnected), width + " replaced row on " + trigger);
        assert.equal(await page.locator(".chat-input").inputValue(), "Unsent draft " + width);
      }
      if (process.argv[5]) await page.screenshot({ path: process.argv[5] + "-" + width + ".png" });
      // Reading just above the bottom must survive both a refresh and new text.
      await page.evaluate(() => chatScroll(0));
      await settle();
      await page.mouse.wheel(0, -64);
      await page.waitForFunction(() => {
        const el = document.querySelector(".chat-log");
        return el.scrollHeight - el.clientHeight - el.scrollTop > 40;
      });
      await settle();
      const before = await log.evaluate(el => el.scrollTop);
      await page.evaluate(() => {
        CH.runs.here.started -= 5000;
        apply(D, false, { ifChanged: true });
      });
      await appendReply();
      assert.equal(await log.evaluate(el => el.scrollTop), before, width + " near bottom");
      // Returning to the bottom resumes following long replies.
      await page.mouse.wheel(0, 2000);
      await page.waitForFunction(() => chatPinned("0"));
      await appendReply();
      assert.ok(await log.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop < 2));
      console.log(width + "px: reading position, draft, unread badge and bottom follow passed");
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
