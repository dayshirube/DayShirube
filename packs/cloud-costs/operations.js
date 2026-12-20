"use strict";
const CloudOps = (() => {
  const {esc:e} = DSUI;
  const nowMonth=()=>DSUI.date.today().slice(0,7);
  const previous=m=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5)-2,1)).toISOString().slice(0,7);
  const stamp=t=>t && Number.isFinite(new Date(t).getTime()) ? new Date(t).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}) : "日時不明";
  const recent=t=>Number.isFinite(new Date(t).getTime()) && Date.now()-Date.parse(t)<1800000;
  const note=t=>`<p class="op-note">${e(t)}</p>`;
  const tag=(t,style="")=>`<span class="op-tag ${style}">${e(t)}</span>`;
  const row=(a,b)=>`<div class="op-row"><span>${e(a)}</span><strong>${b}</strong></div>`;
  const card=(title,body,caption="")=>`<section class="ds-card op-card"><div class="ds-h">${e(title)}<small>${e(caption)}</small></div>${body}</section>`;
  const link=(tab,label,app="")=>`<button type="button" class="op-link" data-to="${tab}" data-app="${e(app)}">${e(label)} →</button>`;
  const title=CloudConfig.title;
  const labels={success:"成功",failure:"失敗",cancelled:"中止",in_progress:"実行中",queued:"待機",skipped:"スキップ",Succeeded:"成功",Failed:"失敗",Running:"実行中",Healthy:"正常",Unhealthy:"異常",Available:"利用可能",Unavailable:"利用不可",Degraded:"低下",Unknown:"不明",ScaledToZero:"待機中",RunningAtMaxScale:"上限台数で稼働",verified:"検証済み"};
  function status(v) {
    return tag(labels[v]||v||"未確認",["success","Healthy","Available","Succeeded","verified"].includes(v)?"good":
      ["failure","Failed","Unhealthy","Unavailable","Degraded"].includes(v)?"bad":"");
  }
  const errors={stale:"更新待ち",auth:"権限・認証を確認",account:"契約の不一致",throttle:"回数制限中",http409:"Azure が照会を受け付けませんでした（409）",busy:"別画面で取得中",disabled:"環境の設定が未登録",setup:"環境の設定が未登録",cli:"Azure CLI が見つかりません"};
  const message=s=>errors[s]||"取得できませんでした";
  const info=s=>!s?"未取得":s.error?(s.value?"前回値 "+stamp(s.at)+" ・ ":"")+message(s.error):stamp(s.at)+" 確認";
  const money=n=>Number.isFinite(n)?"¥"+n.toLocaleString("ja-JP",{maximumFractionDigits:2}):"未取得";
  function costs(m,prior,scope) {
    const services=(m?.services||[]).filter(s=>s.env===scope).sort((a,b)=>b.yen-a.yen);
    const sum=services.length?services.reduce((n,s)=>n+s.yen,0):null;
    const daily=r=>(r?.daily||[]).map(x=>x[scope]);
    const a=daily(m), b=daily(prior);
    const total=arr=>arr.reduce((n,v)=>n+v,0);
    const valid=(r,arr)=>arr.length && r.daily.at(-1).date===r.through && arr.every(Number.isFinite) && arr.every((_,i)=>r.daily[i].date===r.through?.slice(0,8)+String(i+1).padStart(2,"0"));
    let delta="前月の日別データなし";
    if(valid(m,a)&&a.length>=6) {
      const diff=total(a.slice(-3))-total(a.slice(-6,-3));
      delta="直近3日とその前の3日比 "+(diff>0?"+":"")+money(diff);
    }
    if(valid(m,a)&&valid(prior,b)&&prior.through.slice(0,7)===previous(m.through.slice(0,7))) {
      const n=Math.min(a.length,b.length), diff=total(a.slice(0,n))-total(b.slice(0,n));
      delta=`前月1〜${n}日比 ${diff>0?"+":""}${money(diff)}`;
    }
    const through=m?.through||"集計待ち";
    const forecast=Number.isFinite(sum)&&valid(m,a)?sum+(new Date(+through.slice(0,4),+through.slice(5,7),0).getDate()-a.length)*total(a.slice(-3))/Math.min(a.length,3):null;
    const comparable=prior?.through && m?.through && previous(m.through.slice(0,7))===prior.through.slice(0,7) &&
      prior.through.slice(-2)===m.through.slice(-2);
    const before=new Map((prior?.services||[]).filter(r=>r.env===scope).map(r=>[r.service,r.yen]));
    const change=r=>comparable&&before.has(r.service)?note("前月同期間比 "+(r.yen>before.get(r.service)?"+":"")+money(r.yen-before.get(r.service))):"";
    // Paid services only, top 4; the rest is one line so the card stays short.
    const paid=services.filter(s=>s.yen>=.5), top=paid.slice(0,4), rest=services.slice(top.length);
    const restSum=rest.reduce((n,s)=>n+s.yen,0);
    const meter=Number.isFinite(sum)&&Number.isFinite(forecast)&&forecast>0?
      `<div class="op-meter" title="累計 ${e(money(sum))} ／ 月末見込み ${e(money(forecast))}"><i style="width:${(Math.min(1,sum/forecast)*100).toFixed(1)}%"></i><i class="est" style="width:${(Math.max(0,1-sum/forecast)*100).toFixed(1)}%"></i></div>`:"";
    const content=note(through+" まで・税前")+
      row("累計",money(sum))+row("月末見込み",money(forecast))+meter+note(delta)+
      top.map(s=>`<div class="op-charge">${row(s.service||"未分類",money(s.yen))}${change(s)}<div class="ds-track"><i style="width:${Math.max(0,Math.min(100,100*s.yen/(sum||1)))}%"></i></div></div>`).join("")+
      (rest.length?`<div class="op-more">ほか ${rest.length} 件 ${e(money(Math.round(restSum*100)/100))}</div>`:"");
    return {services,sum,delta,through,forecast,content,previous:false};
  }

  function pipeline(app,sections) {
    const release=sections["release:"+app], current=sections["app:"+app];
    const runs=release?.value?.runs||[], latest=runs[0], revs=current?.value?.active||[];
    const live=revs.filter(r=>r.weight>0), rev=live[0];
    const record=runs.find(r=>r.record?.revision===rev?.name && rev && r.record?.imageDigest===("sha256:"+rev.digest));
    let match="照合待ち";
    if (live.length>1) match="複数版に配信中";
    else if (rev?.sha && latest?.sha) match=rev.sha===latest.sha?"稼働版と一致":"候補と稼働版が異なる";
    else if(record) match="配備記録と一致";
    else if(rev) match="対応する配備記録なし";
    const newer=rev&&latest&&Date.parse(rev.created)>Date.parse(latest.at);
    const stale=!!(current?.error||release?.error);
    return {release,current,runs,latest,revs,live,rev,match,newer,stale};
  }
  function stages(app,s) {
    const {latest,rev,current,release}=pipeline(app,s);
    const matched=rev&&latest&&((rev.sha&&rev.sha===latest.sha)||
      (rev.digest&&latest.record?.revision===rev.name&&latest.record?.imageDigest==="sha256:"+rev.digest));
    const mismatch=rev?.sha&&latest?.sha&&rev.sha!==latest.sha;
    const stages=[["GitHub",release?.error?null:latest?.state],["配信先",current?.error||!rev?null:"確認済み"],
      ["版の照合",current?.error||release?.error?null:matched?"一致":mismatch?"相違":null],["稼働版の状態",current?.error?null:rev?.health]];
    return '<div class="op-stages">'+stages.map(([key,value])=>{
      const cl=value==="failure"||value==="Unhealthy"||value==="相違"?"bad":value&&["Healthy","success","一致","確認済み"].includes(value)?"good":"";
      return `<div class="${cl}"><small>${key}</small><b>${e(labels[value]||value||"未確認")}</b></div>`;
    }).join("")+'</div>';
  }
  function releases(app,sections) {
    const {release,current,runs,latest,revs,match,newer,stale}=pipeline(app,sections);
    const history=runs.map(r=>`<div class="op-history"><button class="op-link" data-run="${e(r.id)}" data-repo="${e(release.value.repo)}">#${e(r.id)} ↗</button><code>${e(r.sha.slice(0,8))}</code><small>${stamp(r.at)}</small>${status(r.state)}</div>`+
      (r.record?note([r.record.releaseTag,r.record.revision,r.record.status,stamp(r.record.finishedAt)].filter(Boolean).join(" ・ ")):"")).join("");
    return card(title(app),stages(app,sections)+note("GitHub Actions ・ "+info(release))+
      (latest?row("直近の実行",status(latest.state)):"")+
      (latest?.steps?.length?`<details><summary>実行した工程（${latest.steps.length}）</summary>${latest.steps.map(s=>row(s.name,status(s.status))).join("")}</details>`:note("工程の記録なし"))+
      row("配信先との照合",tag(stale?"前回値・再確認待ち":match))+
      (newer?note("Azure の稼働版は直近の GitHub 実行より後に作成されています。"):"")+
      note("Azure ・ "+info(current))+
      revs.map(r=>row(r.name,status(r.health)+" "+e(r.weight??"—")+"%")+note([stamp(r.created),r.sha?.slice(0,12)||r.digest?.slice(0,12)].filter(Boolean).join(" ・ "))).join("")+
      (current?.value?.previous?.length?`<details><summary>以前のリビジョン</summary>${current.value.previous.map(r=>row(r.name,stamp(r.created))).join("")}</details>`:"")+
      (history?`<h3>実行履歴</h3>${history}`:note("実行履歴なし"))+link("health","稼働状況を見る",app),app);
  }
  function peakOf(load) {
    const peak=load?.value?.responsePeak;
    return !load?.error && recent(load?.at) && Number.isFinite(peak?.ms) ? peak : null;
  }
  // Flag slow answers only where a limit was set for the environment or the app.
  const slowOf=app=>Number(CloudConfig.appOf(app)?.slow_ms||CloudConfig.envs().find(x=>(x.apps||[]).some(a=>a?.name===app))?.slow_ms)||Infinity;
  function latency(app,load) {
    const peak=peakOf(load),slowMs=slowOf(app);
    if(!peak)return row("応答時間のピーク",tag("未計測"));
    const value=peak.ms.toLocaleString("ja-JP")+" ms";
    return row("応答時間のピーク",peak.ms>=slowMs?tag(value+" ・ 要確認","bad"):e(value))+
      note(stamp(peak.at)+" ・ 計測した"+peak.minutes+"分のうち最も遅い1分の平均");
  }
  function appHealth(app,s) {
    const {current,live}=pipeline(app,s), load=s["load:"+app], req=s["requests:"+app];
    const counts=req?.value||{}, entries=Object.entries(counts);
    const n=entries.reduce((sum,[,v])=>sum+v,0), failures=entries.filter(([k])=>k.startsWith("5")).reduce((sum,[,v])=>sum+v,0);
    const val=(key,unit)=>Number.isFinite(load?.value?.[key])?e(load.value[key])+unit:"—";
    return card(title(app),note("Azure ・ "+info(current))+
      (live.length?live.map(r=>row(r.name,status(r.health)+" "+status(r.running))).join(""):note("配信先未確認"))+
      row("リクエスト",entries.length?n.toLocaleString()+" 件":"—")+
      row("5xx エラー率",n?(failures/n*100).toFixed(2)+"%（"+failures+"件）":"—")+
      note(info(req))+row("応答時間（分平均の平均）",val("ResponseTime"," ms"))+
      latency(app,load)+row("CPU 使用率（平均）",val("CpuPercentage","%"))+row("メモリ使用率（平均）",val("MemoryPercentage","%"))+note(info(load))+
      link("release","配備を確認",app)+link("errors","エラーの内訳を見る",app),"直近15分");
  }
  function probe(s) {
    const p=s.probe,a=s.availability,v=p?.value;
    if(!p&&!a)return "";
    const same=v?.revision && Object.entries(s).some(([k,part])=>k.startsWith("app:")&&part.value?.active?.some(r=>r.name===v.revision&&r.weight>0));
    return card("外部からの応答",row("確認用の URL",v?tag("HTTP "+v.status,p.error?"":"good"):tag("未確認"))+note(info(p))+
      row("応答した版",e(v?.revision||"—"))+(v?.revision?note(same?"配信先と一致":"配信先との一致は未確認"):"")+
      row("直近の外形テスト",a?.value?.at?e(a.value.percent)+"% ・ "+stamp(a.value.at):"—")+
      note(info(a)+" ／ 入口の応答だけを確かめます。ログイン後の機能は含みません。"));
  }
  function jobCard(s,scope) {
    const job=s.job,v=job?.value,env=CloudConfig.env(scope);
    if(!env?.job)return "";
    return card(env.job_title||"定期ジョブ",
      note(v?.name||"実行履歴未取得")+row("直近の成功",stamp(v?.success))+
      (v?.recent||[]).map(r=>row(stamp(r.start),status(r.status))).join(""),info(job));
  }
  const depLabels={Availability:"可用性",cpu_percent:"CPU 使用率",storage_percent:"ストレージ使用率",memory_percent:"メモリ使用率",active_connections:"アクティブ接続数"};
  function dependencies(s) {
    return Object.entries(s).filter(([k])=>k.startsWith("dep:")).sort().map(([key,part])=>
      card(key.slice(4),Object.entries(part.value||{}).filter(([k])=>k!=="hourly").map(([k,r])=>row(depLabels[k]||k,e(r.value)+(k==="active_connections"?"件":"%")+" ・ "+stamp(r.at))).join("")||note("直近1時間の計測値なし"),info(part))).join("");
  }
  const resourceKey=r=>(r.kind+"/"+r.name).toLowerCase();
  const isRuleKey=key=>/^microsoft[.]insights\/(metricalerts|scheduledqueryrules|activitylogalerts)\//i.test(key);
  const isRule=r=>isRuleKey(resourceKey(r));
  function ruleInfo(r,s) {
    const key=resourceKey(r), section=s["alert:"+key], value=section?.value;
    const metric=r.kind.toLowerCase()==="microsoft.insights/metricalerts";
    const fallback=value?.state==="ResourceHealth";
    const state=fallback?s.health?.value?.[key]:value?.state;
    const source=fallback?s.health:section;
    const activity=r.kind.toLowerCase().endsWith("/activitylogalerts");
    const frequency=activity?"イベント発生時":value?.minutes?value.minutes+"分ごと":"間隔未取得";
    const type=activity?"アクティビティログ":metric?"メトリック":"ログ検索";
    let label="未取得", reason=source?info(source):"次の取得を待っています。", style="";
    if(source?.error) label=source.error==="stale"?"更新待ち":"取得失敗";
    else if(state==="Enabled") {
      label="有効"; reason="イベントを受け取る設定です。通知の到達は未確認です。";
    } else if(state==="Disabled") {
      label="無効"; reason="このルールは停止中です。";
    } else if(state==="Unsupported") {
      label="判定対象外"; reason="評価間隔が15分を超えるログ検索は、Azure が正常性を報告しません。";
    } else if(["Unhealthy","Unavailable","Degraded"].includes(state)) {
      label="要確認"; style="bad"; reason="Azure の判定は「"+labels[state]+"」です。監視条件と対象を確認してください。";
    } else if(["Healthy","Available"].includes(state)) {
      label="正常"; style="good"; reason="Azure の評価で異常は報告されていません。";
    } else if(state==="Unknown") {
      label="データ不足"; reason="Azure の判定は不明です。観測値の有無や正常性を確定できません。";
    } else if(fallback && source?.value) {
      label="データ不足"; reason="このルールの正常性は報告されていません。";
    }
    const detail=type+" ・ "+frequency+" ・ "+(fallback?"Resource Health":"Azure Monitor");
    return {label,style,html:`<details><summary>${e(r.name)}　${tag(label,style)}</summary>${note(reason)}${note(detail+(source?.at?" ・ "+stamp(source.at)+" 照会":""))}</details>`};
  }
  const group=(label,list)=>list.length?`<details class="op-group"><summary>${e(label)} ${list.length} 件</summary>${list.map(x=>x.html).join("")}</details>`:"";
  function ruleCard(rules,s) {
    if(!rules.length)return "";
    const items=rules.map(r=>ruleInfo(r,s));
    const counts=["要確認","取得失敗","更新待ち","未取得","無効","データ不足","判定対象外","有効","正常"].map(label=>{
      const n=items.filter(x=>x.label===label).length;
      return n?tag(label+" "+n,items.find(x=>x.label===label).style):"";
    }).join(" ");
    // Rules needing attention stay visible; the rest fold into one line per group.
    const attention=items.filter(x=>["要確認","取得失敗","更新待ち","未取得","無効"].includes(x.label));
    const fine=items.filter(x=>["正常","有効"].includes(x.label)), rest=items.filter(x=>!attention.includes(x)&&!fine.includes(x));
    return card("監視ルール",`<div class="op-rule-counts">${counts}</div>`+
      note("ルール名を開くと、判定理由と評価間隔を確認できます。")+
      attention.map(x=>x.html).join("")+group("正常・有効",fine)+group("データ不足・判定対象外",rest),rules.length+" 件");
  }
  function inventory(s,arch) {
    const inv=s.inventory, list=inv?.value||[], health=s.health;
    const rules=list.filter(isRule), resources=list.filter(r=>!isRule(r));
    const changes=inv?.changes||[];
    const diff=arch?card("構成の変更",changes.length?changes.slice(0,12).map(r=>row(r.name,tag(r.action)+" "+stamp(r.at))).join(""):note(inv?.since?"前回から変更なし":"次回の取得から差分を表示します。"),info(inv)):"";
    // Problems first and open; healthy ones listed; unobserved ones folded into one line.
    const items=resources.map(r=>{
      const app=s["app:"+r.name], rev=app?.value?.active?.find(a=>a.weight>0);
      const state=health?.value?.[resourceKey(r)], value=rev?.health||state;
      const group=["failure","Failed","Unhealthy","Unavailable","Degraded"].includes(value)?"bad":
        ["success","Healthy","Available","Succeeded","verified"].includes(value)?"good":"unknown";
      const html=`<details${group==="bad"?" open":""}><summary>${e(r.name)}　${status(value)}</summary>${note(r.kind+" ・ "+(r.region||""))}${row("構築状態",status(r.state))}${row("基盤の状態",status(state))}${note("構成の最終変更 "+stamp(r.changed))}${app?link("release","配備履歴",r.name):""}${arch?link("health","稼働状況",app?r.name:"")+link("cost","環境の費用"):""}</details>`;
      return {r,group,html};
    });
    const pick=g=>items.filter(x=>x.group===g);
    const bad=pick("bad"), good=pick("good"), unknown=pick("unknown");
    const counts=[bad.length?tag("要確認 "+bad.length,"bad"):"",good.length?tag("正常 "+good.length,"good"):"",unknown.length?tag("未確認 "+unknown.length):""].join(" ");
    return diff+ruleCard(rules,s)+card("インフラの状態",`<div class="op-rule-counts">${counts}</div>`+note("Azure Resource Health ・ "+info(health))+
      bad.map(x=>x.html).join("")+group("正常",good)+group("未確認（Resource Health が報告しない種類や観測なし）",unknown),inv?.value?resources.length+" 件 ・ "+info(inv):info(inv));
  }
  const levels=[["action","要対応","bad"],["watch","要観察","watch"],["info","参考情報","info"]];
  function probeSummary(part,apps) {
    const data=part?.error?null:part?.value;
    const missing=apps.filter(a=>!data?.covered?.[a]);
    const events=(data?.events||[]).filter(r=>apps.includes(r.app));
    const groups=levels.map(([key,label,style])=>({key,label,style,items:events.filter(r=>r.level===key)}));
    return {groups,missing,available:apps.length>missing.length,truncated:data?.truncated};
  }
  function probeCount(group) {
    const parts=[];
    for(const [reason,label] of [["singleTimeout","単発タイムアウト"],["rolloutTimeout","配備時"]]){
      const count=group.items.filter(r=>r.reason===reason).length;
      if(count) parts.push(label+" "+count+"件");
    }
    const sub=parts.length?"（うち"+parts.join("・")+"）":"";
    return tag(group.label+" "+group.items.length+"件"+sub,group.items.length?group.style:"");
  }
  function timeoutWindow(r) {
    const count=n=>Number.isFinite(n)?n.toLocaleString("ja-JP")+"件":"未確認";
    return `<small>同じ版の5分間（前後2分を含む） ・ 2xx ${count(r.window2xx)} ・ 5xx ${count(r.window5xx)}</small>`;
  }
  function probeHistory(part,apps) {
    const {groups,missing,available,truncated}=probeSummary(part,apps);
    const caption="直近24時間";
    if(!available) return card("ヘルスチェック",note("未確認 ・ "+(part?.error?message(part.error):part?.value?"対象アプリのシステムログがありません。":"ログの保存先（Log Analytics）を環境の設定に入れると確認できます。")),caption);
    const kinds={startup:"起動確認",readiness:"受付準備確認",liveness:"生存確認",restart:"再起動・異常終了",unknown:"種類不明"};
    const reasons={singleTimeout:"前後60秒に同じ版の別の失敗・再起動の記録なし",rolloutTimeout:"配備時に時間切れが反復。最初の失敗の翌分から同じ版で毎分2xxを確認。配備から最後の失敗の翌分まで5xxの記録なし",repeated:"同じ確認が60秒以内に複数回失敗",restart:"再起動または異常終了を検出",unhealthy:"該当する版が現在異常",recovered:"配備から5分以内に失敗、現在は同じ版で正常に配信中",previousRecovered:"旧版の配備直後に失敗、その後に同じ版の成功応答を確認",single:"単発の失敗、または正常化を未確認"};
    const detail=r=>{
      const time=new Date(r.at).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"});
      return `<div class="op-probe"><time>${e(time)}</time><div><b>${e(title(r.app))} ・ ${e(kinds[r.probe]||kinds.unknown)}</b>
        ${r.reason==="singleTimeout"?tag("単発タイムアウト","watch"):""}${r.code?tag("HTTP "+r.code):""}<small>${e(reasons[r.reason]||reasons.single)}${r.successAt?e((r.reason==="rolloutTimeout"?"（確認終了 ":"（最終2xx ")+stamp(r.successAt)+"）"):""} ・ ${e(r.revision||"版を特定できず")}</small>
        ${r.reason==="singleTimeout"?timeoutWindow(r):""}</div></div>`;
    };
    const counts=groups.map(probeCount).join("");
    return card("ヘルスチェック",`<div class="op-rule-counts">${counts}</div>`+
      note("コンテナの確認失敗・再起動などの記録です。利用者への応答エラーとは別に集計します。")+
      (missing.length?note("ログ未確認 ・ "+missing.map(title).join("、")):"")+
      (truncated?note("起動を含む最新300件のみを集計しています。"):"")+
      (groups.some(g=>g.items.length)?groups.filter(g=>g.items.length).map(g=>
        `<details class="op-probe-group" ${g.key==="info"?"":"open"}><summary>${e(g.label)}（${g.items.length}件）</summary>${g.items.map(detail).join("")}</details>`).join(""):note("取得したログに失敗・再起動の記録はありません。")),caption);
  }
  function assess(scope,s,apps,time) {
    const app=apps[0], pipe=pipeline(app,s), checks=[], ok=[], stale=[], jobHours=Number(CloudConfig.env(scope)?.job_max_hours)||0;
    for (const name of apps) {
      const {current,live,latest,rev,newer,stale:old}=pipeline(name,s);
      const label=title(name);
      const peak=peakOf(s["load:"+name]);
      if(peak?.ms>=slowOf(name))
        checks.push(["health",label+" の1分平均が "+peak.ms.toLocaleString("ja-JP")+" ms に達しました",name]);
      if (!current?.value||current.error||!live.length) stale.push(label);
      else if (live.some(r=>r.health==="Unhealthy")||current.value.state==="Stopped")
        checks.push(["health",label+" の稼働状況を確認してください",name]);
      else if (live.every(r=>r.health==="Healthy")) ok.push(name);
      else stale.push(label);
      if(!old && latest?.state==="failure" && !newer) checks.push(["release",label+" の直近の実行が失敗しました",name]);
      else if (!old && latest?.state==="success" && rev?.sha && rev.sha!==latest.sha)
        checks.push(["release",label+" の候補と稼働版が異なります",name]);
    }
    if((!s.probe?.error&&s.probe?.value?.status>=400)||(!s.availability?.error&&recent(s.availability?.value?.at)&&s.availability?.value?.percent<100))
      checks.push(["health","入口の応答を確認してください"]);
    if(s.job?.value?.recent?.[0]?.status==="Failed"&&!s.job.error) checks.push(["health","ジョブの直近の実行が失敗しました"]);
    else if(jobHours>0&&s.job?.value?.success&&!s.job.error&&Date.now()-Date.parse(s.job.value.success)>jobHours*3600000)
      checks.push(["health",(CloudConfig.env(scope).job_title||"定期ジョブ")+"の成功から"+jobHours+"時間以上が経過しました"]);
    const alerts=(s.inventory?.value||[]).filter(isRule).map(r=>ruleInfo(r,s));
    if(alerts.some(a=>a.style==="bad")) checks.push(["health","監視ルールに確認が必要です"]);
    if(s.health?.value&&!s.health.error&&Object.entries(s.health.value).some(([k,v])=>
      !isRuleKey(k)&&["Unavailable","Degraded"].includes(v)))
      checks.push(["health","基盤の状態に注意が必要です"]);
    if(!s.probe?.error&&s.probe?.value?.revision&&pipe.live.length&&!pipe.live.some(r=>r.name===s.probe.value.revision))
      checks.push(["release","入口の応答版と配信先を照合してください"]);
    const history=probeSummary(s.probes,apps);
    const actions=history.groups[0].items;
    if(actions.length) checks.unshift(["health","直近24時間のヘルスチェックで要対応の記録が "+actions.length+" 件あります"]);

    const rows=Object.values(s), missing=rows.filter(r=>r.error).length;
    const model=CloudRoom.build(s,apps,time,title);
    model.truncated=history.truncated;
    return {app,pipe,checks,ok,stale,missing,history,model,apps};
  }
  function overview(scope,s,report,cost,summary,selected) {
    const {app,pipe,checks,ok,stale,missing,history,model,apps}=report;
    const probeLinks=history.groups.slice(1).filter(g=>g.items.length).map(probeCount).join("");
    const staleInfo=missing?"情報源 "+missing+" 件で取得できない項目があります。":"";
    const freshness=cost.through==="集計待ち"?"Azure 費用の集計待ち":cost.through+" までの税前実額";
    const hero=checks.length?checks[0][1]:stale.length?"稼働状態を確認できないアプリがあります":
      ok.length===apps.length&&apps.length?"配信中のアプリはすべて正常です":"稼働状況を確認中";
    const metric=(tab,label,value,caption)=>`<button type="button" class="ds-card op-metric" data-to="${tab}"><span>${e(label)} ↗</span><b>${e(value)}</b><small>${e(caption)}</small></button>`;
    const changes=s.inventory?.error?null:s.inventory?.changes?.filter(c=>Date.now()-Date.parse(c.at)<86400000);

    return `<div class="op-hero cr-hero">${tag(checks.length?"要確認 "+checks.length+"項目":stale.length||missing?"一部未確認":"配信先の状態",checks.length?"bad":stale.length||missing?"watch":"good")}
      <h2>${e(hero)}</h2>${note([stale.length?"未確認　"+stale.join("・"):"",staleInfo,CloudConfig.env(scope)?.probe_url?"入口の応答と業務機能の成否は別々に確認します。":""].filter(Boolean).join("　"))}
      ${checks.map(([tab,label,name],i)=>link(tab,i===0?"詳細を確認":label,name)).join("")}
      ${probeLinks?`<div class="op-rule-counts">${probeLinks}${link("health","ヘルスチェック履歴")}</div>`:""}</div>
      <div class="op-metrics">${metric("health","正常なアプリ",apps.length?ok.length+" / "+apps.length:"—","配信先の状態")}
      ${metric("release",title(app)+" の稼働版",pipe.rev?.sha?.slice(0,8)||pipe.rev?.digest?.slice(0,8)||"未確認",pipe.stale?"前回の情報":pipe.match)}
      ${metric("cost","Azure 今月累計",money(cost.sum),Number.isFinite(cost.sum)?cost.delta:freshness)}
      ${metric("arch","構成の変更",changes&&!s.inventory.error?changes.length+" 件":"—",changes?"観測した直近24時間":"比較待ち")}</div>
      ${CloudRoom.timeline(model,selected)}
      <div class="op-pair"><div class="op-col">${card("リリース",stages(app,s)+apps.map(name=>{
        const a=pipeline(name,s);
        return row(title(name),status(a.latest?.state))+note("GitHub "+(a.latest?stamp(a.latest.at):info(a.release))+" ／ Azure "+stamp(a.rev?.created));
      }).join("")+(pipe.newer?note("直近の GitHub 実行後に稼働版が作成されています。"):"")+link("release","配備記録を見る"))}${summary}</div>
      ${card(CloudConfig.label(scope)+"の Azure 費用",cost.content+link("cost","費用を詳しく見る"))}</div>`;
  }
  function create({readErrors,view,state,getData,go,scopeOf,openEnvironment,architectureNotes,summary=()=>""}) {
    const map=CloudArchitecture.create(view);
    const monitor={span:24,at:null};
    const snapshots={}, pending=new Set();
    let filtered="", comparing=false, selected=null;
    const selectedCost=(scope,month)=>{
      const db=getData()?.months||{};
      return costs(db[month],db[previous(month)],scope);
    };
    const resources=CloudResources.create();
    function snapshot(scope) {
      const snap=snapshots[scope], apps=snap?.apps||[];
      const age=Date.now()/1000-snap?.time;
      const stale=!(age>=-60 && age<=600);
      const ready=snap?.state==="ready" && !stale && apps.length>0;
      const s=Object.fromEntries(Object.entries(snap?.sections||{}).map(([key,r])=>
        [key,r.error||!ready||!recent(r.at)?{...r,error:r.error||"stale",value:undefined,changes:undefined}:r]));
      return {scope,snap,s,apps,stale,report:ready?assess(scope,s,apps,snap.time):null,
        reason:snap?.state==="ready"?"更新待ち":message(snap?.state),at:snap?.time*1000,
        loading:pending.has(scope),cost:selectedCost(scope,nowMonth())};
    }
    const currentRows=()=> (comparing?CloudConfig.scopes():[scopeOf()]).map(snapshot);
    const draftButton='<button type="button" class="ds-btn sm" data-draft>調査依頼を下書き</button>';
    function update(scope) {
      const el=view.querySelector("#op-body");
      if(!el || (scope!==scopeOf()&&!comparing)) return;
      const active=document.activeElement;
      const focusKey=el.contains(active) ? ["compare","environment","draft","refresh","hour"].find(k=>k in active.dataset) : null;
      const restore=()=>{if(focusKey)el.querySelector('[data-'+focusKey+'="'+CSS.escape(active.dataset[focusKey])+'"]')?.focus({preventScroll:true});};
      if(comparing) {
        const rows=currentRows();
        el.innerHTML=`<div class="op-line cr-actions"><button type="button" class="op-link" data-compare>← ${e(CloudConfig.label(scopeOf()))}に戻る</button>
          <div>${draftButton}<button class="ds-btn sm" type="button" data-refresh ${rows.some(r=>r.loading)?"disabled":""}>すべて再確認</button></div></div>
          ${CloudRoom.comparison(rows,money,stamp)}`;
        restore();
        return;
      }
      const {snap,s,apps,stale,report,cost}=snapshot(scope);
      const list=filtered&&apps.includes(filtered)?[filtered]:apps;
      const loading=pending.has(scope);
      const stateText=loading?"更新中…":snap?.state==="ready"?"確認 "+stamp(snap.time*1000)+" JST":message(snap?.state);
      const caption=`<div class="op-line"><small>${e(stateText)} ・ 5分間は取得結果を再利用</small>
        <div>${state.tab==="home"?(CloudConfig.scopes().length>1?'<button class="ds-btn sm" type="button" data-compare>環境を比較</button>':"")+draftButton:""}<button class="ds-btn sm" type="button" data-refresh ${loading?"disabled":""}>再確認</button></div></div>`;
      const azureError=snap?.sections?.azure?.error;
      const warning=loading?"":snap?.state!=="ready"?note("Azure から取得できていません。PC の画面で開き、Azure CLI のログインと環境の設定を確認してください。"):
        azureError?note("Azure から取得できていません（"+message(azureError)+"）。この PC で Azure CLI にログインしてから、再確認してください。"):"";
      const errors=Object.entries(s).filter(([,r])=>r.error);
      const sourceName=k=>{
        const [source,app]=k.split(":");
        const labels={alert:"監視ルール",azure:"Azure 接続",health:"Azure Resource Health",inventory:"リソース一覧",job:"ジョブ",probe:"入口の応答",probes:"ヘルスチェック履歴",availability:"外形監視",monthly:"月間の外形監視",uptime:"外形監視の月別履歴",app:"配信先",requests:"要求数",load:"負荷",release:"GitHub",dep:"依存先"};
        return (labels[source]||source)+(app?" ・ "+app:"");
      };
      const details=errors.length?`<details class="op-errors"><summary>未取得・前回値の項目（${errors.length}）</summary>${errors.map(([k,v])=>row(sourceName(k),e(info(snap.sections[k].error?snap.sections[k]:v)))).join("")}</details>`:"";
      const head=caption+warning+details+(stale&&snap?.time?note("古い情報または時刻の不一致です。再確認してください。"):"");
      const focus=filtered?link(state.tab,"全アプリを表示"):"";
      let content="";
      if(state.tab==="home"&&!report) content=card("運用情報",loading?DSUI.loading("stats","配信先と監視結果を取得中…"):note("稼働状態は未確認です。"))+card("今月の Azure 費用",cost.content+link("cost","費用へ"));
      else if(state.tab==="home") content=overview(scope,s,report,cost,summary(),selected);
      if(state.tab==="monitor")content=report?'<div class="mon"></div>':loading?DSUI.loading("stats","監視結果を取得中…"):note("新しい監視結果がありません。再確認してください。");
      if(state.tab==="release") content=focus+(list.length?list.map(a=>releases(a,s)).join(""):loading?DSUI.loading("rows","実行履歴と稼働版を照会しています…"):note("配備履歴は未取得です。"));
      if(state.tab==="resources")content='<div class="rs"></div>';
      if(state.tab==="arch") content=link("resources","リソース一覧")+'<div id="architecture"></div>'+architectureNotes()+inventory(s,true);
      if(state.tab==="health")content=focus+note("時刻は日本時間です。— は計測値なし。待機中のアプリは要求に応じて起動します。")+
        (list.some(a=>slowOf(a)<Infinity)?note("応答時間は1分平均が設定した目安以上で要確認。起動待ちを含まない場合があります。")+link("errors","起動時間を見る"):"")+
        probeHistory(s.probes,list)+
        `<div class="op-pair">${list.map(a=>appHealth(a,s)).join("")}${probe(s)}${jobCard(s,scope)}${dependencies(s)}</div>`+inventory(s,false);
      const text=n=>n.querySelector("summary")?.innerText;
      const seen=new Set([...el.querySelectorAll("details")].map(text));
      const open=[...el.querySelectorAll("details[open]")].map(text);
      if(state.tab==="home") content=link("improve","改善提案を見る")+content;
      const search=active?.matches(".rs input[type=search]")?[active.selectionStart,active.selectionEnd]:null;
      el.innerHTML=head+content;
      if(state.tab==="resources"){
        resources(el.querySelector(".rs"),scope,s,getData(),loading,stamp,link);
        if(search){
          const input=el.querySelector(".rs input");input.focus({preventScroll:true});input.setSelectionRange(...search);
        }
        restore();return;
      }
      if(state.tab==="monitor"&&report)CloudMonitor.mount(el.querySelector(".mon"),scope,s,report,title,stamp,link,monitor,readErrors);
      if(state.tab==="arch")map.render(el.querySelector("#architecture"),scope,s,cost,money,stamp,report?.model);
      restore();
      // Keep what the user opened or closed; new items keep their default (problems start open).
      el.querySelectorAll("details").forEach(n=>{if(seen.has(text(n)))n.open=open.includes(text(n));});
    }
    async function fetchOps(force=false,scope=scopeOf()) {
      if(!CloudConfig.env(scope)||pending.has(scope))return;
      const age=Date.now()/1000-snapshots[scope]?.time;
      if(!force&&snapshots[scope]?.state==="ready"&&age>=0&&age<300)return;
      pending.add(scope);update(scope);
      const r=await CloudLink.request("cloud.operations.v1",{scope});
      pending.delete(scope);
      if(r.state==="ready"&&r.scope===scope){snapshots[scope]=r;CloudConfig.observe(scope,r.sections?.inventory?.value);}
      else snapshots[scope]={...snapshots[scope],state:r.state==="ready"?"failed":r.state};
      update(scope);
      if(r.state==="busy" && scope===scopeOf()&&!comparing)setTimeout(()=>{if(scope===scopeOf()&&!comparing&&view.querySelector("#op-body"))fetchOps(true);},12000);
    }
    function refreshAll(force=false){
      for(const scope of CloudConfig.scopes()) fetchOps(force,scope);
      update(scopeOf());
    }
    function mount(app=""){
      if(state.tab==="arch"&&app?.causes){map.openCauses(app.causes);app="";}
      if(state.tab==="arch"&&Number.isFinite(app)){map.openHistory(app);app="";}
      monitor.at=null;
      filtered=app;
      comparing=false;
      selected=null;
      if(!CloudConfig.env(scopeOf()))return;
      if(!["home","monitor","release","arch","health","resources"].includes(state.tab))return;
      view.insertAdjacentHTML("beforeend",'<div id="op-body"></div>');
      fetchOps(); update(scopeOf());
    }
    view.addEventListener("click",ev=>{
      const b=ev.target.closest("button");if(!b)return;
      if(b.causeData)return go("arch",{causes:b.causeData});
      if(b.dataset.replayAt)return go("arch",Number(b.dataset.replayAt));
      if(b.dataset.environment) return openEnvironment(b.dataset.environment);
      if(b.hasAttribute("data-compare")){
        comparing=!comparing;
        if(comparing) refreshAll();
        else {fetchOps();update(scopeOf());}
        view.querySelector("[data-compare]")?.focus({preventScroll:true});
        return;
      }
      if(b.hasAttribute("data-draft")){
        DSUI.chat(CloudRoom.draft(currentRows(),money,stamp,selected),{draft:true})
          .catch(()=>DSUI.toast("下書きを開けませんでした"));
        return;
      }
      if(b.dataset.hour){
        selected=Number(b.dataset.hour);
        const report=snapshot(scopeOf()).report;
        if(!report)return update(scopeOf());
        view.querySelector(".cr-history").outerHTML=CloudRoom.timeline(report.model,selected);
        view.querySelector('[data-hour="'+selected+'"]')?.focus({preventScroll:true});
        return;
      }
      if(b.dataset.to)go(b.dataset.to,b.dataset.app);
      if(comparing&&b.hasAttribute("data-refresh"))return refreshAll(true);
      if(b.hasAttribute("data-refresh"))fetchOps(true);
      if(b.dataset.run&&/^[\w.-]+\/[\w.-]+$/.test(b.dataset.repo)&&/^\d+$/.test(b.dataset.run))
        DayShirube.call("ui.openReference",{target:"https://github.com/"+b.dataset.repo+"/actions/runs/"+b.dataset.run}).catch(()=>DSUI.toast("履歴を開けませんでした"));
    });
    document.addEventListener("visibilitychange",()=>{
      if(!document.hidden&&view.querySelector("#op-body")){update(scopeOf());if(!comparing)fetchOps();}
    });
    setInterval(()=>{
      if(document.hidden||!view.querySelector("#op-body"))return;
      if(comparing)return update(scopeOf());
      fetchOps();
    },60000);
    return {mount,resetMap:map.reset,refresh:()=>update(scopeOf()),selectedCost,forget(){for(const k of Object.keys(snapshots)){delete snapshots[k];CloudConfig.observe(k,[]);}comparing=false;}};
  }
  return {create,costs,pipeline,request:CloudLink.request};
})();
