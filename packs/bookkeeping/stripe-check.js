// Shared by the pack and ledger.py. No network access, no journal writes.
(function (root) {
  "use strict";
  const fail = message => { throw new Error(message); };
  const sum = (rows, key) => rows.reduce((n,r) => {
    const next = n + r[key];
    if (!Number.isSafeInteger(next)) fail("金額が整数の範囲を超えています");
    return next;
  }, 0);
  const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
  function amount(s) {
    if (!/^-?\d+(\.0+)?$/.test(s) || !Number.isSafeInteger(Number(s))) fail("金額は円単位の整数にしてください");
    return Number(s);
  }
  function dateOf(s, month) {
    const day = s.slice(0,10), d = new Date(day+"T00:00:00Z");
    if (!/^\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?)?$/.test(s) ||
        !day.startsWith(month) || !Number.isFinite(+d) || d.toISOString().slice(0,10)!==day)
      fail(month+" の日本時間の日付を確認してください");
    return day;
  }
  // Consume quoted fields including embedded newlines. Never echo an input row.
  function* csv(text) {
    const s = text.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n")+"\n";
    let row=[], field="", quoted=false, closed=false;
    for (let i=0; i<s.length; i++) {
      const c=s[i];
      if (quoted) {
        if (c!=='"') field+=c;
        else if (s[i+1]==='"') { field+=c; i++; }
        else { quoted=false; closed=true; }
      } else if (c==="," || c==="\n") {
        row.push(field.trim()); field=""; closed=false;
        if (c==="\n") {
          if (row.length>1 || row[0]) yield row;
          row=[];
        }
      } else if (closed || (c==='"' && field)) fail("CSVの引用符を確認してください");
      else if (c==='"') quoted=true;
      else field+=c;
    }
    if (quoted) fail("CSVの引用符が閉じていません");
  }
  const ids = {id:"txn",charge:"ch|py",source:"ch|py|re|pyr|dp|fee|txn|po",payout:"po",
               intent:"pi",invoice:"in",subscription:"sub"};
  function validate(report, month) {
    if (!monthPattern.test(month) || report.v!==1 || report.month!==month || !Array.isArray(report.rows))
      fail("Stripe照合記録の対象月または形式が不正です");
    const seen=new Set();
    for (const r of report.rows) {
      dateOf(r.date,month);
      for (const [key,prefix] of Object.entries(ids)) {
        if ((key==="id" || r[key]) && !new RegExp("^("+prefix+")_[a-zA-Z0-9_]{1,180}$").test(r[key]))
          fail("Stripeの外部IDを確認してください（"+key+"）");
      }
      if (seen.has(r.id)) fail("取引IDの重複があります");
      seen.add(r.id);
      if (!/^[a-z][a-z_]{0,49}$/.test(r.category) ||
          (r.status && !/^(paid|pending|in_transit|failed|canceled)$/.test(r.status))) fail("取引区分・入金状態が不正です");
      if (r.bank && (!r.payout || !r.status)) fail("入金ID・状態が必要です");
      if (![r.gross,r.net,r.fee].every(Number.isSafeInteger) || r.gross-r.fee!==r.net)
        fail("総額・手数料・純額が一致しません");
    }
    if (![report.opening, report.activity, report.payouts, report.ending].every(Number.isSafeInteger) ||
        report.opening+report.activity+report.payouts!==report.ending)
      fail("残高サマリーの月初・増減・月末が一致しません");
    return report;
  }
  function parse(month, files) {
    const seen=new Set(), totals=new Map(), rows=[];
    for (const file of files) {
      const lines=csv(file), keys=lines.next().value || [];
      const summary=keys.includes("net_amount"), bank=keys.includes("payout_id");
      const kind=summary?"サマリー":bank?"入金":"取引";
      const required=summary?["category","net_amount"]:["balance_transaction_id","gross","fee","net",
        ...(bank?["payout_status","effective_at"]:["created","reporting_category"])];
      if (new Set(keys).size!==keys.length || !["currency",...required].every(k=>keys.includes(k)))
        fail(kind+"CSVの列名を確認してください（"+required.join(", ")+"）");
      if (seen.has(kind)) fail(kind+"CSVが複数あります");
      seen.add(kind);
      for (const line of lines) {
        if (line.length!==keys.length) fail(kind+"CSVの列数が不正です");
        const get=k=>line[keys.indexOf(k)] || "";
        if (get("currency").toLowerCase()!=="jpy") fail("日本円（JPY）だけのレポートを選んでください");
        if (summary) {
          const key=get("category");
          if (totals.has(key) || !["starting_balance","ending_balance","activity","payouts"].includes(key))
            fail("サマリーの区分に重複または未知の項目があります");
          const day=get("description").match(/\((\d{4}-\d\d-\d\d)\)/)?.[1];
          if (day && ((key==="starting_balance" && day!==month+"-01") ||
                      (key==="ending_balance" && day!==BK.lastDay(month))))
            fail("サマリーの対象期間が一致しません");
          totals.set(key,amount(get("net_amount")));
          continue;
        }
        const gross=amount(get("gross")), net=amount(get("net"));
        if (Math.abs(gross-net)!==Math.abs(amount(get("fee")))) fail("総額・手数料・純額が一致しません");
        const r={id:get("balance_transaction_id"),date:dateOf(get(bank?"effective_at":"created"),month),
          category:get("reporting_category") || (bank?(gross>0?"payout_reversal":"payout"):""),gross,fee:gross-net,net};
        if (bank) Object.assign(r,{bank:true,payout:get("payout_id"),status:get("payout_status")});
        else {
          for (const [field,col] of Object.entries({charge:"charge_id",source:"source_id",payout:"automatic_payout_id",
            intent:"payment_intent_id",invoice:"invoice_id",subscription:"subscription_id"})) {
            if (get(col)) r[field]=get(col);
          }
          if (r.category==="charge" && !r.charge) r.charge=r.source;
        }
        rows.push(r);
      }
    }
    if (seen.size!==3 || totals.size!==4) fail("サマリー4区分と取引・入金の計3ファイルが必要です（0件の明細は見出しのみ）");
    rows.sort((a,b)=>a.date.localeCompare(b.date));
    return validate({v:1,month,opening:totals.get("starting_balance"),ending:totals.get("ending_balance"),
      activity:totals.get("activity"),payouts:totals.get("payouts"),rows},month);
  }

  function reconcile(month, reports, entries, settings={}) {
    const report=validate(reports[month],month), {rows}=report, issues=[], matches={}, notes={};
    const year=Number(month.slice(0,4)), opening=BK.openingFor(entries,settings,year);
    const current=entries.filter(e=>e.date.startsWith(year+"-") && e.date.slice(0,7)<=month);
    const balance=es=>BK.balances(es,settings,year,opening)["Stripe残高"] || 0;
    const start=balance(current.filter(e=>!e.date.startsWith(month))), end=balance(current);
    const activity=sum(rows.filter(r=>!r.bank),"net"), payouts=sum(rows.filter(r=>r.bank),"net");
    const check=(label,a,b)=>{if (a!==b) issues.push(label+"の差額 "+(a-b)+"円");};
    check("取引明細 − サマリー",activity,report.activity);
    check("入金明細 − サマリー",payouts,report.payouts);
    check("月初の公式残高 − 帳簿",report.opening,start);
    check("月末の公式残高 − 帳簿",report.ending,end);
    const history=[], idsSeen=new Set(), charges=new Map(), refunds=new Map(), held=new Map();
    const refundIds=new Set(), closed=new Set(), transfers=new Map(), components=new Map(), links={};
    const previous=new Date(month+"-01T00:00:00Z");
    previous.setUTCMonth(previous.getUTCMonth()-1);
    const prior=reports[previous.toISOString().slice(0,7)];
    if (prior) check("前月末 − 月初",prior.ending,report.opening);
    for (const key of Object.keys(reports).sort()) {
      for (const r of validate(reports[key],key).rows) {
        if (idsSeen.has(r.id)) fail("月をまたぐ取引IDの重複 "+r.id);
        idsSeen.add(r.id);
        if (key>month) continue;
        history.push(r);
        if (r.payout) {
          const index=r.bank?transfers:components;
          if (!index.has(r.payout)) index.set(r.payout,[]);
          index.get(r.payout).push(r);
        }
        if (r.category==="charge" && r.charge) {
          if (charges.has(r.charge)) issues.push(r.charge+" 決済ID重複");
          charges.set(r.charge,r);
        }
      }
    }
    const active=entries.filter(e=>e.status==="ok" && !e.reversed_by && !e.reverses && e.date.slice(0,7)<=month);
    const book=active.filter(e=>e.date.startsWith(month) && [e.dr,e.cr].includes("Stripe残高"));
    const used=new Set(), legs=[], groups={sales:[],refunds:[],fees:[]};
    for (const e of current) if (e.status==="pending" && e.date.startsWith(month) && [e.dr,e.cr].includes("Stripe残高"))
      issues.push(e.id+" 承認待ち");
    // A same-day dispute and its reversal may arrive in either CSV order.
    history.sort((a,b)=>a.date.localeCompare(b.date) ||
      Number(a.category==="dispute_reversal")-Number(b.category==="dispute_reversal") || a.id.localeCompare(b.id));
    for (const r of history) {
      const here=r.date.startsWith(month), key=r.source, original=charges.get(r.charge);
      const warn=msg=>{ if (here) issues.push(r.id+" "+msg); };
      if (["refund","dispute"].includes(r.category)) {
        if (!original || original.date>r.date) warn("元決済を確認できません。元の月の明細を確認");
        if (here && original) links[r.id]=[original.date+" "+original.id];
        if (r.category==="refund") {
          if (!/^(re|pyr)_/.test(key)) warn("返金IDがありません");
          else if (refundIds.has(key)) warn("返金ID重複");
          else refundIds.add(key);
          const total=(refunds.get(r.charge)||0)-r.gross;
          refunds.set(r.charge,total);
          if (original) {
            if (total>original.gross) warn("累計返金額が元決済を超過");
            if (here) notes[r.id]=(total===original.gross?"全額返金":"部分返金")+"・累計 "+total+"円";
            if (here && original.date.slice(0,4)!==String(year)) warn("過年度の決済への返金。年度を確認");
          }
        }
      }
      if (["dispute","dispute_reversal"].includes(r.category)) {
        if (!/^dp_/.test(key)) warn("係争IDがありません");
        else if (r.category==="dispute") {
          if (held.has(key) || closed.has(key) || (original && -r.gross>original.gross)) warn("係争の重複または決済額超過");
          held.set(key,r);
        } else {
          const hold=held.get(key);
          if (!hold || hold.gross!==-r.gross || (r.charge && hold.charge!==r.charge)) warn("返還に対応する資金拘束が不明");
          else {
            if (here) links[r.id]=[hold.date+" "+hold.id];
            held.delete(key);
            closed.add(key);
          }
        }
      }
      if (!here) continue;
      function leg(other, change, group, part="gross") {
        if (!change) return;
        const item={r,other,change,part};
        legs.push(item);
        if (group) groups[group].push(item);
      }
      if (r.bank) {
        if (r.status!=="paid" || r.gross>=0 || r.category!=="payout") {
          warn("入金の状態・取消を確認 "+r.status+"。着金扱いにせず残高を確認");
        } else {
          const linked=components.get(r.payout) || [];
          if (!linked.length) warn("入金内訳がありません。前月分・自動入金IDを確認");
          else {
            links[r.id]=linked.map(x=>x.date+" "+x.id);
            check(r.payout+" 紐付取引の純額 − 入金額",sum(linked,"net"),-r.gross);
            if (linked.some(x=>x.date>r.date)) warn("入金後の取引が含まれています");
          }
          if (transfers.get(r.payout).length>1) warn("入金IDの重複・組戻しを確認");
          leg(["普通預金"],r.gross);
        }
      } else if (r.category==="charge" && r.gross>0) {
        if (!r.charge || (r.source && r.charge!==r.source)) warn("決済IDが不明または不一致");
        leg(["売上高","前受金","売掛金"],r.gross,"sales");
      } else if (r.category==="refund" && r.gross<0) {
        leg(["売上高","前受金","売掛金"],r.gross,"refunds");
      } else if ((r.category==="dispute" && r.gross<0) || (r.category==="dispute_reversal" && r.gross>0)) {
        leg(["Stripe係争金"],r.gross);
      } else if (r.category==="fee") {
        leg(["支払手数料"],r.gross,"fees");
      } else warn("取引区分・符号を確認 "+r.category);
      leg(["支払手数料"],-r.fee,"fees","fee");
    }
    const lossesUsed=new Set();
    for (const [key,hold] of held) {
      const losses=active.filter(e=>e.ext==="stripe:"+key+":loss" && e.cr==="Stripe係争金" &&
        e.date>=hold.date && e.amount===-hold.gross && ["expense","revenue"].includes(BK.accountsOf(settings,year).find(a=>a.name===e.dr)?.type));
      if (losses.length!==1) issues.push(key+" 係争中または結果未処理。返還・敗訴の確定を確認");
      else {
        lossesUsed.add(losses[0].id);
        notes[hold.id]="確定処理 "+losses[0].id;
      }
    }
    for (const e of active) {
      if (e.cr==="Stripe係争金" && e.dr!=="Stripe残高" && !lossesUsed.has(e.id))
        issues.push(e.id+" 係争金の確定処理と資金拘束が不一致");
    }
    function match(item,e,mode) {
      used.add(e.id);
      item.matched=true;
      (matches[item.r.id] ||= []).push(mode+" "+e.id);
    }
    function pair(item,e) {
      const received=item.change>0;
      return e.amount===Math.abs(item.change) && e[received?"dr":"cr"]==="Stripe残高" &&
        item.other.includes(e[received?"cr":"dr"]);
    }
    // The existing extension posts one line per category. Never use the same
    // posting for both an aggregate and a transaction-level match.
    for (const [name,items] of Object.entries(groups)) {
      const lines=book.filter(e=>e.ext==="stripe:"+month+":"+name);
      if (!lines.length) continue;
      const total=sum(items,"change");
      if (lines.length===1 && items.length && pair({change:total,other:[items[0].other[0]]},lines[0]))
        for (const item of items) match(item,lines[0],"月合計");
      else issues.push(name+" 月合計仕訳と明細が不一致");
    }
    for (const item of legs.filter(x=>!x.matched)) {
      const {r,part}=item;
      const refs=["stripe:"+r.id+":"+part];
      if (part==="gross") {
        refs.push(r.id);
        if (r.bank) refs.push(r.payout);
        else if (r.category==="charge") refs.push(r.charge);
        else if (r.category==="refund") refs.push(r.source);
      }
      const explicit=book.filter(e=>e.ext && refs.includes(e.ext));
      if (explicit.length===1 && !used.has(explicit[0].id) && pair(item,explicit[0])) match(item,explicit[0],"ID");
      else if (explicit.length) issues.push(r.id+" 外部IDの仕訳が不一致");
    }
    const remaining=legs.filter(x=>!x.matched);
    for (const item of remaining) {
      const {r,change,other}=item;
      const candidates=book.filter(e=>!used.has(e.id) && e.date===r.date && !/^(stripe:|txn_|po_|ch_|py_|re_|pyr_|dp_|pi_)/.test(e.ext || "") && pair(item,e));
      if (candidates.length===1 && remaining.filter(x=>x.r.date===r.date && pair(x,candidates[0])).length===1)
        match(item,candidates[0],"日付・金額");
      else issues.push(r.id+" "+other[0]+" "+Math.abs(change)+"円 "+(candidates.length?"複数候補":"未照合"));
    }
    for (const e of book) if (!used.has(e.id)) issues.push(e.id+" 明細に対応しない仕訳 "+e.amount+"円");
    const totals={charges:sum(groups.sales,"change"),refunds:-sum(groups.refunds,"change"),fees:-sum(groups.fees,"change"),
      disputes:sum(rows.filter(r=>["dispute","dispute_reversal"].includes(r.category)),"gross")};
    return {month,start,end,activity,payouts,totals,opening:report.opening,ending:report.ending,
      difference:report.ending-end,issues,matches,notes,links};
  }
  root.BKStripeCheck={parse,reconcile,validate};
})(globalThis);
