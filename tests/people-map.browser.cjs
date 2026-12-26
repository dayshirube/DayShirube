// Member map in an isolated workspace. Fixture: tests/code-viewer-server.py --people --chat-agents
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const origin = process.argv[4] || "http://127.0.0.1:8976";

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(7000);
    await page.addInitScript(() => localStorage.setItem("focus-tour-off", "1"));
    await page.goto(origin + "/#/people");
    const map = page.locator(".pm-map");
    const kind = page.locator("[data-pm-kind]");
    const center = page.locator("[data-pm-center]");
    const peer = name => page.locator(`button[data-pm-peer="${name}"]`);
    const mode = key => page.locator(`[data-ppl-sort="${key}"]`).click();
    const shot = async label => {
      if (!process.env.SHOTS) return;
      await page.mouse.move(340, 760);
      if (label.endsWith("-narrow")) await map.locator(".pm-canvas").evaluate(el => el.scrollIntoView({block:"center"}));
      await page.waitForTimeout(350);
      await page.screenshot({ path: process.env.SHOTS + "/map-" + label + ".png" });
    };
    await page.locator(".person-card").first().waitFor();
    const fixture = async lang => page.evaluate(lang => {
      const en = lang === "en";
      const names = en ? ["Alex", "Robin", "Jamie", "Lee", "Sam", "Casey", "Morgan", "Taylor", "Drew"] :
        ["田中さん", "山本さん", "ゆうき", "佐々木さん", "高橋さん", "中村さん", "森さん", "伊藤さん", "山田さん"];
      const [a,b,c,d,e,f,g,h,z] = names;
      const people = names.map((name,i) => ({ name, circles: [i === 2 ? "private" : "work"],
        aliases: i === 0 ? ["T"] : i > 6 ? ["ambiguous"] : [],
        team: [a,b,d].includes(name) ? (en ? "Planning" : "企画") : "" }));
      const tasks = [
        { id:"WEB-1", title: en ? "Plan the home page" : "トップページの構成を決める", status:"doing", people:["T",a,b,b], assignee:b },
        { id:"WEB-2", title: en ? "Review the prototype" : "試作品をレビューする", status:"todo", assignee:a, deliver_to:[e] },
        { id:"WEB-3", title:"closed", status:"done", people:[a,z] },
        { id:"WEB-4", title:"ambiguous", status:"doing", people:[a,"ambiguous"], waiting_for:z }
      ];
      const projects = [{id:"web", name: en ? "Website redesign" : "Web サイトのリニューアル", status:"active", members:[a,b,f], report_to:[h], tasks}];
      const meeting = (offset, attendees, title) => ({date:iso(addDays(TODAY,offset)), attendees, title, time:"13:00-14:00"});
      const profile = { schedule_exceptions: [meeting(-1,[a,b,g],en ? "Design review" : "デザイン確認会"), meeting(-90,[a,z],"old"),
        meeting(-1,[],a + " " + z), meeting(1,[a,z],"future")] };
      const contacts = [{ date:iso(addDays(TODAY,-89)), who:[a,c], kind:"call", note:"do not show" }];
      setUiLanguage(lang);
      Object.assign(PEOPLE_MAP, { center:a, page:0, peer:"", kind:"" });
      apply({ ...D, ui:{ ...D.ui, language:lang }, people, projects, profile, contacts }, false);
    }, lang);
    await fixture("ja");
    await mode("map");
    await map.waitFor();
    assert.equal(await map.locator(".pm-node").count(), 7);
    assert.equal(await map.locator(".pm-reason").count(), 4);
    assert.equal(await map.locator(".pm-node[aria-pressed=true]").getAttribute("data-pm-peer"), "山本さん");
    assert.equal(await map.locator("[data-open-proj=web]").count(), 1);
    assert.doesNotMatch(await map.innerText(), /do not show|ambiguous|closed/);
    await shot("ja");
    const network = () => page.locator("[data-pm-view=network]").click();
    const netNode = name => map.locator(`[data-net-node="${name}"]`);
    const select = map.locator("[data-net-select]");
    const allFit = async total => {
      const boxes = await map.locator(".pn-member").evaluateAll(nodes => {
        const box = nodes[0].parentElement.getBoundingClientRect();
        return nodes.map(n => {
          const r = n.getBoundingClientRect();
          return [r.left - box.left, r.top - box.top, r.right - box.left, r.bottom - box.top, box.width, box.height];
        });
      });
      assert.equal(boxes.length, total);
      for (const a of boxes) {
        assert.ok(a[0] >= -1 && a[1] >= -1 && a[2] <= a[4]+1 && a[3] <= a[5]+1);
        assert.ok(boxes.every(b => a === b || a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1]));
      }
    };
    await network();
    await allFit(9);
    assert.match(await map.innerText(), /9人・12組・共通の記録なし 1人/);
    assert.equal(await map.locator("[data-net-a]").count(), 12);
    assert.equal(await netNode("山田さん").evaluate(n => n.classList.contains("alone")), true);
    await shot("network-ja");
    await netNode("田中さん").locator("b").click();
    assert.equal(await map.locator("g.lit").count(), 7);
    assert.equal(await map.locator(".pn-links [data-net-b]").count(), 7);
    await shot("picked-ja");
    await map.locator(".pn-links [data-net-b]").last().click();
    assert.equal(await map.locator(".pm-node").count(), 2);
    await network();
    await select.selectOption("");
    await page.evaluate(() => { state.proj.add("web"); render(false); });
    await allFit(5);
    assert.equal(await map.locator("g[data-net-a]").count(), 7);
    await page.evaluate(() => { state.proj.clear(); render(false); });
    await kind.selectOption("talk");
    assert.equal(await map.locator("g[data-net-a]").count(), 1);
    const edge = await map.locator(".pn-target").boundingBox();
    await page.mouse.click(edge.x + edge.width / 2, edge.y + edge.height / 2);
    assert.match(await map.locator(".pm-detail").innerText(), /ゆうき/);
    await kind.selectOption("");
    await center.selectOption("田中さん");
    await map.locator("[data-open-proj]").click();
    await page.locator("#drawer.open .pmodal").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#drawer.open").waitFor({state:"hidden"});
    await map.locator(".pm-root").click();
    await page.locator("#drawer.open .ps-head").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#drawer.open").waitFor({state:"hidden"});
    await fixture("en");
    assert.match(await map.innerText(), /Shared records/);
    await shot("en");
    await network();
    assert.match(await map.innerText(), /People: 9 · Pairs: 12/);
    await shot("network-en");
    await map.locator("[data-pm-view=person]").click();
    await fixture("ja");
    await page.locator("[data-pm-page='1']").click();
    assert.equal(await map.locator(".pm-node").count(), 2);
    assert.equal(await peer("山田さん").count(), 0);
    await page.locator("[data-pm-page='-1']").click();
    await kind.selectOption("meeting");
    assert.equal(await map.locator("g[data-pm-peer]").count(), 2);
    // A horizontal SVG line has a zero-height DOM box. Hit its stroke, off-center.
    const box = await map.locator("g:not(.selected) .pm-hit").boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + 5);
    assert.equal(await map.locator("g.selected").getAttribute("data-pm-peer"), "森さん");
    assert.match(await map.locator(".pm-detail").innerText(), /デザイン確認会/);
    await kind.selectOption("talk");
    await peer("ゆうき").click();
    await page.locator("[data-pm-move]").click();
    assert.equal(await center.inputValue(), "ゆうき");
    await page.locator("[data-ppl-circle=work]").click();
    assert.match(await map.innerText(), /共通の記録がありません/);
    await page.locator("[data-ppl-circle=all]").click();
    await center.selectOption("田中さん");
    await kind.selectOption("task");
    assert.equal(await map.locator("g[data-pm-peer]").count(), 2);
    await peer("高橋さん").focus();
    await page.keyboard.press("Enter");
    assert.match(await map.innerText(), /試作品/);
    await map.locator("[data-open-task]").click();
    await page.locator("#drawer.open").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#drawer.open").waitFor({state:"hidden"});
    await kind.selectOption("");
    await page.evaluate(() => { state.proj.add("web"); render(false); });
    assert.equal(await kind.locator("option").count(), 3);
    assert.equal(await map.locator("g[data-pm-peer]").count(), 4);
    await page.evaluate(() => { state.proj.clear(); render(false); });
    await page.setViewportSize({width:390,height:844});
    for (const lang of ["ja","de"]) {
      await page.evaluate(lang => { setUiLanguage(lang); render(false); }, lang);
      await shot(lang + "-narrow");
      assert.ok(await map.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      assert.ok(await map.locator(".pm-node").evaluateAll(nodes => nodes.every(n => {
        const a = n.getBoundingClientRect();
        return nodes.every(m => {
          const b = m.getBoundingClientRect();
          return n === m || a.bottom <= b.top || a.top >= b.bottom || a.right <= b.left || a.left >= b.right;
        });
      })));
    }
    await peer("ゆうき").click();
    assert.match(await map.locator(".pm-detail").innerText(), /ゆうき/);
    await page.evaluate(() => { setUiLanguage("ja"); render(false); });
    await network();
    await allFit(9);
    await map.locator(".pn-scroll").evaluate(el => el.scrollIntoView({block:"center"}));
    await shot("network-small");
    await select.selectOption("山田さん");
    await map.locator("[data-pm-view=person]").click();
    assert.equal(await center.inputValue(), "山田さん");
    await network();
    await select.selectOption("");
    await map.locator("[data-net-zoom='1']").click();
    assert.ok(await map.locator(".pn-scroll").evaluate(el => el.scrollWidth > el.clientWidth));
    await map.locator("[data-net-zoom='0']").click();
    await page.locator("[data-ppl-circle=private]").click();
    await allFit(1);
    assert.equal(await map.locator("g[data-net-a]").count(), 0);
    await page.locator("[data-ppl-circle=all]").click();
    await page.evaluate(() => {
      const people = Array.from({length:100}, (_,i) => ({name:"Colleague " + i, team:"Group " + Math.floor(i/50)}));
      apply({...D, people}, false);
    });
    await allFit(100);
    assert.match(await map.innerText(), /2450/);
    await select.selectOption("Colleague 74");
    assert.equal(await map.locator(".pn-links [data-net-b]").count(), 49);
    await fixture("ja");
    await mode("recent");
    assert.equal(await page.locator(".person-card").count(), 9);
    assert.deepEqual(errors, []);
    console.log("Member map: evidence, navigation, filters, pagination, keyboard and narrow layout passed");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
