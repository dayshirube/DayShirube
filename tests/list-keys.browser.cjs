// Run with tests/code-viewer-server.py and the standard packs.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    await page.addInitScript(() => localStorage.setItem("focus-tour-off", "1"));
    await page.route(url => url.pathname.endsWith("/data.js"), async route => {
      const res = await route.fetch();
      const body = await res.text() + `
        ;window.TASK_DATA.people = [{name:"Alice"},{name:"Bob"}];
        window.TASK_DATA.projects = [{id:"T",name:"Test",status:"active",tasks:[
          {id:"T-1",title:"One",status:"todo",next_up:true},
          {id:"T-2",title:"Two",status:"todo",next_up:true},
          {id:"T-3",title:"Three",status:"waiting"}
        ]}];`;
      await route.fulfill({ response: res, body });
    });
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    const visit = async route => {
      await page.goto(origin + "/#/" + route);
      await page.locator('#view[data-route="' + route.split("?")[0] + '"]').waitFor();
    };
    const press = key => page.keyboard.press(key);
    const active = () => page.evaluate(() => document.activeElement.outerHTML.slice(0, 120));
    const focused = async selector => assert.ok(await page.locator(selector + ":focus").count(), selector + " expected, got " + await active());
    const openAndReturn = async selector => {
      await focused(selector);
      await press("Enter");
      await page.locator("#drawer.open #drawerClose:focus").waitFor();
      await press("Escape");
      await page.locator("#drawer.open").waitFor({state:"hidden"});
      await focused(selector);
    };
    await visit("board");
    await press("ArrowDown");
    await page.locator(".b-card:focus").waitFor();
    await focused(".b-card:first-child");
    await press("ArrowDown");
    await focused(".b-card:last-child");
    await press("ArrowRight");
    await openAndReturn('.b-card[data-task="T-3"]');
    await press("ArrowLeft");
    await press("Home");
    await focused(".b-card:first-child");
    await press("?");
    await page.locator("#keysDlg .kb-context").waitFor();
    assert.match(await page.locator(".kb-context").innerText(), /列/);
    await press("Escape");
    await page.locator("#keysDlg").waitFor({state:"detached"});
    await press("Escape");
    await press("Shift+ArrowRight");
    await page.locator('#view[data-route="projects"]').waitFor();
    await page.locator(".pcard-more").focus();
    await press("ArrowUp");
    await openAndReturn(".task.compact");
    await visit("people");
    await press("ArrowDown");
    await press("ArrowRight");
    await openAndReturn('.person-card[data-person="Bob"]');
    await visit("calendar");
    await press("ArrowDown");
    await focused(".cal-cell.today");
    const day = () => page.locator(".cal-cell:focus").evaluate(el => [...el.parentElement.children].indexOf(el));
    const i = await day();
    const step = await page.locator(".cal-cell:focus").evaluate(el => el.dataset.day.slice(-2) > 15 ? -1 : 1);
    await press(step > 0 ? "ArrowRight" : "ArrowLeft");
    assert.equal(await day(), i + step);
    await press(step > 0 ? "ArrowDown" : "ArrowUp");
    assert.equal(await day(), i + step * 8);
    await openAndReturn(".cal-cell");
    assert.equal(await page.locator('.cal-cell[tabindex="0"]').count(), 1);
    await press("Escape");
    await press("ArrowDown");
    await focused(".cal-cell");
    await visit("today");
    await page.locator("[data-today-view=work]").click();
    await press("ArrowDown");
    await focused("#view :is(button, .stat)");   // the nearest below the switch
    const date = await page.locator(".ds-day.on").getAttribute("data-vday");
    await press("ArrowRight");
    assert.equal(await page.locator(".ds-day.on").getAttribute("data-vday"), date);
    await press("Escape");
    await press("Shift+ArrowRight");
    await page.waitForFunction(before => document.querySelector(".ds-day.on")?.dataset.vday !== before, date);
    await visit("week");
    await press("ArrowDown");
    await focused(".day-head");
    await page.evaluate(() => render(false));
    await openAndReturn(".day-head");
    await visit("settings?tab=look");
    await page.locator("[data-set-tab=look].on").waitFor();
    await press("ArrowDown");
    await focused("[data-set-tab=look]");
    await press("Home");
    await focused(".set-nav a:first-child");
    assert.match(page.url(), /tab=look/);
    await press("Enter");
    await page.waitForURL(url => !url.hash.includes("tab=look"));
    await visit("guide");
    await page.locator('[data-guide-chapter="start"]').focus();
    await press("ArrowDown");
    await focused('[data-guide-chapter="screens"]');
    await press("Enter");
    await page.waitForURL(/c=screens/);
    await visit("bots");
    const bot = page.locator(".bot-list .bot-item");
    await bot.first().focus();
    await press("End");
    assert.ok(await bot.last().evaluate(el => el === document.activeElement));
    await visit("packs");
    const search = page.locator("#packSearch");
    await search.fill("abc");
    await press("ArrowLeft");
    await press("ArrowDown");
    await focused("#packSearch");
    assert.equal(await search.inputValue(), "abc");
    await press("Escape");
    await press("Shift+ArrowRight");
    await page.locator(".pk-tabs a:nth-child(2)[aria-current=page]").waitFor();
    for (const [route, cls] of [["reading-log", ".rl-tabs"], ["english", ".en-tabs"]]) {
      await visit(route);
      const first = page.locator(cls + " button").first();
      await first.focus();
      await press("Shift+ArrowRight");
      await page.locator(cls + " button:nth-child(2)[aria-current=page]").waitFor();
    }
    await page.route(url => url.pathname === "/api/chat", route => route.fulfill({json: {
      sessions: ["one", "two"].map(id => ({id, title:id, cwd:"/example", agent:"claude"})), running:[], cli:true,
    }}));
    await visit("chat");
    await page.locator(".chat-input").first().focus();
    await press("ArrowDown");
    await focused(".chat-input");
    await press("Escape");
    await page.locator("[data-chat-open=one]").waitFor();
    await press("ArrowLeft");   // from the field to the list beside it
    await focused(".chat-side *");
    await page.locator("[data-chat-open=one]").focus();
    await press("ArrowDown");
    await focused("[data-chat-open=two]");
    assert.deepEqual(errors, []);
    console.log("Passed board, projects, people, month, week, today, settings, guide, bots, packs, reading log, English and chat");
  } finally { await browser.close(); }
})().catch(e => {console.error(e); process.exitCode = 1;});
