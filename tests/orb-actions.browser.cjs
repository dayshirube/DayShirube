// Secondary launcher actions with fake chat history and microphone. No AI or speech service.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const origin = process.argv[4] || "http://127.0.0.1:8976";

async function test(phone) {
  const browser = await launch();
  try {
    const page = await browser.newPage({viewport: phone ? {width:390,height:844} : {width:1280,height:800},
      locale:"ja-JP", hasTouch:phone, isMobile:phone, reducedMotion:"reduce"});
    page.setDefaultTimeout(7000);
    const errors = [], sent = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      if (location.protocol === "about:") return;
      localStorage.setItem("m-tab", "today");
      localStorage.setItem("focus-tour-off", "1");
      window.SpeechRecognition = window.webkitSpeechRecognition = class {
        start() { window.listening = this; }
        stop() { this.onend?.(); window.listening = null; }
        abort() { this.stop(); }
      };
    });
    const sid = "22222222-2222-4222-8222-222222222222";
    await page.route("**/api/voice", r => r.fulfill({json:{ready:false,can_prepare:false}}));
    await page.route("**/api/chat", route => {
      if (route.request().method() === "POST" && route.request().postDataJSON()?.message) sent.push("sent");
      return route.fulfill({json:{agents:[{id:"claude",label:"Claude",ok:true,images:true,models:[],modes:[]}],
        sessions:[{id:sid,title:"Example <b>",agent:"claude",from_screen:"today",updated:"2024-01-01T00:00:00Z"}],running:[],cli:true}});
    });
    await page.route("**/api/chat?session=*", r => r.fulfill({json:{history:[{role:"user",text:"Saved question"}]}}));
    await page.route("**/api/chat-waiting", r => r.fulfill({json:{items:[]}}));
    const btn = page.locator(phone ? "#m-screen-ai" : "#packAiBtn");
    const ta = page.locator(phone ? "#m-chat-in" : "#screenChat .chat-input");
    const menu = page.locator(".orb-actions");
    const action = name => menu.getByRole("menuitem", {name, exact:true}).click();
    const home = async () => {
      if (page.url() !== "about:blank") await page.goto("about:blank");
      await page.goto(origin + (phone ? "/m.html" : "/#/today"));
      await btn.waitFor();
      if (phone) await page.waitForFunction(() => M.freshD);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    };
    await home();
    // Isolate the obstruction from time-dependent Today actions and their positions.
    await page.addStyleTag({ content: "#view > :not(#test-action, #screenChat), #m-view > :not(#test-action, .m-chat-bar) { pointer-events:none !important }" });
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await page.waitForFunction(() => !document.querySelector("#packAiBtn,#m-screen-ai").style.translate);
    const base = await btn.boundingBox();
    await btn.evaluate((el, phone) => {
      const b = document.createElement("button"), r = el.getBoundingClientRect();
      b.id = "test-action";
      b.textContent = "Save";
      b.onclick = () => { window.activated = true; };
      b.style.cssText = "position:fixed;width:46px;height:44px;z-index:10;left:"+r.left+"px;top:"+r.top+"px";
      document.querySelector(phone ? "#m-view" : "#view").append(b);
    }, phone);
    await page.waitForFunction(y => document.querySelector("#packAiBtn,#m-screen-ai").getBoundingClientRect().bottom < y, base.y);
    await page.locator("#test-action").evaluate(b => { b.hidden=true; });
    await page.waitForFunction(y => document.querySelector("#packAiBtn,#m-screen-ai").getBoundingClientRect().top === y, base.y);
    const pigments = await btn.evaluate(el => ["green","pink"].map(accent => {
      document.documentElement.dataset.accent = accent;
      return getComputedStyle(el.querySelector(".ai-orb-flow")).backgroundImage;
    }));
    assert.notEqual(...pigments);
    const x = base.x+22, y = base.y+22;
    if (phone) {
      const c = await page.context().newCDPSession(page);
      await c.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});
      await menu.waitFor();
      await c.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    } else {
      await page.mouse.move(x,y);
      await page.mouse.down();
      await menu.waitFor();
      await page.mouse.up();
    }
    assert.equal(await menu.getByRole("menuitem").count(),4);
    assert.equal(await ta.count(),0);
    await action("画面の一部を選ぶ");
    await page.locator("#test-action").evaluate(b => {
      b.hidden = false;
      b.style.left = "90px";
      b.style.top = "240px";
      b.setAttribute("data-private", "");
    });
    await page.mouse.click(110,260);
    await page.getByText("この項目は選べません").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".orb-pick").count(),0);
    await page.locator("#test-action").evaluate(b => b.removeAttribute("data-private"));
    await btn.press("Shift+F10");
    await action("画面の一部を選ぶ");
    if (phone) await page.touchscreen.tap(110,260);
    else await page.mouse.click(110,260);
    await ta.waitFor();
    assert.match(await ta.inputValue(),/「Save」は何ですか？/);
    assert.ok(!await page.evaluate(() => window.activated));
    await home();
    await btn.press("ArrowDown");
    await btn.evaluate((el, phone) => {
      const frame = document.createElement("iframe");
      frame.title = "Example pack";
      frame.setAttribute("sandbox", "allow-scripts");
      frame.style.cssText = "position:fixed;left:60px;top:220px;width:200px;height:100px;z-index:10;border:0";
      document.querySelector(phone ? "#m-view" : "#view").append(frame);
    }, phone);
    await action("画面の一部を選ぶ");
    await page.mouse.click(110,270);
    await ta.waitFor();
    assert.match(await ta.inputValue(),/Example pack（左から25%、上から50%）/);
    await home();
    await btn.press("ArrowDown");
    await action("最近の会話");
    await action("Example <b>");
    await page.getByText("Saved question", {exact:true}).first().waitFor();
    await home();
    await btn.press("ArrowDown");
    await action("音声入力");
    await ta.waitFor();
    await page.waitForFunction(() => !!window.listening);
    if (phone) await page.evaluate(() => render());
    await page.evaluate(() => {
      const results = [[{transcript:"Voice test"}]];
      results[0].isFinal = true;
      window.listening.onresult({resultIndex:0, results});
    });
    assert.match(await ta.inputValue(),/Voice test$/);
    await page.locator(phone ? ".orb-voice-stop" : "#screenChat [data-chat-mic]").click();
    await page.waitForFunction(() => !window.listening);
    assert.deepEqual(sent,[]);
    assert.deepEqual(errors,[]);
    console.log(phone ? "phone passed" : "desktop passed");
  } finally { await browser.close(); }
}
test(false).then(() => test(true)).catch(e => { console.error(e); process.exitCode=1; });
