// One account, end-of-day opening balance. Never post or clear journal rows here.
window.BKCash=(()=>{
  const date=d=>typeof d==="string"&&/^\d{4}-\d\d-\d\d$/.test(d)&&d>="1900-01-01"&&d<"9999-01-01"&&
    Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
  const shift=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
  const today=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const integer=Number.isSafeInteger;
  const movement=(e,a)=>(e.dr===a?e.amount:0)-(e.cr===a?e.amount:0);
  function accounts(ctx,day){
    return BK.accountsOf(ctx.settings,+day.slice(0,4)).filter(a=>a.type==="asset"&&
      (["普通預金","現金"].includes(a.name)||!BK.ACCOUNTS.some(x=>x.name===a.name))).map(a=>a.name);
  }
  function balance(ctx,account,day,manual) {
    if(integer(manual))return {start:manual,basis:"基準日の手入力残高"};
    const known=ctx.all.filter(e=>e.date<=day&&e.status==="ok");
    const keys=ctx.reconciled().filter(k=>BK.lastDay(k)<=day).sort().reverse();
    for(const key of keys){
      const row=ctx.reconcile(key).find(r=>r.name===account);
      if(row?.actual==null)continue;
      const match=row.matching;
      const checked=!row.pending&&row.diff===0&&(!match||![match.statement_only,match.book_only,match.date_diff].some(a=>a.length));
      const start=known.filter(e=>e.date>BK.lastDay(key)).reduce((n,e)=>n+movement(e,account),row.actual);
      return {start,basis:key+(checked?" 照合済み":" 未照合・暫定")+"の明細残高＋以降の承認済み入出金"};
    }
    const opening=ctx.settings.opening||{};
    const year=Object.keys(opening).filter(y=>y<=day.slice(0,4)&&integer(opening[y]?.[account])).sort().at(-1);
    if(year)return {start:known.filter(e=>e.date.slice(0,4)>=year).reduce((n,e)=>n+movement(e,account),opening[year][account]),
      basis:year+"年期首＋承認済み入出金（未照合・暫定）"};
    return {start:null,basis:"基準日の終了時点の残高を入力してください。"};
  }
  function forecast(ctx,plan) {
    const {account,day,minimum=0,manual=null,items=[],links=[]}=plan;
    if(!date(day)||!accounts(ctx,day).includes(account)||!integer(minimum)||minimum<0||
      !(manual===null||integer(manual))||!Array.isArray(items)||!Array.isArray(links))
      throw Error("口座・基準日・残高を確認してください。");
    const {start,basis}=balance(ctx,account,day,manual),end=shift(day,90),notes=[],events=[],options=[],plans=[];
    const actual=ctx.all.filter(e=>e.status==="ok"&&BKGuard.active(e)&&movement(e,account)&&e.date<=end)
      .map(e=>({id:e.id,date:e.date,label:e.partner||e.memo||e.id,amount:movement(e,account)}));
    if(ctx.all.some(e=>e.status==="pending"&&e.date<=end&&movement(e,account)))notes.push("承認待ちの入出金は含めていません。");
    for(const e of actual)if(e.date>day)events.push({...e,kind:"承認済み"});
    const add=(id,label,d,amount,kind,canLink=true)=>{
      if(!integer(amount)||!amount||!date(d))throw Error("予定の金額・日付を確認してください。");
      if(d>end)return;
      const ref=id+"@"+d;
      if(plans.some(p=>p.ref===ref))throw Error("予定が重複しています。");
      plans.push({ref,label,date:d,amount,kind,canLink});
    };
    for(const x of items){
      if(!date(x.date)||!x.label||!integer(x.amount)||!x.amount||x.until&&(!date(x.until)||x.until<x.date))
        throw Error("定期予定を確認してください。");
      if(!x.monthly)add(x.id,x.label,x.date,x.amount,"予定");
      else {
        const c={first:x.date,cycle:"monthly",end:x.until};
        for(let d=BKSubscriptions.next(c,shift(day,1));d&&d<=end;d=BKSubscriptions.next(c,shift(d,1)))
          add(x.id,x.label,d,x.amount,"毎月");
      }
    }
    // available already deducts payments posted for a later date, which are included above.
    for(const [name,s] of ctx.settle(end.slice(0,7))){
      if(!["売掛金","未払金","買掛金"].includes(name))continue;
      if(s.invalid.length||s.mismatch){notes.push(name+"の消込を見直してください。予測から除外しました。");continue;}
      if(s.payments.some(p=>p.date<=end&&p.available))notes.push(name+"に未割当の決済があります。二重計上を避けるため消込を確認してください。");
      for(const e of s.origins){
        if(!e.available||e.date>end)continue;
        const key=name+":"+e.id,label=name+"　"+(e.partner||e.id)+"（"+e.id+"）";
        if(e.fx){notes.push(label+" は外貨のため対象外です。");continue;}
        const amount=(name==="売掛金"?1:-1)*e.available;
        const d=plan.dates?.[key];
        options.push({key,label,amount,date:d||"",earliest:e.date});
        if(!d||d<e.date)notes.push(label+" の決済日・口座が未指定です。");
        else add(key,label,d,amount,"消込残",false);
      }
    }
    if(!BKSubscriptions.valid(ctx.subscriptions))notes.push("契約台帳を読み込めません。");
    else for(const c of ctx.subscriptions?.items||[]){
      const key="sub:"+c.id;
      if(c.currency!=="JPY"){notes.push(c.name+" は外貨のため対象外です。");continue;}
      const mode=plan.routes?.[key]||"";
      const first=BKSubscriptions.next(c,shift(day,1));
      if(!first||first>end)continue;
      options.push({key,label:c.name,mode,first,amount:-Number(c.amount)});
      if(!mode)notes.push(c.name+" の支払方法が未指定です。");
      if(mode!=="direct")continue;
      for(let d=first;d&&d<=end;d=BKSubscriptions.next(c,shift(d,1)))
        add(key,c.name,d,-Number(c.amount),"契約");
    }
    const taxYears=new Set([+day.slice(0,4)-1,+day.slice(0,4),...Object.keys(plan.taxes||{}).map(Number)]);
    for(const year of taxYears){
      const selected=plan.taxes?.[year], filing=ctx.filing(year);
      if(filing.error){notes.push(filing.error);continue;}
      const due=filing.latest?.outstanding;
      if(!selected){
        if(due)notes.push(year+"年分の申告記録に納付・還付残額があります。予定日を指定してください。");
        continue;
      }
      let amount;
      if(selected.source==="filing"){
        if(due!==selected.net&&links.some(l=>l.ref==="tax:"+year+"@"+selected.date)){
          notes.push(year+"年分の申告残額が変わりました。実績との対応を解除するまで予定を除外します。");continue;
        }
        amount=due;
      }
      else if(due!=null){
        notes.push(year+"年分は申告記録を優先します。税金の予定を選び直してください。");continue;
      }else if(selected.source==="estimate"){
        const r=ctx.estimate(year),c=r.cases.find(x=>x.offset===selected.offset);
        if(!c||r.blocked||c.net!==selected.net||selected.version!==r.version){
          notes.push(year+"年分の試算が変わったため除外しました。再選択してください。");continue;
        }
        amount=c.net;
      }else if(selected.source==="manual")amount=selected.net;
      if(amount==null){notes.push(year+"年分の納付記録を確認してください。");continue;}
      if(amount)add("tax:"+year,year+"年分 "+(amount>0?"納付":"還付"),selected.date,-amount,"税金");
    }
    if(!Object.keys(plan.taxes||{}).length)notes.push("税金の予定は未設定です。");
    const used=new Set();
    for(const p of plans){
      let left=p.amount;
      for(const link of links.filter(x=>x.ref===p.ref)){
        const e=actual.find(x=>x.id===link.id);
        if(!p.canLink||!e||used.has(link.id)||Math.sign(e.amount)!==Math.sign(left)||Math.abs(e.amount)>Math.abs(left))
          throw Error("実績との対応が変わりました。対応を解除して確認してください。");
        used.add(e.id);
        left-=e.amount;
      }
      p.left=left;
      if(!left)continue;
      if(p.date<=day){notes.push(p.label+" は基準日以前の未確認予定です。");continue;}
      events.push({...p,amount:left});
    }
    for(const p of plans){
      if(p.left&&p.date>day&&actual.some(e=>!used.has(e.id)&&e.date===p.date&&e.amount===p.left))
        notes.push(p.label+" と同日同額の入出金を両方含みます。同じ取引なら「"+(p.canLink?"実績と対応":"消込")+"」で確認してください。");
    }
    const days=[];
    if(start!==null){
      let value=start;
      for(let i=1;i<=90;i++){
        const d=shift(day,i),lines=events.filter(e=>e.date===d);
        for(const e of lines)value+=e.amount;
        if(!integer(value))throw Error("残高が計算範囲を超えています。");
        days.push({date:d,value,lines});
      }
    }
    const low=days.reduce((a,r)=>!a||r.value<a.value?r:a,null),short=days.find(r=>r.value<minimum);
    return {day,end,start,basis,minimum,days,low,short,after30:days[29]?.value,after90:days[89]?.value,
      notes:[...new Set(notes)],actual:actual.filter(e=>!used.has(e.id)),plans,options};
  }
  return {forecast,accounts,today,shift,date};
})();
