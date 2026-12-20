"use strict";
const CloudLogAnalysis=(()=>{
  const when=t=>new Date(t).toLocaleString("ja-JP",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Tokyo"});
  const count=x=>Number.isFinite(x)?String(x):"不明";
  const code=x=>/^5\d\d$/.test(String(x))?String(x):"不明";
  const kinds=new Set(["upstream","unhealthy","timeout","connection","overflow","reset","database","api_problem","io","unexpected","response_status"]);
  const category=x=>kinds.has(x)?x:"未分類";
  const channel="cloud.log-report.v1";
  const request=(scope,params={})=>CloudLink.request(channel,{scope,...params},params.text?300000:8000);
  let active;
  function paint(el,r,scope){
    if(!el.isConnected||!r)return;
    const {esc:e}=DSUI;
    const ok=r.state==="ready",running=r.state==="running";
    const nodes=CloudArchitecture.layout(scope,true);
    const rows=ok?CloudCauses.parse(r.text,nodes):[];
    const display=ok?r.text.replace(/^(?:候補部品|Candidate part)[：:]\s*([a-z]+)\s*[｜|]/gm,(all,id)=>nodes.some(n=>n.id===id)?DSUI.t(nodes.find(n=>n.id===id).name)+" ・ ":all):"";
    const answer=ok?e(display).replace(/^(結論|時系列と根拠|原因候補|次の確認|Conclusion|Timeline and evidence|Possible causes|Next checks)$/gm,"<strong>$1</strong>"):"";
    el.innerHTML=`<section class="an-analysis log-report" aria-live="polite">
      <div class="op-line"><strong>生成AIの分析結果</strong><small>${ok?when(r.at)+" JST ・ "+(r.temporary?"一時表示":"最新の回答"):running?"分析中…":"分析できませんでした"}</small></div>
      <b>${e(r.label)}</b>
      ${ok?`<div class="log-answer" translate="no">${answer}</div><small>AIの推定を含みます。対象期間の記録と照合してください。</small>`:
      `<p>${running?"回答が届くと自動で表示します。":"チャットの状態を確認し、もう一度お試しください。"}</p>`}
      ${rows.length?'<button type="button" class="ds-btn sm" data-cause-map>生成AIの候補を構成図で見る →</button>':""}
      </section>`;
    if(rows.length)el.querySelector("[data-cause-map]").causeData={label:"生成AI ・ "+r.label,rows};
  }
  function mount(root,scope){
    const el=root.querySelector(".log-results");
    if(!el)return;
    const current=active={el,scope};
    request(scope).then(({report})=>{
      if(active===current&&!current.updated)paint(el,report,scope);
    }).catch(()=>{});
  }
  addEventListener("message",ev=>{
    if(CloudLink.isSample()||ev.source!==parent||ev.data?.type!==channel||!active||active.scope!==ev.data.scope)return;
    active.updated=true;
    paint(active.el,ev.data.report,active.scope);
    if(ev.data.report?.state==="ready")active.el.scrollIntoView({block:"nearest"});
  });
  const button='<div class="log-ai"><button type="button" class="ds-btn sm" data-run-ai>生成AIでログを深掘り →</button> <button type="button" class="op-link" data-log-ai>チャット下書き</button> <small role="status">送信前に確認できます。回答はこの環境の最新1件を表示します。</small></div>';
  function draft(r,{scope,app,bin,diagnosis},tail=""){
    if(r?.state!=="ready"||r.scope!==scope||!r.apps)throw Error();
    const start=bin?bin.start:Date.parse(r.start),end=bin?start+3600000:Date.parse(r.end);
    if(!(start<end && Date.parse(r.start)<end && Date.parse(r.end)>start))throw Error();
    const lines=["クラウド監視の記録を分析してください。外部アクセスや変更は行わず、下記の観測だけを使ってください。",
      "時系列、影響、原因仮説を可能性順に最大3件（根拠の時刻と数値、反証、不足情報）、最初に行う切り分けと判断条件を簡潔に。相関を原因と断定せず、計測値とログを重複加算しないでください。",
      CloudConfig.label(scope)+"　"+when(start)+"〜"+when(end)+" JST（終了時刻は含まない）",
      "履歴は取得上限あり。記録なしは正常の証明になりません。"];
    if(Date.parse(r.start)>start||Date.parse(r.end)<end)lines.push("一部期間は照会範囲外。取得範囲 "+when(r.start)+"〜"+when(r.end));
    if(bin){
      lines.push("監視の異常候補（HTTPは環境全体、DBはサーバー全体）");
      for(const g of diagnosis.groups)lines.push(...g.evidence);
      const p=bin.byApp.get(app);
      if(p)lines.push("選択アプリの応答 "+count(p.requests)+"件、5xx "+count(p.errors)+"件");
    }
    const records=[];
    function add(x,label){
      const t=Date.parse(x.at);
      if(t>=start&&t<end)records.push({t,label:when(t)+" "+label});
    }
    const apps=Object.keys(r.apps).filter(k=>!app||k===app);
    if(!apps.length)throw Error();
    for(const key of apps){
      const v=r.apps[key],name=CloudConfig.title(key);
      lines.push(name+"　"+(!Number.isFinite(v.errors)?"未計測":bin?"対象時間の履歴":("応答 "+count(v.total)+"件、5xx "+count(v.errors)+"件"))+(v.truncated?"（履歴は最新100行）":""));
      const revisions=new Map();
      for(const x of v.events||[]){
        if(x.revision&&!revisions.has(x.revision))revisions.set(x.revision,revisions.size+1);
        add(x,name+" HTTP "+code(x.code)+" "+count(x.count)+"件"+(x.revision?" 版#"+revisions.get(x.revision):""));
      }
    }
    if(r.ingress){
      if(r.ingress.state!=="ready")lines.push("入口ログ未取得または記録なし");
      else for(const x of r.ingress.events)if(apps.includes(x.app))add(x,CloudConfig.title(x.app)+" 入口 HTTP "+code(x.code)+" "+category(x.kind)+" "+count(x.count)+"件");
    }
    if(r.logError||r.samples||r.starts){
      if(r.logError)lines.push("診断・起動ログ取得失敗");
      for(const x of r.samples||[])if(apps.includes(x.app))add(x,CloudConfig.title(x.app)+" 診断 "+code(x.status)+" "+category(x.reason)+" "+count(x.duration)+"ms");
      for(const x of r.starts||[])if(apps.includes(x.app))add(x,CloudConfig.title(x.app)+" 起動 "+count(x.ms)+"ms");
    }
    if(bin)for(const x of bin.events)if(x.app===app&&(x.tab==="release"||x.tab==="health"))
      add({at:new Date(x.ms).toISOString()},x.tab==="release"?"版作成・更新":x.kind==="action"?"チェック要対応":"チェック記録");
    records.sort((a,b)=>b.t-a.t);
    lines.push("時刻別記録 "+records.length+"行（版番号はアプリ内の仮名）");
    // The request is written in the display language before it is cut to the size the app accepts (4000)
    for(let i=0;i<lines.length;i++)lines[i]=DSUI.t(lines[i]);
    for(const row of records)row.label=DSUI.t(row.label);
    let size=lines.join("\n").length+Math.max(0,tail.length-500);
    const selected=[];
    for(const row of records){
      size+=row.label.length+1;
      if(size>3450)break;
      selected.push(row.label);
    }
    if(selected.length<records.length)lines.push(DSUI.t("最新"+selected.length+"行のみ掲載"));
    return lines.concat(selected.reverse()).join("\n")+tail;
  }
  function bind(root,read,context){
    const b=root.querySelector("[data-log-ai]");
    if(!b)return;
    const start=root.querySelector("[data-run-ai]");
    const status=b.nextElementSibling;
    b.onclick=start.onclick=async ev=>{
      const direct=ev.currentTarget===start;
      start.disabled=true;
      b.disabled=true;
      status.textContent="対象の記録を集計中…";
      try{
        const data=await read();
        const tail=direct?DSUI.t("\n画面表示用に「結論」「時系列と根拠」「原因候補」「次の確認」の見出しを各行に置き、Markdown記号なしで簡潔に回答してください。"+CloudCauses.instruction(context.scope,context.db)):"";
        const text=draft(data,context,tail);
        if(!b.isConnected)return;
        status.textContent="送信内容を確認してください。";
        if(direct){
          const {scope,app,bin}=context;
          const begin=bin?bin.start:Date.parse(data.start);
          const end=bin?begin+3600000:Date.parse(data.end);
          const label=CloudConfig.label(scope)+" ／ "+(app?CloudConfig.title(app):"全アプリ")+" ／ "+when(begin)+"〜"+when(end)+" JST";
          const result=await request(scope,{text,label:DSUI.t(label)});
          status.textContent=({running:"結果は画面上部に表示します。",busy:"分析または確認が進行中です。",cancel:"送信していません。"})[result.state]||"開始できませんでした。";
          return;
        }
        const ok=await DSUI.chat(text,{draft:true});
        status.textContent=ok?"チャットで確認して送信してください。":"送信していません。";
      }catch{
        status.textContent="下書きを作れませんでした。エラー分析で取得状況と対象期間を確認してください。";
      }finally{start.disabled=b.disabled=false;}
    };
  }
  return {button,bind,draft,mount,request};
})();
