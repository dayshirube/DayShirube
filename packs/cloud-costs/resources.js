"use strict";
// The live Azure inventory is scoped to one resource group. A saved list has no health samples.
const CloudResources=(()=>{
  const filters={all:"すべて",bad:"要確認",ok:"正常",unknown:"状態不明"};
  const kinds={containerapps:"コンテナーアプリ",jobs:"ジョブ",managedenvironments:"アプリ環境",
    flexibleservers:"DB サーバー",storageaccounts:"ストレージ",vaults:"Key Vault",workspaces:"ログ分析",
    metricalerts:"メトリック警告",scheduledqueryrules:"ログ警告",activitylogalerts:"活動ログ警告",
    actiongroups:"アクショングループ",registries:"コンテナーレジストリ",staticsites:"静的サイト"};
  const label=k=>kinds[k.split("/").pop().toLowerCase()]||k.replace(/^Microsoft\./i,"");
  const key=r=>(r.kind+"/"+r.name).toLowerCase();
  function savedRows(items,group){
    const seen=new Set(),rows=[];
    for(const item of items||[]){
      if(typeof item!=="string")continue;
      const [rg,...path]=item.split("/");
      if(path.length<2||!rg)continue;
      const name=path.pop(),kind=path.join("/");
      if(!name||!kind||seen.has(item.toLowerCase()))continue;
      if(group?rg.toLowerCase()!==group:CloudConfig.groups().includes(rg.toLowerCase()))continue;
      seen.add(item.toLowerCase());rows.push({name,kind,rg});
    }
    return rows;
  }
  const application=(r,s)=>r.kind.toLowerCase()==="microsoft.app/containerapps"?s["app:"+r.name]:null;
  function describe(r,s){
    const platform=s.health?.value?.[key(r)];
    const active=(application(r,s)?.value?.active||[]).filter(a=>a.weight>0);
    const states=[platform,...active.map(a=>a.health)];
    const bad=[r.state,...states].some(x=>/^(failed|failure|unhealthy|unavailable|degraded|canceled|cancelled)$/i.test(x));
    const ok=active.length?active.every(a=>a.health==="Healthy"):platform==="Available";
    return {...r,platform,active,status:bad?"bad":ok?"ok":"unknown"};
  }
  const charges=new Map();
  function loadFees(scope,month,retry=false,annual=false){
    const id=scope+month+(annual?"/year":""),old=charges.get(id);
    if(old && (!old.done || (!retry && Date.now()<old.until)))return old.promise;
    const entry={};
    entry.promise=CloudLink.request("cloud.resource.costs.v1",{scope,month,annual},90000).then(r=>{
      entry.done=true;
      entry.until=Date.now()+(r.state==="throttle"||r.dailyError==="throttle"?900000:r.state==="ready"?300000:60000);
      return r;
    });
    charges.set(id,entry);
    return entry.promise;
  }
  function yen(n){
    if(!Number.isFinite(n))return "—";
    if(n!==0&&Math.abs(n)<0.01)return (n<0?"−":"")+"0.01円未満";
    return n.toLocaleString("ja-JP",{maximumFractionDigits:2})+"円";
  }
  function create(){
    const memory=new Map();
    return function mount(root,scope,s,data,loading,stamp,link){
      const e=DSUI.esc,inv=s.inventory,current=data?.inventory?.current;
      const pref=memory.get(scope)||{charts:new Map(),source:"live",month:DSUI.date.today().slice(0,7),status:"all",q:"",kind:"",sort:"priority",open:new Set()};
      memory.set(scope,pref);
      const options=[{name:"環境の一覧",value:"live"}];
      if(Array.isArray(current?.items)){
        options.push({name:"保存済み",value:"saved"},{name:"共通・その他",value:"shared"});
      }
      if(!options.some(o=>o.value===pref.source))pref.source="live";
      const live=pref.source==="live";
      const list=live?inv?.value:savedRows(current.items,pref.source==="shared"?null:CloudConfig.group(scope));
      const rows=(list||[]).map(r=>describe({...r,rg:r.rg||CloudConfig.group(scope)},live?s:{}));
      const history=live?(inv?.changes||[]):[];
      const types=[...new Set(rows.map(r=>r.kind))].sort();
      if(list&&!types.includes(pref.kind))pref.kind="";
      const order={bad:0,ok:2,unknown:1};
      const dt=t=>Number.isFinite(Date.parse(t))?stamp(t):"—";
      const rowKey=r=>r.rg+"/"+key(r);
      const matches=(r,h)=>h.name===r.name&&(h.kind?h.kind.toLowerCase()===r.kind.toLowerCase():rows.filter(x=>x.name===r.name).length===1);
      root.innerHTML=`<div class="rs-head"><div><strong>${e(live?CloudConfig.group(scope):pref.source==="shared"?"共通・その他のグループ":CloudConfig.group(scope))}</strong>
        <small>${live?"Azure 一覧 ・ "+e(inv?.value?stamp(inv.at)+" 確認":"未取得"):"保存済みの棚卸し ・ "+e(current.date||"日付不明")+"（状態の記録なし）"}</small></div>
        <div id="rsSource"></div></div>
        <div class="rs-fees"><div class="rs-period"><strong>Azure 利用料（税前）</strong><div id="rsMonth"></div></div>
          <div class="rs-sums" aria-live="polite"></div>
          <small class="rs-caption"></small></div>
        <div class="rs-counts"></div>
        <div class="rs-tools"><input type="search" aria-label="リソースを検索" placeholder="名前・種類・地域・グループで検索">
        <div id="rsType"></div><div id="rsSort"></div><button class="ds-btn sm" data-clear>解除</button></div>
        <div class="rs-total" role="status"></div><div class="rs-list"></div>
        ${live?`<small>構築状態と稼働状態は別です。基盤または配信中のアプリで稼働を確認できたものを「正常」とします。構築失敗や稼働異常は「要確認」です。</small>
          <details class="rs-log"><summary>観測した構成変更 ・ ${history.length}件</summary>
          ${history.map(h=>`<p>${e(dt(h.at))}　${e(h.action)}　${e(h.name)} <small>${e(h.kind||"")}</small></p>`).join("")||"変更の記録はありません。"}
          <small>直近100件まで。一覧外は削除を確定するものではありません。</small></details>`:""}
        <div class="rs-links">${link("arch","構成図")}${link("cost","費用内訳")}</div>`;
      const find=sel=>root.querySelector(sel);
      const feeScope=pref.source==="shared"?"shared":scope;
      const panel=find(".rs-fees");
      let bill,sequence=0;
      const cost=r=>bill?.amounts?.[rowKey(r).toLowerCase()];
      const sum=items=>items.reduce((a,x)=>a+x,0);
      const button=find(".rs-sums");
      const messages={auth:"Azureの認証・権限を確認してください。",account:"契約または対象グループが一致しません。",busy:"別の集計を処理中です。",pending:"集計対象日を待っています。",empty:"課金明細がありません。",throttle:"Azureの照会回数制限中です。",currency:"日本円の明細を確認できません。"};
      async function readFees(retry=false){
        const requestId=++sequence,month=pref.month;
        bill=null;
        button.textContent="費用を取得中…";
        find(".rs-caption").textContent="";
        render();
        const result=await loadFees(feeScope,month,retry);
        if(!panel.isConnected||requestId!==sequence)return;
        if(result.state!=="ready"||result.month!==month||result.scope!==feeScope||!result.amounts||
          !result.through?.startsWith(month+"-")||!Object.values(result.amounts).every(Number.isFinite)||!Number.isFinite(result.unknown)){
          button.innerHTML=e(messages[result.state]||"費用未取得。連携状態を確認してください。")+' <button class="ds-btn sm">再試行</button>';
          button.querySelector("button").onclick=()=>readFees(true);
          return;
        }
        bill=result;
        const matched=new Set(rows.map(r=>rowKey(r).toLowerCase()));
        const outside=Object.entries(bill.amounts).filter(([k])=>!matched.has(k));
        const rest=sum(outside.map(([,n])=>n))+bill.unknown;
        const total=sum(Object.values(bill.amounts))+bill.unknown;
        button.innerHTML=`<div>対象グループ計<b>${yen(total)}</b></div><div>表示中の明細<b class="rs-sub"></b></div><div>一覧外・未配分<b>${list?yen(rest):"—"}</b></div>`;
        find(".rs-caption").textContent=bill.through+" まで ・ "+(feeScope==="shared"?"環境に含めない共通のグループ ・ ":"")+"— は明細なし。月の変更は費用だけに反映します。";
        render();
      }
      DSUI.month(find("#rsMonth"),{value:pref.month,onChange:v=>{pref.month=v;readFees();}});
      const input=find("input");
      input.value=pref.q;
      if(options.length>1)DSUI.pick(find("#rsSource"),{label:"表示元",items:options,value:pref.source,right:true,onChange:v=>{
        Object.assign(pref,{source:v,status:"all",kind:"",q:""});
        mount(root,scope,s,data,loading,stamp,link);
        find("#rsSource button")?.focus({preventScroll:true});
      }});
      const type=DSUI.pick(find("#rsType"),{label:"種類",items:[{name:"全種類",value:""},...types.map(k=>({value:k,name:label(k),note:k}))],value:pref.kind,onChange:v=>{pref.kind=v;render();}});
      DSUI.pick(find("#rsSort"),{label:"並び順",items:[{name:"要確認順",value:"priority"},{name:"費用が高い順",value:"cost"},{name:"名前順",value:"name"},{name:"変更が新しい順",value:"date"}],value:pref.sort,onChange:v=>{pref.sort=v;render();}});
      input.oninput=()=>{pref.q=input.value;render();};
      find("[data-clear]").onclick=()=>{pref.q=pref.kind=input.value="";pref.status="all";type.set("");render();input.focus();};
      function detail(r){
        const app=live&&application(r,s),rule=live&&s["alert:"+key(r)]?.value;
        const pairs=[[pref.month+" 利用料（税前）",yen(cost(r))],["種類",r.kind],["グループ",r.rg],["構築状態",r.state],["Azure Resource Health",r.platform],["最終変更（日本時間）",r.changed&&new Date(r.changed).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})]];
        for(const a of r.active)pairs.push(["配信先 "+a.weight+"%",a.name+" ・ "+(a.health||"未確認")]);
        if(rule)pairs.push(["監視ルール",rule.state]);
        const changes=history.filter(h=>matches(r,h));
        return `<details class="rs-item" ${pref.open.has(rowKey(r))?"open":""}><summary>
          <span><b>${e(r.name)}</b><small>${e(label(r.kind))}</small></span>
          <span class="rs-money">${yen(cost(r))}</span>
          <span class="rs-pill ${r.status}">${filters[r.status]}</span>
          <span>${e(r.region||"—")}</span><span>${e(dt(r.changed))}</span></summary>
          <div class="rs-info"><div class="rs-trend"></div><dl>${pairs.map(([k,v])=>`<dt>${e(k)}</dt><dd>${e(v||"—")}</dd>`).join("")}</dl>
          ${changes.slice(0,4).map(h=>`<small>${e(dt(h.at))}　${e(h.action)}</small>`).join("")}
          ${app?link("health","稼働状況",r.name)+link("release","リリース",r.name):""}</div></details>`;
      }
      function render(){
        const terms=pref.q.trim().toLowerCase().split(/\s+/);
        const base=rows.filter(r=>(!pref.kind||pref.kind===r.kind)&&terms.every(t=>[r.name,r.kind,label(r.kind),r.region,r.rg].join(" ").toLowerCase().includes(t)));
        const subset=k=>k==="all"?base:base.filter(r=>r.status===k);
        find(".rs-counts").innerHTML=Object.entries(filters).map(([k,name])=>`<button class="${k}" data-rs="${k}" aria-pressed="${pref.status===k}">${name}<b>${list?subset(k).length:"—"}</b></button>`).join("");
        const visible=subset(pref.status);
        if(bill){
          const priced=visible.map(cost).filter(Number.isFinite);
          find(".rs-sub").textContent=(priced.length?yen(sum(priced)):"—")+"（"+priced.length+"件）";
        }
        visible.sort((a,b)=>(pref.sort==="cost"?(cost(b)??-Infinity)-(cost(a)??-Infinity):pref.sort==="priority"?order[a.status]-order[b.status]:pref.sort==="date"?(Date.parse(b.changed)||0)-(Date.parse(a.changed)||0):0)||a.name.localeCompare(b.name,"ja"));
        find(".rs-total").textContent=!list?loading?"リソースを取得中…":"一覧を取得できません。再確認してください。":visible.length+" / "+rows.length+" 件";
        find(".rs-list").innerHTML=visible.length?`<div class="rs-columns"><span>リソース / 種類</span><span>月額（税前）</span><span>稼働判定</span><span>リージョン</span><span>変更日時（JST）</span></div>`+visible.map(detail).join(""):!list?"":rows.length?"条件に合うリソースはありません。":"この一覧にリソースはありません。";
        find(".rs-list").querySelectorAll("details").forEach((el,i)=>{
          const r=visible[i],id=rowKey(r);
          const plot=()=>{
            const box=el.querySelector(".rs-trend");
            if(box.hasChildNodes())return;
            const month=pref.month,k=month+"/"+id;
            if(!pref.charts.has(k))pref.charts.set(k,{});
            const key=id.toLowerCase(),days=bill?.daily?.[key];
            const daily=Array.isArray(days)&&days.length===Number(bill.through.slice(-2))?days:[];
            const empty=!bill?"日別費用は未取得です。":bill.dailyError?"Azureの照会回数制限中です。保存済みの月額を表示しています。":"対象月の日別明細はありません。";
            ResourceTrend.draw(box,daily,month,yen,pref.charts.get(k),empty,async retry=>{
              const data=await loadFees(feeScope,month,retry,true);
              if(data.state!=="ready"||data.scope!==feeScope||data.month!==month||!data.months)
                throw new Error(messages[data.state]||"12か月の費用を取得できませんでした。");
              return {amount:m=>data.months[m]?.[key],through:data.through};
            });
          };
          el.ontoggle=()=>{
            if(!el.isConnected)return;
            pref.open[el.open?"add":"delete"](id);
            if(el.open)plot();
          };
          if(el.open)plot();
        });
      }
      find(".rs-counts").onclick=ev=>{
        const k=ev.target.closest("button")?.dataset.rs;if(!k)return;
        pref.status=k;render();find("[data-rs="+k+"]").focus({preventScroll:true});
      };
      readFees();
    };
  }
  return {create,savedRows,describe};
})();
