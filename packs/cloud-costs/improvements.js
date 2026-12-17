"use strict";
const CloudImprovements=(()=>{
  const {esc}=DSUI;
  const states={open:"未検討",checking:"調査中",planned:"採用予定",later:"保留",done:"検証済み"};
  const sources={errors:"エラー分析",cost:"費用",health:"稼働状況",arch:"構成"};
  const stamp=value=>value && Number.isFinite(Date.parse(value))?new Date(value).toLocaleString("ja-JP",
    {timeZone:"Asia/Tokyo",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})+" JST":"時刻不明";
  const money=n=>n.toLocaleString("ja-JP",{maximumFractionDigits:2})+"円";
  // Candidates from measurements of one environment. Missing data is shown as missing, never as zero.
  function analyze({errors,ops,cost},scope) {
    const env=CloudConfig.env(scope)||{}, title=CloudConfig.title;
    const apps=Object.entries(errors?.apps||{}).filter(([,v])=>!v.error&&Number.isFinite(v.errors)&&Number.isFinite(v.total));
    const worst=apps.sort((a,b)=>b[1].errors-a[1].errors)[0], measured=!!worst, api=worst?.[1];
    const name=measured?title(worst[0]):"アプリ", failures=measured&&api.errors>0;
    const rate=measured&&api.total>0?"（"+(100*api.errors/api.total).toFixed(2)+"%）":"";
    const samples=(errors?.samples||[]).filter(s=>!measured||s.app===worst[0]);
    const unknown=samples.filter(s=>!s.reason||s.reason==="unknown").length;
    const trace=errors?.logError?"診断ログは取得失敗。":samples.length?"診断サンプル "+samples.length+"件中、原因未記録 "+unknown+"件。":"診断サンプルなし。";
    const s=ops?.sections||{};
    const rules=Object.entries(s).filter(([k])=>k.startsWith("alert:")).map(([,v])=>v);
    const missing=rules.filter(r=>r.error||!r.value?.state||r.value.state==="Unknown").length;
    const job=s.job, run=job?.error?null:job?.value?.recent?.[0], failed=run?.status==="Failed";
    const sumOf=key=>{const list=(cost?.services||[]).filter(r=>r.service===key||r.service==="Azure "+key);return list.length?list.reduce((n,r)=>n+r.yen,0):null;};
    const compute=sumOf("Container Apps"), monitor=sumOf("Monitor"), total=cost?.sum;
    const share=n=>Number.isFinite(n)?money(n)+(total>0?"（"+(n*100/total).toFixed(1)+"%）":""):"内訳なし";
    const price=Number.isFinite(total)?cost.through+" までの Azure 税前 "+money(total)+"のうち、Container Apps は "+share(compute)+"、Monitor は "+share(monitor)+"。":"今月の Azure 費用は未取得。";
    const databases=Object.entries(s).filter(([k,v])=>k.startsWith("dep:")&&!v.error&&Number.isFinite(v.value?.storage_percent?.value));
    const storage=databases.length?Math.max(...databases.map(([,v])=>v.value.storage_percent.value)):null;
    const records=[
      {id:"api",source:"errors",group:"安定性",priority:failures?0:measured?5:2,
       title:failures?name+" の 5xx を処理別に切り分ける":measured?"5xx の再発を追う":"アプリの計測を確認する",
       fact:measured?stamp(errors.end)+" までの24時間で、"+name+" は "+api.total.toLocaleString("ja-JP")+"件中 5xx が "+api.errors+"件"+rate+"。"+trace:"直近24時間のリクエスト数とエラー数を確認できません。",
       action:failures?"エラーの時刻と配備版を照合し、同じ処理で再現するか確認する。":"試験リクエストを送り、応答と診断ログの対応を確認する。",
       how:"処理名・失敗理由・所要時間を記録する版が動いているか確認。DB 待ちとアプリ側の失敗を分け、再現できた処理から直す。",
       risk:"台数を先に増やすと費用が増え、アプリの不具合は残る。ログの件数と要求数は合算しない。",
       verify:"同じ操作の再試験で失敗が消えたか、変更前後の24時間で要求数と 5xx 率を比較する。"},
      {id:"monitor",source:"health",group:"監視",priority:missing?1:rules.length?6:3,
       title:rules.length?"アクセスが少ない時間の異常を検知できるか確かめる":"監視ルールを置くか決める",
       fact:rules.length?stamp(ops.time?new Date(ops.time*1000):null)+" の監視ルール "+rules.length+"件中、状態不明・取得失敗が "+missing+"件。":ops?"この環境に監視ルールは見つかりません。":"監視の状態は未取得。",
       action:"アクセスがない時間と、監視の欠測を区別する。",
       how:"通常のアクセス数と監視の評価時刻を並べる。必要な画面だけ、応答を確認する軽い定期チェックを試す。",
       risk:"定期アクセスで停止中のアプリが起動し、費用が増える可能性がある。状態不明だけで障害とは判定しない。",
       verify:"正常時と失敗時を試し、通知と復旧を確認する。無通信だけで誤通知されないかを見る。"},
      {id:"cost",source:"cost",group:"費用",priority:Number.isFinite(compute)&&compute>0?2:4,
       title:"常時稼働が必要な時間を調べる",fact:price,
       action:"アプリ別の稼働時間と要求数を照合し、停止しても困らない時間帯を探す。",
       how:"実環境の最小・最大台数を確認し、夜間の利用・定時処理・初回応答を測ってから縮小案を比較する。",
       risk:"起動待ちで最初の操作が遅くなる。サービス合計にはほかのアプリも含まれるため、全額を削減額とはみなせない。",
       verify:"同じ曜日の7日間で料金、初回応答時間、5xx 率、定期ジョブの成功率を比較する。"},
      ...(env.job?[{id:"worker",source:"health",group:"自動処理",priority:failed?0:run?5:3,
       title:failed?(env.job_title||"定期ジョブ")+"の失敗を調べる":(env.job_title||"定期ジョブ")+"が止まった時の復旧手順を確かめる",
       fact:run?"直近の実行は "+stamp(run.start)+" に開始。結果は "+run.status+"。":"直近の実行結果は未取得。",
       action:"定時の未実行と途中失敗を分けて検知し、安全に再開できるか試す。",
       how:"処理済みと途中のデータを区別するキーを確認。試験データで処理を中断し、同じ入力で再開した結果を比較する。",
       risk:"単純な再試行は、データの重複や費用の二重発生につながる。",
       verify:"未実行と失敗の両方で通知され、再開後に結果が重複しないこと。"}]:[]),
      {id:"restore",source:"arch",group:"復旧",priority:Number.isFinite(storage)&&storage>=80?1:3,
       title:"バックアップから復元できるか試す",
       fact:(Number.isFinite(storage)?"観測時の DB ストレージ使用率は最大 "+storage.toFixed(1)+"%。":"")+"復元できる範囲と復旧時間は、この集計では不明。",
       action:"直近の復元試験の記録を探し、復旧できる範囲と所要時間を確認する。",
       how:"記録が足りなければ隔離環境で復元を試す。DB とファイルの整合、暗号化したデータの読み出しを確認する。",
       risk:"保存期間だけでは復旧できる範囲は分からない。試験用 DB の一時費用も見積もる。",
       verify:"どの時点まで戻せたか、利用再開まで何分かかったかを記録し、許容範囲と比較する。"}
    ];
    return records.sort((a,b)=>a.priority-b.priority);
  }

  function renderPanel(root,report) {
    const metrics=report.items.map((r,i)=>r.label ? `
      <button class="ci-metric" data-finding="${i}">
        <span>${esc(r.label)}</span><strong>${esc(r.value)}</strong><small>${esc(r.caption)}</small>
      </button>` : "").join("");
    root.innerHTML=`<section class="ds-card ci-snapshot">
      <div class="ds-bar"><b>インフラレビュー</b><span class="op-tag">${esc(report.date)} 時点</span>
        <span class="ds-spacer"></span><button class="op-link" data-finding="all">全${report.items.length}項目を見る →</button></div>
      <p>${esc(report.summary)}</p>
      <div class="ci-metrics">${metrics}</div>
      <div class="ds-muted">稼働の集計期間　${esc(report.period)}</div>
    </section>`;
  }

  function openFindings(root,report,index,trigger) {
    const dialog=document.createElement("dialog");
    const selected=index==="all" ? report.items :
      index.startsWith("topic:") ? report.items.filter(r=>r.topic===index.slice(6)) : [report.items[Number(index)]];
    dialog.className="ci-findings";
    dialog.setAttribute("aria-label","インフラレビュー");
    dialog.innerHTML=`<header class="ds-bar"><b>インフラレビュー</b><span class="ds-spacer"></span>
      <button class="ds-btn sm" autofocus>閉じる</button></header>
      <p class="ds-muted">${esc(report.date)} 時点<br>稼働の集計期間　${esc(report.period)}</p>`+
      selected.map(r=>`<section>
        <div class="ds-bar"><span class="op-tag ${r.level==="優先"?"bad":r.level==="余力あり"?"good":""}">${esc(r.level)}</span>
          <b>${esc(r.title)}</b></div>
        <p>${esc(r.fact)}</p><p><b>次の一手</b>　${esc(r.action)}</p>
        <button class="op-link" data-topic="${esc(r.topic)}">関連する改善案へ →</button>
      </section>`).join("");
    root.append(dialog);
    dialog.addEventListener("close",()=>{
      dialog.remove();
      const card=[...root.querySelectorAll("[data-review]")].find(c=>c.dataset.review===dialog.returnValue);
      if (!card) {
        const back=trigger.isConnected ? trigger : root.querySelector('[data-review="'+index.slice(6)+'"] [data-action="history"]');
        return back?.focus({preventScroll:true});
      }
      card.querySelector("details").open=true;
      card.querySelector("h3").focus({preventScroll:true});
      card.scrollIntoView({block:"start"});
    },{once:true});
    dialog.onclick=ev=>{
      const b=ev.target.closest("button");
      if (b) dialog.close(b.dataset.topic||"");
    };
    dialog.showModal();
  }


  function create(view,getData,setData,save) {
    let scope="";
    const read=id=>getData()?.improvements?.[scope]?.[id];
    async function edit(item) {
      const before=read(item.id);
      return DSUI.dialog({title:item.title,ok:"保存",values:before||{state:"open",note:""},
        fields:[{name:"state",label:"検討状況",type:"select",options:Object.entries(states).map(([value,label])=>({value,label}))},
          {name:"note",label:"判断理由・次に試すこと・検証結果",type:"textarea",maxlength:1200}],
        onSave:async v=>{
          const latest=CloudLink.isSample()?getData():await DayShirube.call("store.get");
          if (latest?.v!==1) throw Error("記録を読み直してください。");
          if (JSON.stringify(latest.improvements?.[scope]?.[item.id])!==JSON.stringify(before)) {
            setData(latest);
            throw Error("この案のメモが変わりました。入力を控え、閉じてから確認してください。");
          }
          const entry={state:v.state,note:v.note.trim(),date:DSUI.date.today()};
          const value={...latest,improvements:{...latest.improvements,[scope]:{...latest.improvements?.[scope],[item.id]:entry}}};
          await save(value,latest);
          setData(value);
        }});
    }
    function mount(target) {
      scope=target;
      const el=document.createElement("div");
      el.className="ci-review";
      const panel=document.createElement("div");
      panel.className="ci-panel";
      view.append(panel,el);
      let report=null;
      const findings=id=>report?.items.filter(r=>r.topic===id)||[];
      panel.onclick=ev=>{
        const b=ev.target.closest("[data-finding]");
        if (b && report) openFindings(view,report,b.dataset.finding,b);
      };
      const month=DSUI.date.today().slice(0,7);
      let data={}, rows=[], pending=0;
      const draw=()=>{
        if (!el.isConnected) return;
        const expanded=new Set([...el.querySelectorAll("details[open]")].map(d=>d.dataset.id));
        rows=analyze(data,scope);
        const active=r=>!["later","done"].includes(read(r.id)?.state);
        rows.sort((a,b)=>Number(active(b))-Number(active(a)));
        const count=rows.filter(active).length;
        const first=!pending && !el.dataset.loaded;
        if (first) el.dataset.loaded="true";
        el.innerHTML=`<div class="ds-bar"><b>${esc(pending?CloudConfig.label(scope)+"を確認中":"最新の改善候補 "+count+"件")}</b><span class="ds-spacer"></span>
          <button class="ds-btn sm" data-action="reload" ${pending?"disabled":""}>最新状況を再確認</button></div>
          <div class="ds-muted" role="status">${pending?"集計を確認中…":"取得できた情報 "+Object.keys(data).length+" / 3 ・ エラーと運用は5分間再利用"}。設定は変更しません。</div>`+
          rows.map((r,i)=>{
            const saved=read(r.id), next=i===0 && count>0 && !pending;
            return `<section class="ds-card ${next?"ci-now":""}" data-review="${r.id}">
              <div class="ds-bar"><span class="ds-tag ${next?"accent":""}">${next?"まず確認 ・ ":""}${r.group}</span>
                <small class="ds-muted">${esc(states[saved?.state]||states.open)}</small></div>
              <h3 tabindex="-1">${esc(r.title)}</h3><p>${esc(r.fact)}</p>
              ${findings(r.id).length?`<button class="op-link ci-reference" data-action="history">${esc(report.date)} の記録 ・ ${esc(findings(r.id).map(x=>x.title).join("、"))} →</button>`:""}
              <p><b>次の一手</b>　${r.action}</p>
              <details data-id="${r.id}" ${expanded.has(r.id)||first&&next?"open":""}><summary>進め方と検証方法</summary>
                <dl><dt>試すこと</dt><dd>${r.how}</dd><dt>注意点</dt><dd>${r.risk}</dd><dt>確かめ方</dt><dd>${r.verify}</dd></dl></details>
              ${saved?.note?`<p class="ci-saved">${esc(saved.date)}　${esc(saved.note)}</p>`:""}
              <div class="ds-bar" style="margin-top:12px">
                <button class="ds-btn sm" data-action="ask">AI に相談</button>
                <button class="ds-btn sm" data-action="edit">状況・メモ</button>
                <button class="op-link" data-to="${r.source}">${sources[r.source]} →</button>
              </div></section>`;
          }).join("");
      };
      function load() {
        if (pending) return;
        pending=3;
        data={};
        draw();
        const finish=(key,r,ok)=>{
          if(!el.isConnected)return;
          if(ok)data[key]=r;
          pending--;
          draw();
        };
        for (const [key,type] of [["errors","cloud.errors.v1"],["ops","cloud.operations.v1"]])
          CloudLink.request(type,{scope:target},95000).then(r=>finish(key,r,r.state==="ready"&&r.scope===target));
        const months=getData()?.months||{}, cost=CloudOps.costs(months[month],null,target);
        Promise.resolve().then(()=>finish("cost",cost,Number.isFinite(cost.sum)));
      }
      el.onclick=async ev=>{
        const b=ev.target.closest("[data-action]");
        if (!b) return;
        if (b.dataset.action==="reload") return load();
        const item=rows.find(r=>r.id===b.closest("section")?.dataset.review);
        if (!item) return;
        if (b.dataset.action==="history") return openFindings(view,report,"topic:"+item.id,b);
        if (b.dataset.action==="edit") {
          await edit(item);
          draw();
          el.querySelector('[data-review="'+item.id+'"] [data-action="edit"]')?.focus({preventScroll:true});
          return;
        }
        const draft=["クラウド運用室の「"+CloudConfig.label(scope)+"」（環境ID "+scope+"）の改善案を分析して。","テーマ　"+item.title,
          ...findings(item.id).map(r=>"過去のレビュー（"+report.date+" 時点）　"+r.title+"　"+r.fact+"　"+r.action),
          "観測情報　"+item.fact,"検討案　"+item.action,"注意点　"+item.risk,"検証　"+item.verify,
          "最新の集計と構成定義を照合し、事実と仮説を分けて、現状維持を含む選択肢、効果・月額差・リスク・検証手順を提案して。保存や設定変更はしないで。"].join("\n");
        try { await DSUI.chat(draft,{draft:true}); }
        catch { DSUI.toast("下書きを開けませんでした。PC で確認してください。"); }
      };
      // A dated review written by the skill stays readable during refreshes and outages.
      const saved=getData()?.reviews?.[scope];
      if(Array.isArray(saved?.items)&&saved.items.length){
        report=saved;
        renderPanel(panel,report);
      }
      load();
    }
    return {mount};
  }
  return {create,analyze};
})();
