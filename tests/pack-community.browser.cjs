// node tests/pack-community.browser.cjs <playwright-core> <test Chromium> [screenshot directory]
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const launch = require("./browser-launch.cjs");

function serverReady(origin) {
  return new Promise(resolve => {
    const request = http.get(origin + "/packs.js", response => {
      response.resume();
      response.once("end", () => resolve(response.statusCode === 200));
      response.once("error", () => resolve(false));
    });
    request.setTimeout(1000, () => request.destroy());
    request.once("error", () => resolve(false));
  });
}

(async () => {
  const repo = path.resolve(__dirname, "..");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pack-community-"));
  const ws = path.join(root, "workspace");
  const home = path.join(root, "home");
  let server, browser;
  let logs = "";
  try {
    fs.mkdirSync(home);
    fs.cpSync(path.join(repo, "template/workspace"), ws, { recursive: true });
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), "installed_official: [reading-log]\ncatalogs: []\n");
    fs.appendFileSync(path.join(ws, "data/ui.yaml"), "\nlanguage: ja\n");
    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const origin = `http://127.0.0.1:${port}`;
    server = spawn("python3", [path.join(repo, "tests/pack-browser-server.py"), "serve", String(port)], {
      cwd: ws, env: { ...process.env, BRIDGE_HOME: ws, HOME: home, CODEX_HOME: path.join(home, ".codex") },
      stdio: ["ignore", "ignore", "pipe"],
    });
    server.stderr.on("data", chunk => { logs = (logs + chunk).slice(-6000); });
    for (let retries = 70; ; retries--) {
      if (await serverReady(origin)) break;
      if (!retries || server.exitCode !== null) throw new Error("Server did not start");
      await delay(100);
    }
    browser = await launch();
    const page = await browser.newPage({ viewport:{ width:1280,height:864 }, colorScheme:"light" });
    page.setDefaultTimeout(12000);
    await page.addInitScript(()=>localStorage.setItem("focus-edit","on"));
    const remote=await page.request.post(origin+"/api/pack-community",{
      headers:{"X-Focus":"1","X-Bridge-Remote":"1"},data:{action:"summary"}
    });
    assert.equal(remote.status(),403);
    const errors=[], chats=[];
    page.on("pageerror",e=>{errors.push(e.message);console.error(e);});
    page.on("request",r=>{if (r.url().endsWith("/api/chat")) chats.push(r.url());});
    page.on("response",async r=>{if (r.status()>=400 && r.url().includes("pack-community")) console.error(await r.text());});
    const room=page.locator(".pc-room[open]");
    const shot=async (name,full=false)=>{
      if (!process.argv[4]) return;
      const dest=path.join(process.argv[4],"pack-community-"+name+".png");
      await page.mouse.move(page.viewportSize().width-2,page.viewportSize().height/2);
      await page.waitForTimeout(350);
      await (full?page:room).screenshot({path:dest,animations:"disabled"});
    };
    const choose=async name=>room.locator('[data-pc="'+name+'"]').first().click();
    const field=name=>room.locator('[name="'+name+'"]');
    const submit=async text=>{
      if (text) await field("body").fill(text);
      await room.locator('[type="submit"]').click();
      await room.locator('[data-pc="send"]').waitFor();
      assert.equal(await room.innerText().then(t=>t.includes("本の名前は非公開")),false);
      await choose("send");
      await room.locator(".pc-detail").waitFor();
    };
    const post=async data=>{
      const r=await page.request.post(origin+"/api/reading-log",{data,headers:{"X-Focus":"1"}});
      assert.ok(r.ok(),await r.text());
      return r.json();
    };
    const book=await post({action:"add",revision:0,title:"本の名前は非公開"});
    await post({action:"start",id:book.books[0].id,revision:book.revision});
    await post({action:"add",revision:book.revision+1,title:"野の草花"});
    await page.goto(origin+"/#/packs?tab=create");
    await page.locator('#view .pk-card[data-pk-doc="reading-log"] [data-pk-doc-open]').click();
    await page.locator('#drawerBody [data-pc-open="tips"]').click();
    await room.locator(".pc-tips").waitFor();
    await choose("close");
    await page.keyboard.press("Escape");
    await page.locator('.pk-toolbar [data-pc-open="author"]').first().click();
    await room.locator(".pc-controls").waitFor();
    if (await room.locator("[data-pc-pack]").inputValue()!=="reading-log") await room.locator("[data-pc-pack]").selectOption("reading-log");
    await room.locator('[data-pc-idea="night"]').waitFor();
    assert.ok(await room.locator(".pc-controls").evaluate(e=>e.scrollHeight<=e.clientHeight+1));
    await shot("welcome");
    await choose("group");
    const shared=path.join(root,"shared");
    fs.mkdirSync(shared);
    await field("folder").fill(shared);
    await field("alias").fill("本の会");
    await choose("create");
    await room.locator(".pc-controls").waitFor();
    const guest=path.join(root,"guest");
    fs.cpSync(path.join(repo,"template/workspace"),guest,{recursive:true});
    fs.writeFileSync(path.join(guest,"data/packs.yaml"),"installed_official: [reading-log]\ncatalogs: []\n");
    const member=(action,args={})=>JSON.parse(require("node:child_process").execFileSync("python3",["-c",[
      "import json, pack_community as pc, sys", "from pathlib import Path", "ws=Path.cwd()",
      "req=dict(id='reading-log',**json.loads(sys.argv[1]))",
      "req['room']=pc.handle(ws,dict(action='load',id=req['id']))['room']",
      "print(json.dumps(pc.handle(ws,req)))"].join("\n"),JSON.stringify({action,...args})],
      {cwd:guest,env:{...process.env,PYTHONPATH:[path.join(repo,"tools"),process.env.PYTHONPATH].join(path.delimiter),BRIDGE_HOME:guest,HOME:home}}).toString());
    member("join",{path:shared,name:"読書係"});
    member("post",{kind:"question",title:"本棚を著者順にできますか？",body:"同じ作家の本を見つけたいです。",target:"shelf"});
    const topic=member("post",{kind:"idea",title:"通勤中に5分だけ読みたい",body:"乗り換えまでの短い時間に、5分だけ読めると助かります。",target:"timer"}).created;
    member("trial",{topic,on:true});
    await choose("refresh");
    await room.locator(".pc-detail").waitFor();
    await room.locator('[data-pc-flag="support"]').click();
    await room.locator('[data-pc-flag="support"][aria-pressed="true"]').waitFor();
    await choose("status");
    await field("state").selectOption("working");
    await submit("短い時間も選べるように、試してみます。");
    await choose("post");
    await field("target").selectOption("queue");
    await field("title").fill("夜は積読の本を隠したい");
    await field("body").fill("眠る前は、読みかけの一冊だけに集中したいです。");
    await room.locator('[type="submit"]').click();
    await choose("back");
    assert.match(await field("title").inputValue(),/積読/);
    await submit();
    const queue=member("load").topics[0];
    member("reply",{topic:queue.id,body:"私は積読を隠して、振り返りは残しています。よければ試してみてください。",changes:[{key:"desk-main",part:"hide:queue",value:true}]});
    await choose("refresh");
    await room.locator(".pc-msg .pc-idea").waitFor();
    await shot("inbox");
    await choose("task");
    assert.match(await page.locator('.tl-dlg input[name="title"]').inputValue(),/夜は積読/);
    await page.keyboard.press("Escape");
    await page.locator(".tl-dlg").waitFor({state:"detached"});
    await room.locator(".pc-msg .pc-idea").click();
    await choose("back");
    await choose("attach");
    await field("body").fill("私もこの設定で試しています。");
    await room.locator('[data-pc-value="2"]').selectOption("1");
    await shot("attach");
    await submit();
    const added=member("load").topics.find(t=>t.id===queue.id).entries.at(-1);
    assert.deepEqual(added.changes,[{key:"desk-main",part:"hide:queue",value:true}]);
    await choose("tips");
    await room.locator('[data-pc-idea="night"]').click();
    assert.equal(await room.locator("[data-pc-option]:checked").count(),1);
    await shot("compare");
    await room.locator('[data-pc-before="1"]').click();
    assert.match(await room.locator(".pc-sample").innerText(),/積読/);
    await room.locator("[data-pc-use]").click();
    assert.doesNotMatch(await room.locator(".pc-sample").innerText(),/積読/);
    await room.locator("[data-pc-use]").click();
    await room.locator('[data-pc="undo"]').waitFor();
    await choose("close");
    await page.goto(origin+"/#/reading-log");
    await page.locator(".rl-week").waitFor();
    assert.equal(await page.locator(".rl-queue").count(),0);
    await page.locator("#packAiBtn").click();
    await page.locator('[data-screen-ai="community"]').click();
    await choose("undo");
    await page.locator(".rl-queue").waitFor();
    await choose("locate");
    await shot("choose",true);
    await page.locator('[data-place="timer"]').click();
    await page.locator(".pc-pin").waitFor();
    await shot("side",true);
    await choose("status");
    await field("state").selectOption("released");
    await submit("手元の版と同じか確認して、タイマーを試してください。");
    const released=member("load").topics.find(row=>row.id===topic);
    member("result",{topic,ref:released.releaseId,outcome:"ok",device:"pc",body:"PCで使えました。"});
    await choose("still");
    await field("device").selectOption("phone");
    await submit("スマホではまだ困ります。");
    await room.locator(".pc-bug").first().waitFor();
    await room.locator(".pc-results .pc-done").waitFor();
    await room.locator(".pc-results .pc-bug").waitFor();
    await choose("close");
    await page.goto(origin+"/#/packs?tab=create");
    await page.locator('.pk-toolbar [data-pc-open="author"]').first().click();
    await room.locator(".pc-urgent").waitFor();
    await shot("results");
    await room.locator('input[type=search]').fill("積読");
    assert.equal(await room.locator(".pc-thread").count(),1);
    await room.locator('input[type=search]').fill("");
    await room.locator('[data-pc-topic="'+topic+'"]').click();
    await page.setViewportSize({width:390,height:768});
    await page.evaluate(()=>document.documentElement.dataset.theme="dark");
    await shot("narrow");
    assert.ok(await room.evaluate(d=>d.scrollWidth<=d.clientWidth));
    await choose("back");
    await choose("group");
    await choose("leave");
    await room.locator(".pc-intro").waitFor();
    await choose("tips");
    await room.locator('[data-pc-idea="night"]').click();
    await shot("dark-compare");
    assert.ok(await room.evaluate(d=>d.scrollWidth<=d.clientWidth));
    assert.equal(await room.locator(".pc-thread").count(),0);
    await choose("close");
    await page.setViewportSize({width:1190,height:800});
    await page.mouse.move(750,400);
    await page.evaluate(()=>setUiLanguage("en"));
    await page.locator('.pk-toolbar [data-pc-open="author"]').click();
    await room.getByRole("heading",{name:"Feedback inbox"}).waitFor();
    await choose("close");
    assert.deepEqual(errors,[]);
    assert.deepEqual(chats,[]);
    console.log("OK: shared conversations, selective preview and undo, feedback and narrow layout");
  } catch(error) {
    if (browser && process.argv[4]) {
      const page=browser.contexts()[0].pages()[0];
      await page.screenshot({path:path.join(process.argv[4],"error.png")});
      console.error((await page.locator("body").innerText()).slice(-750));
    }
    console.error(logs.slice(-700));
    throw error;
  } finally {
    await browser?.close();
    if (server?.exitCode === null) {
      server.kill();
      await once(server,"exit");
    }
    fs.rmSync(root,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
