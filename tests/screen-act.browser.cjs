// node tests/screen-act.browser.cjs <playwright-core> <headless shell or ->
// The chat AI operates a sandboxed pack frame: it reads the screen as numbered lines, presses tabs, fills a dialog,
// and cannot do what the pack keeps for the person's own press.
const assert = require("node:assert/strict");
const path = require("node:path");
const launchChromium = require("./browser-launch.cjs");

const PACK = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/pack-ui.css">
<script src="/pack-sdk.js"></script><script src="/js/core/guide-runner.js"></script><script src="/js/core/act-show.js"></script><script src="/js/core/screen-act.js"></script><script src="/pack-ui.js"></script>
<body><h1>会計帳簿</h1><div id="tabs"></div><div id="view"></div><script>
  const items = ["承認待ち", "受信箱", "仕訳帳", "証憑", "照合", "申告"].map((label, i) => ({ value: "p" + i, label }));
  let tab = "p0";
  DSUI.tabs(document.getElementById("tabs"), { items, value: tab,
    groups: [{ label: "記帳", values: ["p0", "p1", "p2", "p3"] }, { label: "決算・申告", values: ["p4", "p5"] }],
    onChange: (v) => { tab = v; draw(); } });
  window.approved = 0; window.saved = null;
  function draw() {
    document.getElementById("view").innerHTML = tab === "p2"
      ? '<table><tr><th>日付</th><th>摘要</th><th>金額</th></tr><tr><td>12/17</td><td>開業費（37件）</td><td>208,270</td><td><button data-act="edit">訂正</button></td></tr></table>'
      : '<p>承認待ちは1件です</p><button id="approve">承認</button>';
    document.getElementById("approve")?.addEventListener("click", (e) => { if (e.isTrusted) approved++; });
  }
  draw();
  document.getElementById("view").addEventListener("click", (e) => {
    if (!e.target.closest('[data-act="edit"]')) return;
    DSUI.dialog({ title: "仕訳の訂正", fields: [{ name: "amount", label: "金額（税込）", value: "200000" }, { name: "dr", label: "借方", type: "select", options: ["開業費", "消耗品費"].map((x) => ({ value: x, label: x })), value: "開業費" },
      { name: "why", label: "訂正・取消理由", value: "" }],
      onSave: (v) => { if (!navigator.userActivation.isActive) throw Error("本人の操作が必要です"); window.saved = v; } });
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
      if (["/pack-sdk.js", "/pack-ui.js", "/pack-ui.css", "/js/core/loading.js", "/loading.css", "/js/core/guide-runner.js", "/js/core/act-show.js", "/js/core/screen-act.js"].includes(file))
        return route.fulfill({ path: path.join(__dirname, "../app", file) });
      if (file === "/pack-frame/demo/index.html") return route.fulfill({ contentType: "text/html; charset=utf-8", body: PACK });
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: `<script src="/js/core/guide-runner.js"></script><script src="/js/core/act-show.js"></script><script src="/js/core/screen-act.js"></script>
        <div id="view"><iframe name="dayshirube-lang=ja" sandbox="allow-scripts" data-pack-frame="demo"
          src="/pack-frame/demo/index.html" style="width:960px;height:640px;border:0"></iframe></div>` });
    });
    await page.goto("http://localhost/");
    // A closed drawer still has a layout box outside the viewport.
    const outlines = await page.evaluate(() => {
      const host = document.createElement("div");
      // The single-column layout uses two boxless wrappers around the view.
      host.innerHTML = `<div style="display:contents"><section style="display:contents">
          <button>Run checks</button><div hidden><button>Hidden action</button></div>
          <dialog><button>Confirm checks</button></dialog>
        </section></div>
        <aside role="dialog" aria-modal="true" aria-hidden="true" style="transform:translateX(110%)"><button>Drawer action</button></aside>`;
      document.body.append(host);
      const normal = screenAct.outline();
      host.querySelector("dialog").showModal();
      const modal = screenAct.outline();
      host.querySelector("dialog").close();
      const drawer = host.querySelector("aside");
      drawer.style.transform = "none";
      drawer.setAttribute("aria-hidden", "false");
      const opened = screenAct.outline();
      host.remove();
      return { normal, modal, opened };
    });
    assert.match(outlines.normal, /Run checks/);
    assert.doesNotMatch(outlines.normal, /Drawer action|Hidden action/);
    assert.match(outlines.modal, /Confirm checks/);
    assert.doesNotMatch(outlines.modal, /Run checks|Drawer action/);
    assert.match(outlines.opened, /Drawer action/);
    assert.doesNotMatch(outlines.opened, /Run checks/);

    const pack = page.frame({ url: "**/pack-frame/demo/index.html" });
    await pack.waitForFunction(() => window.screenAct && document.querySelector("[data-group]"));
    // page.evaluate runs as a user gesture; the AI's operations must not, so they go through CDP without one
    const cdp = await page.context().newCDPSession(page);
    const act = async (op) => (await cdp.send("Runtime.evaluate", { expression: `screenAct.run(${JSON.stringify(op)})`, awaitPromise: true, returnByValue: true, userGesture: false })).result.value;
    const ref = (screen, words) => +new RegExp(`\\[(\\d+)\\] [^\\n]*${words}`).exec(screen)?.[1];

    // Reading: headings, tabs with the selected one, text and buttons, each with a number
    let { screen } = await act({ op: "look" });
    assert.match(screen, /## 会計帳簿/);
    assert.match(screen, /\[\d+\] タブ 記帳（選択中）/);
    assert.match(screen, /承認待ちは1件です/);

    // Pressing by number and by words; the answer is the screen after the press
    ({ screen } = await act({ op: "click", target: { ref: ref(screen, "タブ 仕訳帳") } }));
    assert.match(screen, /行: 12\/17 \| 開業費（37件） \| 208,270/);
    ({ screen } = await act({ op: "click", target: { text: "訂正", in: "button" } }));
    assert.match(screen, /ダイアログが開いています/);
    assert.match(screen, /欄 金額（税込）: 200000/);

    // Typing into the dialog by its label
    ({ screen } = await act({ op: "fill", target: { label: "金額（税込）" }, value: "208270" }));
    assert.match(screen, /欄 金額（税込）: 208270/);
    ({ screen } = await act({ op: "fill", target: { ref: ref(screen, "欄 訂正・取消理由") }, value: "金額の誤り" }));
    assert.match(screen, /欄 訂正・取消理由: 金額の誤り/);

    // A pack's dialog shows its own button in place of a select: it reads and fills as a field
    assert.match(screen, /欄 借方: 開業費（候補: 開業費 \/ 消耗品費）/);
    ({ screen } = await act({ op: "fill", target: { label: "借方" }, value: "消耗品費" }));
    assert.match(screen, /欄 借方: 消耗品費/);
    assert.equal(await pack.locator(".ds-pick-btn").textContent(), "消耗品費", "the button on screen follows");

    // What the pack keeps for the person: a synthetic press does not count
    const save = ref(screen, "ボタン (保存|OK|訂正)") || ref(screen, "ボタン");
    await act({ op: "click", target: { ref: save } });
    assert.equal(await pack.evaluate(() => window.saved), null, "saving needs the person's own press");
    assert.match(await pack.locator(".ds-error").textContent(), /本人の操作/);

    // The look back: every changed field with its value before and after, then the button that waits for the person
    assert.match((await act({ op: "review", target: { text: "金額（税込）" } })).error, /ボタンが見つかりません/);
    const shown = await act({ op: "review", target: { ref: ref((await act({ op: "look" })).screen, "ボタン (保存|OK)") }, say: "この内容で記録します" });
    assert.match(shown.screen, /まだ押されていません/);
    assert.match(shown.screen, /- 金額（税込）: 200000 → 208270\n- 訂正・取消理由: （空） → 金額の誤り\n- 借方: 開業費 → 消耗品費/);
    const bubble = pack.locator('[data-guide-ui="1"][role="dialog"]');
    await bubble.getByText("この内容で記録します").waitFor();   // it gets there by itself, without a press
    assert.match(await bubble.textContent(), /200000 → 208270.*（空） → 金額の誤り.*開業費 → 消耗品費/);
    assert.deepEqual(await bubble.getByRole("button").allTextContents(), ["×", "もう一度見る"], "nothing in the words presses for the person");
    assert.equal(await pack.evaluate(() => window.saved), null);
    assert.equal(await pack.evaluate(() => document.activeElement?.dataset?.r ?? ""), "", "the save button does not take the keyboard");
    await pack.locator('.ds-modal [name="amount"]').fill("208271");   // the person corrects a value: the list follows
    await bubble.getByText("208271").waitFor();
    await pack.locator('.ds-modal [data-r="1"]').click();   // the person's press saves what the AI typed
    assert.deepEqual(await pack.evaluate(() => window.saved), { amount: "208271", dr: "消耗品費", why: "金額の誤り" });
    await pack.waitForFunction(() => !document.querySelector("[data-guide-ui]"));   // saved: the light goes away by itself

    // Right after the person's press the browser would count the next press as theirs: the AI waits until that is over
    const started = Date.now();
    await act({ op: "click", target: { text: "記帳" } });
    assert.ok(Date.now() - started > 3000, "the AI's press waits for the person's activation to end");

    await act({ op: "click", target: { text: "承認待ち" } });
    await act({ op: "click", target: { text: "承認", in: "button" } });
    assert.equal(await pack.evaluate(() => window.approved), 0, "an approval needs the person's own press");

    // A missing place is an error with the screen attached; a message from elsewhere is ignored
    const missing = await act({ op: "click", target: { text: "存在しないボタン" } });
    assert.match(missing.error, /見つかりません/);
    assert.ok(missing.screen.length > 0);
    await pack.evaluate(() => window.postMessage({ dayshirube: 1, act: { id: "x", op: "click", target: { text: "承認" } } }, "*"));
    // A temporary inspection can see an idle broker before the pack has drawn its data.
    // Finish drawing only after the first request and accept the next delivery of that same id.
    await pack.goto(pack.url() + "?inspect=1");
    await pack.evaluate(() => {
      const view = document.getElementById("view");
      view.innerHTML = '<div class="skel" data-skel="rows" role="status">Loading…</div>';
      window.requests = [];
      window.addEventListener("message", e => {
        if (e.source !== parent || e.data?.act?.op !== "look") return;
        requests.push(e.data.act.id);
        if (requests.length === 1) view.innerHTML = '<p>Ready</p><div class="skel-ghost" data-skel="rows"></div>';
      });
    });
    const ready = await act({ op: "look" });
    assert.match(ready.screen, /Ready/);
    const requests = await pack.evaluate(() => window.requests);
    assert.ok(requests.length >= 2);
    assert.equal(new Set(requests).size, 1);
    assert.deepEqual(errors, []);
    console.log("screen act: ok");
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
