"use strict";
// Compare a bucket only with preceding observations, independent of the visible window.
const CloudAnomalies=(()=>{
  const fmt=n=>n.toLocaleString("ja-JP",{maximumFractionDigits:2});
  function median(values){
    const a=[...values].sort((a,b)=>a-b),i=Math.floor(a.length/2);
    return a.length%2?a[i]:(a[i-1]+a[i])/2;
  }
  function change(values,i,floor,allowDrop=false){
    const v=values[i];
    const prior=values.slice(Math.max(0,i-8),i).filter(Number.isFinite);
    if(!Number.isFinite(v)||prior.length<4)return null;
    const base=median(prior);
    const mad=median(prior.map(n=>Math.abs(n-base)));
    const delta=v-base;
    if((delta<0&&!allowDrop)||Math.abs(delta)<Math.max(floor,base*0.5,4*mad))return null;
    return {base,kind:delta>0?"急増":"急減"};
  }
  function traffic(hours){
    const totals=hours.map(b=>b.covered&&!b.partial?b.requests:null);
    const errors=hours.map((b,i)=>totals[i]==null?null:b.errors);
    return hours.map((b,i)=>{
      const found={};
      if(totals[i]==null)return found;
      const load=change(totals,i,50,true);
      if(load)found.requests="応答数"+load.kind+"　"+fmt(b.requests)+"件（中央値 "+fmt(load.base)+"件）";
      const spike=change(errors,i,5);
      if(spike)found.errors="5xx急増　"+fmt(b.errors)+"件（中央値 "+fmt(spike.base)+"件）";
      else if(b.errors>=5&&b.requests>0&&b.errors/b.requests>=0.01)
        found.errors="5xx多発　"+fmt(b.errors)+"件（"+fmt(100*b.errors/b.requests)+"%）";
      return found;
    });
  }
  function load(points,name,unit){
    const averages=points.map(p=>p?.minutes>=30?p.avg:null);
    const limit=unit==="%"?90:unit===" ms"?2000:null;
    const floor=unit==="%"?15:unit===" ms"?100:10;
    return points.map((p,i)=>{
      if(!p)return null;
      if(limit!=null&&p.peak>=limit)return {field:"peak",text:name+"　最大 "+fmt(p.peak)+unit+"（基準 "+fmt(limit)+unit+"以上）"};
      const spike=change(averages,i,floor);
      return spike?{field:"avg",text:name+"の平均が急増　"+fmt(p.avg)+unit+"（中央値 "+fmt(spike.base)+unit+"）"}:null;
    });
  }
  function panel(rows,label,bins){
    const ids=rows.map((r,i)=>r.length?i:-1).filter(i=>i>=0);
    return `<section class="an-panel"><div class="op-line"><strong>異常候補　${rows.flat().length}件</strong>
      <small>◆ を選ぶと同じ時間の指標を確認できます</small></div>
      ${ids.length?`<div class="an-times">${ids.map(i=>`<button class="ds-btn sm" type="button" data-anomaly="${i}">${label(bins[i])} ・ ${rows[i].length}件</button>`).join("")}</div>`:""}
      <div class="an-reasons" aria-live="polite"></div>
      <details><summary>検知基準と対象範囲</summary>
        <small>HTTPは環境全体、負荷は表示中のアプリとDBが対象です。直前8時間のうち計測済みの4時間以上を使い、中央値からの差が50%以上、かつ偏差の絶対値の中央値の4倍以上で急増とします。応答数は急減も対象です。差の下限は応答50件、5xx 5件、応答時間100 ms、使用率15ポイント、接続10件。HTTPは一部欠測、負荷の平均は計測30分未満の時間を比較から除きます。<br>
        履歴が少なくても、5xxが5件以上かつ1%以上、1分平均の最大が2秒以上または使用率90%以上なら表示します。未計測の時間は判定できません。候補は障害の確定を意味しません。</small></details></section>`;
  }
  return {traffic,load,panel};
})();
