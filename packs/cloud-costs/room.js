"use strict";
// Build both views from the same sanitized, per-environment snapshot.
const CloudRoom = (() => {
  const {esc:e} = DSUI;
  const hour = 3600000;
  const n = value => value.toLocaleString("ja-JP");
  const clock = ms => new Date(ms).toLocaleTimeString("ja-JP",{timeZone:"Asia/Tokyo",hour:"2-digit",minute:"2-digit"});
  const range = bin => clock(bin.start)+"〜"+clock(bin.start+hour);
  const count = bin => bin.covered ? n(bin.errors)+"件"+(bin.partial?"以上":"") : "未計測";
  const probeName = {startup:"起動確認",readiness:"受付準備",liveness:"生存確認",restart:"再起動・異常終了"};
  const kinds = {action:"要対応",watch:"要観察",info:"参考情報"};
  const label = {success:"成功",failure:"失敗",cancelled:"中止",in_progress:"実行中",queued:"待機",skipped:"スキップ"};

  function build(s, apps, time, title) {
    const end = Math.floor(time*1000/60000)*60000;
    const start = end-24*hour;
    const bins = Array.from({length:24},(_,i)=>({
      start:start+i*hour, errors:0, requests:0, covered:0, events:[], apps:[], byApp:new Map()
    }));
    function add(at,kind,text,tab,app="") {
      const ms = Date.parse(at);
      const bin = bins[Math.floor((ms-start)/hour)];
      if (bin) bin.events.push({ms,kind,text,tab,app});
    }
    for (const app of apps) {
      const req = s["requests:"+app];
      const aligned = !req?.error && Math.floor(Date.parse(req?.at)/60000)*60000===end && req.hourly?.length===24;
      bins.forEach((bin,i)=>{
        const point = aligned && req.hourly[i];
        const valid = Number.isFinite(point?.requests) && Number.isFinite(point.errors) &&
          point.errors>=0 && point.errors<=point.requests;
        bin.apps.push([title(app),valid ? n(point.errors)+" / "+n(point.requests) : "未計測"]);
        if (!valid) return;
        bin.byApp.set(app,point);
        bin.covered++;
        bin.errors+=point.errors;
        bin.requests+=point.requests;
      });
      for (const run of s["release:"+app]?.value?.runs||[])
        add(run.at,"change",title(app)+" ・ GitHub 更新 "+(label[run.state]||run.state),"release",app);
      const revs = s["app:"+app]?.value;
      for (const rev of [...(revs?.active||[]),...(revs?.previous||[])])
        add(rev.created,"change",title(app)+" ・ 版を作成 "+rev.name,"release",app);
    }
    for (const r of s.probes?.value?.events||[]) {
      if (apps.includes(r.app) && Object.hasOwn(kinds,r.level))
        add(r.at,r.level,title(r.app)+" ・ "+(probeName[r.probe]||"チェック")+" ・ "+kinds[r.level]+(r.reason==="singleTimeout"?"（単発タイムアウト）":r.reason==="rolloutTimeout"?"（配備時）":""),"health",r.app);
    }
    if (!s.inventory?.error) for (const change of s.inventory?.changes||[])
      add(change.at,"change","構成を観測 ・ "+change.action+" "+change.name,"arch");
    for (const bin of bins) {
      bin.partial = bin.covered<apps.length;
      bin.events.sort((a,b)=>b.ms-a.ms);
      bin.checks = bin.events.filter(r=>r.kind!=="change");
      bin.changes = bin.events.length-bin.checks.length;
      bin.level = Object.keys(kinds).find(k=>bin.checks.some(r=>r.kind===k));
    }
    const missing = [];
    if (apps.some(app=>!s.probes?.value?.covered?.[app])) missing.push("ヘルスチェック");
    if (apps.some(app=>(CloudConfig.appOf(app)?.repo&&!s["release:"+app]?.value) || !s["app:"+app]?.value)) missing.push("リリース");
    if (!s.inventory?.since || s.inventory.error) missing.push("構成差分");
    const measured = bins.filter(b=>b.covered).length;
    const total = bins.reduce((sum,b)=>sum+b.errors,0);
    const peak = bins.reduce((a,b)=>a.errors>b.errors?a:b);
    const partial = bins.some(b=>b.partial);
    const value = measured ? n(total)+"件"+(partial?"（観測分）":"") : "未計測";
    return {bins,peak,value,measured,missing,partial,end,total};
  }

  function timeline(model,selected) {
    const {bins,peak,value,measured,missing,partial,end,total} = model;
    const active = bins.find(b=>b.start===selected) || (total ? peak :
      bins.findLast(b=>b.events.length) || bins.findLast(b=>b.covered) || bins[23]);
    const cells = bins.map((bin,i)=>{
      const info = range(bin)+" ・ 5xx "+count(bin)+" ・ チェック "+bin.checks.length+"件 ・ 版と構成 "+bin.changes+"件";
      const height = bin.errors ? Math.max(10,Math.round(100*bin.errors/peak.errors)) : 0;
      return `<button type="button" class="cr-hour" data-hour="${bin.start}" aria-pressed="${bin===active}" aria-label="${e(info)}" title="${e(info)}">
        <span class="cr-bar ${bin.covered?"":"gap"}"><i style="height:${height}%"></i></span>
        <span class="cr-cell ${bin.level||""}">${bin.checks.length||""}</span>
        <span class="cr-cell ${bin.changes?"change":""}">${bin.changes||""}</span>
        <small>${i%3===0?clock(bin.start):""}</small></button>`;
    });
    const chart = [0,6,12,18].map(i=>`<div class="cr-axis ${i===12?"split":""}"><b>5xx</b><b>チェック</b><b>版・構成</b></div>`+
      cells.slice(i,i+6).join("")).join("");
    const grouped = new Map();
    for (const r of active.events) {
      const key = [clock(r.ms),r.app,r.kind,r.text].join("|");
      if (!grouped.has(key)) grouped.set(key,{...r,count:0});
      grouped.get(key).count++;
    }
    const list = [...grouped.values()].map(r=>`<button type="button" data-to="${r.tab}" data-app="${e(r.app)}"><time>${clock(r.ms)}</time><span>${e(r.text)}${r.count>1?" × "+r.count:""}</span> →</button>`).join("");
    const note = [partial?"HTTP は一部未計測。斜線は全アプリ未計測です。":"",
      missing.length?missing.join("・")+" に未確認の項目があります。":"",
      model.truncated?"チェックは最新300件の範囲です。":""].filter(Boolean).join(" ");
    return `<section class="ds-card cr-history">
      <div class="op-line"><strong>直近24時間の記録</strong><small>1時間ごと ・ ${clock(end)} JST まで</small></div>
      <div class="cr-caption"><b>HTTP 5xx　${e(value)}</b>　${total?"最多 "+range(peak)+" に "+count(peak):"計測あり "+measured+" / 24 時間"}</div>
      <div class="cr-chart">${chart}</div>
      <div class="cr-legend"><span class="action">要対応</span><span class="watch">要観察</span><span class="info">参考</span><span class="change">版・構成</span></div>
      ${note?`<p class="op-note">${e(note)}</p>`:""}
      <div class="cr-detail" aria-live="polite"><div class="op-line"><strong>${e(new Date(active.start).toLocaleDateString("ja-JP",{timeZone:"Asia/Tokyo",month:"numeric",day:"numeric"}))}　${range(active)}</strong>
        <button class="op-link" data-to="errors">エラー分析へ →</button></div>
        <div class="cr-breakdown"><small>5xx / 全応答</small>${active.apps.map(([app,text])=>`<span>${e(app)}　<b>${e(text)}</b></span>`).join("")}</div>
        ${list?`<div class="cr-log">${list}</div>`:'<p class="op-note">この時間帯に取得できたチェックの失敗・再起動・版や構成の記録はありません。</p>'}
      </div>
      <small>時間帯を選ぶと内訳が出ます。チェックの失敗と HTTP 5xx は別の記録です。</small>
    </section>`;
  }

  function comparison(rows, money, stamp) {
    const items = rows.map(({scope,loading,at,reason,report,cost})=>{
      const name = CloudConfig.label(scope);
      const {checks,ok,apps,history,model,stale,missing} = report||{};
      const partial = report && (missing || stale.length || history.missing.length || model.partial || model.missing.length);
      const tone = checks?.length?"bad":!report||partial?"watch":"good";
      const state = !report?loading?"取得中…":reason:checks.length?"要確認 "+checks.length+"項目":partial?"一部未確認":"配信先は正常";
      const gaps = report ? [...model.missing, model.partial?"HTTP 応答":"",missing?"情報源 "+missing+"件":""].filter(Boolean) : [];
      const line = (a,b)=>`<div><small>${e(a)}</small><b>${e(b)}</b></div>`;
      return `<article class="ds-card cr-env">
        <h3>${e(name)}</h3><span class="op-tag ${tone}">${e(state)}</span>
        <p>${e(checks?.[0]?.[1] || (!report?"稼働状況は未確認です。":partial?"未確認あり ・ "+(gaps.join("、")||"配信先"):model.total?"HTTP 5xx の内訳を確認できます。":"配信中のアプリに異常は見つかりません。"))}</p>
        ${line("正常なアプリ",report?ok.length+" / "+apps.length:"—")}
        ${line("5xx ・ 24時間",model?.value||"—")}
        ${line("Azure 累計",money(cost.sum))}
        ${line("月末見込み",money(cost.forecast))}
        <small>${e(cost.through)}${cost.previous?" ・ 前回値":""}</small>
        <div class="cr-open"><small>${e(loading?"更新中…":report?stamp(at)+" JST":"未確認")}</small>
        <button class="ds-btn sm" type="button" data-environment="${scope}" aria-label="${e(name)}の概況を開く">概況へ →</button></div>
      </article>`;
    });
    return `<div class="cr-environments">${items.join("")}</div>
      <p class="op-note">稼働は環境ごとの確認時刻、費用は各集計日までの Azure 税前実額です。共通費・AI・固定費は含みません。月末見込みは直近最大3日の平均で試算します。</p>`;
  }

  function draft(rows,money,stamp,selected) {
    const lines = rows.map(({scope,report,at,cost})=>{
      const name = CloudConfig.label(scope);
      const expense = "Azure 税前 "+cost.through+(cost.previous?"（前回値）":"")+" "+money(cost.sum)+"、月末見込み "+money(cost.forecast);
      if (!report) return name+"　稼働は未確認。"+expense;
      const {model,ok,apps,checks,missing,history} = report;
      const focus = rows.length===1 && model.bins.find(bin=>bin.start===selected);
      return [name+"　"+stamp(at)+" JST", "正常な配信先 "+ok.length+"/"+apps.length,
        focus?"選択した時間帯 "+stamp(focus.start)+"〜"+clock(focus.start+hour)+" JST、HTTP 5xx "+count(focus)+"、チェック記録 "+focus.checks.length+"件、版・構成の記録 "+focus.changes+"件":"",
        "要確認 "+checks.length+"項目", ...checks.slice(0,3).map(c=>c[1]),
        "24時間の HTTP 5xx "+model.value+(model.total?"、最多 "+range(model.peak)+" "+count(model.peak):""),
        "取得できなかった情報源 "+missing+"件",history.missing.length?"ヘルスチェックに未確認あり":"",
        history.truncated?"ヘルスチェックは最新300件のみ":"", expense].filter(Boolean).join("。");
    });
    return ["クラウド運用室の次の観測結果をもとに、優先して確認することを根拠と次の一手つきで整理して。時刻の重なりだけで原因を断定せず、未確認と異常を分けて。設定変更・配備・通知は行わないでください。",...lines].join("\n\n");
  }
  return {build,timeline,comparison,draft};
})();
