// Run with Chrome for Testing only. This profile has no host permissions, accounts or real sites.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const {execFileSync:exec,spawn} = require("node:child_process");
const assert = require("node:assert/strict");
const {chromium} = require(process.argv[2]);
const delay = require("node:timers/promises").setTimeout;
const ext = path.resolve(__dirname,"../chrome/browse"), id = "pmkehihgphpakenlnifpdmldcihmnjel";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),"browse-test-"));
const exe = path.join(tmp,"fixture"), profile=path.join(tmp,"profile");
(async()=>{
  let server, context;
  try {
    assert.match(process.argv[3], /Chrome for Testing/);
    exec("swiftc",["-D","CHROME_FIXTURE","tools/mac_desktop/ChromeBridge.swift","tests/ChromeFixture.swift","-o",exe]);
    exec("codesign",["--force","--sign","-",exe]);
    exec("python3",["-c","from chrome_dev import register, Path; import sys; register(Path(sys.argv[1]), Path(sys.argv[2]), browse=True)",exe,profile],{cwd:"tools"});
    server=spawn(exe,[],{stdio:"inherit"});
    context=await chromium.launchPersistentContext(profile,{executablePath:process.argv[3],headless:true,
      args:["--enable-unsafe-extension-debugging","--disable-extensions-except="+ext,"--load-extension="+ext,"--disable-background-networking"]});
    const origin="https://docs.example.test", page=context.pages()[0], urls=[];
    await context.route("**/*",r=>{
      const url=r.request().url();
      if(!url.startsWith(origin+"/")) return r.abort();
      urls.push(url);
      return r.fulfill({contentType:"text/html",body:'<form action="/search"><input name=q type=search></form><details><summary>Windows</summary><a href="/docs/article">Read</a></details>'});
    });
    await page.goto(origin+"/help");
    const b=await context.browser().newBrowserCDPSession(), cdp=await context.newCDPSession(page);
    const [tab]=(await b.send("Target.getTargets",{filter:[{type:"tab"}]})).targetInfos;
    async function activate(){
    await b.send("Extensions.triggerAction",{id,targetId:tab.targetId});
    let popup;
    const deadline=Date.now()+5000;
    while (!popup && Date.now()<deadline) {
      await delay(100);
      popup=(await cdp.send("Target.getTargets")).targetInfos.find(t=>t.url.endsWith("/popup.html"));
    }
    assert.ok(popup);
    const {sessionId}=await cdp.send("Target.attachToTarget",{targetId:popup.targetId});
    const result = new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error("Popup did not respond")),6500);
      cdp.on("Target.receivedMessageFromTarget",e=>{
        if(e.sessionId!==sessionId)return;
        const msg=JSON.parse(e.message);
        if(msg.id===1){clearTimeout(timer);if(msg.result.exceptionDetails) reject(Error(msg.result.exceptionDetails.exception?.description)); else resolve(msg.result.result.value);}
      });
    });
    const expression = `(async()=>{for(let i=0;i<40;i++){
      if(document.querySelector("#connection")?.dataset.state==="connected" && document.querySelector("#go")?.hidden===false){document.querySelector("#go").click();return "go"}
      await new Promise(r=>setTimeout(r,100))}return document.querySelector("#info").innerText})()`;
    await cdp.send("Target.sendMessageToTarget",{sessionId,message:JSON.stringify({id:1,method:"Runtime.evaluate",params:{expression,awaitPromise:true,returnByValue:true}})});
    assert.equal(await result,"go");
    return popup.targetId;
    }
    await page.setViewportSize({width:680,height:430});
    await page.addStyleTag({content:"body{margin:50px;font:16px system-ui;color:#173548}input{display:block;width:100%;height:42px;border:1px solid #aec7ca;border-radius:8px;margin-bottom:40px} details{width:200px;padding:14px;background:#eef5f5;border-radius:10px}summary{cursor:pointer}"});
    const guidePopup=await activate();
    const guide=page.locator("[data-dayshirube-guide]");
    await guide.waitFor({state:"attached",timeout:5000});
    await b.send("Target.closeTarget",{targetId:guidePopup});
    assert.equal(await page.locator("details").evaluate(d=>d.open),false);
    assert.equal(await page.locator("input").inputValue(),"");
    assert.equal(page.url(),origin+"/help");
    if(process.env.DS_SHOT) await page.screenshot({path:process.env.DS_SHOT});
    await page.keyboard.press("Escape");
    await guide.waitFor({state:"detached",timeout:2000});
    await activate();
    await page.waitForURL("**/docs/article",{timeout:12000});
    assert.deepEqual(urls.filter(x=>!x.endsWith("favicon.ico")),[origin+"/help",origin+"/search?q=fixture",origin+"/docs/article"]);
    console.log("PASS extension with activeTab and signed fixture");
  }finally{await context?.close();server?.kill();fs.rmSync(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
