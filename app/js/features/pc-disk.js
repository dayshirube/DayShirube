/* What fills the disk: the "Disk" tab of the PC screen. The server measures (tools/pc_disk.py, /api/pc/disk).
 * The first measurement starts with the button; after that the server repeats it once a week unless switched off.
 * Places marked "keep" stay out of the request to the AI until they grow. Nothing can be deleted from here. */
"use strict";

const PC_DISK = { drive: "", data: null, path: "", loading: false, starting: false, error: "", timer: 0 };
const PC_DISK_KIND = {
  video: "動画フォルダ", models: "AI モデル関連", vm: "仮想マシン", container: "コンテナ", simulator: "iOS シミュレーター", build: "ビルドしたもの", packages: "依存パッケージ", cache: "キャッシュ",
  worktree: "Git の作業コピー", trash: "ごみ箱", ai: "AI の記録と作業", media: "写真・音楽・動画", downloads: "ダウンロード", temp: "一時ファイル", application: "アプリ", system: "システム",
};
const PC_DISK_CARE = {
  redo: ["また作れる", "消しても、必要になったときに作り直すか取り直します", "accent"],
  app: ["アプリで整理", "ファイルを直接消さず、使っているアプリの中で整理します", ""],
  check: ["中を確認", "必要なものが混ざっていることがあります", "warn"],
  system: ["触らない", "OS やアプリが管理しています", ""],
};
const pcDiskGb = (kb) => { const gb = Math.abs(kb) / 1048576; return gb >= 100 ? `${Math.round(gb)} GB` : gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(Math.abs(kb) / 1024)} MB`; };
const pcDiskLimit = (c) => `${c.limit / 1048576} GB`;
const pcDiskDiff = (kb) => kb == null || Math.abs(kb) < 102400 ? "" : `${kb > 0 ? "+" : "−"}${pcDiskGb(kb)}`;

const pcDiskUrl = (path = "") => "/api/pc/disk?" + new URLSearchParams({ ...(PC_DISK.drive && { drive: PC_DISK.drive }), ...(path && { path }) });
// From WSL there are two disks to look into: the one inside WSL and the C drive (#/pc-disk?drive=c)
function pcDiskPick() {
  const drive = new URLSearchParams(location.hash.split("?")[1]).get("drive") === "c" ? "c" : "";
  if (drive === PC_DISK.drive) return;
  clearTimeout(PC_DISK.timer);
  Object.assign(PC_DISK, { drive, data: null, path: "", error: "", loading: false, starting: false });
}

async function pcDiskLoad(path = PC_DISK.path) {
  const { drive } = PC_DISK;
  clearTimeout(PC_DISK.timer);
  PC_DISK.loading = true;
  const was = PC_DISK.data?.scanning;
  try {
    const data = await apiGet(pcDiskUrl(path));
    if (drive !== PC_DISK.drive) return;   // the other disk was chosen meanwhile
    Object.assign(PC_DISK, { data, path, error: "" });
    if (was && !data.scanning) data.failed ? toast(tr("調べられませんでした: {error}", { error: data.failed }), "err") : toast(tr("ディスクの内訳を調べました"));
  } catch (e) {
    if (drive !== PC_DISK.drive) return;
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
  const { drive } = PC_DISK;
  PC_DISK.starting = true; render(false);
  try { const r = await api(pcDiskUrl(), { action: "scan" }); if (drive !== PC_DISK.drive) return; PC_DISK.data = { ...(PC_DISK.data || {}), ...r, folder: PC_DISK.data?.folder || r.folder, scanning: true }; }
  catch (e) { toast(tr("調べられませんでした: {error}", { error: e.message }), "err"); }
  if (drive !== PC_DISK.drive) return;
  PC_DISK.starting = false;
  if (route() === "pc-disk") render(false);
  pcDiskLoad();
}

function pcDiskRow(x, max, { place = false, root = false } = {}) {
  const care = PC_DISK_CARE[x.care], diff = pcDiskDiff(x.diff), keep = x.keep;
  const advice = keep ? `<span class="ds-tag" title="${esc(keep.note || tr("片付けの相談に含めません"))}">${tr("残しておく")}</span>${keep.grown ? `<span class="ds-tag warn" title="${tr("残すと決めたあとに増えたので、相談に含めます")}">${tr("その後 +{0}", { 0: pcDiskGb(keep.grown) })}</span>` : ""}`
    : care ? `<span class="ds-tag ${care[2]}" title="${tr(care[1])}">${tr(care[0])}</span>` : "";
  const name = `<b>${esc(x.name)}</b>${place ? `<small title="${esc(x.short)}"><bdi>${esc(x.short)}</bdi></small>` : ""}`;
  return `<li class="pc-disk-row">
    ${x.more ? `<button type="button" class="pc-disk-name" data-pc-disk-open="${esc(x.path)}" title="${tr("中を見る")}">${name}</button>` : `<span class="pc-disk-name">${name}</span>`}
    <span class="pc-disk-tags">${x.kind ? `<span class="ds-tag">${tr(PC_DISK_KIND[x.kind])}</span>` : ""}${advice}</span>
    ${barLine(x.kb / Math.max(1, max) * 100, { slim: true, cls: "pc-disk-bar" })}
    <span class="pc-disk-size"><strong>${pcDiskGb(x.kb)}</strong>${diff ? `<small class="${x.diff > 0 ? "up" : ""}">${diff}</small>` : ""}</span>
    ${root ? "<span></span>" : `${iconBtn(I.pin, tr("{0} を残しておく", { 0: x.name }), `data-pc-disk-keep="${esc(x.path)}" aria-pressed="${!!keep?.own}"`, { cls: "sm pc-disk-keep", tip: tr(keep?.own ? "「残しておく」をやめる" : "残しておく") })}`}
    ${iconBtn(I.folder, tr("{0} のフォルダを開く", { 0: x.name }), `data-pc-disk-reveal="${esc(x.path)}"`, { tip: tr("フォルダを開く") })}</li>`;
}

function pcDiskFolder(f) {
  const crumbs = [{ path: "", name: PC_DISK.drive ? tr("C ドライブ") : PC_DISK.data?.wsl ? `WSL（${PC_DISK.data.wsl}）` : tr("この PC") }, ...f.trail];
  const trail = crumbs.map((c, i) => i === crumbs.length - 1 ? `<span aria-current="page">${esc(c.name)}</span>` : `<button type="button" data-pc-disk-open="${esc(c.path)}">${esc(c.name)}</button>`).join('<i aria-hidden="true">/</i>');
  const max = Math.max(f.items[0]?.kb || 0, f.rest);
  const rest = f.rest >= 51200 ? `<li class="pc-disk-row rest"><span class="pc-disk-name"><b>${f.path ? tr("小さいフォルダとファイル") : tr("システムと、読めなかった場所")}</b></span><span class="pc-disk-tags"></span>
    ${barLine(f.rest / Math.max(1, max) * 100, { slim: true, cls: "pc-disk-bar" })}<span class="pc-disk-size"><strong>${pcDiskGb(f.rest)}</strong></span><span></span><span></span></li>` : "";
  return `<section class="panel pc-disk-folder"><div class="pc-section-head"><h2>${tr("フォルダをたどる")}</h2><span class="sub">${pcDiskGb(f.kb)}</span></div>
    <nav class="pc-disk-trail" aria-label="${tr("フォルダをたどる")}">${trail}</nav>
    <ul class="pc-disk-list">${f.items.map((x) => pcDiskRow(x, max, { root: !f.path })).join("")}${rest}</ul></section>`;
}

// A live reading is shown even when automatic recording is paused.
function pcDiskTrend(c) {
  if (!c) return "";
  const rows = [...c.samples, [c.at, c.free]];
  const start = rows[0][0], span = Math.max(1, c.at - start);
  const values = rows.map((row) => row[1]);
  const min = Math.min(...values), max = Math.max(...values);
  const range = Math.max(1048576, max - min);
  const bottom = Math.max(0, (min + max - range) / 2);
  const date = (at) => new Date(at * 1000).toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const line = rows.map(([at, free], i) => {
    const x = (at - start) * 600 / span;
    const y = 68 - (free - bottom) * 64 / range;
    const move = !i || at - rows[i - 1][0] > 5400;
    return `${move ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}${move ? "h0.1" : ""}`;
  }).join("");
  const delta = pcDiskDiff(c.free - values[0]) || tr("ほぼ同じ");
  const low = c.free < c.limit ? `<span class="ds-tag warn" role="status">${tr("空きが {0} 未満です", { 0: pcDiskLimit(c) })}</span>` : "";
  const plot = c.samples.length && start < c.at ? `<div class="pc-disk-plot">
    <span>${pcDiskGb(bottom + range)}</span><span>${pcDiskGb(bottom)}</span>
    <svg viewBox="0 0 600 72" preserveAspectRatio="none" aria-hidden="true"><path d="${line}"/></svg>
    <small>${esc(date(start))}</small><small>${esc(date(c.at))}</small></div>` : "";
  return `<div class="pc-disk-trend"><div class="pc-section-head"><h3>${tr("空き容量の推移（最大 {0} 日）", { 0: c.days })}</h3>
    ${low}<span class="sub">${plot ? delta : esc(date(c.at))}</span></div>${plot}</div>`;
}

function pcDiskGroups(d) {
  if (!d.groups) return "";
  const cards = ["video", "models", "temp"].map((kind) => {
    const items = d.groups[kind] || [];
    const kb = items.reduce((sum, x) => sum + x.kb, 0);
    const title = `<span>${tr(PC_DISK_KIND[kind])}</span><b>${items.length ? pcDiskGb(kb) : "—"}</b>`;
    return items.length ? `<details><summary>${title}</summary>${items.map((x) =>
      `<div><bdi>${esc(x.short)}</bdi> · ${pcDiskGb(x.kb)}</div>`).join("")}</details>` : `<div>${title}</div>`;
  }).join("");
  return `<section class="panel"><div class="pc-section-head"><h2>${tr("フォルダ別の目安")}</h2>
    <span class="sub">${tr("{0}に測定", { 0: esc(agoText(d.at)) })}</span></div>
    <div class="pc-disk-groups">${cards}</div>
    <p class="pc-disk-note">${tr("フォルダ名で分類しています。— は該当する測定結果がありません。")}</p></section>`;
}

function viewPcDisk() {
  pcDiskPick();
  if (SERVED && !PC_DISK.data && !PC_DISK.loading && !PC_DISK.error) queueMicrotask(() => pcDiskLoad());
  else if (PC_DISK.data?.scanning && !PC_DISK.loading) { clearTimeout(PC_DISK.timer); PC_DISK.timer = setTimeout(() => { if (route() === "pc-disk") pcDiskLoad(); }, 1000); }
  const d = PC_DISK.data, busy = !!(PC_DISK.starting || d?.scanning);
  const ask = d?.hot?.length || d?.remake?.length ? `<button type="button" class="btn" data-pc-disk-ask>${I.spark}<span>${tr("減らし方を相談")}</span></button>` : "";
  const which = d?.wsl ? `<div class="pc-disk-which"><nav class="seg" aria-label="${tr("調べるディスク")}">${[["", `WSL（${d.wsl}）`], ["c", tr("C ドライブ")]].map(([k, v]) =>
    `<a class="${k === PC_DISK.drive ? "on" : ""}" ${k === PC_DISK.drive ? 'aria-current="page"' : ""} href="#/pc-disk${k && "?drive=" + k}">${esc(v)}</a>`).join("")}</nav></div>` : "";
  const head = pcPageHead("pc-disk", d?.at ? ask + DSUI.refresh(tr("調べ直す"), { data: { pcDiskScan: "" }, busy }) : "") + which;
  if (!SERVED) return head + `<div class="readonly-note">${I.alert}<span><code>python3 tools/tasks.py serve</code> ${tr("経由（http://localhost:8765）で使えます。")}</span></div>`;
  if (PC_DISK.error) return head + notice("warn", esc(PC_DISK.error), `<button type="button" class="btn sm" data-pc-disk-retry>${tr("再試行")}</button>`);
  if (!d) return head + loadingShape("stats");
  const pct = Math.round((d.progress || 0) * 100);
  const progress = busy ? `<section class="panel pc-disk-progress" data-pc-disk-progress><span role="status">${tr("調べています… {0}%", { 0: pct })}</span>${barLine(pct)}</section>` : "";
  if (!d.at) return head + `<div class="pc-dashboard">${progress || `<section class="panel">${DSUI.empty({ icon: "search", title: tr("何が容量を使っているか調べます"),
    body: d.platform === "win32" ? tr("容量の集計には数分かかることがあります。") : d.platform === "darwin" ? tr("1分ほどかかります。macOS が、フォルダを読む許可を求めることがあります。") : tr("1分ほどかかります。"), button: { label: tr("内訳を調べる"), data: { pcDiskScan: "" } } })}</section>`}</div>`;
  const c = d.capacity;
  const k = c ? { ...c, used: c.total - c.free } : d.disk, used = k.used / k.total * 100, grown = d.prev ? k.used - d.prev.used : null;
  const metrics = pcMetrics([
    { l: tr("使用中"), v: pcDiskGb(k.used), sub: tr("全体 {0}", { 0: pcDiskGb(k.total) }), bar: pcBar(used, 90) },
    { l: tr("空き"), v: pcDiskGb(k.free), sub: `${Math.round(100 - used)}%` },
    d.remake?.length ? { l: tr("整理候補"), v: pcDiskGb(d.remake.reduce((n, r) => n + r.kb, 0)), sub: d.remake.map((r) => tr(PC_DISK_KIND[r.kind])).join("・") } : null,
    grown == null ? null : { l: tr("前回から"), v: pcDiskDiff(grown) || tr("ほぼ同じ"), sub: tr("{0}と比較", { 0: agoText(d.prev.at) }) },
  ]);
  const notes = [d.denied ? tr("読めない場所が {0} か所ありました", { 0: d.denied }) : "", d.skipped?.length ? tr("クラウドのフォルダは調べていません") : "", d.drive ? tr("クラウドだけにあるファイルは数えていません") : ""].filter(Boolean).join("・");
  const auto = `<button type="button" class="btn sm pc-monitor-toggle" data-pc-disk-auto aria-pressed="${!!d.auto}" title="${tr("空きが少ないときと、急に増えたときにお知らせします")}"><i aria-hidden="true"></i>${c ? tr("容量を自動で監視") : tr("週1回、自動で調べる")}</button>`;
  return head + `<div class="pc-dashboard">${progress}
    <section class="panel pc-overview"><div class="pc-section-head"><h2>${tr("ディスクの使用量")}</h2>${auto}</div>${metrics}
      ${pcDiskTrend(c)}
      <p class="pc-disk-note">${c ? tr("監視中は毎時空きを確認し、{0} 未満で通知します。内訳は週1回更新します。", { 0: pcDiskLimit(c) }) : tr("{0}に測定", { 0: esc(agoText(d.at)) })} ${esc(notes)}</p></section>
    ${pcDiskGroups(d)}
    <section class="panel"><div class="pc-section-head"><h2>${tr("大きい場所")}</h2></div>
      <ul class="pc-disk-list">${d.hot.map((x) => pcDiskRow(x, d.hot[0].kb, { place: true })).join("")}</ul></section>
    ${pcDiskFolder(d.folder)}</div>`;
}

async function pcDiskSet(body) {
  const path = PC_DISK.path;
  try { await api(pcDiskUrl(), body); } catch (x) { toast(x.message, "err"); return; }
  await pcDiskLoad(path);
}

function pcDiskAsk(d) {
  const protectedPaths = [...(d.groups?.video || []), ...(d.groups?.models || [])].map((x) => x.path);
  const contains = (a, b) => a === b || a.startsWith(b + "/") || a.startsWith(b + "\\");
  const places = d.hot.filter((x) => x.care !== "system" && (!x.keep || x.keep.grown) &&
    !protectedPaths.some((p) => contains(p, x.path) || contains(x.path, p))).slice(0, 10);
  const lines = [...places.map((x) => `- ${x.short}: ${pcDiskGb(x.kb)}`),
    ...(d.remake || []).map((r) => `- ${tr("また作れるもの")}（${tr(PC_DISK_KIND[r.kind])}）: ${tr("{0} か所", { 0: r.count })}・${pcDiskGb(r.kb)}`)];
  return `${d.drive ? tr("C ドライブ（Windows 側）の話です。") : ""}${tr("/disk-cleanup でディスクを片付けたいです。空きは {0} です。次の場所を調べて、減らせるものを提案してください。消す前に必ず確認してください。", { 0: pcDiskGb(d.capacity?.free ?? d.disk.free) })}\n${lines.join("\n")}`;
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
  if (show) { api(pcDiskUrl(), { action: "reveal", path: show.dataset.pcDiskReveal }).catch((x) => toast(x.message, "err")); return; }
  const keep = el.closest("[data-pc-disk-keep]");
  if (keep) { pcDiskSet({ action: "keep", path: keep.dataset.pcDiskKeep, on: keep.getAttribute("aria-pressed") !== "true" }); return; }
  if (el.closest("[data-pc-disk-auto]")) { pcDiskSet({ action: "auto", on: !PC_DISK.data.auto }); return; }
  if (el.closest("[data-pc-disk-ask]")) screenChat.open({ draft: pcDiskAsk(PC_DISK.data), focus: true });
});

// Reopening the tab (including from a notification) should not reuse an old reading.
window.addEventListener("hashchange", () => {
  if (typeof route === "function" && route() === "pc-disk" && PC_DISK.data && !PC_DISK.loading && !PC_DISK.starting && SERVED) {
    pcDiskPick();
    pcDiskLoad();
  }
});

function pcDiskRefreshCapacity() {
  if (document.hidden || typeof route !== "function" || route() !== "pc-disk" || !SERVED || PC_DISK.loading || PC_DISK.starting) return;
  const d = PC_DISK.data;
  if (d?.auto && d.capacity && !d.scanning && Date.now() / 1000 - d.capacity.at >= 3600) pcDiskLoad();
}
document.addEventListener("visibilitychange", pcDiskRefreshCapacity);
setInterval(pcDiskRefreshCapacity, 60000);
