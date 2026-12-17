/* DayShirube — パックの系譜（説明の画面の「版の履歴」「派生」。tools/pack_lineage.py・docs/packs.md）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * - 版の履歴: パックの CHANGELOG.md（置き場のパックは catalog.json の history）。版ごとに、その版から生まれた派生も添える。
 * - 派生: 手元の派生（自分で作った・受け取った）と、置き場に出ている派生を、元 → 派生 → 派生の派生の木で見せる。
 * - 公開範囲（sharing）: open ＝ 改造して公開してよい／personal ＝ 自分用の改造まで。自分のパックは派生のタブで変えられる。 */
"use strict";

const PACK_LINEAGE = { open: null, tab: "doc", view: "tree", q: "", filter: "all", fit: false };
const PACK_LINEAGE_DEPTH = 4;
const PACK_KIND_LABEL = { skin: "着せ替え", customization: "値の派生", feature: "パック" };

// 元（base）と派生の based_on が同じ元を指しているか。official は本体の標準、catalog は置き場の URL、local は手元
function packLineageFrom(b, base, baseKind) {
  if (!b || !base || b.id !== base.id) return false;
  const baseCatalog = baseKind === "catalog" ? base.catalog_url : base.source_catalog;
  if (b.source === "official") return !!base.official;
  if (b.catalog) return !base.official && b.catalog === baseCatalog;
  return b.source === "local" && !base.official && !baseCatalog && baseKind !== "catalog";
}

// この元から生まれた派生（手元を先に。置き場の同じものが手元にあれば手元の方だけ）
function packLineageChildren(base, baseKind, depth = 0, seen = new Set()) {
  if (depth >= PACK_LINEAGE_DEPTH) return [];
  const key = `${baseKind}:${base.id}:${base.catalog_url || base.source_catalog || ""}`;
  if (seen.has(key)) return [];
  seen = new Set(seen).add(key);
  const local = (D.packs || []).filter((x) => x.based_on && !(baseKind !== "catalog" && x.id === base.id)
    && packLineageFrom(x.based_on, base, baseKind)).map((item) => ({ item, kind: "pack" }));
  const catalog = (PACK_CAT.data?.packs || []).filter((x) => x.based_on && packLineageFrom(x.based_on, base, baseKind)
    && !local.some((l) => l.item.id === x.id && x.installed)).map((item) => ({ item, kind: "catalog" }));
  // アイコンを持たない派生は、元のアイコンで見せる（同じ系譜だと分かるように）
  return [...local, ...catalog].map((n) => {
    const icon = n.item.icon || base.icon, iconId = n.item.icon ? n.item.id : base.iconId || base.id;
    return { ...n, icon, iconId, children: packLineageChildren({ ...n.item, icon, iconId }, n.kind, depth + 1, seen) };
  });
}

const packLineageCount = (nodes) => nodes.reduce((n, x) => n + 1 + packLineageCount(x.children), 0);

// 元をたどる（直接の元から順に。最大4段）
function packLineageAncestors(p, kind) {
  const out = [];
  let cur = p, curKind = kind;
  while (cur?.based_on && out.length < PACK_LINEAGE_DEPTH) {
    const b = cur.based_on;
    const local = (D.packs || []).find((x) => x.id === b.id && (b.source === "official" ? x.official
      : b.catalog ? x.source_catalog === b.catalog : !x.official && !x.source_catalog));
    const cat = !local && b.catalog ? (PACK_CAT.data?.packs || []).find((x) => x.id === b.id && x.catalog_url === b.catalog) : null;
    const parent = local || cat;
    out.push({ item: parent || { id: b.id, name: b.name || b.id, missing: true }, kind: local ? "pack" : cat ? "catalog" : "",
      version: curKind === "catalog" ? b.version : (b.mode === "code" ? b.version : b.version || b.current) });
    if (!parent) break;
    cur = parent; curKind = local ? "pack" : "catalog";
  }
  return out;
}

function packSharingBadge(p) {
  const open = p.sharing === "open";
  return `<span class="pk-sharing ${open ? "open" : ""}" title="${esc(tr(open
    ? "このパックをもとにした派生を作って、ほかの人に配れます" : "このパックをもとにした派生は自分で使えます。作者の希望で配れません"))}">
    ${open ? I.globe : I.shield}${esc(tr(open ? "改造して公開できます" : "自分用の改造まで"))}</span>`;
}

// 派生の右の操作（置き場: 追加・更新・追加済み／手元: 利用中・オフ）
function packLineageAction(n) {
  const p = n.item;
  let action = "";
  if (n.kind === "catalog") {
    action = p.update ? `<button type="button" class="pk-action primary" data-pkcat-update="${esc(p.id)}">${tr("更新（{0} → {1}）", { 0: esc(p.installed_version || "?"), 1: esc(p.version) })}</button>`
      : p.installed ? `<span class="pk-status on">${tr("追加済み")}</span>`
      : p.id_in_use ? `<span class="pk-status">${tr("同じ ID のパックがあります")}</span>`
      : `<button type="button" class="pk-action" data-pkcat-add="${esc(p.id)}" ${SERVED ? "" : "disabled"}>${tr("追加")}</button>`;
  } else {
    action = `<span class="pk-status ${p.enabled ? "on" : ""}">${tr(p.enabled ? "利用中" : "オフ")}</span>`;
  }
  return action;
}

// 派生の木の1件。押すとその派生の説明が開く（features/packs.js の [data-pk-doc]）
function packLineageNode(n) {
  const p = n.item;
  const catalog = n.kind === "catalog" ? ` data-pk-catalog="${esc(p.catalog_url || "")}"` : "";
  const mine = n.kind === "pack" && !p.official && !p.source_catalog;
  const kindLabel = p.based_on?.mode === "code" ? "コード派生" : p.based_on?.mode === "remix" ? "改造版" : PACK_KIND_LABEL[p.kind] || "派生";
  const from = p.based_on?.version ? tr("元の v{0} から", { 0: esc(p.based_on.version) }) : "";
  const action = packLineageAction(n);
  const tags = [`<span class="pk-tree-kind">${esc(tr(kindLabel))}</span>`,
    mine ? `<span class="pk-tree-kind mine">${tr("自分の派生")}</span>` : "",
    p.sharing === "open" ? `<span class="pk-tree-kind open">${tr("公開OK")}</span>` : ""].join("");
  return `<li class="pk-tree-node">
    <div class="pk-tree-row" data-pk-doc="${esc(p.id)}" data-pk-kind="${n.kind}"${catalog}>
      ${packIcon(n.iconId, n.icon)}
      <div class="pk-tree-main">
        <div class="pk-tree-title"><button type="button" class="pk-title" data-pk-doc-open>${esc(packDisplayName(p))}</button>
          ${p.version ? `<span class="pk-tree-ver">v${esc(p.version)}</span>` : ""}${tags}</div>
        ${mine ? "" : packDeveloper(p, n.kind)}
        ${packDisplayDescription(p) ? `<p class="pk-tree-desc">${esc(packDisplayDescription(p))}</p>` : ""}
        ${from ? `<p class="pk-tree-from">${from}</p>` : ""}
      </div>
      <div class="pk-tree-act">${action}</div>
    </div>
    ${n.children.length ? `<ul class="pk-tree">${n.children.map(packLineageNode).join("")}</ul>` : ""}
  </li>`;
}

// 派生を作る入口（入っている公式・手元のパックだけ。中身は既存の操作: 着せ替え・値の派生・コード派生）
function packLineageCreate(p, kind) {
  if (kind !== "pack" || !SERVED || p.error) return "";
  const buttons = (p.kind === "skin" && p.theme ? `<button type="button" class="pk-action" data-look-fork="${esc(p.id)}">${I.plus}${tr("これをもとに作る")}</button>` : "")
    + (typeof packCustomizeActions === "function" && p.customize ? packCustomizeActions(p) : "")
    + packRemixAction(p)
    + (typeof packCodeForkActions === "function" && p.forkable ? packCodeForkActions(p) : "");
  return buttons ? `<div class="pk-lineage-create"><p class="sub">${esc(tr(p.sharing === "open"
    ? "このパックをもとに自分用に作れます。改造版・値の派生・着せ替えは、ほかの人にも配れます。"
    : "このパックをもとに自分用に作れます。作者の希望で、派生は配れません。"))}</p>
    <div class="pk-card-foot">${buttons}</div></div>` : "";
}

// 自分で作ったパックの公開範囲（ワークスペースの packs/<id>/pack.yaml の sharing）
function packSharingControl(p, kind) {
  if (kind !== "pack" || p.official || p.source_catalog || p.source || p.based_on?.mode === "code" || packRemixPrivate(p) || !SERVED) return "";
  return `<label class="pk-sharing-edit">${tr("このパックをもとにした派生の公開")}
    <select class="ds-input" data-pk-sharing="${esc(p.id)}">
      <option value="open" ${p.sharing === "open" ? "selected" : ""}>${tr("改造して公開してよい")}</option>
      <option value="personal" ${p.sharing !== "open" ? "selected" : ""}>${tr("自分用の改造まで（公開は不可）")}</option>
    </select></label>`;
}

function packLineageDerivedPanel(p, kind, nodes) {
  const ancestors = packLineageAncestors(p, kind);
  const chain = ancestors.length ? `<div class="pk-lineage-chain">
    <h3>${tr("元のパック")}</h3>
    <ol class="pk-chain">${ancestors.slice().reverse().map((a) => `<li${a.item.missing ? "" : ` data-pk-doc="${esc(a.item.id)}" data-pk-kind="${a.kind}"${a.kind === "catalog" ? ` data-pk-catalog="${esc(a.item.catalog_url || "")}"` : ""}`}>
      ${packIcon(a.item.id, a.item.icon)}<span>${a.item.missing ? esc(a.item.name) : `<button type="button" class="pk-title" data-pk-doc-open>${esc(packDisplayName(a.item))}</button>`}
      ${a.version ? `<span class="pk-tree-ver">v${esc(a.version)}</span>` : ""}${a.item.missing ? `<span class="sub">${tr("手元にありません")}</span>` : ""}</span></li>`).join("")}
      <li class="is-self">${packIcon(p.id, p.icon)}<span><strong>${esc(packDisplayName(p))}</strong>${p.version ? `<span class="pk-tree-ver">v${esc(p.version)}</span>` : ""}</span></li>
    </ol></div>` : "";
  const loading = !PACK_CAT.loaded && SERVED ? `<p class="sub" role="status">${tr("置き場の派生を読み込み中…")}</p>` : "";
  const list = nodes.length ? `<ul class="pk-tree pk-tree-root">${nodes.map(packLineageNode).join("")}</ul>`
    : `<div class="pk-lineage-empty"><p>${tr("まだ派生はありません。")}</p></div>`;
  const tree = PACK_LINEAGE.view !== "list" && typeof packBranches === "function";   // 枝（pack-branches.js）か一覧
  const views = nodes.length ? `<div class="seg pk-br-view" role="group" aria-label="${esc(tr("表示"))}">
    ${[["tree", "枝"], ["list", "一覧"]].map(([v, label]) => `<button type="button" data-br-view="${v}" class="${(tree ? "tree" : "list") === v ? "on" : ""}"
      aria-pressed="${(tree ? "tree" : "list") === v}">${esc(tr(label))}</button>`).join("")}</div>` : "";
  return `${chain}
    <div class="pk-lineage-children"><div class="pk-lineage-head"><h3>${tr("このパックから生まれた派生")}</h3>${views}</div>${loading}
      ${tree ? packBranches(p, kind, nodes) : list}</div>
    ${packLineageCreate(p, kind)}${packSharingControl(p, kind)}`;
}

function packLineageHistoryPanel(p, kind, nodes) {
  const hist = p.history || [];
  const using = kind === "catalog" ? p.installed_version : p.version;
  const born = (v) => nodes.filter((n) => n.item.based_on?.version === v);
  const base = p.based_on;
  const origin = base ? `<li class="pk-hist-item is-origin"><span class="pk-hist-dot" aria-hidden="true"></span>
    <div class="pk-hist-head"><strong>${esc(tr("「{0}」v{1} をもとに作成", { 0: base.name || base.id, 1: base.version || base.current || "?" }))}</strong></div></li>` : "";
  if (!hist.length) {
    return `<div class="pk-lineage-empty"><p>${tr("版の履歴はまだありません。")}</p>
      ${kind === "pack" && !p.official && !p.source_catalog ? `<p class="sub">${tr("パックの CHANGELOG.md に「## 版 — 日付」と変わったことを書くと、ここに出ます。")}</p>` : ""}</div>
      ${origin ? `<ol class="pk-hist">${origin}</ol>` : ""}`;
  }
  return `<ol class="pk-hist">${hist.map((h, i) => {
    const kids = born(h.version);
    const tags = (i === 0 ? `<span class="pk-hist-tag latest">${tr("最新")}</span>` : "")
      + (using && h.version === using ? `<span class="pk-hist-tag using">${tr("使っている版")}</span>` : "");
    return `<li class="pk-hist-item${i === 0 ? " is-latest" : ""}"><span class="pk-hist-dot" aria-hidden="true"></span>
      <div class="pk-hist-head"><strong>v${esc(h.version)}</strong>${h.date ? `<time datetime="${esc(h.date)}">${esc(h.date)}</time>` : ""}${tags}</div>
      ${h.notes?.length ? `<ul class="pk-hist-notes">${h.notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      ${kids.length ? `<div class="pk-hist-born"><span>${tr("この版から生まれた派生")}</span>${kids.map((n) => `<button type="button" class="pk-hist-chip"
        data-pk-lineage-open="${esc(n.item.id)}" data-pk-lineage-kind="${n.kind}" data-pk-lineage-catalog="${esc(n.item.catalog_url || "")}">
        ${esc(packDisplayName(n.item))}${n.item.author ? ` · ${esc(n.item.author)}` : ""}</button>`).join("")}</div>` : ""}
    </li>`;
  }).join("")}${origin}</ol>`;
}

// 説明の画面（features/packs.js の openPackDoc）に足す、タブと「版の履歴」「派生」の中身
function packLineageParts(p, kind) {
  if (kind === "ext") return null;
  const nodes = packLineageChildren(p, kind);
  const count = packLineageCount(nodes);
  const tab = (id, label, n) => `<button type="button" role="tab" id="pk-tab-${id}" aria-controls="pk-panel-${id}"
    data-pk-tab="${id}" class="${PACK_LINEAGE.tab === id ? "on" : ""}" aria-selected="${PACK_LINEAGE.tab === id}">${esc(tr(label))}${n ? `<span class="pk-tab-n">${n}</span>` : ""}</button>`;
  const panel = (id, html) => `<div class="pk-lineage-panel" role="tabpanel" id="pk-panel-${id}" aria-labelledby="pk-tab-${id}" data-pk-panel="${id}" ${PACK_LINEAGE.tab === id ? "" : "hidden"}>${html}</div>`;
  return {
    badge: packSharingBadge(p),
    bar: `<div class="seg pk-lineage-tabs" role="tablist" aria-label="${esc(tr("パックの説明"))}">
      ${tab("doc", "説明")}${tab("history", "版の履歴", (p.history || []).length)}${tab("derived", "派生", count)}</div>`,
    docAttrs: `role="tabpanel" id="pk-panel-doc" aria-labelledby="pk-tab-doc" data-pk-panel="doc" ${PACK_LINEAGE.tab === "doc" ? "" : "hidden"}`,
    panels: panel("history", packLineageHistoryPanel(p, kind, nodes)) + panel("derived", packLineageDerivedPanel(p, kind, nodes)),
  };
}

function packLineageStart(p, kind, catalogUrl) {
  PACK_LINEAGE.open = { id: p.id, kind, catalog: catalogUrl || "" };
  PACK_LINEAGE.tab = "doc";
  if (kind !== "ext" && !PACK_CAT.loaded && !PACK_CAT.pending && typeof packCatalogLoad === "function") packCatalogLoad(false);
}

// 置き場を読み終えたら、開いている説明の「版の履歴」「派生」を描き直す（pack-catalog.js から呼ぶ）
function packLineageRefresh() {
  const o = PACK_LINEAGE.open, body = $("#drawerBody");
  if (!o || !body?.querySelector(".pk-lineage-tabs")) return;
  const p = packDocItem(o.kind, o.id, o.catalog); if (!p) return;
  const parts = packLineageParts(p, o.kind);
  const tmp = document.createElement("div"); tmp.innerHTML = parts.bar + parts.panels;
  for (const el of [...tmp.children]) {
    const cur = el.matches(".pk-lineage-tabs") ? body.querySelector(".pk-lineage-tabs") : body.querySelector(`[data-pk-panel="${el.dataset.pkPanel}"]`);
    cur?.replaceWith(el);
  }
  if (typeof packBranchesAfter === "function") packBranchesAfter(body);
}

function packLineageSelect(id) {
  PACK_LINEAGE.tab = id;
  const body = $("#drawerBody");
  body.querySelectorAll("[data-pk-tab]").forEach((b) => { const on = b.dataset.pkTab === id; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); });
  body.querySelectorAll("[data-pk-panel]").forEach((x) => { x.hidden = x.dataset.pkPanel !== id; });
  if (id === "derived" && typeof packBranchesAfter === "function") packBranchesAfter(body);
}

document.addEventListener("click", (e) => {
  const tab = e.target.closest?.("#drawerBody [data-pk-tab]");
  if (tab) { packLineageSelect(tab.dataset.pkTab); return; }
  const view = e.target.closest?.("#drawerBody [data-br-view]");
  if (view) { PACK_LINEAGE.view = view.dataset.brView; packLineageRefresh(); return; }
  const chip = e.target.closest?.("#drawerBody [data-pk-lineage-open]"); if (!chip) return;
  const card = document.createElement("div");
  card.dataset.pkDoc = chip.dataset.pkLineageOpen; card.dataset.pkKind = chip.dataset.pkLineageKind;
  if (chip.dataset.pkLineageCatalog) card.dataset.pkCatalog = chip.dataset.pkLineageCatalog;
  openPackDoc(card, null, chip);
});

document.addEventListener("keydown", (e) => {
  const tab = e.target.closest?.("#drawerBody [data-pk-tab]");
  if (!tab || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const tabs = [...tab.parentElement.querySelectorAll("[data-pk-tab]")];
  const next = tabs[(tabs.indexOf(tab) + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
  packLineageSelect(next.dataset.pkTab); next.focus(); e.preventDefault();
});

document.addEventListener("change", async (e) => {
  const sel = e.target.closest?.("[data-pk-sharing]"); if (!sel) return;
  sel.disabled = true;
  try {
    const res = await api("/api/pack-sharing", { id: sel.dataset.pkSharing, sharing: sel.value });
    D.packs = res.packs;
    toast(tr(sel.value === "open" ? "派生の公開を許可しました" : "派生は自分用の改造までにしました"));
    const p = (D.packs || []).find((x) => x.id === sel.dataset.pkSharing && !x.official);
    const badge = $("#drawerBody .pk-sharing"); if (p && badge) badge.outerHTML = packSharingBadge(p);
    packLineageRefresh();
    render(false);
  } catch (ex) {
    toast(tr("保存できませんでした: {error}", { error: ex.message }), "err");
  } finally { sel.disabled = false; }
});
