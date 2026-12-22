// DAYSHIRUBE_PIPE_SERVER="tests/code-viewer-server.py --chat-agents --bookkeeping --bookkeeping-entry" \
//   node tests/chat-guide-panel.browser.cjs <playwright-core> - http://127.0.0.1:8976 [folder for screenshots]
// A guide in the real bookkeeping pack beside the chat, while data arrives from other work: the pack is not loaded again,
// the light stays, and a step waits for the person's press.
const assert = require("node:assert/strict");
const path = require("node:path");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  let page;
  try {
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const shot = async (name) => { if (process.argv[5]) await page.screenshot({ path: path.join(process.argv[5], name + ".png") }); };
    await page.route((url) => url.pathname === "/api/chat", (route) => route.fulfill({ json: {
      agents: [{ id: "claude", label: "Claude Code", ok: true, models: [], modes: [] }], sessions: [{ id: "a", title: "a", agent: "claude" }], cli: true, history: [], ok: true,
    } }));
    let packLoads = 0, screenLoads = 0;
    page.on("framenavigated", (f) => { if (f.url().includes("/pack-frame/bookkeeping/")) packLoads++; else if (f.url().includes("column=1")) screenLoads++; });
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat", { timeout: 40000 });
    await page.waitForFunction(() => CH.restored);

    const spec = { title: "取り込みを点検する", screen: "bookkeeping", steps: [
      { go: ["記帳", "受信箱"], target: "取得・接続設定", say: "このボタンを押して、設定の窓を開きます" },
      { target: "保存せずに点検", say: "ここを押します" },
    ] };
    const update = () => page.evaluate(() => { const d = structuredClone(D); d.capacity = { ...d.capacity, note: Math.random() }; shareScreenColumnData(window, d); });
    await page.evaluate((s) => { chatGuide.start(s, 0); }, spec);
    const side = page.locator(".chp-screen-frame").contentFrame();
    const inPack = side.locator("iframe[data-pack-frame]").contentFrame();
    const words = inPack.locator('[data-guide-ui="1"][role="dialog"]');
    await words.getByText("このボタンを押して").waitFor({ timeout: 40000 });   // the inbox asks the Mac add-on first, which is not here
    const pack = () => page.frames().find((f) => f.url().includes("/pack-frame/bookkeeping/"));
    const lit = () => pack().waitForFunction(() => {
      const ring = document.querySelector('[data-guide-ui="1"][aria-hidden="true"]'), at = document.querySelector('[data-in="settings"]')?.getBoundingClientRect();
      const r = ring?.getBoundingClientRect();
      return at && ring?.style.opacity === "1" && r.top < at.top && r.bottom > at.bottom && r.left < at.left && r.right > at.right && ring.textContent === "ここを押す";
    }, null, { polling: 50 });
    await lit();
    await page.waitForTimeout(800);
    await shot("guide-step1");

    // Data from another chat arrives, twice: the pack stays as it is, and so does the light
    const before = [packLoads, screenLoads];
    for (let i = 0; i < 2; i++) { await update(); await page.waitForTimeout(700); }
    assert.deepEqual([packLoads, screenLoads], before, "new data does not load the pack again");
    await lit();
    // Even a redraw that is forced keeps the frame the guide is in
    await side.locator("body").evaluate(() => render(false));
    await page.waitForTimeout(400);
    assert.deepEqual([packLoads, screenLoads], before, "a redraw keeps the frame while the guide is on");

    // Starting again goes on in the open screen
    await page.evaluate((s) => { chatGuide.start(s, 0); }, spec);
    await page.waitForTimeout(600);
    await lit();
    assert.deepEqual([packLoads, screenLoads], before, "the open screen is used as it is");

    // The step is over when the person presses the place: no "next", and nothing about step 2 before its place is there
    assert.equal(await words.getByRole("button", { name: "次へ" }).count(), 0);
    await words.getByRole("button", { name: "飛ばす" }).waitFor();
    await inPack.locator("p, b").first().click({ force: true });
    await page.waitForTimeout(500);
    assert.match(await words.textContent(), /1 \/ 2/, "a press elsewhere does not move on");
    await inPack.locator('[data-in="settings"]').click();
    await words.getByText("場所が開くのを待っています").waitFor();
    assert.doesNotMatch(await words.textContent(), /ここを押します/);
    await side.locator("body").evaluate((body) => {
      body.insertAdjacentHTML("beforeend", '<dialog id="over" class="ds-card" style="width:520px;margin:auto"><b>受信箱の設定</b><p>接続状態を確認中…</p></dialog>');
      body.querySelector("#over").showModal();
    });
    // The dialog covers the pack: the words come up on it at once, also while its button is not there, and say so when it stays away
    const inDialog = side.locator('#over [data-guide-ui="1"][role="dialog"]');
    await inDialog.getByText("場所が開くのを待っています").waitFor();
    await words.waitFor({ state: "detached" });
    await inDialog.getByText("見当たりません").waitFor();
    await inDialog.getByRole("button", { name: "完了" }).click({ trial: true });   // on top, and a way out
    await page.waitForTimeout(400);
    await shot("guide-missing");
    await side.locator("#over p").evaluate((p) => p.insertAdjacentHTML("afterend", '<button class="ds-btn">保存せずに点検</button>'));
    await inDialog.getByText("ここを押します").waitFor();
    await page.waitForTimeout(900);
    await shot("guide-step2");
    await side.locator("#over > button").click();
    await page.waitForFunction(() => !document.querySelector(".chat-guide.is-running"));
    await inDialog.waitFor({ state: "detached" });

    // The lit place opens a list: the light takes it in, the words move out of its way, and picking does not end the step
    await side.locator("body").evaluate(() => document.getElementById("over").remove());
    await page.evaluate((s) => { chatGuide.start(s, 0); }, { title: "月", screen: "bookkeeping", steps: [{ target: { selector: ".ds-month" }, say: "月を変えます" }, { say: "次です" }] });
    await words.getByText("月を変えます").waitFor();
    await inPack.locator(".ds-month .ds-pick-btn").click();
    await pack().waitForFunction(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect();
      const menu = box(".ds-month .ds-pick-menu"), say = box('[data-guide-ui="1"][role="dialog"]'), ring = box('[data-guide-ui="1"][aria-hidden="true"]');
      const apart = say.top >= menu.bottom || say.bottom <= menu.top || say.left >= menu.right || say.right <= menu.left;
      return menu.height > 100 && apart && ring.top <= menu.top && ring.bottom >= menu.bottom && ring.right >= menu.right;
    }, null, { polling: 50 });
    await page.waitForTimeout(600);
    await shot("guide-month");
    await inPack.locator(".ds-month [data-v]").nth(9).click();
    await inPack.locator(".ds-month .ds-pick-btn").getByText("10月").waitFor();
    assert.match(await words.textContent(), /月を変えます/);
    await page.evaluate(() => chatGuide.stop());

    // A frame that is rebuilt all the same: the guide goes on in the new one
    await page.evaluate((s) => { chatGuide.start(s, 0); }, spec);
    await lit();
    await side.locator("body").evaluate(() => { const f = document.querySelector("iframe[data-pack-frame]"), n = f.cloneNode(); n.removeAttribute("data-guiding"); n.dataset.guideAck = ""; delete n.dataset.packLoads; f.replaceWith(n); });
    await page.waitForTimeout(1500);
    await lit();
    await page.evaluate(() => chatGuide.stop());
    await words.waitFor({ state: "detached" });
    assert.equal(await side.locator("iframe[data-guiding]").count(), 0);
    assert.deepEqual(errors, []);
    console.log("chat guide beside the chat: ok");
  } catch (e) {
    if (process.argv[5]) await page?.screenshot({ path: path.join(process.argv[5], "failed.png") });
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
