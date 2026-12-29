// Run with code-viewer-server.py and the standard browser-launch arguments.
// Outside: a PDF
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const origin = process.argv[4] || "http://127.0.0.1:8976";
const fence = (src) => ["```diagram", src, "```"].join("\n");
const system = fence(`title チケット予約
web "購入者" @browser
api "予約 API" @azure.app-service
db "予約 DB" @azure.sql
pay "決済代行" @card
group "受付" web
group "予約" api
group "外部・保存" pay db
layout flow
scene 予約成功
  web -> api : 申し込む
  api -> db : 仮押さえ
  api -> pay : 決済
  api -> db : 確定
scene 決済拒否
  web -> api : 申し込む
  ! api -> pay : 決済拒否
  api -> db : 座席を戻す`);
const usecase = fence('type usecase\nactor buyer "購入者"\ncase see "履歴を見る"\nbuyer -- see');
const invalid = fence('a "Start"\na -> missing');
const flow = {
  type: "flow",
  direction: "TB",
  nodes: ["開始", "次の工程の手順書を渡す", "作業", "内容を確認して記録する", "保存", "照合"].map(
    (label, i) => ({ id: "abcdef"[i], label }),
  ),
  edges: [
    { from: "a", to: "b" },
    { from: "b", to: "c" },
    { from: "c", to: "d" },
    { from: "d", to: "b", label: "次の工程へ" },
    { from: "d", to: "e" },
    { from: "e", to: "f" },
  ],
};
const text = [
  system,
  usecase,
  invalid,
  fence('s "TEST-1 <script>bad()</script>" @unknown\nt "End"\ns ~> t'),
  "```mermaid\ngraph LR\nA --> B\n```",
].join("\n\n");

async function test(mobile) {
  const browser = await launch();
  const errors = [];
  try {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 1120 },
      hasTouch: mobile,
      isMobile: mobile,
    });
    page.on("pageerror", (e) => errors.push(e.stack));
    page.setDefaultTimeout(9000);
    await page.addInitScript((m) => {
      localStorage.setItem("focus-tour-off", "1");
      if (m) {
        localStorage.setItem("m-tab", "chat");
        localStorage.setItem("m-chat", JSON.stringify({ sid: "d1", agent: "codex" }));
      } else localStorage.setItem("focus-chat-panes", JSON.stringify([{ cur: "d1", agent: "codex" }]));
    }, mobile);
    const data = { ui: { language: "ja" }, projects: [] };
    if (mobile) {
      await page.route("**/data.js", (r) =>
        r.fulfill({ contentType: "text/javascript", body: "window.TASK_DATA = " + JSON.stringify(data) + ";" }),
      );
      await page.route("**/api/data", (r) => r.fulfill({ json: { data } }));
      await page.route("**/api/status", (r) => r.fulfill({ json: {} }));
    }
    await page.route(
      (u) => u.pathname === "/api/chat",
      (r) =>
        r.fulfill({
          json: new URL(r.request().url()).searchParams.has("session")
            ? {
                history: [
                  { role: "user", text: "Show flow" },
                  { role: "assistant", text: text + "\n\n" + fence(JSON.stringify(flow)) },
                ],
              }
            : {
                agents: [
                  { id: "codex", label: "Codex", ok: true, models: [["", "Default"]], modes: [["auto", "Auto"]] },
                ],
                sessions: [{ id: "d1", cwd: "/tmp", agent: "codex", title: "Flow" }],
                running: [],
                cli: true,
              },
        }),
    );
    await page.route(
      (u) => u.pathname === "/api/md",
      (r) => r.fulfill({ json: { text, mtime: "2026-12-21 01:00", editable: true } }),
    );
    await page.goto(origin + (mobile ? "/m.html" : "/#/chat"));
    const all = page.locator(mobile ? ".m-msg.ai ds-diagram" : ".chat-md ds-diagram"),
      d = all.first();
    await d.locator(".dg-canvas").waitFor();
    // Let mobile finish replacing its cached conversation with the fixture history.
    if (mobile) await page.waitForFunction(() => M.freshD && M.histSid === "d1" && !M.loadingSid);
    assert.equal(await all.count(), 5);
    const json = all.nth(4);
    assert.equal(await json.locator(".dg-error,.dg-source").count(), 0);
    assert.equal(await json.locator(".dg-card").count(), 6);
    assert.equal(await json.locator(".dg-canvas svg > path").count(), 6);
    assert.equal(await json.locator("g[role=button] text").nth(1).textContent(), flow.nodes[1].label);
    assert.equal(await json.locator(".dg-canvas svg > text").textContent(), "次の工程へ");
    assert(await json.evaluate((el) => {
      const loop = el.querySelectorAll(".dg-canvas svg > path")[3];
      const card = el.querySelectorAll(".dg-card")[2];
      const point = loop.getPointAtLength(loop.getTotalLength() / 2).matrixTransform(loop.getScreenCTM());
      return point.x < card.getBoundingClientRect().left;
    }));
    assert(await json.evaluate((el) => {
      const cards = [...el.querySelectorAll(".dg-card")].map((c) => c.getBoundingClientRect());
      return cards.every((c, i) => !i || c.top > cards[i - 1].bottom) && el.scrollWidth <= el.clientWidth + 2;
    }));
    assert.equal(await d.locator("svg image").count(), 2);
    assert.equal(await d.locator("svg g[role=button]").count(), 4);
    assert.equal(await d.locator(".dg-canvas svg > path").count(), 3);
    assert.equal(await all.nth(1).locator("ellipse.dg-card").count(), 1);
    assert.match(await all.nth(2).innerText(), /2.*missing/);
    assert.equal(await all.nth(3).locator("script,.chat-task").count(), 0);
    assert.match(await all.nth(3).innerText(), /unknown/);
    assert(
      await d.evaluate((e) => e.getBoundingClientRect().width <= innerWidth && e.scrollWidth <= e.clientWidth + 2),
    );
    async function capture(name) {
      assert.equal(
        await d
          .locator("svg text")
          .first()
          .evaluate((el) => getComputedStyle(el).stroke),
        "none",
      );
      if (!process.env.DIAGRAM_SHOTS) return;
      await page.waitForTimeout(1100);
      await d.evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
      await page.waitForTimeout(350);
      await d.screenshot({ path: process.env.DIAGRAM_SHOTS + "/" + name + ".png" });
    }
    const direction = () =>
      d.locator(".dg-card").evaluateAll(([a, b]) => {
        const first = a.getBoundingClientRect(),
          next = b.getBoundingClientRect();
        return first.bottom < next.top ? "vertical" : first.right < next.left ? "horizontal" : "overlap";
      });
    assert.equal(await direction(), mobile ? "vertical" : "horizontal");
    await capture(mobile ? "mobile" : "pc");
    const layouts = ["hub", "network", "isometric", "swimlane", "free"];
    const select = d.locator(".dg-layout");
    assert.deepEqual(await select.locator("option").evaluateAll((os) => os.map((o) => o.value)), [
      "auto",
      "flow",
      "layers",
      ...layouts,
    ]);
    const first = d.locator("svg g[role=button]").first();
    const geometry = () =>
      d.locator("svg g[role=button]").evaluateAll((gs) => gs.map((g) => g.getAttribute("transform")));
    const positions = [];
    for (const layout of layouts) {
      await select.selectOption(layout);
      const current = await geometry();
      positions.push(JSON.stringify(current));
      assert.equal(new Set(current).size, 4);
      assert.equal(await d.locator(".dg-canvas svg > path").count(), 3);
      assert.equal(await d.locator("svg image").count(), 2);
      assert.equal(await d.locator(".dg-lane").count(), layout === "swimlane" ? 3 : 0);
      assert.equal(await d.locator("polygon.dg-card").count(), layout === "isometric" ? 4 : 0);
      await capture((mobile ? "mobile-" : "") + layout);
      await first.click();
      assert.equal(await d.locator(".dg-selected").count(), 1);
      await first.click();
      assert(await d.locator(".dg-info").isHidden());
    }
    assert.equal(new Set(positions).size, 5);
    const start = await geometry();
    const wire = d.locator(".dg-canvas svg > path").first();
    const line = await wire.getAttribute("d");
    if (!mobile) {
      await first.scrollIntoViewIfNeeded();
      const rect = await first.boundingBox();
      const x = rect.x + rect.width / 2,
        y = rect.y + rect.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 26, y + 9, { steps: 6 });
      await page.mouse.up();
    } else await first.press("ArrowRight");
    const moved = await geometry();
    assert.notEqual(moved[0], start[0]);
    assert.notEqual(await wire.getAttribute("d"), line);
    assert(await d.locator(".dg-info").isHidden());
    await select.selectOption("network");
    assert.equal(JSON.stringify(await geometry()), positions[1]);
    await select.selectOption("free");
    assert.deepEqual(await geometry(), moved);
    assert.equal(
      await d.evaluate((el) => el.portable().querySelector(".dg-card").parentNode.getAttribute("transform")),
      moved[0],
    );
    await select.selectOption("flow");
    const sample = await d.evaluate((el) => {
      const wrapper = document.createElement("div");
      el.before(wrapper);
      cwFill(
        wrapper,
        "diagram",
        'layout flow\nweb "Webアプリ" @browser\napi "予約 API" @api : 予約を登録します。\ndb "予約 DB" @database\nmail "メール配信" @mail\ngroup "CLIENT" web\ngroup "CLOUD" api db mail\nweb -> api -> db\napi -> mail',
      );
      const ex = wrapper.firstElementChild;
      ex.querySelectorAll("g[role=button]")[1].dispatchEvent(new MouseEvent("click"));
      const result = [
        ex.querySelectorAll("svg > text").length,
        ex.querySelectorAll(".dg-active").length,
        ex.querySelector(".dg-info span")?.textContent,
        ex.querySelector(".dg-scenes").hidden,
      ];
      wrapper.remove();
      return result;
    });
    assert.deepEqual(sample, [2, 3, "予約を登録します。", true]);
    if (!mobile) {
      const checks = await page.evaluate(
        (samples) =>
          samples.map((source) => {
            const box = document.createElement("div");
            document.body.append(box);
            try {
              cwFill(box, "diagram", source);
              return box.querySelector(".dg-error") ? "error" : box.querySelectorAll(".dg-canvas svg > path").length;
            } finally {
              box.remove();
            }
          }),
        [
          '# chain\na "A"\nb "B"\nc "C"\na -> b ~> c',
          'a "A"\nb "B"\na ..> b\nb -> a',
          'a "A"\na "B"',
          'a "A"\na -> a',
          'a "A"\nscene Empty',
          'a "A"\ngroup "X" a\ngroup "Y" a',
          'a "A"\nscene Bad\n  a -> b -> c',
          'type usecase\nactor a "A"\ncase b "B"\nb -- a',
          'a "A" @https://example.org/icon.svg',
          Array.from({ length: 41 }, (_, i) => "n" + i + ' "Node"').join("\n"),
          'a "' + "x".repeat(32000) + '"',
          "入口 : 基本手順・本人確認\n入力・確認 @browser\nAPI \"予約\"\n入口 -> 入力・確認 -> API",
          "入口",
          "scene : x",
          JSON.stringify(flow, null, 2),
          JSON.stringify({ ...flow, edges: [{ from: "a", to: "missing" }] }),
          JSON.stringify({ ...flow, edges: [{ from: "a", to: "a" }] }),
          JSON.stringify({ ...flow, nodes: [...flow.nodes, flow.nodes[0]] }),
          JSON.stringify({ ...flow, nodes: [null] }),
          JSON.stringify({ ...flow, nodes: Array.from({ length: 41 }, (_, i) => ({ id: "n" + i, label: "A" })), edges: [] }),
          JSON.stringify(flow).slice(0, -1),
        ],
      );
      const direct = await page.evaluate((layouts) => {
        const el = document.createElement("div");
        document.body.append(el);
        const render = (src) => {
          el.replaceChildren();
          cwFill(el, "diagram", src);
          return el.querySelector("ds-diagram");
        };
        const body = 'a "A"\nb "B"\nc "C"\na -> b -> c\nc -> a';
        try {
          const checks = layouts.map((layout) => {
            const fig = render("layout " + layout + "\ncenter a\nplace a 123 111\n" + body);
            const svg = fig.portable().querySelector("svg");
            const first = svg.querySelector(".dg-card").parentNode.transform.baseVal.getItem(0).matrix;
            if (
              layout === "hub" &&
              (first.e !== svg.viewBox.baseVal.width / 2 || first.f !== svg.viewBox.baseVal.height / 2)
            )
              return false;
            if (layout === "free" && (first.e !== 123 || first.f !== 111)) return false;
            return (
              svg.dataset.layout === layout &&
              svg.querySelectorAll(".dg-card").length === 3 &&
              !/NaN|Infinity/.test(svg.outerHTML)
            );
          });
          const invalid = [
            "layout nope",
            "center z",
            "place z 123 111",
            "place a 0 0",
            "place a 120 111\nplace b 130 111",
            "center a\ncenter b",
          ];
          return checks.every(Boolean) && invalid.every((t) => render(t + "\n" + body).querySelector(".dg-error"));
        } finally {
          el.remove();
        }
      }, layouts);
      assert(direct);
      assert.deepEqual(checks, [2, 2, ...Array(9).fill("error"), 2, "error", "error", 6, ...Array(6).fill("error")]);
    }
    assert.equal(await d.locator(".dg-play,.dg-controls,input[type=range]").count(), 0);
    assert(await d.locator(".dg-info").isHidden());
    await d.locator(".dg-scene").nth(1).click();
    assert.equal(await d.locator("li.dg-failed").count(), 1);
    assert.equal(await d.locator("path.dg-failed").count(), 1);
    assert.equal(
      await d
        .locator("path.dg-active")
        .first()
        .evaluate((p) => getComputedStyle(p).animationName),
      "dg-flow",
    );
    if (mobile) {
      // Reproduce a late render of a sibling preview, independent of network timing.
      const preserved = await d.evaluate((el) => {
        const row = el.closest(".m-msg.ai");
        const next = row.cloneNode(true);
        chatReplaceRow(row, next);
        return next.querySelector("ds-diagram") === el;
      });
      assert(preserved);
    }
    if (!mobile) {
      // Crossing the breakpoint must not clear the selected scenario.
      await d.evaluate((el) => (el.style.width = "370px"));
      await page.waitForFunction(
        () =>
          document.querySelector(".chat-md ds-diagram .dg-canvas svg").viewBox.baseVal.height >
          document.querySelector(".chat-md ds-diagram .dg-canvas svg").viewBox.baseVal.width,
      );
      assert.equal(await direction(), "vertical");
      assert.equal(await d.locator(".dg-info li").count(), 3);
      await d.evaluate((el) => el.style.removeProperty("width"));
    }
    await d.locator(".dg-layout").selectOption("layers");
    // Only the first diagram changes layout. Sibling flows can have their own edge labels.
    await d.locator('.dg-canvas svg[data-layout="layers"] > text').nth(2).waitFor();
    assert.equal(await d.locator(".dg-info li").count(), 3);
    const labels = await d.locator("svg > text").evaluateAll((ts) => ts.map((t) => t.getBBox().y));
    assert.equal(new Set(labels).size, 3);

    assert.match(await d.locator(".dg-info").innerText(), /座席を戻す/);
    await d.locator(".dg-zoom").click();
    assert(await d.locator(".dg-canvas svg").evaluate((el) => parseFloat(el.style.minWidth) >= 640));
    await d.locator(".dg-zoom").click();
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(
      await d
        .locator("path.dg-active")
        .first()
        .evaluate((p) => getComputedStyle(p).animationName),
      "none",
    );
    await d.locator(".dg-scene").nth(1).click();
    assert(await d.locator(".dg-info").isHidden());
    await d.locator("g[role=button]").first().press("Enter");
    assert.match(await d.locator(".dg-info").innerText(), /購入者/);
    if (!mobile) {
      await page.locator(".chat-md .cpv-mm svg").first().waitFor();
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "dark";
      });
      const card = d.locator(".dg-card").first();
      assert.equal(await card.evaluate((el) => getComputedStyle(el).fill), "rgb(26, 43, 56)");
      await capture("dark");
      await page.evaluate(() => openDoc("/tmp/diagram.md"));
      await page.locator(".md-body .md-cw ds-diagram .dg-canvas").first().waitFor();
      const out = await page.evaluate(async () => {
        const doc = document.querySelector(".md-body .md-cw ds-diagram").closest(".md-body");
        const body = await docExportBody(doc, { forPrint: true });
        const html = await docExportPage(body.innerHTML, "diagram.md");
        const word = await wordBlocks(await loadDocx(), doc);
        return {
          steps: body.querySelectorAll("ol li").length,
          controls: body.querySelectorAll("ds-diagram,.dg-scene,.dg-active").length,
          svg: body.querySelectorAll(".dg-canvas svg").length,
          html,
          word: word.length,
        };
      });
      assert.deepEqual([out.steps, out.controls, out.svg], [7, 0, 3]);
      assert(out.word > 8);
      await page.route("**/diagram-export.html", (r) => r.fulfill({ contentType: "text/html", body: out.html }));
      await page.goto(origin + "/diagram-export.html");
      assert.equal(await page.locator(".dg-canvas svg image").count(), 2);
      assert((await page.pdf({ format: "A4" })).length > 5000);
    } else {
      const result = await page.evaluate((t) => {
        const el = document.createElement("div");
        el.innerHTML = minlineHtml(marked.parse(t), "", true);
        el.className = "m-msg ai";
        document.querySelector(".m-chat").append(el);
        const width = el.querySelector("ds-diagram .dg-canvas").clientWidth;
        el.remove();
        return width;
      }, system);
      assert(result > 260 && result < 390, "A diagram-only mobile reply must have readable width");
    }
    assert.deepEqual(errors, []);
    console.log(mobile ? "ok mobile" : "ok PC and exports");
  } finally {
    await browser.close();
  }
}
(async () => {
  await test(false);
  await test(true);
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
