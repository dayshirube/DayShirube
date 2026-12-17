"use strict";
const CloudLoad=(()=>{
  const {esc:e}=DSUI;
  const fmt=v=>v.toLocaleString("ja-JP",{maximumFractionDigits:2});
  function databases(s){
    if(s.inventory?.error)return [];
    return (s.inventory?.value||[]).filter(r=>r.kind?.toLowerCase()==="microsoft.dbforpostgresql/flexibleservers").map(r=>r.name).sort();
  }
  function render(bins,apps,app,s,title,label,clock,dbs,db,reasons,features){
    const aligned=source=>!source?.error&&Math.floor(Date.parse(source?.at)/60000)*60000===bins.at(-1).start+3600000
      ?source.value?.hourly:null;
    const data=aligned(s["load:"+app]);
    const database=aligned(s["dep:"+db])||null;
    function chart(key,name,unit,source=data){
      const series=source?.[key];
      const all=Array.from({length:24},(_,i)=>{
        const p=series?.length===24?series[i]:null;
        return Number.isFinite(p?.avg)&&Number.isFinite(p.peak)&&p.peak>=p.avg&&p.avg>=0&&p.minutes>0&&p.minutes<=60?p:null;
      });
      const points=all.slice(-bins.length);
      features[key]={points:all,flags:CloudAnomalies.load(all,name,unit)};
      const flags=features[key].flags.slice(-bins.length);
      const valid=points.filter(Boolean);
      const peak=Math.max(0,...valid.map(p=>p.peak));
      const max=unit==="%"?Math.max(100,Math.ceil(peak)):Math.max(1,Math.ceil(peak));
      const y=v=>92-84*v/max;
      const x=i=>100*i+50;
      const lines=field=>points.map((p,i)=>p&&points[i-1]?
        `<line x1="${x(i-1)}" x2="${x(i)}" y1="${y(points[i-1][field])}" y2="${y(p[field])}"/>`:"").join("");
      const read=p=>p?"平均 "+fmt(p.avg)+unit+"　最大 "+fmt(p.peak)+unit+"　計測 "+p.minutes+"分":"未計測";
      return `<div class="load-series ${key}">
        <div class="op-line"><b>${name}</b><small>${valid.length?"目盛 0〜"+fmt(max)+unit:"計測データなし"}</small></div>
        <div class="load-trace" style="--bins:${bins.length}">
          <svg aria-hidden="true" viewBox="0 0 ${bins.length*100} 100" preserveAspectRatio="none"><g class="high">${lines("peak")}</g>${lines("avg")}</svg>
          ${points.map((p,i)=>{
            const flag=flags[i];
            if(flag)reasons[i].push(flag.text);
            const text=label(bins[i])+"　"+read(p)+(flag?" ・ "+flag.text:"");
            return `<button type="button" data-load-bin="${i}" title="${text}" aria-label="${name} ${text}">
              ${p?`<i class="high" style="top:${y(p.peak)}%"></i><i style="top:${y(p.avg)}%"></i>`:"—"}
              ${flag?`<span class="an-marker" aria-hidden="true" style="top:${y(p[flag.field])}%">◆</span>`:""}
              <small>${i%(bins.length/6)===0?clock(bins[i].start):""}</small></button>`;
          }).join("")}
        </div><div class="load-reading"></div></div>`;
    }
    const picker=apps.length>1?`<select aria-label="負荷を表示するアプリ" class="ds-input">${apps.map(a=>`<option value="${e(a)}" ${a===app?"selected":""}>${e(title(a))}</option>`).join("")}</select>`:e(title(app));
    const dbPicker=dbs.length>1?`<select aria-label="負荷を表示するDB" class="ds-input">${dbs.map(d=>`<option value="${e(d)}" ${d===db?"selected":""}>${e(d)}</option>`).join("")}</select>`:e(db||"");
    const dbSection=db?`<section class="load-db"><div class="op-line"><strong>PostgreSQL の負荷</strong>${dbPicker}</div>
      <small>環境内のDB全体の値です。アプリの切り替えには連動しません。</small>
      ${chart("cpu_percent","DB CPU使用率","%",database)}
      ${chart("memory_percent","DB メモリ使用率","%",database)}
      ${chart("active_connections","アクティブ接続数","件",database)}</section>`:
      `<small>${s.inventory?.error||!s.inventory?.value?"DB一覧を取得できませんでした。":"この環境に監視対象の PostgreSQL はありません。"}</small>`;
    return `<section class="load-history"><div class="op-line"><strong>サービスの負荷</strong>${picker}</div>
      <small>実線は1時間平均 ・ 破線は1分平均の最大値 ・ — は未計測</small>
      ${chart("ResponseTime","応答時間"," ms")}${chart("CpuPercentage","CPU使用率","%")}
      ${chart("MemoryPercentage","メモリ使用率","%")}</section>${dbSection}`;
  }
  function select(root,index){
    for(const b of root.querySelectorAll("[data-load-bin]")){
      const active=+b.dataset.loadBin===index;
      b.setAttribute("aria-pressed",String(active));
      if(active)b.closest(".load-series").querySelector(".load-reading").textContent=b.title;
    }
  }
  return {render,select,databases};
})();
