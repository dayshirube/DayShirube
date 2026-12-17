"use strict";
const CloudMonitor=(()=>{
  const {esc:e}=DSUI;
  const num=v=>v.toLocaleString("ja-JP",{maximumFractionDigits:2});
  const clock=t=>new Date(t).toLocaleTimeString("ja-JP",{timeZone:"Asia/Tokyo",hour:"2-digit",minute:"2-digit"});
  const label=b=>clock(b.start)+"〜"+clock(b.start+3600000);
  const kpi=(name,value,caption)=>`<div><small>${name}</small><strong>${value}</strong><small>${caption}</small></div>`;
  function mount(root,scope,s,report,title,stamp,link,state,readErrors){
    const {model,apps,checks,ok,stale}=report;
    const nodes=CloudArchitecture.layout(scope,CloudLoad.databases(s).length>0);
    const hours=CloudReplay.frames(model,s,nodes);
    const incidents=CloudReplay.episodes(hours,nodes,s.job?.value?.recent||[]);
    const open=incidents.filter(r=>r.end==null);
    const appRows=apps.map(app=>{
      const load=s["load:"+app]?.value;
      const ms=load?.ResponseTime,cpu=load?.CpuPercentage;
      const health=ok.includes(app)?"正常":stale.includes(title(app))?"未確認":"要確認";
      return `<div class="mon-service">${link("health",title(app),app)}
        <b>${health}</b><span>${Number.isFinite(ms)?num(ms)+" ms":"—"}</span><span>${Number.isFinite(cpu)?num(cpu)+"%":"—"}</span></div>`;
    }).join("");
    root.innerHTML=`<div class="op-line"><strong>${e(CloudConfig.label(scope))}</strong>
      <div>${link("errors","エラー分析")} ${link("health","稼働状況")}</div></div>
      <div class="log-results"></div><section class="mon-traffic"><div class="op-line"><strong>HTTP トラフィック</strong><div class="mon-window"></div></div>
        <div class="mon-plot"></div></section>
      <div class="mon-pair"><section><div class="op-line"><strong>サービス</strong><small>負荷は直近15分の平均</small></div>
        <div class="mon-service"><small>アプリ</small><small>稼働</small><small>応答時間</small><small>CPU</small></div>${appRows}</section>
        <section><div class="op-line"><strong>要確認 ${checks.length}件</strong><small>24時間以内の復旧未確認 ${open.length}件</small></div>
        <div class="mon-list">${checks.map(([tab,text,app])=>link(tab,text,app)).join("")}
        ${open.map(r=>`<button type="button" class="op-link" data-replay-at="${hours[r.first].start}">${e(r.name)} ・ 初回検知 ${stamp(r.ms)} →</button>`).join("")}
        ${!checks.length&&!open.length?"<small>取得した記録に要確認の項目はありません。</small>":""}</div></section></div>
      <div class="mon-health">${CloudReplay.reliability(hours,incidents,s)}</div>
      ${!CloudConfig.env(scope)?.insights?'<small>外形監視は、環境の設定に Application Insights の名前を入れると確認できます。</small>':""}`;
    CloudLogAnalysis.mount(root,scope);
    if(!apps.includes(state.loadApp))state.loadApp=apps[0];
    const dbs=CloudLoad.databases(s);
    if(!dbs.includes(state.db))state.db=dbs[0];
    const plot=root.querySelector(".mon-plot");
    function selectTest(i){
      CloudUptime.select(root,i);
      root.querySelector(".up-hour")?.insertAdjacentHTML("beforeend",
        ` <button class="op-link" type="button" data-replay-at="${hours[i].start}">構成図で再生 →</button>`);
    }
    function draw(){
      const bins=hours.slice(-state.span);
      const count=bins.filter(b=>b.covered).length;
      const total=bins.reduce((v,b)=>v+b.requests,0);
      const failed=bins.reduce((v,b)=>v+b.errors,0);
      const max=Math.max(1,...bins.map(b=>b.requests));
      const peak=Math.max(1,...bins.map(b=>b.errors));
      const peakBin=bins.reduce((a,b)=>a.errors>b.errors?a:b);
      const partial=bins.some(b=>b.partial);
      const allFlags=CloudAnomalies.traffic(hours),features={};
      const flags=allFlags.slice(-state.span);
      const reasons=flags.map(f=>Object.values(f));
      const loadCharts=CloudLoad.render(bins,apps,state.loadApp,s,title,label,clock,dbs,state.db,reasons,features);
      const diagnoses=CloudDiagnosis.analyze(hours,features,allFlags,state.loadApp).slice(-state.span);
      const busiest=reasons.reduce((best,r,i)=>r.length>=reasons[best].length?i:best,0);
      const idx=bins.findIndex(b=>b.start===state.at);
      const chosen=idx>=0?idx:reasons[busiest].length?busiest:failed?bins.indexOf(peakBin):bins.length-1;
      const rate=total?100*failed/total:null;
      plot.innerHTML=`<div class="mon-kpis">
        ${kpi("応答数",count?num(total):"—",partial?"未計測あり ・ 観測分のみ":"直近"+state.span+"時間")}
        ${kpi("HTTP 5xx",count?num(failed):"—",failed?"最多 "+label(peakBin):"サーバーエラー")}
        ${kpi("5xx 率",rate==null?"—":rate>0&&rate<0.01?"&lt;0.01%":num(rate)+"%","全応答に占める割合")}
        ${kpi("要対応・要観察",model.missing.includes("ヘルスチェック")&&!bins.some(b=>b.checks.length)?"—":num(bins.reduce((v,b)=>v+b.checks.filter(c=>["watch","action"].includes(c.kind)).length,0)),model.truncated?"最新300件から集計":model.missing.includes("ヘルスチェック")?"チェック記録に欠測あり":"ヘルスチェック")}</div>
        ${CloudAnomalies.panel(reasons,label,bins)}
        <div class="op-line"><small>日本時間 ・ 1時間ごと</small><small><i class="mon-blue"></i> 応答数 ／ <i class="mon-red"></i> 5xx（別目盛） ・ 斜線は欠測</small></div>
        <div class="mon-bars" style="--bins:${bins.length}">${bins.map((b,i)=>{
          const text=label(b)+(b.covered?"　応答 "+num(b.requests)+"件　5xx "+num(b.errors)+"件":"　未計測")+Object.values(flags[i]).map(t=>" ・ "+t).join("");
          return `<button type="button" data-bin="${i}" title="${text}" aria-label="${text}" class="${b.partial?"gap":""}">
            <span><i class="mon-blue" style="height:${100*b.requests/max}%"></i>${flags[i].requests?'<b class="an-marker" aria-hidden="true">◆</b>':""}</span>
            <span><i class="mon-red" style="height:${100*b.errors/peak}%"></i>${flags[i].errors?'<b class="an-marker" aria-hidden="true">◆</b>':""}</span>
            <small>${i%(bins.length/6)===0?clock(b.start):""}</small></button>`;
        }).join("")}</div>
        ${loadCharts}
        <div class="mon-picked" aria-live="polite"></div>`;
      function pick(i){
        const b=bins[i];
        state.at=b.start;
        CloudLoad.select(plot,i);
        plot.querySelectorAll("[data-anomaly]").forEach(el=>el.setAttribute("aria-pressed",String(+el.dataset.anomaly===i)));
        plot.querySelector(".an-reasons").innerHTML=reasons[i].length?
          `<b>${label(b)}</b>${reasons[i].map(t=>`<div>◆ ${e(t)}</div>`).join("")}
          ${CloudDiagnosis.render(diagnoses[i],title(state.loadApp),state.db)}
          <button type="button" class="ds-btn sm" data-cause-map>原因候補を構成図で見る →</button>
          ${CloudLogAnalysis.button}
          <button type="button" class="op-link" data-replay-at="${b.start}">この時間を構成図で再生 →</button>`:"";
        plot.querySelectorAll("[data-bin]").forEach((el,j)=>el.setAttribute("aria-pressed",String(j===i)));
        const list=apps.map(app=>{
          const p=b.byApp.get(app);
          return e(title(app))+"　"+(p?num(p.requests)+"件 ・ 5xx "+num(p.errors)+"件":"未計測");
        });
        plot.querySelector(".mon-picked").innerHTML=`<div class="op-line"><b>${stamp(b.start)}〜${clock(b.start+3600000)}</b>
          <button type="button" class="ds-btn sm" data-replay-at="${b.start}">構成図で再生 →</button></div>
          <div>${list.join("　／　")}</div>
          ${b.events.length?`<div class="mon-list">${b.events.map(r=>`<small>${clock(r.ms)}　${e(r.text)}</small>`).join("")}</div>`:""}`;
        const trigger=plot.querySelector("[data-cause-map]");
        if(trigger)trigger.causeData=CloudCauses.local(nodes,state.loadApp,state.db,b,diagnoses[i]);
        CloudLogAnalysis.bind(plot,()=>readErrors(scope),{scope,app:state.loadApp,db:state.db,bin:b,diagnosis:diagnoses[i]});
        selectTest(hours.indexOf(b));
      }
      plot.onclick=ev=>{
        const button=ev.target.closest("[data-bin],[data-load-bin],[data-anomaly]");
        if(button)pick(Number(button.dataset.bin??button.dataset.loadBin??button.dataset.anomaly));
      };
      for(const [selector,key] of [[".load-history select","loadApp"],[".load-db select","db"]]){
        const picker=plot.querySelector(selector);
        if(picker)picker.onchange=()=>{
          state[key]=picker.value;
          draw();
          plot.querySelector(selector).focus({preventScroll:true});
        };
      }
      pick(chosen);
    }
    DSUI.seg(root.querySelector(".mon-window"),{value:String(state.span),
      items:[6,12,24].map(n=>({value:String(n),label:n+"時間"})),
      onChange:v=>{state.span=Number(v);state.at=null;draw();}});
    CloudUptime.bind(root);
    root.querySelectorAll("[data-up-hour]").forEach(b=>{
      b.onclick=()=>selectTest(+b.dataset.upHour);
    });
    draw();
  }
  return {mount};
})();
