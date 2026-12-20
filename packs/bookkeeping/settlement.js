// Match approved postings only. Allocation metadata never contributes to the journal.
window.BKSettlement = ({ all, month, draw, reload, settings=()=>({}) }) => {
  const { esc, yen } = DSUI;
  const ref = { group: "settlements", key: "links" };
  let raw = null, account = "売掛金";
  const load = async () => { raw = await DayShirube.call("store.get", ref); };
  const links = () => (raw?.links || []).filter((a) => !a.cancelled);
  const used = (id) => links().some((a) => a.origin === id || a.payment === id) ||
    all().some(e=>BKGuard.active(e) && e.fx_payment?.origin===id);
  const sides = {売掛金:"dr",未払金:"cr",買掛金:"cr",前受金:"cr",前払金:"dr"};
  function opening(key,name) {
    const manual=settings().opening || {};
    const year=Object.keys(manual).filter(y=>y<=key.slice(0,4) && Object.keys(manual[y] || {}).length).sort().at(-1) || "";
    const amount=manual[year]?.[name] || 0;
    const items=raw?.opening?.[year]?.[name] || (amount ? [{partner:"期首残高",amount}] : []);
    return {year,amount,items};
  }
  function build(entries, key, name, active) {
    const side = sides[name];
    const initial=opening(key,name);
    const prior=new Set(entries.filter(e=>e.date.slice(0,4)<initial.year).map(e=>e.id));
    entries=entries.filter(e=>!prior.has(e.id));
    const rows = entries.filter((e) => e.status === "ok" && !e.reversed_by && !e.reverses && [e.dr, e.cr].includes(name));
    const index = new Map(rows.map((e) => [e.id, { ...e, origin: e[side] === name, left: e.amount, available: e.amount }]));
    const mismatch=initial.items.reduce((n,x)=>n+x.amount,0)!==initial.amount;
    if (!mismatch) initial.items.forEach((x,i)=>{
      const id="opening:"+initial.year+":"+name+":"+i, amount=Math.abs(x.amount);
      index.set(id,{id,amount,partner:x.partner,date:initial.year+"-01-01",opening:true,
                    origin:x.amount>0,left:amount,available:amount});
    });
    const shown = [], invalid = [];
    const automatic = rows.filter(e=>e.fx_payment?.account===name).map(e=>({
      id:"auto:"+e.id,origin:e.fx_payment.origin,payment:e.id,account:name,
      amount:e.amount,automatic:true,note:e.memo
    }));
    active = [...automatic,...active];
    for (const a of active.filter((x) => x.account === name)) {
      if (prior.has(a.payment) && (prior.has(a.origin) || a.origin.startsWith("opening:"))) continue;
      const o = index.get(a.origin), p = index.get(a.payment);
      if (!o?.origin || !p || p.origin || o.date > p.date || !Number.isSafeInteger(a.amount) ||
          a.amount < 1 || a.amount > Math.min(o.available, p.available)) {
        invalid.push(a); continue;
      }
      o.available -= a.amount;
      p.available -= a.amount;
      if (p.date.slice(0,7) > key) continue;
      o.left -= a.amount;
      p.left -= a.amount;
      if (a.automatic) {
        const fx=p.fx_payment;
        if (o.fxLeft==null || fx.remaining_yen<o.fxLeft) {
          o.fxLeft=fx.remaining_yen;
          o.fxRemaining=fx.remaining;
        }
      }
      shown.push({ ...a, label: label(o) + " → " + label(p) });
    }
    const open = [...index.values()].filter((e) => e.date.slice(0,7) <= key && e.left > 0).sort((a,b) => a.date.localeCompare(b.date));
    return { initial,mismatch,origins: open.filter((e) => e.origin), payments: open.filter((e) => !e.origin), shown, invalid };
  }
  const reference=e=>e.opening ? "期首明細 "+(Number(e.id.split(":").at(-1))+1) : e.id;
  const label = (e) => [e.date, e.partner || e.memo || (e.dr === account ? e.cr : e.dr), reference(e)].join("　");
  const state = () => build(all(), month(), account, links());
  const candidates = (s,o) => s.payments.filter((p) => p.available > 0 && p.date >= o.date);
  function view() {
    const s = state(), incoming = account === "売掛金";
    const advance=account==="前受金" || account==="前払金";
    const titles=advance ? ["振替前の"+account, account==="前受金"?"未割当の売上振替":"未割当の費用振替"] :
      incoming ? ["未回収の売掛金","未割当の入金"] : ["支払いが残る"+account,"未割当の支払い"];
    const block = (title, rows) => `<section class="ds-card"><h3 class="ds-h">${title}（${rows.length}件）<span>${esc(yen(rows.reduce((sum,e) => sum + e.left,0)))}</span></h3>
      ${rows.map((e) => `<div class="bk-link"><div><b>${esc(e.partner || e.memo || account)}</b>
        <div class="bk-memo">${esc(e.date)}　${esc(reference(e))}　元の金額 ${esc(yen(e.amount))}</div>
        ${e.available < e.left ? '<div class="bk-memo">翌月以降の消込あり</div>' : ""}</div>
        ${e.origin && e.fx && !advance ? `<div class="bk-memo">外貨残額 ${esc(e.fxRemaining ?? e.fx.original)} ${esc(e.fx.currency)}
          <button type="button" class="ds-btn sm" data-act="link-fx" data-origin="${esc(e.id)}">外貨決済を相談</button></div>` : ""}
        <strong>残り ${esc(yen(e.left))}</strong>
        ${e.origin && !e.fx && e.available && !s.mismatch && !s.invalid.length && candidates(s,e).length ? `<button class="ds-btn sm" data-act="link-add" data-origin="${esc(e.id)}">消し込む</button>` : ""}</div>`).join("") || '<div class="bk-memo">該当なし</div>'}</section>`;
    return `<div class="ds-bar"><div id="bkSide"></div><b>${esc(month())} 月末まで</b></div>
      <p class="bk-memo">承認済みの発生と決済を対応付けます。発生日以降の決済に分割・合算できます。前受金・前払金は売上・費用への振替と対応付けます。仕訳は増えません。</p>
      ${s.initial.amount ? `<div class="ds-bar"><b>${esc(s.initial.year)}年期首　${esc(yen(s.initial.amount))}</b><button class="ds-btn sm" data-act="link-opening">期首の内訳</button></div>` : ""}
      ${s.mismatch ? '<p class="bk-warn">期首明細と残高が一致しません。内訳を確認してください。</p>' : ""}
      ${s.invalid.length ? '<p class="bk-warn">参照先または金額に問題があります。残額は暫定です。該当の消込を解除してください。</p>' : ""}
      ${block(titles[0], s.origins)}
      ${block(titles[1], s.payments)}
      <section class="ds-card"><h3 class="ds-h">消込済み</h3>
      ${[...s.invalid,...s.shown].map((a) => `<div class="bk-link"><div>${esc(a.label || "要確認 " + a.origin + " → " + a.payment)}<div class="bk-memo">${esc(a.note)}</div></div>
        <b>${esc(yen(a.amount))}</b>${a.automatic?"外貨決済":`<button class="ds-btn sm" data-act="link-remove" data-link="${esc(a.id)}">解除</button>`}</div>`).join("") || '<div class="bk-memo">該当なし</div>'}
      ${(raw?.links || []).filter((a) => a.account === account && a.cancelled).map((a) => `<p class="bk-memo">解除済み　${esc(a.origin)} → ${esc(a.payment)}　${esc(yen(a.amount))}　${esc(a.cancelled.reason)}</p>`).join("")}</section>`;
  }
  function mount() {
    DSUI.seg(document.getElementById("bkSide"), {value:account,items:Object.keys(sides).map(value=>({value,label:value})),onChange:v=>{ account=v; draw(); }});
  }
  async function save(change) {
    const next = structuredClone(raw || { v:1, links:[] });
    change(next.links,next);
    try { await DayShirube.call("store.set", { ...ref, value:next, expected:raw }); }
    catch (err) { await reload(); draw(); throw new Error("保存できませんでした。閉じて再確認してください。" + err.message); }
    raw = next;
    draw();
  }
  async function click(el) {
    const s = state();
    if (el.dataset.act==="link-opening") {
      const {year,amount,items}=s.initial;
      const prefix="opening:"+year+":"+account+":";
      if (links().some(x=>x.origin.startsWith(prefix)||x.payment.startsWith(prefix))) throw new Error("先に期首明細の消込を解除してください");
      return DSUI.dialog({title:account+"の期首内訳",body:year+"年の期首残高 "+yen(amount)+" に合わせてください。",
        ok:"内訳を保存",fields:[{name:"detail",type:"textarea",label:"1行に金額と相手先・請求番号を空白区切りで入力",rows:5,required:true,
          value:items.map(x=>x.amount+" "+x.partner).join("\n")}],
        onSave:async v=>{
          const details=v.detail.trim().split(/\r?\n/).map(line=>{
            const m=line.trim().match(/^(-?\d+)\s+(.+)$/);
            if (!m || !Number.isSafeInteger(+m[1]) || !+m[1] || Math.sign(+m[1])!==Math.sign(amount))
              throw new Error("残高と同じ符号の整数円と相手先を入力してください");
            return {amount:+m[1],partner:m[2].trim()};
          });
          if (details.reduce((n,x)=>n+x.amount,0)!==amount) throw new Error("内訳の合計が期首残高と一致しません");
          await save((links,next)=>{
            ((next.opening ||= {})[year] ||= {})[account]=details;
            (next.openingHistory ||= []).push({year,account,before:items,at:new Date().toISOString()});
          });
        }});
    }
    if (el.dataset.act === "link-remove") {
      const reason = await DSUI.ask({title:"消込を解除",label:"解除理由",singleLine:true});
      if (!reason?.trim()) return;
      return save((items) => { items.find(a=>a.id===el.dataset.link).cancelled={reason:reason.trim(),at:new Date().toISOString(),by:"screen"}; });
    }
    const o = s.origins.find(e=>e.id===el.dataset.origin);
    if (el.dataset.act==="link-fx" && o?.fx)
      return DSUI.chat(`会計帳簿の外貨決済を試算して。元仕訳は${o.id}。決済日、外貨額、換算根拠とレートまたは確定円額を確認し、為替差額と決済後の残額を見せて。まだ登録しないで。`);
    const options = candidates(s,o);
    let failed = false;
    await DSUI.dialog({title:account+"の消込",body:label(o)+"　割当可能 "+yen(o.available),ok:"消込を保存",fields:[
      {name:"payment",type:"select",label:["前受金","前払金"].includes(account)?"振替の仕訳":"決済の仕訳",options:options.map(p=>({value:p.id,label:label(p)+"　残り "+yen(p.available)})),value:options[0].id},
      {name:"amount",label:"今回の消込額（円）",type:"number",min:1,step:1,required:true,value:Math.min(o.available,options[0].available)},
      {name:"note",label:"確認した明細・請求番号など",required:true,maxlength:120}
    ],onSave:async v=>{
      if (failed) throw new Error("閉じてやり直してください");
      const p = options.find(e=>e.id===v.payment);
      if (!p || !Number.isSafeInteger(v.amount) || v.amount<1 || v.amount>Math.min(o.available,p.available)) throw new Error("発生・決済の両方の残額以内で入力してください");
      failed = true;
      for (const e of [o,p]) {
        if (e.opening) {
          const latest=await DayShirube.call("store.get");
          if (JSON.stringify(latest?.opening)!==JSON.stringify(settings().opening)) throw new Error("期首残高が変わりました。開き直してください");
          continue;
        }
        const r = await DayShirube.call("store.get",{group:"journal",key:e.date.slice(0,7)});
        const cur = r?.entries.find(x=>x.id===e.id);
        if (!cur || cur.reverses || cur.reversed_by || ["date","amount","dr","cr","status","partner","memo"].some(k=>cur[k]!==e[k])) {
          await reload(); draw(); throw new Error("仕訳が変わりました。閉じて再確認してください");
        }
      }
      await save(items=>items.push({id:Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"),account,origin:o.id,payment:p.id,amount:v.amount,note:v.note.trim(),at:new Date().toISOString(),by:"screen"}));
    }});
  }
  const review = (key=month()) => Object.keys(sides).map(n=>[n,build(all(),key,n,links())]);
  return {load,view,mount,click,used,build,review};
};
