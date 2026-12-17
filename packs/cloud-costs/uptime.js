"use strict";
// Calendar months use JST, while the hourly strip shares the replay's rolling window.
const CloudUptime=(()=>{
  function render(items,s,target,observed,percent,range){
    if(!items.length||(!s.uptime&&!s.availability&&!s.monthly&&!s.probe))return "";
    const end=items.at(-1).start+3600000;
    const local=new Date(end+9*3600000);
    const month=offset=>new Date(Date.UTC(local.getUTCFullYear(),local.getUTCMonth()+offset,1));
    const months=Array.from({length:12},(_,i)=>{
      const start=month(i-12),key=start.toISOString().slice(0,7);
      const total=(month(i-11)-start)/60000;
      const v=s.uptime?.value?.[key];
      const ok=observed(v,total);
      const rate=ok?v.percent:null;
      const state=ok?(rate>=target?"達成":"未達"):v?.failed||s.uptime?.error?"取得失敗":"記録なし";
      const detail=key.replace("-","年")+"月　"+(ok?percent(rate,true)+" ・ "+state+"　計測 "+v.minutes.toLocaleString("ja-JP")+"分 / "+total.toLocaleString("ja-JP")+"分"+(v.failed||s.uptime?.error?"（保存値）":""):state);
      return {rate,detail,num:start.getUTCMonth()+1};
    });
    const measured=months.filter(m=>m.rate!=null);
    const floor=Math.max(0,Math.floor(Math.min(99.5,...measured.map(m=>m.rate))*10)/10);
    const y=v=>8+84*(100-v)/(100-floor);
    const x=i=>100*(i+0.5);
    const last=Math.max(0,months.findLastIndex(m=>m.rate!=null));
    const lines=months.map(({rate},i)=>rate!=null&&i&&months[i-1].rate!=null?
      `<line x1="${x(i-1)}" x2="${x(i)}" y1="${y(months[i-1].rate)}" y2="${y(rate)}"/>`:"").join("");
    const a=s.availability;
    const hours=!a?.error&&Math.floor(Date.parse(a?.at)/60000)*60000===end?a.value?.hours:null;
    return `<section class="up-chart">
      <div class="op-line"><strong>外形監視 ・ 過去12か月</strong><small>${month(-12).toISOString().slice(0,7)} 〜 ${month(-1).toISOString().slice(0,7)}　達成 ${measured.filter(m=>m.rate>=target).length} / 計測 ${measured.length}か月</small></div>
      <div class="up-plot"><div class="up-axis"><small>100%</small><small>${floor}%</small></div>
      <div class="up-grid">
        <svg aria-hidden="true" viewBox="0 0 1200 100" preserveAspectRatio="none"><line class="up-line" x1="0" x2="1200" y1="${y(target)}" y2="${y(target)}"/>${lines}</svg>
        ${months.map(({rate,num,detail},i)=>`<button type="button" data-month="${i}" aria-pressed="${i===last}" aria-label="${detail}" title="${detail}">
          ${rate==null?'<span>—</span>':`<i class="${rate>=target?"ok":"bad"}" style="top:${y(rate)}%"></i>`}<small>${num}<span>月</span></small></button>`).join("")}
      </div></div>
      <div class="up-readout" aria-live="polite">${months[last].detail}</div>
      <small>破線は目標 ${target}% ・ 月を選ぶと計測分数を表示 ・ 記録のない月は集計対象外</small>
      <div class="op-line"><strong>直近24時間の外形テスト</strong><small>1枠1時間 ・ 赤は失敗あり ・ 灰色は未計測</small></div>
      <div class="up-hours">${items.map((b,i)=>{
        const h=hours?.[i],valid=observed(h,60);
        const text=range(b)+"　"+(valid?percent(h.percent,true)+" ・ 計測 "+h.minutes+"分":"未計測");
        return `<button type="button" data-up-hour="${i}" class="${valid?h.percent===100?"ok":"bad":"gap"}" title="${text}" aria-label="${text}">${valid?h.percent===100?"":"!":"–"}</button>`;
      }).join("")}</div>
      <small class="up-hour" aria-live="polite"></small>
    </section>`;
  }
  function select(panel,i){
    for(const b of panel.querySelectorAll("[data-up-hour]")){
      const active=+b.dataset.upHour===i;
      b.setAttribute("aria-pressed",String(active));
      if(active)panel.querySelector(".up-hour").textContent=b.title;
    }
  }
  function bind(panel){
    const chart=panel.querySelector(".up-chart");
    if(!chart)return;
    chart.onclick=event=>{
      const b=event.target.closest("[data-month]");
      if(!b)return;
      event.stopPropagation();
      for(const m of chart.querySelectorAll("[data-month]"))m.setAttribute("aria-pressed",String(m===b));
      chart.querySelector(".up-readout").textContent=b.title;
    };
  }
  return {render,select,bind};
})();
