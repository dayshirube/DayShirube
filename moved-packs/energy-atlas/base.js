"use strict";
// Shared by the pages: numbers, names, links to the sources and the empty state.
const $=id=>document.getElementById(id);
const esc=DSUI.esc;
const names=["北海道","東北","東京","中部","北陸","関西","中国","四国","九州","沖縄","全国"];
const mw=n=>n.toLocaleString("ja-JP");
const pct=n=>n.toFixed(1)+"%";
const kw=n=>mw(Math.abs(n)<995?Math.round(n)/10:Math.round(n/10))+"万kW";   // from MW
const clock=n=>String(Math.floor(n/2)).padStart(2,"0")+(n%2?":30":":00");
const openRef=target=>DayShirube.call("ui.openReference",{target}).catch(()=>DSUI.toast("出典を開けませんでした"));
const refButtons=refs=>refs.map(([name],i)=>`<button class="ds-btn" data-ref="${i}">${esc(name)}</button>`).join("");
// A page without records: one button hands the request to the AI.
const noData=(title,ask)=>DSUI.empty({title,body:"公開データをこのPCに取り込むと表示されます。取り込みのあと、画面を開き直してください。",button:{label:"AIに取り込みを頼む",data:{ask}}});
addEventListener("click",e=>{
  const ask=e.target.closest?.("[data-ask]")?.dataset.ask;
  if(ask) DSUI.chat(ask).catch(()=>DSUI.toast("チャットを開けませんでした"));
});
