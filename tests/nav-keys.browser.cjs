// node tests/nav-keys.browser.cjs <playwright-core> <headless shell or -> [origin]
// A screen keeps its key: hiding one, adding one and reloading move no other.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem("focus-tour-off", "1"));
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    const load = async () => { await page.goto(origin + "/#/people"); await page.reload(); await page.locator('#view[data-route="people"]').waitFor(); };
    const keys = () => page.evaluate(() => Object.fromEntries(NAV_KEY_LIST.map(([k, r]) => [r, k])));
    const saved = (test) => page.waitForFunction(test, null, { timeout: 8000 });

    await load();
    await saved(() => Object.keys(D.ui.nav_keys).length > 3);
    const first = await keys();
    const before = await page.evaluate(() => ({ nav_hidden: D.ui.nav_hidden, nav_keys: D.ui.nav_keys }));
    const [gone, next] = Object.keys(first).filter((r) => /^\d$/.test(first[r]) && r !== "people");
    const without = { ...first };
    delete without[gone];

    await page.evaluate((r) => setNavItemVisible(r, false), gone);
    assert.deepEqual(await keys(), without, "hiding a screen moves no other key");
    await load();
    assert.deepEqual(await keys(), without, "nor does the next load");
    assert.equal(await page.evaluate((k) => NAV_KEYS[k], first[gone]), undefined);
    // The number still opens the same screen
    await page.keyboard.press(first[next]);
    await page.waitForFunction((r) => document.getElementById("view").dataset.route === navTarget(r), next);

    // A new screen at the top of the sidebar takes a free key and is remembered
    await page.evaluate(() => { packView({ route: "key-test", title: "Test", group: "plan", render: () => "" }); applyNav(); });
    const { "key-test": added, ...others } = await keys();
    assert.deepEqual(others, without);
    assert.ok(added === undefined || added !== first[gone] || Object.keys(first).length >= 25, "the hidden screen keeps its key while others are free");
    if (added) await saved(() => D.ui.nav_keys["key-test"]);

    await page.evaluate((r) => setNavItemVisible(r, true), gone);
    if (added !== first[gone]) assert.equal((await keys())[gone], first[gone], "shown again: the same key");
    await page.evaluate((b) => api("/api/ui", b), before);
    assert.deepEqual(errors, []);
    console.log("nav-keys: ok");
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
