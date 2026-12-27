// node tests/wardrobe-finish.browser.cjs <playwright-core> <Chromium> [folder for pictures]
// A stand-in draws the picture. With DAYSHIRUBE_WARDROBE_FINISH=<prepared home> the real AI runs (Mac, outside the sandbox).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const launch = require("./browser-launch.cjs");
const { ownHome } = require("./own-home.cjs");
const {startPipe} = require("./pipe-fixture.cjs");

if (process.platform !== "darwin") { console.log("skipped: Mac only"); process.exit(0); }
(async () => {
  const core = path.resolve(__dirname, ".."), pictures = process.argv[4], real = process.env.DAYSHIRUBE_WARDROBE_FINISH;
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wardrobe-finish-")));
  const ws = path.join(temp, "ws"), home = real || path.join(temp, "home"), assets = path.join(core, "packs/wardrobe/assets");
  let pipe, browser;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, {recursive:true});
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({installed_official:["wardrobe"], enabled:[], catalogs:[]}));
    if (!real) {
      fs.mkdirSync(path.join(home, "python/bin"), {recursive:true});
      const python = execFileSync("python3", ["-c", "import sys;print(sys.executable)"]).toString().trim();
      fs.writeFileSync(path.join(home, "python/bin/python3"), `#!/bin/sh
exec "${python}" -I -c 'import json,shutil,sys,time
_,worker,home,job,progress,out=sys.argv[1:]
for n in range(1,7):
    open(progress,"w").write(json.dumps({"step":"run","done":n,"total":12})); time.sleep(.5)
shutil.copy(json.load(open(job))["person"],out)
open(progress,"w").write(json.dumps({"step":"done","done":12,"total":12}))' "$@"
`, {mode:0o755});
    }
    const port = 8993;
    pipe = await startPipe(path.join(core, "tools/tasks.py"), ["serve", String(port)], {cwd:ws, port,
      env:{...ownHome(), BRIDGE_HOME:ws, DAYSHIRUBE_WARDROBE_FINISH:home, PYTHONDONTWRITEBYTECODE:"1"}});
    browser = await launch(["--enable-unsafe-swiftshader", "--use-angle=swiftshader"]);
    const page = await browser.newPage({viewport:{width:Number(process.env.WIDTH) || 1390, height:Number(process.env.HEIGHT) || 1050}, deviceScaleFactor:pictures ? 2 : 1, locale:"ja-JP", reducedMotion:"reduce", colorScheme:process.env.SCHEME || "light"});
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem("focus-edit", "on"));
    await page.goto(pipe.origin + "/#/today");
    await page.mouse.move(3, 220);
    await page.locator('#nav a[data-route="wardrobe"]').click();
    await page.mouse.move(700, 500);
    const root = page.locator(".wd-app"), dialog = page.locator(".wf-finish-dialog"), entry = root.locator("[data-wf-finish]");
    const shot = async name => { if (pictures) { fs.mkdirSync(pictures, {recursive:true}); await page.screenshot({path:path.join(pictures, name + ".png")}); } };
    const settled = () => root.locator(".wf-stage[aria-busy='false']").waitFor();
    const slow = {timeout:real ? 400000 : 20000};
    await root.locator('[data-wd-tabs] [data-v="studio"]').click();
    await settled();

    if (!real) {   // before the AI is there
      await entry.click();
      await dialog.getByRole("button", {name:"準備する", exact:true}).waitFor();
      assert.match(await dialog.textContent(), /約2\.5GB/);
      await shot("setup");
      await dialog.locator("[data-wf-close]").click();
      fs.writeFileSync(path.join(home, "ready"), execFileSync("python3", ["-c", "import sys;sys.path.insert(0,'tools');import wardrobe_finish_setup as s;print(s.VERSION,end='')"], {cwd:core}));
    }
    // The sample look: shirt, trousers, jacket, shoes. The jacket and the shoes stay out.
    await entry.click();
    const start = dialog.getByRole("button", {name:"仕上げる", exact:true});
    await start.waitFor();
    assert.match(await dialog.textContent(), /入らないもの：コットンワークジャケット、レザーのペニーローファー/);
    assert.equal(await dialog.getByRole("button", {name:"後ろ", exact:true}).isDisabled(), true);
    await start.click();
    await dialog.getByRole("progressbar").waitFor();
    await page.waitForFunction(() => /着目/.test(document.querySelector(".wf-finish-dialog").textContent), null, slow);
    await shot("running");
    await dialog.locator("[data-wf-close]").click();   // it goes on without the window
    await page.waitForFunction(() => /仕上げ中 \d+%/.test(document.querySelector("[data-wf-finish]").textContent));
    await page.getByText("写真が仕上がりました").waitFor(slow);
    assert.equal((await entry.textContent()).trim(), "写真で仕上げる");
    await entry.click();
    const done = dialog.locator(".wf-finish-photo.done img");
    await done.waitFor();
    assert.ok(await done.evaluate(async img => { await img.decode(); return img.naturalWidth; }) > 100);
    assert.match(await dialog.textContent(), /AI が作ったイメージ/);
    await shot("done");
    await dialog.getByRole("button", {name:"この写真を消す"}).click();
    await page.getByRole("button", {name:"消す", exact:true}).last().click();
    await start.waitFor();
    await dialog.locator("[data-wf-close]").click();

    // The person's own clothes, with a photo of the back.
    await root.getByRole("button", {name:"自分の服", exact:true}).click();
    await root.getByRole("button", {name:"服を登録", exact:true}).first().click();
    const form = page.locator(".wdc-dialog");
    await form.locator("[name=name]").fill("緑の上着");
    await form.locator("[name=category]").selectOption("outer");
    await form.locator("[name=photoFile]").setInputFiles(path.join(assets, "work-jacket.webp"));
    await page.waitForFunction(() => document.querySelector(".wdc-dialog [data-wde-preview] img") && !document.querySelector("[data-wde-save]").disabled);
    await form.locator("[name=backFile]").setInputFiles(process.env.BACK_PHOTO || path.join(assets, "work-jacket.webp"));
    await form.locator(".wdc-back-thumb img").waitFor();
    await shot("editor");
    await form.locator("[data-wde-save]").click();
    await form.waitFor({state:"detached"});
    await root.locator('[data-wd-tabs] [data-v="studio"]').click();
    await root.locator("[data-wf-photos]").click();
    for (const side of ["front", "back"]) {
      await page.locator(`[data-wf-photo=${side}]`).setInputFiles(path.join(assets, `model-${side}.webp`));
      await page.locator(`[data-wf-clear=${side}]`).waitFor();
      await page.waitForFunction(() => !document.querySelector("[data-wf-done]").disabled);
    }
    await page.locator("[data-wf-done]").click();
    await settled();
    await root.locator("[data-wf-add]").click();
    await page.locator("dialog [data-wf-item]").first().click();
    await settled();
    await entry.click();
    await start.waitFor();
    await dialog.getByRole("button", {name:"後ろ", exact:true}).click();
    await start.click();
    await done.waitFor(slow);
    await shot("back");
    assert.deepEqual(errors, []);
    console.log("ok");
  } catch (error) {
    console.error(error); process.exitCode = 1;
  } finally {
    await browser?.close(); await pipe?.close();
    fs.rmSync(temp, {recursive:true, force:true});
  }
})();
