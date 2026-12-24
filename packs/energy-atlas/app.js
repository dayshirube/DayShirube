"use strict";
(async()=>{
  const pages={energy:["エネルギーの流れ",openEnergy],town:["町のエネルギー",openTown],world:["日本と世界",openWorld],power:["電気の地図",openPower]};
  await DSUI.theme();
  $("app").innerHTML=`<div id="place"></div>${Object.keys(pages).map(id=>`<section id="${id}" hidden></section>`).join("")}`;
  const show=id=>{
    for(const key of Object.keys(pages)) $(key).hidden=key!==id;
    if(id!=="energy") openEnergy.stop();
    if(id!=="world") stopWorld();
    pages[id][1]();
  };
  DSUI.tabs($("place"),{value:"energy",items:Object.entries(pages).map(([value,[label]])=>({value,label})),onChange:show});
  show("energy");
})();
