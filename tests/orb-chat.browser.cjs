// Screen chat: drops create drafts, the launcher opens and folds, reminders stay actionable.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const origin = process.argv[4] || "http://127.0.0.1:8976";

async function drop(button, file) {
  await button.evaluate((el, file) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("text/plain", file ? "ignored file fallback" : "a < b\nsecond line");
    if (file) dataTransfer.items.add(new File(["demo"], "sample.txt", { type: "text/plain" }));
    const fire = type => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    if (fire("dragover") || !el.matches(".orb-drop")) throw Error("Missing drop highlight");
    if (fire("drop") || el.matches(".orb-drop")) throw Error("Drop not handled");
  }, file);
}

async function test(phone) {
  const browser = await launch();
  try {
    const page = await browser.newPage({viewport: phone ? {width:390,height:844} : {width:1280,height:800},
      locale:"ja-JP", hasTouch:phone, isMobile:phone, reducedMotion:"no-preference"});
    page.setDefaultTimeout(9000);
    const errors = [], sent = [], uploads = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem("m-tab","today");
      localStorage.setItem("focus-tour-off","1");
      window.flights = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function(frames, opts) {
        if (this.matches(".orb-morph")) flights.push({
          leaving: this.matches(".leaving"), from: frames[0].opacity,
          content: this.querySelector(".orb-leaving .chat-input")?.value,
          findable: !!this.querySelector("[id], [data-pane], [data-compact-chat]"),
        });
        return animate.call(this, frames, opts);
      };
    });
    await page.route("**/api/chat", route => {
      if (route.request().method() === "POST" && route.request().postDataJSON()?.message) sent.push("sent");
      return route.fulfill({json:{agents:[{id:"claude",label:"Claude",ok:true,images:true,models:[],modes:[]}],sessions:[],running:[],cli:true}});
    });
    await page.route("**/api/chat-file?**", route => {
      uploads.push(route.request().postData());
      return route.fulfill({json:{name:"sample.txt",path:"/w/sample.txt"}});
    });
    await page.route("**/api/chat-waiting", r => r.fulfill({json:{items:[],meeting_start:"23:59"}}));
    await page.goto(origin + (phone ? "/m.html" : "/#/today"));
    const btn = page.locator(phone ? "#m-screen-ai" : "#packAiBtn");
    const popup = page.locator(phone ? "#m-toast" : "#toast");
    const ta = page.locator(phone ? "#m-chat-in" : "#screenChat .chat-input");
    await btn.waitFor();
    if (phone) await page.evaluate(() => mWaitLoad());
    else await page.evaluate(() => {
      NOTIFY.win = {enabled:true, available:true};
      window.reminder = [{kind:"meeting",link:iso(new Date()),created:Date.now()/1000,title:"23:59 Example"}];
      orbMeetingNotice(reminder);
    });
    await page.locator(".orb-hint.show").waitFor();
    assert.match(await popup.innerText(), /23:59/);
    const b = await btn.boundingBox(), t = await popup.boundingBox();
    assert.ok(t.x >= 0 && t.y+t.height <= b.y, "The reminder leaves the launcher free " + JSON.stringify({phone, b, t}));
    if (phone) await page.evaluate(async () => {
      document.querySelector("#m-toast").className = "m-toast";
      await mWaitLoad();
    });
    else await page.evaluate(() => { toastHide(); orbMeetingNotice(reminder); });
    assert.equal(await popup.evaluate(el => el.classList.contains("show")), false);
    await page.evaluate(phone => {
      if (phone) finish({queue: []});
      else {
        const run = CH.runs.fixture = {job:"fixture", sid:"fixture", msgs:[], title:"Example", started:Date.now()};
        chatApply(run, {done:true, events:[{k:"done", ok:true}]});
      }
    }, phone);
    assert.equal(await popup.evaluate(el => el.matches(".show.orb-hint")),true);
    assert.match(await popup.innerText(), /返事が届きました/);
    assert.equal(await popup.getByRole("button", {name:"開く"}).count(),1);
    await page.evaluate(phone => {
      if (phone) document.querySelector("#m-toast").className = "m-toast";
      else toastHide();
    }, phone);
    if (!phone) {
      await btn.click();
      await ta.fill("draft");
      await page.keyboard.press("Escape");
      await btn.waitFor();
    }
    await drop(btn, false);
    await ta.waitFor();
    await page.waitForFunction(() => (document.querySelector("#m-chat-in, #screenChat .chat-input")?.value || "").endsWith("second line"));
    assert.equal(await ta.inputValue(), (phone ? "「今日」の画面について。\n" : "draft\n\n") + "a < b\nsecond line");
    if (phone) {
      await page.locator('.m-tabs [data-tab="today"]').tap();
      await btn.waitFor();
    } else {
      await page.mouse.move(300, 300);   // over the button its tooltip is right
      await page.keyboard.press("Escape");
    }
    const flights = await page.evaluate(() => window.flights);
    const [opened, closed] = flights.slice(-2);
    assert.equal(opened.leaving, false);
    // The panel must not vanish before the way back starts: solid from the first frame, with what it showed.
    assert.deepEqual({ leaving: closed.leaving, from: closed.from, findable: closed.findable }, { leaving: true, from: 1, findable: false });
    if (!phone) assert.equal(closed.content, "draft\n\na < b\nsecond line");
    await page.locator(".orb-morph").first().waitFor({state:"detached"});
    if (!phone) {
      assert.equal(await page.locator("#tooltip.show").count(), 0, "returning focus does not open the button's tooltip");
      // Reopened during the way back, and closed while still opening
      await btn.click();
      await page.keyboard.press("Escape");
      await btn.click();
      await ta.waitFor();
      assert.equal(await page.locator("#screenChat").count(), 1);
      assert.ok(await page.locator(".orb-morph").count() <= 1);
      await page.keyboard.press("Escape");
      await page.locator(".orb-morph").first().waitFor({state:"detached"});
      assert.equal(await page.locator(".orb-leaving").count(), 0);
    }
    await page.emulateMedia({reducedMotion:"reduce"});
    if (phone) {
      // A protected draft must not be overwritten or receive an attachment.
      await drop(btn,true);
      await popup.locator("button").waitFor();
      assert.equal(uploads.length,0);
      await page.goto(origin+"/m.html");
      await btn.waitFor();
    }
    await drop(btn, true);
    await page.locator(phone ? ".m-att:not(.up)" : "#screenChat .chat-attach:not(.up)").waitFor();
    assert.deepEqual(uploads,["demo"]);
    assert.doesNotMatch(await ta.inputValue(), /ignored file/);
    if (!phone) assert.match(await ta.inputValue(), /draft\n\na < b/);
    assert.equal(await page.locator(".orb-morph").count(),0);
    assert.deepEqual(sent,[]);
    assert.deepEqual(errors,[]);
    console.log(phone ? "phone passed" : "desktop passed");
  } finally { await browser.close(); }
}
test(false).then(() => test(true)).catch(e => {console.error(e);process.exitCode=1;});
