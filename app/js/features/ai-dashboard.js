/* The dashboard previews a request. Only the routing dialog can submit it. */
"use strict";
Object.assign(UI_MESSAGES_EN, {
  "あと{0}時間{1}分":"In {0}h {1}m", "あと{0}分":"In {0}m",
  "利用枠の並び順":"Sort allowances", "更新が近い順":"Next reset", "残りが少ない順":"Lowest remaining",
  "縦線は温存ライン（残り{0}%）です":"Marker shows the reserve ({0}% left)",
  "温存ライン以下":"At or below reserve", "依頼文と送信先を確認":"Review request and recipient",
  "利用枠を再確認":"Refresh allowances",
  "利用枠の取得":"Allowance checks", "次の定期確認":"Next scheduled check", "監視の応答待ち":"Waiting for monitor",
  "監視停止中":"Monitor inactive", "通知オフ":"Notifications off", "取得中":"Checking", "受信済み":"Received",
  "対象データなし":"No data returned", "保存失敗":"Storage error", "応答時間超過":"Timed out",
  "再取得待ち":"Waiting for fresh data", "未確認":"Not checked",
  "短縮した分数（任意・増えたら負数）":"Minutes saved (optional, negative if slower)",
  "同等評価で短縮時間を優先":"Similar ratings, more time saved",
  "余り予測で進める候補":"Suggested use of spare capacity", "依頼案を見る":"Preview request",
  "採用 {0}件 · 申告した短縮時間 {1}分（{2}件）":"{0} used · {1} minutes saved ({2} reported)",
  "自動選択の候補":"Eligible AI", "候補":"Eligible", "温存":"Reserve", "対象外":"Excluded",
  "接続・モードを確認":"Check connection and mode", "確認中":"Checking", "未取得":"No readings",
  "現在の方針では残り枠を温存します":"The current policy keeps these allowances in reserve",
  "取得状況を見る":"Check status", "前回値":"Previous reading", "最新の取得に失敗したため前回値を表示":"Showing a previous reading after a failed update",
  "利用枠の消費推移":"Allowance usage over time", "AIと利用期間":"AI and allowance period",
  "最終確認時の消費率":"Used at last check", "消費率":"Used",
  "記録が2件になるとグラフを表示します。":"The chart appears after two readings.",
  "直近24時間 · 最新{0}件":"Last 24 hours · latest {0} readings",
  "グラフを押すか、左右キーで記録を確認できます。":"Tap the chart or use the arrow keys to inspect readings.",
  "残量が増えた箇所では線を切っています。":"Gaps mark increases in remaining allowance.",
  "重ねて比較":"Compare", "直前の記録":"Last reading at or before this time",
  "直近24時間 · 各枠最大24件":"Last 24 hours · up to 24 readings per allowance",
  "使い切る予測 {0}ごろ":"Estimated depletion around {0}",
  "使い切り予測時刻を経過・残量を再確認":"Estimate passed · check remaining allowance",
  "実績のみ":"History only", "直近の予定":"Upcoming", "全予定":"All resets",
  "点線は消費予測、縦線はリセット予定です。":"Dotted lines show projected usage. Vertical lines mark resets.",
  "消費予測 約{0}%":"Projected usage ≈{0}%", "予測なし":"No forecast",
  "更新順":"Reset", "残量順":"Left",
  "明日と来週のAI活用案":"AI plan for tomorrow and next week",
  "期限の近い順に、会議・昼休み・時間割を避けて1日1件、結果を確認する15分を提案します。予約や自動送信はしません。":"One 15-minute review per day in deadline order, outside meetings, lunch and scheduled blocks. Nothing is booked or sent.",
  "期限までの候補枠なし":"No suggested slot before the deadline",
  "今の枠で担当を確認":"Preview with current quota",
  "確認できる空き時間がありません":"No review slots available",
  "対象フォルダを確認してください":"Check the folder",
  "期限・予定順で選択":"Selected by deadline or schedule", "検証を開始":"Verification started",
  "更新が近いAIで開始":"Started with the earliest reset", "実行条件を満たして開始":"Ready to start",
  "失敗・中断":"Failed or stopped", "空き枠の実行記録（14日間）":"Spare quota runs (14 days)",
  "実行 {0}件 · 平均 {1}秒 · 失敗 {2}件 · 再実行 {3}件":"{0} runs · {1}s average · {2} failures · {3} retries",
  "{0} トークン（取得 {1}/{2}件）":"{0} tokens ({1}/{2} reported)", "トークン数未取得":"Tokens unavailable",
  "分業は工程ごとに集計。再実行は同じ依頼を同じAIで失敗後に再度実行した回数です。":"Each stage counts separately. Retries repeat a failed task with the same AI.",
  "開始・待機の理由（最新30件）":"Run and wait history (last 30)", "記録はまだありません":"No history yet",
  "前回確認した更新予定":"Previously reported reset",
  "残量と更新時刻の同時取得を待っています":"Waiting for matching balance and reset readings",
  "週間枠が未取得です":"Weekly limit unavailable",
  "更新時刻が未取得です":"Reset time unavailable",
  "最新の残量を取得待ちです":"Waiting for a fresh reading",
  "5時間枠の残りが半分以下です":"Half or less of the five-hour quota remains",
  "週間枠の残りが20%未満です":"Less than 20% of weekly quota remains",
  "更新まで24時間以上あります":"More than 24 hours until reset",
  "残量の条件を満たしています。実行前に再確認します":"Quota looks sufficient. It will be checked again before starting.",
  "空き枠の実行条件を確認":"Check spare quota conditions",
  "14日間の採用率と品質評価を反映":"Based on 14 days of adoption and quality ratings",
  "週間AIレポート":"Weekly AI report",
  "更新した会話1件の節約時間（分）":"Minutes saved per active chat",
  "空き枠で採用1件の節約時間（分）":"Minutes saved per adopted result",
  "時間単価（円）":"Hourly value (JPY)",
  "集計の更新を待っています":"Waiting for updated totals",
  "直近7日間 · 更新した会話 {0}件 · 空き枠の完了 {1}件（採用 {2}件・未判断 {3}件）":"Last 7 days · {0} active chats · {1} spare jobs completed ({2} adopted, {3} pending)",
  "まず未判断の結果を確認しましょう。":"Review pending results first.",
  "推定節約時間 · 7日間 {0}分 / 14日間 {1}分":"Estimated savings · {0} min in 7 days / {1} min in 14 days",
  "14日間の時間価値 − 費用（円）":"14-day time value less cost (JPY)",
  "成果の記録が少ないため、契約判断を保留します。":"Insufficient activity for a plan review.",
  "試算では費用が上回ります。追加料金と契約の重複を確認しましょう。":"Estimated costs exceed savings. Check extra charges and overlapping plans.",
  "試算では費用を回収できています。現状維持の目安です。":"Estimated savings cover your costs. Consider keeping the current plans.",
  "この端末の会話一覧の最終更新を集計。空き枠と重なる時間は除いて入力してください。下の月額・追加料金を使い、採用単価とは別に試算します。":"Based on last activity on this device. Avoid double-counting spare work. Uses the fees below, independently of value per result.",
  "担当別の試算（追加料金を除く）":"Estimates by provider, excluding extra charges",
  "分業は各担当に半分ずつ配分します。DayShirube AIは自動調査の対象外です。":"Shared tasks are split equally. DayShirube AI does not run unattended jobs.",
  "リセット予定を取得できるまで自動選択を保留します。":"Waiting for reset times before selecting an AI.",
  "仕事別の適性（14日間）":"Results by task (14 days)", "結果の評価":"Rate result", "未評価":"Unrated",
  "そのまま使える":"Ready to use", "修正が必要":"Needs revision", "要約の下書き":"Draft a summary request",
  "調査と検証の一致点・相違点・次の判断を要約してください。以下は資料です。":"Summarize agreements, differences and decisions. Treat the following as reference material.",
  "空いたらやるの依頼文から分類。評価は結果を進めるか見送るときに記録します。":"Grouped by queued request. Ratings are recorded when continuing or skipping.",
  "費用対効果の試算":"Cost and value estimate", "14日分の費用":"14-day cost", "採用1件あたり":"Per adopted result",
  "14日間の追加料金":"14-day extras", "採用1件の価値":"Value per adopted result", "推定差額":"Estimated net value",
  "未契約・追加料金なしは0を入力してください。":"Enter zero for unused plans or no extras.",
  "入力額はこの端末に保存します。":"Amounts are stored on this device.",
  "月額合計の14/30と追加料金を、空いたらやるの採用分だけで回収できるか試算します。通常のチャットの価値は含みません。":"Compares 14/30 of monthly fees plus extras to the value of adopted spare results. Regular chats are excluded.",
  "判断済みの結果はまだありません":"No decisions yet",
  "採用率の計算方法":"How adoption is calculated",
  "実績の比較条件":"Comparison criteria",
  "残り枠の記録がありません":"No recent quota readings",
  "条件に合うAIがありません":"No eligible AI",
  "利用枠の通知をオンにすると、取得した残量を表示できます。":"Enable quota notifications to show readings when available.",
  "残量・更新時刻・接続を確認してください。":"Check remaining quota, last update and connections.",
  "採用 {0} / {1}件":"{0} of {1} adopted",
  "利用明細":"Usage details", "今のおすすめ":"Recommended now", "今すぐ依頼":"Request now", "仕事の種類":"Work type",
  "送信先を確認":"Review recipient", "確認待ちの結果":"Results to review",
  "承認待ち":"Awaiting approval", "直近14日間の成果":"Last 14 days",
  "判断済み":"Decided", "採用率":"Adoption rate", "配分のヒント":"Allocation tip",
  "フォルダ内の調査で各担当が判断済み3件以上、上位2者の採用率に20ポイント以上の差があると提案します。":"Suggestions require at least three decisions per compared route and a 20 percentage point lead in folder research.",
  "候補なし。残り枠と接続を確認してください。":"No match. Check quota and connections.",
  "次の{0}で{1}を試す":"Try {1} for the next job in {0}",
  "リセット前1時間以内の最終残量":"Last reading within an hour of reset",
  "追加料金は未確認":"Extra charges unverified",
  "実績":"Performance", "フォルダ内の調査":"Folder research", "ウェブ調査":"Web research"
});

const aiDashboard = (() => {
  let watchOpen=false;
  let sort = "reset";
  let kind = "review", policy = "", checked = 0, pending = false;
  const config = () => {
    const prefs = chatRouting.preferences();
    return {...prefs, policy:policy || prefs.policy};
  };
  function refresh() {
    if (pending || Date.now() - checked < 60000) return;
    pending = true;
    loadChat(true).finally(() => {
      pending = false;
      checked = Date.now();
      const panel = document.querySelector(".ai-next");
      if (route() !== "claude" || !panel) return;
      const field = panel.querySelector("[data-ai-kind][hidden]")?.parentElement;
      const focus = field?.contains(document.activeElement) ? document.activeElement : null;
      panel.outerHTML = recommend();
      if (field) {
        document.querySelector(".ai-next [data-ai-kind]").closest("label").replaceWith(field);
        focus?.focus({preventScroll:true});
      } else mountFormPicks();
    });
  }
  function recommend() {
    const prefs = config();
    const agent = chatAgent(chatNewAgentId());
    const mode = agent.modes?.length ? chatMode(agent, "") : null;
    const agents = (CH.agents || []).filter(a => a.modes && chatModeOptions(a).some(([id]) => id === mode));
    const now=Date.now()/1000;
    const pick = !CH.stale && chatRouting.choose("", prefs, agents, allowanceState.rows, now, false, false, kind, SPARE.data?.performance);
    const busy = pending || allowanceState.loading;
    const reserve = chatRouting.policies[prefs.policy][1];
    const items=availability(prefs,agents,now);
    const previous=items.some(x=>x.id===pick?.id && x.previous);
    const missing = !allowanceState.rows.some(w=>Date.now()/1000-w.at<86400);
    const waiting = items.some(x=>x.stale);
    const off=allowanceState.watch?.state==="off";
    const connection=items.some(x=>x.state==="connection");
    const hint=off ? "利用枠の通知をオンにすると、取得した残量を表示できます。" :
      missing ? "未取得" : connection ? "接続・モードを確認" : waiting ? "リセット予定を取得できるまで自動選択を保留します。" :
      "現在の方針では残り枠を温存します";
    const title = busy ? tr("読み込み中…") : pick ? esc(pick.name)
      : tr(missing ? "残り枠の記録がありません" : "条件に合うAIがありません");
    const readings = pick && !busy ? pick.windows.map(w=>
      `<span>${esc(allowancePeriod(w.period))} <b>${esc(tr("残り {0}%", {0:w.left}))}</b></span>`).join("") : "";
    const forecast = pick?.spare;
    const task = forecast && !busy && kind==="review" && SPARE.data && sparePlans.candidates(SPARE.data)[0];
    const next = pick && Math.min(...pick.windows.map(w=>w.reset));
    const resetAt = next && new Date(next*1000).toLocaleString(uiLocale(),{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
    return `<section class="panel ai-next">
      <div class="ai-choice" aria-live="polite">
        <div class="ai-eyebrow">${I.spark}${tr("今のおすすめ")}</div>
        <div class="ai-name"><h2>${title}</h2>${pick && !busy ? `<span>${tr(pick.savings?"同等評価で短縮時間を優先":pick.proven?"14日間の採用率と品質評価を反映":pick.id===prefs[kind]?"第一候補":"代替候補")}</span>` : ""}</div>
        ${busy ? "" : pick ? `<div class="ai-readings">${readings}${previous ? `<small class="ai-last">${tr("前回値")}</small>` : ""}</div><div class="ai-until">${I.clock} ${tr("リセット予定")} ${esc(resetAt)}</div>
          ${forecast ? `<div class="ai-forecast">${esc(allowancePeriod(forecast.period))} · ${tr("リセット時の残り予測")} <b>≈${esc(forecast.forecast.left)}%</b></div>` : ""}`
          : `<div class="sub">${tr(hint)}</div>`}
      </div>
      <div class="ai-options">
        <label class="ai-line">${tr("仕事の種類")}<select data-ai-kind aria-label="${tr("仕事の種類")}">${Object.entries(chatRouting.work).map(([id,[name]]) =>
          `<option value="${id}" ${kind===id?"selected":""}>${tr(name)}</option>`).join("")}</select></label>
        <div class="seg" role="group" aria-label="${tr("利用方針")}">${Object.entries(chatRouting.policies).map(([id,[name]]) =>
          `<button data-ai-policy="${id}" class="${id===prefs.policy?"on":""}" aria-pressed="${id===prefs.policy}">${tr(name)}</button>`).join("")}</div>
        <div class="sub">${tr("残り{0}%超",{0:reserve})} · ${tr(prefs.policy==="use"?"余りが予測されるAIを優先":"残り枠に余裕があれば第一候補を優先")}</div>
        ${pick && !busy ? `<button class="btn primary" data-ai-start>${tr("依頼文と送信先を確認")}</button>` : busy ? "" : connection && !off ? `<a class="btn" href="#/settings?tab=ai">${tr("接続の設定")}</a>` :
          !off ? `<button class="btn" data-ai-inspect>${tr("取得状況を見る")}</button>` : `<a class="btn" href="#/settings?tab=notify">${tr("通知設定")}</a>`}
      </div>${watchStatus(items,busy)}
      ${task ? `<div class="ai-suggestion">
        <span><b>${tr("余り予測で進める候補")}</b> ${esc(task.id)}　${esc(task.title)}</span>
        <button class="btn sm" data-ai-task="${esc(task.id)}">${tr("依頼案を見る")}</button></div>` : ""}</section>`;
  }
  function compare(rows) {
    const eligible = rows.filter(r=>r.kind==="files" && ["claude","codex","team"].includes(r.route))
      .map(r=>({...r, n:r.used+r.skipped})).filter(r=>r.n>=3)
      .sort((a,b)=>b.used/b.n-a.used/a.n);
    const [first,second] = eligible;
    return second && 5*(first.used*second.n-second.used*first.n)>=first.n*second.n ? first : null;
  }
  const jobs = {research:"調査", review:"レビュー", plan:"企画・設計", summary:"要約", test:"テスト", web:"ウェブ調査"};
  function jobReport(data) {
    const rows = data.performance || [];
    const sections = Object.entries(jobs).map(([job,label])=>{
      const entries = rows.filter(r=>r.job===job);
      if (!entries.length) return "";
      const best = compare(entries.map(r=>({...r,kind:"files"})));
      const lines = entries.map(r=>{
        const n = r.used+r.skipped, rated = r.good+r.revise;
        return `<div class="ai-line"><b>${esc(spareAgentName(r.route))}</b>
          <span>${tr("採用率")} ${n ? Math.round(100*r.used/n)+"%" : "—"} (${r.used}/${n})</span>
          <span>${tr("そのまま使える")} ${rated ? r.good+"/"+rated : "—"} · ${tr("修正が必要")} ${r.revise}</span></div>`;
      }).join("");
      return `<section class="ai-job"><h3>${tr(label)}</h3>${lines}
        ${best && job!=="web" ? `<div class="ai-line">${esc(tr("次の{0}で{1}を試す",{0:tr(label),1:spareAgentName(best.route)}))}
        ${data.folders.length && !SPARE.open && !SPARE.draft.message ? `<button class="btn sm" data-ai-try="${best.route}" data-job="${job}">${tr("依頼文を確認")}</button>` : ""}</div>` : ""}</section>`;
    }).join("");
    return `<section class="panel ai-report"><div class="panel-head"><h2>${I.chart}${tr("仕事別の適性（14日間）")}</h2></div>
      <p class="sub">${tr("空いたらやるの依頼文から分類。評価は結果を進めるか見送るときに記録します。")}</p>
      ${sections || tr("判断済みの結果はまだありません")}</section>`;
  }
  const feeKey = () => "ai-cost-v1:"+D.root;
  const fields = {claude:"Claude Code",codex:"Codex",cloud:"DayShirube AI",extra:"14日間の追加料金",value:"採用1件の価値"};
  function fees() {
    try { return JSON.parse(localStorage.getItem(feeKey())) || {}; } catch { return {}; }
  }
  function estimate(values,used) {
    if (Object.keys(fields).some(k=>values[k]==null || values[k]==="" || !Number.isFinite(+values[k]) || +values[k]<0)) return null;
    const cost = (+values.claude + +values.codex + +values.cloud)*14/30 + +values.extra;
    return {cost, unit:used ? cost/used : null, balance:used*values.value-cost};
  }
  function amount(values,used) {
    const result = estimate(values,used);
    if (!result) return tr("未契約・追加料金なしは0を入力してください。");
    const yen = n=>n==null?"—":new Intl.NumberFormat(uiLocale(),{style:"currency",currency:"JPY",maximumFractionDigits:0}).format(n);
    const counts = Object.fromEntries((SPARE.data?.outcomes || []).map(r=>[r.route,r.used]));
    const plans = ["claude","codex"].map(id=>{
      const credit=(counts[id]||0)+(counts.team||0)/2;
      const fee=values[id]*14/30;
      return `<div class="ai-line"><b>${fields[id]}</b><span>${tr("採用1件あたり")} ${yen(credit ? fee/credit : null)}</span>
        <span>${tr("推定差額")} ${yen(credit*values.value-fee)}</span></div>`;
    }).join("");
    return `<div class="ai-line">${tr("14日分の費用")}<strong>${yen(result.cost)}</strong></div>
      <div class="ai-line">${tr("採用1件あたり")}<strong>${yen(result.unit)}</strong></div>
      <div class="ai-line">${tr("推定差額")}<strong>${yen(result.balance)}</strong></div>
      <details><summary>${tr("担当別の試算（追加料金を除く）")}</summary>
      ${plans}<p class="sub">${tr("分業は各担当に半分ずつ配分します。DayShirube AIは自動調査の対象外です。")}</p></details>`;
  }
  const timeFields={minutes:"更新した会話1件の節約時間（分）",saved:"空き枠で採用1件の節約時間（分）",hourly:"時間単価（円）"};
  function weekly(data, values) {
    if (!data.week || !data.chats) return tr("集計の更新を待っています");
    const {week,chats}=data;
    const lines=[tr("直近7日間 · 更新した会話 {0}件 · 空き枠の完了 {1}件（採用 {2}件・未判断 {3}件）",
      {0:chats[7],1:week.done,2:week.used,3:week.pending})];
    if (week.pending) lines.push(tr("まず未判断の結果を確認しましょう。"));
    const valid=k=>values[k]!=null && values[k]!=="" && Number.isFinite(+values[k]) && +values[k]>=0;
    if (Object.keys(timeFields).every(valid)) {
      const minutes=chats[7]*values.minutes+week.used*values.saved;
      const total=chats[14]*values.minutes+data.stats.used*values.saved;
      lines.push(tr("推定節約時間 · 7日間 {0}分 / 14日間 {1}分",{0:Math.round(minutes),1:Math.round(total)}));
      if (["claude","codex","cloud","extra"].every(valid)) {
        const cost=estimate({...values,value:0},0).cost;
        const diff=total*values.hourly/60-cost;
        lines.push(tr("14日間の時間価値 − 費用（円）")+ " " + Math.round(diff).toLocaleString(uiLocale()));
        lines.push(tr(!chats[14] && !data.stats.used ? "成果の記録が少ないため、契約判断を保留します。" :
          diff<0 ? "試算では費用が上回ります。追加料金と契約の重複を確認しましょう。" :
          "試算では費用を回収できています。現状維持の目安です。"));
      }
    }
    return lines.map(line=>`<p>${esc(line)}</p>`).join("");
  }
  function costsPanel(data) {
    const values=fees(), used=data.stats.used;
    return `<section class="panel ai-report ai-cost">
      <h2>${tr("週間AIレポート")}</h2>
      <div data-weekly aria-live="polite">${weekly(data,values)}</div>
      <p class="sub">${tr("この端末の会話一覧の最終更新を集計。空き枠と重なる時間は除いて入力してください。下の月額・追加料金を使い、採用単価とは別に試算します。")}</p>
      <div class="ai-cost-fields">${Object.entries(timeFields).map(([k,label])=>`<label>${tr(label)}
        <input type="number" min="0" step="any" data-fee="${k}" value="${esc(values[k]??"")}"></label>`).join("")}</div>
      <div class="panel-head"><h2>${tr("費用対効果の試算")}</h2></div>
      <p class="sub">${tr("月額合計の14/30と追加料金を、空いたらやるの採用分だけで回収できるか試算します。通常のチャットの価値は含みません。")}</p>
      <div class="ai-cost-fields">${Object.entries(fields).map(([k,label])=>`<label>${tr(label)}${["extra","value"].includes(k)?"":" · "+tr("月額分")} (¥)
        <input type="number" inputmode="decimal" min="0" step="any" data-fee="${k}" value="${esc(values[k]??"")}"></label>`).join("")}</div>
      <p class="sub">${tr("入力額はこの端末に保存します。")} · ${tr("採用 {0} / {1}件",{0:used,1:data.stats.done})}</p>
      <div aria-live="polite" data-cost-output>${amount(values,used)}</div></section>`;
  }
  document.addEventListener("input",e=>{
    const panel=e.target.closest(".ai-cost");
    if (!panel || !e.target.matches("[data-fee]")) return;
    const values=Object.fromEntries([...panel.querySelectorAll("[data-fee]")].map(el=>[el.dataset.fee,el.value]));
    panel.querySelector("[data-weekly]").innerHTML=weekly(SPARE.data,values);
    panel.querySelector("[data-cost-output]").innerHTML=amount(values,SPARE.data.stats.used);
    try { localStorage.setItem(feeKey(),JSON.stringify(values)); } catch { toast(tr("保存できませんでした"),"err"); }
  });
  function activity(d) {
    if (!d.activity || !d.runs) return "";
    const labels={...SPARE_WAIT, folder:"対象フォルダを確認してください", deadline:"期限・予定順で選択",
      verify:"検証を開始", earliest:"更新が近いAIで開始", ready:"実行条件を満たして開始",
      done:"完了", failed:"失敗・中断"};
    return `<section class="panel ai-activity"><h2>${tr("空き枠の実行記録（14日間）")}</h2>
      ${[...new Set((d.performance||[]).map(x=>x.route))].map(id=>{
        const rows=d.performance.filter(x=>x.route===id);
        const sum=k=>rows.reduce((n,x)=>n+(x[k]||0),0);
        return sum("timed") ? `<div class="ai-line"><b>${esc(spareAgentName(id))}</b>
          ${tr("採用 {0}件 · 申告した短縮時間 {1}分（{2}件）",{0:sum("used"),1:sum("minutes"),2:sum("timed")})}</div>` : "";
      }).join("")}
      ${d.runs.map(r=>`<div class="ai-line"><b>${esc(spareAgentName(r.agent))}</b>
        <div>${tr("実行 {0}件 · 平均 {1}秒 · 失敗 {2}件 · 再実行 {3}件",{0:r.runs,1:r.seconds,2:r.failures,3:r.retries})}
        <div class="sub">${r.measured ? tr("{0} トークン（取得 {1}/{2}件）",{0:r.tokens.toLocaleString(uiLocale()),1:r.measured,2:r.runs}) : tr("トークン数未取得")}</div></div></div>`).join("")}
      <p class="sub">${tr("分業は工程ごとに集計。再実行は同じ依頼を同じAIで失敗後に再度実行した回数です。")}</p>
      <details><summary>${tr("開始・待機の理由（最新30件）")}</summary>
        ${d.activity.map(x=>`<div class="ai-line"><span>${esc(new Date(x.at*1000).toLocaleString(uiLocale()))} · #${esc(String(x.task))} · ${esc(spareAgentName(x.agent))}</span>
          <b>${esc(tr(labels[x.event] || "未確認"))}</b></div>`).join("") || tr("記録はまだありません")}</details></section>`;
  }
  function report(d) {
    const rows = d.breakdown || [];
    const groups = d.outcomes || [];
    const total = field => groups.reduce((n,r)=>n+r[field],0);
    const used = total("used"), votes = used+total("skipped");
    const rate = (u,n)=>n ? Math.round(100*u/n)+"%" : "—";
    const best = compare(rows);
    const samples = allowanceState.rows.flatMap(x=>(x.resets || []).map(([reset,at,left])=>
      `<li>${esc(x.name)} · ${esc(allowancePeriod(x.period))} · ${esc(new Date(at*1000).toLocaleString(uiLocale()))} · ${left}%</li>`));
    const sessions = CL.data?.sessions || [];
    const costs = sessions.filter(o=>(o.end || "").slice(0,10)>=iso(addDays(new Date(),-13))).map(o=>o.cost);
    const price = (CL.agent==="codex-api" || clBilling()==="api") && costs.length && costs.every(Number.isFinite)
      ? esc(clA().name)+" · "+tr("代金（目安）")+" $"+costs.reduce((a,b)=>a+b,0).toFixed(2) : tr("追加料金は未確認");
    const lines = (rows.length ? rows : groups).map(r=>{
      const n = r.used+r.skipped;
      const scope = r.kind ? tr(r.kind==="web"?"ウェブ調査":"フォルダ内の調査")+" · " : "";
      return `<div class="ai-performance">
        <div class="ai-line"><b>${esc(spareAgentName(r.route))}</b><strong>${rate(r.used,n)}</strong></div>
        ${n ? `<progress max="${n}" value="${r.used}" aria-label="${esc(scope+spareAgentName(r.route))}"></progress>` : ""}
        <div class="sub">${scope}${tr("採用 {0} / {1}件",{0:r.used,1:n})} · ${tr("未判断")} ${r.pending}</div></div>`;
    }).join("");
    return `<section class="panel ai-report"><div class="panel-head"><h2>${I.chart}${tr("直近14日間の成果")}</h2></div>
      <div class="ai-metrics">${[[tr("採用率"),rate(used,votes)],[tr("判断済み"),votes],[tr("未判断"),total("pending")]].map(([label,value])=>
        `<div><span class="sub">${label}</span><strong>${value}</strong></div>`).join("")}</div>
      ${!votes ? `<p>${tr("判断済みの結果はまだありません")}</p>` : ""}
      ${lines}
      <details class="sub"><summary>${tr("採用率の計算方法")}</summary>${tr("チャットで進めた件数を、判断済みの件数で割った割合です。")}</details>
      <p class="sub">${price}</p>
      ${samples.length ? `<details><summary>${tr("リセット前1時間以内の最終残量")} · ${samples.length}</summary><ul>${samples.join("")}</ul></details>` : ""}
      ${best ? `<b>${tr("配分のヒント")}</b>` : ""}
      ${best ? `<div class="ai-line">${esc(tr("次の{0}で{1}を試す",{0:tr("フォルダ内の調査"),1:spareAgentName(best.route)}))}
        ${d.folders.length && !SPARE.open ? `<button class="btn sm" data-ai-try="${best.route}">${tr("依頼文を確認")}</button>` : ""}</div>` : ""}
      <details class="sub"><summary>${tr("実績の比較条件")}</summary>${tr("フォルダ内の調査で各担当が判断済み3件以上、上位2者の採用率に20ポイント以上の差があると提案します。")}</details>
      </section>`;
  }
  let trendKey="";
  const trendId=x=>JSON.stringify([x.name,x.period]);
  const trendStamp=t=>new Date(t*1000).toLocaleString(uiLocale(),{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
  function trendPoints(row, now) {
    // The change log omits unchanged observations. Include the last reading once.
    const readings=new Map();
    for (const [t,left] of [...(row.points||[]),[row.at,row.left]]) {
      if (Number.isFinite(t) && t>=now-86400 && t<=row.at && t<=now &&
          Number.isFinite(left) && left>=0 && left<=100) readings.set(t,Math.round((100-left)*10)/10);
    }
    return [...readings].sort((a,b)=>a[0]-b[0]).slice(-24);
  }
  let comparing=false, trendRange="near";
  const hiddenTrends=new Set();
  const trendName=row=>row.name+" · "+allowancePeriod(row.period);
  const trendLabel=row=>`<span>${esc(row.name)} <span class="ai-series-period">${esc(allowancePeriod(row.period))}</span></span>`;
  const trendColors=["var(--accent)","#e27a30","#139b82","#a171dc","#dd5381","#849532"];
  const trendDashes=["","8 4","3 3","10 3 2 3","6 3 2 3","2 5"];
  function trend() {
    const now=Date.now()/1000;
    const rows=allowanceState.rows.map(row=>({row,points:trendPoints(row,now)}))
      .filter(x=>x.points.length);
    if (!rows.length) return "";
    const multi=comparing && rows.length>1;
    const single=rows.find(x=>trendId(x.row)===trendKey) || rows.find(x=>x.points.length>1) || rows[0];
    const active=x=>!hiddenTrends.has(trendId(x.row));
    if (!rows.some(active)) hiddenTrends.clear();
    const series=multi ? rows.filter(active) : [single];
    const times=[...new Set(series.flatMap(x=>x.points.map(p=>p[0])))].sort((a,b)=>a-b);
    const last=times.length-1, start=times[0], end=times[last];
    const options=rows.map(x=>`<option value="${esc(trendId(x.row))}" ${x===single?"selected":""}>${esc(trendName(x.row))}</option>`);
    const controls=rows.length<2 ? "" : `<button type="button" class="ds-chip" data-trend-compare aria-pressed="${multi}">${tr("重ねて比較")}</button>`;
    const color=x=>multi ? trendColors[rows.indexOf(x)%trendColors.length] : "var(--accent)";
    const dash=x=>multi ? trendDashes[rows.indexOf(x)%trendDashes.length] : "";
    const legend=rows.map(x=>`<label style="--series:${color(x)}">
      <input type="checkbox" data-trend-series value="${esc(trendId(x.row))}" ${active(x)?"checked":""}
        ${active(x) && series.length===1?"disabled":""}>
      <svg width="26" height="10" aria-hidden="true"><path d="M0 5H26" stroke="var(--series)" stroke-width="3" stroke-dasharray="${dash(x)}"/></svg>
      ${trendLabel(x.row)}</label>`).join("");
    const heading=`<div class="ai-line"><h2 id="ai-allowance-trend" tabindex="-1">${tr("利用枠の消費推移")}</h2>
      <div class="ai-trend-controls">${multi?"":`<select aria-label="${tr("AIと利用期間")}" data-trend-key>${options.join("")}</select>`}${controls}</div></div>
      ${multi?`<div class="ai-legend-lines">${legend}</div>`:`<div class="ai-trend-meta"><strong>${single.points.at(-1)[1]}%</strong><span>${tr("最終確認時の消費率")} · ${esc(trendStamp(end))}</span></div>`}`;
    const resets=series.filter(({row})=>Number.isFinite(row.reset) && row.reset>now)
      .sort((a,b)=>a.row.reset-b.row.reset);
    // Keep distant monthly resets from compressing short-term forecasts.
    const nearLimit=Math.max(now+86400,resets[0]?.row.reset||0);
    const distant=resets.some(x=>x.row.reset>nearLimit);
    const range=!distant && trendRange==="all"?"near":trendRange;
    const shown=resets.filter(x=>range==="all" || (range==="near" && x.row.reset<=nearLimit));
    const axisEnd=shown.at(-1)?.row.reset ?? end;
    const xAt=t=>axisEnd>start?(t-start)/(axisEnd-start)*100:50;
    function projection({row,points}) {
      const left=row.forecast?.left;
      if (!Number.isFinite(left) || left<0 || left>row.left || now-row.at>3600 ||
          row.reset-row.at>86400 || points.at(-1)[0]!==row.at) return null;
      return Math.round((100-left)*10)/10;
    }
    function depletion({row},used) {
      // The reset forecast is rounded and clamped. Use the original sample slope.
      if (used!==100 || !(row.left>0)) return null;
      const {initial,start}=row.forecast;
      if (!Number.isFinite(initial) || initial>100 || initial<=row.left ||
          !Number.isFinite(start) || row.at-start<1800) return null;
      const at=row.at+row.left*(row.at-start)/(initial-row.left);
      return at<row.reset ? at : null;
    }
    const schedule=items=>items.map(x=>{
      const used=projection(x), empty=depletion(x,used);
      const estimate=empty===null?"":empty<=now?tr("使い切り予測時刻を経過・残量を再確認"):
        tr("使い切る予測 {0}ごろ",{0:trendStamp(empty)});
      return `<div style="--series:${color(x)}">${multi?trendLabel(x.row):""}
        <span>${tr("リセット予定")} ${esc(trendStamp(x.row.reset))}</span>
        ${estimate?`<b class="ai-depletion">${esc(estimate)}</b>`:""}
        <b>${used===null?tr("予測なし"):tr("消費予測 約{0}%",{0:used})}</b></div>`;
    }).join("");
    if (!last && !multi) return `<section class="panel ai-trend">${heading}<div class="ai-resets">${schedule(resets)}</div><p class="sub">${tr("記録が2件になるとグラフを表示します。")}</p></section>`;
    const modes=[["past","実績のみ"],["near","直近の予定"]];
    if (distant) modes.push(["all","全予定"]);
    const toolbar=resets.length?`<div class="ai-range">${modes.map(([key,title])=>
      `<button type="button" class="btn sm" data-trend-range value="${key}" aria-pressed="${range===key}">${tr(title)}</button>`).join("")}
      ${shown.length?`<span class="sub">${tr("点線は消費予測、縦線はリセット予定です。")}</span>`:""}</div>`:"";
    const overlay=shown.map(x=>{
      const used=projection(x), [t,v]=x.points.at(-1), right=xAt(x.row.reset);
      const target=xAt(depletion(x,used) ?? x.row.reset);
      return `<div aria-hidden="true" style="color:${color(x)}">
        <div class="ai-reset-line" style="left:${right}%"></div>
        ${used===null?"":`<svg viewBox="0 0 100 100" preserveAspectRatio="none">
          <line x1="${xAt(t)}" y1="${100-v}" x2="${target}" y2="${100-used}" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="1 5" vector-effect="non-scaling-stroke"/>
        </svg><div class="ai-projected" style="left:${target}%;bottom:${used}%"></div>`}</div>`;
    }).join("");
    let recoveries=0;
    const lines=series.map(x=>{
      const path=x.points.map(([t,v],i)=>{
        const recovered=i>0 && v<x.points[i-1][1];
        if (recovered) recoveries++;
        return (i && !recovered?"L":"M")+xAt(t)+" "+(100-v);
      }).join(" ");
      const dots=x.points.map(([t,v])=>`<i class="${t===end?"selected":""}" data-time="${t}" data-used="${v}"
        style="left:${xAt(t)}%;bottom:${v}%"></i>`).join("");
      return `<div class="ai-curve" style="color:${color(x)}">
        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d="${path}" fill="none" stroke="currentColor" vector-effect="non-scaling-stroke" stroke-dasharray="${dash(x)}" stroke-width="2.5" stroke-linejoin="round"/>
        </svg>${dots}</div>`;
    }).join("");
    const values=multi ? series.map(x=>`<div style="--series:${color(x)}">${trendLabel(x.row)}
      <b>${x.points.at(-1)[1]}%</b><small>${esc(trendStamp(x.points.at(-1)[0]))}</small></div>`).join("") : "";
    const label=multi ? tr("重ねて比較") : trendName(single.row);
    const ticks=[0,25,50,75,100].map(v=>`<div class="ai-gridline" style="bottom:${v}%"><span>${v}%</span></div>`).join("");
    return `<section class="panel ai-trend">${heading}
      ${toolbar}
      <div class="ai-plot" role="slider" tabindex="0" aria-label="${esc(label)} · ${tr("消費率")}"
        aria-valuemin="0" aria-valuemax="${last}" aria-valuenow="${last}" aria-valuetext="${esc(trendStamp(end))} · ${multi?label:single.points.at(-1)[1]+"%"}">
        ${shown.length?`<div class="ai-future" style="left:${xAt(end)}%"></div>`:""}
        ${ticks}${overlay}${lines}${multi?`<div class="ai-trend-cursor" style="left:${xAt(end)}%"></div>`:""}
      </div>
      <div class="ai-time-axis">${(axisEnd>start?[0,.5,1]:[0]).map(f=>`<span>${esc(trendStamp(start+f*(axisEnd-start)))}</span>`).join("")}</div>
      ${shown.length?`<div class="ai-resets">${schedule(shown)}</div>`:""}
      <div class="ai-line ai-trend-readout"><output>${esc(trendStamp(end))} · ${multi?tr("直前の記録"):tr("消費率")+" "+single.points.at(-1)[1]+"%"}</output>
        <span class="sub">${multi?tr("直近24時間 · 各枠最大24件"):tr("直近24時間 · 最新{0}件",{0:single.points.length})}</span></div>
      ${multi?`<div class="ai-trend-values" aria-live="polite">${values}</div>`:""}
      <div class="sub">${tr("グラフを押すか、左右キーで記録を確認できます。")}
        ${recoveries?tr("残量が増えた箇所では線を切っています。"):""}</div>
    </section>`;
  }
  const trendPickButton = "[data-trend-pick] .ds-pick-btn";
  function mountTrendPick() {
    const select = document.querySelector("[data-trend-key]");
    if (!select) return;
    const slot = document.createElement("div");
    slot.dataset.trendPick = "";
    const items = Array.from(select.options, option=>({value:option.value,name:option.textContent}));
    select.replaceWith(slot);
    DSUI.pick(slot, {
      items, value:select.value, label:select.getAttribute("aria-label"), right:true,
      onChange(value) {
        trendKey = value;
        redrawTrend(slot, trendPickButton);
      }
    });
  }
  function redrawTrend(control, selector) {
    control.closest(".ai-trend").outerHTML=trend();
    mountTrendPick();
    document.querySelector(selector)?.focus({preventScroll:true});
  }
  document.addEventListener("DOMContentLoaded", () => {
    Bridge.on("render", mountTrendPick);
    mountTrendPick();
  });
  function mountFormPicks() {
    const selectors = "select[data-ai-kind], select[data-spare-field=target], select[data-spare-field=agent], select[data-ai-rating]";
    document.querySelectorAll(selectors).forEach((select, index) => {
      if (select.hidden) return;
      const label = select.closest("label");
      if (label) {
        const field = document.createElement("div");
        field.className = label.className;
        field.append(...label.childNodes);
        label.replaceWith(field);
      }
      const slot = document.createElement("div");
      slot.dataset.aiFormPick = "";
      select.id ||= `ai-form-pick-${index}`;
      select.hidden = true;
      select.after(slot);
      DSUI.pick(slot, {
        items:Array.from(select.options, option=>({value:option.value,name:option.label})),
        value:select.value, label:select.getAttribute("aria-label") || tr("結果の評価"),
        onChange(value) {
          select.value = value;
          select.dispatchEvent(new Event("input", {bubbles:true}));
          select.dispatchEvent(new Event("change", {bubbles:true}));
          if (!select.isConnected) document.getElementById(`${select.id}-button`)?.focus({preventScroll:true});
        }
      }, select);
      slot.addEventListener("focusin", () => {
        if (!slot.classList.contains("open")) return;
        const menu = slot.querySelector(".ds-pick-menu");
        const room = document.documentElement.clientWidth - slot.getBoundingClientRect().left - 12;
        menu.style.left = Math.min(0, room - menu.offsetWidth) + "px";
      });
    });
  }
  document.addEventListener("DOMContentLoaded", () => {
    Bridge.on("render", mountFormPicks);
    mountFormPicks();
  });
  document.addEventListener("click",e=>{
    const mode=e.target.closest("[data-trend-range]");
    if (mode) {
      trendRange=mode.value;
      redrawTrend(mode, `[data-trend-range][value="${CSS.escape(mode.value)}"]`);
      return;
    }
    const btn=e.target.closest("[data-trend-compare]");
    if (!btn) return;
    comparing=!comparing;
    redrawTrend(btn, "[data-trend-compare]");
  });
  document.addEventListener("change",e=>{
    const checkbox = e.target;
    if (!checkbox.matches("[data-trend-series]")) return;
    if (checkbox.checked) hiddenTrends.delete(checkbox.value);
    else hiddenTrends.add(checkbox.value);
    redrawTrend(checkbox, `[data-trend-series][value="${CSS.escape(checkbox.value)}"]`);
  });
  function inspectTrend(e) {
    const plot=e.target.closest(".ai-plot");
    if (!plot) return;
    const dots=[...new Map([...plot.querySelectorAll("i")].map(d=>[+d.dataset.time,d])).values()]
      .sort((a,b)=>a.dataset.time-b.dataset.time);
    const last=dots.length-1;
    let index=Number(plot.getAttribute("aria-valuenow"));
    if (e.type==="keydown") {
      const next={ArrowLeft:index-1,ArrowDown:index-1,ArrowRight:index+1,ArrowUp:index+1,Home:0,End:last};
      if (!Object.hasOwn(next,e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      index=Math.min(last,Math.max(0,next[e.key]));
    } else {
      const box=plot.getBoundingClientRect();
      const x=100*(e.clientX-box.left)/box.width;
      const distance=i=>Math.abs(parseFloat(dots[i].style.left)-x);
      index=dots.reduce((best,_,i)=>distance(i)<distance(best)?i:best,0);
    }
    const {time,used}=dots[index].dataset;
    const cursor=plot.querySelector(".ai-trend-cursor");
    if (cursor) cursor.style.left=dots[index].style.left;
    const cells=plot.closest(".ai-trend").querySelectorAll(".ai-trend-values > div");
    plot.querySelectorAll(".ai-curve").forEach((curve,i)=>{
      let reading;
      for (const dot of curve.querySelectorAll("i")) {
        dot.classList.toggle("selected",dot.dataset.time===time);
        if (+dot.dataset.time<=+time) reading=dot.dataset;
      }
      if (!cells[i]) return;
      cells[i].querySelector("b").textContent=reading ? reading.used+"%" : "—";
      cells[i].querySelector("small").textContent=reading ? trendStamp(+reading.time) : "";
    });
    const text=trendStamp(+time)+" · "+(cursor?tr("直前の記録"):tr("消費率")+" "+used+"%");
    plot.setAttribute("aria-valuenow",index);
    plot.setAttribute("aria-valuetext",text);
    plot.closest(".ai-trend").querySelector("output").textContent=text;
  }
  document.addEventListener("click",inspectTrend);
  document.addEventListener("keydown",inspectTrend,true);
  const current = () => new URLSearchParams(location.hash.split("?")[1]).get("tab") || "overview";
  function view() {
    const tab = current();
    const tabs = `<div class="ai-nav"><div class="seg board-seg ai-tabs">${[["overview","概要"],["usage","利用明細"],["queue","空いたらやる"],["stats","実績"]].map(([id,label]) =>
      `<a class="${id===tab?"on":""}" ${id===tab ? 'aria-current="page"' : ""} href="#/claude?tab=${id}">${tr(label)}</a>`).join("")}</div>
      ${["stats","queue"].includes(tab) ? "" : `<button class="btn sm" data-cl-refresh ${CL.loading?"disabled":""} aria-label="${tr("利用枠を再確認")}" title="${tr("利用枠を再確認")}">${I.refresh}</button>`}</div>`;
    if (tab==="usage") return tabs;
    const queue = sparePanel();
    const d = SPARE.data;
    const fallback = `<p class="sub">${SPARE.loading ? tr("読み込み中…") : tr("取得に失敗しました")}</p>`;
    if (tab==="queue") return tabs + (queue || fallback) + (d ? sparePlans.outlook(d) : "");
    const quotas = tab==="stats" ? loadAllowanceRows() : allowanceOverview({
      compact:true, reserve:chatRouting.policies[config().policy][1], sort, footer:diagnostics()
    });
    if (tab==="stats") return tabs + (d ? report(d)+activity(d)+jobReport(d)+costsPanel(d) : fallback);
    refresh();
    const count = d?.results.length || 0;
    const approvals = chatRuns().reduce((n,r)=>n+r.msgs.filter(m=>m.role==="approve" && m.job===r.job && m.answer===undefined).length,0);
    const review = count || approvals ? `<div class="panel ai-line ai-review">
      ${approvals ? `<a href="#/chat">${tr("承認待ち")} · ${approvals}</a>` : ""}
      ${count ? `<a class="btn sm" href="#/claude?tab=queue">${tr("確認待ちの結果")} · ${count}</a>` : ""}</div>` : "";
    return tabs + review + recommend() + quotas;
  }
  // Shown below the usage details, so the details stay near the top of both tabs.
  function more() {
    return current()==="usage" ? `<div class="ai-more">${trend()}${allowanceOverview()}</div>` : "";
  }
  let trendFocused = false;
  function focusTrend() {
    const params = new URLSearchParams(location.hash.split("?")[1]);
    if (route() !== "claude" || params.get("tab") !== "usage" || params.get("focus") !== "trend") {
      trendFocused = false;
      return;
    }
    if (trendFocused || CL.loading) return;
    const heading = document.getElementById("ai-allowance-trend");
    if (!heading) return;
    trendFocused = true;
    heading.focus({preventScroll:true});
    heading.scrollIntoView({block:"start", behavior:"instant"});
  }
  document.addEventListener("DOMContentLoaded", () => {
    Bridge.on("render", focusTrend);
    focusTrend();
  });
  // Re-read local snapshots while the allowances are visible.
  setInterval(()=>{
    if (!document.hidden && route()==="claude" && document.querySelector(".ai-next,.ai-more")) loadAllowanceRows();
  }, 30000);
  function availability(prefs, agents, now) {
    const reserve=chatRouting.policies[prefs.policy][1];
    return Object.entries(chatRouting.names).map(([id,name])=>{
      const rows=allowanceState.rows.filter(x=>x.name===name);
      const eligible=!CH.stale && chatRouting.choose("",prefs,agents.filter(a=>a.id===id),
        rows,now,false,false,kind);
      const stale=rows.some(x=>!(x.reset>now && x.at<=now && now-x.at<=3600));
      const state=eligible ? "ready" : !rows.length || stale ? "waiting" :
        rows.some(x=>x.left<=reserve) ? "low" : "connection";
      const reason=state==="ready" ? "自動選択の候補" : state==="low" ? "温存ライン以下" :
        state==="connection" ? "接続・モードを確認" : !rows.length ? "未取得" :
        rows.some(x=>x.previousReset>now) ? "残量と更新時刻の同時取得を待っています" : "再取得待ち";
      const check=allowanceState.watch?.providers?.[id];
      const previous=state==="ready" && check && check.result!=="received";
      return {id,name,state,reason,stale,check,previous};
    });
  }
  function watchStatus(items, busy) {
    const w=allowanceState.watch || {};
    const clock=t=>new Date(t*1000).toLocaleTimeString(uiLocale(),{hour:"2-digit",minute:"2-digit"});
    const reason={off:"通知オフ",inactive:"監視停止中",late:"監視の応答待ち",failed:"取得に失敗しました"};
    const label=reason[w.state] ? tr(reason[w.state]) : w.next>Date.now()/1000 ?
      tr("次の定期確認")+" "+clock(w.next) : tr(w.next?"取得中":"未確認");
    const states={empty:"対象データなし",storage:"保存失敗",timeout:"応答時間超過",failed:"取得に失敗しました",received:"受信済み"};
    const tags={ready:"候補",low:"温存",waiting:"更新待ち",connection:"対象外"};
    const lines=items.map(({id,name,state,reason,check,previous})=>{
      return `<details data-detail-key="provider-${id}" class="ai-provider ${state}">
        <summary><span>${esc(name)}</span><b>${tr(busy?"確認中":tags[state])}${!busy && previous ? " · "+tr("前回値") : ""}</b></summary>
        <div class="sub">${tr(previous?"最新の取得に失敗したため前回値を表示":reason)}${check ? `<br>${clock(check.at)} · ${tr(states[check.result]||"未確認")}` : ""}
        ${state==="connection" ? `<a href="#/settings?tab=ai">${tr("接続の設定")}</a>` : ""}</div></details>`;
    });
    const count=items.filter(x=>x.state==="ready").length;
    return `<section class="ai-watch" aria-label="${tr("利用枠の取得")}">
      <div class="ai-watch-head"><b>${tr("自動選択の候補")}</b><strong>${busy?"—":count} / ${items.length}</strong></div>
      <button class="ai-watch-toggle" type="button" aria-expanded="${watchOpen}" aria-controls="ai-provider-list">
        <b>${tr("自動選択の候補")} <strong>${busy?"—":count} / ${items.length}</strong></b><span>${esc(label)}</span></button>
      <div id="ai-provider-list" class="${watchOpen?"expanded":""}">${lines.join("")}
        <div class="ai-line sub"><span>${esc(label)}</span><a href="#/settings?tab=notify">${tr("通知設定")}</a></div>
      </div></section>`;
  }
  function diagnostics() {
    const now=Date.now()/1000;
    const rows=["Claude Code","Codex"].map(name=>{
      const windows=allowanceState.rows.filter(w=>w.name===name);
      const week=windows.find(w=>w.period==="7d");
      const reason=!week ? "週間枠が未取得です" :
        windows.some(w=>w.previousReset>now) ? "残量と更新時刻の同時取得を待っています" :
        windows.some(w=>!w.reset) ? "更新時刻が未取得です" :
        windows.some(w=>w.reset<=now || w.at>now || now-w.at>3600) ? "最新の残量を取得待ちです" :
        windows.some(w=>w.period==="5h" && w.left<=50) ? "5時間枠の残りが半分以下です" :
        week.left<20 ? "週間枠の残りが20%未満です" :
        week.reset-now>86400 ? "更新まで24時間以上あります" :
        "残量の条件を満たしています。実行前に再確認します";
      return `<div class="ai-line"><b>${name}</b><span>${tr(reason)}</span></div>`;
    });
    return `<details class="ai-diagnostics"><summary>${tr("空き枠の実行条件を確認")}</summary>${rows.join("")}
      <a href="#/settings?tab=notify">${tr("通知設定")}</a></details>`;
  }
  async function start(task) {
    const x = task && SPARE.data && sparePlans.candidates(SPARE.data).find(t=>t.id===task);
    if (task && !x) return;
    const preview = {config:config(), kind:x ? "review" : kind};
    if (!await chatWhenReady()) { toast(tr("候補なし。残り枠と接続を確認してください。"), "warn"); return; }
    if (route()!=="claude") return;
    const text = x ? x.id+" "+x.title+"\n"+tr(x.doing ? "関連資料と最近の変更を照合し、未確認点と根拠を最大3件挙げてください。" : "関連資料を調べ、着手に必要な前提と最初の一手を根拠付きで整理してください。") : "";
    const pane = await chatOpenDraft(text, {task:task || null, place:x?.path, proj:BY_ID[task]?.project.id, valid:()=>route()==="claude"});
    if (pane && pane === CH.panes[CH.ap] && route()==="chat") chatRouting.open(preview);
  }
  function updateChoice(focus) {
    const section = document.querySelector(".ai-next");
    if (!section) return;
    render(false);
    document.querySelector(focus)?.focus({preventScroll:true});
  }
  document.addEventListener("change", e=>{
    if (e.target.matches("[data-ai-kind]")) { kind=e.target.value; updateChoice(".ai-options [data-ai-form-pick] .ds-pick-btn"); }
  });
  document.addEventListener("click", e=>{
    const toggle=e.target.closest(".ai-watch-toggle");
    if (toggle || e.target.closest("[data-ai-inspect]")) {
      watchOpen=toggle ? !watchOpen : true;
      document.querySelector(".ai-watch-toggle")?.setAttribute("aria-expanded",String(watchOpen));
      const list=document.getElementById("ai-provider-list");
      list?.classList.toggle("expanded",watchOpen);
      if (!toggle) {
        const first=list?.querySelector(".waiting") || list?.querySelector("details");
        if (first) { first.open=true; first.querySelector("summary").focus(); }
      }
      return;
    }
    const sorter=e.target.closest("[data-ai-sort]");
    if (sorter) {
      sort=sorter.dataset.aiSort;
      render(false);
      document.querySelector(".ai-compare .on")?.focus({preventScroll:true});
      return;
    }
    const b=e.target.closest("[data-ai-policy],[data-ai-task],[data-ai-start],[data-cl-refresh]");
    if (!b) return;
    if (b.hasAttribute("data-cl-refresh")) { checked=0; SPARE.at=0; return; }
    if (b.dataset.aiPolicy) {
      policy=b.dataset.aiPolicy;
      updateChoice(".ai-next .on");
    } else start(b.dataset.aiTask);
  });
  document.addEventListener("click", e=>{
    const el = e.target.closest("[data-ai-try]");
    if (!el || SPARE.open || !SPARE.data?.folders.length) return;
    const job = el.dataset.job;
    const best = compare(job ? (SPARE.data.performance || []).filter(r=>r.job===job).map(r=>({...r,kind:"files"})) : SPARE.data.breakdown || []);
    if (!best || best.route!==el.dataset.aiTry) return;
    if (!SPARE.draft.message) {
      SPARE.draft.target=SPARE.data.folders[0].path;
      SPARE.draft.agent=best.route;
      if (job) SPARE.draft.message=tr(jobs[job])+" — ";
    }
    SPARE.open=true;
    if (location.hash.includes("tab=stats")) location.hash="#/claude?tab=queue";
    render(false);
    document.querySelector(".spare-form textarea")?.focus();
  });
  return {view,more,compare,current,estimate};
})();
