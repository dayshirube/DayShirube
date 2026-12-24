// Usage: node tests/pack-wait.browser.cjs <playwright-core> <test Chromium or -> [screenshot dir]
// Waits that a pack draws nothing for (js/core/loading.js loadingWait): a press answered late shows "Loading…" or "Saving…";
// a fast answer, a poll nobody pressed for, and a wait with a shape of its own do not.
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const launch = require("./browser-launch.cjs"), startFixture = require("./mobile-fixture.cjs");

const PAGE = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/pack-ui.css"><script src="/pack-sdk.js"></script><script src="/pack-ui.js"></script>
<main id="app"><button id="read" class="ds-btn">Read</button><button id="save" class="ds-btn">Save</button><button id="shape" class="ds-btn">Shape</button><button id="edit" class="ds-btn">Edit</button><div id="out"></div></main>
<script>const out = document.getElementById("out"), get = () => DayShirube.call("store.get");
read.onclick = async () => { await get(); await get(); out.textContent = "read"; };
save.onclick = async () => { await DayShirube.call("store.set", { value: { n: 1 }, expected: await get() }); out.textContent = "saved"; };
shape.onclick = async () => { out.innerHTML = DSUI.loading("rows"); await get(); out.textContent = "drawn"; };
edit.onclick = () => DSUI.dialog({ title: "Edit", fields: [{ name: "a", label: "A", value: "x" }], onSave: () => get() });
window.poll = get;</script>`;

(async () => {
  const shots = process.argv[4], dir = fs.mkdtempSync(path.join(os.tmpdir(), "pack-wait-")), pack = path.join(dir, "wait-probe");
  fs.mkdirSync(pack);
  fs.writeFileSync(path.join(pack, "index.html"), PAGE);
  fs.writeFileSync(path.join(pack, "pack.yaml"), "id: wait-probe\nname: Wait probe\ndescription: test\nversion: \"0.1.0\"\nscreens:\n  - {route: wait-probe, title: Wait probe, file: index.html, group: work}\npermissions: [records]\n");
  const plain = path.join(dir, "wait-plain"); fs.cpSync(pack, plain, { recursive: true });   // knows only pack-sdk.js
  fs.writeFileSync(path.join(plain, "pack.yaml"), fs.readFileSync(path.join(pack, "pack.yaml"), "utf8").replaceAll("wait-probe", "wait-plain"));
  fs.writeFileSync(path.join(plain, "index.html"), '<!doctype html><meta charset="utf-8"><script src="/pack-sdk.js"></script><p id="out"></p><script>DayShirube.call("store.get").then(() => { out.textContent = "read"; });</script>');
  const fx = await startFixture({ packs: { "wait-probe": pack, "wait-plain": plain }, officialPacks: ["calendar"] });
  let browser;
  try {
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1100, height: 760 }, locale: "ja-JP", colorScheme: process.env.SCHEME || "light" });
    page.setDefaultTimeout(12000);
    const errors = []; page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => { try { localStorage.setItem("focus-tour-off", "1"); } catch {} });
    let wait = 0;
    await page.route(/\/api\/(pack-store|daily)/, async (route) => { if (wait) await new Promise((done) => setTimeout(done, wait)); await route.continue().catch(() => {}); });
    await page.goto(`${fx.origin}/#/wait-probe`, { waitUntil: "domcontentloaded" });
    const frame = page.frameLocator("iframe[data-pack-frame='wait-probe']"), mark = frame.locator(".wait-mark"), out = frame.locator("#out");
    await frame.locator("#read").waitFor();
    // Record every mark that ever comes up
    await frame.locator("body").evaluate(() => { window.marks = []; new MutationObserver((l) => l.forEach((m) => m.addedNodes.forEach((n) => n.classList?.contains("wait-mark") && marks.push(1)))).observe(document.body, { childList: true }); });
    const marks = () => frame.locator("body").evaluate(() => marks.length);
    await page.waitForTimeout(1400);

    // Fast: nothing
    await frame.locator("#read").click(); await out.getByText("read").waitFor(); await page.waitForTimeout(800);
    assert.equal(await marks(), 0, "a fast answer shows nothing");

    // A press answered late: one mark for a chain of requests, gone when they end
    wait = 1100;
    await frame.locator("#read").click(); await mark.getByText("読み込み中…").waitFor();
    const look = await mark.evaluate((el) => ({ turn: getComputedStyle(el, "::before").animationName, box: el.getBoundingClientRect().toJSON(), h: innerHeight, w: innerWidth }));
    assert.equal(look.turn, "wait-turn");
    assert.ok(Math.abs((look.box.top + look.box.bottom) / 2 - look.h / 2) < 2 && Math.abs(look.box.left + look.box.width / 2 - look.w / 2) < 2, JSON.stringify(look));
    if (shots) await page.screenshot({ path: path.join(shots, "wait-read.png") });
    await out.getByText("read").waitFor(); await mark.waitFor({ state: "detached" });
    assert.equal(await marks(), 1, "one mark for the whole chain");

    await frame.locator("#save").click(); await mark.getByText("保存中…").waitFor();
    await out.getByText("saved").waitFor(); await mark.waitFor({ state: "detached" });

    // The screen draws a shape: the mark stays away
    const before = await marks();
    await frame.locator("#shape").click(); await out.getByText("drawn").waitFor(); await page.waitForTimeout(400);
    assert.equal(await marks(), before + 1, "the shape has the only mark");

    // Nobody pressed
    await page.waitForTimeout(1400);
    await frame.locator("body").evaluate(() => poll());
    assert.equal(await marks(), before + 1, "a poll stays silent");

    // Above an open dialog
    await frame.locator("#edit").click(); await frame.locator(".ds-modal [data-r='1']").click(); await mark.waitFor();
    assert.ok(await mark.evaluate((el) => el.matches(":popover-open")));
    if (shots) await page.screenshot({ path: path.join(shots, "wait-dialog.png") });
    await mark.waitFor({ state: "detached" });

    // A page that reads as it opens, long after its scripts came
    await page.route("**/pack-frame/wait-probe/index.html*", async (route) => {
      const answer = await route.fetch(); await route.fulfill({ response: answer, body: (await answer.text()).replace("window.poll = get;", "setTimeout(get, 1600);") });
    });
    await page.goto("about:blank"); await page.goto(`${fx.origin}/#/wait-probe`, { waitUntil: "domcontentloaded" });
    await mark.waitFor(); await mark.waitFor({ state: "detached" });

    // A page without pack-ui.js: the mark comes with pack-sdk.js
    await page.evaluate(() => { location.hash = "#/wait-plain"; });
    const bare = page.frameLocator("iframe[data-pack-frame='wait-plain']").locator(".wait-mark");
    await bare.getByText("読み込み中…").waitFor();
    assert.notEqual(await bare.evaluate((el) => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)");
    await bare.waitFor({ state: "detached" });

    // The app's own packs: a press in the screen counts, one beside it does not
    await page.evaluate(() => { location.hash = "#/calendar"; });
    await page.locator('#view[data-route="calendar"]').waitFor(); await page.waitForTimeout(1500);
    const ask = (selector) => page.evaluate((s) => { document.querySelector(s).dispatchEvent(new Event("change", { bubbles: true })); return void api("/api/daily").catch(() => {}); }, selector);
    await ask("#view"); await page.locator(".wait-mark").waitFor(); await page.locator(".wait-mark").waitFor({ state: "detached" });
    await page.waitForTimeout(1300);
    await ask("body"); await page.waitForTimeout(900);
    assert.equal(await page.locator(".wait-mark").count(), 0, "a press outside the screen");
    assert.deepEqual(errors, []);
    console.log("pack-wait: ok");
  } finally { await browser?.close(); await fx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
