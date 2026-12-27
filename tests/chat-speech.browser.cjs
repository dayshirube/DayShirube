// Run against code-viewer-server.py with the standard Playwright arguments.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1050, height: 660 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(6000);
    let ready = false;
    await page.route("**/api/voice/speech", route => route.fulfill({json:{ready,irodori:ready}}));
    await page.addInitScript(() => {
      localStorage.setItem("focus-chat-panes", JSON.stringify([{cur:"voice",agent:"codex"}]));
      window.spoken = [];
      window.localVoice = true;
      window.cancelled = 0;
      Object.defineProperty(window, "SpeechSynthesisUtterance", {value:class {constructor(text){this.text=text;}}});
      Object.defineProperty(window, "speechSynthesis", {value:{
        getVoices: () => [{lang:"ja-JP",localService:false}, ...(localVoice ? [{name:"Kyoko",lang:"ja-JP",localService:true},{name:"Otoya",voiceURI:"test.enhanced.oto",lang:"ja-JP",localService:true}] : [])],
        speak: u => spoken.push(u), cancel: () => cancelled++,
      }});
    });
    const history = [
      {role:"user",text:"明日の予定は？"},
      {role:"assistant",text:"DayShirubeの予定です。14:30から会議です。"},
      {role:"assistant",text:"午後は**会議**です。\n\n[詳細](https://example.org/)を確認します。\n\n```js\nalert(1)\n```"},
    ];
    await page.route("**/api/chat**", route => route.fulfill({json:new URL(route.request().url()).searchParams.has("session") ? {history} : {
      sessions:[{id:"voice",title:"予定",agent:"codex"}], agents:[{id:"codex",label:"Codex",ok:true,models:[],modes:[]}],cli:true,
    }}));
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat");
    const buttons = page.locator("[data-ct-speak]");
    const last = buttons.last();
    await last.waitFor();
    assert.equal(await buttons.count(), 2);
    assert.equal(await page.evaluate(() => spoken.length), 0);
    await last.click();
    assert.equal(await last.getAttribute("aria-label"), "読み上げを停止");
    assert.deepEqual(await page.evaluate(() => [spoken[0].text,spoken[0].voice.localService]), ["午後は会議です。",true]);
    assert.equal(await page.evaluate(() => spoken[0].rate),0.95);
    assert.equal(await page.evaluate(() => spoken[0].voice.name), "Otoya");
    await page.evaluate(() => spoken[0].onend());
    await page.waitForFunction(() => spoken.length === 2);
    assert.equal(await page.evaluate(() => spoken[1].text),"詳細を確認します。");
    await page.evaluate(() => spoken[1].onend());
    assert.equal(await last.getAttribute("aria-label"),"返事を読み上げる");
    await last.click();
    await last.click();
    assert.equal(await page.evaluate(() => cancelled),1);
    await last.click();
    await page.keyboard.press("Escape");
    await page.evaluate(() => { spoken[3].onend(); window.localVoice = false; });
    await last.click();
    await page.waitForFunction(() => !document.querySelector("[data-speaking]"));
    assert.equal(await page.evaluate(() => spoken.length),4);
    await page.evaluate(() => { window.localVoice = true; });
    await last.click();
    await page.evaluate(() => { VOICE.on = true; voiceBtn(); });
    assert.equal(await page.locator("[data-speaking]").count(),0);
    await page.evaluate(() => { VOICE.on = false; voiceBtn(); });
    await last.click();
    await page.locator("[data-ct-voice]").last().click();
    const panel = page.getByRole("dialog", {name:"声と速さ"});
    await panel.locator("select").selectOption("Kyoko");
    await panel.getByRole("slider").fill("0.9");
    await panel.getByRole("button",{name:"試聴する"}).click();
    assert.deepEqual(await page.evaluate(() => [spoken.at(-1).voice.name,spoken.at(-1).rate]),["Kyoko",0.9]);
    await panel.getByRole("button",{name:"閉じる"}).click();
    await page.waitForFunction(() => !document.querySelector(".ct-speech-settings"));
    await buttons.first().evaluate(b=>b.click());
    assert.deepEqual(await page.evaluate(() => [spoken.at(-1).text,spoken.at(-1).voice.name,spoken.at(-1).rate]),
      ["デイシルベの予定です。14時30分から会議です。","Kyoko",0.9]);
    await page.evaluate(() => chatNewConversation());
    assert.equal(await page.evaluate(() => cancelled),6);
    // The optional model must work without any platform voices or a real GPU.
    ready = true;
    await page.evaluate(() => localStorage.removeItem("chat-speech:" + uiLocale()));
    await page.reload();
    await last.waitFor();
    await page.evaluate(() => {
      window.localVoice = false;
      const original = window.fetch;
      window.audioRequests = [];
      window.sources = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (time) {
        sources.push({time, context:this.context, duration:this.buffer.duration});
        return start.call(this, time);
      };
      window.fetch = (url, opts) => {
        if (url !== "/api/voice/speech" || JSON.parse(opts.body).action) return original(url, opts);
        audioRequests.push({ ...JSON.parse(opts.body), signal:opts.signal });
        return Promise.resolve(new Response(new ReadableStream({start(c) {
          window.finishSpeech = () => { c.enqueue(new TextEncoder().encode('{"done":true}\n')); c.close(); };
          const raw = new TextEncoder().encode((JSON.stringify({pcm:btoa("ab".repeat(2400))}) + "\n").repeat(12));
          c.enqueue(raw.slice(0, 87));
          c.enqueue(raw.slice(87));
        }})));
      };
    });
    await page.locator("[data-ct-voice]").last().click();
    await page.waitForFunction(() => document.querySelector(".ct-speech-settings select").innerText.includes("Ono_Anna"));
    assert.equal(await panel.getByRole("slider").inputValue(), "1.08");
    await panel.getByRole("button",{name:"試聴する"}).click();
    await page.waitForFunction(() => sources.length === 12);
    assert.deepEqual(await page.evaluate(() => [audioRequests[0].text, audioRequests[0].rate, spoken.length]),
      ["午後は会議です。",1.08,0]);
    assert.ok(await page.evaluate(() => Math.abs(sources[11].time - sources[0].time - 1.1) < 0.001));
    await panel.getByRole("button",{name:"読み上げを停止"}).click();
    await page.waitForFunction(() => audioRequests[0].signal.aborted && sources[0].context.state === "closed");
    await panel.getByRole("slider").fill("1.12");
    await panel.getByRole("button",{name:"閉じる"}).click();
    await last.click();
    await page.waitForFunction(() => sources.length === 24);
    assert.deepEqual(await page.evaluate(() => [audioRequests[1].text, audioRequests[1].rate]),
      ["午後は会議です。詳細を確認します。",1.12]);
    await page.evaluate(() => { WHISPER.on = true; voiceBtn(); });
    await page.waitForFunction(() => audioRequests[1].signal.aborted && sources.at(-1).context.state === "closed");
    await page.evaluate(() => { WHISPER.on = false; voiceBtn(); });
    await last.click();
    await page.waitForFunction(() => sources.length === 36);
    await page.evaluate(() => finishSpeech());
    await page.waitForFunction(() => !document.querySelector("[data-speaking]"));
    assert.equal(await page.evaluate(() => spoken.length),0);
    await page.locator("[data-ct-voice]").last().click();
    assert.equal(await panel.locator("[data-style]").count(),6);
    const demo = panel.locator('[data-demo="03B"]');
    await page.evaluate(() => {
      const Audio = window.Audio;
      window.Audio = function(src) { return window.demoTrack = new Audio(src); };
    });
    await demo.click();
    await page.waitForFunction(() => demoTrack.currentTime > 0 || demoTrack.error);
    assert.equal(await page.evaluate(() => demoTrack.error?.message || demoTrack.src.split("/").pop()),"03B.webm");
    assert.equal(await demo.getAttribute("aria-pressed"),"true");
    assert.equal(await panel.locator("select").inputValue(),"");
    await panel.locator('[data-style="03A"]').click();
    assert.equal(await demo.getAttribute("aria-pressed"),"false");
    assert.equal(await panel.getByRole("slider").inputValue(),"1");
    assert.ok(await panel.locator("[data-iro-fast]").isChecked());
    await panel.locator("[data-iro-fast]").uncheck();
    await panel.getByRole("button",{name:"閉じる"}).click();
    await page.locator("[data-ct-voice]").last().click();
    assert.equal(await panel.locator("select").inputValue(),"iro:03A");
    await panel.getByRole("button",{name:"試聴する"}).click();
    await page.waitForFunction(() => audioRequests.at(-1).profile === "03A");
    assert.equal(await page.evaluate(() => audioRequests.at(-1).fast),false);
    assert.equal(await panel.locator("[data-iro-fast]").isChecked(),false);
    await panel.locator("select").selectOption("");
    assert.equal(await panel.getByRole("slider").inputValue(),"1.12");
    // Optional Windows voices require an explicit download and survive reopening the settings.
    let prepared = false;
    await page.route("**/api/voice/speech", route => {
      if (route.request().postDataJSON().action === "prepare") prepared = true;
      return route.fulfill({json:{engine:"supertonic",voices:["F1","M2"],ready:prepared}});
    });
    await page.reload();
    await last.waitFor();
    await page.locator("[data-ct-voice]").last().click();
    await panel.locator("[data-win-speech]").waitFor();
    assert.equal(prepared, false);
    await panel.locator("[data-win-speech]").click();
    await panel.locator("select").selectOption("supertonic:M2");
    assert.equal(await panel.locator("option[value^='supertonic:']").count(),2);
    await panel.getByRole("button",{name:"閉じる"}).click();
    await page.locator("[data-ct-voice]").last().click();
    assert.equal(await panel.locator("select").inputValue(),"supertonic:M2");
    assert.deepEqual(errors,[]);
    console.log("chat-speech ok");
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exit(1); });
