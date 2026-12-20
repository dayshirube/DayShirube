// Run against code-viewer-server.py with the standard Playwright arguments.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1050, height: 660 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(7000);
    await page.addInitScript(() => {
      localStorage.setItem("focus-chat-panes", JSON.stringify([{cur:"voice",agent:"codex"}]));
    });
    await page.route("**/api/voice/speech", route => route.fulfill({json:{ready:true}}));
    const history = [
      {role:"user",text:"明日の予定は？"},
      {role:"assistant",text:"はい、午後は二時半から会議です。"},
      {role:"assistant",text:"午後は**会議**です。\n\n[詳細](https://example.org/)を確認します。\n\n```js\nalert(1)\n```"},
    ];
    await page.route("**/api/chat**", route => route.fulfill({json:new URL(route.request().url()).searchParams.has("session") ? {history} : {
      sessions:[{id:"voice",title:"予定",agent:"codex"}], agents:[{id:"codex",label:"Codex",ok:true,models:[],modes:[]}],cli:true,
    }}));
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat");
    const buttons = page.locator("[data-ct-speak]");
    const last = buttons.last();
    await last.waitFor();

    await page.locator("[data-ct-voice]").last().click();
    const panel = page.locator(".ct-speech-settings");
    // Reading starts only after an explicit choice, even with a local voice installed.
    await page.waitForFunction(() => document.querySelector(".ct-speech-settings select")?.options.length > 1);
    assert.equal(await panel.locator("[data-ct-auto]").isChecked(), false);
    await panel.locator("[data-ct-auto]").check();

    await panel.getByRole("button",{name:"閉じる"}).click();
    await page.evaluate(() => {
      window.requests = [];
      window.audio = [];
      const fetch0 = window.fetch;
      window.fetch = (url,opts) => {
        if (/^\/api\/chat(?:\/stream)?\?job=/.test(String(url))) return new Promise(()=>{});
        if (url === "/api/voice/speech" && !JSON.parse(opts.body).action) {
          requests.push(JSON.parse(opts.body));
          window.signal = opts.signal;
          const pcm = btoa("xy".repeat(2400));
          return Promise.resolve(new Response((JSON.stringify({pcm}) + "\n").repeat(10) + '{"done":true}\n'));
        }
        return fetch0(url,opts);
      };
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function(t) {
        audio.push({t,elapsed:performance.now()-window.sent,lead:t-this.context.currentTime});
        return start.call(this,t);
      };
      CH.panes[CH.ap].submitChat = async () => ({job:"test"});
    });
    async function send() {
      await page.locator(".chat-input").first().fill("午後の予定は？");
      await page.locator("[data-chat-send]").first().click();
      await page.waitForFunction(()=>CH.runs.test?.job === "test");
    }
    const apply = (events,done=false) => page.evaluate(({events,done})=>{
      if (!window.sent && events[0].id==="a") window.sent=performance.now();
      chatApply(CH.runs.test, {events,done,next:CH.runs.test.since+events.length});
    },{events,done});
    const delta = (text,id="a") => ({k:"delta",text,id});
    const snapshot = (text,id="a") => ({k:"text",text,id});
    const done = {k:"done",ok:true};
    await send();
    await apply([{...delta("進捗です。","progress"),phase:"commentary"}, {...snapshot("進捗です。","progress"),phase:"commentary"}]);
    await apply([delta("【ToDo】\n- [>] 資料を調べる。","plan"),snapshot("【ToDo】\n- [>] 資料を調べる。","plan")]);
    await apply([delta("午後は")]);
    assert.deepEqual(await page.evaluate(()=>requests), []);
    await apply([delta("二時に会議です。次は")]);
    await page.waitForFunction(()=>audio.length>0);
    assert.deepEqual(await page.evaluate(()=>requests),[{text:"午後は二時に会議です。",rate:1.08}]);
    console.log("Before completion", await page.evaluate(()=>audio[0]));

    await apply([delta("面談です。")]);
    const body = "午後は二時に会議です。次は面談です。\n\n```choices\n候補です。\n```\n\n自動コミット: {}";
    await apply([snapshot(body),snapshot(body),done],true);
    await page.waitForFunction(()=>!document.querySelector("[data-ct-live-stop]"));
    assert.deepEqual(await page.evaluate(()=>requests.map(x=>x.text)),["午後は二時に会議です。","次は面談です。"]);
    // Stop suppresses all later deltas for the same answer.
    await send();
    await apply([delta("質問ですね。")]);
    await page.waitForFunction(()=>requests.length===3);
    await page.locator("[data-ct-live-stop]").click();
    assert.equal(await page.evaluate(()=>signal.aborted), true);
    await apply([delta("ここは読みません。"),done],true);
    assert.equal(await page.evaluate(()=>requests.length),3);
    await send();
    await apply([delta("中断します。")]);
    await page.waitForFunction(()=>requests.length===4);
    await page.keyboard.press("Escape");
    await apply([delta("続き。"),done],true);
    assert.equal(await page.evaluate(()=>requests.length),4);
    await send();
    await apply([delta("話します。")]);
    await page.waitForFunction(()=>requests.length===5);
    await page.evaluate(()=>{WHISPER.on=true;voiceBtn();});
    await page.waitForFunction(()=>signal.aborted);
    await page.evaluate(()=>{WHISPER.on=false;voiceBtn();});
    await apply([delta("音声入力を優先。"),done],true);
    await send();
    await apply([delta("句点なし")]);
    await apply([done],true);
    await page.waitForFunction(()=>requests.length===6);
    assert.equal(await page.evaluate(()=>requests.at(-1).text),"句点なし");
    await page.keyboard.press("Escape");
    await page.locator("[data-ct-voice]").last().click();
    await panel.locator("[data-ct-auto]").uncheck();
    await panel.getByRole("button",{name:"閉じる"}).click();
    await send();
    await apply([delta("オフです。"),done],true);
    assert.equal(await page.evaluate(()=>requests.length),6);
    await page.locator("[data-ct-voice]").last().click();
    await panel.locator("[data-ct-auto]").check();
    await panel.getByRole("button",{name:"閉じる"}).click();
    await send();
    await apply([delta("移動します。")]);
    await page.waitForFunction(()=>requests.length===7);
    await page.evaluate(()=>chatNewConversation());
    // The paragraph that has begun continues elsewhere, and the button names its conversation.
    const stop = page.locator("[data-ct-live-stop]");
    await page.waitForFunction(()=>document.querySelector(".ct-live-title")?.textContent === "予定");
    assert.match(await stop.getAttribute("aria-label"), /^予定 · /);
    if (process.env.SHOT) await page.screenshot({path:process.env.SHOT});
    await apply([delta("続きです。")]);
    await page.waitForFunction(()=>requests.length===8);
    assert.equal(await page.evaluate(()=>signal.aborted), false);
    // Later text of the same run must not start speaking in another conversation.
    await apply([snapshot("移動します。続きです。"),delta("裏の会話です。","b"),done],true);
    await page.waitForFunction(()=>!document.querySelector("[data-ct-live-stop]"));
    assert.equal(await page.evaluate(()=>requests.length),8);

    const open = () => page.evaluate(()=>chatOpen("voice"));
    async function begin(text) {
      await open();
      await page.waitForFunction(()=>CH.cur==="voice" && !curRun() && !chatHistoryLoading(CH.panes[CH.ap]));
      const n = await page.evaluate(()=>requests.length);
      await send();
      if (text) {
        await apply([delta(text)]);
        await page.waitForFunction(n=>requests.length===n+1, n);
      }
      return n;
    }
    // A reply that has not begun stays silent after the switch.
    let n = await begin("");
    await page.evaluate(()=>chatNewConversation());
    await apply([delta("まだ読んでいません。"),done],true);
    assert.equal(await page.evaluate(()=>requests.length), n);
    // Going back drops the name; the button still stops the voice.
    await begin("戻ります。");
    await page.evaluate(()=>chatNewConversation());
    await page.locator(".ct-live-title").waitFor();
    await open();
    await page.waitForFunction(()=>document.querySelector("[data-ct-live-stop].icon") && !document.querySelector(".ct-live-title"));
    await page.evaluate(()=>chatNewConversation());
    await page.locator(".ct-live-title").waitFor();
    await stop.click();
    await page.waitForFunction(()=>signal.aborted);
    await apply([done],true);
    // A new question elsewhere replaces the voice; leaving the chat screen stops it.
    await begin("別の質問で止まります。");
    await page.evaluate(()=>{chatNewConversation(); window.old=signal;});
    await page.locator(".ct-live-title").waitFor();
    await page.locator(".chat-input").first().fill("別の質問");
    await page.locator("[data-chat-send]").first().click();
    await page.waitForFunction(()=>old.aborted);
    assert.deepEqual(errors, []);
    console.log("live speech ok");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exit(1)});
