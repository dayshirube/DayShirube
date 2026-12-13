// Model the operating break-even point at a constant sales mix and unit price.
// Keep the base month's totals intact to avoid rounding a fractional per-seat cost.
const BreakEven = (() => {
  const trials=new Map();
  function inputs(row,users) {
    return {sales:row.sales,users,variable:row.sales-row.contribution,fixed:row.fixed+row.depreciation,count:users};
  }
  function analyze({sales,users,variable,fixed,count}) {
    const contribution=sales-variable;
    const revenue=sales*count/users;
    const profit=(contribution*count-fixed*users)/users;
    const feasible=contribution>0 && sales>0;
    const threshold=feasible?fixed*sales/contribution:null;
    const required=feasible?Math.ceil(fixed*users/contribution):null;
    const profitable=feasible?Math.floor(fixed*users/contribution)+1:null;
    const margin=feasible?revenue-threshold:null;
    const safety=feasible && revenue>0 ? 100*margin/revenue:null;
    return {revenue,profit,threshold,required,profitable,margin,safety,
      ratio:sales>0?100*contribution/sales:null};
  }

  const yenValue=n=>n==null?'—':money(Math.round(n)||0);
  const percent=n=>n==null?'—':Math.abs(n)>0 && Math.abs(n)<.05?
    (n<0?'−':'')+'0.05%未満':n.toLocaleString('ja-JP',{minimumFractionDigits:1,maximumFractionDigits:1})+'%';
  const people=n=>n==null?'—':n.toLocaleString('ja-JP')+'人';
  const tone=n=>n==null||n===0?'':n>0?'positive':'shortfall';
  const tile=(label,v,note,cls='')=>`<div class="card"><span>${label}</span><strong class="${cls}">${v}</strong><small>${note}</small></div>`;

  function summary(t,r) {
    const gap=r.required==null?'黒字化できません':t.count===r.required?'あと1人減ると赤字':t.count>r.required?
      '人数の余裕 '+people(t.count-r.required):'赤字解消まであと'+people(r.required-t.count);
    return tile('損益分岐点売上高',yenValue(r.threshold),'試算売上 '+yenValue(r.revenue))+
      tile('経営安全率',percent(r.safety),r.safety==null?'算出対象外':r.safety<0?'売上の不足率':r.safety===0?'収支均衡':'赤字になるまでの売上余力',tone(r.safety))+
      tile(r.margin<0?'不足売上高':'余裕売上高',yenValue(r.margin==null?null:Math.abs(r.margin)),
        r.threshold==null?'限界利益率が0%以下':'損益分岐点との差',tone(r.margin))+
      tile('赤字にならない最少人数',people(r.required),gap);
  }

  function chart(t,r,limit) {
    const price=t.sales/t.users,cost=t.variable/t.users;
    const peak=Math.max(limit*price,t.fixed+limit*cost);
    const unit=10**Math.floor(Math.log10(peak/4));
    const step=Math.ceil(peak/4/unit)*unit, max=step*4;
    const x=v=>100*v/limit, y=v=>100-100*v/max;
    const cross=r.threshold!=null && r.threshold<=limit*price;
    const cx=cross?x(r.threshold/price):100, cy=cross?y(r.threshold):y(limit*price);
    const endCost=y(t.fixed+limit*cost);
    const split=cross?cx+','+cy:'100,'+endCost;
    const marker=(a,b,cls)=>`<i class="${cls}" style="left:${a}%;top:${b}%"></i>`;
    const caption=cross?`交点は月商 ${yenValue(r.threshold)}。有料ユーザー${people(r.profitable)}から黒字です。`:
      r.threshold!=null?'損益分岐点がグラフの表示範囲を超えています。':'1人あたりの限界利益が0円以下のため、人数を増やしても固定費を回収できません。';
    return `<div class="mg-row"><h2>売上と総費用</h2><div class="be-key"><i></i>売上高<i></i>総費用</div></div>
      <div class="be-plot" role="img" aria-label="${caption} 試算人数 ${people(t.count)}、営業利益 ${yenValue(r.profit)}">
        ${[0,1,2,3,4].map(k=>`<div class="fin-gridline" style="bottom:${25*k}%"><span>${step*k/10000}万</span></div>
          <span class="be-x" style="left:${25*k}%">${limit*k/4}人</span>`).join('')}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <polygon points="0,100 0,${y(t.fixed)} ${split} ${cx},${cy}" fill="var(--rust)" opacity=".10" stroke="none"/>
          ${cross?`<polygon points="${split} 100,${y(price*limit)} 100,${endCost}" fill="var(--green)" opacity=".13" stroke="none"/>
            <path d="M${cx} ${cy}V100" stroke="var(--sub)" stroke-dasharray="4 4"/>`:''}
          <path d="M0 ${y(t.fixed)}L100 ${endCost}" stroke="var(--rust)"/>
          <path d="M0 100L100 ${y(limit*price)}" stroke="var(--blue)"/>
          <path d="M${x(t.count)} ${y(r.revenue)}V${y(r.revenue-r.profit)}" stroke-width="4" stroke="${r.profit>=0?'var(--green)':'var(--rust)'}"/>
        </svg>
        ${marker(x(t.count),y(r.revenue),'be-revenue')}${marker(x(t.count),y(r.revenue-r.profit),'be-cost')}
        ${cross?marker(cx,cy,'be-cross'):''}
      </div><p class="fin-caption">${caption}</p>`;
  }

  function history(rows,users,index) {
    const values=rows.map((row,i)=>analyze(inputs(row,users[i])));
    const scale=Math.max(1,...values.map(v=>Math.abs(v.safety||0)));
    return values.map((v,i)=>`<button data-fin-month="${i}" aria-pressed="${index===i}">
      <b>${i+6}月</b><span>${yenValue(v.threshold)}</span>
      <i><i style="width:${100*Math.abs(v.safety||0)/scale}%" class="${tone(v.safety)}"></i></i>
      <strong class="${tone(v.safety)}">${percent(v.safety)}</strong></button>`).join('');
  }

  function help() {
    show('損益分岐点の計算方法',`<h3>売上と費用の前提</h3>
      <p>月額単価は選択月の売上高を有料人数で割った金額です。利用原価・施策費をすべて人数に比例する変動費、共通固定費と減価償却費を固定費と仮定しています。</p>
      <h3>損益分岐点売上高</h3><p>固定費 ÷ 限界利益率。限界利益率は（売上高 − 変動費）÷ 売上高です。固定費が正で限界利益率が0%以下の場合、分岐点はありません。</p>
      <h3>経営安全率（安全余裕率）</h3><p>（売上高 − 損益分岐点売上高）÷ 売上高 × 100。マイナスは試算売上に対する不足の割合です。売上0円のときは算出しません。資金繰りの安全性は別途確認してください。</p>
      <h3>人数と端数</h3><p>赤字にならない最少人数は固定費を1人あたりの限界利益で割り、端数を切り上げます。黒字には営業利益が正になる人数が必要です。金額の表示は円単位で四捨五入し、判定には丸める前の値を使います。</p>`);
  }

  function render(rows,users,index) {
    const original=inputs(rows[index],users[index]);
    const t=trials.get(index)||{...original};
    trials.set(index,t);
    const limit=Math.ceil(t.users*1.3/100)*100;
    byId('breakEven').innerHTML=`
      <div id="beSummary" class="fin-tiles"></div>
      <div class="fin-layout">
        <section id="beChart" class="card"></section>
        <section class="card be-trial">
          <div class="mg-row"><h2>有料人数を変えて試す</h2><button class="mg-link" id="beReset">実績に戻す</button></div>
          <label for="beCount">${index+6}月の実績 ${people(t.users)}<output id="beUsers" for="beCount"></output></label>
          <input type="range" min="0" max="${limit}" value="${t.count}" id="beCount">
          <div class="be-presets">${[10,20,30].map(n=>`<button class="btn" data-drop="${n}">−${n}%</button>`).join('')}<button class="btn" id="beMin">最少人数</button></div>
          <div class="be-result" aria-live="polite" id="beResult"></div>
        </section>
      </div>
      <div class="fin-layout fin-even">
        <section class="card"><div class="mg-row"><h2>試算の前提</h2><button class="btn" id="beEdit">費用を変更</button></div>
          <div id="beCosts"></div>
          <p class="mg-note">利用原価・施策費は人数に比例し、共通固定費と減価償却費は一定と仮定します。</p>
        </section>
        <section class="card be-history">
          <div class="mg-row"><h2>月別の経営安全率</h2><small>実績ベース ・ 月を選択</small></div>
          <div><span>月</span><span>分岐点売上高</span><span>経営安全率</span></div>
          ${history(rows,users,index)}
        </section>
      </div>`;
    const slider=byId('beCount');
    function update() {
      const r=analyze(t);
      byId('beSummary').innerHTML=summary(t,r);
      byId('beChart').innerHTML=chart(t,r,limit);
      slider.value=t.count;
      byId('beUsers').textContent=people(t.count);
      byId('beMin').disabled=r.required==null||r.required>limit;
      byId('beMin').onclick=()=>{t.count=r.required;update();};
      const state=r.profit<0?'赤字':r.profit>0?'黒字':'収支均衡';
      byId('beResult').innerHTML=`<div class="mg-row"><b>営業利益</b><strong class="${tone(r.profit)}">${yenValue(r.profit)}</strong></div>
        <span>${state}　／　売上 ${yenValue(r.revenue)} ・ 総費用 ${yenValue(r.revenue-r.profit)}</span>`;
      const entry=(label,value)=>`<div class="fin-line"><span>${label}</span><b>${value}</b></div>`;
      byId('beCosts').innerHTML=entry('1人あたりの月額',yenValue(t.sales/t.users))+
        entry('変動費（実績の'+people(t.users)+'の場合）',yenValue(t.variable))+
        entry('限界利益率',percent(r.ratio))+entry('月間固定費（減価償却費込み）',yenValue(t.fixed));
    }
    slider.oninput=()=>{t.count=slider.valueAsNumber;update();};
    byId('beReset').onclick=()=>{Object.assign(t,original);update();};
    byId('breakEven').querySelectorAll('[data-drop]').forEach(b=>b.onclick=()=>{
      t.count=Math.round(t.users*(100-Number(b.dataset.drop))/100);
      update();
    });
    byId('beEdit').onclick=()=>DSUI.dialog({title:'費用の仮定を変更',ok:'再計算',values:t,
      body:`${index+6}月の試算だけに適用します。変動費は入力額を実績人数で割り、試算人数に応じて増減します。`,
      fields:[{name:'variable',label:'実績の'+people(t.users)+'に対する変動費（円）',min:0},
        {name:'fixed',label:'月間固定費（減価償却費込み・円）',min:1}]
        .map(f=>({...f,type:'number',max:10000000,step:1,required:true})),
      onSave:values=>{Object.assign(t,values);update();}});
    update();
  }
  return {render,help,inputs,analyze};
})();
if (typeof module!=='undefined') module.exports=BreakEven;
