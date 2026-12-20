// Shared by the screen and read-only chat. Keep analytical labels outside the ledger.
window.BKInsights=(()=>{
  const validProject=p=>typeof p==="string" && p.trim().length>0 && p.length<=100;
  // Preserve existing allocations without shipping the owner's labels.
  function projects(data) {
    const fixed=["共通費","未配分"];
    const saved=[...new Set((data?.labels||[]).map(l=>l.project).filter(p=>!fixed.includes(p)))];
    for (const name of ["事業A","事業B"]) {
      if (saved.length<2 && !saved.includes(name)) saved.push(name);
    }
    return [...saved.sort(),...fixed];
  }
  const norm=s=>String(s||"").normalize("NFKC").toUpperCase().replace(/\s+/g,"");
  const valid=data=>data==null||data.v===1&&Array.isArray(data.labels)&&Array.isArray(data.rules)&&
    data.labels.every(l=>l&&typeof l.id==="string"&&validProject(l.project)&&typeof l.api==="boolean")&&
    data.rules.every(r=>r&&typeof r.partner==="string"&&norm(r.partner)&&typeof r.account==="string"&&/^\d{4}-\d\d-\d\d$/.test(r.from));
  const signature=e=>JSON.stringify([e.date,e.dr,e.cr,e.amount,e.partner||"",e.memo||""]);
  const day=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  function parse(question,ym,chart,projects) {
    let text=norm(question).replace(/[?？。]/g,"");
    const q={period:ym};
    function take(pattern) {
      const hit=text.match(pattern);
      if(hit)text=text.replace(hit[0],"");
      return hit?.[1];
    }
    q.partner=take(/「([^」]+)」/);
    const relative=take(/(今年|昨年|先月|今月)/);
    if(relative) {
      const now=day();
      q.period=relative==="今年"?now.slice(0,4):relative==="昨年"?String(+now.slice(0,4)-1):
        relative==="今月"?now.slice(0,7):new Date(Date.UTC(+now.slice(0,4),+now.slice(5,7)-2,1)).toISOString().slice(0,7);
    } else {
      const year=take(/(\d{4})年/),month=take(/(1[012]|0?[1-9])月/);
      if(year||month)q.period=(year||ym.slice(0,4))+(month?"-"+month.padStart(2,"0"):"");
    }
    q.project=[...projects].sort((a,b)=>b.length-a.length).find(p=>text.includes(norm(p)));
    if(q.project)text=text.replace(norm(q.project),"");
    q.account=chart(+q.period.slice(0,4)).map(a=>a.name).sort((a,b)=>b.length-a.length)
      .find(a=>text.includes(norm(a)));
    if(q.account)text=text.replace(norm(q.account),"");
    const metric=take(/(API原価|API費用|売上|収益|経費|費用|利益|損益)/);
    if(metric==="売上"&&!q.account)q.account="売上高";
    q.metric=metric?.startsWith("API")?"api":["売上","収益"].includes(metric)?"revenue":
      ["経費","費用"].includes(metric)?"expense":"profit";
    const kind=chart(+q.period.slice(0,4)).find(a=>a.name===q.account)?.type;
    if(q.account&&metric&&((metric==="売上"&&q.account!=="売上高")||
      (q.metric!=="profit"&&kind!==(q.metric==="api"?"expense":q.metric))))
      throw Error("科目と集計内容の組合せを確認してください。");
    if(text.replace(/いくら|教えて|見せて|合計|集計|して|ですか|取引先|プロジェクト|の|は|を|で|分/g,"")||
      !(metric||q.account||q.project||q.partner)&&question.trim())
      throw Error("条件を読み取れません。例「2026年の事業Bの経費は？」。取引先は「 」で囲んでください。");
    return q;
  }
  function analyze({all,settings,data,ym,question=""}) {
    if(!valid(data))throw Error("分析用の記録を確認してください。");
    const chart=y=>BK.accountsOf(settings,y).filter(a=>["expense","revenue"].includes(a.type));
    const names=projects(data);
    const q=parse(question,ym,chart,names), year=+q.period.slice(0,4);
    const types=new Map(chart(year).map(a=>[a.name,a.type]));
    const labels=new Map((data?.labels||[]).map(l=>[l.id,l]));
    const entries=all.filter(e=>e.status==="ok"&&e.date.startsWith(q.period));
    const byId=new Map(all.map(e=>[e.id,e]));
    const rows=[];
    for(const e of entries) {
      // Keep both sides in their respective posting periods, inheriting the original's label.
      const source=byId.get(e.reverses)||e, label=labels.get(source.id);
      const use=label?.signature===signature(source);
      const project=use?label.project:names.includes(source.project)?source.project:"未配分";
      for(const [account,side] of [[e.dr,1],[e.cr,-1]]) {
        const type=types.get(account);
        if(!type)continue;
        const amount=e.amount*side*(type==="expense"?1:-1);
        rows.push({id:e.id,date:e.date,dr:e.dr,cr:e.cr,partner:e.partner||"",account,amount,type,project,
          api:type==="expense"&&use&&label.api,sourceId:source.id,signature:signature(source)});
      }
    }
    function total(list,metric) {
      const lines=list.filter(r=>metric==="profit"||(metric==="api"?r.api:r.type===metric));
      const value=lines.reduce((n,r)=>n+(metric==="profit"&&r.type==="expense"?-r.amount:r.amount),0);
      if(!Number.isSafeInteger(value))throw Error("集計額が大きすぎます。");
      return {value,lines};
    }
    const group=list=>Object.fromEntries(["revenue","expense","api","profit"].map(m=>[m,total(list,m)]));
    const groups=names.map(project=>({project,...group(rows.filter(r=>r.project===project))}));
    const overall=group(rows);
    // Keep the year's frozen account profile when checking against the trial balance.
    const trial=BK.trial(entries,settings,year,{});
    const sum=type=>trial.filter(r=>r.type===type).reduce((n,r)=>n+r.balance,0);
    const pl={revenueTotal:sum("revenue"),expenseTotal:sum("expense")};
    pl.profit=pl.revenueTotal-pl.expenseTotal;
    if(overall.profit.value!==pl.profit||overall.revenue.value!==pl.revenueTotal||overall.expense.value!==pl.expenseTotal||
      groups.reduce((sum,g)=>sum+g.profit.value,0)!==pl.profit)throw Error("帳簿の損益と一致しません。");
    const selected=rows.filter(r=>(!q.project||r.project===q.project)&&(!q.partner||norm(r.partner)===q.partner)&&(!q.account||r.account===q.account));
    if(q.account&&q.metric==="profit")q.metric=types.get(q.account);
    return {q,answer:total(selected,q.metric),groups,overall};
  }

  function suggestions(all,settings) {
    const buckets=new Map();
    for(const e of all) {
      if(!BKGuard.active(e)||e.status!=="ok"||!norm(e.partner)||e.voucher||e.allocation||e.fx||
        !["普通預金","現金","未払金","事業主借"].includes(e.cr)||e.source==="accrual")continue;
      if(!BK.accountsOf(settings,+e.date.slice(0,4)).some(a=>a.type==="expense"&&a.name===e.dr))continue;
      const key=norm(e.partner);
      if(!buckets.has(key))buckets.set(key,[]);
      buckets.get(key).push({partner:e.partner,id:e.id,date:e.date,account:e.dr,
        corrected:(e.history||[]).some(h=>h.before?.dr&&h.before.dr!==e.dr)});
    }
    const result=[];
    for(const list of buckets.values()){
      const recent=list.sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id)).slice(0,3);
      const last=recent[0];
      if(last.corrected||recent.length>=2&&recent.every(r=>r.account===last.account))
        result.push({partner:last.partner,account:last.account,examples:recent});
    }
    return result;
  }
  return {analyze,suggestions,projects,norm,valid,day};
})();
