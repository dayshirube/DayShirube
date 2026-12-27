// node tests/wardrobe.browser.cjs <playwright-core> <テスト専用 Chromium または -> [紹介画像の保存先]
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const {once} = require("node:events");
const {spawn} = require("node:child_process");
const launch = require("./browser-launch.cjs");
const { ownHome } = require("./own-home.cjs");

(async () => {
  const core = path.resolve(__dirname, "..");
  const workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wardrobe-ui-")));
  const pictures = process.argv[4];
  let server, browser;
  try {
    fs.cpSync(path.join(core, "template/workspace"), workspace, {recursive:true});
    fs.writeFileSync(path.join(workspace, "data/packs.yaml"), JSON.stringify({installed_official:["wardrobe"], enabled:[], catalogs:[]}));
    const probe = net.createServer().listen(0,"127.0.0.1");
    await once(probe,"listening");
    const port = probe.address().port, origin = "http://127.0.0.1:" + port;
    await new Promise(resolve => probe.close(resolve));
    server = spawn("python3",[path.join(core,"tools/tasks.py"),"serve",String(port)],{cwd:workspace,env:{...ownHome(),BRIDGE_HOME:workspace},stdio:"ignore"});
    async function ledger() {
      const response = await fetch(origin+"/api/wardrobe",{headers:{"X-Focus":"1"}});
      assert.equal(response.status,200,"開いているパックの台帳を取得");
      return response.json();
    }
    for (let attempt=0;attempt<100;attempt++) {
      try { if ((await ledger()).revision === 0) break; } catch {}
      await new Promise(resolve => setTimeout(resolve,100));
    }
    browser = await launch();
    const page = await browser.newPage({viewport:{width:1390,height:1050},locale:"ja-JP",reducedMotion:"reduce",colorScheme:"light"});
    const errors = [];
    page.on("pageerror", ex => errors.push(ex.message));
    await page.addInitScript(() => localStorage.setItem("focus-edit","on"));
    await page.goto(origin + "/#/today");
    await page.mouse.move(3,220);
    await page.locator('#nav a[data-route="wardrobe"]').click();
    await page.mouse.move(700,500);
    const root = page.locator(".wd-app");
    const nav = tab => root.locator(`[data-wd-tabs] [data-v="${tab}"]`).click();
    async function shot(name,surface=root) {
      if (!pictures) return;
      const file=path.join(pictures,name+".png");
      fs.mkdirSync(path.dirname(file),{recursive:true});
      if(surface===page)await page.waitForFunction(()=>Number(getComputedStyle(document.getElementById("toast")).opacity)===0);
      await surface.screenshot({path:file});
    }

    await root.locator('.wdc-grid img').nth(5).waitFor();
    assert.equal((await ledger()).revision,0);
    await shot("closet");
    await root.getByRole("button",{name:"アウター",exact:true}).click();
    assert.equal(await root.locator(".wdc-card").count(),1);
    await root.getByRole("button",{name:"すべて",exact:true}).click();
    const search = root.getByRole("searchbox");
    await search.fill("ブルー");
    await page.evaluate(()=>render(false));
    assert.equal(await search.evaluate(input=>input === document.activeElement && input.value === "ブルー"),true);
    assert.equal(await root.locator(".wdc-card").count(),1);
    await search.fill("");
    await nav("studio");
    const canvas = root.locator(".wf-stage canvas");
    const people=root.getByRole("group",{name:"見本モデル",exact:true});
    const stage=root.locator(".wf-stage");
    const personLabel={woman:"女性",man:"男性"};
    const directions=["front","right","back","left"];
    const modelFile=(person,angle)=>"model-"+(person==="woman" ? "woman-" : "")+angle+".webp";
    const framePaint=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const canvasImage=()=>canvas.evaluate(c=>c.toDataURL());
    const selectedIds=()=>root.locator("[data-wf-remove]").evaluateAll(buttons=>buttons.map(b=>b.dataset.wfRemove));
    async function turn(degrees) {
      await root.locator("[data-wf-range]").fill(String(degrees));
      await framePaint();
      assert.equal(await canvas.getAttribute("aria-valuenow"),String(degrees));
    }
    async function sampleReady(person) {
      await people.getByRole("button",{name:personLabel[person],exact:true,pressed:true}).waitFor();
      await root.getByText(personLabel[person]+"の見本 · 4方向",{exact:true}).waitFor();
      assert.equal(await stage.getAttribute("aria-busy"),"false");
      const faces=await stage.locator("[data-wf-view] img").evaluateAll(images=>
        images.map(img=>new URL(img.src).pathname.split("/").pop()));
      assert.deepEqual(faces,directions.map(angle=>modelFile(person,angle)));
      await framePaint();
    }
    async function choosePerson(person) {
      await people.getByRole("button",{name:personLabel[person],exact:true}).click();
      await sampleReady(person);
    }
    // Compare only the rendered portrait (the surrounding labels and clothes do not count).
    async function portrait() {
      return canvas.evaluate(c=>{
        const patch=document.createElement("canvas");
        patch.width=36;patch.height=42;
        const ctx=patch.getContext("2d"), height=c.height;
        ctx.drawImage(c,c.width/2-height*.067,height*.046,height*.134,height*.154,0,0,patch.width,patch.height);
        return Array.from(ctx.getImageData(0,0,patch.width,patch.height).data);
      });
    }
    // At a fixed frontal view the canvas is transparent around the model. Measure
    // both clothing edges through the chest, waist and hips, away from hair and shoes.
    async function torsoOutline() {
      return canvas.evaluate(c=>{
        const ctx=c.getContext("2d"), result=[];
        for(const fraction of [.31,.35,.39,.43,.47,.51]) {
          const y=Math.round(c.height*fraction),row=ctx.getImageData(0,y,c.width,1).data;
          let left=0,right=c.width-1;
          while(left<c.width && row[left*4+3]<220)left++;
          while(right>=0 && row[right*4+3]<220)right--;
          if(right<=left)throw Error("正面の服の外縁が描かれていません");
          result.push(left,right);
        }
        return result;
      });
    }
    const difference=(a,b)=>a.reduce((sum,value,i)=>sum+Math.abs(value-b[i]),0)/a.length;
    async function sampleGallery(person) {
      for(const degrees of [0,40,90,180]){
        await turn(degrees);
        await shot("models/"+person+"-weekend-"+String(degrees).padStart(3,"0"));
      }
    }

    await sampleReady("woman");
    await page.waitForFunction(()=>document.querySelector(".wf-stage canvas")?.width>300);
    await canvas.press("Home");await framePaint();
    const womanOutline=await torsoOutline();
    await canvas.press("ArrowUp");await turn(40);
    const initialIds=await selectedIds(), view=await canvas.getAttribute("aria-valuetext");
    assert.match(view,/40度.*傾き 6度/);
    const woman=await portrait();
    await choosePerson("man");
    assert.deepEqual(await selectedIds(),initialIds);
    assert.equal(await canvas.getAttribute("aria-valuetext"),view);
    assert.ok(difference(woman,await portrait())>4,"同じ服と視点で見本を替えると、描かれる人物が変わる");
    await canvas.press("Home");await framePaint();
    const manOutline=await torsoOutline();
    assert.ok(manOutline.filter((x,i)=>Math.abs(x-womanOutline[i])>=2).length>=2,
      "正面の同じ服でも、写真の体形に合わせて上半身の外縁が変わる");
    await canvas.press("ArrowUp");await turn(40);
    await choosePerson("woman");
    assert.deepEqual(await selectedIds(),initialIds);
    assert.equal(await canvas.getAttribute("aria-valuetext"),view);
    assert.equal(difference(await portrait(),woman),0,"同じ見本に戻すと同じ人物に戻る");
    assert.equal((await ledger()).revision,0);
    await canvas.press("Home");await framePaint();
    assert.deepEqual(await torsoOutline(),womanOutline,"元の見本に戻すと服の輪郭も戻る");
    async function frontFabricColor() {
      await root.locator(".wf-stage[aria-busy='false']").waitFor();
      await canvas.press("Home");
      await framePaint();
      return canvas.evaluate(c=>{
        const w=Math.max(2,Math.floor(c.width*.045)), h=Math.max(2,Math.floor(c.height*.11));
        const patch=c.getContext("2d").getImageData(Math.floor((c.width-w)/2),Math.floor(c.height*.33),w,h).data;
        const channels=[0,0,0];
        let count=0;
        for(let i=0;i<patch.length;i+=4) if(patch[i+3]>200) {
          channels.forEach((_,k)=>channels[k]+=patch[i+k]);
          count++;
        }
        if (count<=patch.length/8) throw new Error("正面の服地が描かれていません");
        return channels.map(sum=>sum/count);
      });
    }
    const front = await canvasImage();
    const average = channels => channels.reduce((sum,value)=>sum+value,0)/3;
    const jacketLight = average(await frontFabricColor());
    await root.locator("[data-wf-step='15']").click();
    await framePaint();
    assert.equal(await canvas.getAttribute("aria-valuenow"),"15");
    assert.notEqual(await canvasImage(),front);
    await shot("studio");
    if (pictures) {
      await sampleGallery("woman");
      await choosePerson("man");await sampleGallery("man");
      await choosePerson("woman");
      for (let angle=0;angle<360;angle+=10) {
        await turn(angle);await shot("turns/"+String(angle).padStart(3,"0"));
      }
    }
    await nav("looks");
    await shot("looks");
    await root.locator("[data-open-look='trench-day']").click();
    await root.getByText("コットントレンチコート",{exact:true}).waitFor();
    const coatLight = average(await frontFabricColor());
    assert.ok(coatLight>jacketLight+12,"同じ人を同じ向きにして、オリーブのジャケットから明るいトレンチに着替える");
    await shot("studio-trench");
    if (pictures) {
      await root.locator("[data-wf-remove='trench']").click();
      await root.locator("[data-wf-add]").click();
      await page.locator("dialog [data-wf-item='dress']").click();
      await frontFabricColor();
      assert.deepEqual((await selectedIds()).sort(),["dress","loafers"]);
    }
    await nav("looks");
    await root.locator("[data-open-look='dress-day']").click();
    await sampleReady("woman");
    assert.deepEqual(await selectedIds(),["dress","loafers"]);
    await turn(0);
    await shot("studio-dress");
    if(pictures) {
      for(const degrees of [40,90,180]){
        await turn(degrees);
        await shot("models/woman-dress-"+String(degrees).padStart(3,"0"));
      }
    }
    assert.equal((await ledger()).revision,0);

    async function copySample(id,tab) {
      await root.locator("[data-wd-mode='demo']").click();
      await nav(tab);
      await root.locator(`[data-wdc-item="${id}"]`).click();
      const dialog = page.locator("dialog.wdc-dialog");
      await dialog.locator("[data-wde-action='copy']").click();
      await dialog.locator("[data-wde-save]").click();
      await dialog.waitFor({state:"detached"});
      await root.locator("[data-wd-mode='mine'][aria-pressed='true']").waitFor();
    }
    await copySample("indigo","closet");
    await copySample("trench","wishlist");
    const records = await ledger();
    assert.equal(records.items.length,2);
    const [owned,wanted] = records.items;
    assert.equal(wanted.status,"wishlist");
    assert.equal(owned.purchasedOn,"");
    assert.equal(owned.store,"");
    const wantedImage = await root.locator(".wdc-grid img").getAttribute("src");
    assert.equal((await fetch(origin+wantedImage)).headers.get("Content-Type"),"image/jpeg");
    await root.locator(`[data-wdc-try="${wanted.id}"]`).click();
    await root.locator("[data-wf-add]").click();
    await page.locator(`dialog [data-wf-item="${owned.id}"]`).click();
    assert.equal(await root.locator(".wf-pieces li").count(),2);
    // The same fallback people can wear personal clothes before the first body photo.
    await sampleReady("woman");
    await canvas.press("Home");await framePaint();
    const ownWoman=await portrait(),ownWomanBody=await torsoOutline(),ownOutfit=await selectedIds();
    await choosePerson("man");
    const ownMan=await portrait(),ownManBody=await torsoOutline();
    assert.deepEqual(await selectedIds(),ownOutfit);
    assert.ok(difference(ownWoman,ownMan)>4);
    assert.deepEqual(await ledger(),records,"見本の試着で本人の服・写真・コーデを書き換えない");
    const photos=page.locator("dialog.wf-dialog");
    async function uploadView(angle) {
      const file=path.join(core,"packs/wardrobe/assets",modelFile("woman",angle));
      await photos.locator(`[data-wf-photo="${angle}"]`).setInputFiles(file);
      await photos.locator(`[data-wf-clear="${angle}"]`).waitFor();
    }
    async function personalReady(count,photoKeys) {
      await root.getByText("写真 "+count+"方向から推定",{exact:true}).waitFor();
      assert.equal(await people.isVisible(),false,"本人の写真があれば見本選択を隠す");
      const refs=await stage.locator("[data-wf-view] img").evaluateAll(images=>
        images.map(img=>{const url=new URL(img.src);return [url.pathname,url.searchParams.get("id")];}));
      assert.deepEqual(refs,photoKeys.map(key=>["/api/pack-image/wardrobe",key]));
      await framePaint();
    }
    await root.locator("[data-wf-photos]").click();
    await uploadView("front");
    await photos.locator("[data-wf-done]").click();
    await personalReady(1,[(await ledger()).photos.front]);
    await root.locator("[data-wf-photos]").click();
    for(const angle of directions.slice(1))await uploadView(angle);
    await photos.locator("[data-wf-done]").click();
    const ownKeys=(await ledger()).photos;
    assert.equal(new Set(Object.values(ownKeys)).size,4);
    await personalReady(4,directions.map(k=>ownKeys[k]));
    await canvas.press("Home");await framePaint();
    const ownPortrait=await portrait();
    assert.ok(difference(ownPortrait,ownWoman)<difference(ownPortrait,ownMan),
      "直前に選んだ見本から登録済み写真で再構成した顔に切り替わる");
    const ownBody=await torsoOutline();
    assert.ok(difference(ownBody,ownWomanBody)<difference(ownBody,ownManBody),
      "同じ服の外縁にも、登録した本人の写真の体形が反映される");
    assert.deepEqual(await selectedIds(),ownOutfit);
    await shot("studio-personal");
    await root.locator("[data-wf-save]").click();
    const save = page.locator("dialog.wf-dialog");
    await save.locator("input[type=text]").fill("散歩のコーデ");
    await save.locator("[data-wf-submit]").click();
    await root.getByRole("button",{name:"散歩のコーデを試着室で開く"}).waitFor();
    assert.equal((await ledger()).looks.length,1);
    await page.reload();
    await root.getByRole("button",{name:"散歩のコーデを試着室で開く"}).click();
    await personalReady(4,directions.map(k=>ownKeys[k]));
    assert.deepEqual(await selectedIds(),ownOutfit);
    await canvas.press("Home");await framePaint();
    assert.ok(difference(await portrait(),ownPortrait)<2,"コーデを開き直しても保存した写真の顔が描かれる");
    await nav("closet");
    await root.locator("[data-wd-add]").click();
    const editor=page.locator("dialog.wdc-dialog");
    await editor.locator("[name=name]").fill("ローズのジャケット");
    await editor.locator("[name=category]").selectOption("outer");
    await editor.locator("[name=shape]").selectOption("jacket");
    await editor.getByRole("button",{name:"ローズ",exact:true}).click();
    await editor.locator("[data-wde-save]").click();
    await editor.waitFor({state:"detached"});
    const plain=(await ledger()).items.find(i=>i.name==="ローズのジャケット");
    await root.locator(`[data-wdc-try="${plain.id}"]`).click();
    const [red,green]=await frontFabricColor();
    assert.ok(red>green+20,"写真がない服も登録した色で着用できる");
    await shot("studio-without-item-photo");
    await page.setViewportSize({width:390,height:844});
    for (const tab of ["studio","looks","wishlist","closet"]) {
      await nav(tab);
      assert.ok(await root.evaluate(el => el.scrollWidth <= el.clientWidth+1),tab+" fits small screen");
    }
    await page.evaluate(()=>document.documentElement.dataset.theme="dark");
    await root.locator("[data-wd-mode='demo']").click();
    await nav("studio");
    await sampleReady("man");
    for(const person of ["woman","man"]){
      await choosePerson(person);
      const box=await people.boundingBox();
      assert.ok(box && box.x>=0 && box.x+box.width<=391,"携帯幅でモデル選択が画面に収まる");
      assert.ok(await root.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await shot("models/"+person+"-mobile-dark",page);
    }
    await choosePerson("woman");
    await shot("studio-mobile-dark",page);
    assert.ok(await canvas.boundingBox());
    await page.setViewportSize({width:1390,height:900});
    await page.goto(origin+"/#/packs?tab=installed");
    await page.locator('[data-pk-doc="wardrobe"] .pk-title').click();
    // The guide distributes its images across the gallery, examples and text.
    const guide = page.locator("#drawerBody img[src^='/pack-doc/wardrobe/']");
    await guide.nth(1).waitFor();
    await guide.evaluateAll(images => Promise.all(images.map(im => im.decode())));
    assert.deepEqual(errors,[]);
    console.log("Wardrobe gallery, sample people and outfits, personal photo priority, 3D rotation, saved looks and mobile views passed.");
  } finally {
    await browser?.close();
    if (server && server.exitCode===null) { const done=once(server,"exit");server.kill();await done; }
    fs.rmSync(workspace,{recursive:true,force:true});
  }
})().catch(e => {console.error(e);process.exitCode=1;});
