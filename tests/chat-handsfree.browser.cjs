// Exercise the hands-free cycle with synthetic audio and simulated replies.
// Run with tests/code-viewer-server.py.
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

async function feedVoice(page, voiceSeconds, silenceSeconds = 0) {
  await page.evaluate(([voiceSeconds, silenceSeconds]) => {
    const proc = WHISPER.proc || window.latestProcessor;
    const rate = proc.context.sampleRate;
    const n = proc.bufferSize;
    proc.disconnect();
    const frames = (amp, sec) => {
      for (let k = 0; k < Math.ceil(sec * rate / n); k++) {
        const d = Float32Array.from({ length: n }, (_, i) => amp * Math.sin(i / 8));
        proc.onaudioprocess?.({ inputBuffer: { getChannelData: () => d } });
      }
    };
    frames(0.3, voiceSeconds);
    frames(0, silenceSeconds);
  }, [voiceSeconds, silenceSeconds]);
}

(async () => {
  const browser = await launchChromium(['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream']);
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 620 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => {errors.push(e.message); console.log(e.message);});
    let next = "途中です。", hold = false, pending, recognized = 0;
    await page.addInitScript(() => {
      localStorage.setItem("focus-chat-panes", JSON.stringify([{cur:"demo",agent:"codex"}]));
      window.captures = [];
      const processor = AudioContext.prototype.createScriptProcessor;
      AudioContext.prototype.createScriptProcessor = function(...args) {
        return window.latestProcessor = processor.apply(this, args);
      };
      navigator.mediaDevices.getUserMedia = async () => {
        window.silent ||= new AudioContext();
        const stream = silent.createMediaStreamDestination().stream;
        captures.push(stream.getTracks()[0]);
        return stream;
      };
    });
    await page.route("**/api/voice", r => r.fulfill({json:{ready:true,warmed:true}}));
    await page.route("**/api/voice/speech", r => r.fulfill({json:{ready:true, autoRead:false}}));
    await page.route("**/api/voice/transcribe**", r => {
      if (r.request().url().includes("preview=1")) return r.fulfill({json:{text:"仮字幕"}});
      recognized++;
      if (hold) { pending = r; return; }
      return r.fulfill({json:{text:next}});
    });
    await page.route("**/api/chat**", r => r.fulfill({json:{
      agents:[{id:"codex",ok:true,label:"Codex",models:[],modes:[]}], cli:true,
      sessions:[{id:"demo",agent:"codex",title:"音声会話"}],history:[],
    }}));
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat");
    const button = page.locator("[data-talk-toggle]").first();
    const bar = page.locator(".ct-talk-bar");
    const input = page.locator(".chat-input").first();
    await button.waitFor();
    await page.waitForFunction(()=>WHISPER.ready && CH.agents?.length);
    await page.evaluate(()=>{
      window.warmups=0; window.connections=[]; window.tickets=[];
      window.submissions=[]; window.speech=[]; window.fastTurns=[];
      CH.panes[0].submitChat=async body=>{
        fastTurns.push(Object.hasOwn(body,"voice_fast") ? body.voice_fast : null);
        submissions.push(body.message);
        tickets.push(body.voice_ticket || null);
        return {job:"round"+submissions.length};
      };
      const fetch0=window.fetch;
      window.fetch=(url,opts)=>{
        if (/^\/api\/chat(?:\/stream)?\?job=/.test(String(url))) return new Promise(()=>{});
        if(url==="/api/chat" && opts?.body && JSON.parse(opts.body).action?.startsWith("voice-")){
          connections.push(JSON.parse(opts.body));
          return Promise.resolve(Response.json({ticket:"ready"}));
        }
        if(url==="/api/voice/speech" && JSON.parse(opts.body).action==="warmup") warmups++;
        if(url==="/api/voice/speech" && !JSON.parse(opts.body).action){
          speech.push(JSON.parse(opts.body));
          window.signal = opts.signal;
          return Promise.resolve(new Response(new ReadableStream({start(c){
            c.enqueue(new TextEncoder().encode((JSON.stringify({pcm:btoa("ab".repeat(2400))})+"\n").repeat(10)));
            window.finish=()=>{ c.enqueue(new TextEncoder().encode('{"done":true}\n')); c.close(); };
          }})));
        }
        return fetch0(url,opts);
      };
    });
    const fast = page.locator("[data-talk-fast]");
    const consent = page.locator("[data-talk-consent]");
    const start = async (change, expected) => {
      await button.click();
      if (expected !== undefined) assert.equal(await fast.isChecked(),expected);
      if (change !== undefined) await fast.setChecked(change);
      const active = await fast.isChecked();
      assert.ok((await consent.innerText()).includes(active ? "0.6" : "0.8"));
      if (change && process.argv[5]) await page.locator("dialog.ask-ok").screenshot({path:process.argv[5]+".fast.png"});
      await page.locator("dialog.ask-ok button[value=ok]").click();
      await page.waitForFunction(()=>WHISPER.on && !!WHISPER.turn);
      assert.equal((await bar.innerText()).includes("高速モード"),active);
    };
    const events = (events,done=false)=>page.evaluate(({events,done})=>{
      chatApply(curRun(), {events,done,next:curRun().since+events.length});
    },{events,done});
    const ended = async () => {
      await bar.waitFor({state:"detached"});
      assert.ok(await page.evaluate(()=>!WHISPER.on && !WHISPER.busy && captures.every(t=>t.readyState==="ended")));
    };
    await page.evaluate(()=>setUiLanguage("en"));
    await button.click();
    assert.equal(await fast.isChecked(),false);
    await fast.check();
    assert.ok((await consent.innerText()).includes("0.6"));
    assert.equal(await page.locator('label[for="talk-fast"]').innerText(),"Fast mode");
    if (process.argv[5]) await page.locator("dialog.ask-ok").screenshot({path:process.argv[5]+".fast-en.png"});
    await page.keyboard.press("Escape");
    await fast.waitFor({state:"detached"});
    assert.equal(await page.evaluate(()=>captures.length),0);
    await page.evaluate(()=>setUiLanguage("ja"));
    await page.evaluate(()=>{ CH.panes[0].agent="codex"; });
    await start(undefined,false);
    await feedVoice(page,0,2);
    await feedVoice(page,0.1,2.5);
    assert.equal(await page.evaluate(()=>warmups),1);
    await feedVoice(page,0.7,0.85);
    await page.waitForFunction(()=>!!WHISPER.turn?.early && !WHISPER.turn.decoding);
    assert.equal(recognized,1);
    await feedVoice(page,0,0.2);
    assert.ok(await page.evaluate(()=>WHISPER.on && WHISPER.silent >= 1));
    next="明日の予定は？";
    assert.equal(await page.evaluate(()=>submissions.length),0);
    if (process.argv[5]) {
      await page.locator(".chat-box").first().screenshot({path:process.argv[5]});
    }
    await feedVoice(page,0.5,1.5);
    await page.waitForFunction(()=>!!CH.runs.round1);
    assert.deepEqual(await page.evaluate(()=>submissions),["明日の予定は？"]);
    assert.equal(recognized,2); // One resumed phrase, no repeated decode on send.
    assert.equal(await page.evaluate(()=>captures[0].enabled),false);
    await events([{k:"delta",id:"a",text:"午後に会議です。"}]);
    await page.waitForFunction(()=>speech.length===1);
    assert.deepEqual(await page.evaluate(()=>speech),[{text:"午後に会議です。",rate:1.08}]);
    await events([{k:"text",id:"a",text:"午後に会議です。"},{k:"done",ok:true}],true);
    assert.equal(await page.evaluate(()=>captures[0].enabled),true);
    await feedVoice(page,0.21,0.6);
    assert.equal(await page.evaluate(()=>WHISPER.on || signal.aborted),false);
    if (process.argv[5]) await page.locator(".chat-box").first().screenshot({path:process.argv[5]+".reading.png"});
    await page.evaluate(()=>finish());
    await page.waitForFunction(()=>WHISPER.on && captures[0].enabled);
    assert.equal(await page.evaluate(()=>captures.length),1);
    next="会議の時間は？";
    await feedVoice(page,0.8,0.3); // Decode during the pause, before the old 400 ms mark.
    await page.waitForFunction(()=>WHISPER.turn?.early?.complete);
    await feedVoice(page,0,0.35);
    assert.equal(await page.evaluate(()=>submissions.length),1);
    await feedVoice(page,0,0.16); // Past 800 ms but still short of one second.
    await page.waitForFunction(()=>!!CH.runs.round2);
    await events([{k:"text",id:"b",text:"二時です。"},{k:"done",ok:true}],true);
    await page.waitForFunction(()=>speech.length===2);
    await page.evaluate(()=>{
      clearTimeout(chatListT);
      chatSess(CH.cur).running = true;
      finish();
    });
    await page.locator("[data-ct-live-stop]").waitFor({state:"detached"});
    await page.waitForTimeout(600);
    assert.equal(await page.evaluate(()=>WHISPER.on),false);
    await page.evaluate(()=>{chatSess(CH.cur).running = false;});
    await page.waitForFunction(()=>WHISPER.on);
    next="音声会話を終了。";
    await feedVoice(page,1,1.5);
    await ended();
    assert.deepEqual(await page.evaluate(()=>submissions),["明日の予定は？","会議の時間は？"]);
    assert.deepEqual(await page.evaluate(()=>fastTurns),[null,null]);
    await input.fill("下書き");
    await button.click();
    assert.equal(await input.inputValue(),"下書き");
    await ended();
    await input.fill("");
    assert.equal(await page.evaluate(()=>connections.length),0);
    await page.evaluate(()=>{ CH.panes[0].cur=null; CH.panes[0].agent="codex"; });
    await start(true,false);
    await page.waitForFunction(()=>connections.length===1);
    assert.equal(await page.evaluate(()=>connections[0].action),"voice-connect");
    assert.equal(await page.evaluate(()=>"message" in connections[0]),false);
    await page.keyboard.press("Escape");
    await ended();
    assert.deepEqual(await page.evaluate(()=>connections[1]),{action:"voice-disconnect",ticket:"ready"});
    await start(undefined,true);
    await page.locator("[data-chat-mic]").first().click();
    await ended();
    await start();
    await page.evaluate(()=>window.dispatchEvent(new Event("blur")));
    await ended();
    await start();
    hold=true;
    const request=page.waitForRequest(r=>r.url().includes("voice/transcribe?")&&!r.url().includes("preview="));
    await feedVoice(page,0.6,1.5);
    assert.equal(new URL((await request).url()).searchParams.get("conversation"), "1");
    await page.locator("[data-talk-end]").click();
    await ended();
    await pending.fulfill({json:{text:"送らない"}}); hold=false;
    await start();
    await input.fill("編集を優先");
    await ended();
    assert.equal(await input.inputValue(),"編集を優先");
    await input.fill("");
    await start();
    await page.evaluate(()=>chatNewConversation());
    await ended();
    assert.equal(await page.evaluate(()=>submissions.length),2);
    next="中断の確認ですか？";
    await start(undefined,true);
    await feedVoice(page,1,0.35);
    await page.waitForFunction(()=>WHISPER.turn?.early?.complete);
    await feedVoice(page,0,0.26);
    await page.waitForFunction(()=>!!CH.runs.round3);
    assert.equal(await page.evaluate(()=>tickets[2]),"ready");
    await events([{k:"delta",id:"c",text:"確認しました。"}]);
    await page.waitForFunction(()=>speech.length===3);
    // Interrupt before the answer is complete. Hold the new question until done.
    next="次の予定も教えて。";
    await feedVoice(page,0.45);
    assert.ok(await page.evaluate(()=>signal.aborted && WHISPER.on && WHISPER.segSec >= 0.35));
    await feedVoice(page,0.4,1.5);
    await page.locator(".ct-talk-bar[data-phase=queued]").waitFor();
    assert.equal(await page.evaluate(()=>submissions.length),3);
    await events([{k:"delta",id:"c",text:"その続きです。"},{k:"done",ok:true}],true);
    await page.waitForFunction(()=>!!CH.runs.round4);
    assert.equal(await page.evaluate(()=>submissions.at(-1)),next);
    assert.equal(await page.evaluate(()=>speech.length),3);

    // An echo must not send the reply back to the AI, even after the run ended.
    next="午後に会議があります";
    await events([{k:"text",id:"d",text:next+"。"},{k:"done",ok:true}],true);
    await page.waitForFunction(()=>speech.length===4);
    await feedVoice(page,0.45);
    await feedVoice(page,0.3,1.5);
    await page.waitForFunction(()=>WHISPER.on && !WHISPER.turn.heard);
    assert.equal(await page.evaluate(()=>submissions.length),4);

    next="別の質問です。";
    await feedVoice(page,0.8,0.85);
    await page.waitForFunction(()=>WHISPER.turn?.early && !WHISPER.turn.decoding);
    assert.ok(await page.evaluate(()=>WHISPER.on && !WHISPER.turn.early.complete));
    await feedVoice(page,0,0.6);
    await page.waitForFunction(()=>!!CH.runs.round5);
    await events([{k:"delta",id:"e",text:"回答しています。"}]);
    await page.waitForFunction(()=>speech.length===5);
    next="送らないでください。";
    await feedVoice(page,0.45);
    await feedVoice(page,0.3,1.5);
    await page.locator(".ct-talk-bar[data-phase=queued]").waitFor();
    await page.keyboard.press("Escape");
    await ended();
    await events([{k:"done",ok:true}],true);
    await page.waitForTimeout(450);
    await ended();
    assert.equal(await page.evaluate(()=>submissions.length),5);
    assert.deepEqual(await page.evaluate(()=>fastTurns.slice(2)),[true,true,true]);
    // A saved voice preference must not affect the next typed request.
    await input.fill("文字で質問します");
    await page.evaluate(()=>chatSend());
    await page.waitForFunction(()=>!!CH.runs.round6);
    assert.equal(await page.evaluate(()=>fastTurns.at(-1)),null);
    await events([{k:"text",id:"typed",text:"了解しました。"},{k:"done",ok:true}],true);
    // The platform synthesizer must also stop, including after generation.
    await page.evaluate(()=>{
      localStorage.setItem("chat-speech:"+uiLocale(),JSON.stringify({voice:"test"}));
      window.actions=[];
      Object.defineProperty(window,"SpeechSynthesisUtterance",{value:class {constructor(text){this.text=text;}}});
      Object.defineProperty(window,"speechSynthesis",{value:{
        getVoices:()=>[{lang:"ja-JP",name:"test",localService:true}],
        speak:()=>actions.push("play"), pause:()=>actions.push("pause"),
        resume:()=>actions.push("resume"), cancel:()=>actions.push("cancel"),
      }});
    });
    next="端末音声です。";
    const warmupsBefore = await page.evaluate(()=>warmups);
    await start(false,true);
    assert.equal(await page.evaluate(()=>warmups),warmupsBefore);
    await feedVoice(page,0.7,1.5);
    await page.waitForFunction(()=>!!CH.runs.round7);
    await events([{k:"text",id:"f",text:"読み上げ中です。"},{k:"done",ok:true}],true);
    await page.waitForFunction(()=>actions.includes("play"));
    next="ストップ。";
    await feedVoice(page,0.45);
    await feedVoice(page,0,1.5);
    await page.waitForFunction(()=>WHISPER.on && !WHISPER.turn.heard);
    assert.deepEqual(await page.evaluate(()=>actions),["play","pause","cancel","resume"]);
    assert.equal(await page.evaluate(()=>submissions.length),7);
    assert.equal(await page.evaluate(()=>fastTurns.at(-1)),null);
    await page.keyboard.press("Escape");
    await ended();
    // Use the audio clock, independent of the host's load and the real model.
    const starts = await page.evaluate(async () => {
      const {readQwen} = await import("/js/features/chat-qwen.js");
      const fetch0 = window.fetch;
      async function measure(delay, text, fast = false, interval = 0.15) {
        const times = [];
        const ctx = {
          currentTime: 0, resume() {},
          createBuffer() { return { duration: 0.1, copyToChannel() {} }; },
          createBufferSource() {
            return { connect() {}, start() { times.push(ctx.currentTime); this.onended(); } };
          },
        };
        const pcm = JSON.stringify({pcm:btoa("ab".repeat(2400))})+"\n";
        const parts = [pcm.repeat(3), pcm.repeat(4), '{"done":true}\n'];
        window.fetch = async () => ({ ok:true, body:{ getReader:()=>({
          read() {
            if (!parts.length) return {done:true};
            ctx.currentTime += parts.length === 3 ? delay : interval;
            return {value:new TextEncoder().encode(parts.shift())};
          },
        }) } });
        await readQwen({turn:{ctx, fast}, stream:[text], b:document.createElement("button")},1.08);
        return [times[0], times.length];
      }
      try {
        return [await measure(0.2,"二時です。"), await measure(0.4,"二時です。"),
          await measure(0.2,"明日の午後二時からは会議の予定があります。"),
          await measure(0.2,"明日の午後二時からは会議の予定があります。",true),
          await measure(0.5,"明日の午後二時からは会議の予定があります。",true,0.25),
          await measure(0.4,"明日の午後二時からは会議の予定があります。",true,0.8),
          await measure(0.2,"明日の午後二時からは会議の予定が二件入っています。",true)];
      } finally { window.fetch = fetch0; }
    });
    assert.deepEqual(starts, [[0.2,7],[0.55,7],[0.5,7],[0.2,7],[0.75,7],[2,7],[0.5,7]]);
    assert.deepEqual(errors,[]);
    console.log("hands-free ok");
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exit(1); });
