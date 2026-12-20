// Read-only projection, shared by the screen and the task recheck.
window.BKSubscriptions = (() => {
  const currencies=["JPY","USD","EUR","GBP"];
  const norm=s=>String(s||"").normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase();
  const today=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const validDate=d=>/^\d{4}-\d\d-\d\d$/.test(d) && d>="1900-01-01" &&
    Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
  const month=d=>Number(d.slice(0,4))*12+Number(d.slice(5,7))-1;
  const pad=n=>String(n).padStart(2,"0");
  function at(anchor,n) {
    const y=Math.floor(n/12), m=n%12+1;
    const last=new Date(Date.UTC(y,m,0)).getUTCDate();
    return y+"-"+pad(m)+"-"+pad(Math.min(last,Number(anchor.slice(8))));
  }
  const step=c=>c.cycle==="yearly"?12:1;
  const paused=(c,d)=>c.pauseFrom && d>=c.pauseFrom && (!c.pauseTo||d<=c.pauseTo);
  // Always use the original day, even after a short month.
  function next(c,from,renew=false) {
    const anchor=renew?c.start:c.first, period=step(c);
    let n=month(anchor)+period*Math.max(renew?1:0,Math.ceil((month(from)-month(anchor))/period));
    if(at(anchor,n)<from)n+=period;
    if(paused(c,at(anchor,n))) {
      if(!c.pauseTo)return "";
      n+=period*Math.ceil((month(c.pauseTo)-n)/period);
      if(at(anchor,n)<=c.pauseTo)n+=period;
    }
    const date=at(anchor,n);
    return n<120000 && (!c.end||date<=c.end)?date:"";
  }
  function units(raw,code) {
    const s=String(raw);
    if(!currencies.includes(code)||!(code==="JPY"?/^\d{1,12}$/:/^\d{1,10}(\.\d{1,2})?$/).test(s))return 0;
    const [a,b=""]=s.split(".");
    return code==="JPY"?Number(a):Number(a)*100+Number(b.padEnd(2,"0"));
  }
  const money=(n,code)=>code==="JPY"?n.toLocaleString("ja-JP")+"円":(n/100).toFixed(2)+" "+code;
  function validate(c) {
    if(!c||typeof c.id!=="string"||!/^[-\w]{1,64}$/.test(c.id))return "契約番号が不正です。";
    if(![c.name,c.partner].every(s=>typeof s==="string" && norm(s) && s.length<=100)||
      (c.keyword!=null && (typeof c.keyword!=="string"||c.keyword.length>100)))return "契約名・取引先を入力してください。各欄は100文字までです。";
    if(!["monthly","yearly"].includes(c.cycle)||!units(c.amount,c.currency))return "正の契約額を入力してください。円は整数、外貨は小数第2位までです。";
    if(!validDate(c.start)||!validDate(c.first)||[c.end,c.pauseFrom,c.pauseTo].some(d=>d&&!validDate(d)))return "利用開始日と初回支払日、各日付を確認してください。";
    if(c.end&&(c.end<c.start||c.end<c.first))return "終了日を利用開始日・初回支払日以降にしてください。";
    if((c.pauseTo&&(!c.pauseFrom||c.pauseTo<c.pauseFrom))||(c.pauseFrom&&c.end&&c.pauseFrom>c.end))return "休止期間を確認してください。";
    if(c.checked!=null&&(!Array.isArray(c.checked)||c.checked.some(m=>!/^\d{4}-(0[1-9]|1[012])$/.test(m))))return "明細の確認月が不正です。";
    return "";
  }
  function valid(record) {
    return record==null || (record.v===1 && Array.isArray(record.items) && record.items.every(c=>!validate(c))
      && new Set(record.items.map(c=>c.id)).size===record.items.length);
  }

  // When service dates are available, never match an annual bill to a monthly plan.
  function serviceCycle(e) {
    if(!validDate(e.service_from)||!validDate(e.service_to))return "";
    const days=1+(Date.parse(e.service_to)-Date.parse(e.service_from))/86400000;
    if(days>=365&&days<=366)return "yearly";
    if(days>=28&&days<=31)return "monthly";
    return days+"d";
  }
  function bills(all,settings,ym) {
    const charts=new Map(), cash=new Map(), list=[];
    for(const e of all) {
      if(!BKGuard.active(e)||!["pending","ok"].includes(e.status)||!norm(e.partner)||e.voucher)continue;
      const date=e.paid_date||e.date, y=Number(date.slice(0,4));
      if(date.slice(0,4)>ym.slice(0,4)||month(date)<month(ym)-12)continue;
      if(!charts.has(y))charts.set(y,new Set(BK.accountsOf(settings,y).filter(a=>a.type==="expense").map(a=>a.name)));
      const expense=charts.get(y).has(e.dr);
      if(e.source==="accrual") {
        if(!e.cash_id||!["前払金","未払金"].includes(e.dr))continue;
      } else if((!expense&&e.dr!=="前払金")||e.cr==="前払金")continue;
      const code=e.fx?e.fx.currency:"JPY", value=units(e.fx?e.fx.original:e.allocation?.original??e.amount,code);
      if(!value)continue;
      const b={date,ym:date.slice(0,7),id:e.id,partner:norm(e.partner),code,value,e,expense,pending:e.status==="pending"};
      if(e.source==="accrual") {
        const prior=cash.get(e.cash_id);
        if(prior) {
          prior.value+=value;
          prior.id+=" / "+e.id;
          prior.pending ||= b.pending;
          continue;
        }
        b.expense=false;
        cash.set(e.cash_id,b);
      }
      list.push(b);
    }
    return list.sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
  }
  const describe=b=>[b.date,b.e.dr,money(b.value,b.code),"（"+b.id+"）"].join(" ");
  function report({ym,settings,all,subscriptions,now=today()}) {
    const alerts=[],notes=[],year=ym.slice(0,4),first=ym+"-01",base=now.startsWith(ym)?now:first;
    if(!valid(subscriptions))notes.push("契約台帳が読めません。サブスクの照合を中止しました。");
    const contracts=notes.length?[]:subscriptions?.items||[];
    const rows=contracts.map(c=>{
      const schedule=Array.from({length:12},(_,i)=>year+"-"+pad(i+1)).map(m=>[m,next(c,m+"-01")])
        .filter(([m,d])=>d.startsWith(m)).map(([,d])=>d);
      const due=schedule.find(d=>d.startsWith(ym))||"";
      const amount=units(c.amount,c.currency);
      return {c,due,amount,schedule,annual:amount*schedule.length,next:next(c,base),renew:next(c,base,true),
        checked:c.checked?.includes(ym)||false,hits:[],previous:[],booked:0};
    });
    const others=new Map(),same=new Map();
    function compare(b,history,row) {
      const ref=b.e.moved_from||b.e.id;
      const alert=(type,why)=>alerts.push([type,ref,b.date,b.e.partner+"　"+describe(b),describe(b)+"。"+why,b.e.id]);
      const last=history.at(-1);
      const typical=row?row.amount:history.map(x=>x.value).sort((a,b)=>a-b)[1];
      if(typical&&b.value*2>=typical*3)alert("high",(row?row.c.name+" の契約額 ":"直前3か月の中央値 ")+money(typical,b.code)+" の1.5倍以上"+
        (history.length?"。比較元 "+history.map(describe).join("、"):""));
      if(last&&b.expense&&history.every(x=>x.expense&&x.e.dr===last.e.dr)&&last.e.dr!==b.e.dr)
        alert("account","前回と科目が異なります。比較元 "+describe(last));
    }
    function duplicate(b,prior) {
      alerts.push(["duplicate",b.e.moved_from||b.e.id,b.date,b.e.partner+"　"+describe(b),
        describe(b)+"。同額の仕訳 "+describe(prior)+" と重複していないか確認",b.e.id]);
    }
    for(const b of bills(all,settings,ym)) {
      const cycle=serviceCycle(b.e);
      const candidates=rows.filter(({c})=>(!cycle||cycle===c.cycle) && norm(c.partner)===b.partner && c.currency===b.code &&
        norm(b.e.memo).includes(norm(c.keyword)) && b.ym>=c.first.slice(0,7)&&(!c.end||b.ym<=c.end.slice(0,7)));
      if(candidates.length>1) {
        for(const r of candidates)if(b.ym===ym&&r.due)r.ambiguous=true;
        continue;
      }
      if(candidates.length) {
        const row=candidates[0];
        if(!b.pending&&row.schedule.some(d=>d.startsWith(b.ym)))row.booked+=b.value;
        if(b.ym===ym&&row.due)row.hits.push(b);
        else if(!b.pending&&month(ym)-month(b.ym)===step(row.c)&&next(row.c,b.ym+"-01").startsWith(b.ym))row.previous.push(b);
        continue;
      }
      if(!b.expense||b.pending||b.ym>ym)continue;
      const key=JSON.stringify([b.partner,b.code,norm(b.e.memo),cycle]);
      if(!others.has(key))others.set(key,new Map());
      const groups=others.get(key);
      if(!groups.has(b.ym))groups.set(b.ym,[]);
      groups.get(b.ym).push(b);
      if(b.ym===ym) {
        const exact=JSON.stringify([key,b.date,b.value]);
        if(same.has(exact))duplicate(b,same.get(exact));
        else same.set(exact,b);
      }
    }
    for(const groups of others.values()) {
      // Without a contract, require an unambiguous monthly sequence.
      const series=[3,2,1,0].map(i=>groups.get(at(first,month(ym)-i).slice(0,7))||[]);
      if(series.every(a=>a.length===1))compare(series[3][0],series.slice(0,3).flat());
    }
    for(const r of rows) {
      const {c,due,hits,checked}=r;
      const label=c.name+"　"+c.partner+"　"+money(r.amount,c.currency);
      const flag=(type,why)=>alerts.push([type,[c.id,ym],due,label,why,"sub:"+c.id]);
      if(!due) {
        r.status=c.end&&c.end<first?"終了":c.first.slice(0,7)>ym?"初回支払前":
          paused(c,at(c.first,month(ym)))?"休止中":"年払いの支払月外";
      } else if(r.ambiguous) {
        r.status="契約を特定できません";
        flag("statement","照合先が複数あります。摘要のキーワードで契約を分けてください。");
      } else if(!hits.length) {
        r.status=due>now?"支払予定":checked?"記帳漏れ候補":"明細未確認";
        if(due<=now)flag(checked?"missing":"statement",due+" 支払予定。"+(checked?"明細確認済み。対応する仕訳がありません。":"明細を取得・確認してください。"));
      } else {
        const seen=new Map();
        r.actual=0;
        for(const b of hits)if(!b.pending) {
          r.actual+=b.value;
          compare(b,r.previous.length===1?r.previous:[],r);
          if(seen.has(b.value))duplicate(b,seen.get(b.value));
          else seen.set(b.value,b);
        }
        r.status=hits.length>1?"複数の仕訳":hits[0].pending?"承認待ち":r.actual===r.amount?"契約額と一致":"契約額と差あり";
        if(hits.length>1&&seen.size>1)flag("statement","複数の請求を確認 "+hits.map(describe).join("、"));
      }
    }
    return {rows,alerts,notes,base};
  }
  return {report,valid,validate,currencies,money,describe,next};
})();
