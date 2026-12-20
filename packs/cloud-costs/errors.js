"use strict";
const CloudErrors = (() => {
  const {esc:e}=DSUI;
  const name=CloudConfig.title;
  const reasons={api_problem:"アプリのエラー応答",database:"データベース",timeout:"タイムアウト",io:"入出力",unexpected:"未分類の例外",response_status:"応答コードのみ"};
  const time=v=>new Date(v).toLocaleString("ja-JP",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Tokyo"});
  const count=n=>n.toLocaleString("ja-JP")+" 件";
  const age=r=>Date.now()-Date.parse(r.end);
  const note=t=>`<p class="op-note">${e(t)}</p>`;
  const card=(title,caption,body)=>`<section class="ds-card op-card"><div class="ds-h">${e(title)}<small>${e(caption)}</small></div>${body}</section>`;
  const keyFigure=(label,value)=>`<div><small>${e(label)}</small><b>${e(value)}</b></div>`;

  function chart(rows,start,end) {
    const series=Array.from({length:24},(_,i)=>rows.reduce((n,v)=>n+v.hours[i],0));
    const max=Math.max(1,...series);
    const bars=series.map((n,i)=>{
      const label=time(Date.parse(start)+3600000*i)+" から1時間 "+count(n);
      return `<div role="img" aria-label="${e(label)}" title="${e(label)}"><b>${n||""}</b><i style="height:${n?Math.max(4,n/max*78):0}px"></i></div>`;
    }).join("");
    return `<div class="err-chart">${bars}</div><div class="op-line"><small>${e(time(start))}</small><small>1時間ごと</small><small>${e(time(end))}</small></div>`;
  }
  function samples(r,selected) {
    const title="診断サンプル";
    if(r.logError)return card(title,"取得失敗",note("ログを確認できません。上の件数は Azure の計測値です。"));
    const lines=(r.samples||[]).filter(v=>!selected||v.app===selected);
    const details=lines.map(v=>{
      const label=v.handler!=="unknown"?v.handler:v.operation==="other"||v.operation==="unknown"?"処理名未記録":v.operation;
      return `<details><summary>${e(time(v.at))}　HTTP ${e(v.status)}　${e(name(v.app))}　<span class="err-handler">${e(label)}</span></summary>`+
        note([reasons[v.reason]||"理由未記録",v.duration==null?"所要時間不明":v.duration+" ms",v.site!=="unknown"?v.site:"発生箇所未記録"].join(" ・ "))+"</details>";
    }).join("");
    return card(title,"最新 "+lines.length+" 件",note("ログは一部の要求だけを記録します。計測値とは時刻や件数が異なります。")+
      (details||note("この期間にサンプルはありません。")));
  }
  function ingress(data) {
    const title="入口のHTTPログ";
    if(!data || data.state!=="ready"){
      const empty=data?.state==="empty";
      return card(title,empty?"記録待ち":"未取得",note(empty?
        "対象期間に入口のログがまだありません。上の計測値で5xxを確認できます。":
        "ログを取得できませんでした。Azure のログ設定（ContainerAppHTTPLogs）を確認してください。"));
    }
    const reasons={upstream:"アプリからの応答",unhealthy:"正常な接続先なし",timeout:"タイムアウト",
      connection:"接続失敗",overflow:"処理上限",reset:"接続中断",unknown:"原因未分類"};
    const rows=data.events.map(x=>`<details><summary>${e(time(x.at))}　<span class="op-tag bad">HTTP ${e(x.code)}</span>　${e(reasons[x.kind]||reasons.unknown)}　${count(x.count)}</summary>`+
      note(name(x.app)+" ・ 配備版　"+(x.revision||"未取得")+(x.maxMs==null?"":" ・ 最長 "+x.maxMs.toLocaleString("ja-JP")+" ms"))+"</details>").join("");
    return card(title,"記録 "+count(data.total)+" ・ 5xx "+count(data.failures),
      note("最初と最後の記録　"+time(data.first)+" 〜 "+time(data.last)+" JST。記録開始前の障害は追跡できません。計測値とは集計時刻や件数が異なる場合があります。")+
      (rows||note("届いたログに5xxはありません。"))+
      (data.events.reduce((n,x)=>n+x.count,0)<data.failures?note("内訳は最新50行までです。"):""));
  }
  function startups(r,selected) {
    const title="アプリの起動時間";
    if(!Array.isArray(r.starts))return "";
    const rows=r.starts.filter(x=>!selected||x.app===selected);
    const slow=rows.filter(x=>x.ms>=20000);
    const duration=x=>(x.ms/1000).toFixed(1)+" 秒";
    const body=rows.map(x=>`<div class="op-row"><span>${e(time(x.at))}　${e(name(x.app))}</span><strong${x.ms>=20000?' class="op-tag bad"':""}>${e(duration(x))}</strong></div>`);
    const subtitle=rows.length?("20秒以上 "+count(slow.length)+" / "+count(rows.length)):"記録なし";
    return card(title,subtitle,note("直近24時間の割り当てからコンテナ起動まで。画面が使えるまでの時間は別です。全アプリで最新50件まで。")+
      body.slice(0,3).join("")+
      (rows.length>3?`<details><summary>残り ${count(rows.length-3)} を見る</summary>${body.slice(3).join("")}</details>`:""));
  }
  function report(r,selected) {
    const apps=Object.entries(r.apps);
    const target=apps.filter(([key])=>!selected||key===selected);
    const valid=target.filter(([,v])=>Number.isFinite(v.errors));
    const values=valid.map(([,v])=>v);
    const total=values.reduce((n,v)=>n+v.total,0), errors=values.reduce((n,v)=>n+v.errors,0);
    const controls=apps.length>1?`<div class="err-filters" role="group" aria-label="アプリを絞り込む">`+
      [["",null],...apps].map(([key,v])=>`<button type="button" class="ds-btn sm" aria-pressed="${key===selected}" data-filter="${e(key)}">${e(key?name(key):"すべて")} ${v?e(v.error?"取得失敗":v.errors==null?"未計測":count(v.errors)):""}</button>`).join("")+"</div>":"";
    const body=values.length?`<div class="err-totals">${keyFigure("HTTP 5xx",count(errors))}${keyFigure("エラー率",total?(errors*100/total).toFixed(2)+"%":"—")}${keyFigure("全リクエスト",count(total))}</div>`+
      chart(values,r.start,r.end):note("計測値がありません。未計測と取得失敗は0件に含めません。");
    const unavailable=target.filter(([,v])=>!Number.isFinite(v.errors)).map(([key,v])=>name(key)+(v.error?"（取得失敗）":"（未計測）"));
    const rows=valid.flatMap(([key,v])=>v.events.map(x=>({...x,key}))).sort((a,b)=>b.at.localeCompare(a.at));
    const events=rows.map(x=>`<details><summary>${e(time(x.at))}　${e(name(x.key))}　<span class="op-tag bad">HTTP ${e(x.code)}</span>　${count(x.count)}</summary>${note("配備版　"+(x.revision||"未取得"))}</details>`).join("");
    return controls+'<div class="log-results"></div>'+CloudLogAnalysis.button+card("直近24時間の HTTP 5xx",valid.length+" / "+target.length+" アプリを集計",body+
      (unavailable.length?note("集計外　"+unavailable.join("、")):""))+
      startups(r,selected)+card("発生履歴","分・配備版・コード別",events||(values.length?note("計測した範囲で5xxの記録はありません。"):note("判定できません。")))+
      (values.some(v=>v.truncated)?note("履歴はアプリごとに最新100行までです。合計には全件を含みます。"):"")+
      (r.ingress?ingress(r.ingress):"")+(r.samples||r.logError?samples(r,selected):"");
  }
  function create(view) {
    const cache=new Map(), pending=new Map();
    function fetch(scope) {
      if(pending.has(scope))return pending.get(scope);
      const job=CloudLink.request("cloud.errors.v1",{scope},95000).finally(()=>pending.delete(scope));
      pending.set(scope,job);
      return job;
    }
    function mount(scope) {
      const el=document.createElement("div");
      el.className="err-view";
      view.append(el);
      let selected="";
      const render=r=>{
        if(!el.isConnected)return;
        const ready=r?.state==="ready"&&r.scope===scope;
        el.innerHTML=`<div class="op-line"><small>${ready?e(time(r.start)+" 〜 "+time(r.end)+" JST ・ 5分間再利用"):"Azure の計測値"} </small><button type="button" class="ds-btn sm" data-recheck>再確認</button></div>`+
          (ready?report(r,selected):note(r?.state==="busy"?"別画面で取得中です。":"取得できませんでした。PC の画面で開き、Azure の接続と環境の設定を確認してください。"));
        CloudLogAnalysis.mount(el,scope);
        if(ready)CloudLogAnalysis.bind(el,()=>r,{scope,app:selected});
      };
      const load=async()=>{
        el.innerHTML=DSUI.loading("rows","直近24時間のエラーを集計中…");
        const r=await fetch(scope);
        if(r?.state==="ready"&&r.scope===scope)cache.set(scope,r);
        else cache.delete(scope);
        render(r);
      };
      el.onclick=ev=>{
        const b=ev.target.closest("button");
        if(!b)return;
        if(b.hasAttribute("data-recheck"))load();
        if(b.hasAttribute("data-filter")){
          selected=b.dataset.filter;
          render(cache.get(scope));
          el.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
        }
      };
      const cached=cache.get(scope);
      if(cached&&age(cached)<300000)render(cached);else load();
    }
    return {mount,fetch};
  }
  return {create};
})();
