/* 編集欄は本体の描き直しで入力が消えないよう、画面の外の枠に置く。ふつうの入力は部品（DSUI.dialog）、写真・アルバムは下の modal。 */
window.TravelForms = (() => {
  "use strict";
  const { esc } = DSUI;   // エスケープ・日付は部品（DSUI）から
  const M = TravelModel;
  function modal({title,fields,accept,onSave,onRemove,hint}) {
    if (document.querySelector(".tr-dialog[open]")) return;
    const opener = document.activeElement, dlg=document.createElement("dialog");
    dlg.className="tr-dialog"; dlg.setAttribute("aria-labelledby","tr-form-title");
    dlg.innerHTML='<form><header><h2 id="tr-form-title">'+esc(title)+'</h2><button type="button" aria-label="'+tr("閉じる")+'" data-close>×</button></header>'+(hint?'<p class="tr-hint">'+esc(hint)+'</p>':'')+'<div class="tr-fields">'+fields+'</div><p class="tr-form-error" role="alert"></p><footer>'+(onRemove?'<button type="button" class="tr-del" data-remove>'+tr("削除")+'</button>':'')+'<button type="button" class="tr-btn" data-close>'+tr("キャンセル")+'</button><button class="tr-btn tr-primary" type="submit">'+esc(accept)+'</button></footer></form>';
    document.body.append(dlg);
    const form=dlg.querySelector("form"), error=dlg.querySelector("[role=alert]"); let busy=false;
    dlg.addEventListener("close",()=>{dlg.remove(); if(opener?.isConnected) opener.focus({preventScroll:true}); else document.querySelector('.tr-work h2, .tr-home h2')?.focus({preventScroll:true});},{once:true});
    dlg.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
    dlg.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>{if(!busy)dlg.close();});
    async function submit(fn) {
      if(busy)return;
      busy=true; error.textContent="";
      const controls=[...form.querySelectorAll("button")]; controls.forEach(b=>b.disabled=true);
      try {await fn(); dlg.close();}
      catch(e){error.textContent=e.message || String(e);}
      finally {busy=false; controls.forEach(b=>b.disabled=false);}
    }
    form.onsubmit=e=>{e.preventDefault(); const data=Object.fromEntries(new FormData(form)); submit(()=>onSave(data));};
    const remove=dlg.querySelector("[data-remove]");
    // 消す・外す前に確かめる（部品 DSUI.confirm）。ボタンの文字は呼び出し元が変えることがある（写真を外す・見本の表紙に戻す）
    if(remove)remove.onclick=async()=>{
      if(busy)return;
      const label=remove.textContent.trim();
      if(await DSUI.confirm(label===tr("削除")?tr("削除しますか？"):tr("{0}？", {0: label}),{ok:label,danger:true}))submit(onRemove);
    };
    dlg.showModal();
    return dlg;
  }
  // ---- 入力の枠は部品（DSUI.dialog）。保存は onSave で待ち、失敗したら枠を開いたままエラーを出す。写真・アルバムは上の modal ----
  const inp = (label, name, value, type = "text", o = {}) => ({ label, name, value: value ?? "", type, ...o });
  const txt = (label, name, value, o = {}) => ({ label, name, value: value ?? "", type: "textarea", ...o });
  const sel = (label, name, value, items) => ({ label, name, value: value ?? "", type: "select", options: items.map(([v, l]) => ({ value: v, label: l })) });
  const num = (v) => v == null || v === "" ? null : Number(v);
  function form({ title, hint, fields, accept, onSave, onRemove, focus }) {
    if (document.querySelector(".tr-dialog[open], .ds-modal")) return;
    return DSUI.dialog({ title, body: hint, fields, ok: accept, onSave, focus, wide: true,
      more: onRemove ? { label: tr("削除"), danger: true, confirm: tr("削除しますか？") } : undefined, onMore: onRemove ? () => onRemove() : undefined });
  }
  function trip(t,save,creating) {
    const filled = t.currency !== "JPY" && t.items.some(i=>i.amount>0 && !i.priceCurrency);
    const fields=[inp(tr("旅の名前"),"title",t.title,"text",{required:true,maxlength:160,placeholder:tr("例　春の瀬戸内めぐり")}),
      {row:[inp(tr("行き先"),"destination",t.destination,"text",{maxlength:240,placeholder:tr("未定でも可")}),inp(tr("出発日"),"start",t.start,"date")]},
      {row:[inp(tr("旅行日数"),"days",t.days,"number",{min:1,max:366,step:1,required:true}),inp(tr("人数"),"travelers",t.travelers,"number",{min:1,max:999,step:1,required:true})]},
      {row:[inp(tr("旅行全体の予算（円）"),"budget",t.budget,"number",{min:0,step:1,placeholder:tr("未設定")}),
        inp(tr("現地通貨（3文字）"),"currency",t.currency,"text",{required:true,maxlength:3,pattern:"[A-Za-z]{3}",suggest:["JPY","EUR","KRW","USD","GBP","TWD","THB","AUD","CHF","CNY","SGD","CAD","NZD","HKD","INR","VND","IDR"]})]},
      txt(tr("旅のメモ"),"notes",t.notes),
      sel(tr("保存した旅の分類"),"collection",t.collection||"auto",[["auto",tr("日程から自動で決める")],["past",tr("過去の旅")],["planned",tr("旅の予定")]])];
    return form({title:creating?tr("新しい旅をつくる"):tr("旅の基本情報"),fields,accept:creating?tr("この内容で旅をつくる"):tr("変更を保存"),onSave:async d=>{
      const currency=d.currency.trim().toUpperCase();
      if(!d.title.trim())throw Error(tr("旅の名前を入力してください。"));
      if(d.days<Math.max(1,...t.items.map(i=>i.day)))throw Error(tr("短くする日にも予定があります。先に予定を別の日か候補に移してください。"));
      if(currency!==t.currency && filled)throw Error(tr("{0}で入力した費用があります。該当する金額を空欄にしてから通貨を変えてください。", {0: t.currency}));
      const items = t.currency === "JPY" && currency !== "JPY"
        ? t.items.map(i => i.amount == null ? i : {...i, priceCurrency: "JPY"}) : t.items;
      await save({...t,...d,title:d.title.trim(),currency,items,days:d.days,travelers:d.travelers,budget:num(d.budget),fx:currency===t.currency?t.fx:null});
    }});
  }
  const modes=()=>[tr("徒歩"),tr("鉄道"),tr("地下鉄"),tr("バス"),tr("飛行機"),tr("船"),tr("車"),tr("自転車"),tr("タクシー")];
  function item(t,i,save,remove) {
    const days=[[0,tr("候補リスト")],...M.dayList(t).map(d=>[d,M.text.day(d)+" "+M.dayName(t,d)])];
    const fields=[inp(tr("予定・候補の名前"),"name",i.name,"text",{required:true,maxlength:180,placeholder:tr("例　駅からホテルまで")}),
      {row:[sel(tr("種類"),"kind",i.kind,Object.entries(M.kinds)),sel(tr("入れる日"),"day",i.day,days)]},
      {row:[inp(tr("現地時刻"),"time",i.time,"time"),inp(M.word("終了時刻"),"end",i.end,"time")]},
      inp(tr("場所・区間"),"place",i.place,"text",{placeholder:tr("例　空港 → 中央駅")}),
      {row:[inp(t.currency==="JPY"?tr("費用（円・全員分）"):tr("費用（全員分）"),"amount",i.amount,"number",{min:0,placeholder:M.word("未入力"),inputmode:"decimal"}),
        ...(t.currency==="JPY"?[]:[sel(tr("支払通貨"),"priceCurrency",i.priceCurrency||"",[["",tr("{0}（現地通貨）", {0: t.currency})],["JPY",tr("JPY（日本円）")]])])]},
      inp(tr("乗り物（移動の予定）"),"mode",i.mode,"text",{placeholder:tr("例　地下鉄・路面電車"),suggest:modes()}),
      {row:[inp(tr("前の予定からの移動（分）"),"moveMin",i.moveMin,"number",{min:0,max:1440,step:1,placeholder:M.word("未入力")}),
        inp(tr("前の予定からの移動手段"),"moveBy",i.moveBy,"text",{maxlength:120,placeholder:tr("例　徒歩"),suggest:modes()})]},
      txt(tr("メモ"),"note",i.note),inp(tr("参照先（公式サイト・宿のページなど）"),"url",i.url,"url",{placeholder:"https://…"}),
      {group:M.word("予約"),open:!!(i.booking||i.bookingRef||i.cancelBy||["stay","move"].includes(i.kind)),fields:[
        sel(tr("予約の状態"),"booking",i.booking||"",Object.entries(M.bookings).map(([k,v])=>[k,k?v:tr("未確認")])),
        {row:[inp(tr("予約番号・確認コード"),"bookingRef",i.bookingRef,"text",{maxlength:120,autocomplete:"off"}),inp(tr("無料キャンセルの期限"),"cancelBy",i.cancelBy,"date")]}]},
      {group:tr("住所・利用時間・休業日"),open:!!(i.address||i.hours||i.closed||i.hoursChecked||i.hoursUrl),fields:[
        inp(tr("住所・乗降場所"),"address",i.address,"text",{maxlength:500,placeholder:tr("例　町名と番地、乗車する駅")}),
        txt(tr("営業時間・チェックイン・運行時間"),"hours",i.hours,{maxlength:1000,placeholder:tr("例　平日11〜15時、土曜は昼のみ")}),
        {row:[inp(tr("休業・運休日"),"closed",i.closed,"text",{maxlength:500,placeholder:tr("例　月曜・年末年始")}),inp(tr("現地情報の確認日"),"hoursChecked",i.hoursChecked,"date")]},
        inp(tr("現地情報の出典URL"),"hoursUrl",i.hoursUrl,"url",{maxlength:2048,placeholder:tr("営業時間や休業日を確認した公式ページ")})]},
      {group:tr("地図に載せる座標"),open:M.placed(i),fields:[{row:[inp(tr("緯度"),"lat",i.lat,"number",{min:-90,max:90}),inp(tr("経度"),"lon",i.lon,"number",{min:-180,max:180})]}]}];
    return form({title:remove?tr("予定・候補を編集"):tr("予定・候補を追加"),fields,accept:tr("保存する"),onRemove:remove,onSave:d=>{
      if(!d.name.trim())throw Error(tr("名前を入力してください。"));
      if((d.lat==null)!==(d.lon==null))throw Error(tr("緯度と経度を両方入力してください。"));
      if(d.end&&d.time&&d.end<d.time)throw Error(tr("終了時刻は開始の現地時刻より後にしてください。"));
      return save({...i,...d,id:i.id||crypto.randomUUID(),name:d.name.trim(),day:Number(d.day),lat:num(d.lat),lon:num(d.lon),amount:num(d.amount),moveMin:num(d.moveMin),moveBy:d.moveBy.trim(),priceCurrency:t.currency==="JPY"?(i.priceCurrency||null):(d.priceCurrency||null)});
    }});
  }
  function guide(g,save,remove) {
    return form({title:remove?tr("現地ガイドを編集"):tr("現地ガイドに追加"),accept:tr("保存する"),onRemove:remove,fields:[
      inp(tr("見出し"),"title",g.title,"text",{required:true}),
      {row:[sel(tr("分類"),"kind",g.kind||"culture",Object.entries(M.guides)),inp(tr("出典の確認日"),"checked",g.checked,"date")]},
      txt(tr("旅先で覚えておきたいこと"),"note",g.note,{required:true}),inp(tr("参照先"),"url",g.url,"url",{placeholder:"https://…"})],
      onSave:d=>save({...g,...d,id:g.id||crypto.randomUUID()})});
  }
  function prep(t,r,save,remove) {
    return form({title:remove?tr("準備を編集"):tr("準備を追加"),accept:tr("保存する"),onRemove:remove,fields:[
      inp(tr("内容"),"title",r.title,"text",{required:true,maxlength:180,placeholder:tr("例　海外旅行保険を決める")}),
      {row:[sel(tr("分類"),"kind",r.kind||"todo",[["todo",tr("出発前にやること")],["pack",tr("持ち物")]]),inp(tr("期限"),"due",r.due,"date")]},
      txt(tr("メモ"),"note",r.note,{maxlength:2000})],
      onSave:d=>{
        if(!d.title.trim())throw Error(tr("内容を入力してください。"));
        return save({done:false,task:"",...r,...d,title:d.title.trim(),id:r.id||crypto.randomUUID()});
      }});
  }
  // 割り勘：払った人と割る人（既定は全員）。メンバーが2人以上のときだけ出す。
  function payers(t,r) {
    const members=t.members||[];
    if(members.length<2)return [];
    return [sel(tr("払った人"),"paidBy",r.paidBy||"",[["",tr("（共同の財布・精算しない）")],...members.map(m=>[m,m])]),
      {name:"split",label:tr("割る人"),type:"checks",value:r.split?.length?r.split:members,options:members.map(m=>({value:m,label:m}))}];
  }
  function members(t,save) {
    const used=new Set([...(t.spend||[]).flatMap(s=>[s.paidBy,...(s.split||[])]),...(t.settlements||[]).flatMap(d=>[d.from,d.to])].filter(Boolean));
    return form({title:tr("一緒に行くメンバー"),accept:tr("保存する"),hint:tr("1行に1人。割り勘の「払った人」「割る人」に使います。"),
      fields:[txt(tr("メンバー"),"members",(t.members||[]).join("\n"),{rows:5,placeholder:tr("例\n田中\n佐藤")})],
      onSave:d=>{
        const names=d.members.split("\n").map(x=>x.trim()).filter(Boolean);
        if(new Set(names).size!==names.length)throw Error(tr("同じ名前が2回あります。"));
        if(names.some(x=>x.length>40))throw Error(tr("名前は40文字までにしてください。"));
        const gone=[...used].filter(x=>!names.includes(x));
        if(gone.length)throw Error(tr("{0} さんの支出・精算の記録があります。先にその記録を直してください。", {0: gone.join(tr("・"))}));
        return save(names);
      }});
  }
  function spend(t,r,save,remove) {
    const days=[[0,tr("出発前・日付なし")],...M.dayList(t).map(d=>[d,M.text.day(d)+" "+M.dayName(t,d)])];
    const items=[["",tr("（紐づけない）")],...t.items.filter(i=>i.day>0).sort((a,b)=>a.day-b.day||(a.time||"99").localeCompare(b.time||"99")).map(i=>[i.id,M.text.day(i.day)+" "+i.name])];
    const fields=[{row:[inp(t.currency==="JPY"?tr("金額（円・全員分）"):tr("金額（全員分）"),"amount",r.amount,"number",{required:true,min:0,inputmode:"decimal"}),
        ...(t.currency==="JPY"?[]:[sel(tr("通貨"),"priceCurrency",r.priceCurrency||"",[["",tr("{0}（現地通貨）", {0: t.currency})],["JPY",tr("JPY（日本円）")]])])]},
      inp(tr("内容"),"title",r.title,"text",{required:true,maxlength:180,placeholder:tr("例　昼食・地下鉄の回数券")}),
      {row:[sel(tr("種類"),"kind",r.kind||"food",Object.entries(TravelCosts.kinds)),sel(M.word("日"),"day",r.day??0,days)]},
      sel(M.word("予定"),"item",r.item||"",items),...payers(t,r),txt(tr("メモ"),"note",r.note,{maxlength:1000})];
    return form({title:remove?tr("支出を編集"):tr("支出を記録"),accept:tr("記録する"),onRemove:remove,fields,focus:"amount",onSave:d=>{
      if(d.amount==null||!(d.amount>=0))throw Error(tr("金額を入力してください。"));
      if(!d.title.trim())throw Error(tr("内容を入力してください。"));
      const members=t.members||[], split=d.split||[];
      if(members.length>=2&&!split.length)throw Error(tr("割る人を1人以上選んでください。"));
      const shares=members.length>=2?{paidBy:d.paidBy||"",split:split.length===members.length?[]:split}:{};
      delete d.split;
      return save({...r,...d,...shares,id:r.id||crypto.randomUUID(),title:d.title.trim(),amount:d.amount,day:Number(d.day),priceCurrency:t.currency==="JPY"?null:(d.priceCurrency||null)});
    }});
  }
  function rate(t,save) {
    const fx=t.fx;
    return form({title:tr("換算レートを入力"),accept:tr("見積に使う"),hint:tr("両替時やカード会社のレートで、旅費の円換算を計算できます。"),fields:[
      {row:[inp(tr("1 {0} あたりの円", {0: t.currency}),"rate",fx?.rate,"number",{required:true,min:0}),inp(tr("レートの基準日"),"date",fx?.date,"date",{required:true})]},
      inp(tr("出典URL"),"source",fx?.source,"url",{placeholder:"https://…"})],
      onSave:d=>{
        if(!(d.rate>0))throw Error(tr("0より大きいレートを入力してください。"));
        return save({currency:t.currency,rate:d.rate,date:d.date,source:d.source});
      }});
  }
  function memory(t,save) {
    return form({title:tr("旅の振り返り"),fields:[txt(tr("旅で覚えておきたいこと"),"memory",t.memory,{maxlength:6000,rows:6})],accept:tr("記録を保存"),
      onSave:values=>save(values.memory.trim())});
  }
  function consult(t,topic,wish="") {
    const subjects={ideas:tr("行き先の候補を探す"),plan:tr("旅程を組む"),compare:tr("行き先を比べる"),prep:tr("出発前の準備と予約を確認する"),budget:tr("費用を見直す"),guide:tr("文化・マナー・法律を調べる")};
    const fields=[sel(tr("相談したいこと"),"topic",topic,Object.entries(subjects)),txt(tr("希望や条件"),"wishes",wish,{placeholder:tr("例　5月に4日間。海が見える静かな街で、1人20万円まで。")})];
    return form({title:tr("AIと旅の相談"),fields,accept:tr("チャットで相談する"),hint:t?tr("「{0}」の相談を新しいチャットで始めます。", {0: t.title}):tr("行きたい場所が決まる前から相談できます。"),onSave:d=>{
      if(d.topic==="ideas")return DSUI.chat('/travel-plan\n'+tr("行き先の候補を探してください。希望に合う行き先を3つほど調べ、写真と出典つきで旅先の候補（travel-plan idea-save）に保存してください。画面の「旅先を探す」に並びます。")+'\n'+tr("希望や条件：{0}", {0: d.wishes.trim()||tr("時期・日数・予算・好きなことを聞いて一緒に決めたい。")}),{title:tr("旅の候補 · {0}", {0: d.wishes.trim().slice(0,20)||tr("行き先探し")})}).then(()=>d);
      const scope=t?.id?tr("保存した旅行 ID {0} を travel-plan load で読み、本人の希望に合わせて提案してください。", {0: t.id}):t?tr("見本の行き先は {0} です。", {0: t.destination}):tr("行き先はまだ決まっていません。");
      return DSUI.chat('/travel-plan\n'+scope+'\n'+tr("相談したいこと：{0}", {0: subjects[d.topic]})+'\n'+tr("希望や条件：{0}", {0: d.wishes.trim()||tr("日数・予算・興味を聞いて一緒に決めたい。")}),{title:tr("旅の相談 · {0}", {0: t?.destination||subjects[d.topic]})}).then(()=>d);
    }});
  }
  return {trip,item,guide,prep,spend,members,rate,consult,modal,memory};
})();
