// Forecast inputs are separate from the approved journal, return and payment records.
window.BKOutlookView=({year,read,draw,reload,go})=>{
  const {esc,yen}=DSUI,C=BKCash,T=BKEstimate,group="outlook";
  let raw={},snapshot;
  async function load(){
    raw={};
    try{
      for(const key of Object.keys(await DayShirube.call("store.list",{group})||{})){
        const r=await DayShirube.call("store.get",{group,key});
        if(r?.v!==1)throw Error();
        raw[key]=r;
      }
    }catch{raw=null;}
  }
  const taxKey=y=>"tax-"+y;
  const estimate=y=>T.report(read(),y,raw[taxKey(y)]||{});
  const plan=()=>raw.cash||{v:1,account:"普通預金",day:C.today(),minimum:0,items:[],links:[]};
  const forecast=p=>C.forecast({...read(),estimate},p);
  const text=(name,label,required=false)=>({name,label,required,maxlength:60});
  const number=(name,label,required=false)=>({...text(name,label,required),inputmode:"numeric"});
  const date=(name,label,required=true)=>({name,label,type:"date",required});
  const opt=(value,label=value)=>({value,label});
  const select=(name,label,options)=>({name,label,type:"select",options,required:true});
  const button=(action,label,index="",primary=false)=>`<button class="ds-btn sm${primary?" primary":""}" data-act="out-${action}" data-i="${index}">${esc(label)}</button>`;
  const row=(label,value,action="")=>`<div class="bk-f-row"><span>${esc(label)}</span><b>${esc(value)}</b>${action}</div>`;
  const head=(title,tools="")=>`<div class="ds-bar"><div class="ds-h">${esc(title)}</div><span class="ds-spacer"></span>${tools}</div>`;
  const metrics=items=>`<div class="bk-f-grid">${items.map(([k,v,h])=>`<div><small>${esc(k)}</small><strong>${esc(v)}</strong><small>${esc(h||"")}</small></div>`).join("")}</div>`;
  const notes=arr=>arr.length?`<details open><summary>確認すること（${arr.length}件）</summary><ul>${arr.map(n=>"<li>"+esc(n)+"</li>").join("")}</ul></details>`:"";
  const caution=msg=>`<div class="ds-card bk-warn">${esc(msg)} ${button("reload","再読込")}</div>`;
  function parse(s,signed=false){
    if(s===""||s==null)return null;
    if(!(signed?/^-?\d{1,11}$/:/^\d{1,11}$/).test(s))throw Error("金額は11桁以内の整数で入力してください。");
    return Number(s);
  }
  const net=n=>n>0?"納付 "+yen(n):n<0?"還付 "+yen(-n):"差引 0円";
  function tax(){
    if(!raw)return caution("試算用の記録を読み込めません。");
    const y=year();
    if(y!==2026)return caution("税金概算は2026年分に対応しています。上の月を2026年にしてください。");
    try{
      const r=estimate(y),input=raw[taxKey(y)]||{};
      return `<div class="bk-f"><section class="ds-card">
        ${head(y+"年分　所得税・復興特別所得税",button("input","試算条件を入力","",true))}
        <p class="bk-memo">給与と事業の総合課税のみの参考値です。確定申告書等作成コーナーとの照合は未完了です。住民税・事業税・消費税は含みません。</p>
        ${row("申告 ㊸　承認済みの控除前所得",yen(r.profit),button("return","申告へ"))}
        ${r.missing.length?notes(["未入力　"+r.missing.join("、")+"。該当しない欄は0を入力してください。"]):""}
        ${r.cases.map((c,i)=>`<h3>${r.cases.length===1?"年間の試算":c.offset?"赤字を給与と通算する場合":"赤字を給与と通算しない場合"}</h3>
          ${metrics([["所得税",yen(c.tax)],["復興特別所得税",yen(c.extra)],["年税額",yen(c.annual)],["源泉徴収・予定納税の差引後",net(c.net)]])}
          <details><summary>計算の内訳と端数処理</summary>
          ${row("給与所得控除後の金額",yen(input.salary))}${row("青色申告特別控除（黒字が上限）",yen(c.used))}
          ${row("控除後の事業所得",yen(c.business))}${row("合計所得金額（試算）",yen(c.income))}
          ${row("基礎控除",yen(c.basic))}${row("その他の所得控除",yen(input.deductions))}
          ${row("課税所得（千円未満切捨て）",yen(c.taxable))}
          ${row("速算表",c.rate+"% − "+yen(c.subtraction))}
          ${row("所得税 × 2.1%（1円未満切捨て）",yen(c.extra))}
          ${row("源泉徴収税額",yen(input.withheld))}${row("申告納税額（正の場合100円未満切捨て）",yen(c.declared))}
          ${row("予定納税額",yen(input.advance))}</details>
          ${c.net&&!r.blocked?button("use","この条件で資金繰りに追加",i):""}`).join("")}
        ${r.cases.length===2?row("通算の有無による差",yen(Math.abs(r.cases[0].net-r.cases[1].net))):""}
        <p class="bk-memo">${r.version}　給与・事業以外の所得・住宅ローン控除等の税額控除・繰越損失には未対応です。控除の所得条件、所得区分、未承認の取引により結果が変わります。通算の可否は本人が確認してください。</p>
        ${notes(r.notes)}${r.blocked?"<p>申告の「写す前に直すこと」を解消すると、資金繰りに追加できます。</p>":""}
        </section></div>`;
    }catch(e){return caution(e.message);}
  }
  function chart(r){
    const values=[r.start,...r.days.map(x=>x.value)],lo=Math.min(...values,r.minimum),hi=Math.max(...values,r.minimum);
    const y=v=>104-94*(v-lo)/(hi-lo||1),points=values.map((v,i)=>(i*8)+","+y(v)).join(" ");
    return `<svg class="bk-f-chart" viewBox="0 0 720 116" role="img" aria-label="90日間の残高推移">
      <path d="M240 0V116 M480 0V116" stroke="var(--line)"/>
      <line x1="0" x2="720" y1="${y(r.minimum)}" y2="${y(r.minimum)}" stroke="var(--warn)" stroke-dasharray="5 5"/>
      <polyline points="${points}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linejoin="round"/>
      ${r.short?`<circle cx="${(r.days.indexOf(r.short)+1)*8}" cy="${y(r.short.value)}" r="5" fill="var(--warn)"/>`:""}</svg>
      <div class="bk-f-axis"><span>基準日</span><span>30日</span><span>60日</span><span>90日</span></div>`;
  }
  function cash(){
    if(!raw)return caution("試算用の記録を読み込めません。");
    const p=plan();
    let r;
    try{r=snapshot=forecast(p);}catch(e){
      return caution(e.message)+button("setup","口座と基準日")+(p.links?.length?button("unlink","実績との対応を解除"):"");
    }
    const tools=button("setup","口座と基準日")+button("add","入出金を追加","",true);
    return `<div class="bk-f"><section class="ds-card">${head("資金繰り　"+p.account,tools)}
      <p class="bk-memo">${r.day} 終了時　${r.start==null?"残高未設定":yen(r.start)}　${esc(r.basis)}</p>
      ${r.start==null?"<p>「口座と基準日」で残高を設定すると予測が表示されます。</p>":`
      ${metrics([["30日後",yen(r.after30),r.days[29].date],["90日後",yen(r.after90),r.end],
        ["期間中の最低残高",yen(r.low.value),r.low.date],["初めて下限を下回る日",r.short?r.short.date:"なし",r.short?yen(r.minimum-r.short.value)+" 不足":"下限 "+yen(r.minimum)]])}
      ${chart(r)}<p class="bk-memo">破線は残したい最低額 ${yen(r.minimum)}。日ごとの終了時点で予測します。未設定の予定は含みません。</p>
      <details><summary>日別残高と内訳（90日）</summary>${r.days.map(d=>row(d.date,yen(d.value))+d.lines.map(e=>row("　"+e.kind+"　"+e.label,yen(e.amount))).join("")).join("")}</details>`}
      ${notes(r.notes)}</section>
      <section class="ds-card">${head("入出金の予定",button("taxplan","納付・還付を設定")+button("estimate","税金概算へ"))}
      ${r.plans.map((x,i)=>row(x.date+"　"+x.kind+"　"+x.label,yen(x.left),x.canLink&&x.left?button("link","実績と対応",i):"")).join("")||"<p>90日以内の予定はありません。</p>"}
      <p class="bk-memo">承認済みの口座入出金を反映します。手入力や契約の予定が実績になったら「実績と対応」で残額に変更してください。売掛・未払は「消込」で反映します。</p>
      ${p.links?.length?button("unlink","実績との対応を解除"):""}
      ${(p.items||[]).map((x,i)=>row(x.label+(x.monthly?"（毎月）":"")+"　"+x.date,yen(x.amount),button("edit","編集",i))).join("")}
      ${Object.entries(p.taxes||{}).map(([y,x])=>row(y+"年分　"+({estimate:"概算",manual:"手入力",filing:"申告記録"}[x.source])+"　"+x.date,"",button("remove","予定を外す",y))).join("")}
      </section><section class="ds-card">${head("消込残額とサブスク")}
      <p class="bk-memo">この口座で決済する分だけ指定します。カード払いは引落額だけを予定に入れ、内訳の契約は除外してください。</p>
      ${r.options.map((x,i)=>row(x.label+"　"+(x.first?({direct:"口座から直接",skip:"対象外"}[x.mode]||"未指定"):x.date||"未指定"),yen(x.amount),button("option",x.first?"支払方法":"決済日",i))).join("")||"対象はありません。"}
      </section></div>`;
  }
  async function click(el){
    const act=el.dataset.act.slice(4),i=Number(el.dataset.i),y=year(),before=raw;
    if(act==="reload")return reload();
    if(["cash","return","estimate"].includes(act))return go(act);
    const p=plan(),r=snapshot;
    async function save(value,key="cash"){
      if(before!==raw)throw Error("再読込してください。");
      if(key==="cash"&&act!=="unlink")forecast(value);
      try{await DayShirube.call("store.set",{group,key,value,expected:raw[key]??null});}
      catch{await reload();throw Error("保存できませんでした。最新の内容を確認してください。");}
      raw={...raw,[key]:value};
      draw();
    }
    const dialog=(title,fields,values,onSave,body="",extra={})=>DSUI.dialog({title,fields,values,onSave,body,ok:"保存",...extra});
    if(act==="input"){
      const key=taxKey(y),saved=raw[key]||{blue:read().record(y)?.deduction};
      return dialog(y+"年分の試算条件",[
        number("salary",T.fields.salary),number("withheld",T.fields.withheld),
        {...number("deductions",T.fields.deductions),hint:"源泉徴収票の所得控除合計から同票の基礎控除額を引き、未計上の追加控除だけを加えた金額。"},
        number("advance",T.fields.advance),
        {...select("blue","青色申告特別控除の上限",[opt("","未選択"),...[0,100000,550000,650000].map(n=>opt(String(n),yen(n)))]),required:false}
      ],saved,v=>{
        const value={v:1};
        for(const k of [...Object.keys(T.fields),"blue"])value[k]=parse(v[k]);
        return save(value,key);
      },"全て円単位。空欄は未入力、該当なしは0です。金額だけを会計帳簿の年別記録に保存します。源泉徴収票の画像や個人番号は不要です。");
    }
    if(act==="setup")return dialog("口座と基準日",[
      select("account","対象口座",C.accounts(read(),p.day).map(x=>opt(x))),date("day","基準日"),
      {...number("manual","基準日終了時の残高（円）"),hint:"空欄は月末照合または期首から自動計算。日付を変えるときは手入力額も更新してください。"},
      number("minimum","残したい最低額（円）")],p,v=>{
        if(v.account!==p.account&&(p.items.length||p.links.length||Object.keys(p.taxes||{}).length))
          throw Error("1口座のみ対応しています。口座を変更する前に手入力・税金の予定と実績の対応を外してください。");
        return save({...p,...v,...(v.account!==p.account?{dates:{},routes:{}}:{}),minimum:parse(v.minimum)??0,manual:parse(v.manual,true)});
      },"上部の月とは独立した90日間の試算です。口座を変更すると消込の予定日と契約の支払方法の指定を解除します。実際の残高や仕訳は変わりません。");
    if(act==="add"||act==="edit"){
      const old=act==="edit"?p.items[i]:null;
      const remove=()=>save({...p,items:p.items.filter(x=>x!==old),links:p.links.filter(l=>!l.ref.startsWith(old.id+"@"))});
      return dialog(old?"入出金を編集":"入出金を追加",[text("label","内容",true),
        {row:[select("direction","区分",[opt("in","入金"),opt("out","出金")]),number("amount","金額（円）",true)]},
        date("date","初回予定日"),{name:"monthly",type:"check",label:"毎月繰り返す（月末調整あり）"},date("until","繰り返しの終了日（任意）",false)],
        old?{...old,direction:old.amount>0?"in":"out",amount:Math.abs(old.amount)}:{date:C.shift(p.day,1)},
        v=>{
          if(old&&p.links.some(l=>l.ref.startsWith(old.id+"@")))throw Error("先に実績との対応を解除してください。");
          const id=old?.id||Array.from(crypto.getRandomValues(new Uint32Array(3))).join("-");
          const x={id,label:v.label.trim(),date:v.date,amount:parse(v.amount)*(v.direction==="in"?1:-1),monthly:v.monthly,until:v.monthly?v.until:""};
          return save({...p,items:old?p.items.map(a=>a===old?x:a):[...p.items,x]});
        },"消込・サブスク・税金ですでに指定した金額を重ねて入力しないでください。",
        old?{more:{label:"削除",danger:true,confirm:"この予定と実績の対応を削除しますか？ 仕訳は残ります。"},onMore:remove}:{});
    }
    if(act==="option"){
      const x=r.options[i];
      if(x.first)return dialog("契約の支払方法",[select("mode","支払方法",[opt("direct","この口座から直接支払う"),opt("skip","カード払い・別口座など")])],
        {mode:x.mode||"skip"},v=>{
          const routes={...p.routes};
          if(v.mode==="skip")routes[x.key]="skip";else routes[x.key]="direct";
          return save({...p,routes});
        },x.label+"　カード払いの場合は未払金の決済だけを指定してください。");
      return dialog("決済の予定",[date("date","この口座での決済日（空欄で除外）",false)],x,v=>{
        if(v.date&&(v.date<x.earliest||v.date<=p.day))throw Error("発生日以降かつ基準日の翌日以降の日付を指定してください。");
        const dates={...p.dates};
        if(v.date)dates[x.key]=v.date;else delete dates[x.key];
        return save({...p,dates});
      },x.label+"　"+yen(x.amount));
    }
    if(act==="link"){
      const x=r.plans[i],matches=r.actual.filter(e=>Math.sign(e.amount)===Math.sign(x.left)&&Math.abs(e.amount)<=Math.abs(x.left));
      if(!matches.length)throw Error("対応できる承認済みの入出金がありません。");
      return dialog("実績と対応",[select("id","承認済みの仕訳",[opt("","選んでください"),...matches.map(e=>opt(e.id,e.date+" "+e.label+" "+yen(e.amount)+" "+e.id))])],
        {},v=>save({...p,links:[...p.links,{ref:x.ref,id:v.id}]}),x.label+" の残り "+yen(x.left)+" から選んだ金額を差し引きます。");
    }
    if(act==="unlink")return dialog("実績との対応を解除",[select("index","予定と仕訳",p.links.map((l,k)=>opt(String(k),l.ref+" → "+l.id)))],{},
      v=>save({...p,links:p.links.filter((l,k)=>k!==Number(v.index))}));
    if(act==="remove")return dialog("税金の予定を外す",[],{},()=>{
      const taxes={...p.taxes};delete taxes[i];return save({...p,taxes,links:p.links.filter(l=>!l.ref.startsWith("tax:"+i+"@"))});
    },i+"年分の予定を外します。申告記録や仕訳は変わりません。");
    if(act==="use"||act==="taxplan"){
      const use=act==="use",report=use?estimate(y):null,c=report?.cases[i];
      const years=[...new Set([y,+p.day.slice(0,4),+p.day.slice(0,4)-1])];
      const fields=use?[]:[select("year","年分",years.map(n=>opt(String(n),n+"年分"))),
        select("source","金額の出所",[opt("filing","申告記録の残額"),opt("manual","手入力")]),
        number("net","手入力のみ　納付は正、還付は負（円）")];
      return dialog("納付・還付を設定",[...fields,date("date","入出金予定日")],{},async v=>{
        const yr=use?y:+v.year,due=read().filing(yr);
        if(due.error)throw Error(due.error);
        if(v.date<=p.day)throw Error("基準日の翌日以降にしてください。");
        const source=use?"estimate":v.source;
        if(source!=="filing"&&due.latest?.outstanding!=null)throw Error("申告記録があるため「申告記録の残額」を選んでください。");
        const amount=use?c.net:source==="filing"?due.latest?.outstanding:parse(v.net,true);
        if(!amount)throw Error("反映する納付・還付額がありません。");
        if(p.links.some(l=>l.ref.startsWith("tax:"+yr+"@")))throw Error("先に実績との対応を解除してください。");
        const x={source,date:v.date,net:amount,...(use?{offset:c.offset,version:report.version}:{})};
        await save({...p,taxes:{...p.taxes,[yr]:x}});
        if(use)go("cash");
      },(use?y+"年分の参考値 "+net(c.net)+"。":"")+"同じ年分の予定を置き換えます。対象は "+p.account+"、予測期間は "+C.shift(p.day,1)+" 〜 "+C.shift(p.day,90)+"。申告や納付は行いません。");
    }
  }
  return {cash,tax,load,click};
};
