// Enumerate small balanced sets. No writes to originals or the audited evidence register.
window.BKMatchPlan=({all,items,ym,settings})=>{
  const norm=BKInsights.norm;
  const eligible=x=>x.date?.startsWith(ym)&&x.id&&norm(x.partner)&&Number.isSafeInteger(x.amount)&&x.amount>0&&!x.fx;
  const entries=BK.receiptGaps(all,settings,+ym.slice(0,4),items)
    .filter(e=>eligible(e)&&e.status==="ok"&&!e.allocation&&!e.voucher&&e.source!=="accrual");
  const seen=new Set(), duplicate=new Set();
  for(const i of items)if(i.status!=="void"&&i.sha256) {
    if(seen.has(i.sha256))duplicate.add(i.sha256);
    seen.add(i.sha256);
  }
  const docs=items.filter(i=>eligible(i)&&i.status!=="void"&&!i.entries?.length&&
    !["book","internal"].includes(i.source)&&!duplicate.has(i.sha256));
  const proposals=[],notes=[];
  function subsets(list) {
    const map=new Map();
    function visit(start,part,sum) {
      if(part.length) {
        if(!map.has(sum))map.set(sum,[]);
        map.get(sum).push(part);
      }
      if(part.length===3)return;
      for(let i=start;i<list.length;i++){
        const total=sum+list[i].amount;
        if(Number.isSafeInteger(total))visit(i+1,[...part,list[i]],total);
      }
    }
    visit(0,[],0);
    return map;
  }
  function allocate(left,right) {
    const links=[];
    let j=0, remaining=right[0].amount;
    for(const e of left) {
      let pending=e.amount;
      while(pending>0) {
        const amount=Math.min(pending,remaining);
        links.push({entry:e.id,receipt:right[j].id,amount});
        pending-=amount;
        remaining-=amount;
        if(!remaining)remaining=right[++j]?.amount;
      }
    }
    return links;
  }
  const order=(a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id);
  for(const name of new Set(entries.map(e=>norm(e.partner)))) {
    const es=entries.filter(e=>norm(e.partner)===name).sort(order);
    const ds=docs.filter(i=>norm(i.partner)===name).sort(order);
    if(!ds.length)continue;
    const partner=es[0].partner;
    if(es.length>12||ds.length>12){notes.push(partner+" は件数が多いため個別に確認してください。");continue;}
    const left=subsets(es),right=subsets(ds),sets=[];
    // Drop unions of already balanced pairs, retaining competing alternatives for review.
    for(const amount of [...left.keys()].filter(n=>right.has(n)).sort((a,b)=>a-b)) {
      for(const a of left.get(amount))for(const b of right.get(amount)){
        const days=[...a,...b].map(e=>Date.parse(e.date)/86400000);
        if(Math.max(...days)-Math.min(...days)>7)continue;
        if(sets.some(s=>s.a.every(x=>a.includes(x))&&s.b.every(x=>b.includes(x))))continue;
        sets.push({a,b,amount});
        if(sets.length>100)break;
      }
      if(sets.length>100)break;
    }
    if(sets.length>100){notes.push(partner+" の組合せが多いため個別に確認してください。");continue;}
    let conflict=false;
    for(const s of sets){
      if(sets.some(t=>s!==t&&(t.a.some(x=>s.a.includes(x))||t.b.some(x=>s.b.includes(x))))){
        conflict=true;
        continue;
      }
      const brief=({id,date,amount})=>({id,date,amount});
      proposals.push({partner,amount:s.amount,entries:s.a.map(brief),receipts:s.b.map(brief),links:allocate(s.a,s.b)});
    }
    if(conflict)notes.push(partner+" は同額または重なる候補があるため、該当分を保留しました。");
  }
  return {proposals,notes};
};
