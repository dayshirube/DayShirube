const assert = require("node:assert/strict");
const path = require("node:path");

async function checkStorage({page,frame,btn,saved,propose,pack,shots}) {
  const field=(row,key)=>row.locator('[data-field="'+key+'"]');
  const fridge=()=>frame.locator('.house-plan button[data-place="fridge"]').click();
  const lot=(name)=>frame.locator(".lot").filter({has:frame.getByText(name,{exact:true})});
  const dialog=frame.locator("#detail");
  const shot=async(name,selector="main")=>{
    if(shots) {
      await frame.locator(selector).getByRole("heading").first().hover();
      await frame.locator(selector).screenshot({path:path.join(shots,name+".png"),animations:"disabled"});
    }
  };
  const assertNoOverflow=async()=>assert(await frame.locator("html").evaluate(el=>el.scrollWidth<=el.clientWidth+1),"家の食品庫の横幅");

  await page.setViewportSize({width:1470,height:950});
  await btn("何を作る？").click();
  await frame.locator('[data-recipe="nikujaga"]').click();
  await frame.locator("#dialog-title").click();
  assert(await dialog.isVisible(),"料理の内側は閉じない");
  const video=frame.locator("video.pb-video");
  const mediaFrame=page.frames().find(f=>f.url().includes("/pack-frame/meal-kitchen/"));
  assert.match(await dialog.innerText(),/至高の無水肉じゃが[\s\S]*豚バラ/);
  await mediaFrame.waitForFunction(()=>document.querySelector(".pb-video")?.readyState>=1);
  assert.equal(await video.evaluate(v=>Math.round(v.duration)),818);
  await btn("動画で見る").click();await frame.locator(".pb-player-big").click();
  await mediaFrame.waitForFunction(()=>{const v=document.querySelector(".pb-video");return v && !v.paused && v.currentTime>0.1;});
  await frame.locator(".pb-bar-row [data-act=rate]").click();
  assert.equal(await video.evaluate(v=>v.playbackRate),1.5);
  await video.evaluate(v=>{window.testPlayingVideo=v;});
  async function backdropPoint() {
    const rect=await dialog.boundingBox(), iframe=await page.locator('iframe[data-pack-frame="meal-kitchen"]').boundingBox();
    const x=Math.max(iframe.x+2,rect.x-7), y=Math.max(iframe.y+2,Math.min(rect.y+14,page.viewportSize().height-4));
    return {x,y};
  }
  const point=await backdropPoint(); await page.mouse.click(point.x,point.y); await saved();
  assert(await frame.locator("body").evaluate(()=>window.testPlayingVideo.paused),"閉じると動画も止まる");
  await frame.locator('[data-recipe="oyakodon"]').click();
  const touchPoint=await backdropPoint();
  const devtools=await page.context().newCDPSession(page);
  await devtools.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[touchPoint]});
  await devtools.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await saved();await devtools.detach();
  await frame.locator('[data-recipe="oyakodon"]').click();await page.keyboard.press("Escape");await saved();

  // 身元が分かっているのは試験用の食品のみ。全景・接写に相当する入力を通常の確認待ちに渡す。
  const items=[
    {name:"牛乳",place:"fridge",zone:"ドアポケット",position:"手前",purchasedOn:"2026-12-01",expiryType:"賞味期限",expiresOn:"2026-12-10",evidence:"レシートとラベルの見本"},
    {name:"卵",place:"fridge",zone:"中段",position:"右奥",expiryType:"賞味期限",expiresOn:"2026-12-14",evidence:"パックのラベルの見本"},
    {name:"木綿豆腐",place:"fridge",zone:"上段",position:"左",expiryType:"消費期限",expiresOn:"2026-12-05",purchasedOn:"2026-12-02"},
    {name:"にんじん",place:"fridge",zone:"野菜室",position:"左手前"},
    {name:"パスタ",place:"pantry",zone:"中段",expiryType:"賞味期限",expiresOn:"2027-05"},
    {name:"しょうゆ",category:"seasoning",place:"spices",zone:"下段"},
    {name:"確認できない品"}
  ];
  const photo={kind:"pantry",items,uncertain:["奥の箱の印字"]};
  await btn("家の食品庫").click();await fridge();
  await frame.locator(".sample-stock summary").click();
  assert(await frame.locator(".sample-stock img").evaluate(async img=>{await img.decode();return img.naturalWidth>100;}));
  await frame.locator('[data-zone="中段"]').click();
  await btn("この収納の写真を送る").click();
  const choose=page.locator("dialog.ask-ok");
  const prompt=await choose.innerText();
  assert.match(prompt,/置き場所ID：fridge（冷蔵庫）。段・区画：中段/);
  const batch=prompt.match(/依頼ID：(\w+)/)[1];
  await choose.locator("input[type=file]").setInputFiles([path.join(pack,"docs/oyakodon.jpg"),path.join(pack,"docs/nikujaga.jpg")]);
  await choose.getByRole("button",{name:"写真を添えてチャットを開く"}).click();
  await page.waitForURL("**/#/chat");
  await page.waitForFunction(id=>CH.panes[CH.ap].draft.includes(id) || [...document.querySelectorAll("textarea")].some(t=>t.value.includes(id)),batch);
  assert.match(propose(photo,batch),/確認待ちに保存/);
  await page.goto(page.url().split("#")[0]+"#/meal-kitchen");
  await frame.getByRole("heading",{name:"献立の候補"}).waitFor();
  await btn("写真に写った食材・調味料 を確認").click();
  const rows=dialog.locator("[data-stock-row]");
  assert.equal(await rows.count(),7);
  assert.equal(await field(rows.nth(4),"expiresOn").inputValue(),"2027-05");
  assert.equal(await field(rows.nth(1),"purchasedOn").inputValue(),"");
  await rows.last().locator("[data-include]").uncheck();
  await btn("確認したものを追加").click();await saved();
  assert.match(propose(photo,batch),/登録済み/);
  await btn("家の食品庫").click();
  assert.equal(await lot("確認できない品").count(),0);
  assert.match(await lot("パスタ").innerText(),/賞味期限 2027-05/);
  assert.match(await lot("しょうゆ").innerText(),/調味料棚/);
  assert.match(await lot("ご飯").innerText(),/置き場所未設定[\s\S]*購入日 未確認/);
  await shot("home",".storage-columns");
  await fridge();
  assert.equal(await frame.locator(".shelf-zone").count(),6);
  assert.match(await frame.locator('[data-zone="中段"]').innerText(),/卵.*右奥/s);
  assert.match(await lot("牛乳").innerText(),/2026-12-10[\s\S]*2026-12-01/);
  assert.match(await lot("木綿豆腐").innerText(),/消費期限 2026-12-05/);
  await shot("storage",".storage-columns");
  await frame.locator('[data-zone="ドアポケット"]').click();
  assert.equal(await frame.locator(".lot").count(),1);await lot("牛乳").click();
  // 入力中の確認画面は外を押しても入力を維持する。
  const outside=await backdropPoint();await page.mouse.click(outside.x,outside.y);assert(await dialog.isVisible());
  await field(dialog,"position").fill("右手前");await btn("食品を保存").click();await saved();
  assert.match(await lot("牛乳").innerText(),/右手前/);
  await btn("すべて表示").click();await frame.locator('.back-home').click();
  await frame.locator('.map-pin[data-place="pantry"]').click();assert.match(await lot("パスタ").innerText(),/賞味期限 2027-05/);
  await frame.locator('.back-home').click();
  const another={kind:"pantry",items:[{name:"牛乳",place:"fridge",zone:"ドアポケット",expiryType:"賞味期限",expiresOn:"2026-12-17"}]};
  propose(another,"second-milk"); await page.reload();
  await btn("写真に写った食材・調味料 を確認").click();await btn("確認したものを追加").click();await saved();
  await btn("家の食品庫").click();
  assert.equal(await lot("牛乳").count(),2);
  const sketch=await frame.locator("body").evaluate(()=>{
    const canvas=document.createElement("canvas");canvas.width=160;canvas.height=100;
    const c=canvas.getContext("2d");c.fillStyle="white";c.fillRect(0,0,160,100);c.strokeStyle="black";c.strokeRect(4,4,152,92);c.strokeRect(4,4,70,50);
    return canvas.toDataURL().split(",")[1];
  });
  await frame.locator('input[data-storage-image="home"]').setInputFiles({name:"test-plan.png",mimeType:"image/png",buffer:Buffer.from(sketch,"base64")});
  await frame.getByRole("heading",{name:"自分の間取り"}).waitFor();
  assert(await frame.locator(".house-plan img").evaluate(img=>img.complete && img.naturalWidth===160));
  await btn("置き場所を追加").click();await frame.locator("#place-name").fill("廊下の備蓄棚");await frame.locator("#place-room").fill("廊下");
  await frame.locator("[data-position-map]").click({position:{x:50,y:80}});
  assert.notEqual(Number(await frame.locator("#pin-x").inputValue()),50);
  await btn("置き場所を保存").click();await saved();
  await frame.locator(".map-pin").filter({hasText:"廊下の備蓄棚"}).click();await btn("食品を追加").click();
  await field(dialog,"name").fill("水");await field(dialog,"zone").fill("下段");
  await field(dialog,"expiresOn").fill("2028-02");await btn("食品を保存").click();
  assert(await frame.locator("#dialog-error").innerText());await field(dialog,"expiryType").selectOption("賞味期限");
  await btn("食品を保存").click();await saved();assert.match(await lot("水").innerText(),/2028-02/);
  await frame.locator(".ref-photo summary").click();await frame.locator('input[data-storage-image]').setInputFiles({name:"test-shelf.png",mimeType:"image/png",buffer:Buffer.from(sketch,"base64")});
  await frame.locator(".ref-photo img").waitFor({state:"attached"});
  await page.reload();await btn("家の食品庫").click();
  await frame.getByRole("heading",{name:"自分の間取り"}).waitFor();
  await frame.locator(".map-pin").filter({hasText:"廊下の備蓄棚"}).click();await frame.locator(".ref-photo summary").click();
  await frame.locator(".ref-photo img").waitFor();assert.match(await lot("水").innerText(),/2028-02/);
  await lot("水").click();await btn("使い切った").click();await btn("戻る").click();
  await btn("使い切った").click();await btn("在庫から外す").click();await saved();
  assert.equal(await lot("水").count(),0);
  await page.setViewportSize({width:390,height:800});await assertNoOverflow();
  await frame.locator(".back-home").click();await assertNoOverflow();await fridge();await frame.locator('[data-zone="野菜室"]').click();
  assert.equal(await frame.locator(".lot").count(),1);await assertNoOverflow();
  const checks=await frame.locator("body").evaluate(()=>{
    const initial=inventory({foods:["トマト"],seasonings:["塩"]});
    const lots=[{...emptyLot(),name:"牛乳",category:"food",place:"fridge",id:"one",purchasedOn:"2026-12-01",expiresOn:"2026-12-10",expiryType:"賞味期限"}];
    combineSeen(lots,{...emptyLot(),name:"牛乳",place:"fridge"},"auto");
    combineSeen(lots,{...emptyLot(),name:"牛乳",place:"fridge",expiresOn:"2026-12-17",expiryType:"賞味期限"},"auto");
    let ambiguous=false;try{combineSeen(lots,{...emptyLot(),name:"牛乳",place:"fridge"},"auto");}catch{ambiguous=true;}
    const seen=new Set(), packs=[], egg={...emptyLot(),name:"卵",expiryType:"賞味期限",expiresOn:"2026-12-12"};
    combineSeen(packs,egg,"auto",seen);combineSeen(packs,egg,"auto",seen);
    const available=availableNames({lots:[...packs,{...egg,name:"生肉",expiryType:"消費期限"},{...egg,name:"塩",expiresOn:"",category:"seasoning"}]},"2026-12-13");
    return [initial.lots.length,initial.lots[0].place,lots.length,lots[0].purchasedOn,ambiguous,isDate("2026-02-30"),overdue({expiresOn:"2026-12"},"2026-12-31"),overdue({expiresOn:"2026-12"},"2027-01-01"),packs.length,available];
  });
  assert.deepEqual(checks,[2,"",2,"2026-12-01",true,false,false,true,2,{foods:["卵"],seasonings:["塩"]}]);
}
module.exports=checkStorage;
