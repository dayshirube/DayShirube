/* DayShirube — パックの系譜を木の枝で見せる（説明の「派生」。features/pack-lineage.js から呼ぶ）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * - 幹 ＝ このパックの版（左が古く、右が新しい）。点を押すとその版で変わったこと。
 * - 枝 ＝ 派生。元にした版の点から出て、その派生の版が点で並ぶ。先に名前・作者。派生の派生は外側へ枝分かれする。
 * - 枝は重ならないように上下の段へ詰める（同じ段でも横に空いていれば使い回す）。数十件でも高さが増えすぎない。
 * - 探す・種類で絞る（合わない枝は薄く）・全体を見る（縮めて全体）・ドラッグで動かす。 */
"use strict";

const PACK_BRANCH = { layout: null, sel: null };
const BR = { gap: 150, lane: 48, curve: 42, step: 28, pad: 30, label: 200, stag: 46, leaf: 20 };
const BR_COLORS = ["#3d86d6", "#e08a4c", "#38a57a", "#a965c4", "#cfa23a", "#36a7b2", "#dc6a5e", "#7f82e6"];

function brMeasure(text, font) {
  const c = brMeasure.ctx ||= document.createElement("canvas").getContext("2d");
  c.font = font;
  return c.measureText(text).width;
}
function brFit(text, font, max) {
  if (brMeasure(text, font) <= max) return text;
  let t = text;
  while (t.length > 1 && brMeasure(t + "…", font) > max) t = t.slice(0, -1);
  return t + "…";
}
// 版を古い順に（履歴が無ければ今の版だけ）
const brVersions = (item) => item.history?.length ? item.history.slice().reverse()
  : [{ version: item.version || "", date: "", notes: [] }];
const brKind = (item) => item.based_on?.mode === "code" ? "コード派生" : item.based_on?.mode === "remix" ? "改造版" : PACK_KIND_LABEL[item.kind] || "派生";
const brMine = (n) => n.kind === "pack" && !n.item.official && !n.item.source_catalog;

function packBranchLayout(p, nodes) {
  const family = getComputedStyle(document.body).fontFamily;
  const fName = `700 13px ${family}`, fSub = `11.5px ${family}`;
  const versions = brVersions(p);
  const forkOf = (src, node) => {
    const i = src.versions.findIndex((v) => v.version && v.version === node.item.based_on?.version);
    return i < 0 ? src.versions.length - 1 : i;
  };
  const firstDate = (n) => brVersions(n.item)[0].date || "9999";
  const byDate = (a, b) => firstDate(a).localeCompare(firstDate(b)) || packDisplayName(a.item).localeCompare(packDisplayName(b.item));
  // 幹: 版ごとの区間に、その版から出る枝が日付の順に生える。区間の長さは枝の数に合わせる
  const groups = versions.map((_, i) => nodes.filter((n) => forkOf({ versions }, n) === i).sort(byDate));
  const xs = [];
  groups.forEach((g, i) => { xs.push(i ? xs[i - 1] + Math.max(BR.gap, 40 + groups[i - 1].length * BR.stag) : BR.pad + 40); });
  const trunk = { versions, xs, side: 0, lane: -1, end: xs[xs.length - 1] + Math.max(90, 40 + groups[groups.length - 1].length * BR.stag) };
  const lanes = { "-1": [], "1": [] };
  const busy = (side, lane, a, b, m = 14) => (lanes[side][lane] || []).some(([x, y]) => a < y + m && b > x - m);
  const take = (side, lane, a, b) => (lanes[side][lane] ||= []).push([a, b]);
  const branches = [];
  const place = (node, parent, ex, fi, color) => {
    const src = parent || trunk;
    const vs = brVersions(node.item);
    const ptx = vs.map((_, i) => ex + 46 + i * BR.step);   // 曲がりのあとに版の節。最後は葉
    const last = vs[vs.length - 1];
    const name = brFit(packDisplayName(node.item), fName, BR.label);
    const sub = brFit([node.item.author || (brMine(node) ? tr("自分") : tr("作者の記載なし")), tr(brKind(node.item)),
      last.version ? "v" + last.version : ""].filter(Boolean).join(" · "), fSub, BR.label);
    const x1 = ptx[ptx.length - 1] + BR.leaf + 26 + Math.max(brMeasure(name, fName), brMeasure(sub, fSub));   // 葉・作者の丸・名前
    // 上下の空いている方の、いちばん幹に近い段（茎が名前の後ろを通るのは許す。名前は上の層に縁取りで描く）
    const sides = parent ? [parent.side] : (lanes["-1"].length <= lanes["1"].length ? [-1, 1] : [1, -1]);
    let best = null;
    for (const side of sides) {
      let lane = parent ? parent.lane + 1 : 0;
      while (busy(side, lane, ex, x1)) lane++;
      if (!best || lane < best.lane) best = { side, lane };
    }
    const { side, lane } = best;
    take(side, lane, ex, x1);
    const b = { i: branches.length, node, parent, src, fi, fx: ex, xs: ptx, versions: vs, name, sub, x1, side, lane, color,
      depth: parent ? parent.depth + 1 : 0, kids: [] };
    branches.push(b);
    if (parent) parent.kids.push(b);
    node.children.slice().sort(byDate).forEach((c, j) => {   // 派生の派生は、元にした版の点から生える
      const k = forkOf(b, c);
      place(c, b, ptx[k] + j * 8, k, color);
    });
  };
  const tops = groups.flatMap((g, i) => g.map((node, j) => ({ node, i, ex: xs[i] + 24 + j * BR.stag })));
  tops.forEach((t, n) => place(t.node, null, t.ex, t.i, BR_COLORS[n % BR_COLORS.length]));
  branches.sort((a, b) => a.fx - b.fx || a.depth - b.depth).forEach((b, i) => { b.i = i; });
  const top = lanes["-1"].length, bottom = lanes["1"].length;
  const T = BR.pad + (top ? 16 + 46 + (top - 1) * BR.lane : 12);   // 幹の高さ。上の段の名前が切れないように
  trunk.y = T;
  for (const b of branches) b.y = b.side < 0 ? T - 46 - b.lane * BR.lane : T + 66 + b.lane * BR.lane;   // 下は版の文字の分あける
  const width = Math.max(trunk.end + 30, ...branches.map((b) => b.x1)) + BR.pad;
  const height = T + (bottom ? 66 + (bottom - 1) * BR.lane + 24 : 48) + BR.pad / 2;
  return { p, trunk, branches, width, height, authors: new Set(branches.map((b) => b.node.item.author).filter(Boolean)).size };
}

function packBranchSvg(L) {
  const T = L.trunk.y, end = L.trunk.end, x0 = BR.pad;
  // 枝: 幹から立ち上がり、なめらかに横へ。根元は幹の色、先へ行くほど枝の色
  const pathOf = (b) => {
    const sx = b.fx, sy = b.src.y, y = b.y, last = b.xs[b.xs.length - 1];
    return `M${sx} ${sy} C${sx} ${sy + (y - sy) * .62} ${sx + 6} ${y} ${sx + 32} ${y} L${last} ${y}`;
  };
  const sw = (b) => [4.2, 3, 2.2, 1.8][Math.min(b.depth, 3)];
  const point = (key, x, y, cls, label, shape) => `<g class="pk-br-pt ${cls}" data-br-pt="${key}" tabindex="0" role="button"
    aria-label="${esc(label)}" transform="translate(${x} ${y})"><circle class="hit" r="13"/>${shape}</g>`;
  const node = `<circle class="ring" r="6.5"/><circle class="dot" r="3.6"/>`;
  const leaf = (side) => `<g class="leaf" transform="rotate(${side < 0 ? -16 : 16})"><path class="lf" d="M-3 0C2 -8.5 12 -9.5 ${BR.leaf} 0C12 9.5 2 8.5 -3 0Z"/>
    <path class="vein" d="M-1 0L${BR.leaf - 5} 0"/></g>`;
  const grads = L.branches.map((b) => `<linearGradient id="pk-brg-${b.i}" gradientUnits="userSpaceOnUse" x1="${b.fx}" y1="${b.src.y}" x2="${b.fx + 70}" y2="${b.y}">
    <stop offset="0" style="stop-color:${b.parent ? b.color : "var(--trunk-hi)"}"/><stop offset="1" style="stop-color:${b.color}"/></linearGradient>`).join("");
  const layer = (part) => L.branches.map((b) => {   // 線 → 幹 → 節と葉 → 名前の順に重ねる（名前がいちばん上）
    const item = b.node.item, lastX = b.xs[b.xs.length - 1], n = b.versions.length;
    const anc = []; for (let a = b.parent; a; a = a.parent) anc.push(a.i);
    const author = item.author || (brMine(b.node) ? tr("自分") : "");
    const body = part === "line" ? `<path class="pk-br-line" d="${pathOf(b)}" pathLength="1" stroke="url(#pk-brg-${b.i})" stroke-width="${sw(b)}"/>`
      : part === "pts" ? b.versions.map((v, vi) => point(`b:${b.i}:${vi}`, b.xs[vi], b.y, vi === n - 1 ? "is-last" : "",
        `${packDisplayName(item)} v${v.version}`, vi === n - 1 ? leaf(b.side) : node)).join("")
      : `<g class="pk-br-label" data-br-pt="b:${b.i}:${n - 1}" transform="translate(${lastX + BR.leaf + 6} ${b.y})">
        <rect class="hit" x="-4" y="-19" width="${(b.x1 - lastX - BR.leaf - 6 + 8).toFixed(1)}" height="38" rx="9"/>
        <circle class="av" cx="9" cy="0" r="9"/><text class="av-t" x="9" y="4" text-anchor="middle">${esc(Array.from(author || "?")[0])}</text>
        <text class="nm" x="24" y="-3">${esc(b.name)}</text><text class="sb" x="24" y="12">${esc(b.sub)}</text></g>`;
    return `<g class="pk-br-b ${part}${brMine(b.node) ? " mine" : ""}" data-br="${b.i}" data-anc="${anc.join(" ")}"
      style="--br:${b.color};--d:${Math.min(b.i * 25 + b.depth * 100, 500)}ms">${body}</g>`;
  }).join("");
  const using = L.p.installed_version || L.p.version;
  const trunkPts = L.trunk.versions.map((v, vi) => {
    const x = L.trunk.xs[vi], label = "v" + v.version, w = Math.max(40, brMeasure(label, `700 11.5px ${getComputedStyle(document.body).fontFamily}`) + 18);
    return `${point(`t:${vi}`, x, T, `trunk${vi === L.trunk.versions.length - 1 ? " is-last" : ""}${v.version === using ? " is-using" : ""}`,
      `${packDisplayName(L.p)} ${label}`, `<circle class="halo" r="12"/><circle class="ring" r="8.5"/><circle class="dot" r="4.2"/>`)}
    <g class="pk-br-ver" transform="translate(${x - 6 - w / 2} ${T + 25})"><rect x="${-w / 2}" y="-10" width="${w}" height="20" rx="10"/>
      <text y="4" text-anchor="middle">${esc(label)}</text>${v.date ? `<text class="dt" y="22" text-anchor="middle">${esc(v.date.slice(5).replace("-", "/"))}</text>` : ""}</g>`;
  }).join("");
  // 幹: 根元が太く、先へゆるく細る。上下に陰影。右端に芽
  const trunk = `<path class="pk-br-trunk" d="M${x0 + 8} ${T - 10} C${x0 + 120} ${T - 9} ${end - 160} ${T - 6} ${end} ${T - 4} Q${end + 9} ${T} ${end} ${T + 4}
      C${end - 160} ${T + 6} ${x0 + 120} ${T + 9} ${x0 + 8} ${T + 10} Q${x0 - 4} ${T + 10} ${x0 - 4} ${T} Q${x0 - 4} ${T - 10} ${x0 + 8} ${T - 10}Z"/>
    <path class="pk-br-bark" d="M${x0 + 8} ${T - 4} C${x0 + 140} ${T - 3.6} ${end - 180} ${T - 2.2} ${end - 24} ${T - 1.4}"/>
    <circle class="pk-br-bud" cx="${end + 10}" cy="${T}" r="3.2"/>`;
  return `<svg class="pk-br-svg" viewBox="0 0 ${L.width} ${L.height}" width="${L.width}" height="${L.height}" role="group"
    aria-label="${esc(tr("「{0}」の幹と派生の枝", { 0: packDisplayName(L.p) }))}">
    <defs>${grads}<linearGradient id="pk-br-bark" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" style="stop-color:var(--trunk-hi)"/><stop offset=".45" style="stop-color:var(--trunk)"/><stop offset="1" style="stop-color:var(--trunk-lo)"/></linearGradient></defs>
    <g class="pk-br-grow">${layer("line")}</g>
    ${trunk}${trunkPts}${layer("pts")}${layer("lab")}
  </svg>`;
}

// 押した点の詳しいこと（幹の版／派生の版）
function packBranchDetail(L, key) {
  const [t, a, c] = String(key || "").split(":");
  if (t === "t") {
    const vi = Math.min(+a, L.trunk.versions.length - 1), v = L.trunk.versions[vi];
    const kids = L.branches.filter((b) => !b.parent && b.fi === vi);
    const using = L.p.installed_version || L.p.version;
    return `<div class="pk-br-detail-head">${packIcon(L.p.id, L.p.icon)}<div>
        <strong>${esc(packDisplayName(L.p))} v${esc(v.version)}</strong>
        <div class="pk-br-meta">${v.date ? `<time>${esc(v.date)}</time>` : ""}
          ${vi === L.trunk.versions.length - 1 ? `<span class="pk-hist-tag latest">${tr("最新")}</span>` : ""}
          ${v.version === using ? `<span class="pk-hist-tag using">${tr("使っている版")}</span>` : ""}</div></div></div>
      ${v.notes?.length ? `<ul class="pk-hist-notes">${v.notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : `<p class="sub">${tr("この版の変更の記録はありません。")}</p>`}
      ${kids.length ? `<p class="pk-br-born">${esc(tr("この版から {0} 本の枝", { 0: kids.length }))}</p>` : ""}`;
  }
  const b = L.branches[+a]; if (!b) return "";
  const vi = Math.min(+c || 0, b.versions.length - 1), v = b.versions[vi], item = b.node.item;
  const from = b.parent ? b.parent.node.item : L.p;
  const fromV = b.src.versions[b.fi]?.version;
  return `<div class="pk-br-detail-head">${packIcon(b.node.iconId, b.node.icon)}<div>
      <strong>${esc(packDisplayName(item))}</strong>
      <div class="pk-br-meta"><span class="pk-tree-kind">${esc(tr(brKind(item)))}</span>
        ${brMine(b.node) ? `<span class="pk-tree-kind mine">${tr("自分の派生")}</span>` : ""}
        ${item.sharing === "open" ? `<span class="pk-tree-kind open">${tr("公開OK")}</span>` : ""}
        <span>v${esc(v.version)}${v.date ? ` · ${esc(v.date)}` : ""}${vi === b.versions.length - 1 && b.versions.length > 1 ? ` · ${tr("最新")}` : ""}</span></div></div>
      <div class="pk-br-act">${packLineageAction(b.node)}
        <button type="button" class="pk-action" data-pk-lineage-open="${esc(item.id)}" data-pk-lineage-kind="${b.node.kind}"
          data-pk-lineage-catalog="${esc(item.catalog_url || "")}">${tr("説明を開く")}${I.arrow}</button></div></div>
    ${brMine(b.node) ? "" : packDeveloper(item, b.node.kind)}
    ${packDisplayDescription(item) ? `<p class="pk-br-desc">${esc(packDisplayDescription(item))}</p>` : ""}
    ${v.notes?.length ? `<ul class="pk-hist-notes">${v.notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    <p class="pk-br-from">${esc(tr("「{0}」v{1} から枝分かれ", { 0: packDisplayName(from), 1: fromV || "?" }))}</p>`;
}

const BR_FILTERS = [["all", "すべて"], ["mine", "自分の"], ["open", "公開OK"], ["skin", "着せ替え"], ["customization", "値の派生"]];
function brMatches(b) {
  const it = b.node.item, f = PACK_LINEAGE.filter || "all", q = (PACK_LINEAGE.q || "").trim().toLowerCase();
  const okF = f === "all" || (f === "mine" ? brMine(b.node) : f === "open" ? it.sharing === "open" : it.kind === f);
  const okQ = !q || [packDisplayName(it), it.author, packDisplayDescription(it)].some((x) => String(x || "").toLowerCase().includes(q));
  return okF && okQ;
}

// 派生のタブの「枝」の表示（木・探す・絞る・詳しいこと）
function packBranches(p, kind, nodes) {
  const L = PACK_BRANCH.layout = packBranchLayout(p, nodes);
  const keep = PACK_BRANCH.sel && PACK_BRANCH.sel.id === p.id ? PACK_BRANCH.sel.key : null;
  const key = keep && packBranchDetail(L, keep) ? keep : `t:${L.trunk.versions.length - 1}`;
  PACK_BRANCH.sel = { id: p.id, key };
  const counts = Object.fromEntries(BR_FILTERS.map(([f]) => [f, L.branches.filter((b) =>
    f === "all" || (f === "mine" ? brMine(b.node) : f === "open" ? b.node.item.sharing === "open" : b.node.item.kind === f)).length]));
  const chips = BR_FILTERS.filter(([f]) => f === "all" || counts[f]).map(([f, label]) => `<button type="button" data-br-filter="${f}"
    class="${(PACK_LINEAGE.filter || "all") === f ? "on" : ""}" aria-pressed="${(PACK_LINEAGE.filter || "all") === f}">${esc(tr(label))}<span>${counts[f]}</span></button>`).join("");
  const tools = L.branches.length ? `<div class="pk-br-tools">
      <span class="pk-br-sum">${esc(tr("枝 {0} 本 · 作者 {1} 人", { 0: L.branches.length, 1: L.authors }))}</span>
      ${L.branches.length > 1 ? `<div class="pk-br-chips" role="group" aria-label="${esc(tr("種類で絞る"))}">${chips}</div>` : ""}
      ${L.branches.length > 5 ? `<label class="pk-br-search">${I.search}<input type="search" data-br-q value="${esc(PACK_LINEAGE.q || "")}"
        placeholder="${esc(tr("名前・作者で探す"))}" aria-label="${esc(tr("名前・作者で探す"))}"></label>` : ""}
      <button type="button" class="pk-action" data-br-fit aria-pressed="${!!PACK_LINEAGE.fit}">${esc(tr(PACK_LINEAGE.fit ? "原寸で見る" : "全体を見る"))}</button>
    </div>` : "";
  return `${tools}
    <div class="pk-br${PACK_LINEAGE.fit ? " fit" : ""}" data-br-wrap>${packBranchSvg(L)}</div>
    ${L.branches.length ? "" : `<p class="pk-br-empty sub">${tr("まだ枝はありません。この幹から最初の派生を作れます。")}</p>`}
    <div class="pk-br-detail" data-br-detail data-pk-catalog="">${packBranchDetail(L, key)}</div>`;
}

// 描いたあとに: 選んでいる点・絞り込みを当て、選んだ点が見える位置へ
function packBranchesAfter(root = $("#drawerBody")) {
  const wrap = root?.querySelector("[data-br-wrap]"); const L = PACK_BRANCH.layout;
  if (!wrap || !L) return;
  const on = new Set(L.branches.filter(brMatches).map((b) => b.i));
  for (const b of L.branches) if (on.has(b.i)) for (let a = b.parent; a; a = a.parent) on.add(a.i);   // 合う枝の元は残す
  const filtered = PACK_LINEAGE.q || (PACK_LINEAGE.filter && PACK_LINEAGE.filter !== "all");
  wrap.querySelectorAll("[data-br]").forEach((g) => g.classList.toggle("off", !!filtered && !on.has(+g.dataset.br)));
  packBranchMark(wrap);
  if (!wrap.dataset.placed && !wrap.classList.contains("fit")) {   // 開いたときは、選んでいる点（最初は最新の版）が真ん中に来るように
    wrap.dataset.placed = "1";
    const pt = wrap.querySelector(".pk-br-pt.sel");
    if (pt) {
      const r = pt.getBoundingClientRect(), w = wrap.getBoundingClientRect();
      wrap.scrollLeft += r.left - w.left - w.width * .45;
      wrap.scrollTop += r.top - w.top - w.height / 2;
    }
  }
}

function packBranchMark(wrap) {
  const key = PACK_BRANCH.sel?.key;
  wrap.querySelectorAll(".pk-br-pt.sel").forEach((x) => x.classList.remove("sel"));
  const pt = wrap.querySelector(`.pk-br-pt[data-br-pt="${key}"]`);
  pt?.classList.add("sel");
  const detail = wrap.parentElement.querySelector("[data-br-detail]");
  const [t, a] = String(key).split(":");
  if (detail) detail.dataset.pkCatalog = t === "b" ? PACK_BRANCH.layout.branches[+a]?.node.item.catalog_url || "" : "";
}

function packBranchSelect(key, focus) {
  const body = $("#drawerBody"), wrap = body?.querySelector("[data-br-wrap]"), L = PACK_BRANCH.layout;
  if (!wrap || !L) return;
  PACK_BRANCH.sel = { id: L.p.id, key };
  body.querySelector("[data-br-detail]").innerHTML = packBranchDetail(L, key);
  packBranchMark(wrap);
  if (focus) wrap.querySelector(`.pk-br-pt[data-br-pt="${key}"]`)?.focus({ preventScroll: true });
}

document.addEventListener("click", (e) => {
  if (PACK_BRANCH.dragged) { PACK_BRANCH.dragged = false; return; }
  const pt = e.target.closest?.("#drawerBody [data-br-pt]");
  if (pt) { packBranchSelect(pt.dataset.brPt); return; }
  const f = e.target.closest?.("#drawerBody [data-br-filter]");
  if (f) {
    PACK_LINEAGE.filter = f.dataset.brFilter;
    f.parentElement.querySelectorAll("[data-br-filter]").forEach((x) => { const on = x === f; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); });
    packBranchesAfter(); return;
  }
  const fit = e.target.closest?.("#drawerBody [data-br-fit]");
  if (fit) {
    PACK_LINEAGE.fit = !PACK_LINEAGE.fit;
    fit.textContent = tr(PACK_LINEAGE.fit ? "原寸で見る" : "全体を見る"); fit.setAttribute("aria-pressed", PACK_LINEAGE.fit);
    $("#drawerBody [data-br-wrap]")?.classList.toggle("fit", PACK_LINEAGE.fit);
  }
});

document.addEventListener("keydown", (e) => {
  const pt = e.target.closest?.("#drawerBody .pk-br-pt");
  if (pt && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); packBranchSelect(pt.dataset.brPt, true); }
});

document.addEventListener("input", (e) => {
  const q = e.target.closest?.("#drawerBody [data-br-q]"); if (!q) return;
  PACK_LINEAGE.q = q.value;
  packBranchesAfter();
});

// 枝に乗ると、その枝と幹までの元の枝を濃く、ほかを薄く
document.addEventListener("pointerover", (e) => {
  const g = e.target.closest?.("#drawerBody [data-br]"), wrap = e.target.closest?.("#drawerBody [data-br-wrap]");
  if (!wrap) return;
  const keep = g ? new Set([g.dataset.br, ...g.dataset.anc.split(" ").filter(Boolean)]) : null;
  wrap.classList.toggle("focus", !!keep);
  wrap.querySelectorAll("[data-br]").forEach((x) => x.classList.toggle("hot", !!keep && keep.has(x.dataset.br)));
});

// ドラッグで動かす（点の上では押した扱い）
document.addEventListener("pointerdown", (e) => {
  const wrap = e.target.closest?.("#drawerBody [data-br-wrap]");
  if (!wrap || e.button !== 0 || e.target.closest(".pk-br-pt,.pk-br-label") || wrap.classList.contains("fit")) return;
  const start = { x: e.clientX, y: e.clientY, l: wrap.scrollLeft, t: wrap.scrollTop };
  PACK_BRANCH.dragged = false;
  const move = (ev) => {
    const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) { PACK_BRANCH.dragged = true; wrap.classList.add("drag"); }
    wrap.scrollLeft = start.l - dx; wrap.scrollTop = start.t - dy;
  };
  const up = () => { wrap.classList.remove("drag"); removeEventListener("pointermove", move); removeEventListener("pointerup", up);
    setTimeout(() => { PACK_BRANCH.dragged = false; }, 0); };
  addEventListener("pointermove", move); addEventListener("pointerup", up);
});
