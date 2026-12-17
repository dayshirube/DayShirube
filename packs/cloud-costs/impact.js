"use strict";
const CloudImpact=(()=>{
  const {esc:e}=DSUI;
  // Follow consumers, never providers. Telemetry is not a runtime prerequisite.
  function trace(nodes,origin){
    const paths=new Map([[origin,[origin]]]);
    for(const [id,path] of paths){
      if(nodes.find(n=>n.id===id)?.symbol==="monitor")continue;
      for(const n of nodes){
        if(n.links.includes(id)&&!paths.has(n.id))paths.set(n.id,[...path,n.id]);
      }
    }
    return paths;
  }
  function draw({root,nodes,observations,scope,selected,s,stamp}){
    const name=id=>nodes.find(n=>n.id===id).name;
    const paths=trace(nodes,selected);
    const groups=[[],[]], signals=[];
    for(const n of nodes){
      const path=paths.get(n.id);
      const role=!path?"":path.length===1?"origin":path.length===2?"direct":"indirect";
      if(path?.length>1)groups[path.length===2?0:1].push(path);
      const b=root.querySelector('.arc-node[data-component="'+n.id+'"]');
      const obs=observations.get(n.id);
      const bad=obs.tone==="bad";
      const failures=n.app?s["requests:"+n.app]?.value?.["5xx"]:null;
      const note=[bad?obs.badge:"",failures>0?"5xx "+failures.toLocaleString("ja-JP")+"件":""];

      if(bad||failures>0)signals.push(`<button type="button" class="ds-btn sm" data-component="${n.id}">${e(n.name+" ・ "+note.filter(Boolean).join(" / "))}</button>`);
      b.dataset.impact=role;
      b.classList.toggle("arc-alert",bad);
      b.querySelector(".impact-label").textContent=({origin:"起点",direct:"直接",indirect:"間接"})[role]||"";
    }
    const observed=observations.get(selected);
    const origin=nodes.find(n=>n.id===selected);
    const source=s[origin.app?"app:"+origin.app:selected==="job"?"job":"health"];
    const evidence=observed.badge||"未確認";
    const at=source?.at&&!source.error&&evidence!=="未確認"?" ・ "+stamp(source.at)+" JST":"";
    const text=observed.tone==="bad"?"要確認の起点":"仮定した起点";
    const section=(label,paths,cls)=>`<div class="impact-group ${cls}"><strong>${label}　${paths.length}件</strong>
      ${paths.map(path=>`<div>${e(path.slice(1).map(name).join(" → "))}</div>`).join("")}</div>`;
    root.querySelector(".impact-summary").innerHTML=`<div class="op-line"><strong>${e(name(selected))} が使えない場合</strong><small>${text} ・ ${e(evidence+at)}</small></div>
      <p>${e(CloudConfig.impact(origin))}</p>
      <div class="impact-signals"><small>観測した要確認項目・直近15分の 5xx</small>${signals.join("")||"<small>取得分に該当なし</small>"}</div>
      <p class="op-note">部品を押すと起点を変更できます。赤枠は要確認、橙枠は直接、紫の破線は間接の影響候補です。利用者への影響は未確認です。</p>`;
    root.querySelector(".arc-detail").innerHTML=`<strong>影響候補　${paths.size-1}部品</strong>
      <p>起点　${e(name(selected))}</p>
      ${section("直接",groups[0],"direct")}${section("間接",groups[1],"indirect")}
      <p class="op-note">${paths.size===1?"図に依存先としてこの部品を使う他の部品はありません。":"起点から利用側へ順に表示しています。"} 図にない依存関係や実際の停止状況は別に確認してください。</p>
      <button class="op-link" data-to="health" data-app="${e(origin.app)}">稼働状況へ →</button>
      <button class="op-link" data-to="errors">エラー分析へ →</button>`;
    return paths;
  }
  return {trace,draw};
})();
