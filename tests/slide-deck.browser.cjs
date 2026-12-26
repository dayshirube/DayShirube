// node tests/slide-deck.browser.cjs <playwright-core> <test Chromium or -> [screenshot dir]
// Runs the Slides pack on a temporary workspace: outline, comments, AI updates meanwhile, pictures, English and narrow screens.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const launchChromium = require("./browser-launch.cjs");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function availablePort() {
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

(async () => {
  const app = path.resolve(__dirname, ".."), shots = process.argv[4];
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "slide-deck-test-"));
  const ws = path.join(temp, "workspace"), home = path.join(temp, "home");
  let browser, server, log = "";
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, { recursive: true });
    fs.mkdirSync(home);
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ installed_official: ["slide-deck", "ai-sessions"], enabled: [], catalogs: [] }));
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace("pack_welcome: true", "pack_welcome: false"));
    const store = path.join(ws, "data/pack-store/slide-deck/group-decks"), file = path.join(store, "d1.json");
    const read = () => JSON.parse(fs.readFileSync(file, "utf8"));
    const write = (rec) => fs.writeFileSync(file, JSON.stringify(rec));
    fs.mkdirSync(store, { recursive: true });
    write({ v: 1, index: { title: "Trial plan", status: "built", count: 4, updated: "2026-12-01T00:00:00Z" }, deck: {
      id: "d1", title: "Trial plan", audience: "Managers", goal: "Approve the trial", minutes: 5, design: "clean",
      file: "/tmp/none.pptx", built: "2026-12-01T00:00:00Z", updated: "2026-12-01T00:00:00Z",
      thumbs: "thumbs/d1/r1", thumb_ids: ["s1", "s2", "s3", "s4"], qa: [{ q: "Cost?", a: "None" }], slides: [
        { id: "s1", kind: "title", title: "Trial plan", message: "", body: { subtitle: "Sample", image: "media/d1/desk.png" }, notes: "Hello", comments: [] },
        { id: "s2", kind: "chart", title: "Requests", message: "Requests grew", body: { type: "column", categories: ["A", "B"], values: [1, 2] }, comments: [] },
        { id: "s3", kind: "tree", title: "Hours", message: "Where the hours go", body: { root: "All", headers: ["Total", "Area", "Task"], branches: [{ label: "One", detail: "Planning" }, { label: "Two", detail: "Review" }] }, comments: [] },
        { id: "s4", kind: "closing", title: "Ask", message: "Please approve", body: { items: ["<img src=x onerror=window.__xss=1>"] }, comments: [] }] } });
    const thumbs = path.join(ws, ".bridge/slide-deck/thumbs/d1/r1"), media = path.join(ws, "data/slide-deck/media/d1");
    for (const dir of [thumbs, media]) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(thumbs, "slide-2.png"), PNG);   // only one slide has a picture; the others fall back
    fs.writeFileSync(path.join(media, "desk.png"), PNG);

    const port = await availablePort(), origin = `http://127.0.0.1:${port}`;
    const pythonLibs = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).trim();
    server = spawn("python3", [path.join(app, "tools/tasks.py"), "serve", String(port)], { cwd: ws, stdio: ["ignore", "ignore", "pipe"],
      env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, BRIDGE_HOME: ws, BRIDGE_AUTORELOAD: "0", PYTHONUTF8: "1", PYTHONUSERBASE: pythonLibs } });
    server.stderr.on("data", (chunk) => { log = (log + chunk).slice(-3000); });
    for (let i = 0; i < 120 && server.exitCode === null; i++) { try { const r = await fetch(origin + "/packs.js"); await r.text(); if (r.ok) break; } catch {} await delay(150); }

    browser = await launchChromium();
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", locale: "ja-JP" });
    context.setDefaultTimeout(10000);
    const page = await context.newPage();
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.stack || e.message));
    const root = page.locator("#view .sld-app");
    const openPage = (id) => root.locator(`.sld-tile[data-id=${id}]`).click();
    const shot = async (name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, name + ".png"), fullPage: true }); } };
    await page.goto(origin + "/#/slide-deck");
    await root.getByText("Approve the trial").waitFor();

    // A new deck starts from the same compact chat as other requests.
    assert.equal(await root.locator("[data-act=new], [data-act=draft]").count(), 0);
    const quick = page.locator("#screenChat");
    const composer = quick.locator(".chat-input");
    await page.locator("#packAiBtn").click();
    await composer.waitFor();
    assert.match(await composer.getAttribute("placeholder"), /部長会.*10分/);
    assert.equal(await composer.inputValue(), "");
    await composer.fill("Keep this idea");
    await quick.locator("[data-screen-options]").click();
    await page.getByRole("menuitem", { name: "条件を指定してスライドを作る" }).click();
    const form = page.getByRole("dialog");
    await form.locator("input[name=title]").fill("Another deck");
    await form.getByRole("button", { name: "キャンセル" }).click();
    assert.equal(await composer.inputValue(), "Keep this idea");
    await composer.fill("");
    await quick.locator("[data-screen-fold]").click();
    assert.deepEqual(fs.readdirSync(store).filter(x => x.endsWith(".json")), ["d1.json"]);

    // Find another deck by audience, then return by headline.
    const second = path.join(store, "d2.json");
    const alt = read();
    alt.deck.id = "d2";
    alt.deck.title = alt.index.title = "Annual review";
    alt.deck.audience = "Board";
    alt.index.updated = "2026-01-01T00:00:00Z";
    alt.deck.slides[1].message = "Annual growth";
    alt.deck.slides[3].appendixFor = "s2";
    fs.writeFileSync(second, JSON.stringify(alt));
    await page.evaluate(() => render(false));
    await root.locator("[data-act=find]", { hasText: "(2)" }).click();
    const search = page.locator(".sld-library input");
    await search.fill("no matches");
    await page.getByText("一致する資料がありません").waitFor();
    await search.fill("board");
    await shot("library");
    await page.locator(".sld-shelf button:visible").click();
    await root.locator(".ds-pick-btn", { hasText: "Annual review" }).waitFor();
    await root.locator(".sld-identity .ds-pick-btn").click();
    await root.getByRole("option", {name: /Trial plan/}).click();
    await root.locator(".sld-goal", { hasText: "Approve the trial" }).waitFor();
    await root.locator(".sld-identity .ds-pick-btn").click();
    await root.getByRole("option", {name: /Annual review/}).click();
    await root.locator(".ds-pick-btn", { hasText: "Annual review" }).waitFor();
    // Compact actions keep their accessible names and use the selected deck.
    const header = root.locator(".sld-top");
    assert.deepEqual(await header.locator(".sld-tags > span").allTextContents(), ["本編 3枚・補足 1枚", "Board", "原稿 0:01 / 5分"]);
    const play = header.getByRole("button", { name: "スライドショー", exact: true });
    const build = header.getByRole("button", { name: "書き出し直してもらう" });
    for (const button of [play, build]) {
      assert.equal((await button.innerText()).trim(), "");
      assert.equal(await button.getAttribute("title"), await button.getAttribute("aria-label"));
    }
    const request = await build.evaluate(button => {
      const host = window.DSUI_HOST;
      let text;
      window.DSUI_HOST = { ...host, chat: t => { text = t; } };
      try { button.click(); } finally { window.DSUI_HOST = host; }
      return text;
    });
    assert.match(request, /Annual review.*d2.*[.]pptx/);
    await play.click();
    await page.locator(".sld-show").getByText("1 / 3").waitFor();
    await page.keyboard.press("End");
    await page.locator(".sld-show").getByText("3 / 3").waitFor();
    await page.locator(".sld-show [data-close]").click();
    await page.waitForFunction(() => !document.fullscreenElement);
    await root.locator("[data-act=find]").click();
    await search.fill("requests grew");
    await page.locator(".sld-shelf button:visible").click();
    await root.locator(".ds-pick-btn", { hasText: "Trial plan" }).waitFor();
    fs.unlinkSync(second);
    const cover = root.locator(".sld-tile[data-id=s2] img");
    await cover.waitFor();
    assert.equal(await cover.evaluate(x => x.naturalWidth), 1);

    // One screen: the first page is selected, and choosing another one stays here. Reorder, then edit.
    assert.equal(await root.getByRole("tab").count(), 0);
    assert.equal(await root.locator(".sld-page.on").getAttribute("data-page"), read().deck.slides[0].id);
    await openPage("s2");
    await page.keyboard.press("ArrowUp");
    assert.equal(await root.locator(".sld-page.on").getAttribute("data-page"), "s1");
    await page.keyboard.press("ArrowRight");
    assert.equal(await root.locator(".sld-page.on").getAttribute("data-page"), "s2");
    await root.locator("[data-act=down][data-id=s2]").click();
    await assert.doesNotReject(async () => { for (let i = 0; read().deck.slides[1].id !== "s3"; i++) { assert(i < 50); await delay(50); } });
    await root.locator(".sld-page.on [data-act=down]").waitFor();
    await page.waitForFunction(() => document.activeElement?.closest(".sld-page.on"));   // the page can be moved again
    await root.locator(".sld-notes").click();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.path), "notes");
    const field = (name) => page.locator(`.sc-panel [data-path="${name}"]`);
    await field("message").fill("Requests doubled");
    await page.locator(".sc-board").getByText("Requests doubled", { exact: true }).waitFor();   // the slide follows the typing
    await page.locator(".sc-editor [data-sc=close]").click();
    await root.locator(".sld-tile[data-id=s2] .sld-cap-text").getByText("Requests doubled").waitFor();
    await root.locator(".sld-stage .sc-page").getByText("Requests doubled", { exact: true }).waitFor();
    assert.equal(read().deck.slides[2].message, "Requests doubled");
    await shot("outline");

    await root.locator(".sld-nav [data-act=edit]").click();
    // A value on the chart leads to the number it is made from. An empty number is not written.
    await page.locator(".sc-board").getByText("2", { exact: true }).first().dblclick();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.path), "body.values.1");
    await field("body.values.1").fill("2.5");
    await field("body.values.0").fill("");
    await field("notes").fill("Say this");
    assert.equal(await field("body.values.0").inputValue(), "1");
    await page.locator(".sc-editor [data-sc=undo]").click();
    assert.equal(await field("notes").inputValue(), "");
    await page.locator(".sc-editor [data-sc=redo]").click();
    await page.locator(".sc-editor [data-sc=close]").click();
    await page.locator(".sc-editor").waitFor({ state: "detached" });
    assert.equal(read().deck.slides[2].notes, "Say this");
    assert.deepEqual(read().deck.slides[2].body.values, [1, 2.5]);
    await root.locator(".sld-nav [data-act=play]").click();
    const show = page.locator(".sld-show");
    await show.getByText("3 / 4").waitFor();
    await page.keyboard.press("ArrowLeft");
    await show.getByText("2 / 4").waitFor();
    assert(await page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest(".sld-show")), "only the presentation is in front");
    await shot("show");
    await page.keyboard.press("ArrowRight");
    await show.getByText("3 / 4").waitFor();
    await page.keyboard.press("Escape");
    await show.waitFor({ state: "hidden" });
    await root.locator(".sld-notes").getByText("Say this").waitFor();
    await root.locator(".sld-tags").getByText("原稿 0:", { exact: false }).waitFor();
    // Drag a page in the list. Backup pages keep behind the main ones, Escape cancels, and a click still opens.
    {
      const order = () => read().deck.slides.map((x) => x.id).join();
      const start = read(), was = order(), tile = (id) => root.locator(`.sld-tile[data-id=${id}]`);
      const hold = async (id) => { const r = await tile(id).boundingBox(); await page.mouse.move(r.x + r.width / 2, r.y + 30); await page.mouse.down(); return r; };
      const saved = async (want) => { for (let i = 0; order() !== want; i++) { assert(i < 60, order() + " / " + want); await delay(50); } };
      const ids = was.split(",");
      let r = await hold(ids[0]);
      const goal = await tile(ids[1]).boundingBox();
      await page.mouse.move(r.x + 40, r.y + 30 + goal.height * 0.7, { steps: 8 });
      await root.locator(".sld-pages.sorting .dragged").waitFor();
      await shot("drag");
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await root.locator(".sld-pages:not(.sorting)").waitFor();
      assert.equal(order(), was);
      r = await hold(ids[0]);
      await page.mouse.move(r.x + 40, r.y + 30 + goal.height * 0.7, { steps: 8 });
      await page.mouse.up();
      await saved([ids[1], ids[0], ...ids.slice(2)].join());
      await root.locator(`.sld-page.on[data-page=${ids[0]}]`).waitFor();
      await page.waitForFunction((id) => document.activeElement?.dataset.id === id, ids[0]);
      await tile(ids[2]).click();
      await root.locator(`.sld-page.on[data-page=${ids[2]}]`).waitFor();
      const backup = structuredClone(start);
      backup.deck.slides[3].appendixFor = ids[0];
      write(backup);
      await page.evaluate(() => render(false));
      await root.locator(".sld-page:last-child .sld-no", { hasText: "A1" }).waitFor();
      r = await hold(ids[0]);
      await page.mouse.move(r.x + 40, r.y + 2000, { steps: 8 });
      await page.mouse.up();
      await saved([ids[1], ids[2], ids[0], ids[3]].join());
      write(start);
      await page.evaluate(() => render(false));
      await root.locator(`.sld-page:first-child[data-page=${ids[0]}]`).waitFor();
      await openPage("s2");
    }
    // Turning pages inside the editor saves the change and stays in the same field.
    const unturned = read().deck.slides;
    const turn = (act) => page.locator(`.sc-editor [data-sc=${act}]`);
    await root.locator(".sld-nav [data-act=edit]").click();
    await page.locator(".sc-turn").getByText("3 / 4").waitFor();
    await turn("next").click();
    await page.locator(".sc-turn").getByText("4 / 4").waitFor();
    assert(await turn("next").isDisabled());
    assert.deepEqual(read().deck.slides, unturned, "nothing is written without a change");
    await turn("prev").click();
    await page.locator(".sc-turn").getByText("3 / 4").waitFor();
    await field("notes").fill("Say this slowly");
    await turn("next").click();
    await page.locator(".sc-turn").getByText("4 / 4").waitFor();
    assert.equal(read().deck.slides[2].notes, "Say this slowly");
    assert.deepEqual(read().deck.slides[2].body, unturned[2].body);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.path), "notes");
    await turn("prev").focus();
    await page.keyboard.press("Enter");
    await page.locator(".sc-turn").getByText("3 / 4").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.sc), "prev");
    // A page that cannot be saved stays open.
    await field("message").fill("");
    await field("title").fill("");
    await turn("next").click();
    await page.locator(".sc-hint").getByText("見出しか小見出しを書いてください").waitFor();
    await page.locator(".sc-turn").getByText("3 / 4").waitFor();
    await page.locator(".sc-editor [data-sc=close]").click();
    await page.locator(".sc-editor [data-sc=close]").click();
    await page.locator(".sc-editor").waitFor({ state: "detached" });
    await root.locator(".sld-nav [data-act=edit]").click();
    await field("notes").fill("Say this");
    await page.locator(".sc-board").click({ position: { x: 4, y: 4 } });
    await page.keyboard.press("PageUp");
    await page.locator(".sc-turn").getByText("2 / 4").waitFor();
    assert.equal(read().deck.slides[2].notes, "Say this");
    await page.locator(".sc-editor [data-sc=close]").click();
    await page.locator(".sc-editor").waitFor({ state: "detached" });
    assert.equal(await root.locator(".sld-page.on").getAttribute("data-page"), "s3", "closing shows the page that was open");
    await page.waitForFunction(() => document.activeElement?.closest(".sld-page.on"));
    await openPage("s2");
    // The chat stays usable while editing: it is told the place, unsaved words are stored first, and the AI's change arrives as one undo step.
    {
      const kept = read(), sent = [], quick = page.locator("#screenChat"), input = quick.locator(".chat-input"), chatEdit = page.locator(".sc-editor");
      const headline = field("message"), settled = (text) => page.waitForFunction((t) => document.querySelector('.sc-panel [data-path="message"]')?.value === t, text);
      const ai = (id, changes) => execFileSync("python3", [path.join(app, "tools/tasks.py"), "slides", "page", "d1", id, "--set", JSON.stringify(changes)],
        { cwd: ws, env: { ...process.env, BRIDGE_HOME: ws, HOME: home, PYTHONUSERBASE: pythonLibs }, encoding: "utf8" });
      await page.route("**/api/chat", (route) => {
        const body = route.request().postDataJSON?.();
        if (body?.action === "limits") return route.fulfill({ json: { limits: null } });
        if (!body?.message) return route.continue();
        sent.push({ message: body.message, stored: read().deck.slides });
        return route.fulfill({ json: { job: "demo-" + sent.length } });
      });
      await page.route("**/api/chat/stream?job=demo-*", (route) => {
        if (sent.length === 1) ai("s2", { message: "Shorter" });
        const result = { done: true, next: 3, events: [{ k: "init", session: "11111111-1111-4111-8111-111111111111" }, { k: "text", id: "1", text: "Reply " + sent.length }, { k: "done", ok: true }] };
        return route.fulfill({ contentType: "text/event-stream", body: "data: " + JSON.stringify(result) + "\n\n" });
      });
      await root.locator(".sld-nav [data-act=edit]").click();
      await field("notes").fill("Not stored yet");
      await chatEdit.locator(".sc-board").getByText("Requests doubled", { exact: true }).click();
      await chatEdit.locator("[data-sc=ask]").click();
      await input.waitFor();
      await page.waitForFunction(() => document.activeElement?.matches("#screenChat .chat-input"));
      assert.match(await input.getAttribute("placeholder"), /見出しを短く/);
      assert.equal(await quick.locator(".screen-chat-about").innerText(), "3ページ目 · 選択中 「Requests doubled」");
      const over = (x, y) => x.x < y.x + y.width && y.x < x.x + x.width && x.y < y.y + y.height && y.y < x.y + x.height;
      assert(!over(await quick.boundingBox(), await chatEdit.locator(".sc-board").boundingBox()), "the chat leaves the slide in sight");
      await shot("edit-chat");
      await input.fill("Make it shorter");
      await input.press("Enter");
      await quick.getByText("Reply 1").waitFor();
      assert.match(sent[0].message, /Make it shorter\n\n［見ている場所: スライド「.+」（ID d1）の3ページ目（s2）「Requests doubled」、選択中 message \/ canvas\.edits\.text-1「Requests doubled」］\n［.*slides page d1/);
      assert.equal(sent[0].stored[2].notes, "Not stored yet");
      await settled("Shorter");
      await chatEdit.locator(".sc-board").getByText("Shorter", { exact: true }).waitFor();
      await chatEdit.locator(".sc-hint").getByText("AI の直しを反映しました", { exact: false }).waitFor();
      await shot("edit-chat-reply");
      await chatEdit.locator("[data-sc=undo]").click();
      assert.deepEqual([await headline.inputValue(), await field("notes").inputValue()], ["Requests doubled", "Not stored yet"]);
      // Another page from the list: its change is stored, and the next message names the new place without the explanation.
      await root.locator(".sld-tile[data-id=s4]").click();
      await page.locator(".sc-turn").getByText("4 / 4").waitFor();
      assert.equal(read().deck.slides[2].message, "Requests doubled");
      await input.fill("And this one");
      await input.press("Enter");
      await quick.getByText("Reply 2").waitFor();
      assert.match(sent[1].message, /^And this one\n\n［見ている場所: .*（s4）.*］$/);
      await input.fill("Once more");
      await input.press("Enter");
      await quick.getByText("Reply 3").waitFor();
      assert.equal(sent[2].message, "Once more");
      // A repaint by the core keeps the field, the caret and what is being written.
      await field("notes").fill("Half a sen");
      await page.evaluate(() => { document.activeElement.__same = true; document.activeElement.setSelectionRange(4, 4); render(false); render(false); });
      assert.deepEqual(await page.evaluate(() => [document.activeElement.__same, document.activeElement.selectionStart, document.activeElement.value]), [true, 4, "Half a sen"]);
      // The AI changes another field of the page: both stay. The same field: the new one is shown, and undo has the other.
      const letters = () => chatEdit.locator('[data-object="text-1"] .sc-run').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const small = await letters();
      ai("s4", { message: "From the AI", "canvas.edits.text-1.fontSize": 40 });
      await page.evaluate(() => render(false));
      await settled("From the AI");
      assert(await letters() > small * 1.3, "the AI can also change the size of the selected text");
      assert.equal(await field("notes").inputValue(), "Half a sen");
      ai("s4", { message: "Theirs" });   // the screen has not heard of it yet
      await headline.fill("Mine");
      await chatEdit.locator("[data-sc=close]").click();
      await chatEdit.locator(".sc-hint").getByText("同じ所が外でも直された", { exact: false }).waitFor();
      await settled("Theirs");
      await chatEdit.locator("[data-sc=undo]").click();
      await settled("Mine");
      // Going to another screen stores the page and keeps the editor.
      await page.goto(origin + "/#/today");
      for (let i = 0; read().deck.slides[3].message !== "Mine"; i++) { assert(i < 50); await delay(50); }
      assert.equal(read().deck.slides[3].notes, "Half a sen");
      await page.goto(origin + "/#/slide-deck");
      await page.locator(".sc-turn").getByText("4 / 4").waitFor();
      assert.equal(await headline.inputValue(), "Mine");
      await page.locator("#packAiBtn").click();
      await quick.getByText("Reply 3").waitFor();
      await page.keyboard.press("Escape");
      await quick.waitFor({ state: "detached" });
      // One-key shortcuts of the app do not act on the slide.
      await chatEdit.locator(".sc-board").focus();
      await page.keyboard.press("2");
      assert.equal(new URL(page.url()).hash, "#/slide-deck");
      await chatEdit.locator("[data-sc=close]").click();
      await chatEdit.waitFor({ state: "detached" });
      await page.unroute("**/api/chat");
      await page.unroute("**/api/chat/stream?job=demo-*");
      write(kept);
      await page.evaluate(() => render(false));
      await root.locator(".sld-tile[data-id=s4]").getByText("Please approve").first().waitFor();
      await openPage("s2");
    }
    // Changes are stored by themselves. An entry left empty waits for its text, and a click around the editor closes it.
    {
      const kept = read(), auto = page.locator(".sc-editor"), state = auto.locator(".sc-state");
      const stored = async (test) => { for (let i = 0; !test(read().deck.slides[2]); i++) { assert(i < 60, "not stored"); await delay(50); } };
      await root.locator(".sld-nav [data-act=edit]").click();
      await auto.waitFor();
      assert.equal(await state.innerText(), "自動保存");
      assert.equal(await auto.getByRole("button", { name: /完了|キャンセル/ }).count(), 0);
      await delay(1000);
      assert.deepEqual(read(), kept, "opening stores nothing");
      await field("notes").fill("Stored by itself");
      await page.evaluate(() => { document.querySelector(".sc-page").__same = true; });
      await stored((s) => s.notes === "Stored by itself");
      await state.getByText("保存済み").waitFor();
      assert(await page.evaluate(() => document.activeElement.dataset.path === "notes" && document.querySelector(".sc-page").__same), "storing does not draw the slide again");
      await page.locator('.sp-add[data-add="body.categories"]').click();
      await delay(1200);
      assert.equal(await field("body.categories.2").count(), 1, "the empty row is still there");
      assert.deepEqual(read().deck.slides[2].body, kept.deck.slides[2].body);
      await field("body.categories.2").fill("C");
      await stored((s) => s.body.categories.length === 3);
      await field("message").fill("");
      await field("title").fill("");
      await state.getByText("見出しを書くと保存します").waitFor();
      await field("message").fill("Again");
      await stored((s) => s.message === "Again");
      // A drag that ends outside, and a click beside the slide, keep the editor open.
      const frame = await auto.boundingBox(), space = await auto.locator(".sc-space").boundingBox();
      await page.mouse.move(space.x + 20, space.y + 20);
      await page.mouse.down();
      await page.mouse.move(frame.x + frame.width + 12, frame.y + 60, { steps: 4 });
      await page.mouse.up();
      await auto.locator(".sc-board").getByText("Again", { exact: true }).click();
      assert.equal(await auto.locator(".sc-selected").count(), 1);
      await page.mouse.click(space.x + 20, space.y + 20);
      assert.equal(await auto.locator(".sc-selected").count(), 0);
      assert.equal(await auto.count(), 1);
      // What was written last is stored on the way out.
      await field("notes").fill("Just before closing");
      await shot("autosave");
      await page.mouse.click(frame.x + frame.width + 12, frame.y + 60);
      await auto.waitFor({ state: "detached" });
      assert.equal(read().deck.slides[2].notes, "Just before closing");
      assert.equal(new URL(page.url()).hash, "#/slide-deck");
      write(kept);
      await page.evaluate(() => render(false));
      await root.locator(".sld-notes").getByText("Say this").waitFor();
    }
    // What a page was before an edit can be brought back after closing, also when the AI made the change.
    {
      const kept = read(), past = path.join(ws, "data/pack-store/slide-deck/group-history/d1.json");
      const begun = structuredClone(kept);
      delete begun.deck.previewEdits;
      fs.rmSync(past, { force: true });
      write(begun);
      await page.evaluate(() => render(false));
      await openPage("s2");
      const back = root.locator(".sld-nav [data-act=back]"), cards = page.locator(".sld-history .sld-version"), s2 = (rec) => rec.deck.slides.find((x) => x.id === "s2"), message = s2(begun).message;
      await root.locator(".sld-frame.big .sld-img, .sld-frame.big .sld-mock").first().waitFor();
      await back.waitFor({ state: "detached" });
      const editTo = async (...texts) => {
        await root.locator(".sld-nav [data-act=edit]").click();
        for (const text of texts) { await field("message").fill(text); await delay(1100); }
        await page.locator(".sc-editor [data-sc=close]").click();
        await page.locator(".sc-editor").waitFor({ state: "detached" });
      };
      await editTo("First try", "Second try");
      assert.deepEqual(JSON.parse(fs.readFileSync(past)).pages.s2.map((v) => [v.by, v.page.message, v.picture]), [["edit", message, "thumbs/d1/r1"]], "one version for one visit");
      assert.deepEqual(read().deck.previewEdits.ids, ["s2"]);
      execFileSync("python3", [path.join(app, "tools/tasks.py"), "slides", "page", "d1", "s2", "--set", JSON.stringify({ message: "By the AI", notes: "Said by the AI" })],
        { cwd: ws, env: { PATH: process.env.PATH, HOME: home, BRIDGE_HOME: ws, PYTHONUTF8: "1", PYTHONUSERBASE: pythonLibs } });
      await page.evaluate(() => render(false));
      await root.locator(".sld-notes").getByText("Said by the AI").waitFor();
      await back.click();
      assert.equal(await cards.count(), 2);
      assert.match(await cards.nth(0).innerText(), /AI が直す前[\s\S]*見出し、話す内容/);
      assert.match(await cards.nth(1).innerText(), /編集する前/);
      await shot("history");
      await cards.nth(1).getByRole("button").click();
      await page.getByText("編集前の内容に戻しました").waitFor();
      assert.deepEqual(s2(read()), s2(begun), "comments and contents are as before");
      assert.deepEqual(read().deck.previewEdits.ids, [], "the stored picture is right again");
      // Going back can be taken back. The version that is on the screen is not offered.
      await back.click();
      assert.deepEqual(await cards.locator("b").evaluateAll((all) => all.map((b) => b.textContent.split(" · ")[1])), ["戻す前", "AI が直す前"]);
      await page.keyboard.press("Escape");
      await cards.first().waitFor({ state: "detached" });
      // A change that was undone leaves nothing to go back to.
      fs.rmSync(past);
      await page.evaluate(() => render(false));
      await back.waitFor({ state: "detached" });
      await editTo("Tried", message);
      assert.equal(await back.count(), 0);
      fs.rmSync(past);
      write(kept);
      await page.evaluate(() => render(false));
      await root.locator(".sld-notes").getByText("Say this").waitFor();
    }
    // Entries can be added and removed. Highlights and moved elements stay with their own entry.
    {
      const kept = read(), grown = read();
      Object.assign(grown.deck.slides[2], { body: { type: "column", categories: ["A", "B", "C"], values: [1, 2, 3], highlight: 2, delta: { from: 0, to: 2, label: "x3" } } });
      Object.assign(grown.deck.slides[3], { kind: "bullets", body: { items: ["First", "Second"] } });
      write(grown);
      await page.evaluate(() => render(false));
      await root.locator(".sld-tile[data-id=s4]").getByText("Second").waitFor();
      await root.locator(".sld-nav [data-act=edit]").click();
      const board = page.locator(".sc-editor .sc-board"), addTo = (list) => page.locator(`.sp-add[data-add="${list}"]`);
      const drop = (path) => page.locator(`.sp-grid .sp-drop, .sp-line .sp-drop`).nth(path);
      const label = () => board.locator(".sc-object", { hasText: /^C$/ });
      await label().click();
      for (let i = 0; i < 5; i++) await page.keyboard.press("Shift+ArrowUp");
      const gapOf = async () => (await board.locator(".sc-object", { hasText: /^A$/ }).boundingBox()).y - (await label().boundingBox()).y;
      const raised = await gapOf();
      assert(raised > 20, "the label was moved: " + raised);
      await drop(0).click();   // remove A, where the bracket starts
      await board.locator(".sc-object", { hasText: /^A$/ }).waitFor({ state: "detached" });
      await page.locator(".sc-editor [data-sc=undo]").click();
      assert(Math.abs(await gapOf() - raised) < 1, "the moved label keeps its place");
      await drop(1).click();   // remove B
      await field("body.categories.1").waitFor();
      assert.equal(await field("body.categories.1").inputValue(), "C");
      assert(Math.abs(await gapOf() - raised) < 1, "the moved label keeps its place");
      await field("body.categories.0").focus();
      await addTo("body.categories").click();   // below the row being written
      assert.equal(await page.evaluate(() => document.activeElement.dataset.path), "body.categories.1");
      await page.keyboard.type("New");
      await field("body.values.1").fill("5");
      await addTo("body.categories").click();   // left empty: not saved
      await shot("rows");
      await turn("next").click();
      await page.locator(".sc-turn").getByText("4 / 4").waitFor();
      const charted = read().deck.slides[2];
      assert.deepEqual([charted.body.categories, charted.body.values, charted.body.highlight, charted.body.delta], [["A", "New", "C"], [1, 5, 3], 2, { from: 0, to: 2, label: "x3" }]);
      assert.equal(Object.keys(charted.canvas.edits).length, 1);
      // A plain list works like a text editor.
      await field("body.items.0").focus();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Between");
      await page.keyboard.press("Enter");
      assert.equal(await page.evaluate(() => document.activeElement.dataset.path), "body.items.2");
      await page.keyboard.press("Backspace");
      assert.equal(await page.evaluate(() => document.activeElement.dataset.path), "body.items.1");
      await board.getByText("Between", { exact: true }).waitFor();
      await page.locator(".sc-editor [data-sc=close]").click();
      await page.locator(".sc-editor").waitFor({ state: "detached" });
      assert.deepEqual(read().deck.slides[3].body.items, ["First", "Between", "Second"]);
      // Limits, totals and the row in colour
      assert.deepEqual(await page.evaluate(() => {
        const cards = { kind: "cards", body: { items: Array.from({ length: 6 }, () => ({ head: "x", icon: "clock", highlight: true })) } };
        const falls = { kind: "chart", body: { type: "waterfall", categories: ["a", "b", "c", "d"], values: [5, 1, 2, 8] } };
        const table = { kind: "table", body: { head: ["", "h"], rows: [["a", "H3"], ["b", "1"]], highlight: { row: 1 } } };
        const out = [slideRows.insert(cards, ["body", "items"])];
        slideRows.remove(cards, ["body", "items"], 5);
        slideRows.insert(cards, ["body", "items"]);
        out.push(cards.body.items[5], slideRows.remove(falls, ["body", "categories"], 3), slideRows.insert(falls, ["body", "categories"]), falls.body.values);
        slideRows.insert(table, ["body", "rows"], 1);
        out.push(table.body.rows[1], table.body.highlight.row);
        slideRows.tidy(table, ["body", "rows"]);
        slideRows.remove(table, ["body", "rows"], 1);
        return [...out, table.body.rows, table.body.highlight ?? null, slideRows.describe({ kind: "matrix", body: { items: [{ label: "a", x: 0, y: 0 }] } }, ["body", "items"])];
      }), [-1, { head: "", icon: "clock" }, -1, 3, [5, 1, 2, 0, 8], ["", "H0"], 2, [["a", "H3"]], null, null]);
      // Table columns, with the colour, the widths and the headings that belong to them
      assert.deepEqual(await page.evaluate(() => {
        const cols = ["body", "cols"], make = (highlight) => ({ kind: "table", body: { head: ["", "A", "B"], rows: [["x", "H2", "1"], ["y", "2"]], highlight, widths: [2, 1, 3], align: ["left", "center", "right"] } });
        const a = make({ col: 2 }), b = make({ col: "A", row: 1 }), c = make({ col: 1 });
        slideRows.insert(a, cols, 2);
        const grown = structuredClone(a.body);
        slideRows.tidy(a, cols);
        slideRows.remove(b, cols, 1);
        slideRows.insert(c, cols, 1);
        return [grown, a.body.head, a.body.highlight, b.body, slideRows.remove(b, cols, 0), c.body.rows[0], c.body.highlight];
      }), [
        { head: ["", "A", "", "B"], rows: [["x", "H2", "H0", "1"], ["y", "2", "", ""]], highlight: { col: 3 }, widths: [2, 1, 1, 3], align: ["left", "center", "", "right"] },
        ["", "A", "B"], { col: 2 }, { head: ["", "B"], rows: [["x", "1"], ["y"]], highlight: { row: 1 }, widths: [2, 3], align: ["left", "right"] },
        -1, ["x", "H0", "H2", "1"], { col: 2 }]);
      const sheet = read();
      Object.assign(sheet.deck.slides[3], { kind: "table", body: { head: ["", "Plan A", "Plan B"], rows: [["Cost", "10", "20"], ["Start", "May", "June"]], highlight: { col: 2 } } });
      write(sheet);
      await page.evaluate(() => render(false));
      await root.locator(".sld-tile[data-id=s4]").getByText("Plan B").waitFor();
      await openPage("s4");
      await root.locator(".sld-nav [data-act=edit]").click();
      await field("body.rows.1.1").focus();
      await addTo("body.cols").click();   // to the right of the cell being written
      assert.equal(await page.evaluate(() => document.activeElement.dataset.path), "body.head.2");
      await page.keyboard.type("Plan C");
      await field("body.rows.0.2").fill("15");
      await board.getByText("Plan C", { exact: true }).waitFor();
      await addTo("body.cols").click();   // left empty: not saved
      await shot("columns");
      await page.locator(".sp-drop.col").nth(1).click();
      await board.getByText("Plan A", { exact: true }).waitFor({ state: "detached" });
      await page.locator(".sc-editor [data-sc=close]").click();
      await page.locator(".sc-editor").waitFor({ state: "detached" });
      assert.deepEqual(read().deck.slides[3].body, { head: ["", "Plan C", "Plan B"], rows: [["Cost", "15", "20"], ["Start", "", "June"]], highlight: { col: 2 } });
      write(kept);
      await page.evaluate(() => render(false));
      await root.locator(".sld-tile[data-id=s4]").getByText("Please approve").first().waitFor();
      await openPage("s2");
      await root.locator(".sld-notes").getByText("Say this").waitFor();
    }
    // Direct editing starts with a draft. A drag and a resize are each one undo step.
    const edit = page.locator(".sc-editor");
    const tool = name => edit.locator(`[data-sc="${name}"]`);
    const openEditor = async (id) => { await openPage(id); await root.locator(`.sld-edit[data-id=${id}]`).click(); await edit.waitFor(); await delay(60); };
    const openCanvas = () => openEditor("s2");
    // Closing stores what was tried; the test goes on with the page as it was.
    const putBack = async (id, slide) => {
      await tool("close").click();
      await edit.waitFor({ state: "detached" });
      const rec = read(), at = rec.deck.slides.findIndex((x) => x.id === id);
      assert.notDeepEqual(rec.deck.slides[at], slide);
      rec.deck.slides[at] = slide;
      if (!slide.canvas) rec.deck.previewEdits.ids = rec.deck.previewEdits.ids.filter((x) => x !== id);
      write(rec);
      await page.evaluate(() => render(false));
      await delay(300);   // the screen reads the record again
    };
    const drag = async (locator, dx, dy) => {
      const r = await locator.boundingBox(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 6 });
      await page.mouse.up();
    };
    await openCanvas();
    await tool("guides").click();
    const headline = edit.getByText("Requests doubled", { exact: true });
    await headline.dblclick();
    await edit.locator(".sc-input").fill("New headline");
    await page.keyboard.press("Enter");
    await edit.locator(".sc-format input[type=number]").fill("21");
    await page.keyboard.press("Tab");
    await drag(edit.locator(".sc-selected"), 0, 10);
    const bar = edit.locator(".sc-rect").first();
    await drag(bar, 15, 4);
    await drag(edit.locator(".sc-handle"), 10, -10);
    await tool("ellipse").click();
    await tool("layer").click();
    await tool("remove").click();
    await tool("undo").click();
    assert.equal(await edit.locator(".sc-ellipse").count(), 1);
    await tool("redo").click();
    assert.equal(await edit.locator(".sc-ellipse").count(), 0);
    await tool("text").click();
    await edit.locator(".sc-input").fill("Extra text");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowRight");
    await tool("close").click();
    await edit.waitFor({ state: "hidden" });
    const edited = read().deck.slides[2];
    assert.equal(edited.message, "New headline");
    assert.equal(edited.canvas.edits["text-1"].fontSize, 21);
    assert(edited.canvas.edits["text-1"].y > 0.62);
    assert(edited.canvas.edits["rect-1"].x > 0 && edited.canvas.edits["rect-1"].w > 0);
    assert.equal(edited.canvas.added[0].text, "Extra text");
    assert(edited.canvas.added[0].x > 4.8);
    await openCanvas();
    await edit.getByText("Extra text").waitFor();
    // Mix added text and different shapes. Drag the whole set against an edge.
    const selected = edit.locator(".sc-selected");
    const extras = edit.locator('[data-object^="extra-"]');
    const board = await edit.locator(".sc-board").boundingBox();
    const inch = board.width / 13.333;
    const boxes = () => extras.evaluateAll(els => els.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height };
    }));
    const near = (a, b) => assert(Math.abs(a - b) < 0.1, a + " vs " + b);
    const arrange = async (op, scope) => {
      await tool("align").click();
      if (scope) await tool(scope).click();
      await edit.locator('[data-arrange="' + op + '"]').click();
    };
    await tool("rect").click();
    await drag(selected, -4 * inch, inch);
    await tool("ellipse").click();
    await drag(selected, 5 * inch, -inch);
    await extras.first().click({ modifiers: ["Shift"] });
    assert.equal(await selected.count(), 2);
    await tool("align").click();
    assert(await edit.locator("[data-arrange=horizontal]").isDisabled());
    await page.keyboard.press("Escape");
    await tool("multi").click();
    await extras.nth(1).click();
    assert.equal(await selected.count(), 3);
    const before = await boxes();
    await drag(extras.nth(1), -2 * inch, 10);
    const moved = await boxes();
    near(moved[1].x, board.x);
    for (let i = 0; i < 3; i++) {
      near(moved[i].x - before[i].x, board.x - before[1].x);
      near(moved[i].y - before[i].y, 10);
    }
    await page.keyboard.press("Control+z");
    assert.deepEqual(await boxes(), before);
    await tool("multi").click();
    await page.keyboard.press("Control+a");
    assert.equal(await selected.count(), await edit.locator("[data-object]").count());
    assert(await tool("remove").isDisabled());
    await page.keyboard.press("Escape");
    assert.equal(await selected.count(), 0);
    // Reverse marquee, enclosing the three additions and two chart labels.
    await page.mouse.move(board.x + inch * 12.95, board.y + inch * 5.85);
    await page.mouse.down();
    await page.mouse.move(board.x + inch * 0.65, board.y + inch * 1.85, { steps: 6 });
    await page.mouse.up();
    assert.equal(await selected.count(), 5);
    assert(await tool("remove").isDisabled());
    for (const id of ["text-4", "text-6"]) {
      await edit.locator('[data-object="' + id + '"]').click({ modifiers: ["Shift"] });
    }
    assert.equal(await selected.count(), 3);
    await page.keyboard.press("ArrowRight");
    (await boxes()).forEach((r, i) => near(r.x - before[i].x, inch / 72));
    await tool("undo").click();
    for (const [op, axis, dim, f] of [
      ["left", "x", "width", 0], ["center", "x", "width", .5], ["right", "x", "width", 1],
      ["top", "y", "height", 0], ["middle", "y", "height", .5], ["bottom", "y", "height", 1],
    ]) {
      await arrange(op);
      const min = Math.min(...before.map(r => r[axis])), max = Math.max(...before.map(r => r[axis] + r[dim]));
      (await boxes()).forEach(r => near(r[axis] + f * r[dim], min + f * (max - min)));
      await tool("undo").click();
      assert.deepEqual(await boxes(), before);
    }
    await arrange("horizontal");
    await page.keyboard.press("Control+z");
    assert.deepEqual(await boxes(), before);
    await arrange("left");
    await arrange("horizontal");
    assert.match(await edit.locator(".sc-hint").innerText(), /余白が足りません/);
    await tool("undo").click();
    assert.deepEqual(await boxes(), before);
    await arrange("vertical", "slide");
    const [t, r, e] = await boxes();
    const g = e.y - board.y;
    near(t.y - e.y - e.height, g);
    near(r.y - t.y - t.height, g);
    near(board.y + board.height - r.y - r.height, g);
    await arrange("middle");
    await arrange("horizontal", "objects");
    const [textBox, left, right] = await boxes();
    near(left.x, before[1].x);
    near(right.x, before[2].x);
    near(textBox.x - left.x - left.width, right.x - textBox.x - textBox.width);
    near(textBox.y + textBox.height / 2, board.y + board.height / 2);
    await tool("remove").click();
    assert.equal(await extras.count(), 0);
    await tool("undo").click();
    assert.equal(await selected.count(), 3);
    await page.keyboard.press("Control+g");
    assert.equal(await edit.locator(".sc-group").count(), 1);
    await tool("close").click();
    await edit.waitFor({ state: "hidden" });
    const aligned = read().deck.slides[2];
    assert.equal(aligned.canvas.added.length, 3);
    await openCanvas();
    assert.deepEqual(await boxes(), [textBox, left, right]);
    // Group membership must survive closing the dialog and stay independent
    // across duplicates. Alignment should move the group as a single box.
    await extras.nth(1).click();
    assert.equal(await selected.count(), 3);
    assert.equal(await edit.locator(".sc-group").count(), 1);
    await arrange("left");
    const shifted = await boxes();
    near(shifted[1].x, board.x);
    near(shifted[0].x - shifted[1].x, textBox.x - left.x);
    await tool("undo").click();
    await tool("copy").click();
    await page.keyboard.press("Control+d");
    assert.equal(await extras.count(), 6);
    assert.equal(await selected.count(), 3);
    assert.equal(await edit.locator(".sc-group").count(), 1);
    const copies = (await boxes()).slice(3);
    near(copies[0].x - textBox.x, .2 * inch);
    near(copies[2].x - copies[1].x, right.x - left.x);
    await page.keyboard.press("Control+Shift+g");
    assert.equal(await edit.locator(".sc-group").count(), 0);
    await extras.last().click();
    assert.equal(await selected.count(), 1);
    await tool("undo").click();
    assert.equal(await edit.locator(".sc-group").count(), 1);
    await tool("remove").click();
    assert.equal(await extras.count(), 3);
    await extras.first().click();
    assert.equal(await selected.count(), 3);
    await tool("ungroup").click();
    await extras.first().click();
    assert.equal(await selected.count(), 1);

    // Drag to within two screen pixels of the center, then bypass with Alt.
    await tool("guides").click();
    const centerX = board.x + board.width / 2, centerY = board.y + board.height / 2;
    await page.mouse.move(textBox.x + textBox.width / 2, textBox.y + textBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(centerX + 45, centerY + 15);
    await page.mouse.move(centerX + 2, centerY + 2);
    await page.waitForFunction(() => Math.abs(parseFloat(document.querySelector(".sc-guide-x")?.style.left) - 50) < .01);
    const snapped = (await boxes())[0];
    near(snapped.x + snapped.width / 2, centerX);
    near(snapped.y + snapped.height / 2, centerY);
    await page.keyboard.down("Alt");
    await page.mouse.move(centerX + 3, centerY + 3);
    await edit.locator(".sc-guide").first().waitFor({ state: "hidden" });
    near((await boxes())[0].x + snapped.width / 2, centerX + 3);
    await page.keyboard.up("Alt");
    await page.mouse.up();
    await edit.locator(".sc-guide").first().waitFor({ state: "hidden" });
    await tool("rect").click();
    await putBack("s2", aligned);
    const untouched = read().deck.slides[1];
    await openEditor("s3");
    await page.keyboard.press("ControlOrMeta+v");
    await selected.nth(2).waitFor();
    assert.equal(await selected.count(), 3);
    assert.equal(await edit.locator(".sc-group").count(), 1);
    await tool("paste").click();
    await extras.nth(5).waitFor();
    assert.equal(await extras.count(), 6);
    assert.equal(await selected.count(), 3);
    await putBack("s3", untouched);
    // Copies of template elements become independent, editable objects.
    await openCanvas();
    await edit.locator('[data-object="text-1"]').click();
    await page.keyboard.press("ControlOrMeta+c");
    await edit.locator(".sc-hint").filter({ hasText: "外部アプリ" }).waitFor();
    await tool("paste").click();
    await extras.nth(3).waitFor();
    assert.equal(await selected.innerText(), "New headline");
    await tool("write").click();
    await edit.locator(".sc-input").fill("Copied headline");
    await page.keyboard.press("Enter");
    assert.equal(await selected.innerText(), "Copied headline");
    // Refused reads should never silently paste an older selection.
    await page.evaluate(() => {
      navigator.clipboard.read = async () => { throw new DOMException("Denied", "NotAllowedError"); };
    });
    await tool("paste").click();
    await edit.locator(".sc-hint button").waitFor();
    assert.equal(await extras.count(), 4);
    await edit.locator(".sc-hint button").click();
    assert.equal(await extras.count(), 5);
    await page.evaluate(() => { delete navigator.clipboard.read; });
    assert.equal(await edit.locator('[data-object="text-1"]').innerText(), "New headline");
    await putBack("s2", aligned);
    // A separate, plain document exchanges OS clipboard data with the slide.
    const peer = await page.context().newPage();
    await peer.route(origin + "/clipboard-check", route => route.fulfill({
      contentType: "text/html", body: "<textarea></textarea><canvas width='384' height='192'></canvas>",
    }));
    await peer.goto(origin + "/clipboard-check");
    const peerText = peer.locator("textarea");
    const foreign = "External text\n<img src=x onerror=window.__bad=1>";
    await peerText.fill(foreign);
    await peerText.selectText();
    await peer.keyboard.press("ControlOrMeta+c");
    await page.bringToFront();
    await openCanvas();
    await page.keyboard.press("ControlOrMeta+v");
    await selected.waitFor();
    assert.equal(await selected.textContent(), foreign);
    assert.equal(await selected.locator("img").count(), 0);
    await tool("write").click();
    await edit.locator(".sc-input").fill("To another app");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ControlOrMeta+c");
    await edit.locator(".sc-hint").filter({ hasText: "外部アプリ" }).waitFor();
    await peer.bringToFront();
    await peerText.fill("");
    await peer.keyboard.press("ControlOrMeta+v");
    assert.equal(await peerText.inputValue(), "To another app");
    await peer.evaluate(async () => {
      const c = document.querySelector("canvas"), ctx = c.getContext("2d");
      ctx.fillStyle = "#2277bb"; ctx.fillRect(0, 0, 384, 192);
      ctx.fillStyle = "white"; ctx.font = "bold 36px sans-serif";
      ctx.fillText("Clipboard", 94, 110);
      const png = await new Promise(resolve => c.toBlob(resolve));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    });
    await page.bringToFront();
    await drag(selected, 0, 2.1 * inch);
    await tool("paste").click();
    const photo = edit.locator(".sc-picture-content");
    await photo.waitFor();
    await photo.evaluate(img => img.decode());
    const rect = await photo.boundingBox();
    near(rect.width, 2 * rect.height);
    await tool("undo").click();
    assert.equal(await photo.count(), 0);
    await page.keyboard.press("ControlOrMeta+v");
    await photo.waitFor();
    await photo.evaluate(img => img.decode());
    await tool("crop").click();
    await page.locator(".sc-crop-dialog input").fill("110");
    await page.locator("[data-crop=apply]").click();
    await photo.evaluate(img => img.decode());
    assert.equal(await photo.evaluate(img => img.style.width), "110%");
    await drag(selected, 0, -2.35 * inch);
    await extras.nth(3).click({ modifiers: ["Shift"] });
    await tool("group").click();
    await tool("copy").click();
    await edit.locator(".sc-hint").filter({ hasText: "外部アプリ" }).waitFor();
    await peer.bringToFront();
    const exported = await peer.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      const img = await createImageBitmap(await item.getType("image/png"));
      const c = document.querySelector("canvas"), ctx = c.getContext("2d");
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const { data } = ctx.getImageData(0, 0, c.width, c.height);
      let blue = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] === 34 && data[i + 1] === 119 && data[i + 2] === 187 && data[i + 3] === 255) blue++;
      return [img.width, img.height, blue / (data.length / 4)];
    });
    assert(exported[0] > 384 && exported[1] > 192);
    assert(exported[2] > 0.1, "the picture is part of the copy: " + exported);
    await peer.close();
    await page.bringToFront();
    const clipboardDir = path.join(ws, "data/slide-deck/media/clipboard");
    await tool("close").click();
    await edit.waitFor({ state: "hidden" });
    const pictured = read().deck.slides[2].canvas.added.at(-1);
    assert.match(pictured.image, /^media\/clipboard\/[0-9a-f]{64}\.png$/);
    assert.equal(pictured.crop.zoom, 1.1);
    assert.equal(fs.readdirSync(clipboardDir).length, 1);
    assert(!JSON.stringify(read()).includes("base64,"));
    await openCanvas();
    await photo.evaluate(img => img.decode());
    assert.equal(await photo.evaluate(img => img.naturalWidth), 384);
    await tool("close").click();
    await root.locator("[data-act=play]").first().click();
    await show.getByText("1 / 4").waitFor();
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowLeft");
    await show.getByText("Extra text").waitFor();
    await show.locator("[data-close]").click();
    await page.waitForFunction(() => !document.fullscreenElement);

    // An exported file is drawn at the size of the screen. An edited slide and a file that does not match keep their preview.
    const pptx = path.join(ws, "data/docs/demo.pptx"), plain = read();
    fs.mkdirSync(path.dirname(pptx), { recursive: true });
    fs.copyFileSync(path.join(app, "tests/fixtures/demo.pptx"), pptx);
    const playWith = async (built_ids) => {
      const rec = read();
      Object.assign(rec.deck, { file: pptx, built_ids, previewEdits: { revision: rec.deck.thumbs, ids: ["s2"] } });
      write(rec);
      await page.evaluate(() => render(false));
      await delay(500);   // the screen reads the record again
      await root.locator("[data-act=play]").first().click();
      await show.getByText("1 / 4").waitFor();
    };
    const sharp = show.locator(".sld-sharp.on");
    await playWith(["s1", "s3"]);
    await sharp.waitFor();
    const size = await sharp.evaluate((host) => {
      const slide = host.shadowRoot.querySelector("div > div").getBoundingClientRect(), frame = host.parentElement.getBoundingClientRect();
      return { slide: slide.width, frame: frame.width, line: getComputedStyle(host.shadowRoot.firstElementChild).lineHeight };
    });
    assert(Math.abs(size.slide - size.frame) < 2, "the slide fills the frame: " + JSON.stringify(size));
    assert.equal(size.line, "normal", "the app's line height does not reach the slide");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await show.getByText("3 / 4").waitFor();
    await delay(300);
    assert.equal(await sharp.count(), 0, "an edited slide is not shown from the older file");
    await show.locator("[data-close]").click();
    await page.waitForFunction(() => !document.fullscreenElement);
    await playWith(["s1", "s3", "s4"]);
    await delay(800);
    assert.equal(await sharp.count(), 0, "a file with another number of slides is not used");
    await show.locator("[data-close]").click();
    await page.waitForFunction(() => !document.fullscreenElement);
    write(plain);
    await page.evaluate(() => render(false));
    await delay(300);

    // A fresh export restores the thumbnail.
    const built = read();
    assert.equal(built.deck.thumb_ids[1], "s2");
    assert.deepEqual(built.deck.previewEdits.ids, ["s2"]);
    fs.cpSync(thumbs, path.join(thumbs, "../r2"), { recursive: true });
    built.deck.thumbs = "thumbs/d1/r2";
    write(built);
    await page.evaluate(() => render(false));
    await root.locator(".sld-tile[data-id=s2] .sld-img").waitFor();

    // Slides: the stored picture is shown, missing ones become drawn previews with the photo from data/
    await page.waitForFunction(() => document.querySelectorAll(".sld-pages .sld-mock").length === 3);
    assert.deepEqual(await root.locator(".sld-pages .sld-img").evaluateAll((all) => all.map((x) => x.naturalWidth)), [1]);
    await page.waitForFunction(() => document.querySelector(".sld-app .m-side")?.naturalWidth === 1);
    await root.locator(".sld-tile:has(.k-tree)").click();
    const tree = await root.locator(".sld-stage .sld-mock.k-tree svg").boundingBox();
    assert(tree.width > 150 && tree.height > 40, "the drawn diagram fills its frame: " + JSON.stringify(tree));
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    await shot("slides");

    // Typing survives a repaint by the core, and an update by the AI arrives without losing the text
    await openPage("s2");
    const box = root.locator("[data-sld=comment]");
    await box.fill("Add a source");
    await page.evaluate(() => render(false));
    assert.equal(await box.inputValue(), "Add a source");
    const rec = read();
    rec.deck.slides[2].notes = "Written by the AI";
    write(rec);
    await page.evaluate(() => render(false));
    await root.getByText("Written by the AI").waitFor();
    assert.equal(await box.inputValue(), "Add a source");

    // The AI saves between reading and saving: both changes stay
    const later = read();
    later.deck.slides[0].notes = "Changed meanwhile";
    write(later);
    await box.press("Enter");
    await root.locator(".sld-c", { hasText: "Add a source" }).waitFor();
    assert.equal(read().deck.slides[0].notes, "Changed meanwhile");
    assert.equal(read().deck.slides[2].comments[0].text, "Add a source");
    await root.locator("[data-act=done]").check();
    for (let i = 0; !read().deck.slides[2].comments[0].done; i++) { assert(i < 50); await delay(50); }
    await shot("detail");
    await page.keyboard.press("Escape");
    await openPage("s1");
    await root.getByText("Changed meanwhile").waitFor();

    // Leaving and coming back keeps the place; the other pack's styles do not leak in
    await page.goto(origin + "/#/today");
    await page.goto(origin + "/#/slide-deck");
    await root.getByText("Changed meanwhile").waitFor();

    // Pictures outside the pack's folders are refused
    for (const bad of ["media/../../profile.yaml", "data/profile.yaml", "media/d1/none.png"]) {
      const status = await page.evaluate(async (p) => (await fetch("/api/pack-image/slide-deck?path=" + encodeURIComponent(p))).status, bad);
      assert.equal(status, 404, bad);
    }

    // Template photos use the same editor and keep the original file intact.
    const openTitle = () => openEditor("s1");
    await openTitle();
    const existing = edit.locator('[data-object="picture-1"]');
    await photo.evaluate(img => img.decode());
    const oldBox = await existing.boundingBox();
    await drag(existing, -60, 0);
    const movedBox = await existing.boundingBox();
    near(oldBox.x - movedBox.x, 60);
    const crop = page.locator(".sc-crop-dialog");
    const cropButton = name => crop.locator('[data-crop="' + name + '"]');
    await existing.dblclick();
    await cropButton("square").click();
    await crop.locator("input").fill("200");
    await drag(crop.locator(".sc-crop-frame"), -52, 14);
    await shot("crop");
    await cropButton("apply").click();
    await crop.waitFor({ state: "hidden" });
    const trimmed = await existing.boundingBox();
    near(trimmed.width, trimmed.height);
    assert.equal(await photo.evaluate(img => img.style.width), "200%");
    await tool("undo").click();
    assert.deepEqual(await existing.boundingBox(), movedBox);
    await tool("redo").click();
    await tool("close").click();
    await edit.waitFor({ state: "hidden" });
    const stored = read().deck.slides[0].canvas.edits["picture-1"];
    assert.equal(stored.crop.zoom, 2);
    assert(stored.crop.x > 0.5 && stored.crop.y < 0.5);
    assert.deepEqual(fs.readFileSync(path.join(media, "desk.png")), PNG);
    await openTitle();
    await photo.evaluate(img => img.decode());
    assert.deepEqual(await existing.boundingBox(), trimmed);
    await existing.click();
    await tool("crop").click();
    await cropButton("reset").click();
    await cropButton("cancel").click();
    assert.equal(await photo.evaluate(img => img.style.width), "200%");
    await tool("duplicate").click();
    assert.equal(await photo.count(), 2);
    await tool("undo").click();
    await tool("close").click();

    // Narrow screen, dark, and English: nothing sticks out sideways
    const fits = async (label) => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), label + " sticks out");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await header.evaluate(el => el.scrollWidth <= el.clientWidth));
    const actions = await header.locator(".sld-output").boundingBox();
    assert(actions.x >= 0 && actions.x + actions.width <= 390);
    await fits("ja");
    await openCanvas();
    await extras.first().click();
    await tool("align").click();
    assert(await tool("objects").isDisabled());
    assert(await edit.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await shot("align-narrow");
    await edit.locator("[data-arrange=left]").click();
    near((await boxes())[1].x, (await edit.locator(".sc-board").boundingBox()).x);
    await tool("undo").click();
    await tool("close").click();
    await root.locator(".sld-identity .ds-pick-btn").click();
    const list = await root.locator(".ds-pick-menu").boundingBox();
    assert(list.x >= 0 && list.x + list.width <= 390);
    await page.keyboard.press("Escape");
    await shot("narrow-dark");
    const saved = read();

    // Delete the deck: the empty state offers to make one
    await page.setViewportSize({ width: 1280, height: 900 });
    await root.locator("[data-act=settings]").click();
    await page.getByRole("dialog").getByRole("button", { name: "このスライドを消す" }).click();
    await page.getByRole("button", { name: /消す|OK|削除/ }).last().click();
    await root.getByText("伝えたいことを、スライドに").waitFor();
    await shot("empty");
    await root.locator("[data-act=draft]").click();
    const draft = page.locator("#screenChat textarea").last();
    await draft.waitFor();
    assert.match(await draft.inputValue(), /材料（資料・メモ・タスク）：/);
    await shot("draft");

    // English, in a new browser: the headless shell runs as one process and holds one context
    write(saved);
    const ui = path.join(ws, "data/ui.yaml");
    fs.writeFileSync(ui, fs.readFileSync(ui, "utf8").replace("language: ja", "language: en"));
    execFileSync("python3", [path.join(app, "tools/tasks.py"), "build"], { cwd: ws, env: { ...process.env, BRIDGE_HOME: ws, HOME: home, PYTHONUSERBASE: pythonLibs }, stdio: "ignore" });
    await browser.close();
    browser = await launchChromium();
    const en = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: "en-US", reducedMotion: "reduce" });
    en.on("pageerror", (e) => errors.push(e.stack || e.message));
    await en.goto(origin + "/#/slide-deck");
    await en.waitForSelector(".sld-app .sld-work");
    assert.equal(await en.evaluate(() => document.documentElement.lang), "en");
    await en.locator(".sld-top").getByRole("button", { name: "Slide show" }).waitFor();
    await en.locator(".sld-top").getByRole("button", { name: /Ask AI to export/ }).waitFor();
    await en.locator("#packAiBtn").click();
    const enChat = en.locator("#screenChat");
    await enChat.locator(".chat-input").waitFor();
    assert.match(await enChat.locator(".chat-input").getAttribute("placeholder"), /pitch deck/);
    await enChat.locator("[data-screen-options]").click();
    await en.getByRole("menuitem", { name: "Create a deck with a form" }).waitFor();
    await en.keyboard.press("Escape");
    await enChat.locator("[data-screen-fold]").click();
    await en.locator('.sld-app .sld-edit').first().click();
    await en.keyboard.press("Control+a");
    await en.locator(".sc-editor [data-sc=align]").click();
    assert.doesNotMatch(await en.locator(".sc-editor").innerText(), /[ぁ-んァ-ヶ一-龥]/);
    await en.locator('.sc-editor [data-sc=close]').click();
    for (const tile of await en.locator(".sld-pages .sld-tile").all()) {
      await tile.click();
      const left = (await en.locator(".sld-app").innerText()).match(/.*[ぁ-んァ-ヶ一-龥].*/);
      assert.equal(left, null, "untranslated text: " + left?.[0]);
    }
    await en.locator(".sld-stage .sld-frame").getByText("Please approve").waitFor();   // its picture is missing: drawn instead
    if (shots) await en.screenshot({ path: path.join(shots, "english.png"), fullPage: true });
    assert.deepEqual(errors, []);
    console.log("ok: slide-deck screen");
  } catch (e) {
    console.error(log);
    throw e;
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
