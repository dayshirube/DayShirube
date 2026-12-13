// Empirical CDF of the very same sorted profit differences as the histogram.
const ProfitCDF = (() => {
  let target=null;
  let highlighted=null;

  function scale(stats,base) {
    const low=base+Math.min(0,...stats.map(s=>s.values[0]));
    const high=base+Math.max(0,...stats.map(s=>s.values.at(-1)));
    const size=Math.max(1,(high-low)/4);
    const unit=10**Math.floor(Math.log10(size));
    let step=Math.ceil(size/unit)*unit;
    // Four equal intervals, with room at both ends for the first and last jumps.
    while (Math.floor((low-1)/step)*step+4*step<=high) step+=unit;
    const min=Math.floor((low-1)/step)*step;
    const max=min+4*step;
    const offset=Math.max(Math.abs(min),Math.abs(max))>1000*step?base:0;
    const divisor=step>=1e7?1e8:step>=1000?10000:1;
    const label=divisor===1?'円':divisor===10000?'万円':'億円';
    const ticks=Array.from({length:5},(_,i)=>((min+i*step-offset)/divisor).toLocaleString('ja-JP'));
    const title=offset?'現状維持との差':'累計利益';
    return {min,max,ticks,caption:`${title}（${label}）`,x:n=>100*(n-min)/(max-min)};
  }

  function path(sorted,base,axis) {
    const commands=['M0 1000'];
    for (let i=0;i<sorted.length;) {
      const value=sorted[i];
      while (i<sorted.length && sorted[i]===value) i++;
      commands.push(`H${10*axis.x(base+value)}V${1000*(1-i/sorted.length)}`);
    }
    return commands.join('')+'H1000';
  }

  function render(chart,outcome,stats,names,base) {
    const axis=scale(stats,base);
    const count=stats[0].values.length;
    const percent=n=>(100*n/count).toLocaleString('ja-JP')+'%';
    const label=n=>n.toLocaleString('ja-JP')+'円';
    chart.innerHTML=`<div class="cdf-layout">
      <section class="cdf-main">
        <div class="flex cdf-tools">
          <label for="cdfTarget">目標利益</label>
          <span><input id="cdfTarget" type="number" required step="1" value="${target??base}" aria-describedby="cdfStatus"> 円</span>
          <button id="cdfReset" class="jump">現状維持の利益に戻す</button>
        </div>
        <small id="cdfStatus"></small>
        <div class="cdf-plot" role="img" aria-label="4案の累計利益と累積確率。各案の確率は一覧に表示">
          ${[0,25,50,75,100].map(p=>`<span class="cdf-grid y" style="bottom:${p}%"><span>${p}%</span></span>`).join('')}
          ${axis.ticks.map((tick,i)=>`<span class="cdf-grid x ${i%2?'minor':''}" style="left:${25*i}%"><span>${tick}</span></span>`).join('')}
          ${stats.map((s,i)=>`<svg class="cdf-series" data-series="${i}" aria-hidden="true" viewBox="0 0 1000 1000" preserveAspectRatio="none"><path d="${path(s.values,base,axis)}"/></svg>`).join('')}
          <span class="cdf-cursor"></span>
          ${names.map((_,i)=>`<span class="cdf-marker cdf-series" data-series="${i}"></span>`).join('')}
        </div>
        <div class="cdf-caption">${axis.caption} →</div>
      </section>
      <div class="cdf-key" role="group" aria-label="戦略別の累積確率と目標達成率">
        <div class="cdf-entry"><span>戦略</span><span>目標以下</span><span>目標以上</span></div>
        ${names.map((name,i)=>`<button class="cdf-entry cdf-series" data-series="${i}">
          <span><i></i>${name}</span><b></b><strong></strong><small></small>
        </button>`).join('')}
      </div>
    </div>`;
    const plot=chart.querySelector('.cdf-plot');
    const input=chart.querySelector('#cdfTarget');
    const status=chart.querySelector('#cdfStatus');
    const rows=[...chart.querySelectorAll('button.cdf-entry')];
    const focusSeries=()=>{
      for (const el of plot.querySelectorAll('.cdf-series')) {
        el.classList.toggle('dimmed',highlighted!==null && Number(el.dataset.series)!==highlighted);
      }
      rows.forEach((row,i)=>row.setAttribute('aria-pressed',String(i===highlighted)));
    };
    rows.forEach((row,i)=>row.onclick=()=>{
      highlighted=highlighted===i?null:i;
      focusSeries();
    });
    focusSeries();
    function update() {
      const value=input.valueAsNumber;
      const valid=input.validity.valid && Number.isSafeInteger(value) && Number.isSafeInteger(value-base);
      const visible=valid && value>=axis.min && value<=axis.max;
      input.setAttribute('aria-invalid',String(!valid));
      status.className=valid?'':'loss';
      status.textContent=valid?`現状維持の利益 ${label(base)}${visible?'':'　目標はグラフの範囲外です'}`:'目標利益を円単位の整数で入力してください。';
      const results=stats.map(s=>valid?WatchSimulation.cumulativeCounts(s.values,value-base):null);
      const cursor=plot.querySelector('.cdf-cursor');
      cursor.hidden=!visible;
      if (visible) cursor.style.left=axis.x(value)+'%';
      plot.querySelectorAll('.cdf-marker').forEach((dot,i)=>{
        dot.hidden=!visible;
        if (!visible) return;
        dot.style.left=cursor.style.left;
        dot.style.bottom=100*results[i].atMost/count+'%';
      });
      rows.forEach((row,i)=>{
        const result=results[i];
        row.querySelector('b').textContent=valid?percent(result.atMost):'—';
        row.querySelector('strong').textContent=valid?percent(result.atLeast):'—';
        row.querySelector('small').textContent=valid?`達成 ${result.atLeast.toLocaleString('ja-JP')}回（同額 ${result.equal.toLocaleString('ja-JP')}回）`:'目標額を確認してください';
      });
      outcome.style.display=valid?'':'none';
      if (!valid) {outcome.replaceChildren();return;}
      const best=Math.max(...results.map(r=>r.atLeast));
      const leaders=names.filter((_,i)=>results[i].atLeast===best);
      const title=leaders.length===names.length?`4案とも目標達成率は${percent(best)}です`:
        `目標達成率が最も高いのは${leaders.join('・')}（${percent(best)}）`;
      outcome.innerHTML=`<div><h2>${title}</h2><p>目標利益 ${label(value)} 以上となった回数を、全${count.toLocaleString('ja-JP')}回の試行で割った値です。</p></div>`;
    }
    input.oninput=()=>{
      update();
      if (input.getAttribute('aria-invalid')==='false') target=input.valueAsNumber;
    };
    chart.querySelector('#cdfReset').onclick=()=>{
      target=null;
      input.value=base;
      update();
    };
    plot.onclick=event=>{
      const bounds=plot.getBoundingClientRect();
      const ratio=Math.max(0,Math.min(1,(event.clientX-bounds.left)/bounds.width));
      target=Math.round(axis.min+ratio*(axis.max-axis.min));
      input.value=target;
      update();
    };
    update();
  }
  return {render};
})();
