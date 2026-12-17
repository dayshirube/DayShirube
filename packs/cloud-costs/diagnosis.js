"use strict";
// Leave one metric out and predict it from similar preceding hours (3-nearest neighbors).
const CloudDiagnosis=(()=>{
  const {esc:e}=DSUI;
  const fmt=n=>n.toLocaleString("ja-JP",{maximumFractionDigits:2});
  const clock=new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",hour:"2-digit",minute:"2-digit"});
  const fields={
    requests:["応答数","件",50,"traffic"],errors:["5xx","件",5,"failure"],
    ResponseTime:["応答時間"," ms",100,"latency"],CpuPercentage:["CPU","%",15,"app"],
    MemoryPercentage:["メモリ","%",15,"app"],cpu_percent:["DB CPU","%",15,"db"],
    memory_percent:["DB メモリ","%",15,"db"],active_connections:["DB接続数","件",10,"db"]
  };
  const advice={
    traffic:["アクセス集中による処理負荷","呼び出し元別の件数と再試行の増加を確認してください。"],
    drop:["入口まで届く通信の減少","外形監視と入口のログで、需要減と接続失敗を切り分けてください。"],
    failure:["リクエスト処理中の失敗","エラー分析で5xxの内訳と失敗した処理を確認してください。"],
    latency:["処理または外部サービスの応答待ち","遅い処理の内訳と、DB・外部APIの待ち時間を照合してください。"],
    app:["アプリのリソース不足","稼働インスタンス数と再起動、CPU・メモリの上限到達を確認してください。"],
    db:["DBの処理集中や接続待ち","接続プールの待ち時間と遅いクエリを確認してください。DBの数値はサーバー全体です。"],
    release:["バージョン変更に伴う不調","リリース画面で実際の配信開始と異常の前後関係を確認してください。"],
    probe:["稼働インスタンスの不調","稼働状況でチェックの種類と再起動時刻を確認してください。"]
  };
  function predict(rows,i,target){
    const past=rows.slice(0,i).filter(r=>Number.isFinite(r[target]));
    if(past.length<4)return null;
    const keys=Object.keys(fields).filter(k=>k!==target&&Number.isFinite(rows[i][k])&&past.filter(r=>Number.isFinite(r[k])).length>=4);
    if(!keys.length)return null;
    const scales={};
    for(const k of keys){
      const xs=past.map(r=>r[k]).filter(Number.isFinite);
      const avg=xs.reduce((a,b)=>a+b,0)/xs.length;
      scales[k]=Math.max(fields[k][2],Math.sqrt(xs.reduce((v,x)=>v+(x-avg)**2,0)/xs.length));
    }
    const nearest=past.filter(r=>keys.every(k=>Number.isFinite(r[k]))).map(r=>({
      value:r[target],at:r.at,d:keys.reduce((v,k)=>v+((rows[i][k]-r[k])/scales[k])**2,0)/keys.length
    })).sort((a,b)=>a.d-b.d||b.at-a.at).slice(0,3);
    if(nearest.length<3)return null;
    const expected=nearest.reduce((v,n)=>v+n.value,0)/3;
    return {expected,times:nearest.map(n=>n.at),distance:Math.sqrt(nearest[2].d)};
  }
  function analyze(hours,series,flags,app){
    const rows=hours.map((b,i)=>{
      const r={at:b.start};
      if(b.covered&&!b.partial){r.requests=b.requests;r.errors=b.errors;}
      for(const [key,v] of Object.entries(series)){
        const p=v.points[i];
        if(p?.minutes>=30)r[key]=p.avg;
      }
      return r;
    });
    return hours.map((b,i)=>{
      const active=Object.keys(flags[i]);
      for(const [key,v] of Object.entries(series))if(v.flags[i])active.push(key);
      if(!active.length)return null;
      const groups=new Map();
      function add(id,score,text){
        if(!groups.has(id))groups.set(id,{id,score:0,evidence:[]});
        const g=groups.get(id);
        g.score+=score;
        g.evidence.push(text);
      }
      let predictions=0;
      for(const key of active){
        const [name,unit,floor,group]=fields[key];
        const value=rows[i][key];
        const baseline=Number.isFinite(value)?predict(rows,i,key):null;
        const flag=series[key]?.flags[i];
        const id=group==="traffic"&&flags[i].requests.includes("急減")?"drop":group;
        let score=1;
        let text=flag?.text||flags[i][key];
        if(baseline){
          predictions++;
          const diff=(value-baseline.expected)*(id==="drop"?-1:1);
          score+=Math.max(0,Math.min(4,diff/Math.max(floor,baseline.expected*0.25)));
          text=name+" "+fmt(value)+unit+"（比較した3時間帯の平均 "+fmt(baseline.expected)+unit+"）";
          if(flag?.field==="peak")text+=" ・ 最大 "+fmt(series[key].points[i].peak)+unit;
          text+=" ・ 比較枠 "+baseline.times.map(t=>clock.format(t)).join("、");
          if(baseline.distance>2){score=1;text+=" ・ 類似度低";}
        }
        if(group==="failure"||group==="latency")score*=0.5;
        add(id,score,text);
      }
      const related=b.events.filter(r=>r.app===app);
      const checks=related.filter(r=>r.kind==="action");
      const changes=related.filter(r=>r.kind==="change"&&r.tab==="release");
      if(checks.length)add("probe",2,"同じ時間帯に要対応のチェック "+checks.length+"件");
      if(changes.length)add("release",checks.length?3:1,"同じ時間帯に版作成・更新の記録 "+changes.length+"件");
      return {predictions,groups:[...groups.values()].sort((a,b)=>b.score-a.score)};
    });
  }
  function render(result,app,db){
    if(!result)return "";
    const {predictions,groups}=result;
    const item=g=>`<article><b>${advice[g.id][0]}</b>
      <div>${g.evidence.map(text=>e(text)).join(" ／ ")}</div><p>${advice[g.id][1]}</p></article>`;
    return `<section class="an-analysis"><div class="op-line"><strong>${predictions?"AI原因分析 ・ 調査候補":"調査候補 ・ 比較データ不足"}</strong>
      <small>${e(app)}${db?" ／ "+e(db):""}</small></div>
      ${item(groups[0])}${groups.length>1?`<details><summary>ほかの候補 ${groups.length-1}件</summary>${groups.slice(1).map(item).join("")}</details>`:""}
      <small>${predictions?"端末内の近傍法で、対象指標を除いた他の値が近い過去3枠と比較し、差と関連記録で順位付け。":"検知基準と関連記録のみで整理。"} HTTPは環境全体、DBはサーバー全体の集計です。同時発生だけでは原因を確定できません。</small></section>`;
  }
  return {predict,analyze,render,advice};
})();
