// Posted rows remain in the ledger. Reversals cancel their effect.
window.BKGuard = (() => {
  const norm = s => String(s || "").normalize("NFKC").replace(/\s/g,"").toUpperCase();
  const active = e => e.status!=="void" && !e.reverses && !e.reversed_by;
  const same = (x,y) => x.date===y.date && x.amount===y.amount &&
    !(x.voucher && x.voucher===y.voucher) &&
    ((norm(x.partner) && norm(x.partner)===norm(y.partner)) || x.dr===y.dr || x.cr===y.cr || x.source!==y.source);
  function similar(entries,e) {
    return entries.find(x=>x.id!==e.id && active(x) && same(x,e));
  }
  function current(entries,e) {
    const x = entries.find(a=>a.id===e.id);
    if (!x || !active(x) || JSON.stringify(x)!==JSON.stringify(e)) throw new Error("仕訳が更新されました。開き直してください");
    return x;
  }
  let settings = () => ({});
  const useSettings = fn => { settings = fn; };
  function known(e) {
    const names = new Set(BK.accountsOf(settings(), Number(e.date?.slice(0,4))).map(a=>a.name));
    return names.has(e.dr) && names.has(e.cr);
  }
  function startup(books, config=settings()) {
    const changes = new Map(), opening = config.opening || {};
    for (const book of Object.values(books)) for (const e of book.entries || []) {
      if (e.status==="ok" && active(e) && [e.dr,e.cr].includes("開業費"))
        changes.set(e.date,(changes.get(e.date)||0)+(e.dr==="開業費" ? e.amount : -e.amount));
    }
    let balance=0;
    for (const day of [...new Set([...changes.keys(),...Object.keys(opening)])].sort()) {
      if (Object.keys(opening[day] || {}).length) balance=opening[day]["開業費"] ?? 0;
      balance+=changes.get(day) || 0;
      if (balance<0) throw new Error(day+" 開業費の残高を超えています。先に元の開業費と償却額を確認してください");
    }
  }
  const validTax = e => BK.credit(e)!==null;
  function check(entries,e,reason) {
    if (!known(e)) throw new Error("取引年に未登録の科目があります");
    if (!validTax(e)) throw new Error("取引日・税区分・経過措置の仕入先を確認してください");
    if (!Number.isSafeInteger(e.amount) || e.amount<=0 || !e.date || e.dr===e.cr) throw new Error("日付・金額・借方と貸方を確認してください");
    if (e.ext && entries.some(x=>x.id!==e.id && x.ext===e.ext && active(x))) throw new Error("同じ外部IDが既にあります");
    const other = similar(entries,e);
    if (other && !reason?.trim()) throw new Error("重複候補 "+other.id+"。別取引なら確認理由を入力してください");
  }
  function group(entries,e) {
    if (!e.voucher) return [e];
    const rows=entries.filter(x=>x.voucher===e.voucher && active(x)).sort((a,b)=>a.part-b.part);
    if (!rows.length || rows.length!==e.parts || rows.some((x,i)=>x.part!==i+1 || x.parts!==rows.length ||
        x.status!==e.status || x.date!==e.date)) throw new Error("複合伝票の一部が不足しています。帳簿を点検してください");
    return rows;
  }
  function reviseGroup(entries,originals,fields,reason) {
    const rows=originals.map(e=>current(entries,e));
    const expected=group(entries,rows[0]);
    if (expected.length!==rows.length || expected.some((x,i)=>x!==rows[i]) ||
        (fields && fields.length!==rows.length)) throw new Error("伝票は全行まとめて処理してください");
    if (rows[0].status==="ok" && !reason?.trim()) throw new Error("訂正・取消の理由を入力してください");
    if (fields) {
      let total=0;
      rows.forEach((x,i)=>{
        const next={...x,...fields[i]};
        if (x.fx_payment && ["date","dr","cr","amount","tax"].some(k=>next[k]!==x[k]))
          throw new Error("外貨決済の変更は伝票を取り消して再計算してください");
        check(entries,next,reason);
        if (next.date.slice(0,7)!==x.date.slice(0,7) || next.date!==(fields[0].date || rows[0].date))
          throw new Error("伝票日付を確認してください");
        total+=next.amount;
      });
      if (!Number.isSafeInteger(total)) throw new Error("伝票合計が大きすぎます");
    }
    const at=new Date().toISOString();
    const unique=base=>{
      let n=1;
      while(entries.some(a=>a.id===base+n)) n++;
      return base+n;
    };
    rows.forEach((x,i)=>{
      const {history,...before}=x;
      const event={at,by:"screen",reason,before};
      x.history=[...(history || []),event];
      if (x.status==="pending") {
        Object.assign(x,fields?.[i],{status:fields?"ok":"void"});
        return;
      }
      const reverse=unique(x.id+"-v");
      x.reversed_by=reverse;
      entries.push({id:reverse,reverses:x.id,date:x.date,dr:x.cr,cr:x.dr,amount:x.amount,
        tax:x.tax,partner:x.partner,memo:"反対仕訳 "+x.id,source:"screen",status:"ok",
        ...(x.voucher ? {voucher:x.voucher,part:x.part,parts:x.parts}:{}),history:[event]});
      if (fields) {
        const id=unique((x.moved_from || x.id)+"-r");
        x.moved_to=id;
        entries.push({...before,...fields[i],id,status:"ok",corrects:x.id,moved_from:x.moved_from || x.id,history:[event]});
      }
    });
  }
  function revise(entries,e,fields,reason) {
    reviseGroup(entries,[e],fields && [fields],reason);
  }
  return {active,useSettings,known,startup,validTax,similar,current,check,group,revise,reviseGroup};
})();
