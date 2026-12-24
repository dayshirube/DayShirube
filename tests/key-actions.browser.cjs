// node tests/key-actions.browser.cjs <playwright-core> <headless shell or -> [origin]
// Working without the mouse: letters on every control (also inside a pack frame), find an action by name, and the Shift and Alt keys.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const shots = process.env.KEY_SHOTS;

const PACK = `<!doctype html><meta charset="utf-8"><script src="/js/core/key-hints.js"></script>
<body style="height:2400px"><button id="one" onclick="this.textContent='pressed'">One</button> <input id="name"> <button disabled>Off</button></body>`;

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => { if (window !== top) return; localStorage.setItem("focus-tour-off", "1"); localStorage.setItem("focus-edit", "on"); });
    const statuses = [];
    await page.route((url) => url.pathname === "/api/status", (route) => { statuses.push(route.request().postDataJSON()); return route.fulfill({ status: 500, json: { ok: false, error: "test" } }); });
    await page.route((url) => url.pathname.endsWith("/data.js"), async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: await res.text() + `
        ;window.TASK_DATA.projects = [{id:"T",name:"Test",status:"active",tasks:[
          {id:"T-1",title:"Write the report",status:"todo",next_up:true},{id:"T-2",title:"Call the shop",status:"todo",next_up:true}]}];` });
    });
    await page.route((url) => url.pathname === "/pack-frame/demo/index.html", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: PACK,
      headers: { "content-security-policy": "default-src 'none'; script-src * 'unsafe-inline'; style-src 'unsafe-inline'; sandbox allow-scripts" } }));
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    const press = (key) => page.keyboard.press(key);
    const visit = async (name) => { await page.goto(origin + "/#/" + name); await page.locator(`#view[data-route="${name}"]`).waitFor(); };
    const chips = () => page.evaluate(() => [...document.querySelector("#keyHints")?.shadowRoot.querySelectorAll("span:not([hidden])") || []].map((x) => x.dataset.keys));
    const lettersOf = (selector) => page.evaluate((selector) => {
      const r = document.querySelector(selector).getBoundingClientRect();
      const near = [...document.querySelector("#keyHints").shadowRoot.querySelectorAll("span")].map((x) => ({ k: x.dataset.keys, b: x.getBoundingClientRect() }));
      return near.sort((a, b) => Math.hypot(a.b.left - r.left, a.b.top - r.top) - Math.hypot(b.b.left - r.left, b.b.top - r.top))[0].k;
    }, selector);
    const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
    const type = async (letters) => { for (const c of letters) await press(c); };

    // Letters: unique, none the start of another, and they press what they sit on
    await visit("board");
    await page.locator(".b-card").first().waitFor();
    await press("f");
    await page.locator("#keyHints").waitFor({ state: "attached" });
    const names = await chips();
    assert.ok(names.length >= 4, `only ${names.length} letters`);
    assert.equal(new Set(names).size, names.length);
    assert.ok(names.every((a) => !names.some((b) => a !== b && b.startsWith(a))));
    await shot("letters-board");
    await type(await lettersOf('.b-card[data-task="T-2"]'));
    await page.locator("#drawer.open").waitFor();
    assert.match(await page.locator("#drawerBody").innerText(), /Call the shop/);
    assert.equal(await page.locator("#keyHints").count(), 0);
    await press("f");
    await page.locator("#keyHints").waitFor({ state: "attached" });
    await press("Escape");
    assert.equal(await page.locator("#keyHints").count(), 0);
    assert.ok(await page.locator("#drawer.open").count(), "Esc only puts the letters away");
    await press("Escape");
    await page.locator("#drawer.open").waitFor({ state: "hidden" });

    // Shift+D completes the selected task, and nothing when none is selected
    await page.evaluate(() => document.activeElement.blur());
    await press("Shift+D");
    assert.equal(statuses.length, 0);
    await press("ArrowDown");
    await press("Shift+D");
    await page.waitForTimeout(700);
    assert.deepEqual(statuses.map((x) => x.status), ["done"]);

    // Find by name
    await press("ControlOrMeta+k");
    await page.locator("#cmdk[open]").waitFor();
    await shot("palette");
    await page.keyboard.type("call the");
    assert.match(await page.locator(".cmdk-row.on").innerText(), /T-2/);
    await press("Enter");
    await page.locator("#drawer.open").waitFor();
    assert.equal(await page.locator("#cmdk").count(), 0);
    await press("Escape");
    await press("ControlOrMeta+k");
    await page.keyboard.type("calendar");
    await shot("palette-query");
    await press("Enter");
    await page.waitForFunction(() => /^#\/(week|calendar|long)$/.test(location.hash));

    // Synthetic keys (scripts, the AI on the screen) do not start anything
    await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "f", code: "KeyF", bubbles: true })));
    await page.waitForTimeout(150);
    assert.equal(await page.locator("#keyHints").count(), 0);

    // Chat: Alt+N from another screen, letters while typing, Shift+I back to the field
    await press("Alt+n");
    await page.locator('#view[data-route="chat"] .chat-input:focus').waitFor();
    await page.keyboard.type("f");
    assert.equal(await page.locator("#keyHints").count(), 0);
    assert.equal(await page.locator(".chat-input:focus").inputValue(), "f");
    await press("ControlOrMeta+;");
    await page.locator("#keyHints").waitFor({ state: "attached" });
    await shot("letters-chat");
    await press("Escape");
    await press("Escape");
    assert.equal(await page.locator(".chat-input:focus").count(), 0);
    await press("Shift+I");
    await page.locator(".chat-input:focus").waitFor();
    await press("Escape");

    // Alt+↓ moves through the conversations and leaves the cursor in the field
    await page.evaluate(() => { window.opened = []; window.chatOpen = async (id) => { opened.push(id); CH.panes[CH.ap].cur = id; };
      CH.list = [{ id: "new", title: "New", updated: "2026-01-02" }, { id: "old", title: "Old", updated: "2026-01-01" }]; });
    await press("Alt+ArrowDown");
    await page.locator(".chat-input:focus").waitFor();
    await press("Alt+ArrowDown");
    await press("Alt+ArrowDown");   // the last one: stays
    await press("Alt+ArrowUp");
    assert.deepEqual(await page.evaluate(() => opened), ["new", "old", "new"]);
    await press("Escape");

    // Allowing the AI needs Enter after the letters
    await page.evaluate(() => {
      const b = document.createElement("button");
      b.dataset.chatApprove = "test"; b.id = "allow"; b.textContent = "Allow"; b.style.cssText = "position:fixed;left:600px;top:300px;z-index:99999";
      b.addEventListener("click", (e) => { e.stopPropagation(); window.allowed = (window.allowed || 0) + 1; });
      document.body.append(b);   // outside the view: the chat list arrives late and redraws it
    });
    await press("f");
    await page.locator("#keyHints").waitFor({ state: "attached" });
    await type(await lettersOf("#allow"));
    await page.locator("#allow:focus").waitFor();
    assert.equal(await page.evaluate(() => window.allowed || 0), 0);
    await press("Enter");
    assert.equal(await page.evaluate(() => window.allowed), 1);

    // A pack frame: its controls get letters, unused keys still reach the app, typing stays in the pack
    await visit("people");
    await page.evaluate(() => {
      const f = document.createElement("iframe");
      f.dataset.packFrame = "demo"; f.src = "/pack-frame/demo/index.html"; f.setAttribute("sandbox", "allow-scripts");
      f.style.cssText = "position:fixed;left:300px;top:150px;width:700px;height:500px;z-index:9999;background:#fff";
      document.getElementById("view").append(f);
    });
    const frame = page.frameLocator('iframe[data-pack-frame="demo"]');
    await frame.locator("#one").waitFor();
    const inPack = () => frame.locator("body").evaluate(() => [...document.querySelector("#keyHints")?.shadowRoot.querySelectorAll("span") || []].map((x) => x.dataset.keys));
    await press("f");
    await page.waitForFunction(() => document.documentElement.dataset.keyHints !== undefined);
    await page.waitForTimeout(100);
    let own = await inPack();
    assert.equal(own.length, 2, "the disabled button gets no letters");
    await shot("letters-pack");
    await type(own[0]);
    await frame.locator("#one", { hasText: "pressed" }).waitFor();
    await press("f");   // pressed inside the pack this time
    await page.waitForFunction(() => document.documentElement.dataset.keyHints !== undefined);
    await page.waitForTimeout(100);
    own = await inPack();
    await type(own[1]);
    await frame.locator("#name:focus").waitFor();
    await page.keyboard.type("f1?");
    assert.equal(await frame.locator("#name").inputValue(), "f1?");
    await frame.locator("#one").focus();
    await press("1");
    await page.waitForFunction(() => location.hash !== "#/people");

    // Scrolling, and the overview of keys: it explains f instead of starting it
    await visit("guide");
    const top = () => page.evaluate(() => Math.max(document.scrollingElement.scrollTop, ...[...document.querySelectorAll("#view, #view *")].map((el) => el.scrollTop)));
    await page.waitForFunction(() => document.getElementById("view").innerText.length > 300);
    await press("Shift+J");
    await page.waitForTimeout(100);
    assert.ok(await top() > 50);
    await press("Shift+K");
    await page.waitForTimeout(100);
    assert.equal(await top(), 0);
    await press("?");
    await page.locator("#keysDlg[open]").waitFor();
    await press("f");
    assert.match(await page.locator(".kb-cap-t").innerText(), /文字を出/);
    assert.equal(await page.locator("#keyHints").count(), 0);
    await shot("keys");

    assert.deepEqual(errors, []);
    console.log("key-actions: ok");
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
