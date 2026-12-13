const Finance = (() => {
  let settings={...CashFlow.defaults}, forecastMonth=0;
  const amount=n=>money(n===0?0:n).replace('-','−');
  const change=n=>(n>0?'+':'')+amount(n);
  const color=n=>n<0?'shortfall':n>0?'positive':'';
  const pct=(n,d)=>d?(100*n/d).toFixed(1)+'%':'—';
  const tile=(name,value,caption,tone='')=>`<div class="card"><span>${name}</span><strong class="${tone}">${value}</strong><small>${caption}</small></div>`;
  const line=(name,value,emphasis=false,tone='')=>`<div class="fin-line${emphasis?' fin-total':''}"><span>${name}</span><b class="${tone}">${value}</b></div>`;
  const monthName=(index,forecast)=>((index+(forecast?11:5))%12+1)+'月';

  function chart(rows,index,comparison) {
    const future=!!comparison;
    const points=rows.map(r=>r.cash);
    const all=future?[...points,...comparison.map(r=>r.cash),settings.reserve]:points;
    const raw=Math.max(1,(Math.max(...all)-Math.min(...all))/4);
    const unit=10**Math.floor(Math.log10(raw));
    const step=Math.ceil(raw/unit)*unit;
    const floor=Math.floor(Math.min(...all)/step)*step;
    const count=Math.max(2,Math.ceil((Math.max(...all)-floor)/step));
    const x=i=>i*100/(rows.length-1);
    const y=v=>100-(v-floor)*100/(step*count);
    const path=data=>data.map((r,i)=>x(i)+','+y(r.cash)).join(' ');
    const tick=v=>Math.abs(v)>=1e8?+(v/1e8).toFixed(2)+'億':Math.abs(v)>=10000?+(v/10000).toFixed(2)+'万':v;
    const selected=rows[index];
    return `<section class="card fin-graph">
      <div class="mg-row"><h2>月末の現金残高</h2>${future?'<div class="fin-key"><i></i>施策実施<i></i>現状維持<i></i>下限</div>':'<small>月を選んで内訳を表示</small>'}</div>
      <div class="fin-plot">
        ${Array.from({length:count+1},(_,j)=>`<div class="fin-gridline" style="bottom:${100*j/count}%"><span>${tick(floor+step*j)}</span></div>`).join('')}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="finWash" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".23"/><stop offset="1" stop-color="currentColor" stop-opacity=".01"/></linearGradient></defs>
          <polygon fill="url(#finWash)" stroke="none" points="0,100 ${path(rows)} 100,100"/>
          ${future?`<path d="M0 ${y(settings.reserve)}h100" stroke="var(--rust)" stroke-dasharray="4 5"/>
            <polyline points="${path(comparison)}" stroke="var(--sub)" stroke-dasharray="6 5"/>`:''}
          <polyline stroke-width="3" points="${path(rows)}"/>
        </svg>
        ${rows.map((r,i)=>`<button data-fin-month="${i}" style="left:${x(i)}%;--pos:${y(r.cash)}%;width:min(${100/rows.length}%,48px)"
          aria-label="${monthName(i,future)} 残高 ${amount(r.cash)}" aria-pressed="${i===index}">
          <span>${monthName(i,future)}</span></button>`).join('')}
      </div>
      <div class="fin-caption"><b>${monthName(index,future)}</b>　月初 ${amount(selected.start)}　→　月末 <b class="${color(selected.cash)}">${amount(selected.cash)}</b></div>
    </section>`;
  }

  function bridge(r,label) {
    const flows=[['営業',r.operating],['投資',r.investing],['財務',r.financing]];
    const max=Math.max(1,...flows.map(([,v])=>Math.abs(v)));
    return `<section class="card fin-bridge"><h2>${label}のキャッシュフロー</h2>
      ${flows.map(([name,v])=>`<div class="fin-flow"><span>${name}</span><div><i class="${color(v)}" style="${v<0?'right':'left'}:50%;width:${50*Math.abs(v)/max}%"></i></div><b class="${color(v)}">${change(v)}</b></div>`).join('')}
      ${line('現金の増減',change(r.net),true,color(r.net))}
      <details><summary>入出金の内訳</summary>
        ${line('売上の入金',amount(r.receipts))}${line('原価・施策費・固定費',amount(r.contribution-r.sales-r.fixed))}
        ${line('設備投資',amount(r.investing))}${line('新規借入',amount(r.loan))}${line('元本返済',amount(-r.repayment))}
      </details></section>`;
  }

  function statements(rows,index) {
    const r=rows[index];
    const flow=r.operating+r.investing;
    const label=monthName(index,false);
    return `<div class="fin-tiles">
      ${tile('売上高',amount(r.sales),'固定費控除前の利益 '+amount(r.contribution))}
      ${tile('営業利益',amount(r.profit),'営業利益率 '+pct(r.profit,r.sales),color(r.profit))}
      ${tile('フリーキャッシュフロー',change(flow),'営業と投資の合計',color(flow))}
      ${tile('月末の現金残高',amount(r.cash),'前月末比 '+change(r.net))}
    </div>
    <div class="fin-layout">${chart(rows,index)}${bridge(r,label)}</div>
    <div class="fin-explain">${icon('trend')}<div><b>営業利益から現金の増減へ</b>
      <p>営業利益 ${amount(r.profit)} に減価償却費 ${amount(r.depreciation)} を足し、売掛金の増加分 ${amount(r.increase)} を引くと、営業による収支は ${change(r.operating)}。投資と財務の収支を加えた現金の増減は <b>${change(r.net)}</b> です。</p></div></div>
    <div class="fin-layout fin-even">
      <section class="card"><h2>損益計算書 <small>${label}単月</small></h2>
        ${line('売上高',amount(r.sales))}${line('利用原価・施策費',amount(r.contribution-r.sales))}
        ${line('経営概況の利益',amount(r.contribution),true)}
        ${line('共通固定費',amount(-r.fixed))}${line('減価償却費',amount(-r.depreciation))}
        ${line('営業利益',amount(r.profit),true)}
      </section>
      <section class="card"><div class="mg-row"><h2>貸借対照表 <small>${label}末</small></h2><small>自己資本比率 ${pct(r.equity,r.assets)}</small></div>
        ${line('現金預金',amount(r.cash))}${line('売掛金',amount(r.receivables))}${line('設備の帳簿価額',amount(r.equipment))}
        ${line('資産合計',amount(r.assets),true)}${line('借入金',amount(r.debt))}${line('純資産',amount(r.equity))}
        ${line('負債・純資産合計',amount(r.debt+r.equity),true)}
      </section>
    </div>`;
  }

  function forecast(last) {
    const base=baseline(), model=modelValues[proposalIndex];
    const rows=CashFlow.forecast(last,simulate(model,base).forecast,settings);
    const comparison=CashFlow.forecast(last,base,settings);
    const {low,lowIndex,below,short,need}=CashFlow.outlook(rows,settings.reserve);
    forecastMonth=Math.min(forecastMonth,rows.length-1);
    const end=rows.at(-1),diff=end.cash-comparison.at(-1).cash;
    const limit=below<0?'全期間で下限以上':monthName(below,true)+'末に初めて下限割れ';
    return `<div class="mg-row fin-controls"><div id="finStrategy"></div><a class="mg-link" href="#impact">試算の条件・期間を変更 ${icon('right')}</a></div>
      <div class="fin-tiles">
        ${tile('予測開始時の現金',amount(last.cash),'2026年11月末')}
        ${tile('最も少ない月末残高',amount(low),monthName(lowIndex,true)+'末',below<0?'':'shortfall')}
        ${tile('下限の維持に必要な額',amount(need),limit,need?'shortfall':'positive')}
        ${tile(months+'か月後の現金',amount(end.cash),'現状比 '+change(diff),end.cash<0?'shortfall':'')}
      </div>
      <div class="fin-layout">${chart(rows,forecastMonth,comparison)}${bridge(rows[forecastMonth],monthName(forecastMonth,true))}</div>
      <section class="card fin-options">
        <div class="mg-row"><h2>資金繰りの前提</h2><div class="mg-row"><button class="mg-link" id="finReset">初期値に戻す</button><button class="btn" id="finEdit">条件を変更</button></div></div>
        <p>毎月の共通固定費 ${amount(settings.fixed)}　／　翌月入金 ${settings.deferred}%　／　初月の設備投資 ${amount(settings.investment)}　／　残高の下限 ${amount(settings.reserve)}</p>
        <p class="${short<0?'':'shortfall'}">${short<0?'月末残高がマイナスになる月はありません。':monthName(short,true)+'末に初めて資金が不足します。マイナスは追加調達前の不足額です。'} ${limit}。月中の資金不足は判定しません。</p>
      </section>
      <section class="card fin-list"><h2>${model.label}の月別資金繰り <small>単位は円<span class="fin-swipe"> ・ 横にスクロール</span></small></h2>
        <div class="fin-scroll" tabindex="0" role="region" aria-label="月別資金繰り">
          <div class="fin-record"><b>月</b><b>月末残高</b><b>現状維持との差</b><b>営業</b><b>投資</b><b>財務</b></div>
          ${rows.map((r,i)=>`<div class="fin-record${forecastMonth===i?' chosen':''}"><b>${monthName(i,true)}</b>
            ${[r.cash,r.cash-comparison[i].cash,r.operating,r.investing,r.financing].map((v,j)=>`<span class="${j===0&&v<settings.reserve?'shortfall':''}">${v.toLocaleString('ja-JP')}</span>`).join('')}</div>`).join('')}
        </div>
      </section>`;
  }

  function render(actual,index,setMonth) {
    const future=location.hash==='#cashflow', margin=location.hash==='#breakeven';
    const root=byId('finance'), rows=CashFlow.history(actual);
    const redraw=()=>render(actual,index,setMonth);
    root.innerHTML=`<div class="title mg-row"><div><small>ハコノート　／　${future?'2026年12月から'+months+'か月':'2026年'+monthName(index,false)}</small>
      <h1>${future?'資金繰りの予測':margin?'損益分岐点と経営安全率':'利益と現金の動き'}</h1></div><button class="btn" id="finHelp">${icon('book')} 計算方法</button></div>
      <div class="mg-row fin-switch"><div><a href="#finance" ${future||margin?'':'aria-current="page"'}>月次決算</a><a href="#breakeven" ${margin?'aria-current="page"':''}>損益分岐点</a><a href="#cashflow" ${future?'aria-current="page"':''}>資金繰り予測</a></div>
      ${future?'<small>個別試算と連動 ・ 4案から選択</small>':'<div id="finPeriod"></div>'}</div>
      ${margin?'<div id="breakEven"></div>':future?forecast(rows.at(-1)):statements(rows,index)}
      <p class="mg-note">架空データの簡易モデルです。税金・利息・配当は含みません。${margin?'損益分岐点の試算は他の画面に反映されず、再読み込みで元に戻ります。':'資金繰りの条件は再読み込みで初期値に戻ります。'}</p>`;
    const select=i=>{
      if (future) forecastMonth=i;
      else {index=i;setMonth(i);}
      redraw();
      root.querySelector('[data-fin-month][aria-pressed=true]')?.focus({preventScroll:true});
    };
    if (margin) {
      BreakEven.render(rows,actual.map(row=>row[2]),index);
      byId('finHelp').onclick=BreakEven.help;
    }
    root.querySelectorAll('[data-fin-month]').forEach(b=>b.onclick=()=>select(Number(b.dataset.finMonth)));
    if (!margin) byId('finHelp').onclick=()=>show('財務分析の計算方法',`
      <h3>営業利益と営業キャッシュフロー</h3><p>経営概況の利益から共通固定費と減価償却費を引いて営業利益を求めます。原価と費用は当月払い。売上のうち翌月入金分を売掛金とし、前月分を当月に全額回収します。設備は翌月から帳簿価額の範囲で月1万円を償却します。</p>
      <h3>月次決算</h3><p>6月初めは現金76万円、売掛金15万円、設備24万円、借入金40万円、純資産75万円。月の共通固定費38万円、翌月入金30%。8月に12万円、11月に16万円の設備投資、9月に15万円の借入を想定します。元本は残高を上限に毎月2万円を返済します。</p>
      <h3>資金繰り予測</h3><p>11月末の残高から、収支試算の累計額を月ごとの差に直して計算します。施策の初期費用は個別試算に含まれます。別途設定する設備投資、入金条件、共通固定費は現状維持と施策に共通です。新たな借入は想定しません。下限の維持に必要な額は、下限から最も低い月末残高を引いた正の差額です。</p>`);
    if (!future) {
      DSUI.pick(byId('finPeriod'),{label:'決算月',right:true,value:index,items:rows.map((r,i)=>({value:i,name:monthName(i,false)})),onChange:select});
      return;
    }
    DSUI.pick(byId('finStrategy'),{label:'戦略',cap:'戦略',value:proposalIndex,items:modelValues.map((m,i)=>({value:i,name:m.label})),
      onChange:i=>{selectProposal(i);redraw();}});
    byId('finReset').onclick=()=>{settings={...CashFlow.defaults};redraw();};
    byId('finEdit').onclick=()=>DSUI.dialog({title:'資金繰りの条件',ok:'再計算',values:settings,
      body:'現状維持と選んだ施策に共通です。変更は再読み込みまで有効です。',
      fields:[['fixed','毎月の共通固定費（円）'],['deferred','翌月に入金される売上の割合（%）'],['investment','初月の追加設備投資（円）'],['reserve','月末残高の下限（円）']]
        .map(([name,label])=>({name,label,type:'number',min:0,max:name==='deferred'?100:1e10,step:1,required:true})),
      onSave:values=>{settings=values;redraw();}});
  }
  return {render};
})();
