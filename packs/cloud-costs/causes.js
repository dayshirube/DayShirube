"use strict";
const CloudCauses=(()=>{
  const {esc:e}=DSUI;
  // Only explicit component records are actionable. Never infer from mentions in prose.
  function instruction(scope,db){
    const ids=CloudArchitecture.layout(scope,!!db).map(n=>n.id+"="+n.name).join("、");
    return "\n原因候補の各行は「候補部品：ID｜根拠｜確認手順」の形式で優先順に最大3件。根拠のない部品は省き、不明なら行を作らない。ID一覧 "+ids;
  }
  function parse(text,nodes){
    const rows=[];
    for(const line of text.split("\n")){
      const m=line.trim().match(/^(?:候補部品|Candidate part)[：:]\s*([a-z]+)\s*[｜|]([^｜|]+)[｜|]([^｜|]+)$/);
      if(!m||!m[2].trim()||!m[3].trim()||!nodes.some(n=>n.id===m[1])||rows.some(r=>r.id===m[1]))continue;
      rows.push({id:m[1],reason:m[2].trim(),check:m[3].trim()});
      if(rows.length===3)break;
    }
    return rows;
  }
  function local(nodes,app,db,bin,result){
    const focus=nodes.find(n=>n.app===app);
    const rows=[];
    for(const g of result.groups){
      let target=focus;
      if(g.id==="db")target=nodes.find(n=>n.id==="db");
      if(["traffic","drop","failure"].includes(g.id)){
        // HTTP flags are environment totals. Do not pin them to a selected app.
        target=nodes.filter(n=>n.app).length===1?focus:null;
      }
      const [name,check]=CloudDiagnosis.advice[g.id];
      rows.push({id:target?.id??null,name,reason:g.evidence.join(" ／ "),check});
    }
    const clock=t=>new Date(t).toLocaleString("ja-JP",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Tokyo"});
    return {label:"監視 ・ "+clock(bin.start)+"〜"+clock(bin.start+3600000)+" JST ／ "+(focus?.name||"")+(db?" ／ "+db:""),rows};
  }
  function draw(root,nodes,data,id){
    const rows=(data?.rows||[]).map(r=>nodes.some(n=>n.id===r.id)?r:{...r,id:null,name:r.name||"構成図にない部品"}),ids=[...new Set(rows.map(r=>r.id).filter(Boolean))];
    const selected=id||ids[0]||CloudConfig.focus(nodes);
    const name=k=>nodes.find(n=>n.id===k)?.name;
    for(const n of nodes){
      const b=root.querySelector('.arc-node[data-component="'+n.id+'"]');
      const rank=ids.indexOf(n.id)+1;
      b.setAttribute("aria-pressed",String(n.id===selected));
      b.classList.toggle("linked",false);
      b.classList.toggle("suspect",!!rank);
      b.querySelector(".cause-rank").textContent=rank?"候補 "+rank:"";
    }
    const item=r=>`<article><b>${e(r.name||"根拠")}</b><p>${e(r.reason)}</p><b>次の確認</b><p>${e(r.check)}</p></article>`;
    const other=rows.filter(r=>!r.id);
    root.querySelector(".cause-summary").innerHTML=`<strong>${e(data?.label||"分析結果を確認中…")}</strong>
      <div class="cause-list">${ids.map((k,i)=>`<button type="button" class="ds-btn sm" data-component="${k}" aria-pressed="${selected===k}">${i+1}　${e(name(k))}</button>`).join("")}</div>
      <small>${ids.length?"番号は調査の優先順です。障害の確定や影響範囲を示すものではありません。":data?"部品を特定できません。監視で異常候補を選ぶか、ログを再分析してください。":""}</small>
      ${other.length?`<details><summary>部品を特定できない候補 ${other.length}件</summary>${other.map(item).join("")}</details>`:""}
      <button type="button" class="op-link" data-to="monitor">監視へ →</button>`;
    const relevant=rows.filter(r=>r.id===selected);
    root.querySelector(".arc-detail").innerHTML=`<strong>${e(name(selected))}</strong>
      ${relevant.length&&CloudImpact.trace(nodes,selected).size>1?'<p><button type="button" class="ds-btn sm" data-propagate>▶ 障害の伝播を見る</button></p>':""}
      ${relevant.length?relevant.map(item).join(""):"<p>この部品を示す候補はありません。</p>"}`;
    return selected;
  }
  return {instruction,parse,local,draw};
})();
