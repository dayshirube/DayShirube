// One statement movement can correspond to several legs of a single cash event.
window.BKMovements = (() => {
  function parse(text,month) {
    if (!text.trim()) return undefined;
    if (text.trim()==="なし") return [];
    return text.trim().split(/\r?\n/).filter(x=>x.trim()).map((line,i)=>{
      const m=line.normalize("NFKC").trim().match(/^(\d{4}-\d\d-\d\d)\s+([+-]?\d+)(?:\s+(.*))?$/);
      if (!m || !m[1].startsWith(month+"-") || !Number.isFinite(Date.parse(m[1])) ||
          new Date(m[1]).toISOString().slice(0,10)!==m[1] || !Number.isSafeInteger(+m[2]) || !+m[2])
        throw new Error((i+1)+"行目は対象月の日付と増減額を入力してください");
      return {date:m[1],amount:+m[2],memo:m[3] || ""};
    });
  }
  function match(entries,name,month,debit,lines) {
    const grouped=new Map();
    for (const e of entries) {
      if (e.status!=="ok" || !e.date.startsWith(month) || e.reverses || e.reversed_by || ![e.dr,e.cr].includes(name)) continue;
      const split=e.allocation;
      let bank=e.bank_id;
      if (!bank && e.source==="bank" && split && e.ext) {
        bank=split.business && split.personal && (e.dr==="事業主貸" || e.cr==="事業主借")
          ? e.ext.replace(/:1$/,"") : e.ext;
      }
      const id=bank ? "bank:"+bank+":"+e.date : e.cash_id ? "payment:"+e.cash_id+":"+e.date : "row:"+e.id;
      const row=grouped.get(id) || {date:e.date,amount:0,ids:[]};
      row.amount+=(e.dr===name)===debit ? e.amount : -e.amount;
      row.ids.push(e.id);
      grouped.set(id,row);
    }
    const book_only=[...grouped.values()], statement_only=[], date_diff=[], exact=[];
    for (const statement of lines) {
      const i=book_only.findIndex(b=>b.date===statement.date && b.amount===statement.amount);
      if (i<0) statement_only.push(statement);
      else exact.push({statement,book:book_only.splice(i,1)[0]});
    }
    for (const statement of [...statement_only]) {
      const choices=book_only.filter(b=>b.amount===statement.amount);
      if (choices.length===1 && statement_only.filter(s=>s.amount===statement.amount).length===1) {
        const book=choices[0];
        date_diff.push({statement,book});
        statement_only.splice(statement_only.indexOf(statement),1);
        book_only.splice(book_only.indexOf(book),1);
      }
    }
    return {exact,date_diff,statement_only,book_only};
  }
  return {parse,match};
})();
