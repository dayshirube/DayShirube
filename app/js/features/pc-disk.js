/* What fills the disk: the "Disk" tab of the PC screen. The server measures (tools/pc_disk.py, /api/pc/disk).
 * Measured only when the button is pressed; until then the last result is shown. Nothing can be deleted from here. */
"use strict";

const PC_DISK = { data: null, path: "", loading: false, starting: false, error: "", timer: 0 };
const PC_DISK_KIND = {
  vm: "仮想マシン", container: "コンテナ", simulator: "iOS シミュレーター", build: "ビルドしたもの", packages: "依存パッケージ", cache: "キャッシュ",
  worktree: "Git の作業コピー", ai: "AI の記録と作業", media: "写真・音楽・動画", downloads: "ダウンロード", temp: "一時ファイル", application: "アプリ", system: "システム",
};
const PC_DISK_CARE = {
  redo: ["また作れる", "消しても、必要になったときに作り直すか取り直します", "accent"],
  app: ["アプリで整理", "ファイルを直接消さず、使っているアプリの中で整理します", ""],
  check: ["中を確認", "必要なものが混ざっていることがあります", "warn"],
  system: ["触らない", "OS やアプリが管理しています", ""],
};
const pcDiskGb = (kb) => { const gb = Math.abs(kb) / 1048576; return gb >= 100 ? `${Math.round(gb)} GB` : gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(Math.abs(kb) / 1024)} MB`; };
const pcDiskDiff = (kb) => kb == null || Math.abs(kb) < 102400 ? "" : `${kb > 0 ? "+" : "−"}${pcDiskGb(kb)}`;

async function pcDiskLoad(path = PC_DISK.path) {
  clearTimeout(PC_DISK.timer);
  PC_DISK.loading = true;
  const was = PC_DISK.data?.scanning;
  try {
    const data = await apiGet("/api/pc/disk?path=" + encodeURIComponent(path));
    Object.assign(PC_DISK, { data, path, error: "" });
    if (was && !data.scanning) data.failed ? toast(tr("調べられませんでした: {error}", { error: data.failed }), "err") : toast(tr("ディスクの内訳を調べました"));
  } catch (e) {
    if (path && !PC_DISK.data?.scanning) { PC_DISK.loading = false; return pcDiskLoad(""); }   // the folder is gone from the newer result
    PC_DISK.error = e.message;
  }
  PC_DISK.loading = false;
  if (route() !== "pc-disk") return;
  // While measuring, only the bar moves: drawing the page again would take the keyboard focus away
  const bar = document.querySelector("[data-pc-disk-progress]");
  if (was && PC_DISK.data?.scanning && bar) pcDiskProgress(bar); else render(false);
  if (PC_DISK.data?.scanning) PC_DISK.timer = setTimeout(() => { if (route() === "pc-disk") pcDiskLoad(); }, 1000);
}
function pcDiskProgress(box) {
  const pct = Math.round((PC_DISK.data?.progress || 0) * 100);
  box.querySelector("i").style.width = pct + "%";
  box.querySelector("span[role=status]").textContent = tr("調べています… {0}%", { 0: pct });
}
async function pcDiskScan() {
  if (PC_DISK.starting || PC_DISK.data?.scanning) return;
  PC_DISK.starting = true; render(false);
  try { const r = await api("/api/pc/disk", { action: "scan" }); PC_DISK.data = { ...(PC_DISK.data || {}), ...r, folder: PC_DISK.data?.folder || r.folder, scanning: true }; }
  catch (e) { toast(tr("調べられませんでした: {error}", { error: e.message }), "err"); }
  PC_DISK.starting = false;
  if (route() === "pc-disk") render(false);
  pcDiskLoad();
}

function pcDiskRow(x, max, { place = false } = {}) {
  const care = PC_DISK_CARE[x.care], diff = pcDiskDiff(x.diff);
  const name = `<b>${esc(x.name)}</b>${place ? `<small title="${esc(x.short)}"><bdi>${esc(x.short)}</bdi></small>` : ""}`;
  return `<li class="pc-disk-row">
    ${x.more ? `<button type="button" class="pc-disk-name" data-pc-disk-open="${esc(x.path)}" title="${tr("中を見る")}">${name}</button>` : `<span class="pc-disk-name">${name}</span>`}
    <span class="pc-disk-tags">${x.kind ? `<span class="ds-tag">${tr(PC_DISK_KIND[x.kind])}</span>` : ""}${care ? `<span class="ds-tag ${care[2]}" title="${tr(care[1])}">${tr(care[0])}</span>` : ""}</span>
    ${barLine(x.kb / Math.max(1, max) * 100, { slim: true, cls: "pc-disk-bar" })}
    <span class="pc-disk-size"><strong>${pcDiskGb(x.kb)}</strong>${diff ? `<small class="${x.diff > 0 ? "up" : ""}">${diff}</small>` : ""}</span>
    <button type="button" class="icon-btn sm" data-pc-disk-reveal="${esc(x.path)}" title="${tr("フォルダを開く")}" aria-label="${tr("{0} のフォルダを開く", { 0: esc(x.name) })}">${I.folder}</button></li>`;
}

function pcDiskFolder(f) {
  const crumbs = [{ path: "", name: tr("この PC") }, ...f.trail];
  const trail = crumbs.map((c, i) => i === crumbs.length - 1 ? `<span aria-current="page">${esc(c.name)}</span>` : `<button type="button" data-pc-disk-open="${esc(c.path)}">${esc(c.name)}</button>`).join('<i aria-hidden="true">/</i>');
  const max = Math.max(f.items[0]?.kb || 0, f.rest);
  const rest = f.rest >= 51200 ? `<li class="pc-disk-row rest"><span class="pc-disk-name"><b>${f.path ? tr("小さいフォルダとファイル") : tr("システムと、読めなかった場所")}</b></span><span class="pc-disk-tags"></span>
    ${barLine(f.rest / Math.max(1, max) * 100, { slim: true, cls: "pc-disk-bar" })}<span class="pc-disk-size"><strong>${pcDiskGb(f.rest)}</strong></span><span></span></li>` : "";
  return `<section class="panel pc-disk-folder"><div class="pc-section-head"><h2>${tr("フォルダをたどる")}</h2><span class="sub">${pcDiskGb(f.kb)}</span></div>
    <nav class="pc-disk-trail" aria-label="${tr("フォルダをたどる")}">${trail}</nav>
    <ul class="pc-disk-list">${f.items.map((x) => pcDiskRow(x, max)).join("")}${rest}</ul></section>`;
}

function viewPcDisk() {
  if (SERVED && !PC_DISK.data && !PC_DISK.loading && !PC_DISK.error) queueMicrotask(() => pcDiskLoad());
  else if (PC_DISK.data?.scanning && !PC_DISK.loading) { clearTimeout(PC_DISK.timer); PC_DISK.timer = setTimeout(() => { if (route() === "pc-disk") pcDiskLoad(); }, 1000); }
  const d = PC_DISK.data, busy = !!(PC_DISK.starting || d?.scanning);
  const ask = d?.hot?.length ? `<button type="button" class="btn" data-pc-disk-ask>${I.spark}<span>${tr("減らし方を相談")}</span></button>` : "";
  const head = pcPageHead("pc-disk", d?.at ? ask + DSUI.refresh(tr("調べ直す"), { data: { pcDiskScan: "" }, busy }) : "");
  if (!SERVED) return head + `<div class="readonly-note">${I.alert}<span><code>python3 tools/tasks.py serve</code> ${tr("経由（http://localhost:8765）で使えます。")}</span></div>`;
  if (PC_DISK.error) return head + notice("warn", esc(PC_DISK.error), `<button type="button" class="btn sm" data-pc-disk-retry>${tr("再試行")}</button>`);
  if (!d) return head + loadingShape("stats");
  const pct = Math.round((d.progress || 0) * 100);
  const progress = busy ? `<section class="panel pc-disk-progress" data-pc-disk-progress><span role="status">${tr("調べています… {0}%", { 0: pct })}</span>${barLine(pct)}</section>` : "";
  if (!d.at) return head + `<div class="pc-dashboard">${progress || `<section class="panel">${DSUI.empty({ icon: "search", title: tr("何が容量を使っているか調べます"),
    body: tr("1分ほどかかります。macOS が、フォルダを読む許可を求めることがあります。"), button: { label: tr("内訳を調べる"), data: { pcDiskScan: "" } } })}</section>`}</div>`;
  const k = d.disk, used = k.used / k.total * 100, grown = d.prev ? k.used - d.prev.used : null;
  const metrics = pcMetrics([
    { l: tr("使用中"), v: pcDiskGb(k.used), sub: tr("全体 {0}", { 0: pcDiskGb(k.total) }), bar: pcBar(used, 90) },
    { l: tr("空き"), v: pcDiskGb(k.free), sub: `${Math.round(100 - used)}%` },
    grown == null ? null : { l: tr("前回から"), v: pcDiskDiff(grown) || tr("ほぼ同じ"), sub: tr("{0}と比較", { 0: agoText(d.prev.at) }) },
  ]);
  const notes = [d.denied ? tr("読めない場所が {0} か所ありました", { 0: d.denied }) : "", d.skipped?.length ? tr("クラウドのフォルダは調べていません") : ""].filter(Boolean).join("・");
  return head + `<div class="pc-dashboard">${progress}
    <section class="panel pc-overview"><div class="pc-section-head"><h2>${tr("ディスクの使用量")}</h2><span class="sub">${tr("{0}に測定", { 0: esc(agoText(d.at)) })}</span></div>${metrics}${notes ? `<p class="pc-disk-note">${esc(notes)}</p>` : ""}</section>
    <section class="panel"><div class="pc-section-head"><h2>${tr("大きい場所")}</h2></div>
      <ul class="pc-disk-list">${d.hot.map((x) => pcDiskRow(x, d.hot[0].kb, { place: true })).join("")}</ul></section>
    ${pcDiskFolder(d.folder)}</div>`;
}

document.addEventListener("click", async (e) => {
  const el = e.target instanceof Element && route() === "pc-disk" ? e.target : null; if (!el) return;
  if (el.closest("[data-pc-disk-scan]")) { pcDiskScan(); return; }
  if (el.closest("[data-pc-disk-retry]")) { PC_DISK.error = ""; pcDiskLoad(); return; }
  const open = el.closest("[data-pc-disk-open]");
  if (open) {
    await pcDiskLoad(open.dataset.pcDiskOpen);
    document.querySelector(".pc-disk-folder")?.scrollIntoView({ block: "nearest" });
    return;
  }
  const show = el.closest("[data-pc-disk-reveal]");
  if (show) { api("/api/pc/disk", { action: "reveal", path: show.dataset.pcDiskReveal }).catch((x) => toast(x.message, "err")); return; }
  if (el.closest("[data-pc-disk-ask]")) {
    const d = PC_DISK.data;
    screenChat.open({ draft: `${tr("ディスクの空きが {0} です。次の大きい場所を調べて、減らせるものと減らし方を提案してください。消す前に必ず確認してください。", { 0: pcDiskGb(d.disk.free) })}\n${d.hot.slice(0, 10).map((x) => `- ${x.short}: ${pcDiskGb(x.kb)}`).join("\n")}`, focus: true });
  }
});
