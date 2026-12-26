// Run with tests/code-viewer-server.py. Enable CHAT_TOOL_FIXTURE=1 only on a disposable fixture.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1320, height: 880 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5500);
    const errors = [], sent = [];
    page.on("pageerror", e => { errors.push(e.message); console.error(e.message); });
    const root = process.argv[4] || "http://127.0.0.1:8976";
    const fence = (name, value) => "\x60\x60\x60" + name + "\n" + JSON.stringify(value) + "\n\x60\x60\x60";
    const sessions = [{ id:"proposal", title:"提案書の相談", agent:"codex" }, { id:"other", title:"導入計画", agent:"claude" }];
    const histories = {
      proposal: [
        { role:"user", text:"提案書の構成を考えて" },
        { role:"assistant", text:"## 試行期間\nまずは1チームで試す。\n効果を測る。" },
        { role:"user", text:"予定を30分延長したら？" },
        { role:"assistant", text:"変更前と比べてみましょう。\n\n" + fence("dayplan", {date:"2026-11-23",start:"10:00",extra:30}) },
      ],
      other: [{ role:"assistant", text:"3チームで試す。\n効果を測る。" }],
    };
    await page.addInitScript(() => {
      localStorage.setItem("focus-chat-panes", JSON.stringify([{cur:"proposal",agent:"codex"}]));
      localStorage.setItem("focus-edit", "on");
    });
    let finished = false;
    await page.route(url => url.pathname === "/api/chat/stream", route => route.fulfill({body:""}));
    await page.route(url => url.pathname === "/api/chat", route => {
      const req = route.request(), id = new URL(req.url()).searchParams.get("session");
      if (req.method() === "POST") {
        if (req.postDataJSON().message) {
          sent.push(req.postDataJSON());
          sessions.push({id:"aside", title:"補足", agent:"codex"});
          return route.fulfill({json:{job:"test-aside"}});
        }
        return route.fulfill({json:{text:""}});
      }
      const query = new URL(req.url()).searchParams;
      if (query.has("job")) {
        const events = +query.get("since") === 0 ? [{k:"init",session:"aside"}, {k:"tool",name:"Read",text:"sample.md"}]
          : finished ? [{k:"text",id:"answer",text:"2週間試して集計時間を比べる。"},{k:"done",ok:true}] : [];
        return route.fulfill({json:{events, next: finished ? 4 : 2, done:finished}});
      }
      return route.fulfill({json: id ? { history:histories[id] || [] } : {
        sessions, agents:sessions.map(s => ({ id:s.agent, label:s.agent, ok:true, models:[], modes:[] })), cli:true,
      }});
    });
    await page.goto(root + "/?today=2026-11-23&now=09:30#/chat");
    const $ = s => page.locator(s), click = s => $(s).first().click();
    const panel = $(".ct-panel"), body = $(".ct-body");
    const shot = async name => {
      if (!process.env.CHAT_TOOL_SHOTS) return;
      fs.mkdirSync(process.env.CHAT_TOOL_SHOTS,{recursive:true});
      await page.screenshot({path: process.env.CHAT_TOOL_SHOTS + "/" + name + ".png"});
    };
    const close = () => click("[data-ct-close]");
    const add = text => page.evaluate(s => { CH.msgs.push({role:"assistant",text:s}); chatPaintLog(CH.ap); chatScroll(CH.ap); },text);
    const pick = async (pos, key) => {
      await page.evaluate(async i => {
        const el = document.querySelector('[data-ct-msg="' + i + '"] .chat-md p');
        // Scrolling hides the selection bar, so settle the log before selecting.
        el.scrollIntoView({ block: "center" });
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const range = document.createRange();
        range.selectNodeContents(el);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(range);
      }, pos);
      await click(".ct-selection [data-ct-open=" + key + "]");
    };
    await $(".ct-call").first().waitFor();
    await $(".chat-msg.ai:has([data-la=chat])").first().hover();
    await click("[data-la=chat]");
    assert.equal(await $(".la-dialog [name=instruction]").inputValue(),"");
    await click(".la-dialog [data-la=cancel]");
    await shot("actions");
    await click(".ct-call");
    await click("[data-example]");
    assert.match(await body.innerText(),/16:00/);
    await shot("schedule");
    await click(".ct-body [data-target] .ds-pick-btn");
    await shot("schedule-pick");
    await page.keyboard.press("Escape");
    assert.equal(await panel.count(), 1);
    await click("[data-extra] [data-v='60']");
    assert.match(await body.innerText(), /16:00–17:00/);
    await click(".ct-body details summary");
    await click("[data-split]");
    assert.match(await body.innerText(), /14:30–15:00/);
    await click("[data-lock='1']");
    assert.equal(await $(".ct-warn").count(),1);
    assert.equal(await $("[data-save]").count(),0);
    await close();
    assert.equal(await $(".chat-sess-menu [data-ct-open]").count(), 0);
    assert.equal(await $(".ct-act[data-ct-open=compare]").count(), 0);
    await $(".chat-input").fill("冒頭は短めにして、");
    await pick(1, "edit");
    await click("[data-edit]");
    await click("[data-use]");
    assert.match(await $(".chat-input").inputValue(),/^冒頭は短めにして、\n.*\n> まずは1チーム/);
    await click(".chat-where-tools [data-ct-open=index]");
    await $(".ct-body input").fill("試行");
    assert.equal(await $(".ct-list button").count(),1);
    await click(".ct-list button");
    assert.equal(await panel.count(),0);
    const sample = await page.evaluate(() => D.folders.find(f=>f.path.endsWith("/documents"))?.path);
    if (process.env.CHAT_TOOL_FIXTURE) {
      assert.match(await page.evaluate(() => D.root), /bridge-code-viewer-fixture-[^/]+\/workspace$/);
      await add(fence("decisions",{items:[
        {date:"2026-11-20",kind:"decision",title:"提案書を確認",source:sample+"/README.md",quote:"Markdown remains readable."},
        {date:"2026-11-21",kind:"proposal",title:"再提案",source:sample+"/README.md",quote:"not in source"},
      ]}));
      await click(".ct-call[data-ct-open=decisions]");
      await click(".ct-source summary");
      await $(".ct-source mark").waitFor();
      await $(".ct-source summary").last().click();
      await $(".ct-source .ct-warn").waitFor();
      await shot("decisions");
      assert.doesNotMatch(await body.innerText(), /not in source/);
      await close();
      await pick(1, "note");
      await $(".ct-body textarea").fill("試行の条件を検討");
      await click("[data-use]");
      await panel.waitFor({state:"detached"});
      await click(".chat-where-tools [data-ct-open=index]");
      assert.equal(await $(".ct-item.note").count(),1);
      await close();
      const title = "提案書を確認 " + Date.now();
      await add(fence("taskreview",{items:[
        {action:"add", project:"misc", title, assignee:"青木", due:"2026-12-15", meeting:{date:"2026-12-01", name:"定例", note:"初回確認"}},
        {action:"add", project:"misc", title:"未選択の候補"},
        {action:"add", project:"misc", title:title.replace(" ", "  ")},
        {action:"add", project:"misc", title:title.replace(" ", "")},
      ]}));
      await click(".ct-call[data-ct-open=review]");
      assert.equal(await $("[data-apply]").isDisabled(),true);
      const adds = $(".ct-operation input");
      await adds.nth(0).check();
      await adds.nth(2).check();
      assert.ok(await $("[data-apply]").isDisabled());
      await adds.nth(2).uncheck();
      assert.ok(await $("[data-apply]").isEnabled());
      await adds.nth(3).check();
      assert.match(await $("[data-match]").last().textContent(), /表記の似た候補/);
      assert.ok(await $("[data-apply]").isEnabled());
      await adds.nth(3).uncheck();
      await adds.nth(0).uncheck();
      await shot("review");
      await click(".ct-operation input");
      await click("[data-apply]");
      await page.waitForFunction(t => TASKS.some(x => x.title === t),title);
      assert.equal(await page.evaluate(() => TASKS.some(x => x.title === "未選択の候補")),false);
      const id = await page.evaluate(t => TASKS.find(x => x.title === t).id,title);
      await close();
      await add(id + "\n\n" + fence("taskreview",{items:[{ action:"due",id,due:"2026-12-17",sourceMeeting:{date:"2026-12-09",name:"定例"} },
        {action:"add", project:"misc", title}, {action:"add", project:"misc", title:title.replace(" ", "")},
        {action:"add", project:"misc", title:"提案書をチェック", possibleMatch:{id,title,why:"同じ提案書の内容確認"}},
        {action:"meeting", id, title, meeting:{date:"2026-12-08", name:"定例", note:"再確認"}},
        {action:"add", project:"misc", title:"提案書を承認"},
        {action:"assignee",id,title,from:"青木",to:"森",reason:"引き継ぎ"},
        {action:"status",id,title,from:"todo",to:"done",reason:"提出済み"},
        {action:"assignee",id,title,from:"林",to:"森",reason:"古い情報"}]}));
      await page.evaluate(() => chatCatchup.read(CH.panes[0]));
      await $(".ct-call[data-ct-open=review]").last().click();
      assert.deepEqual(await page.evaluate(() => {
        const task = { id: "TEST-1", title: "点検" };
        const sourceMeeting = { date: "2026-12-09", name: "定例" };
        const due = { action: "due", id: task.id, due: "2026-12-17", sourceMeeting };
        const row = { ...task, action: "meeting", meeting: { ...sourceMeeting, note: "延期" } };
        const warns = (x, items, log = []) => chatReview.meetingInfo(x, { ...task, log }, items).html.includes("data-missing-meeting");
        return [
          warns(due, [due]), warns(due, [row, due]), warns(due, [{ ...row, title: "古い題名" }]),
          warns(due, [], [{ note: "[会議] 2026-12-09 定例｜延期" }]),
          warns(due, [], [{ note: "[会議] 2026-12-09 定例会｜延期" }]),
          warns({ ...due, sourceMeeting: undefined }, [row]),
        ];
      }), [true, false, true, false, true, false]);
      assert.match(await $("[data-missing-meeting]").innerText(), /2026-12-09 定例/);
      assert.ok(await adds.nth(1).isDisabled());
      assert.ok((await $("[data-match]").first().textContent()).includes(id));
      assert.ok(await adds.nth(2).isEnabled());
      assert.ok((await $("[data-match]").nth(1).textContent()).includes(id));
      const suggestion = await $("[data-match]").nth(2).textContent();
      assert.ok(suggestion.includes(id + " " + title));
      assert.match(suggestion, /要確認.*AIの言い換え候補.*同じ提案書の内容確認/);
      assert.equal(await $("[data-match]").last().textContent(), "新規候補");
      assert.ok(await adds.nth(3).isEnabled());
      assert.ok(!await adds.nth(3).isChecked());
      assert.match(await $(".ct-operation details").textContent(), /2026-12-01 定例｜初回確認/);
      await adds.nth(4).check();
      assert.ok(await adds.nth(8).isDisabled());
      assert.match(await body.innerText(), /青木 → 森/);
      await adds.nth(6).check();
      await adds.nth(7).check();
      await adds.nth(7).scrollIntoViewIfNeeded();
      await shot("meeting");
      await click(".ct-operation input");
      await click("[data-apply]");
      await page.waitForFunction(id => BY_ID[id].status === "done" && BY_ID[id].assignee === "森",id);
      await page.waitForFunction(id => BY_ID[id].log.some(l => l.note.includes("定例｜再確認")),id);
      await page.waitForFunction(id => BY_ID[id]?.due === "2026-12-17",id);
      await close();
      await page.evaluate(async ({id, title}) => {
        const expectRejected = async req => {
          try { await api("/api/task", req); } catch { return; }
          throw new Error("Stale or duplicate task request was accepted");
        };
        const req = {action:"meeting", id, title, meeting:{date:"2026-12-08",name:"定例",note:"再確認"}};
        const replay = await api("/api/task",req);
        if (!replay.result.duplicate || BY_ID[id].log.filter(l => l.note.startsWith("[会議] ")).length !== 2)
          throw new Error("Unexpected meeting history");
        await expectRejected({...req,title:"stale"});
        await expectRejected({...req,meeting:{...req.meeting,date:"2026-02-30"}});
        await expectRejected({action:"update",id,fields:{due:"2026-12-20"},expected_due:"2026-12-15"});
        await expectRejected({action:"add",project:"misc",title,check_duplicate:true});
      },{id,title});
      await page.evaluate(() => chatCatchup.read(CH.panes[0]));
      await click(".ct-catch button");
      assert.match(await body.innerText(), /2026-12-15 → 2026-12-17/);
      await close();
      await click(".ct-call[data-ct-open=schedule]");
      const old = await page.evaluate(() => D.daily["2026-11-23"].blocks);
      await click("[data-save]");
      await page.waitForFunction(old => JSON.stringify(D.daily["2026-11-23"].blocks) !== JSON.stringify(old), old);
      const failed = await page.evaluate(async old => {
        try { await api("/api/daily",{date:"2026-11-23",blocks:old,expected_blocks:old}); return false; }
        catch { return true; }
      },old);
      assert.equal(failed,true);
      await page.evaluate(async blocks => apply((await api("/api/daily",{date:"2026-11-23",blocks})).data,false),old);
    }
    await $(".chat-input").fill("元の文章");
    await pick(1, "side");
    await $(".ct-branch").waitFor();
    assert.match(await $(".chat-input").last().inputValue(),/1チーム/);
    assert.deepEqual(sent, []);
    const side = $(".chat-main").last();
    await side.locator(".chat-input").fill(await side.locator(".chat-input").inputValue() + "期間は？");
    await side.locator("[data-chat-send]").click();
    await side.locator(".chat-status [data-ct-open=progress]").click();
    await side.locator(".ct-line:has(.chat-spin)").getByText("sample.md").waitFor();
    finished = true;
    await side.locator(".chat-md").getByText("2週間試して集計時間を比べる。").waitFor();
    await side.locator(".ct-body").getByText("応答終了").waitFor();
    await close();
    await click(".ct-branch [data-ct-open=back]");
    assert.equal(await $(".ct-body textarea").inputValue(),"2週間試して集計時間を比べる。");
    await $(".ct-body textarea").fill("2週間試す");
    await click("[data-use]");
    assert.equal(await $(".chat-input").first().inputValue(),"元の文章\n2週間試す");
    await pick(1, "compare");
    await $(".ct-pair").waitFor();
    assert.match(await $(".ct-body [data-other] .ds-pick-btn").innerText(), /補足/);
    await click(".ct-body [data-other] .ds-pick-btn");
    await click(".ct-body [data-other] .ds-pick-opt[data-v=other]");
    await page.waitForFunction(() => /3チーム/.test(document.querySelector(".ct-pair")?.innerText));
    assert.doesNotMatch(await body.innerText(), /効果を測る/);
    await shot("compare");
    await click(".ct-body input");
    assert.match(await body.innerText(), /効果を測る/);
    await close();
    await shot("side");
    await page.setViewportSize({width:1010,height:760});
    await click(".chat-main.on .ct-call");
    await click("[data-example]");
    assert.ok(await body.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await shot("narrow");
    await page.keyboard.press("Escape");
    assert.equal(await panel.count(),0);
    await click("[data-chat-close]");
    await click(".ct-branch [data-ct-open=back]");
    await $(".ct-body textarea").fill("集計時間を比べる");
    await click("[data-use]");
    await page.waitForFunction(() => CH.cur === "proposal" && CH.panes.length === 2 && !chatHistoryLoading(CH.panes[CH.ap]));
    assert.equal(await $(".chat-main.on .chat-input").inputValue(),"元の文章\n2週間試す\n集計時間を比べる");
    await page.setViewportSize({width:1320,height:800});
    await page.evaluate(() => { setUiLanguage("en"); document.documentElement.dataset.theme = "dark"; });
    await $(".chat-main.on .ct-call").first().press("Enter");
    await $("[data-example]").press("Enter");
    assert.match(await panel.innerText(), /What-if schedule/);
    await click(".ct-body details summary");
    assert.match(await body.innerText(), /Finish by/);
    assert.equal(await $("[data-lock='3']").isChecked(),true);
    assert.match(await body.innerText(), /16:00–16:30/);
    assert.ok(await body.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await shot("dark");
    await page.keyboard.press("Escape");
    await click("[data-chat-new]");
    await $(".ct-starters").waitFor();
    await shot("starters");
    await click(".ct-starters [data-ct-open=time]");
    await shot("time");
    await click("[data-span] [data-v='5']");
    await click("[data-ask]");
    assert.match(await $(".chat-main.on .chat-input").inputValue(),/5 minutes/);
    assert.equal(sent.length,1);
    assert.equal(sent[0].session,undefined);
    assert.doesNotMatch(sent[0].message,/元の文章|予定を30分延長/);
    assert.deepEqual(errors,[]);
    console.log("ok chat-tools");
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
