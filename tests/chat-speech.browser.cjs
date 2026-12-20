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
    assert.deepEqual(errors,[]);
    console.log("chat-speech ok");
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exit(1); });
