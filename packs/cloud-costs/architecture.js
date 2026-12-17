"use strict";
const CloudArchitecture = (() => {
  const {esc:e}=DSUI;
  const icons={
    screen:"M3 4h18v13H3z M8 21h8 M12 17v4",
    phone:"M6 2h12v20H6z M11 19h2",
    api:"M8 7l-5 5 5 5 M16 7l5 5-5 5 M14 3l-4 18",
    job:"M20 7V2m0 5h-5 M20 7a9 9 0 1 0 1 8 M12 7v5l3 2",
    db:"M4 6a8 3 0 1 0 16 0a8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6 M4 12a8 3 0 0 0 16 0",
    key:"M12 3l8 3v6q0 5-8 10-8-5-8-10V6z M9 12l2 2 4-5",
    ai:"M12 2Q13 11 22 12Q13 13 12 22Q11 13 2 12Q11 11 12 2Z",
    monitor:"M2 12h5l3-8 4 16 3-8h5"
  };
  const icon=k=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[k]}"/></svg>`;
  const layout=CloudConfig.layout;
  function create(view){
    const trafficPlayer=CloudTraffic.create();
    const historyPlayer=CloudReplay.create();
    let wave;
    let causes=false,causeData=null;
    let selected=null, observer, impact=false, replay=false;
    function reset(){wave?.stop();wave=null;causes=false;causeData=null;historyPlayer.reset();replay=false;impact=false;trafficPlayer.reset();selected=null;observer?.disconnect();}
    function render(root,scope,s,cost,money,stamp,model){
      wave?.stop();wave=null;
      observer?.disconnect();
      const nodes=layout(scope,CloudLoad.databases(s).length>0), byId=id=>nodes.find(x=>x.id===id);
      const edges=nodes.flatMap(x=>x.links.map(to=>[x.id,to]));
      const start=CloudConfig.focus(nodes);
      if(!byId(selected))selected=start;
      const observations=new Map();
      for(const x of nodes){
        const resources=(s.inventory?.value||[]).filter(r=>{
          if(x.app)return r.name===x.app&&r.kind.toLowerCase().endsWith("/containerapps");
          if(!x.kind||r.kind.toLowerCase().split("/").pop()!==x.kind.toLowerCase())return false;
          return (!x.match||r.name.includes(x.match))&&(!x.skip||!r.name.includes(x.skip));
        });
        const part=s["app:"+x.app],live=(part?.value?.active||[]).filter(r=>r.weight>0);
        const run=s.job?.value?.recent?.[0];
        const states=resources.map(r=>s.health?.value?.[(r.kind+"/"+r.name).toLowerCase()]);
        let badge="",tone="";
        if(x.app){
          if(part?.value?.state==="Stopped"||live.some(r=>r.health==="Unhealthy"))[badge,tone]=["要確認","bad"];
          else if(live.length&&live.every(r=>r.health==="Healthy"))[badge,tone]=["正常","good"];
          else badge="未確認";
        }else if(x.id==="job"){
          if(run?.status==="Failed")[badge,tone]=["前回失敗","bad"];
          else if(run?.status==="Succeeded")[badge,tone]=["前回成功","good"];
          else badge=run?.status==="Running"?"実行中":"未確認";
        }else if(states.some(v=>["Unavailable","Degraded","Unhealthy"].includes(v)))[badge,tone]=["要確認","bad"];
        else if(states.length&&states.every(v=>v==="Available"))[badge,tone]=["利用可能","good"];
        else if(x.kind)badge="未確認";
        const matches=cost.services.filter(r=>r.service===x.service||r.service==="Azure "+x.service);
        const amount=matches.length?money(matches.reduce((n,r)=>n+r.yen,0)):"未取得";
        const charges=x.service?x.service+" 合計　"+amount:"";
        if(states.some(v=>["Unavailable","Degraded","Unhealthy"].includes(v))&&tone!=="bad")
          [badge,tone]=["基盤要確認","bad"];
        observations.set(x.id,{resources,live,run,badge,tone,charges});
      }
      const card=x=>{
        const {badge,tone}=observations.get(x.id);
        return `<button type="button" class="arc-node" data-component="${x.id}">${icon(x.symbol)}<span><b>${e(x.name)}</b><span class="cause-rank"></span><span class="impact-label"></span>
          ${badge?`<small class="${tone}">${e(badge)}</small>`:""}</span></button>`;
      };
      root.innerHTML=`<div class="op-line arc-title"><strong>${e(CloudConfig.label(scope))}</strong>
        <div class="arc-mode"></div><small>Azure 税前　<b>${e(money(cost.sum))}</b> ・ ${e(cost.through)}${cost.previous?"（前回値）":""}</small></div>
        <div class="cause-summary" aria-live="polite"></div><div class="rp-panel"></div><div class="impact-summary" aria-live="polite"></div><div class="arc-player"></div>
        <div class="propagation"></div><div class="arc-wrap"><div class="arc-map">
          <svg class="arc-wires" aria-hidden="true"></svg>
          ${["利用者・画面","処理","連携・保存"].map((label,i)=>`<div class="arc-lane"><strong>${label}</strong>${nodes.filter(x=>x.lane===i).map(card).join("")}</div>`).join("")}
        </div><section class="arc-detail" aria-live="polite"></section></div>
        <p class="op-note">主な関係を示す構成図です。部品を選ぶと関連先が強調されます。線は通信実績を示しません。金額は同じサービスを使う部品全体の合計です。${CloudConfig.described(scope)?"":"部品どうしのつながりは未登録です。チャットで構成を伝えると線が入ります。"}</p>`;
      const graph=root.querySelector(".arc-map"), detail=root.querySelector(".arc-detail");
      const button=id=>graph.querySelector('[data-component="'+id+'"]');
      let responding=new Set(), paths=new Map();
      // Show a schematic pulse only if every monitored endpoint has observations.
      function syncPulses(){
        for(const group of root.querySelectorAll("[data-wire]")){
          const endpoints=group.dataset.wire.split(" ").filter(id=>byId(id).app);
          group.classList.toggle("flowing",endpoints.length>0&&endpoints.every(id=>responding.has(id)));
        }
      }
      const selectTraffic=trafficPlayer.mount(root,nodes,s,ids=>{responding=ids;syncPulses();});
      function wire(pair,d,active){
        if(causes)return `<path class="${active?"on":""}" d="${d}"/>`;
        if((impact||replay)&&active){
          const hop=paths.get(pair[0]).length-1,kind=hop===1?"direct":"indirect";
          return `<path class="impact-edge ${kind}" data-hop="${hop}" d="${d}"/><g class="wave-dot ${kind}" style="display:none"><circle r="11" opacity=".23"/><circle r="5"/></g>`;
        }
        if(!active)return `<path d="${d}"/>`;
        return `<g data-wire="${pair.join(" ")}"><path class="on" d="${d}"/>
          <path class="arc-pulse halo" pathLength="100" d="${d}"/>
          <path class="arc-pulse" pathLength="100" d="${d}"/></g>`;
      }
      function mini(id){
        const pair=edges.find(pair=>pair.includes(selected)&&pair.includes(id));
        return `<svg class="arc-mini" aria-hidden="true" viewBox="0 0 36 14">${wire(pair,"M4 7H32",true)}</svg>`;
      }
      function connect(){
        const svg=graph.querySelector(".arc-wires");
        if(!graph.isConnected)return;
        if(!svg.clientWidth)return syncPulses();
        const rect=svg.getBoundingClientRect();
        // Parts in the same column stay in the related list; a line would run across the cards.
        const lines=edges.filter(([a,b])=>byId(a).lane!==byId(b).lane).map(pair=>{
          const [a,b]=pair.map(id=>button(id).getBoundingClientRect());
          const x=a.right-rect.left,y=a.top+a.height/2-rect.top,u=b.left-rect.left,v=b.top+b.height/2-rect.top;
          const m=(x+u)/2;
          return {pair,active:(impact||replay)?paths.get(pair[0])?.at(-2)===pair[1]:pair.includes(selected),d:`M${x},${y} C${m},${y} ${m},${v} ${u},${v}`};
        });
        svg.innerHTML=lines.sort((a,b)=>a.active-b.active).map(l=>wire(l.pair,l.d,l.active)).join("");
        wave?.reconnect();
        syncPulses();
      }
      let selectReplay;
      function show(id){
        wave?.stop();wave=null;
        root.classList.toggle("cause-mode",causes);
        root.classList.toggle("replay-mode",replay);
        root.classList.toggle("impact-mode",impact);
        if(replay){
          for(const n of nodes)button(n.id).classList.remove("linked");
          paths=new Map();
          connect();
          selectReplay=historyPlayer.mount(root,nodes,s,model,(next,recovery)=>{wave?.stop();paths=next;wave=CloudPropagation.mount(root,paths,true,recovery);connect();});
          return;
        }
        historyPlayer.stop();
        if(causes){
          selected=CloudCauses.draw(root,nodes,causeData,id);
          connect();
          return;
        }
        selected=id;
        if(!impact)selectTraffic(id);
        const x=byId(id), {resources,live,run,badge,tone,charges}=observations.get(id);
        const neighbors=edges.filter(pair=>pair.includes(id)).map(pair=>pair.find(v=>v!==id));
        for(const n of nodes){
          button(n.id).setAttribute("aria-pressed",String(n.id===id));
          button(n.id).classList.toggle("linked",!impact&&neighbors.includes(n.id));
        }
        if(impact){
          paths=CloudImpact.draw({root,nodes,observations,scope,selected,s,stamp});
          wave=CloudPropagation.mount(root,paths);
          connect();
          return;
        }
        const req=s["requests:"+x.app]?.value;
        const traffic=req&&Object.keys(req).length?Object.values(req).reduce((a,b)=>a+b,0):null;
        const link=(tab,label)=>`<button class="op-link" data-to="${tab}" data-app="${e(x.app)}">${label} →</button>`;
        detail.innerHTML=`<div class="op-line"><strong>${e(x.name)}</strong>${badge?`<span class="op-tag ${tone}">${e(badge)}</span>`:""}</div>
          <p>${e(x.role)}</p>
          ${resources.map(r=>`<small>${e(r.name)}</small>`).join("")}
          ${live.map(r=>`<small>配信 ${e(r.weight)}% ・ ${e(r.sha?.slice(0,8)||r.name)}</small>`).join("")}
          ${x.app?`<p>直近15分の 5xx ／ 全応答<br><b>${traffic==null?"未計測":e((req["5xx"]||0)+" ／ "+traffic+" 件")}</b></p>`:""}
          ${id==="job"&&run?`<small>直近の開始　${e(stamp(run.start))} JST</small>`:""}
          ${charges?`<p class="arc-charge">${e(charges)}</p>`:""}
          <b>関連する部品</b><div class="arc-links">${neighbors.map(k=>`<button class="ds-btn sm" data-component="${k}">${mini(k)}${e(byId(k).name)}</button>`).join("")}</div>
          ${x.app?link("release","配備履歴"):""}${x.app||x.kind||x.symbol==="monitor"?link("health","稼働状況"):""}${x.app?link("errors","エラー分析"):""}${charges?link("cost","費用"):""}`;
        connect();
      }
      root.onclick=event=>{
        if(event.target.closest("[data-propagate]")){
          causes=false;replay=false;impact=true;
          modes.set("impact");
          show(selected);
          root.querySelector(".propagation").scrollIntoView({block:"nearest"});
          return;
        }
        const b=event.target.closest("[data-component]");
        if(!b)return;
        const fromDetail=detail.contains(b);
        if(replay)return selectReplay(b.dataset.component);
        show(b.dataset.component);
        if(fromDetail)button(selected).focus({preventScroll:true});
        if(getComputedStyle(root.querySelector(".arc-wires")).display==="none"){
          (impact?root.querySelector(".impact-summary"):detail).scrollIntoView({block:"nearest"});
        }
      };
      const modes=DSUI.seg(root.querySelector(".arc-mode"),{value:causes?"causes":replay?"replay":impact?"impact":"traffic",
        items:[{value:"traffic",label:"通信の流れ"},{value:"impact",label:"影響範囲"},{value:"replay",label:"障害履歴"},{value:"causes",label:"原因候補"}],
        onChange:value=>{
          causes=value==="causes";
          replay=value==="replay";
          impact=value==="impact";
          const bad=nodes.filter(n=>observations.get(n.id).tone==="bad");
          if(impact&&!causeData&&selected===start&&bad.length===1)selected=bad[0].id;
          if(causes&&!causeData){
            const receive=r=>{
              if(!root.isConnected||causeData)return;
              causeData={label:r?.state==="ready"?"生成AI ・ "+r.label:"生成AIの分析結果なし",rows:CloudCauses.parse(r?.text||"",nodes)};
              if(causes)show();
            };
            CloudLogAnalysis.request(scope).then(v=>receive(v.report)).catch(()=>receive(null));
          }
          show(causes?null:selected);
        }});
      show(causes?null:selected);
      observer=new ResizeObserver(connect);
      observer.observe(graph);
      graph.querySelectorAll("button").forEach(b=>observer.observe(b));
    }
    return {reset,render,openCauses:data=>{causes=true;causeData=data;},openHistory:at=>{replay=true;historyPlayer.open(at);}};
  }
  return {create,layout};
})();
