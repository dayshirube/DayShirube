// The "Disk" tab: first visit, measuring, the largest places, going into a folder, and asking the AI.
// node tests/pc-disk.browser.cjs <playwright-core> - http://127.0.0.1:8976 [folder for screenshots]
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const GB = 1048576, H = "/Users/user";
const item = (path, gb, kind = "", care = "", diff = 0, more = true) => ({ path: H + path, name: path.split("/").pop(), short: "~" + path, kb: gb * GB, kind, care, diff: diff * GB, more, keep: null });

async function run() {
  const origin = process.argv[4] || "http://127.0.0.1:8976", shots = process.argv[5];
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = [], posts = [];
    let measured = false, polls = 0, failed = "", auto = true, keep = null;
    page.on("pageerror", (e) => errors.push(e.message));
    const disk = { total: 460 * GB, free: 69 * GB, used: 391 * GB };
    const top = [{ ...item("", 275, "", "", 12), name: "sample" }, { ...item("", 18, "", "", 0), path: "/Applications", name: "Applications", short: "/Applications" }];
    const view = (path) => {
      if (!measured) return { scanning: false, progress: 0, failed: "", disk };
      const inside = path === H + "/work";
      return { scanning: false, progress: 1, failed, disk, at: new Date().toISOString(), seconds: 32, denied: 12, skipped: ["~/Library/CloudStorage"],
        capacity: { at: 1798423200, free: 48 * GB, total: disk.total, limit: 50 * GB, days: 30,
          samples: [72, 70, 71, 69, 67, 59, 57, 53, 54, 52].map((free, i) => [1798423200 - (10 - i) * 3600, free * GB]) },
        groups: { video: [item("/Movies", 0.25)], models: [item("/.ollama/models", 19)], temp: [] },
        prev: { at: new Date(Date.now() - 6 * 864e5).toISOString(), used: 379 * GB },
        auto, remake: [{ kind: "cache", count: 3, kb: 18 * GB }, { kind: "packages", count: 16, kb: 10.5 * GB }],
        hot: [{ ...item("/.tart/vms", 26, "vm", "app"), keep }, item("/Library/Caches", 18, "cache", "redo", 3.4), item("/work/web/.worktrees", 10.5, "worktree", "check", -2), item("/work/<b>odd</b>", 7)],
        folder: inside ? { path, trail: [{ path: H, name: "~" }, { path, name: "work" }], kb: 75 * GB, items: [item("/work/web", 60, "", "", 5), item("/work/notes", 9, "", "", 0, false)], rest: 6 * GB }
          : { path: "", trail: [], kb: disk.used, items: top, rest: 20 * GB } };
    };
    await page.route((u) => u.pathname === "/api/pc/disk", (route) => {
      const req = route.request();
      if (req.method() === "POST") {
        const body = req.postDataJSON(); posts.push(body);
        if (body.action === "auto") auto = body.on;
        if (body.action === "keep") keep = body.on ? { own: true, note: "", grown: 0 } : null;
        if (body.action === "scan") { polls = 0; return route.fulfill({ json: { ...view(""), scanning: true, progress: 0 } }); }
        return route.fulfill({ json: view("") });
      }
      if (posts.some((p) => p.action === "scan") && !measured) {
        if (++polls < 3) return route.fulfill({ json: { ...view(""), scanning: true, progress: polls * 0.4 } });
        measured = true;
      }
      return route.fulfill({ json: view(new URL(req.url()).searchParams.get("path") || "") });
    });
    const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

    await page.goto(origin + "/#/pc-disk");
    const start = page.locator("#view [data-pc-disk-scan]");
    await start.waitFor();
    assert.equal(posts.length, 0, "nothing is measured before the button is pressed");
    await shot("first");
    await start.click();
    await page.locator("[data-pc-disk-progress]").waitFor();
    await page.waitForFunction(() => /40/.test(document.querySelector("[data-pc-disk-progress]")?.textContent || ""));
    await shot("measuring");

    const rows = page.locator(".pc-disk-list").first().locator(".pc-disk-row");
    await rows.first().waitFor();
    assert.equal(await rows.count(), 4);
    assert.match(await rows.nth(1).innerText(), /18\.0 GB[\s\S]*\+3\.4 GB/);
    assert.match(await rows.nth(3).innerText(), /<b>odd<\/b>/, "folder names are text, not HTML");
    assert.equal(await page.locator(".pc-disk-folder [data-pc-disk-keep]").count(), 0, "the whole home folder cannot be left out");
    assert.match(await page.locator(".pc-disk-trend").innerText(), /50.*GB/);
    assert.match(await page.locator(".pc-disk-trend").innerText(), /−24.0 GB/);
    assert.equal(await page.locator(".pc-disk-plot path").count(), 1);
    const group = page.locator(".pc-disk-groups details").first();
    await group.locator("summary").click();
    assert.match(await group.innerText(), /Movies.*256 MB/);
    await group.locator("summary").click();
    await shot("light");

    await page.evaluate((path) => pcDiskLoad(path), H + "/work");
    await page.locator(".pc-disk-trail [aria-current]", { hasText: "work" }).waitFor();
    assert.equal(await page.locator(".pc-disk-folder .pc-disk-row").count(), 3);
    assert.equal(await page.locator(".pc-disk-folder button.pc-disk-name").count(), 1, "a folder with nothing inside to show is not a button");
    await page.locator(".pc-disk-trail button").first().click();
    await page.waitForFunction(() => document.querySelectorAll(".pc-disk-trail button").length === 0);

    await rows.first().locator("[data-pc-disk-reveal]").click();
    await page.waitForFunction(() => true);
    assert.deepEqual(posts.at(-1), { action: "reveal", path: H + "/.tart/vms" });

    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await page.waitForTimeout(500);
    await shot("dark");
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.querySelector("#view").scrollWidth <= document.querySelector("#view").clientWidth + 1), "no sideways scrolling on a narrow window");
    await page.locator(".pc-overview").evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
    await shot("narrow");
    await page.setViewportSize({ width: 1280, height: 900 });

    // A failed measurement says so and leaves the last result on the page
    await page.evaluate(() => { PC_DISK.data.scanning = true; });
    failed = "boom";
    await page.evaluate(() => pcDiskLoad(""));
    await page.locator("text=/boom/").waitFor();
    assert.equal(await rows.count(), 4);
    failed = "";

    // Weekly measuring can be switched off, and a kept place stays out of the request until it grows
    const weekly = page.locator("[data-pc-disk-auto]");
    assert.equal(await weekly.getAttribute("aria-pressed"), "true");
    await weekly.click();
    await page.locator('[data-pc-disk-auto][aria-pressed="false"]').waitFor();
    assert.deepEqual(posts.at(-1), { action: "auto", on: false });
    const draft = () => page.evaluate(() => pcDiskAsk(PC_DISK.data));
    assert.match(await draft(), /\.tart\/vms/);
    await rows.first().locator("[data-pc-disk-keep]").click();
    await rows.first().locator('[data-pc-disk-keep][aria-pressed="true"]').waitFor();
    assert.deepEqual(posts.at(-1), { action: "keep", path: H + "/.tart/vms", on: true });
    assert.doesNotMatch(await draft(), /\.tart\/vms/);
    assert.match(await draft(), /disk-cleanup[\s\S]*16[\s\S]*10\.5 GB/);
    await shot("kept");
    keep = { own: true, note: "original", grown: 5 * GB };
    await page.evaluate(() => pcDiskLoad(""));
    await rows.first().locator(".ds-tag.warn", { hasText: "5.0 GB" }).waitFor();
    assert.match(await draft(), /\.tart\/vms/, "a kept place that grew is worth asking about again");

    await page.locator("[data-pc-disk-ask]").click();
    await page.waitForFunction(() => /\.tart\/vms: 26\.0 GB/.test(document.querySelector("#screenChat .chat-input")?.value || ""));
    await shot("ask");
    // WSL has two disks to choose from, and each asks for its own figures
    const drives = [];
    await page.unroute((u) => u.pathname === "/api/pc/disk").catch(() => {});
    await page.route((u) => u.pathname === "/api/pc/disk", (route) => {
      const drive = new URL(route.request().url()).searchParams.get("drive") || "";
      drives.push(drive);
      return route.fulfill({ json: { scanning: false, progress: 0, failed: "", disk, wsl: "Ubuntu", drive } });
    });
    await page.evaluate(() => { PC_DISK.data = null; location.hash = "#/pc-disk?drive=c"; });
    const chosen = page.locator('.pc-disk-which [aria-current="page"]');
    await page.waitForFunction(() => /drive=c/.test(document.querySelector('.pc-disk-which [aria-current="page"]')?.getAttribute("href") || ""));
    assert.equal(drives.at(-1), "c");
    await page.locator('.pc-disk-which a:not([aria-current])').click();
    await page.waitForFunction(() => document.querySelector('.pc-disk-which [aria-current="page"]')?.getAttribute("href") === "#/pc-disk");
    assert.equal(await chosen.count(), 1);
    assert.equal(drives.at(-1), "");
    assert.deepEqual(errors, []);
    console.log("pc-disk: ok");
  } finally { await browser.close(); }
}
run().catch((e) => { console.error(e); process.exit(1); });
