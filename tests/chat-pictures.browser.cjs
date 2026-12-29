// A local screenshot in a reply can be annotated, attached and compared in its own conversation.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async () => {
  const browser = await launch();
  try {
    const en = process.env.GUIDE_LANG === "en";
    const page = await browser.newPage({ locale: en ? "en-US" : "ja-JP", viewport: { width: 1390, height: 850 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => localStorage.setItem("focus-chat-follow", "1"));
    const sessions = ["pictures", "other"].map(id => ({ id, title: id === "pictures" ? (en ? "Review the task list" : "タスク一覧の見直し") : (en ? "Meeting notes" : "会議メモ"), cwd: "/example", agent: "claude" }));
    const history = [{role: "user", text: en ? "Show the task list" : "タスク一覧の画面を見せて"}, {role: "assistant", text: "![Tasks](./tasks.png)"}];
    const posts = [];
    await page.route("**/api/chat/stream?**", r => r.fulfill({status: 503, body: ""}));
    await page.addInitScript(() => localStorage.setItem("focus-chat-panes", JSON.stringify([{cur: "pictures"}])));
    await page.route(url => url.pathname === "/api/chat", route => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        if (body.message != null) posts.push(body);
        return route.fulfill({ json: { job: "picture-job" } });
      }
      if (new URL(route.request().url()).searchParams.has("job")) {
        const events = [{ k: "edit", path: "/example/task.js", name: "Edit" },
          {k:"delta", text: "![Revised](./revised.png)"}, {k:"done",ok:true}];
        return route.fulfill({json: {events, next: events.length, done:true}});
      }
      const sid = new URL(route.request().url()).searchParams.get("session");
      return route.fulfill({json: sid ? {history: sid === "pictures" ? history : history.slice(0, 1)} : {sessions, cli: true}});
    });
    await page.route("**/api/raw?**", route => {
      const revised = route.request().url().includes("revised");
      const body = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="510">
      <rect width="900" height="510" fill="#eff3fa"/><rect x="50" y="48" width="800" height="408" rx="26" fill="white"/>
      <g font-family="sans-serif" fill="#20334a"><text x="90" y="128" font-size="42">My tasks</text>
      <rect x="590" y="75" width="${revised ? 135 : 200}" height="77" rx="18" fill="#345dd2"/>
      <text x="620" y="123" fill="white" font-size="27">+ Add</text>
      ${["Review updates","Check mobile layout","Prepare release"].map((t,i)=>`<circle cx="108" cy="${218+84*i}" r="13" fill="#b4c9ec"/><text x="148" y="${228+84*i}" font-size="30">${t}</text>`).join("")}</g></svg>`;
      return route.fulfill({contentType: "image/svg+xml", body});
    });
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat");
    const button = page.locator(".chat-log [data-picture-open]").first();
    const panel = page.locator('#drawer.open.dock [data-chp="pictures"]');
    const img = panel.locator(".pic-sheet img");
    const add = panel.locator("[data-picture-add]");
    const ta = page.locator(".chat-input").first();
    await button.waitFor();
    if (en) await page.evaluate(() => {
      D.ui.language = "en";
      setUiLanguage("en");
      CH.msgs.forEach(m => delete m._mdSrc);
      render(false);
    });
    assert.equal(await button.getAttribute("aria-label"), en ? "Open image alongside" : "画像を横に開く");
    await button.click();
    await img.waitFor();
    assert(await add.isDisabled());
    const box = await img.boundingBox();
    await page.mouse.move(box.x + box.width * .9, box.y + box.height * .34);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .63, box.y + box.height * .1);
    await page.mouse.up();
    await page.locator(".pic-rect").waitFor();

    const request = en ? "Make this smaller" : "赤枠のボタンをもう少し小さくして";
    await ta.fill(request);
    await add.click();
    assert.equal(await ta.inputValue(), request);
    assert.equal(posts.length, 0);
    if (process.env.CHAT_PICTURE_SHOT) {
      await page.screenshot({path: process.env.CHAT_PICTURE_SHOT});
    }
    const pixels = await page.evaluate(async () => {
      const data = CH.panes[CH.ap].imgs[0].url;
      const image = await chatReadImage(data);
      const canvas = document.createElement("canvas");
      canvas.width = image.width; canvas.height = image.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      // The fractional drag endpoint is rounded differently in WebKit and Chromium.
      // Check both sides of the outline and the unmarked background outside it.
      const red = x => {
        const [r,g,b,a] = ctx.getImageData(x,100,1,1).data;
        return a === 255 && r > 200 && r - g > 100 && r - b > 90;
      };
      const edges = [567,810].map(x => [-2,-1,0,1,2].some(dx => red(x+dx)));
      return [image.width, image.height, ...edges, red(550), red(830)];
    });
    assert.deepEqual(pixels, [900,510,true,true,false,false]);
    await ta.press("Enter");
    await panel.locator('[data-picture-index="1"][aria-pressed="true"]').waitFor();
    assert.equal(posts.length, 1);
    assert.equal(posts[0].images.length, 1);
    assert.equal(posts[0].images[0].media_type, "image/png");
    assert.equal(await img.getAttribute("alt"), "Revised");
    if (process.env.CHAT_PICTURE_SHOT) await page.screenshot({path: process.env.CHAT_PICTURE_SHOT.replace(".png", "-compare.png")});
    assert(await add.isDisabled());
    await panel.locator('[data-picture-index="0"]').click();
    assert.equal(await img.getAttribute("alt"), "Tasks");
    await page.locator('[data-chat-open="other"]').click();
    await panel.waitFor({state:"hidden"});
    await page.locator('[data-chat-open="pictures"]').click();
    await panel.locator(".pic-rect").waitFor();
    await panel.locator("[data-picture-clear]").click();
    assert(await add.isDisabled());
    // Selecting another picture manually works even without an outstanding request.
    await page.evaluate(() => {
      CH.msgs.push({role: "assistant", text: "![Revised](./revised.png)\n\n![Same](./tasks.png)"});
      chatPaintLog(CH.ap);
      document.documentElement.dataset.theme = "dark";
    });
    await page.locator(".chat-log [data-picture-open]").nth(1).click();
    assert.equal(await img.getAttribute("alt"), "Revised");
    await page.setViewportSize({width: 930, height: 720});
    // WebKit delivers the resize event after setViewportSize has resolved.
    await page.waitForFunction(() => {
      const drawer = document.querySelector("#drawer").getBoundingClientRect();
      const chat = document.querySelector(".chat-layout").getBoundingClientRect();
      return drawer.width <= innerWidth - 520 && Math.abs(drawer.left - chat.right - 12) <= 1;
    });
    if (process.env.CHAT_PICTURE_SHOT) await page.screenshot({path: process.env.CHAT_PICTURE_SHOT.replace(".png", "-dark.png")});
    // The tab strip and title use negative margins to fill the drawer padding.
    // Check the outer scrolling surface and the picture controls themselves.
    const layout = await panel.evaluate(n => [
      n.closest("#drawer"), ...n.querySelectorAll(".pic-review,.pic-tools,.pic-stage,.pic-sheet,img")
    ].map(el => [el.className, el.clientWidth, el.scrollWidth]));
    assert(layout.every(([, width, scroll]) => scroll <= width + 1), JSON.stringify(layout));
    assert((await ta.boundingBox()).width > 200);
    assert.equal(await page.evaluate(() => {
      const doc = document.createElement("template");
      doc.innerHTML = chatReplyHtml("![External](https://example.org/sample.png)", "/example", true);
      return doc.content.querySelectorAll("chat-picture").length;
    }), 0);
    // A picture after a sentence starts on its own line, with its button beside it; neighbours and table cells stay as written.
    await page.setViewportSize({width: 1390, height: 850});
    const lines = await page.evaluate(async () => {
      const host = document.createElement("div");
      host.className = "chat-log";
      host.style.cssText = "position:fixed;inset:0 auto auto 0;width:760px;height:auto;z-index:9999;background:var(--surface)";
      const text = "引用と同じ見た目だったのが区別でき、言葉の途中で折れにくくなります。スマホにも効きます。".repeat(2);
      host.innerHTML = `<div class="chat-msg ai"><article class="md-body chat-md">${chatReplyHtml(
        `1. ${text} ![A](./tasks.png)\n\n${text} ![A](./tasks.png) ![B](./tasks.png) 続きの文\n\n| a |\n|---|\n| ![A](./tasks.png) 名前 |`, "/example", true)}</article></div>`;
      document.body.append(host);
      const imgs = [...host.querySelectorAll("img")];
      imgs.forEach(img => { img.loading = "eager"; });
      await Promise.all(imgs.map(img => img.decode()));
      const zoom = host.querySelector("li .chat-inline-image"), box = zoom.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(zoom.closest("li").querySelector("p") || zoom.closest("li"));
      range.setEndBefore(zoom);
      const action = zoom.nextElementSibling.getBoundingClientRect();
      return { above: Math.max(...[...range.getClientRects()].map(r => r.bottom)) <= box.top + 1,
        action: action.left >= box.right && action.top < box.bottom,
        breaks: [...host.querySelectorAll("li, .chat-md > p, td")].map(n => n.querySelectorAll("br").length) };
    });
    if (process.env.CHAT_PICTURE_SHOT) await page.screenshot({path: process.env.CHAT_PICTURE_SHOT.replace(".png", "-lines.png")});
    assert.deepEqual(lines, { above: true, action: true, breaks: [1, 2, 0] });
    await page.setViewportSize({width: 800,height:800});
    assert(await button.isHidden());
    assert.deepEqual(errors, []);
    console.log("PASS chat picture review");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
