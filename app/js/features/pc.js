/* Bridge — PC の状態（CPU・メモリ・ファンがうるさい原因の見立てと、静かにするための切り替え）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * 状態はサーバーの tools/pc_health.py が PC の OS に合わせて返す（/api/pc）。
 * 自動では読み直さない（開いたときと「取り直す」・切り替えた後だけ）。重くなる瞬間は「見張る」（pc_watch.py）でつかむ。 */
"use strict";

const PC = { data: null, loading: false, busy: "", stale: false, watch: null, watching: null, startup: null, startupLoading: false };
const PC_WATCH_SEC = 30;
// 開いたら、まず前回の値（ブラウザに覚えたもの）を出し、裏で取り直して差し替える（last-value.js）
async function loadPc(force = false) {
  if (!SERVED || PC.loading || (PC.data && !PC.stale && !force)) return;
  if (!PC.data) { const c = lastGet("pc"); if (c?.v?.win || c?.v?.mac) { PC.data = c.v; PC.stale = true; } }
  PC.loading = true; if (force) render(false);
  try { const r = await apiGet("/api/pc"); PC.data = r; PC.stale = false; if (Object.keys(r.mac || r.win || {}).length) lastSet("pc", r); }
  catch (e) { if (PC.stale) toast("PC の状態を取り直せませんでした（前回の値を出しています）: " + e.message, "err"); else PC.data = { error: e.message }; PC.stale = false; }
  PC.loading = false; if (route() === "pc") render(false);
}
async function pcAction(body, done) {
  if (PC.busy) return; PC.busy = body.action; render(false);
  try { const r = await api("/api/pc", body); if (r.win || r.mac) { PC.data = r; PC.stale = false; lastSet("pc", r); } if (done) toast(typeof done === "function" ? done(r) : done); }
  catch (e) { toast(tr("変えられませんでした: {error}", { error: e.message }), "err"); }
  PC.busy = ""; if (route() === "pc") render(false);
}
// 見張る: 30 秒のあいだサーバーが数秒おきに CPU を測り、終わったらまとめて返す。待つあいだはボタンの残り秒だけ書き換える（画面を作り直すと入力中の欄が消えるため）
async function pcWatch() {
  if (PC.watching || PC.busy) return;
  PC.watching = { until: Date.now() + PC_WATCH_SEC * 1000 }; render(false);
  const left = () => Math.max(0, Math.ceil((PC.watching.until - Date.now()) / 1000));
  const tick = setInterval(() => { const b = document.querySelector("[data-pc-watch] span"); if (b && PC.watching) b.textContent = left() ? tr("見張り中… あと {0} 秒", { 0: left() }) : tr("まとめ中…"); }, 500);
  try { PC.watch = (await api("/api/pc", { action: "watch", seconds: PC_WATCH_SEC })).watch; toast(tr("見張り終わりました（平均 {0}%・最大 {1}%）", { 0: Math.round(PC.watch.avg), 1: Math.round(PC.watch.peak) })); }
  catch (e) { toast(tr("見張れませんでした: {error}", { error: e.message }), "err"); }
  clearInterval(tick); PC.watching = null; if (route() === "pc") render(false);
}
// 見張った結果: CPU の推移（線 1 本・0〜100% の固定の軸）と、その間に重かったもの。点に乗せると時刻と値が出る
function pcWatchPanel() {
  const r = PC.watch; if (!r) return "";
  const W = 600, H = 96, n = r.series.length, x = (k) => (n > 1 ? k / (n - 1) * W : W / 2), y = (v) => H - Math.max(0, Math.min(100, v)) / 100 * H;
  const pts = r.series.map((v, k) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const hit = r.series.map((v, k) => `<g class="pc-spark-pt"><rect x="${Math.max(0, x(k) - W / n / 2).toFixed(1)}" y="0" width="${(Math.min(W, x(k) + W / n / 2) - Math.max(0, x(k) - W / n / 2)).toFixed(1)}" height="${H}"/><circle cx="${x(k).toFixed(1)}" cy="${y(v).toFixed(1)}" r="4"/><title>${tr("{0} 秒め: {1}%", { 0: (k + 1) * r.interval, 1: v })}</title></g>`).join("");
  const top = r.top.map((t) => `<div class="pc-top-row pc-watch-row"><span class="pc-n" title="${esc(t.n)}">${esc(t.n)}</span>${pcBar(t.avg / Math.max(10, r.top[0].avg) * 100, 101)}<b>${t.avg}%</b><small>${tr("最大 {0}%", { 0: t.peak })}</small></div>`).join("");
  return `<section class="panel reveal pc-watch" style="--i:6"><h3>${tr("見張った結果")} <small class="sub">${tr("{0}・{1} 秒間（{2} 秒おき）", { 0: esc(agoText(r.at)), 1: r.seconds, 2: r.interval })}</small></h3>
    <div class="pc-watch-body"><div class="pc-spark-wrap"><div class="pc-spark-sum"><span>${tr("CPU の負荷　平均")} <b>${Math.round(r.avg)}%</b></span><span>${tr("最大")} <b>${Math.round(r.peak)}%</b></span></div>
      <div class="pc-spark"><i>100%</i><i>50%</i><i>0%</i><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${tr("CPU の負荷の推移。平均 {0}%、最大 {1}%", { 0: Math.round(r.avg), 1: Math.round(r.peak) })}"><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}"/><polyline points="${pts}"/>${hit}</svg></div></div>
      <div><div class="pc-watch-cap">${tr("この間に CPU を使っていたもの（平均）")}</div>${top || `<div class="empty">${tr("目立つものはありませんでした")}</div>`}</div></div></section>`;
}
// ログイン時に起動するもの: 開くたびには読まない（Windows は PowerShell を起こす・Mac のログイン項目は許可が要る）。ボタンで読む
async function pcStartup(loginItems = false) {
  if (PC.startupLoading) return;
  PC.startupLoading = true; render(false);
  try { PC.startup = (await api("/api/pc", { action: "startup", login_items: loginItems || !!PC.startup?.login_items })).startup; }
  catch (e) { toast(tr("読めませんでした: {error}", { error: e.message }), "err"); }
  PC.startupLoading = false; if (route() === "pc") render(false);
}
function pcStartupPanel(mac) {
  const st = PC.startup, ld = PC.startupLoading;
  const btns = `<div class="pc-st-btns">${!st ? `<button class="btn sm primary" data-pc-startup ${ld ? "disabled" : ""}>${ld ? tr("読み込み中…") : tr("一覧を読む")}</button>` : `<button class="btn sm" data-pc-startup ${ld ? "disabled" : ""}>${ld ? tr("読み込み中…") : tr("読み直す")}</button>`}
    ${mac && st && !st.login_items ? `<button class="btn sm" data-pc-login-items ${ld ? "disabled" : ""} title="${tr("システム設定の「ログイン時に開く」のアプリ。System Events に聞くので、初回だけ macOS が許可を求めます")}">${tr("ログイン項目も読む")}</button>` : ""}
    <button class="btn sm" data-pc-startup-settings title="${tr("{0}を開く。止めるのはそこで", { 0: mac ? tr("システム設定の「ログイン項目と拡張機能」") : tr("Windows の設定の「スタートアップ」") })}">${tr("設定を開く")}</button></div>`;
  const rows = (st?.items || []).map((x) => `<div class="pc-st-row ${x.disabled ? "off" : ""}"><span class="pc-st-n"><b title="${esc(x.label || x.n)}">${esc(x.n)}</b><small title="${esc(x.detail || "")}">${esc(x.detail || "")}</small></span>
      <span class="pc-st-kind">${esc(x.kind)}</span><span class="pc-st-when">${esc(x.when || "")}${x.disabled ? tr("・無効") : ""}</span>${x.running != null ? `<span class="pc-st-run ${x.running ? "on" : ""}">${x.running ? tr("動いている") : tr("止まっている")}</span>` : "<span></span>"}</div>`).join("");
  const errs = (st?.errors || []).map((e) => `<div class="readonly-note">${I.alert}<span>${esc(e)}</span></div>`).join("");
  return `<section class="panel reveal pc-startup" style="--i:10"><h3>${tr("ログイン時に起動するもの {0}", { 0: st ? `<small class="sub">${tr("{0}に取得・{1} 件", { 0: esc(agoText(st.at)), 1: st.items.length })}</small>` : "" })}</h3>
    <p class="pc-note">${tr("{0}止めるのは「設定を開く」から（ここでは変えません）。", { 0: mac ? tr("ログインのたびに動き出すアプリと常駐プログラム（LaunchAgents）。使っていないものを止めると、起動が速くなり、メモリ・CPU も減ります。") : tr("ログインのたびに動き出すアプリ（レジストリの Run とスタートアップのフォルダ）。使っていないものを止めると、起動が速くなり、メモリ・CPU も減ります。") })}</p>
    ${btns}${errs}${st ? rows ? `<div class="pc-st-list">${rows}</div>` : `<div class="empty">${tr("見つかりませんでした")}</div>` : ""}</section>`;
}
const pcGb = (v) => (v == null ? "—" : `${(+v).toFixed(1)}`);
function pcBar(pct, warn = 70) {
  const p = Math.max(0, Math.min(100, +pct || 0));
  return `<div class="pc-bar"><i style="width:${p}%" class="${p >= warn ? "hot" : ""}"></i></div>`;
}
function macPcPower(w) {
  const sources = { "AC Power": tr("電源アダプタ"), "Battery Power": tr("バッテリー駆動"), "UPS Power": "UPS" };
  const source = sources[w.power_source] || w.power_source;
  const b = w.battery;
  return { l: tr("電源"), v: b ? `${b.charge}<small>%</small>` : esc(source || "—"),
    sub: [b?.charging ? tr("充電中") : "", b ? source : "", w.low_power ? tr("低電力モード") : "", b?.health != null ? tr("最大容量 {0}%{1}", { 0: b.health, 1: b.cycles != null ? tr("（充放電 {0} 回）", { 0: b.cycles }) : "" }) : ""].filter(Boolean).join("・"), bar: "" };
}
// Mac のメモリ: 「未使用」は少なくて当たり前なので、使用済み（アクティビティモニタと同じ）とメモリプレッシャーで見る
function macPcMemory(w) {
  const pr = { normal: tr("正常"), warn: tr("注意"), critical: tr("危険") }[w.pressure];
  if (w.mem_used == null) return { l: tr("物理メモリ（macOS）"), v: "—", sub: tr("未使用 {0} GB", { 0: pcGb(w.mem_free) }), bar: "" };
  return { l: tr("メモリ（macOS）"), v: `${pcGb(w.mem_used)}<small>/ ${pcGb(w.mem_total)} GB</small>`,
    sub: [pr && tr("プレッシャー {0}", { 0: pr }), tr("圧縮 {0} GB", { 0: pcGb(w.mem_compressed) }), w.swap_used != null && tr("スワップ {0} GB", { 0: pcGb(w.swap_used) })].filter(Boolean).join("・"),
    bar: pcBar(w.mem_used / w.mem_total * 100, w.pressure && w.pressure !== "normal" ? 0 : 101) };
}
function macPcThermal(w) {
  const t = w.thermal; if (!t) return null;
  const limited = (t.speed_limit ?? 100) < 100 || t.thermal_level > 0 || t.perf_level > 0;
  return { l: tr("熱"), v: limited ? tr("制限中") : tr("正常"), sub: t.speed_limit != null ? tr("CPU の速度の上限 {0}%", { 0: t.speed_limit }) : limited ? tr("熱で CPU の速度が抑えられている") : tr("熱による速度の制限なし"), bar: "" };
}
function pcDisk(w, mac) {
  if (!w.disk_total) return null;
  const used = (1 - w.disk_free / w.disk_total) * 100;
  return { l: mac ? tr("ディスク") : tr("C ドライブ"), v: `${Math.round(w.disk_free)}<small>${tr("GB 空き")}</small>`, sub: tr("全体 {0} GB・使用 {1}%", { 0: Math.round(w.disk_total), 1: Math.round(used) }), bar: pcBar(used, 90) };
}
function viewPc() {
  if (SERVED) loadPc();   // 前回の値があれば、ここで入る
  const d = PC.data;
  const mac = d?.platform === "macos";
  const head = `<div class="page-head reveal"><div><div class="eyebrow">PC › STATUS</div><h1>${tr("PCの状態")}</h1><div class="sub">${tr("CPU・メモリ・熱・ディスク・電源の状態と、負荷が高いときの原因の見立て。")}</div></div>
    <div class="head-tools">${subSeg("pc")}<div class="memo-actions"><button class="btn" data-pc-watch ${PC.loading || PC.busy || PC.watching ? "disabled" : ""} title="${tr("{0} 秒のあいだ CPU を数秒おきに測り、推移と重かったものを出す（ファンが回る・重くなる瞬間をつかむ）", { 0: PC_WATCH_SEC })}">${I.clock || ""}<span>${PC.watching ? tr("見張り中…") : tr("{0} 秒見張る", { 0: PC_WATCH_SEC })}</span></button><button class="btn primary" data-pc-refresh ${PC.loading || PC.busy ? "disabled" : ""} title="${tr("PC の状態を読み直す（数秒）")}">${I.refresh}${PC.loading ? tr("取得中…") : tr("取り直す")}</button></div></div></div>`;
  if (!SERVED) return head + `<div class="readonly-note reveal">${I.alert}<span><code>python3 tools/tasks.py serve</code> ${tr("経由（http://localhost:8765）で使えます。")}</span></div>`;
  if (!d) return head + `<div class="sub" style="padding:20px">${tr("読み込み中…")}</div>`;
  if (d.error) return head + `<div class="readonly-note reveal">${I.alert}<span>${esc(d.error)}</span></div>`;
  const w = d.mac || d.win || {}, thr = d.throttle, wsl = d.wsl, b = w.battery, ai = d.ai;
  const mb = (v) => (v >= 1024 ? `${(v / 1024).toFixed(1)} GB` : `${Math.round(v)} MB`);
  const turboCap = thr && Math.max(thr.ac, thr.dc) < 100;
  const memUsed = w.mem_total && w.mem_free != null ? w.mem_total - w.mem_free : null;
  const vmmem = (w.top_mem || []).find((x) => x.n === "vmmemWSL");
  const charging = b && [2, 6, 7, 8, 9].includes(b.status);
  const stats = [
    { l: tr("CPU の負荷"), v: w.cpu != null ? `${Math.round(w.cpu)}<small>%</small>` : "—", sub: tr("{0} コア", { 0: w.cores || "?" }), bar: pcBar(w.cpu, 50) },
    !mac && { l: tr("CPU の速度"), v: w.perf != null ? `${Math.round(w.perf)}<small>%</small>` : "—", sub: w.perf > (turboCap ? 110 : 100) ? tr("ターボで動いている（熱が出やすい）") : w.perf > 100 ? tr("ほぼ定格（ターボはオフ）") : tr("定格以下（ターボなし）"), bar: pcBar(w.perf / 1.5, 67) },
    mac ? macPcMemory(w) : { l: tr("メモリ（Windows）"), v: memUsed != null ? `${pcGb(memUsed)}<small>/ ${pcGb(w.mem_total)} GB</small>` : "—", sub: tr("空き {0} GB", { 0: pcGb(w.mem_free) }), bar: pcBar(memUsed / w.mem_total * 100, 85) },
    mac && macPcThermal(w),
    !mac && { l: "WSL", v: vmmem ? `${pcGb(vmmem.v / 1024)}<small>GB</small>` : "—", sub: wsl ? tr("中で使用 {0} GB・キャッシュ {1} GB", { 0: pcGb(wsl.mem_used), 1: pcGb(wsl.cache) }) : "vmmemWSL", bar: "" },
    pcDisk(w, mac),
    mac ? macPcPower(w) : { l: tr("電源"), v: b ? `${b.charge}<small>%</small>` : "AC", sub: b ? (charging ? tr("電源につないでいる") : tr("バッテリー駆動")) : tr("バッテリーなし"), bar: "" },
  ];
  const lv = { warn: I.alert, info: I.note || I.alert, ok: I.check || "" };
  const quitBtn = (x) => `<button class="btn sm" data-pc-quit="${esc(x.path)}" data-name="${esc(x.n)}" ${PC.busy ? "disabled" : ""} title="${tr("{0} を終了する（Dock の「終了」と同じ）", { 0: esc(x.n) })}">${tr("{0}（{1}）を終了", { 0: esc(x.n), 1: mb(x.v) })}</button>`;
  const advice = (d.advice || []).map((a) => `<li class="pc-adv ${a.level}">${lv[a.level] || ""}<span>${esc(a.text)}${a.quit?.length ? `<span class="pc-adv-quit">${a.quit.map(quitBtn).join("")}</span>` : ""}</span></li>`).join("");
  const errs = (d.errors || []).length ? `<div class="readonly-note reveal">${I.alert}<span>${d.errors.map(esc).join("<br>")}</span></div>` : "";
  const topRow = (x, max, unit) => `<div class="pc-top-row"><span class="pc-n" title="${esc(x.n)}">${esc(x.n)}${x.c > 1 ? ` <small>×${x.c}</small>` : ""}</span>${pcBar(x.v / max * 100, 101)}<b>${unit(x.v)}</b></div>`;
  const cpuMax = Math.max(10, ...(w.top_cpu || []).map((x) => x.v)), memMax = Math.max(1, ...(w.top_mem || []).map((x) => x.v));

  // ターボ
  const turboOn = thr ? Math.max(thr.ac, thr.dc) >= 100 : null;
  const turbo = `<div class="pc-ctl"><div><b>${tr("ターボ")}</b><small>${tr("「プロセッサの最大の状態」を 99% にすると、ターボが止まって熱とファンが減ります。普段の作業ではまず遅さを感じません")}</small></div>
    ${thr ? `<div class="seg" data-seg-keys="off" role="group"><button class="${turboOn ? "" : "on"}" data-pc-turbo="0" ${PC.busy ? "disabled" : ""}>${tr("オフ（静か）")}</button><button class="${turboOn ? "on" : ""}" data-pc-turbo="1" ${PC.busy ? "disabled" : ""}>${tr("オン（速い）")}</button></div>
      <small class="pc-cur">${tr("今: 電源接続時 {0}%・バッテリー {1}%", { 0: thr.ac, 1: thr.dc })}</small>` : `<small class="sub">${tr("読めませんでした")}</small>`}</div>`;
  // 電源モード
  const modes = d.modes || {};
  const mode = `<div class="pc-ctl"><div><b>${tr("電源モード")}</b><small>${tr("Windows の設定の「電源モード」と同じもの。「最適な電力効率」がいちばん静か。今の電源（{0}）の分を変えます", { 0: charging || !b ? tr("電源接続時") : tr("バッテリー") })}</small></div>
    <div class="seg" data-seg-keys="off" role="group">${Object.entries(modes).map(([k, v]) => `<button class="${w.mode === k ? "on" : ""}" data-pc-mode="${k}" ${PC.busy ? "disabled" : ""}>${esc(v)}</button>`).join("")}</div>
    <button class="btn sm" data-pc-settings title="${tr("Windows の設定の「電源とバッテリー」を開く")}">${tr("設定を開く")}</button></div>`;
  // 電源プラン
  const sch = d.schemes || [];
  const plan = `<div class="pc-ctl"><div><b>${tr("電源プラン")}</b><small>${sch.length > 1 ? tr("ターボの設定はプランごと。切り替えたら上のターボも確かめてください") : tr("この PC のプランは1つだけです（会社の PC ではよくあります）。静かにするのは上のターボと電源モードで")}</small></div>
    <div class="seg" data-seg-keys="off" role="group">${sch.map((s) => `<button class="${s.active ? "on" : ""}" data-pc-scheme="${esc(s.guid)}" ${PC.busy || sch.length < 2 ? "disabled" : ""}>${esc(s.name)}</button>`).join("")}</div></div>`;
  // WSL
  const c = wsl?.config || {};
  const wslCtl = wsl ? `<div class="pc-ctl pc-wsl"><div><b>${tr("WSL のメモリ")}</b><small title="${tr("PowerShell で wsl --shutdown（DayShirube・Claude も止まります）")}">${tr("上限と、使い終わったメモリの返し方。反映は WSL の再起動後")}</small></div>
      <form class="pc-form" data-pc-wsl>
        <label>${tr("メモリの上限")}<input name="memory" value="${esc(c.memory || "")}" placeholder="${tr("空＝PC の半分")}"></label>
        <label>${tr("CPU の数")}<input name="processors" value="${esc(c.processors || "")}" placeholder="${tr("空＝全部（{0}）", { 0: wsl.cpus || "?" })}" inputmode="numeric"></label>
        <label>${tr("スワップ")}<input name="swap" value="${esc(c.swap || "")}" placeholder="${tr("空＝メモリの 1/4")}"></label>
        <label>${tr("メモリを返す")}<select name="autoMemoryReclaim">${[["", tr("既定")], ["gradual", tr("少しずつ（おすすめ）")], ["dropcache", tr("すぐ")], ["disabled", tr("返さない")]].map(([v, t]) => `<option value="${v}" ${(c.autoMemoryReclaim || "") === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        <button class="btn sm primary" ${PC.busy ? "disabled" : ""}>${tr("保存")}</button>
      </form>
      <small class="pc-cur" title="${esc(wsl.path)}">${wsl.pending ? `<span class="pc-pending">${tr("{0}まだ反映されていません", { 0: I.alert })}</span> ` : ""}${tr("今 {0} GB", { 0: pcGb(wsl.mem_total) })}</small></div>` : "";

  // 低電力モード（Mac。電源ごと。切り替えるときに macOS のパスワードを聞かれる）
  const lp = w.low_power_by || {};
  const lowPower = mac && Object.keys(lp).length ? `<div class="pc-ctl"><div><b>${tr("低電力モード")}</b><small>${tr("CPU を控えめに動かして、熱とファンの音・電池の減りを抑えます。普段の作業ではまず遅さを感じません。切り替えるときに macOS のパスワードを聞かれます")}</small></div>
    <div class="pc-lp">${["ac", "battery"].filter((k) => k in lp).map((k) => `<span>${k === "ac" ? tr("電源アダプタ") : tr("バッテリー")}</span><div class="seg" data-seg-keys="off" role="group"><button class="${lp[k] ? "" : "on"}" data-pc-lowpower="${k}" data-on="0" ${PC.busy ? "disabled" : ""}>${tr("オフ")}</button><button class="${lp[k] ? "on" : ""}" data-pc-lowpower="${k}" data-on="1" ${PC.busy ? "disabled" : ""}>${tr("オン（静か）")}</button></div>`).join("")}</div></div>` : "";
  const macControls = lowPower + `<div class="pc-ctl"><div><b>${tr("電源設定")}</b><small>${lowPower ? tr("スリープなど、そのほかの電源の設定はシステム設定で") : tr("システム設定で、対応機種の低電力モードを選べます")}</small></div><button class="btn sm" data-pc-settings>${tr("電源設定を開く")}</button></div>
    <div class="pc-ctl"><div><b>${tr("アクティビティモニタ")}</b><small>${tr("プロセスごとの負荷やメモリプレッシャーを詳しく見られます")}</small></div><button class="btn sm" data-pc-activity>${tr("アクティビティモニタを開く")}</button></div>`;
  const taskManager = d.task_manager ? `<div class="pc-ctl"><div><b>${tr("タスク マネージャー")}</b></div><button class="btn sm" data-pc-task-manager>${tr("タスク マネージャーを開く")}</button></div>` : "";
  return head + errs + `<section class="stats pc-stats">${stats.filter(Boolean).map((x, k) => `<div class="stat reveal" style="--i:${k}"><div class="stat-label">${x.l}</div><div class="stat-value">${x.v}</div>${x.bar}<div class="rt-sub">${esc(x.sub)}</div></div>`).join("")}</section>
    ${advice ? `<section class="panel reveal pc-advice" style="--i:5"><h3>${tr("見立て")} <small class="sub">${tr("{0}に取得{1}", { 0: esc(agoText(d.fetched_at)), 1: w.uptime_days != null ? tr("・起動してから {0}", { 0: w.uptime_days < 1 ? tr("1日以内") : Math.floor(w.uptime_days) + "日" }) : "" })}</small></h3><ul>${advice}</ul></section>` : ""}
    <section class="panel reveal pc-ctls" style="--i:6"><h3>${mac && !lowPower ? tr("設定と詳しい状態") : tr("静かにする")}</h3>${mac ? macControls : turbo + mode + plan + wslCtl + taskManager}</section>
    ${pcWatchPanel()}
    <div class="pc-tops">
      ${(w.apps || []).length ? `<section class="panel reveal pc-apps" style="--i:7"><h3>${tr("アプリ別")} <small class="sub">${tr("ヘルパーなどを足したメモリ")}</small></h3>${w.apps.map((x) => `<div class="pc-top-row pc-app-row"><span class="pc-n" title="${esc(x.path)}">${esc(x.n)} <small>×${x.c}</small></span>${pcBar(x.v / Math.max(1, w.apps[0].v) * 100, 101)}<b>${mb(x.v)}</b>${x.quit ? `<button class="btn sm" data-pc-quit="${esc(x.path)}" data-name="${esc(x.n)}" ${PC.busy ? "disabled" : ""} title="${tr("{0} を終了する（Dock の「終了」と同じ）", { 0: esc(x.n) })}">${tr("終了")}</button>` : `<small class="pc-app-why" title="${esc(x.why || "")}">—</small>`}</div>`).join("")}</section>` : ""}
      <section class="panel reveal" style="--i:7"><h3>${tr("CPU を使っているもの")}</h3>${(w.top_cpu || []).map((x) => topRow(x, cpuMax, (v) => `${v}%`)).join("") || `<div class="empty">—</div>`}</section>
      <section class="panel reveal" style="--i:8"><h3>${tr("メモリを使っているもの")}</h3>${(w.top_mem || []).map((x) => topRow(x, memMax, mb)).join("") || `<div class="empty">—</div>`}</section>
      ${ai?.groups?.length ? `<section class="panel reveal" style="--i:9"><h3>${tr("AI・DayShirube が使っている分")}</h3>${ai.groups.map((x) => `<div class="pc-top-row"><span class="pc-n" title="${esc(x.n)}">${esc(x.n)} <small>×${x.c}</small></span>${pcBar(x.v / Math.max(1, ai.mem) * 100, 101)}<b>${mb(x.v)}</b></div>`).join("")}
        <p class="pc-note">${tr("合計 {0}・{1} プロセス。Claude Code・Codex（CLI）と DayShirube、それぞれが動かしているプロセス（シェル・テストなど）の実メモリの合計。{2}{3}", { 0: mb(ai.mem), 1: ai.c, 2: mac ? "" : tr("WSL の中だけを数えます。"), 3: ai.groups.some((x) => x.cpu >= 1) ? `CPU: ${ai.groups.filter((x) => x.cpu >= 1).map((x) => `${esc(x.n)} ${x.cpu}%`).join("・")}` : "" })}</p></section>` : ""}
    </div>
    ${pcStartupPanel(mac)}
    <p class="ask-hint">${tr("CPU の値は 1 秒間の平均で、全コアを 100% としたもの（同じ名前のプロセスは合計）。{0}", { 0: mac ? tr("プロセスのメモリは物理フットプリント。メモリが足りているかはプレッシャー（正常・注意・危険）で見ます（Mac は空いているメモリをキャッシュに使うので、未使用が少ないのは普通）。ディスクの空きは、Finder の「使用可能」（削除できる分も含む）より少なめに出ます。負荷が気になるときは「取り直す」で再測定できます。") : tr("メモリはワーキングセット。PowerShell を起こすこと自体が少し CPU を使うので、自動では読み直しません。ファンがうるさいその瞬間に「取り直す」と原因をつかみやすいです。会社の管理ツール（SKYSEA・Defender など）は止められません。") })}</p>`;
}
document.addEventListener("click", (e) => {
  const el = e.target; if (!(el instanceof Element) || route() !== "pc") return;
  if (el.closest("[data-pc-refresh]")) { loadPc(true); return; }
  if (el.closest("[data-pc-watch]")) { pcWatch(); return; }
  if (el.closest("[data-pc-startup]")) { pcStartup(); return; }
  if (el.closest("[data-pc-login-items]")) { pcStartup(true); return; }
  if (el.closest("[data-pc-startup-settings]")) { api("/api/pc", { action: "startup_settings" }).catch((x) => toast(x.message, "err")); return; }
  const q = el.closest("[data-pc-quit]");
  if (q) {
    const name = q.dataset.name;
    askOk(`${name} を終了しますか？\n保存していない内容があれば、${name} が確認を出します（強制終了ではありません）。DayShirube をこのアプリで開いているなら、この画面も閉じます。`, { ok: tr("終了する") })
      .then((ok) => ok && pcAction({ action: "quit_app", path: q.dataset.pcQuit }, (r) => tr("{0} に終了を伝えました", { 0: r.quit || name })));
    return;
  }
  const t = el.closest("[data-pc-turbo]"); if (t && !t.classList.contains("on")) { const on = t.dataset.pcTurbo === "1"; pcAction({ action: "turbo", on }, on ? tr("ターボをオンにしました") : tr("ターボをオフにしました（1〜2分でファンが落ち着きます）")); return; }
  const lpb = el.closest("[data-pc-lowpower]"); if (lpb && !lpb.classList.contains("on")) { const on = lpb.dataset.on === "1"; pcAction({ action: "low_power", source: lpb.dataset.pcLowpower, on }, on ? tr("低電力モードをオンにしました") : tr("低電力モードをオフにしました")); return; }
  const m = el.closest("[data-pc-mode]"); if (m && !m.classList.contains("on")) { pcAction({ action: "mode", mode: m.dataset.pcMode }, tr("電源モードを「{0}」にしました", { 0: m.textContent })); return; }
  const s = el.closest("[data-pc-scheme]"); if (s && !s.classList.contains("on")) { pcAction({ action: "scheme", guid: s.dataset.pcScheme }, tr("電源プランを「{0}」にしました", { 0: s.textContent })); return; }
  if (el.closest("[data-pc-settings]")) { api("/api/pc", { action: "settings" }).catch((x) => toast(x.message, "err")); }
  if (el.closest("[data-pc-activity]")) { api("/api/pc", { action: "activity_monitor" }).catch((x) => toast(x.message, "err")); }
  if (el.closest("[data-pc-task-manager]")) { api("/api/pc", { action: "task_manager" }).catch((x) => toast(x.message, "err")); }
});
document.addEventListener("submit", (e) => {
  const f = e.target; if (!(f instanceof HTMLFormElement) || !f.matches("[data-pc-wsl]")) return;
  e.preventDefault();
  const values = Object.fromEntries(new FormData(f).entries());
  pcAction({ action: "wslconfig", values }, tr(".wslconfig を保存しました。作業の区切りに wsl --shutdown で反映されます"));
});
