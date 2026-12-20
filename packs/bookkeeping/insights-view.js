window.BKInsightsView=({read,draw,reload})=>{
  const {esc,yen}=DSUI,I=BKInsights,store={group:"insights",key:"register"};
  const titles={revenue:"収益",expense:"費用",api:"うちAPI原価",profit:"利益"};
  let raw=null,question="",lastMonth="",records=[],suggestions=[];
  async function load(){
    try{raw=await DayShirube.call("store.get",store)??null;}catch{raw={error:true};}
  }
  const data=()=>raw??{v:1,labels:[],rules:[]};
  async function save(value,before){
    if(!I.valid(value)||before!==raw)throw Error("最新の内容を確認してください。");
    try{await DayShirube.call("store.set",{...store,expected:before,value});}
    catch{await reload();throw Error("保存できませんでした。最新の内容を確認して開き直してください。");}
    raw=value;
    draw();
  }
  function amount(title,item,scope){
    return `<details><summary>${esc(title)}　<b>${yen(item.value)}</b></summary>
      <p class="bk-memo">${esc(scope)} ・ 承認済み ・ 逆仕訳を含む純額（${item.lines.length}行）</p>
      ${item.lines.map(r=>{
        const index=records.push(r)-1;
        return `<div class="bk-ins-line"><span>${esc(r.date+" "+r.partner+" "+r.id)}<small>${esc(r.dr+" ／ "+r.cr+"　"+r.project+(r.api?" ・ API":""))}</small></span>
        <b>${yen(title==="利益"&&r.type==="expense"?-r.amount:r.amount)}</b>
        <button data-act="ins-label" data-i="${index}" class="ds-btn sm">配分</button></div>`;
      }).join("")||"該当する仕訳はありません。"}
      </details>`;
  }
  function rules(ctx){
    suggestions=I.suggestions(ctx.all,ctx.settings);
    const active=data().rules;
    return `<section class="ds-card"><div class="ds-h">仕訳ルールの提案</div>
      <p class="bk-memo">全期間の承認済み経費から、直近の科目訂正か、最大3件で科目がそろった取引先を表示します。採用すると翌日以降の銀行明細で、摘要と取引先が一致した出金を承認待ちにします。既存ルールを優先します。</p>
      ${active.map((r,i)=>`<div class="bk-ins-line"><span>${esc(r.partner+" → "+r.account)}<small>${esc(r.from)} から</small></span><button class="ds-btn sm" data-act="ins-stop" data-i="${i}">利用を停止</button></div>`).join("")}
      ${suggestions.map((s,i)=>active.some(r=>I.norm(r.partner)===I.norm(s.partner))?"":
        `<div class="bk-ins-line"><span>${esc(s.partner+" → "+s.account)}<small>${esc(s.examples.map(r=>r.date+" "+r.account+" "+r.id+(r.corrected?"（訂正）":"")).join(" ／ "))}</small></span>
        <button class="ds-btn sm" data-act="ins-adopt" data-i="${i}">採用する</button></div>`).join("")}
      ${!active.length&&!suggestions.length?"現在の候補はありません。":""}</section>`;
  }
  function matches(ctx){
    const {proposals,notes}=BKMatchPlan(ctx);
    const list=rows=>rows.map(r=>esc(r.date+" "+r.id)+"　"+yen(r.amount)).join("<br>");
    return `<section class="ds-card"><div class="ds-h">${ctx.ym}　仕訳と証憑の組合せ</div>
      <p class="bk-memo">当月の未連携の円取引で、同じ取引先・7日以内・合計一致の組合せです。各側3件まで。配分は日付順の案です。証憑の連携は変更しません。</p>
      ${notes.map(n=>'<p class="bk-warn">'+esc(n)+'</p>').join("")}
      ${proposals.map(p=>`<details><summary>${esc(p.partner)}　仕訳 ${p.entries.length}件 ／ 原本 ${p.receipts.length}件　${yen(p.amount)}</summary>
        <p>仕訳<br>${list(p.entries)}</p><p>原本<br>${list(p.receipts)}</p>
        <p>配分案<br>${p.links.map(l=>esc(l.entry+" → "+l.receipt)+"　"+yen(l.amount)).join("<br>")}</p></details>`).join("")||"一意に絞れる候補はありません。"}</section>`;
  }
  function view(){
    if(!I.valid(raw))return '<p class="bk-warn">分析用の記録を読み込めません。再読込してください。</p>';
    const ctx=read();
    if(ctx.ym!==lastMonth){lastMonth=ctx.ym;question="";}
    records=[];
    let content;
    try{
      const {q,answer,groups,overall}=I.analyze({...ctx,data:data(),question});
      const scope=[q.period,q.project,q.partner,q.account].filter(Boolean).join(" ・ ");
      content=(question?`<section class="ds-card"><div class="ds-h">${esc(scope)} の集計</div>${amount(titles[q.metric],answer,scope)}</section>`:"")+
        `<section class="ds-card"><div class="ds-h">${q.period}　プロジェクト別損益</div>
        <p class="bk-memo">全体と各区分の合計は一致しています。金額を開くと集計条件と仕訳が見られます。「配分」で仕訳ごとに区分を指定します。API原価は費用の内数です。</p>
        ${[{project:"全体",...overall},...groups].map(g=>`<div class="bk-ins-group"><strong>${esc(g.project)}</strong><div>${Object.keys(titles).map(k=>amount(titles[k],g[k],q.period+" ・ "+g.project)).join("")}</div></div>`).join("")}</section>`;
    }catch(err){content='<p class="bk-warn">'+esc(err.message)+'</p>';}
    return `<div class="bk-ins"><section class="ds-card"><div class="ds-h">帳簿に質問する</div>
      <form id="bk-ins-ask" class="ds-bar"><input class="ds-input" name="question" aria-label="帳簿への質問" maxlength="150" placeholder="例　${ctx.ym.slice(0,4)}年の事業Bの経費は？" value="${esc(question)}">
      <button class="ds-btn primary sm">集計する</button><button type="button" data-act="ins-clear" class="ds-btn sm">当月に戻す</button></form>
      <p class="bk-memo">年月・プロジェクト・科目・取引先「会社名」を指定できます。期間を省くと選択月です。</p></section>
      ${content}${rules(ctx)}${matches(ctx)}</div>`;
  }
  async function click(el){
    const i=Number(el.dataset.i),before=raw,d=data();
    if(el.dataset.act==="ins-clear"){question="";draw();return;}
    if(el.dataset.act==="ins-label"){
      const r=records[i];
      return DSUI.dialog({title:"プロジェクトに配分",body:r.sourceId+" とその逆仕訳に反映します。仕訳の内容は変わりません。",
        fields:[{name:"project",type:"select",label:"区分",options:I.projects(d).map(value=>({value}))},
          ...(r.type==="expense"?[{name:"api",type:"check",label:"API原価に含める"}]:[])],
        values:r,ok:"保存",onSave:v=>save({...d,labels:[...d.labels.filter(l=>l.id!==r.sourceId),
          {id:r.sourceId,signature:r.signature,project:v.project,api:!!v.api}]},before)});
    }
    const stop=el.dataset.act==="ins-stop",s=stop?d.rules[i]:suggestions[i];
    const from=new Date(Date.parse(I.day())+86400000).toISOString().slice(0,10);
    await DSUI.dialog({title:stop?"ルールの利用を停止":"仕訳ルールを採用",body:s.partner+" → "+s.account+"。"+
      (stop?"次の取込から使用しません。":from+" 以降の新しい出金を承認待ちにします。税区分は個別に確認してください。"),
      ok:stop?"停止":"採用",onSave:()=>save({...d,rules:stop?d.rules.filter(x=>x!==s):
        [...d.rules,{partner:s.partner,account:s.account,from}]},before)});
  }
  function mount(){
    document.getElementById("bk-ins-ask")?.addEventListener("submit",ev=>{
      ev.preventDefault();question=ev.target.elements.question.value.trim();draw();
    });
  }
  return {load,view,mount,click};
};
