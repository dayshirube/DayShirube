// node tests/meal-kitchen.browser.cjs <playwright-core> - <pack-folder> [screenshot]
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const {once} = require("node:events");
const {spawn} = require("node:child_process");
const launch = require("./browser-launch.cjs");
const { ownHome } = require("./own-home.cjs");

async function run() {
  const core = path.resolve(__dirname, "..");
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "meal-kitchen-test-"));
  const pack = path.join(ws, "packs/meal-kitchen");
  const source = path.resolve(process.argv[4]);
  let server, browser;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, {recursive:true});
    fs.cpSync(source, pack, {recursive:true});
    if (!fs.existsSync(path.join(ws,"tools"))) fs.symlinkSync(path.join(core,"tools"), path.join(ws,"tools"),"dir");
    fs.writeFileSync(path.join(ws,"data/packs.yaml"), JSON.stringify({installed_official:[], enabled:[], catalogs:[]}));
    const profile=path.join(ws,"data/profile.yaml");
    fs.writeFileSync(profile,fs.readFileSync(profile,"utf8").replace("pack_welcome: true","pack_welcome: false"));
    const probe=net.createServer().listen(0,"127.0.0.1");
    await once(probe,"listening");
    const port=probe.address().port; await new Promise(ok=>probe.close(ok));
    const origin="http://127.0.0.1:"+port;
    server=spawn("python3",[path.join(core,"tools/tasks.py"),"serve",String(port)],{cwd:ws,env:{...ownHome(),BRIDGE_HOME:ws},stdio:"ignore"});
    let ready=false;
    for(let i=0;i<120 && !ready;i++) {
      if(server.exitCode!==null) throw Error("fixture server stopped");
      try {const response=await fetch(origin+"/data.js"); await response.text(); ready=response.ok;} catch {}
      if(!ready) await new Promise(ok=>setTimeout(ok,100));
    }
    assert(ready);
    browser=await launch();
    const page=await browser.newPage({viewport:{width:1470,height:950},locale:"ja-JP"});
    page.setDefaultTimeout(15000);
    const errors=[]; page.on("pageerror",e=>errors.push(e.message));
    await page.goto(origin+"/#/packs?tab=installed");
    await page.locator('[data-pack="meal-kitchen"]').click();
    const [install]=await Promise.all([page.waitForResponse(r=>r.url()===origin+"/api/packs" && r.request().method()==="POST",{timeout:60000}),
      page.locator("dialog.pk-confirm").getByRole("button",{name:"入れる"}).click()]);
    assert(install.ok(), "パックを有効にする応答 " + install.status());
    await page.locator('#nav [data-route="meal-kitchen"]').waitFor({state:"attached",timeout:20000});
    const go=async()=>{await page.goto(origin+"/#/meal-kitchen"); await frame.getByRole("heading",{name:"献立の候補"}).waitFor();};
    const frame=page.frameLocator('iframe[data-pack-frame="meal-kitchen"]');
    const btn=name=>frame.getByRole("button",{name,exact:true});
    const saved=()=>frame.locator("#detail").waitFor({state:"hidden"});
    await go();
    await frame.locator(".recipe-card").nth(2).waitFor();
    const widths=await frame.locator(".recipe-card img").evaluateAll(imgs=>Promise.all(imgs.map(async img=>{
      await img.decode(); return img.naturalWidth;
    })));
    assert(widths.length===3 && widths.every(w=>w>100));
    // 写真を選ばずに閉じても、もとの会話や下書きを変更しない。
    const prior=await page.evaluate(()=>CH.panes[CH.ap].draft);
    await btn("冷蔵庫・調味料の写真を選ぶ").click();
    await page.locator("dialog.ask-ok").getByRole("button",{name:"キャンセル"}).click();
    assert.equal(await page.evaluate(()=>CH.panes[CH.ap].draft),prior);
    await btn("冷蔵庫・調味料の写真を選ぶ").click();
    const picker=page.locator("dialog.ask-ok");
    await picker.locator("input[type=file]").setInputFiles(path.join(pack,"docs/oyakodon.jpg"));
    await picker.getByRole("button",{name:"写真を添えてチャットを開く"}).click();
    await page.locator("#screenChat .chat-input").waitFor();
    assert.equal(new URL(page.url()).hash, "#/meal-kitchen");
    const draft=await page.evaluate(()=>({text:CH.panes[CH.ap].draft,photos:CH.panes[CH.ap].imgs.length}));
    assert.equal(draft.photos,1);assert.match(draft.text,/調味料/);
    const request=draft.text.match(/依頼ID：(\w+)/)[1];
    // Write candidates the way the skill tells an AI to: one JSON file, never overwritten.
    function propose(data,id=request) {
      const folder=path.join(ws,"data/pack-store/meal-kitchen/group-entries"), file=path.join(folder,"ai-"+id+"-1.json");
      if(fs.existsSync(file)) return "登録済み";
      fs.mkdirSync(folder,{recursive:true});
      fs.writeFileSync(file,JSON.stringify({index:{state:"draft",...data}}));
      return "確認待ちに保存";
    }
    const pantry={kind:"pantry",foods:["ご飯","卵","鶏もも肉","玉ねぎ"],seasonings:["しょうゆ","みりん","だし汁"],uncertain:["奥の瓶"]};
    propose(pantry); await page.reload();
    await btn("写真に写った食材・調味料 を確認").click();
    assert.match(await frame.locator("#detail").innerText(),/奥の瓶/);
    await btn("確認したものを追加").click(); await saved();
    assert.match(await frame.locator(".recipe-card").first().innerText(),/親子丼[\s\S]*そろっています/);
    assert.match(propose(pantry),/登録済み/);
    if (process.argv[5]) {
      await page.reload();
      await frame.locator(".stock-line").filter({hasText:"そろっています"}).waitFor();
      await frame.locator(".recipe-card img").evaluateAll(imgs=>Promise.all(imgs.map(img=>img.decode())));
      await frame.locator(".recipe-card img").first().scrollIntoViewIfNeeded();
      await frame.locator("main").screenshot({path:path.resolve(process.argv[5]),animations:"disabled"});
    }
    await frame.locator(".recipe-card").first().click();
    assert.match(await frame.locator("#detail").innerText(),/CC BY-SA 2.0/);
    const shared=await frame.locator("body").evaluate(()=>shareText(PRESETS[0]));
    assert.match(shared,/cookpad.com\/jp\/recipes\/18442207/); assert.doesNotMatch(shared,/奥の瓶|食事履歴/);
    await btn("レシピをコピー").click();
    await btn("食べた分を記録").click();
    const protein=Number(await frame.locator("#nut-p").inputValue());
    await frame.locator("#portion").fill("0.5"); await btn("食事を保存").click(); await saved();
    await frame.locator(".summary-card").waitFor();
    assert.equal(await frame.locator(".stats b").first().innerText(),(Math.round(protein*0.5*10)/10)+" g");
    await btn("手で記録").click();await frame.locator("#meal-name").fill("分量が不明の副菜");await btn("食事を保存").click();await saved();
    assert.match(await frame.locator(".summary-card").innerText(),/1 \/ 2件/);
    await frame.locator("#period .ds-pick-btn").click();await frame.getByRole("option",{name:"直近7日"}).click();
    assert.equal(await frame.locator(".week-table>div").count(),7);
    assert.equal(await frame.locator(".week-table").getByText("未記録",{exact:true}).count(),6);
    // AIの料理候補と食事写真の推定は、個別に確認するまで記録件数を増やさない。
    const day=await frame.locator("#journal-date").inputValue();
    const photoMeal={kind:"meal",date:day,name:"写真で確認した丼",slot:"昼食",portion:1,nutrition:{kcal:360,p:16,f:8,c:52},basis:"試験用の推定値"};
    propose(photoMeal,"photo-sample");
    const recipe={kind:"recipe",name:"試験用の卵料理",minutes:10,ingredients:[{name:"卵",amount:"1個"}],steps:["卵に火を通す。"],nutrition:{kcal:70,p:6,f:5,c:0.2},basis:"試験用の分量",sourceTitle:"公開レシピのテスト",url:"https://example.org/recipe",popularity:"試験用の指標",popularityUrl:"https://example.org/list"};
    propose(recipe,"recipe-sample");
    await page.reload();await frame.locator(".recipe-card").first().waitFor();
    await btn("写真で確認した丼 を確認").click();
    await frame.locator("#meal-name").fill("自分で確認した丼");await btn("食事を保存").click();await saved();
    assert.match(propose(photoMeal,"photo-sample"),/登録済み/);
    await btn("何を作る？").click();await btn("試験用の卵料理 を確認").click();await btn("候補に加える").click();
    await frame.locator(".recipe-card").filter({hasText:"試験用の卵料理"}).waitFor();
    // Malformed candidates explain the problem and can only be dismissed.
    propose({...photoMeal,name:"形の違う食事",nutrition:{kcal:"360"}},"broken-sample");
    propose({...recipe,name:"危ない出典",url:"javascript:alert(1)"},"broken-url");
    await page.reload();
    for(const [name,reason] of [["形の違う食事",/kcalは0〜20000の数値/],["危ない出典",/出典はhttpsのURL/]]) {
      await btn(name+" を確認").click();
      assert.match(await frame.locator("#detail").innerText(),reason);
      assert.equal(await btn("候補に加える").count()+await btn("食事を保存").count(),0);
      await btn("この候補を閉じる").click();await saved();
      assert.equal(await btn(name+" を確認").count(),0);
    }
    await btn("食事記録").click();await btn("食事の写真を選ぶ").click();
    assert.match(await page.locator("dialog.ask-ok").innerText(),/食卓の写真/);
    await page.locator("dialog.ask-ok").getByRole("button",{name:"キャンセル"}).click();
    await page.setViewportSize({width:460,height:800}); await btn("何を作る？").click();
    assert(await frame.locator("html").evaluate(el=>el.scrollWidth<=el.clientWidth+1),"mobile overflow");
    await require("./meal-kitchen-storage.cjs")({page,frame,btn,saved,propose,pack,shots:process.argv[5] && path.dirname(path.resolve(process.argv[5]))});
    assert.deepEqual(errors,[]);
    console.log("食卓の写真・在庫・PFC・共有、料理の外側クリックとタップ、動画リンク、間取り・棚・購入日・期限・既存データと再読込・狭幅 OK");
  } finally {
    if(browser) await browser.close();
    if(server && server.exitCode===null){const stopped=once(server,"exit");server.kill();await stopped;}
    fs.rmSync(ws,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
