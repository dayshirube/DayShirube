// Only a projection is read here. The archive, recovery keys and originals stay outside the frame.
window.BKFilingView = (ctx, blockers) => {
  const { esc, yen } = DSUI;
  const categories = {copy:"申告書の控え", notice:"受信通知", payment:"納付資料", refund:"還付資料"};
  const results = {unknown:"未確認", accepted:"受付確認済み", error:"受付エラー"};
  const payments = {due:"納付予定", paid:"納付済額", expected:"還付予定", received:"還付済額", none:"納付なし"};
  const valid = id => /^[a-f0-9]{24}$/.test(id);
  const unique = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), x=>x.toString(16).padStart(2,"0")).join("");
  const select = (name, label, map) => ({name, label, type:"select", required:true,
    options:Object.entries(map).map(([value,label])=>({value,label}))});
  const name = r => (r.kind === "unlinked" ? "帳簿未対応" : r.parent ? "訂正版" : "提出用") + " " + r.id.slice(0,8);
  const time = s => new Date(s).toLocaleString("ja-JP", {timeZone:"Asia/Tokyo",dateStyle:"short",timeStyle:"short"});
  const button = (act, text, extra="") => `<button type="button" class="ds-btn sm" data-act="ret-file-${act}" ${extra}>${esc(text)}</button>`;
  const draft = (task, cmd) => DSUI.chat(`会計帳簿の申告記録で${task}。bookkeeping の ledger.py filing ${cmd} を使ってください。対象の版を変えず、記録の本文・受付番号・鍵はチャットに出さないでください。申告送信・納付や仕訳の変更は不要です。`, {draft:true});
  let records = [], error = "", selected = "", target = "current";
  const forYear = year => records.filter(r=>r.year === year);
  async function load() {
    const group = "filing";
    try {
      const list = [];
      for (const key of Object.keys(await DayShirube.call("store.list",{group}) || {})) {
        const r = await DayShirube.call("store.get",{group,key});
        if (!valid(key) || r?.id !== key || !Array.isArray(r.events) || r.events.some(e=>!valid(e.id)) ||
            (r.kind !== "unlinked" && !r.fields)) throw Error();
        list.push(r);
      }
      records = list.sort((a,b)=>b.at.localeCompare(a.at));
      error = "";
    } catch { records = []; error = "保存した版の一覧を読み込めません。再作成を依頼してください。"; }
  }
  function state(r) {
    const cancelled = new Set(r.events.filter(e=>e.kind==="cancel").map(e=>e.target));
    const active = r.events.filter(e=>!cancelled.has(e.id) && e.kind!=="cancel");
    const last = (kind) => active.filter(e=>e.kind===kind).at(-1);
    const has = code => active.some(e=>e.kind==="attach" && e.category===code);
    const result = last("result"), sent = last("submit");
    const submission = !sent ? "送信未記録" : !result || (result.submission ? result.submission!==sent.id : result.at < sent.at) || (result.result==="accepted" && (result.notice ? !active.some(e=>e.id===result.notice) : !has("notice")))
      ? "受付未確認" : results[result.result];
    const plan = active.filter(e=>["due","expected","none"].includes(e.category)).at(-1);
    const total = cat=>active.filter(e=>e.category===cat).reduce((sum,e)=>sum+e.amount,0);
    const paid = total("paid"), received = total("received");
    let status = "納付・還付未確認";
    if (plan?.category === "none") status = paid || received ? "精算記録を要確認" : "納付なし";
    else if (plan) {
      const due = plan.category==="due", gap = plan.amount - (due ? paid : received);
      status = gap < 0 ? "予定額超過 " + yen(-gap) : (due ? "納付" : "還付") + (gap ? "残り " + yen(gap) : "完了");
    } else if (paid || received) status = "納付 " + yen(paid) + "・還付 " + yen(received);
    const outstanding=plan?.category==="due"?Math.max(0,plan.amount-paid):
      plan?.category==="expected"?-Math.max(0,plan.amount-received):plan?0:null;
    return {outstanding,cancelled, sent, has, submission, accepted:submission===results.accepted,
      due:plan?.category==="due"?plan.amount-paid:0, summary:[submission,has("copy")?"控えあり":"控え未保存",has("notice")?"通知あり":"通知未保存",status].join(" ／ ")};
  }
  function label(e) {
    if (e.kind==="submit") return "送信 " + time(e.date);
    if (e.kind==="settle") return e.date + " " + payments[e.category] + " " + yen(e.amount);
    if (e.kind==="result") return results[e.result];
    if (e.kind==="cancel") return "記録を取り消し " + String(e.target).slice(0,8);
    return categories[e.category] || "資料";
  }
  function detail(v, list, r, saved, disabled) {
    const s = state(v);
    const history = v.events.map(e=>`<div class="bk-file-line"><span>${esc(label(e))} <small>${esc(e.id.slice(0,8))}</small></span>
      ${s.cancelled.has(e.id) ? "取消済み" : e.kind==="cancel" ? "" : `<div class="bk-actions">${e.kind==="attach"?button("extract","原本の取り出し",`data-event="${e.id}"`):""}${button("cancel","取り消す",`data-event="${e.id}"`)}</div>`}</div>`).join("");
    const actions = `<p>${esc(s.summary)}</p><div class="bk-actions">${s.sent?"":button("submit","送信を記録")}${button("attach","資料を追加")}${s.sent?button("result","受付結果を記録"):""}${button("settle","納付・還付を記録")}</div>
      ${history?`<details><summary>記録と取り消し（${v.events.length}件）</summary>${history}</details>`:""}`;
    if (!v.fields) return actions;
    const others = list.filter(x=>x.fields && x.id!==v.id);
    const other = others.find(x=>x.id===target);
    const next = other?.fields || BKFiling.fields(r,saved);
    const changes = BKFiling.changes(v.fields,next);
    const money = n => n == null ? "欄なし" : yen(n);
    const options = others.map(x=>`<option value="${x.id}" ${other===x?"selected":""}>${esc(name(x))}</option>`).join("");
    const diff = changes.map(x=>`<div class="bk-file-line"><span>${esc(x.label)}</span><span>${esc(money(x.before))} → ${esc(money(x.after))} <b>（${x.delta>0?"+":""}${esc(yen(x.delta))}）</b></span></div>`).join("");
    return `<div class="bk-file-info">${esc(time(v.at))} 保存${v.parent?" ／ 元の版 "+esc(v.parent.slice(0,8)):""}<br>控除前所得 <b>${esc(money(v.fields["控除前所得"]))}</b>　期末資産 <b>${esc(money(v.fields["期末資産合計"]))}</b></div>
      ${actions}
      <details><summary>保存した金額を見る</summary>${Object.entries(v.fields).filter(([,n])=>n!==0).map(([k,n])=>`<div class="bk-file-line">${esc(k)}<b>${esc(yen(n))}</b></div>`).join("")}<p class="bk-memo">0円の欄は省略しています。</p>${button("show","当時の帳簿を確認する")}</details>
      <div class="bk-file-compare"><b>金額の比較</b><label>比較先　<select class="ds-input" id="bk-file-target"><option value="current">現在の帳簿</option>${options}</select></label></div>
      ${!other && !r.ready?'<p class="bk-low">現在の帳簿に要修正の項目があります。差額は暫定です。</p>':""}
      ${diff||'<p class="bk-memo">比較した金額はすべて一致しています。</p>'}
      <div class="bk-actions">${button("diff","仕訳の差も調べる")}${button("revise","この版から訂正版を保存",disabled)}</div>`;
  }
  function view(r, saved) {
    const list = forYear(r.year), v = list.find(x=>x.id===selected) || list[0];
    const reasons = blockers(r,saved,ctx.seal()), off = reasons.length || error ? "disabled" : "";
    return `<section class="bk-filing"><div class="ds-bar"><div class="ds-h">提出と訂正</div><span class="ds-spacer"></span>${DSUI.refresh("再読込",{data:{act:"ret-file-reload"}})}</div>
      <p class="bk-memo">提出前に帳簿を保存し、送信後に使った版へ記録を追加します。保存・記録はチャットで依頼を送信し、完了後に再読み込みしてください。</p>
      ${reasons.length?`<ul class="bk-memo">${reasons.map(x=>"<li>"+esc(x)+"</li>").join("")}</ul>`:""}
      <div class="bk-actions">${button("freeze","提出用の版を保存",off)}${button("unlinked","版のない提出を記録")}</div>
      ${error?`<p class="bk-low">${esc(error)}</p>`:""}
      ${v?`<label>保存した版　<select id="bk-file-source" class="ds-input">${list.map(x=>`<option value="${x.id}" ${v===x?"selected":""}>${esc(name(x)+"　"+time(x.at))}</option>`).join("")}</select></label>${detail(v,list,r,saved,off)}`:""}
      <details><summary>一覧が見つからないとき</summary>${button("rebuild","保存記録から一覧を再作成")}</details></section>`;
  }
  document.addEventListener("change", e=>{
    if(e.target.id==="bk-file-source"){selected=e.target.value; target="current";ctx.draw();}
    if(e.target.id==="bk-file-target"){target=e.target.value;ctx.draw();}
  });
  async function click(act, el, r, saved) {
    const year=r.year, list=forYear(year), v=list.find(x=>x.id===selected)||list[0];
    const id=v?.id, op=" --op "+unique();
    if(act==="reload"){await ctx.reload();ctx.draw();return;}
    if(act==="rebuild") return draft("一覧を再作成して", "rebuild "+year);
    if(act==="unlinked") return draft("提出の記録先を帳簿未対応で作って。送信日時は後で記録します","unlinked "+year+op);
    if(act==="freeze" || act==="revise"){
      if(blockers(r,saved,ctx.seal()).length || error) return;
      const parent=act==="revise" ? v : null;
      if(!crypto.subtle) return DSUI.chat("会計帳簿の"+year+"年分の提出用の版を保存したい。filing preview で確認内容を示して私の回答を待ってください。"+(parent?"元の版は "+parent.id:""),{draft:true});
      const token=await BKFiling.token(year,ctx.settings(),ctx.months(),saved);
      const ok=await DSUI.dialog({title:year+"年分　"+(parent?name(parent)+" の訂正版":"提出用の版"),
        body:`控除前所得 ${yen(r.totals["㊸"])}、期末資産 ${yen(r.bs.total.assetsClose)}、控除の選択 ${yen(saved.deduction)}。${r.startup_zero?"開業費の償却は0円。":""}${r.issues.map(i=>i.text).join(" ")} 明細と様式も確認してください。申告は送信されません。`,
        fields:[{type:"check",name:"confirmed",label:"明細と様式を確認した"}], validate:x=>!x.confirmed?"確認後にチェックしてください":"",ok:"保存を依頼"});
      if(ok) return draft("確認した帳簿を暗号化して"+(parent?"訂正版":"提出用の版")+"として保存して。確認値が違えば中止して","freeze "+year+" "+token+(parent?" --parent "+id:""));
      return;
    }
    if(!v) return;
    const base=year+" "+id, event=v.events.find(e=>e.id===el.dataset.event);
    if(act==="show") return draft("当時の帳簿を検証し、決算書の金額を教えて","show "+base);
    if(act==="diff") return draft("金額・仕訳の追加、取消、変更を比較して","diff "+base+" "+(list.some(x=>x.id===target&&x.id!==id&&x.fields)?target:"current"));
    if(act==="extract" && event) return draft("指定した原本のみをこの端末に取り出して。内容は表示しないで","extract "+base+" "+event.id);
    if(act==="cancel" && event) {
      const value=await DSUI.dialog({title:"記録の取り消し",body:label(event)+"。元の記録と原本は残ります。",
        fields:[select("reason","取り消し理由",{mistake:"入力誤り",duplicate:"重複",wrong:"対象の取り違え"})],ok:"取り消しを依頼"});
      if(value) return draft("元を残して記録を取り消して","cancel "+base+" "+event.id+" "+({mistake:"入力誤り",duplicate:"重複",wrong:"対象の取り違え"})[value.reason]+op);
      return;
    }
    const date={type:"date",name:"date",label:"日付",required:true};
    const forms={
      submit:["送信を記録",[date,{type:"time",name:"time",label:"送信時刻（日本時間）",required:true}]],
      result:["通知で確認した結果",[select("result","受付結果",results)]],
      attach:["提出資料を追加",[select("category","資料の種類",categories)]],
      settle:["納付・還付を記録",[date,select("category","区分",payments),{name:"amount",label:"金額（円）",type:"number",step:1,min:0,required:true}]]
    };
    if(!forms[act])return;
    const [title,fields]=forms[act];
    const values=await DSUI.dialog({title,fields,ok:"記録を依頼",body:year+"年分　"+name(v)+(act==="submit"&&v.fields?"　保存時の所得 "+yen(v.fields["控除前所得"])+" ／ 現在 "+yen(r.totals["㊸"])+"。送信した版を確認してください。":""),
      validate:x=>act==="settle"&&((x.category==="none")!==(Number(x.amount)===0))?"納付なしは0円、ほかは正の金額にしてください":""});
    if(!values)return;
    const arg={submit:values.date+"T"+values.time+"+09:00",result:values.result,attach:values.category+" <原本>",settle:values.date+" "+values.category+" "+Number(values.amount)}[act];
    return draft(title+"をお願いします"+(act==="attach"?"。年分と対象のローカルファイルを私に確認して。資料の中身は読まないで":""),act+" "+base+" "+arg+op);
  }
  const review = year => {
    const latest=forYear(year)[0];
    return {error,latest:latest?state(latest):null};
  };
  return {view,load,click,review};
};
