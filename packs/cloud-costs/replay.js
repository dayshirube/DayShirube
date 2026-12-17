"use strict";
// Replay observations in the same aligned hours as the overview, without live badges.
const CloudReplay=(()=>{
  const {esc:e}=DSUI;
  const hour=3600000;
  const clock=new Intl.DateTimeFormat("ja-JP",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Tokyo"});
  const day=new Intl.DateTimeFormat("ja-JP",{month:"numeric",day:"numeric",timeZone:"Asia/Tokyo"});
  const range=b=>day.format(b.start)+" "+clock.format(b.start)+"〜"+clock.format(b.start+hour);
  function frames(model,sections,nodes){
    return model.bins.map(b=>{
      const events=[...b.events];
      for(const job of sections.job?.value?.recent||[]){
        const ms=Date.parse(job.end);
        if(job.status==="Failed"&&ms>=b.start&&ms<b.start+hour)
          events.push({ms,kind:"action",text:"ジョブ終了 ・ 失敗",job:true});
      }
      events.sort((a,b)=>a.ms-b.ms);
      const signals=new Map();
      for(const x of nodes){
        const http=b.byApp.get(x.app);
        const checks=events.filter(r=>r.kind!=="change"&&(r.job?x.id==="job":x.app&&x.app===r.app));
        const urgent=checks.some(r=>r.kind==="action");
        const watch=checks.some(r=>r.kind==="watch");
        const severity=urgent||http?.errors?2:watch?1:0;
        const label=[http?"5xx "+http.errors.toLocaleString("ja-JP")+"件":x.app?"HTTP 未計測":"",
          urgent?(x.id==="job"?"失敗":"要対応"):watch?"要観察":checks.length?"参考":""].filter(Boolean).join(" ・ ");
        signals.set(x.id,{severity,label,http,checks});
      }
      return {...b,events,signals,severity:Math.max(...[...signals.values()].map(v=>v.severity))};
    });
  }
  // Keep each component open until positive evidence arrives for that component.
  function episodes(items,nodes,jobs){
    const rows=[];
    for(const n of nodes){
      let row;
      function begin(i,ms){
        row={id:n.id,name:n.name,first:i,last:i,ms,errors:0,checks:0,failures:0,gap:false};
        rows.push(row);
      }
      if(n.id==="job"){
        const runs=jobs.map(j=>({status:j.status,ms:Date.parse(j.end)})).sort((a,b)=>a.ms-b.ms);
        for(const run of runs){
          const i=Math.floor((run.ms-items[0].start)/hour);
          if(!items[i])continue;
          if(run.status==="Failed"){
            if(!row)begin(i,run.ms);
            row.failures++;row.last=i;row.lastMs=run.ms;
          }else if(row&&run.status==="Succeeded"&&run.ms>row.lastMs){
            row.end=i;row.success=run.ms;row=null;
          }
        }
      }else if(n.app){
        items.forEach((b,i)=>{
          const {severity,http,checks}=b.signals.get(n.id);
          if(severity){
            if(!row)begin(i,b.start);
            row.last=i;
            row.errors+=http?.errors||0;
            row.checks+=checks.filter(c=>c.kind==="action"||c.kind==="watch").length;
          }else if(row&&http?.requests>0&&http.errors===0){
            row.end=i;row.responses=http.requests;row=null;
          }
          if(row&&!http?.requests)row.gap=true;
        });
      }
    }
    return rows.sort((a,b)=>b.ms-a.ms);
  }
  const targetRate=99.9;
  function goal(rate,period="直近24時間"){
    const label="稼働率目標 "+targetRate+"% ・ "+period;
    if(rate==null)return `<div class="rp-goal"><span>${label}</span><strong>判定保留</strong><small>外形監視の記録が必要です</small></div>`;
    const met=rate>=targetRate;
    const gap=Math.abs(rate-targetRate);
    const delta=gap===0?"目標と同じ":(gap<0.001?"0.001ポイント未満":gap.toLocaleString("ja-JP",{maximumFractionDigits:3})+"ポイント")+(met?"上回る":"下回る");
    return `<div class="rp-goal ${met?"met":"miss"}"><span>${label}</span><strong>${met?"達成":"未達"}</strong><small>計測分で判定 ・ ${delta}</small></div>`;
  }
  function percent(rate,external){
    return rate==null?"—":rate<100&&rate>99.99?">99.99%":
      external&&rate<targetRate&&Number(rate.toFixed(2))>=targetRate?"&lt;99.90%":rate.toFixed(2)+"%";
  }
  function observed(v,limit){
    return Number.isFinite(v?.percent)&&v.percent>=0&&v.percent<=100&&
      Number.isInteger(v.minutes)&&v.minutes>0&&v.minutes<=limit;
  }
  function monthPanel(end,part){
    const local=new Date(end+9*hour);
    const m=local.getUTCMonth()+1;
    const elapsed=(local.getUTCDate()-1)*1440+local.getUTCHours()*60+local.getUTCMinutes();
    const v=part?.value;
    const aligned=Math.floor(Date.parse(part?.at)/60000)*60000===end;
    const valid=aligned&&!part?.error&&observed(v,elapsed);
    const rate=valid?v.percent:null;
    const detail=valid?"外形監視 ・ 計測 "+v.minutes.toLocaleString("ja-JP")+"分 / 経過 "+elapsed.toLocaleString("ja-JP")+"分":
      !elapsed?"月初の計測待ち":part?.error?"月間データの取得に失敗":"今月の外形監視データなし";
    return `<section class="rp-metrics rp-month" aria-label="月間稼働率と目標達成状況">
      <div><span>月間稼働率 ・ ${m}/1 0:00〜${day.format(end)} ${clock.format(end)}（日本時間）</span>
      <strong>${percent(rate,true)}</strong><small>${detail}</small></div>
      ${goal(rate,m+"月途中")}</section>`;
  }
  function reliability(items,rows,s){
    const a=s.availability;
    const dayStats=items.length&&!a?.error&&Math.floor(Date.parse(a?.at)/60000)*60000===items.at(-1).start+hour
      ?a.value?.day:null;
    const external=observed(dayStats,1440);
    const requests=items.reduce((v,b)=>v+b.requests,0);
    const errors=items.reduce((v,b)=>v+b.errors,0);
    const rate=external?dayStats.percent:requests?100*(1-errors/requests):null;
    const pct=percent(rate,external);
    // Use only completed HTTP episodes with an observed prior baseline.
    const closed=rows.filter(r=>r.errors&&r.end!=null&&!r.gap&&r.first>0&&
      items[r.first-1].signals.get(r.id).http?.requests>0);
    const count=external?dayStats.recovered:closed.length;
    const minutes=external?dayStats.mttr:count?closed.reduce((v,r)=>v+(r.end-r.first)*60,0)/count:null;
    const duration=Number.isFinite(minutes)?minutes.toLocaleString("ja-JP",{maximumFractionDigits:1})+"分":"—";
    const source=external?"外形監視 ・ 計測 "+dayStats.minutes.toLocaleString("ja-JP")+"分 / 1,440分":
      "外形監視なし ・ HTTP 応答 "+requests.toLocaleString("ja-JP")+"件（4xx を含む）";
    const basis=external?"計測した分ごとの成功率を平均。成功率が100%を下回ってから次に100%を観測するまで。監視間隔や欠測を含みます。":
      "参考値は全応答のうち 5xx 以外の割合。復旧は部品別に 5xx を含む異常の初回から復旧の兆候までを1時間単位で推定。欠測・応答なしを挟む場合は除外。";
    return `<section class="rp-metrics" aria-label="直近24時間の稼働指標">
      <div><span>${external?"稼働率（外形監視）":"稼働率の参考値（非5xx率）"}</span><strong>${pct}</strong><small>${source}</small></div>
      ${goal(external?rate:null)}
      <div><span>平均復旧時間${external?"（MTTR）":"（推定）"}</span><strong>${duration}</strong><small>集計対象 ${count}件${external&&dayStats.pending?" ・ 外形監視で復旧未確認 1件":""}</small></div>
      </section>
      ${items.length?monthPanel(items.at(-1).start+hour,s.monthly):""}
      ${CloudUptime.render(items,s,targetRate,observed,percent,range)}
      <details class="rp-method"><summary>集計方法 ・ 直近24時間と今月</summary><small>月間は日本時間の月初から取得時点までの途中経過です。平均復旧時間と障害履歴は直近24時間です。目標は外形監視の計測分のみで、丸める前の稼働率が99.9%以上なら達成。未計測の時間とHTTP参考値は判定に含めません。 ${basis} 開始前の正常を確認できないもの、未復旧、ジョブは平均に含めません。下の部品別の件数とは集計対象が異なります。</small></details>`;
  }
  function summary(items,rows){
    if(!rows.length)return '<p class="op-note">取得した範囲に要確認・要観察の記録はありません。</p>';
    const pending=rows.filter(r=>r.end==null).length;
    const stamp=ms=>day.format(ms)+" "+clock.format(ms);
    return `<details class="rp-report" open><summary>障害の経過　${rows.length}件 ・ 復旧未確認 ${pending}件</summary>
      <small>部品ごとに集計。復旧の兆候は、要対応・要観察の記録がなく、応答があり 5xx がゼロの時間帯です。完全復旧や停止時間は確定できません。</small>
      <div class="rp-episodes">${rows.map((r,k)=>{
        const job=r.failures>0;
        const status=r.end==null?"復旧未確認":job?"再成功":"復旧の兆候";
        const jump=(key,label,time)=>`<button class="ds-btn sm" type="button" data-episode="${k}" data-step="${key}">${label}　${time}</button>`;
        const count=job?"失敗 "+r.failures+"回":[r.errors?"5xx "+r.errors+"件":"",r.checks?"要対応・要観察 "+r.checks+"件":"",r.gap?"未計測または応答なしを含む":""].filter(Boolean).join(" ・ ");
        return `<article><strong>${e(r.name)}　<span class="${r.end==null?"rp-pending":""}">${status}</span></strong>
          <div>${count}</div><div class="rp-controls">
          ${jump("first","初回検知",job?stamp(r.ms):range(items[r.first]))}
          ${r.last!==r.first||r.failures>1?jump("last","最終検知",job?stamp(r.lastMs):range(items[r.last])):""}
          ${r.end!=null?jump("end",job?"成功":"5xx 0 / "+r.responses+"件",job?stamp(r.success):range(items[r.end])):""}
          </div></article>`;
      }).join("")}</div></details>`;
  }
  function create(){
    let timer,activeTime=null,playing=false;
    function stop(){clearInterval(timer);playing=false;}
    function reset(){stop();activeTime=null;}
    function mount(root,nodes,s,model,connect){
      clearInterval(timer);
      const panel=root.querySelector(".rp-panel"),detail=root.querySelector(".arc-detail");
      const items=model?frames(model,s,nodes):[];
      panel.onclick=null;
      if(!items.some(b=>b.covered||b.events.length)&&!(items.length&&!s.availability?.error&&s.availability?.value?.hours?.some(Boolean))){
        stop();
        panel.innerHTML='<p class="op-note">再生できる履歴がありません。取得状態を確認して「再確認」を押してください。</p>';
        panel.insertAdjacentHTML("afterbegin",reliability(items,[],s));
        CloudUptime.bind(panel);
        for(const button of panel.querySelectorAll("[data-up-hour]"))button.disabled=true;
        detail.replaceChildren();
        return ()=>{};
      }
      let i=items.findIndex(b=>b.start===activeTime);
      if(i<0)i=activeTime==null?Math.max(0,items.findIndex(b=>b.severity)):Math.max(0,items.findIndex(b=>b.start+hour>activeTime));
      let selected="";
      const rows=episodes(items,nodes,s.job?.value?.recent||[]);
      const max=Math.max(1,...items.map(b=>b.errors));
      const gaps=[model.partial?"HTTP に未計測あり":"",model.missing.length?model.missing.join("・")+" に欠測あり":"",model.truncated?"チェックは最新300件のみ":"",s.job?.error?"ジョブ履歴未取得":""].filter(Boolean);
      panel.innerHTML=`<div class="op-line"><strong class="rp-time"></strong><small>直近24時間 ・ 日本時間</small></div>
        <div class="rp-strip">${items.map((b,j)=>{
          const label=range(b)+"　5xx "+(b.covered?b.errors+"件":"未計測")+"　関連記録 "+b.events.length+"件";
          return `<button type="button" data-frame="${j}" title="${e(label)}" aria-label="${e(label)}" class="${b.partial?"gap":""}">
            <span class="rp-mark level-${b.severity}">${b.severity?"●":b.changes?"◆":""}</span>
            <span class="rp-bar"><i style="height:${b.errors?Math.max(6,100*b.errors/max):0}%"></i></span>
            <small>${j%3===0?clock.format(b.start):""}</small></button>`;
        }).join("")}</div>
        <div class="rp-controls"><button type="button" class="ds-btn sm" data-prev>前の時間</button>
          <button type="button" class="ds-btn sm" data-play></button>
          <button type="button" class="ds-btn sm" data-next>次の時間</button>
          <button type="button" class="ds-btn sm" data-incident>次の要確認へ</button></div>
        <p class="op-note">棒は HTTP 5xx。赤丸は 5xx・要対応・ジョブ失敗、橙丸は要観察、◆ は版・構成の記録。斜線は未計測を含みます。</p>
        <div class="rp-counts"></div>
        ${gaps.length?`<p class="op-note">${e(gaps.join("。"))}</p>`:""}
        <small>現在の構成図に過去の記録を重ねています。点線は影響候補です。時刻の一致だけでは原因や復旧を特定できません。</small>
        ${reliability(items,rows,s)}
        ${summary(items,rows)}`;
      CloudUptime.bind(panel);
      const get=key=>panel.querySelector(key);
      const target=()=>items.findIndex((b,j)=>j>i&&b.severity);
      function draw(){
        const b=items[i];
        activeTime=b.start;
        CloudUptime.select(panel,i);
        const recovered=new Set(rows.filter(r=>r.end===i&&!b.signals.get(r.id).severity).map(r=>r.id));
        const source=nodes.find(n=>n.id===selected)||nodes.find(n=>b.signals.get(n.id).severity===b.severity&&b.severity)||
          nodes.find(n=>recovered.has(n.id));
        const recovery=recovered.has(source?.id);
        const paths=source&&(recovery||b.signals.get(source.id).severity)?CloudImpact.trace(nodes,source.id):new Map();
        // Do not paint a recovery through another open incident or a missing HTTP sample.
        if(recovery)for(const [id,path] of paths){
          const blocked=path.slice(1).some(k=>{
            const signal=b.signals.get(k);
            return signal.severity||(nodes.find(n=>n.id===k).app&&!signal.http?.requests);
          });
          if(blocked)paths.delete(id);
        }
        get(".rp-time").textContent=range(b);
        get("[data-play]").textContent=playing?"Ⅱ 一時停止":i===23?"▶ 最初から":"▶ 再生";
        get("[data-prev]").disabled=i===0;
        get("[data-next]").disabled=i===23;
        get("[data-incident]").disabled=target()<0;
        panel.querySelectorAll("[data-frame]").forEach((el,j)=>el.setAttribute("aria-pressed",String(j===i)));
        get(".rp-counts").textContent="5xx ／ 全応答　"+(b.covered?b.errors.toLocaleString("ja-JP")+" ／ "+b.requests.toLocaleString("ja-JP")+" 件"+(b.partial?"（観測分）":""):"未計測")+"　・　チェック記録 "+b.checks.length+"件　・　版と構成 "+b.changes+"件";
        for(const n of nodes){
          const node=root.querySelector('.arc-node[data-component="'+n.id+'"]');
          const signal=b.signals.get(n.id);
          const candidate=paths.has(n.id)&&source?.id!==n.id;
          node.dataset.level=signal.severity;
          node.classList.toggle("rp-candidate",candidate);
          node.setAttribute("aria-pressed",String(n===source));
          node.querySelector(".impact-label").textContent=[signal.label,recovered.has(n.id)?"復旧を観測":candidate?(recovery?"回復候補":"影響候補"):""].filter(Boolean).join(" ・ ");
        }
        const observations=nodes.filter(n=>n.app).map(n=>{
          const p=b.signals.get(n.id).http;
          return `<div class="op-row"><span>${e(n.name)}</span><b>${p?e(p.errors.toLocaleString("ja-JP")+" / "+p.requests.toLocaleString("ja-JP")):"未計測"}</b></div>`;
        }).join("");
        const affected=nodes.filter(n=>n!==source&&paths.has(n.id)).map(n=>n.name);
        detail.innerHTML=`<strong>5xx ／ 全応答</strong>${observations}
          ${source?`<p><b>${e(source.name)}</b> ・ ${e(b.signals.get(source.id).label||"個別の記録なし")}</p>`:""}
          ${recovery?"<p>起点の復旧を観測しました。緑の経路は依存関係から推定した回復順です。</p>":""}
          ${affected.length?`<p>${recovery?"回復候補":"影響候補"}　${e(affected.join("、"))}</p>`:""}
          <strong>同じ時間の記録</strong>
          <div class="rp-list">${b.events.map(r=>`<div><time>${clock.format(r.ms)}</time> ${e(r.text)}</div>`).join("")||'<p class="op-note">取得した関連記録はありません。</p>'}</div>`;
        connect(paths,recovery);
      }
      function seek(index,id=""){
        stop();i=index;selected=id;draw();
      }
      function start(){
        clearInterval(timer);
        timer=setInterval(()=>{
          if(!root.isConnected)return stop();
          if(document.hidden)return;
          selected="";
          if(++i>=23){i=23;stop();}
          draw();
        },2200);
      }
      panel.onclick=ev=>{
        const b=ev.target.closest("button");
        if(!b)return;
        if(b.hasAttribute("data-up-hour"))seek(+b.dataset.upHour);
        else if(b.hasAttribute("data-episode")){
          const r=rows[b.dataset.episode];
          seek(r[b.dataset.step],r.id);
          get(".rp-time").scrollIntoView({block:"nearest"});
        }else if(b.hasAttribute("data-play")){
          if(playing)stop();
          else {if(i===23)i=0;selected="";playing=true;start();}
          draw();
        }else if(b.hasAttribute("data-incident"))seek(target());
        else if(b.hasAttribute("data-frame"))seek(+b.dataset.frame);
        else seek(i+(b.hasAttribute("data-next")?1:-1));
      };
      draw();
      if(playing)start();
      return id=>seek(i,id);
    }
    return {mount,stop,reset,open:at=>{stop();activeTime=at;}};
  }
  return {create,frames,episodes,reliability};
})();
