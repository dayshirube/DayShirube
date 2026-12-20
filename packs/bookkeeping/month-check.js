// Same projections for the screen and the final read-only check before task creation.
window.BKMonthCheck = (() => {
  const money = n => Number(n).toLocaleString("ja-JP")+"円";
  const reasons = {
    statement:["契約の照合","支払明細と契約を照合する","サブスク","subscriptions"],
    missing:["記帳漏れ候補","契約の支払と記帳を確認する","サブスク","subscriptions"],
    high:["高額請求候補","請求額と比較元を確認する","元帳・検索","ledger"],
    account:["科目変更候補","前回と今回の科目を確認する","元帳・検索","ledger"],
    duplicate:["二重計上候補","同額の仕訳を照合する","元帳・検索","ledger"],
    pending:["承認待ち","仕訳候補を確認する","承認待ち","pending"],
    receipt:["証憑不足","領収書・請求書を回収する","証憑","evidence"],
    link:["未連携の証憑","原本と仕訳の対応を確認する","証憑","evidence"],
    payment:["支払確認","支払予定と消込を確認する","消込","settle"],
    collect:["回収確認","入金予定と消込を確認する","消込","settle"],
    settle:["未消込","決済と振替の割当を確認する","消込","settle"],
    balance:["残高・明細","月末残高と明細を照合する","月末照合","reconcile"],
    filing:["申告","申告期限と提出状況を確認する","申告","return"],
    tax:["納付","納付期限と残額を確認する","申告","return"]
  };
  async function digest(data) {
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    const hash = await crypto.subtle.digest("SHA-256",bytes);
    return Array.from(new Uint8Array(hash).slice(0,12),x=>x.toString(16).padStart(2,"0")).join("");
  }
  async function collect({ym,settings,all,pre,items,rows,settlements,filings,subscriptions}) {
    const y=Number(ym.slice(0,4)), issues=[], notes=[];
    function add(type,ref,when,label,why,group=ref) {
      const [category,action,tabName,tab]=reasons[type];
      issues.push({type,ref,when,label,why,group,category,action,tabName,tab});
    }
    const caption=e=>[e.date,e.partner||e.dr,e.amount==null?"円額未確定":money(e.amount)].filter(Boolean).join("　");
    const key=e=>e.moved_from||e.id;
    for(const e of all) if(e.status==="pending" && e.date.slice(0,7)<=ym && BKGuard.active(e))
      add("pending",key(e),e.date,caption(e),"候補の内容を確認",e.id);
    const before=pre.filter(e=>e.ext).map(e=>({...e,id:"pre:"+e.ext,ext:"",dr:e.account,cr:"開業準備"}));
    const entries=[...all,...before];
    const ids=new Set(entries.filter(BKGuard.active).flatMap(e=>[e.id,e.moved_from].filter(Boolean)));
    for(const e of BK.receiptGaps(entries,settings,y,items)) if(e.date.startsWith(ym))
      add("receipt",key(e),e.date,caption(e),"有効な証憑が未連携",e.id);
    for(const i of items) if(i.status!=="void" && i.date.startsWith(ym) && !(i.entries||[]).some(id=>ids.has(id)))
      add("link",i.id,i.date,caption(i),"対応する有効な仕訳がありません","doc:"+i.id);
    for(const [account,s] of settlements) {
      if(s.mismatch || s.invalid.length) notes.push(account+"の期首内訳または消込記録に不整合があります。消込で確認してください。");
      for(const e of [...s.origins,...s.payments]) {
        const type=!e.origin || ["前受金","前払金"].includes(account) || !e.available ? "settle"
          : account==="売掛金"?"collect":"payment";
        const later=e.available<e.left?"（後月割当 "+money(e.left-e.available)+"）":"";
        add(type,[account,key(e)],e.date,caption(e),account+(e.origin?" 残り ":" 未割当 ")+money(e.left)+later,e.id);
      }
    }
    for(const r of rows) {
      const reasons=[];
      if(r.actual===null) reasons.push("明細残高が未入力");
      else if(r.diff!==0) reasons.push("差額 "+money(r.diff));
      if(r.matching) for(const [field,title] of [["statement_only","明細のみ"],["book_only","帳簿のみ"],["date_diff","日付違い"]]) {
        const n=r.matching[field].length;
        if(n) reasons.push(title+n+"件");
      }
      if(reasons.length) add("balance",[ym,r.name],ym,r.name+"　帳簿 "+money(r.book),reasons.join("、"),"balance:"+r.name);
    }
    const review=BKSubscriptions.report({ym,settings,all,subscriptions});
    notes.push(...review.notes);
    for(const alert of review.alerts)add(...alert);
    if(filings.error) notes.push(filings.error);
    else if(filings.latest || (ym.endsWith("-12") && all.some(e=>e.date.startsWith(y+"-") && BKGuard.active(e)))) {
      const f=filings.latest;
      if(!f?.accepted) add("filing",y,String(y),y+"年分の申告",f?.submission||"提出記録なし。申告の要否から確認","year:"+y);
      if(f?.due>0) add("tax",y,String(y),y+"年分の納付","記録上の残り "+money(f.due),"year:"+y);
    }
    if(!crypto.subtle) throw Error("この接続では点検を利用できません。PCのDayShirubeで開いてください。");
    const result=await Promise.all(issues.map(async issue=>{
      if(!issue.ref) throw Error("対象の識別番号を確認してください");
      const id=await digest([issue.type,issue.ref]);
      const token=await digest([id,issue.when,issue.label,issue.why]);
      return {...issue,id,token};
    }));
    if(new Set(result.map(x=>x.id)).size!==result.length) throw Error("点検項目の識別番号が重複しています");
    return {issues:result,notes};
  }
  return {collect};
})();
