// node tests/key-move.browser.cjs <playwright-core> <headless shell or -> [origin]
// Arrow keys move a frame over the screen, Enter presses what is in it, Esc goes back. Also through the sidebar,
// the top bar, the details, a scrolling list, a text field and a pack frame.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const shots = process.env.KEY_SHOTS;

const PACK = `<!doctype html><meta charset="utf-8"><script src="/js/core/key-hints.js"></script><script src="/js/core/key-move.js"></script>
<body style="margin:20px"><button id="a" style="width:420px" onclick="this.textContent='pressed'">First</button> <button id="b">Second</button><p><input id="c" style="width:900px"></p>
<div class="ds-tabs" role="tablist">${["one", "two"].map((v, i) => `<button role="tab" style="width:200px" id="${v}" aria-selected="${!i}" onclick="for (const b of this.parentElement.children) b.setAttribute('aria-selected', b === this)">${v}</button>`).join("")}</div></body>`;

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => { if (window !== top) return; localStorage.setItem("focus-tour-off", "1"); localStorage.setItem("focus-board-open", '["next-more"]'); });
    await page.route((url) => url.pathname.endsWith("/data.js"), async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: await res.text() + `
        ;window.TASK_DATA.people = [{name:"Alice"},{name:"Bob"}];
        window.TASK_DATA.projects = [{id:"T",name:"Test",status:"active",tasks:[
          ...Array.from({length:14},(_,i)=>({id:"T-"+(i+1),title:"Task "+(i+1),status:"todo",next_up:true})),
          {id:"T-20",title:"Waiting one",status:"waiting"}]}];` });
    });
    await page.route((url) => url.pathname === "/pack-frame/demo/index.html", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: PACK,
      headers: { "content-security-policy": "default-src 'none'; script-src * 'unsafe-inline'; style-src 'unsafe-inline'; sandbox allow-scripts" } }));
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    const press = async (...keys) => { for (const k of keys) await page.keyboard.press(k); };
    const visit = async (name) => { await page.evaluate(() => window.keyMove?.clear()); await page.goto(origin + "/#/" + name); await page.locator(`#view[data-route="${name}"]`).waitFor(); await page.evaluate(() => scrollTo(0, 0)); };
    const at = () => page.evaluate(() => { const el = keyMove.at; return !el ? "" : el.dataset.task || el.id || el.dataset.route || el.className || el.tagName; });
    const is = (selector, why = "") => page.waitForFunction((s) => !!keyMove.at?.matches(s), selector).catch(async () => assert.fail(`${why} expected ${selector}, at ${await at()}`));
    const ring = () => page.evaluate(() => { const b = document.querySelector("#keyFrame")?.shadowRoot.lastElementChild.getBoundingClientRect(); return b && { x: b.x, y: b.y, w: b.width, h: b.height }; });
    const start = async () => { await press("ArrowDown"); await page.waitForFunction(() => keyMove.at?.dataset.task === "T-1").catch(async () => assert.fail("starts at the first card, not " + await at())); };
    const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });

    // A board: down the column, across to the next one that has a card, up to the tabs
    await visit("board");
    await page.locator(".b-card").first().waitFor();
    assert.equal(await ring(), undefined, "no frame before the arrows are used");
    await press("ArrowDown");
    await is('[data-task="T-1"]', "start");
    await press("ArrowDown");
    await is('[data-task="T-2"]', "down");
    await page.waitForTimeout(60);
    const box = await page.locator('.b-card[data-task="T-2"]').boundingBox(), r = await ring();
    assert.ok(Math.abs(r.x - box.x) < 6 && Math.abs(r.y - box.y) < 6 && Math.abs(r.w - box.width) < 12, JSON.stringify([r, box]));
    await shot("move-board");
    await press("ArrowRight");
    await is('[data-task="T-20"]', "right");
    await press("ArrowLeft");
    await is('[data-task="T-1"]', "back");
    await press("ArrowUp");
    await is(".seg *", "up to the tabs");

    // Past the last card in view: the board follows
    await visit("today"); await visit("board");
    await press("ArrowDown");
    await page.waitForFunction(() => keyMove.at?.dataset.task === "T-1");
    await press(...Array(14).fill("ArrowDown"));   // 13 cards and the line that folds those after the fifth
    await is('[data-task="T-14"]', "14 down");
    assert.ok(await page.locator('.b-card[data-task="T-14"]').evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));

    // Enter opens the details, the frame moves inside, Esc returns to the card
    await press("Enter");
    await page.locator("#drawer.open #drawerClose:focus").waitFor();
    await press("ArrowDown");
    assert.ok(await page.evaluate(() => document.getElementById("drawer").contains(keyMove.at)), "stays in the details: " + await at());
    await page.waitForTimeout(350);
    await shot("move-details");
    await press("Escape");
    await page.locator("#drawer.open").waitFor({ state: "hidden" });
    await is('[data-task="T-14"]', "after Esc");

    // Moving over a tab does nothing until Enter
    await visit("today"); await visit("board");
    await start();
    await press("ArrowUp");
    await is(".seg *", "tabs");
    await press("ArrowLeft", "ArrowRight");
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => location.hash), "#/board");
    await press("Enter");
    await page.locator('#view[data-route="projects"]').waitFor();

    // Left edge: the sidebar comes out; Enter goes to the screen and the frame with it
    await visit("board");
    await start();
    await press("ArrowLeft");
    await is('#nav a[data-route="board"]', "sidebar");
    await page.waitForTimeout(250);
    await shot("move-sidebar");
    await press("ArrowRight");
    await is('[data-task="T-1"]', "back from the sidebar");
    await press("ArrowLeft", "ArrowDown");
    const next = await page.evaluate(() => keyMove.at.dataset.route);
    assert.ok(next && next !== "board");
    await press("Enter");
    await page.waitForFunction((n) => document.getElementById("view").dataset.route === navTarget(n), next);
    await page.waitForFunction(() => keyMove.at && document.getElementById("view").contains(keyMove.at));

    // Top edge: the search field gets the frame but not the caret. Enter types, Esc leaves it, Esc again returns
    await visit("today"); await visit("board");
    await start();
    await press("ArrowUp", "ArrowUp");
    await is("#search", "top bar");
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
    await press("ArrowRight");
    assert.ok(!(await page.evaluate(() => keyMove.at.matches("#search"))), "moves on past the field");
    await press("ArrowLeft", "Enter");
    await page.locator("#search:focus").waitFor();
    await page.keyboard.type("abc");
    await press("Escape");
    await is("#search");
    await press("ArrowDown");
    assert.ok(await page.evaluate(() => document.getElementById("view").contains(keyMove.at)));

    // Shift with the arrows still steps through days and tabs, the mouse puts the frame away
    await press("Shift+ArrowRight");
    await page.locator('#view[data-route="projects"]').waitFor();
    await page.mouse.click(640, 780);
    await page.waitForTimeout(60);
    assert.equal(await ring(), undefined);

    // Chat: from the field up and back
    await visit("chat");
    await page.waitForFunction(() => CH.restored);   // the list of conversations draws the screen again and puts the caret back in the field
    await page.locator(".chat-input").first().waitFor();
    await page.locator(".chat-input").first().focus();
    await press("ArrowUp");
    assert.equal(await page.locator(".chat-input:focus").count(), 1, "the caret keeps the arrows while typing");
    await press("Escape", "ArrowDown");
    assert.ok(await page.evaluate(() => !!keyMove.at?.closest(".chat-main")), "goes on from the field: " + await at());

    // A pack: in, press, on to its field, and out at the edge
    await visit("people");
    await page.evaluate(() => {
      const f = document.createElement("iframe");
      f.dataset.packFrame = "demo"; f.src = "/pack-frame/demo/index.html"; f.setAttribute("sandbox", "allow-scripts");
      f.style.cssText = "position:fixed;left:20px;top:300px;width:700px;height:400px;z-index:30;background:#fff";
      document.getElementById("view").append(f);
    });
    const pack = page.frameLocator('iframe[data-pack-frame="demo"]');
    await pack.locator("#a").waitFor();
    const inside = () => pack.locator("body").evaluate(() => keyMove.at?.id);
    const waitIn = async (id) => { for (let i = 0; i < 40 && await inside() !== id; i++) await page.waitForTimeout(50); assert.equal(await inside(), id); };
    await press("ArrowDown");
    await page.waitForTimeout(600);   // the empty screen is waited for first
    for (let i = 0; i < 6 && !(await page.evaluate(() => document.activeElement.matches("iframe"))); i++) { await press("ArrowDown"); await page.waitForTimeout(150); }
    await waitIn("a");
    await shot("move-pack");
    await press("Enter");
    await pack.locator("#a", { hasText: "pressed" }).waitFor();
    await press("ArrowRight");
    await waitIn("b");
    await press("ArrowDown");
    await waitIn("c");
    await press("Enter");
    await page.keyboard.type("x1");
    assert.equal(await pack.locator("#c").inputValue(), "x1");
    await press("Escape");
    await pack.locator("#c:not(:focus)").waitFor();
    // Shared tabs: the frame only moves over them, Shift with the arrows switches
    const chosen = () => pack.locator('[aria-selected="true"]').getAttribute("id");
    await press("ArrowDown");
    await waitIn("two");   // in the column of the second button
    assert.equal(await chosen(), "one");
    await press("Shift+ArrowRight");
    assert.equal(await chosen(), "two");
    await press("Shift+ArrowRight");
    assert.equal(await chosen(), "two", "stops at the end");
    await press("Shift+ArrowLeft");
    assert.equal(await chosen(), "one");
    await press("ArrowUp");
    await waitIn("c");
    await press("ArrowUp");
    await waitIn("b");
    await press("ArrowUp");
    await page.waitForFunction(() => keyMove.at && !keyMove.at.matches("iframe"));

    // Scripts cannot drive it
    await page.mouse.click(1200, 780);
    await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    assert.equal(await at(), "");

    assert.deepEqual(errors, []);
    console.log("key-move: ok");
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
