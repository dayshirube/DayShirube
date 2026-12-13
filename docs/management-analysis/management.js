// Management overview and 90-day reviews share the existing strategy and projection model.
const Management = (() => {
  const ids = ['demo','integration','trial','sharing'];
  const embedded = !!window.DayShirube;
  let saved = null, unavailable = false, metric = 1, month = 5;
  const metrics = ['売上','利益','有料ユーザー','新規契約'];
  // June through November. The last closing balance is the starting point for projections.
  const actual = [
    [535040, 392000, 418, 26], [564480, 423000, 441, 35],
    [574720, 411000, 449, 24], [604160, 463000, 472, 38],
    [620800, 475000, 485, 27], [640000, 500000, 500, 30]
  ];
  const targets = [420,440,460,480,500,520].map(n=>[n*1280,n*1000,n,35]);
  const fmt = (n,i)=>n.toLocaleString('ja-JP')+(i<2?'円':'人');
  const delta = (n,i)=>(n>0?'+':'')+fmt(n,i);
  const tone = n=>n<0?'shortfall':'positive';
  const nav = (url,label)=>`<a class="mg-link" href="#${url}">${label} ${icon('right')}</a>`;
  const planAt = i=>saved?.plans?.[ids[i]];
  const storeNote = ()=>unavailable?'記録を読み込めません。画面を開き直してください。':
    embedded?'検証記録はこのパック内に保存します。':'モックの記録は再読み込みで消えます。';

  async function init() {
    if (embedded) {
      await DSUI.theme();
      const sync = ()=>{
        const probe = document.createElement('span');
        probe.style.color='var(--page)';
        document.body.append(probe);
        const rgb=getComputedStyle(probe).color.match(/\d+/g).map(Number);
        probe.remove();
        document.documentElement.classList.toggle('night',rgb[1]<128);
      };
      sync();
      new MutationObserver(sync).observe(document.documentElement,{attributes:true,attributeFilter:['style']});
      try {
        const data=await DayShirube.call('store.get');
        if (data!=null && (data.v!==1 || (Object.hasOwn(data,'months') && !Business.valid(data.months)) || !data.plans || Array.isArray(data.plans) || typeof data.plans!=='object' || Object.values(data.plans).some(p=>
          !Array.isArray(p?.profit) || p.profit.length!==3 || !p.profit.every(Number.isSafeInteger) ||
          !Array.isArray(p.reviews) || p.reviews.length>3 || p.reviews.some(r=>r!=null && !Number.isSafeInteger(r.actual))))) throw Error();
        saved=data;
        const last=ids.indexOf(saved?.selected);
        if (last>=0) selectProposal(last);
      } catch { unavailable=true; }
    } else {
      const media=matchMedia('(prefers-color-scheme: dark)');
      const sync=()=>document.documentElement.classList.toggle('night',media.matches);
      sync();
      media.addEventListener('change',sync);
    }
  }

  function trend() {
    const values=actual.map(row=>row[metric]), goals=targets.map(row=>row[metric]);
    const unit=metric<2?10000:1;
    const step=metric<2?50000:metric===2?30:5;
    const min=Math.floor(Math.min(...values,...goals)/step)*step;
    const tick=Math.ceil((Math.max(...values,...goals)-min)/(4*step))*step;
    const y=v=>100-(v-min)/(tick*4)*100;
    const points=list=>list.map((v,i)=>`${i*20},${y(v)}`).join(' ');
    const now=values[month], gap=now-goals[month];
    return `<div class="mg-row"><h2>${metrics[metric]}の推移</h2><div class="mg-key"><i></i>実績<i></i>計画</div></div>
      <div class="mg-plot">
        ${Array.from({length:5},(_,i)=>`<div style="bottom:${i*25}%"><span>${(min+i*tick)/unit}${metric<2?'万':'人'}</span></div>`).join('')}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="wash" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".21"/><stop offset="1" stop-color="currentColor" stop-opacity=".01"/></linearGradient></defs>
          <polygon points="0,100 ${points(values)} 100,100" fill="url(#wash)" stroke="none"/>
          <polyline points="${points(goals)}" vector-effect="non-scaling-stroke" stroke="var(--sub)" stroke-dasharray="5 5"/>
          <polyline points="${points(values)}" vector-effect="non-scaling-stroke" stroke-width="3"/>
        </svg>
        ${values.map((v,i)=>`<button style="left:${20*i}%;--y:${y(v)}%" data-month="${i}" aria-pressed="${i===month}" aria-label="${6+i}月 実績${fmt(v,metric)} 計画${fmt(goals[i],metric)}"><span>${6+i}月</span></button>`).join('')}
      </div>
      <div class="mg-readout" aria-live="polite"><b>${month+6}月</b><span>実績 <b>${fmt(now,metric)}</b></span><span>計画 ${fmt(goals[month],metric)}</span><strong class="${tone(gap)}">計画差 ${delta(gap,metric)}</strong></div>`;
  }

  function overview() {
    const current=actual.at(-1), i=proposalIndex, model=modelValues[i], p=proposals[i];
    const forecast=simulate(model,baseline());
    const reviews=planAt(i)?.reviews||[];
    const next=p.steps.findIndex((_,k)=>!reviews[k]);
    byId('overview').innerHTML=`
      <div class="mg-row title"><div><small>ハコノート　／　2026年</small><h1>11月の経営状況</h1></div>
        <div class="mg-row">${nav('finance','利益と資金を見る')}<button class="btn" data-summary>${icon('book')} 数値の前提</button></div></div>
      <div class="mg-kpis">${metrics.map((name,k)=>{
        const diff=current[k]-actual.at(-2)[k];
        return `<button class="card" data-kpi="${k}" aria-pressed="${metric===k}">
          <span>${name} ${icon(['yen','trend','users','up'][k])}</span><strong>${fmt(current[k],k)}</strong>
          <small>前月比 <b class="${tone(diff)}">${delta(diff,k)}</b></small></button>`;
      }).join('')}</div>
      <div class="mg-grid">
        <section class="card" id="mgTrend">${trend()}</section>
        <section class="card mg-decision">
          <div class="mg-row"><h2>${icon('target')} 検討中の戦略</h2>${nav('swot','戦略を選ぶ')}</div>
          <h3>${p.title}</h3><p>${p.premise}</p>
          <div class="mg-estimate"><small>現状維持との利益差 ・ ${months}か月累計</small>
          <strong class="${tone(forecast.change)}">${signed(forecast.change)}</strong>
          <small>個別試算の仮定　／　費用回収 ${forecast.recovery}</small></div>
          <div class="mg-row">${nav('impact-compare','4案を比較')}<a class="mg-primary" href="#impact-cdf">目標達成率を見る ${icon('arrow')}</a></div>
        </section>
        <section class="card"><div class="mg-row"><h2>市場の動き</h2>${nav('timeline','時系列を見る')}</div>
          ${changes.map(c=>`<button class="mg-event" data-open="event${historyItems.indexOf(c)}"><small>${c.date.slice(5).replace('-','/')}</small>${brand(c.company)}<span>${c.title}</span>${icon('right')}</button>`).join('')}
        </section>
        <section class="card"><div class="mg-row"><h2>90日計画</h2>${nav('execution','実行・検証')}</div>
          <div class="mg-row mg-status"><b>${model.label}</b><small>${planAt(i)?reviews.filter(Boolean).length+' / 3 件を記録':'開始前'}</small></div>
          <p>${next<0?'3か月分の実績を記録しました。継続条件を確認しましょう。':p.steps[next]}</p>
        </section>
      </div>
      <p class="mg-note">実績は架空の月次データです。利益は売上から利用原価と施策費を引いた額で、共通固定費・税金を含みません。</p>`;
    byId('overview').onclick=e=>{
      const k=e.target.closest('[data-kpi]'), m=e.target.closest('[data-month]');
      if (k || m) {
        if (k) metric=Number(k.dataset.kpi);
        if (m) month=Number(m.dataset.month);
        byId('overview').querySelectorAll('[data-kpi]').forEach((b,j)=>b.setAttribute('aria-pressed',j===metric));
        byId('mgTrend').innerHTML=trend();
        if (m) byId('mgTrend').querySelector('[aria-pressed=true]').focus({preventScroll:true});
      }
      if (e.target.closest('[data-summary]')) show('数値の前提',
        '<p>実績と計画は6〜11月の架空の月次集計です。有料ユーザーは月末人数、新規契約はその月に有料になった人数です。11月の売上64万円から利用原価14万円を引いた利益は50万円で、計画52万円を2万円下回りました。</p><p>試算の初期値は11月末の500人、月額1,280円、月間原価280円、新規30人、解約率3%です。試算の条件を変えても過去の実績は変わりません。市場の情報は12月13日までの例です。</p>');
    };
  }

  async function persist(value) {
    if (unavailable) throw Error('読み込めない記録があるため保存できません。');
    if (embedded) {
      try { await DayShirube.call('store.set',{value,expected:saved}); }
      catch { throw Error('保存できませんでした。別の更新がないか画面を開き直して確認してください。'); }
    }
    saved=value;
  }

  async function save(i,plan) {
    await persist({...saved,v:1,selected:ids[i],plans:{...saved?.plans,[ids[i]]:plan}});
    execution();
  }

  function edit(i,k) {
    const plan=planAt(i);
    const update=review=>{
      const reviews=plan.reviews.slice();
      reviews[k]=review;
      return save(i,{...plan,reviews});
    };
    DSUI.dialog({title:`${modelValues[i].label} ・ ${k+1}か月目`,ok:'記録する',
      body:`開始からの累計利益を入力してください。計画は${money(plan.profit[k])}です。`,
      fields:[{name:'actual',type:'number',required:true,step:1,min:-1e12,max:1e12,label:'累計利益（円）'},
        {name:'note',type:'textarea',label:'検証結果と次の判断',maxlength:500,placeholder:'例　契約率の差は0.5ポイント。次月も検証を続ける。'}],
      values:plan.reviews[k]||{},onSave:update,
      more:plan.reviews[k]?{label:'削除',danger:true,confirm:'この月の検証記録を削除しますか？'}:null,
      onMore:()=>update(null)});
  }

  function execution() {
    const i=proposalIndex, p=proposals[i], plan=planAt(i);
    const profit=plan?.profit||simulate(modelValues[i],baseline()).forecast.slice(0,3).map(row=>row.profit);
    const reviews=plan?.reviews||[];
    const last=reviews.findLastIndex(Boolean);
    byId('execution').innerHTML=`
      <div class="mg-row title"><div><small>90日計画　／　${p.owner}</small><h1>${p.title}</h1></div>${nav('impact','試算の条件を見る')}</div>
      <div id="mgPlans"></div>
      <div class="mg-grid">
        <section class="card">
          <div class="mg-row"><h2>月ごとの検証</h2><small>${plan?reviews.filter(Boolean).length+' / 3 件を記録':'開始前'}</small></div>
          ${p.steps.map((step,k)=>{
            const r=reviews[k],gap=r?r.actual-profit[k]:null;
            return `<article class="mg-step">
              <div class="mg-row"><b>${k+1}か月目</b>${plan?`<button class="mg-link" data-review="${k}">${r?'記録を編集':'実績を記録'} ${icon('right')}</button>`:''}</div>
              <p>${step}</p><div class="mg-row mg-status"><span>計画 ${money(profit[k])}</span>
              <span>実績 ${r?money(r.actual):'未記録'}</span>${r?`<b class="${tone(gap)}">差額 ${signed(gap)}</b>`:''}</div>
              ${r?.note?`<p class="mg-memo">${DSUI.esc(r.note)}</p>`:''}
            </article>`;
          }).join('')}
          <small>利益は開始から各月末までの累計です。未記録の月は集計に含めません。</small>
        </section>
        <div>
          <section class="card">
            <h2>${last<0?'3か月の計画利益':(last+1)+'か月目の計画差'}</h2>
            <strong class="mg-big">${last<0?money(profit[2]):signed(reviews[last].actual-profit[last])}</strong>
            <p>${plan?'開始時点の試算を基準にしています。試算条件を変えてもこの計画は変わりません。':'開始すると現在の個別試算を3か月分固定し、毎月の実績と比べられます。'}</p>
            ${!plan && !unavailable?'<button class="mg-primary" id="mgStart">この計画で検証を始める '+icon('arrow')+'</button>':''}
            <p class="mg-note">${storeNote()}</p>
          </section>
          <section class="card"><div class="mg-row"><h2>判断基準</h2>${nav('swot','戦略を見直す')}</div>
            <p>${p.metric}</p><h3 class="positive">継続する条件</h3><p>${p.go}</p>
            <h3 class="shortfall">見直す条件</h3><p>${p.stop}</p>
          </section>
        </div>
      </div>`;
    DSUI.seg(byId('mgPlans'),{value:i,items:modelValues.map((model,value)=>({value,label:model.label})),
      onChange:index=>{selectProposal(index);execution();byId('mgPlans').querySelector('[aria-pressed=true]').focus({preventScroll:true});}});
    byId('execution').onclick=e=>{
      const btn=e.target.closest('[data-review]');
      if (btn) edit(i,Number(btn.dataset.review));
      if (e.target.closest('#mgStart')) {
        DSUI.dialog({title:'90日計画を開始',body:`${modelValues[i].label}の3か月の累計利益を${money(profit[2])}で固定します。${storeNote()}`,
          ok:'開始する',onSave:()=>save(i,{profit,reviews:[]})});
      }
    };
  }
  function render(page) {
    if (page==='business') {
      if (unavailable) {
        byId('business').textContent='実績を読み込めません。保存を止めました。画面を開き直してください。';
        return;
      }
      return Business.render(saved?.months || {},async months=>{
        await persist({v:1,plans:{},...saved,months});
        render('business');
      });
    }
    if (page==='finance') return Finance.render(actual,month,index=>{month=index;});
    if (page==='overview') return overview();
    execution();
  }
  return {init,render};
})();
