// node tests/chat-guide.browser.cjs <playwright-core> <headless shell or ->
// The guide runs inside a sandboxed pack frame: it presses tabs, lights up the place, waits for the person's press,
// then finds a field in the dialog that opens. It never presses anything else.
const assert = require("node:assert/strict");
const path = require("node:path");
const launchChromium = require("./browser-launch.cjs");

const PACK = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/pack-ui.css">
<script src="/pack-sdk.js"></script><script src="/js/core/guide-runner.js"></script><script src="/pack-ui.js"></script>
<body><div id="tabs"></div><div id="view"></div><script>
  const items = ["承認待ち", "受信箱", "仕訳帳", "証憑", "照合", "申告"].map((label, i) => ({ value: "p" + i, label }));
  let tab = "p0";
  const tabs = DSUI.tabs(document.getElementById("tabs"), { items, value: tab,
    groups: [{ label: "記帳", values: ["p0", "p1", "p2", "p3"] }, { label: "決算・申告", values: ["p4", "p5"] }],
    onChange: (v) => { tab = v; draw(); } });
  window.saved = 0;
  function draw() {
    document.getElementById("view").innerHTML = tab === "p2"
      ? '<div style="height:900px"></div><table><tr data-act="open"><td>12/17</td><td>開業費（37件）</td><td>208,270</td></tr></table>'
      : "<p>" + tab + "</p>";
  }
  draw();
  document.getElementById("view").addEventListener("click", (e) => {
    if (!e.isTrusted || !e.target.closest("[data-act]")) return;
    document.body.insertAdjacentHTML("beforeend", '<div class="dlg"><label>金額（税込）<input id="amount"></label><button id="save">訂正を記録</button></div>');
    document.getElementById("save").onclick = () => window.saved++;
  });
</script></body>`;

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const file = new URL(route.request().url()).pathname;
      if (["/pack-sdk.js", "/pack-ui.js", "/pack-ui.css", "/js/core/loading.js", "/loading.css", "/js/core/guide-runner.js"].includes(file))
        return route.fulfill({ path: path.join(__dirname, "../app", file) });
      if (file === "/pack-frame/demo/index.html") return route.fulfill({ contentType: "text/html; charset=utf-8", body: PACK });
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: `<script src="/js/core/guide-runner.js"></script>
        <div id="view" data-route="demo"><iframe name="dayshirube-lang=ja" sandbox="allow-scripts" data-pack-frame="demo"
          src="/pack-frame/demo/index.html" style="width:960px;height:640px;border:0"></iframe></div>` });
    });
    await page.goto("http://localhost/");
    const pack = page.frame({ url: "**/pack-frame/demo/index.html" });
    await pack.waitForFunction(() => window.guideRunner && document.querySelector("[data-group]"));

    const spec = { title: "開業費の訂正", screen: "demo", steps: [
      { go: ["記帳", "仕訳帳"], target: { text: "開業費（37件", in: "tr" }, say: "この行を押して訂正の画面を開きます", next: "click" },
      { target: { label: "金額（税込）" }, say: "208270 にします" },
    ] };
    await page.evaluate(() => { window.seen = []; });
    assert.equal(await page.evaluate((s) => guideRunner.run(s, { labels: { skip: "Skip" },
      onStep: (i) => window.seen.push(i), onEnd: () => window.seen.push("end") }), spec), true, "the pack frame takes the guide");

    // Step 1: the tab is pressed for the person, and the row lights up with the words next to it
    await pack.waitForFunction(() => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent === "仕訳帳");
    const bubble = pack.locator('[data-guide-ui][role="dialog"]');
    await bubble.getByText("この行を押して訂正の画面を開きます").waitFor();
    await pack.waitForFunction(() => {
      const ring = document.querySelector('[data-guide-ui][aria-hidden="true"]'), row = document.querySelector("tr[data-act]").getBoundingClientRect();
      const r = ring.getBoundingClientRect();
      return ring.style.opacity === "1" && Math.abs(r.top - (row.top - 5)) < 2 && r.width >= row.width && row.top >= 0 && row.bottom <= innerHeight;
    }, null, { polling: 50 });
    assert.equal(await pack.evaluate(() => document.querySelector(".dlg")), null, "the guide does not press the row itself");
    assert.match(await bubble.textContent(), /1 \/ 2/);
    assert.ok(await bubble.getByRole("button", { name: "Skip" }).isVisible(), "labels come from the app");

    // Step 2: the person presses the row; the guide moves on to the field in the dialog that opened
    await pack.locator("tr[data-act]").click();
    await bubble.getByText("208270 にします").waitFor();
    await pack.waitForFunction(() => {
      const ring = document.querySelector('[data-guide-ui][aria-hidden="true"]').getBoundingClientRect(), input = document.getElementById("amount").getBoundingClientRect();
      return Math.abs(ring.left - (input.left - 5)) < 2 && Math.abs(ring.top - (input.top - 5)) < 2;
    }, null, { polling: 50 });
    assert.equal(await pack.evaluate(() => window.saved), 0, "the guide never presses save");

    await bubble.getByRole("button", { name: "完了" }).click();
    await pack.waitForFunction(() => !document.querySelector("[data-guide-ui]"));
    await page.waitForFunction(() => window.seen.join() === "0,1,end");   // the chat card follows the steps in the pack frame

    // A place that is not on the screen yet: the words show, and the light comes when it appears
    await page.evaluate(() => guideRunner.run({ steps: [{ target: "あとで出る欄", say: "ここです" }] }));
    await bubble.getByText("待っています").waitFor();
    await pack.waitForFunction(() => document.querySelector('[data-guide-ui][role="dialog"]').textContent.includes("見当たりません"), null, { timeout: 9000 });
    await pack.evaluate(() => document.body.insertAdjacentHTML("beforeend", "<button>あとで出る欄</button>"));
    await pack.waitForFunction(() => document.querySelector('[data-guide-ui][aria-hidden="true"]').style.opacity === "1"
      && !document.querySelector('[data-guide-ui][role="dialog"]').textContent.includes("見当たりません"));
    await page.evaluate(() => guideRunner.stop());
    await pack.waitForFunction(() => !document.querySelector("[data-guide-ui]"));

    // The pack draws its page again after loading: the light returns to the new button, and stays with it
    const lit = () => pack.waitForFunction(() => {
      const ring = document.querySelector('[data-guide-ui][aria-hidden="true"]'), at = document.getElementById("settings")?.getBoundingClientRect();
      return at && ring?.style.opacity === "1" && Math.abs(ring.getBoundingClientRect().top - (at.top - 5)) < 2;
    }, null, { polling: 50 });
    const redraw = () => pack.evaluate(() => { document.getElementById("view").innerHTML = '<div style="height:120px"></div><button id="settings">取得・接続設定</button>'; });
    await redraw();
    await page.evaluate(() => { window.seen = [];
      guideRunner.run({ steps: [{ target: "取得・接続設定", say: "ここを押します", next: "click" }, { target: "保存せずに点検", say: "窓の中を押します" }] },
        { onStep: (i) => window.seen.push(i), onEnd: () => window.seen.push("end") }); });
    await lit();
    await pack.evaluate(() => { document.getElementById("view").innerHTML = "<p>読み込み中</p>"; });
    await page.waitForTimeout(400);
    await redraw();
    await lit();

    // An add-on opens its dialog in the app, over the pack: the guide goes on in it, returns when it closes, and comes again
    await page.evaluate(() => {
      document.body.insertAdjacentHTML("beforeend", '<p>保存せずに点検</p><dialog id="over"><button>保存せずに点検</button></dialog>');   // the chat beside it says the same words
      window.over = () => document.getElementById("over").showModal();
    });
    const inDialog = page.locator('#over [data-guide-ui="1"][role="dialog"]');
    await pack.locator("#settings").click();
    await bubble.getByText("待っています").waitFor();
    for (let round = 0; round < 2; round++) {
      await page.evaluate(() => window.over());
      await inDialog.getByText("窓の中を押します").waitFor();
      await page.waitForFunction(() => {
        const ring = document.querySelector('#over [data-guide-ui="1"][aria-hidden="true"]'), at = document.querySelector("#over button").getBoundingClientRect();
        return ring?.style.opacity === "1" && Math.abs(ring.getBoundingClientRect().top - (at.top - 5)) < 2;
      }, null, { polling: 50 });
      await pack.waitForFunction(() => !document.querySelector('[data-guide-ui="1"]'));
      if (round) break;
      await page.evaluate(() => document.getElementById("over").close());
      await bubble.getByText("待っています").waitFor();
    }
    assert.ok(!(await page.evaluate(() => window.seen)).includes("end"), "moving between the pack and the dialog is not the end");
    await page.locator("#over > button").click();   // the last step ends with the press itself
    await page.waitForFunction(() => window.seen.at(-1) === "end" && !document.querySelector("[data-guide-ui]"));
    await page.evaluate(() => document.getElementById("over").close());

    // A message from anything but the parent is ignored
    await pack.evaluate(() => window.postMessage({ dayshirube: 1, guide: { spec: { steps: [{ say: "偽物" }] } } }, "*"));
    await page.waitForTimeout(200);
    assert.equal(await pack.evaluate(() => document.querySelector("[data-guide-ui]")), null);
    // A modal dialog: the light and the words go above it, and their buttons can be pressed
    await page.setContent(`<script src="/js/core/guide-runner.js"></script><div id="view"><button id="open">コードを確かめる</button></div>
      <dialog id="dlg"><p>確認</p><button id="ok">許可する</button></dialog>
      <script>document.getElementById("open").onclick = () => document.getElementById("dlg").showModal();</script>`);
    await page.waitForFunction(() => window.guideRunner);
    await page.evaluate(() => { window.seen = []; guideRunner.run({ title: "許可", steps: [
      { target: "コードを確かめる", say: "確認画面を開きます", next: "click" },
      { target: "許可する", say: "ここで許可します" }, { say: "終わりです" }] },
      { onStep: (i) => window.seen.push(i), onEnd: () => window.seen.push("end") }); });
    const top = page.locator('[data-guide-ui][role="dialog"]');
    await top.getByText("確認画面を開きます").waitFor();
    await page.locator("#open").click();
    await top.getByText("ここで許可します").waitFor();
    assert.equal(await page.evaluate(() => document.querySelector('[data-guide-ui][role="dialog"]').parentElement.id), "dlg", "the words move into the dialog");
    await page.waitForFunction(() => {
      const ring = document.querySelector('[data-guide-ui][aria-hidden="true"]').getBoundingClientRect(), ok = document.getElementById("ok").getBoundingClientRect();
      return Math.abs(ring.left - (ok.left - 5)) < 2 && Math.abs(ring.top - (ok.top - 5)) < 2;
    }, null, { polling: 50 });
    await top.getByRole("button", { name: "飛ばす" }).click();   // fails when the dialog makes the words inert or covers them
    await top.getByText("終わりです").waitFor();
    await page.evaluate(() => document.getElementById("dlg").close());
    await page.waitForFunction(() => document.querySelector('[data-guide-ui][role="dialog"]')?.parentElement === document.body);
    await top.getByRole("button", { name: "完了" }).click();
    await page.waitForFunction(() => !document.querySelector("[data-guide-ui]"));
    assert.equal(await page.evaluate(() => window.seen.join()), "0,1,2,end");
    assert.equal(await page.evaluate(() => document.getElementById("dlg").open), false);

    // A step on another screen: the guide steps aside and hands the step back to the app, which opens that screen
    await page.evaluate(() => { window.away = []; window.ended = 0; guideRunner.run({ steps: [{ say: "ここで見ます" }, { say: "別の画面です", screen: "calendar" }] },
      { away: [1], onAway: (i) => window.away.push(i), onEnd: () => window.ended++ }); });
    await top.getByText("ここで見ます").waitFor();
    await top.getByRole("button", { name: "次へ" }).click();
    await page.waitForFunction(() => window.away.join() === "1" && !document.querySelector('[data-guide-ui="1"]'));
    assert.equal(await page.evaluate(() => window.ended), 0, "handing over is not the end");

    // The packs screen switches its pages with links in .pk-tabs: "go" presses them like any other tab
    await page.evaluate(() => {
      document.body.insertAdjacentHTML("beforeend", '<nav class="pk-tabs"><a href="#find" aria-current="page">見つける</a><a href="#create">作る</a></nav><p id="made"></p>');
      addEventListener("hashchange", () => { if (location.hash === "#create") document.getElementById("made").innerHTML = '<input type="checkbox" id="made-switch">'; });
      guideRunner.run({ steps: [{ go: ["作る"], target: { selector: "#made-switch" }, say: "このスイッチを押します", next: "click" }] }, {});
    });
    await page.locator("#made-switch").waitFor();
    await top.getByText("このスイッチを押します").waitFor();
    assert.equal(await page.locator("#made-switch").isChecked(), false, "the guide opens the page and leaves the switch to the person");
    await page.evaluate(() => guideRunner.stop());

    // A long unbroken folder name must fit both the bubble and a narrow panel.
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const width of [521, 320, 270]) {
      await page.setViewportSize({ width, height: 420 });
      const say = "フォルダを選択します。 /Users/example/Developer/bridge/chrome/passwords";
      await page.evaluate(say => guideRunner.run({ title: "Chrome", steps: [{ say }] }), say);
      await top.getByText(say).waitFor();
      await page.waitForFunction(() => document.querySelector('[data-guide-ui][role="dialog"]')?.style.opacity === "1");
      assert.ok(await top.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.scrollWidth <= el.clientWidth && r.left >= 0 && r.right <= innerWidth;
      }), "guide should fit at " + width);
      await page.evaluate(() => guideRunner.stop());
    }

    assert.deepEqual(errors, []);
    console.log("chat guide: ok");
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
