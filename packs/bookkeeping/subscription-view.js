// Only this register is writable here. Journal entries require the usual approval flow.
window.BKSubscriptionView = ({current,settings,all,draw,reload})=>{
  const {esc}=DSUI, S=BKSubscriptions, store={group:"subscriptions",key:"register"};
  let raw=null;
  async function load() {
    try { raw=await DayShirube.call("store.get",store)??null; }
    catch { raw={error:true}; }
  }
  const items=()=>raw?.items||[];
  const pair=(key,value)=>`<div><dt>${key}</dt><dd>${esc(value||"—")}</dd></div>`;
  function card(r) {
    const {c,amount,annual,due,checked,status}=r, yearly=c.cycle==="yearly";
    const money=n=>S.money(n,c.currency);
    const tone=status==="契約額と一致"?"bk-match":["明細未確認","記帳漏れ候補","契約を特定できません","契約額と差あり","複数の仕訳"].includes(status)?"bk-warn":"bk-memo";
    return `<article class="ds-card bk-sub">
      <div class="ds-bar"><strong>${esc(c.name)}</strong><span class="${tone}">${esc(status)}</span><span class="ds-spacer"></span>
        <button class="ds-btn sm ghost" data-act="sub-edit" data-id="${c.id}">編集</button></div>
      <div class="bk-memo">${esc(c.partner)}${c.keyword?" ・ 摘要に「"+esc(c.keyword)+"」":""}　利用 ${esc(c.start)} 〜 ${esc(c.end||"継続中")}
      ${c.pauseFrom?"　休止 "+esc(c.pauseFrom)+" 〜 "+esc(c.pauseTo||"再開未定"):""}</div>
      <dl>${pair(yearly?"年払い":"月払い",money(amount))}${pair("次回更新",r.renew)}${pair("次回支払",r.next)}
        ${pair("年間予定（"+r.schedule.length+"回）",money(annual))}</dl>
      <div class="bk-memo">年内の記帳額　${money(r.booked)}（支払予定月の承認済み仕訳）</div>
      ${yearly?'<p class="bk-memo">月割りの目安　約 '+money(Math.round(amount/12))+' ／ 月（仕訳には反映しません）</p>':""}
      ${due?`<div class="bk-sub-result"><span>支払予定　${due}</span>
        ${r.hits.map(b=>"<span>"+(b.pending?"承認待ち":"記帳済み")+"　"+esc(S.describe(b))+"</span>").join("")}
        ${!r.ambiguous&&(["明細未確認","記帳漏れ候補"].includes(status)||checked)?
          `<button class="ds-btn sm" data-act="sub-check" data-id="${c.id}">${checked?"明細確認を取り消す":"明細を確認済みにする"}</button>`:""}
      </div>`:""}
      </article>`;
  }
  function view() {
    if(!S.valid(raw))return '<p class="bk-warn">契約台帳を読み込めません。再試行しても直らないときは台帳を確認してください。</p><button class="ds-btn" data-act="sub-refresh">再試行</button>';
    const ym=current(), {rows,base,alerts}=S.report({ym,settings:settings(),all:all(),subscriptions:raw});
    const totals=new Map();
    for(const r of rows)if(r.annual)totals.set(r.c.currency,(totals.get(r.c.currency)||0)+r.annual);
    const annual=[...totals].map(([code,n])=>S.money(n,code)).join("　");
    return `<section class="bk-subs"><div class="ds-card">
      <div class="ds-bar"><div class="ds-h">${ym}　サブスク</div><span class="ds-spacer"></span>
      <button class="ds-btn sm" data-act="monthly">月末点検へ${alerts.length?"（候補 "+alerts.length+"件）":""}</button>
      <button class="ds-btn sm primary" data-act="sub-add">契約を追加</button></div>
      ${rows.length?`<div class="bk-sub-total">${ym.slice(0,4)}年の支払予定合計　<strong>${annual||"予定なし"}</strong></div>`:"<p>契約を追加すると、初回支払日から毎月または毎年の予定を作り、仕訳と照合します。</p>"}
      <p class="bk-memo">次回は ${base} 以降の予定です。年間予定は休止中・終了後の支払を除きます。料金は契約通貨で表示します。</p>
      <details><summary>照合のしかた</summary><p class="bk-memo">同じ月の取引先名・通貨・摘要の指定語で探します。カードは利用時の仕訳、期間配分は支払行を使います。明細に請求があるのに仕訳が見つからないときは、明細を確認済みにしてください。記帳漏れの候補が月末点検に出ます。明細確認や契約の編集で仕訳は変わりません。</p></details>
      </div>${rows.sort((a,b)=>(a.due||"9999").localeCompare(b.due||"9999")).map(card).join("")}</section>`;
  }
  const date=(name,label,required=false)=>({type:"date",name,label,required});
  const fields=[
    {row:[{name:"name",label:"契約名",required:true,maxlength:100},{name:"partner",label:"帳簿の取引先名",required:true,maxlength:100}]},
    {name:"keyword",label:"摘要に含む語（任意）",hint:"同じ取引先に複数の契約があるときは、別々の語を指定します。",maxlength:100},
    {row:[{name:"amount",label:"1回の契約額",inputmode:"decimal",required:true},
      {name:"currency",label:"通貨",type:"select",options:S.currencies.map(value=>({value}))},
      {name:"cycle",label:"周期",type:"select",options:[{value:"monthly",label:"月払い"},{value:"yearly",label:"年払い"}]}]},
    {row:[date("start","利用開始日（更新の基準）",true),date("first","初回支払日",true)]},
    date("end","利用終了日（当日を含む）"),
    {row:[date("pauseFrom","休止開始日"),date("pauseTo","休止最終日（空欄で継続）")]}
  ];
  async function click(el) {
    if(el.dataset.act==="sub-refresh")return reload();
    if(!S.valid(raw))return;
    const before=raw, old=items().find(c=>c.id===el.dataset.id), ym=current();
    async function save(item) {
      if(before!==raw)throw Error("契約台帳が変わりました。開き直してください。");
      const updated=old?items().map(c=>c===old?item:c).filter(Boolean):[...items(),item];
      const value={v:1,items:updated};
      if(!S.valid(value))throw Error("契約内容を確認してください。");
      try { await DayShirube.call("store.set",{...store,value,expected:before}); }
      catch { await reload(); throw Error("保存できませんでした。最新の契約を確認して開き直してください。"); }
      raw=value;
      draw();
    }
    if(el.dataset.act==="sub-check"&&old) {
      const checked=new Set(old.checked||[]);
      if(checked.has(ym))checked.delete(ym);
      else checked.add(ym);
      return save({...old,checked:[...checked].sort()});
    }
    if(!old&&el.dataset.act!=="sub-add")return;
    const id=old?.id||Array.from(crypto.getRandomValues(new Uint8Array(12)),x=>x.toString(16).padStart(2,"0")).join("");
    await DSUI.dialog({title:old?"契約を編集":"契約を追加",ok:"保存",fields,values:old||{},
      body:old?"編集は過去の予定にも反映されます。料金が変わる場合は旧契約を終了し、新しい契約を追加してください。":"契約は照合だけに使います。カード番号やパスワードは入力しないでください。",
      more:old?{label:"登録を削除",danger:true,confirm:"この契約の全期間の予定と明細確認を削除します。仕訳とタスクは残ります。解約の場合は利用終了日を入力してください。削除しますか？"}:undefined,
      onMore:()=>save(null),
      validate:v=>S.validate({...v,id}),
      onSave:v=>{
        const same=old&&["partner","keyword","cycle","currency","amount","first"].every(k=>String(old[k]??"")===v[k]);
        return save({...v,id,checked:same?old.checked||[]:[]});
      }});
  }
  return {load,record:()=>raw,view,click};
};
