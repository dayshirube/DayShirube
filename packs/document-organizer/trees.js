/* 現在と整理後のツリーを同じ原本のパスで結ぶ。 */
const OrganizerTrees = (() => {
  "use strict";
  const { t: tr, esc } = DSUI;
  const groups = new Map();
  const opened = new Map();
  const categories = { all: "すべて", document: "資料", code: "コード", config: "設定" };

  function branch(name = "", path = "") {
    return {name, path, dirs: new Map(), leaves: [], paths: [], moves: 0, fixed: ""};
  }

  function add(root, path, item, directory = false) {
    const names = path.split("/").filter(Boolean);
    let parent = root;
    if (item.pick) root.paths.push(item.path);
    const folderNames = directory ? names : names.slice(0, -1);
    for (const name of folderNames) {
      if (!parent.dirs.has(name)) parent.dirs.set(name, branch(name, [parent.path, name].filter(Boolean).join("/")));
      parent = parent.dirs.get(name);
      if (item.pick) parent.paths.push(item.path);
      if (item.moved) parent.moves++;
    }
    if (directory) { if (item.fixed) parent.fixed = item.fixed; }
    else parent.leaves.push({...item, name: names.at(-1)});
  }

  function leaf(item, side, state) {
    const checked = state.paths.has(item.path);
    const status = item.fixed ? "固定" : item.conflict ? "行き先が重複" : item.undecided ? "配置を相談"
      : item.moved ? (side === "current" ? "移動元" : item.proposal ? "AI の案" : "移動先") : "";
    const name = `<span class="org-tree-name">${esc(item.name)}</span>`;
    const label = item.pick && side === "current"
      ? `<label><input type="checkbox" data-org-path="${esc(item.path)}" aria-label="${esc(item.path)}" ${checked ? "checked" : ""}>${I.file}${name}</label>`
      : `<span class="org-tree-file">${I.file}${name}</span>`;
    return `<li class="org-leaf ${item.moved ? "moving" : ""} ${checked ? "chosen" : ""}" data-org-origin="${esc(item.path)}"
      title="${esc(item.fixed ? tr(item.fixed) : item.moved ? item.path + " → " + item.to : item.path)}">${label}
      ${status ? `<small class="org-tree-status">${tr(status)}</small>` : ""}
      ${side === "future" && item.proposal ? `<button class="inline-link" data-org-review="${esc(item.proposal)}">${tr("案を見る")}</button>` : ""}</li>`;
  }

  function children(node, side, state, expand) {
    const dirs = [...node.dirs.values()].sort((a,b) => a.name.localeCompare(b.name, "ja"));
    const folders = dirs.map(dir => {
      const key = side + "/" + dir.path;
      groups.set(key, {dir, side, state, expand});
      const count = dir.paths.filter(path => state.paths.has(path)).length;
      const select = side === "current" && dir.paths.length ? `<input class="org-branch-check" type="checkbox" data-org-dirpick="${esc(key)}"
        aria-label="${esc(tr("{0} 配下を選ぶ", {0: dir.path}))}" ${count === dir.paths.length ? "checked" : ""} ${count && count !== dir.paths.length ? "data-mixed" : ""}>` : "";
      if (!dir.dirs.size && !dir.leaves.length) {
        return `<li class="org-tree-protected" title="${esc(tr(dir.fixed || "対象ファイルなし"))}">${I.folder}<span>${esc(dir.name)}/</span><small>${tr(dir.fixed ? "固定" : "対象ファイルなし")}</small></li>`;
      }
      const open = state.query.trim() ? true : (opened.get(key) ?? (expand || count > 0));
      return `<li class="org-branch">${select}<details data-org-dir="${esc(key)}" data-detail-key="${esc("org/" + key)}" ${open ? "open" : ""}><summary>${I.folder}
        <span>${esc(dir.name)}/</span>${dir.moves ? ` <small class="org-folder-count">${tr("{0} 件の移動",{0:dir.moves})}</small>` : ""}</summary>${open ? children(dir, side, state, expand) : ""}</details></li>`;
    }).join("");
    const files = [...node.leaves].sort((a,b) => a.name.localeCompare(b.name, "ja"));
    return `<ul class="org-tree-nodes">${folders}${files.map(f => leaf(f, side, state)).join("")}</ul>`;
  }

  function render(plan, proposals, state, name, picker) {
    groups.clear();
    const byPath = new Map();
    for (const r of proposals) {
      if (r.status === "pending" && ["relocate", "move"].includes(r.kind) && !byPath.has(r.path)) byPath.set(r.path, r);
    }
    const query = state.query.trim().toLocaleLowerCase();
    const match = path => path.toLocaleLowerCase().includes(query);
    const current = branch(), future = branch(), destinations = new Map(), projections = [];
    let changes = 0;
    for (const item of plan.items) {
      const proposal = byPath.get(item.path);
      const consider = !state.paths.size || state.paths.has(item.path);
      const suggested = proposal?.to || item.suggested;
      const to = (consider && suggested) || item.path;
      destinations.set(to, (destinations.get(to) || 0) + 1);
      if ((state.category !== "all" && item.category !== state.category) || !(match(item.path) || match(suggested || ""))) continue;
      const move = {path: item.path, to, pick: true, moved: item.path !== to, undecided: consider && !suggested,
        proposal: consider && proposal ? proposal.id : ""};
      if (move.moved) changes++;
      projections.push(move);
    }
    for (const move of projections) {
      add(current, move.path, move);
      add(future, move.to, {...move, conflict: destinations.get(move.to) > 1});
      if (move.moved && move.path.includes("/")) add(future, move.path.slice(0, move.path.lastIndexOf("/")), {}, true);
    }
    const directories = state.category === "all" ? (plan.directories || []).filter(match) : [];
    for (const path of directories) for (const tree of [current,future]) add(tree, path, {}, true);
    const fixed = plan.fixed.filter(f => (state.category === "all" || f.category === state.category) && match(f.path));
    for (const f of fixed) {
      const item = {path: f.path, fixed: f.reason};
      for (const side of [current, future]) add(side, f.path, item, f.path.endsWith("/"));
    }
    const expand = projections.length + fixed.length + directories.length <= 60;
    const panel = (side, title, tree, caption) => `<section class="org-tree-pane ${side}" aria-label="${tr(title)}">
      <header><h3>${tr(title)}</h3><span>${caption}</span></header>
      <div class="org-tree-scroll"><div class="org-tree-root">${I.folder}<strong>${esc(name)}</strong></div>
      ${projections.length || fixed.length || directories.length ? children(tree, side, state, expand) : DSUI.empty({ body: tr("条件に合うファイルはありません。"), icon: "search" })}</div></section>`;
    const types = Object.entries(categories).map(([id, label]) => [id, tr(label)]);
    return `<div class="org-layout"><div class="org-controls">${picker("category", "ファイルの種類", "file", state.category, types)}
      <input type="search" id="org-tree-query" value="${esc(state.query)}" placeholder="${tr("ファイル名で絞り込む")}" aria-label="${tr("ファイル名で絞り込む")}">
      <button class="btn primary" data-org="ask-layout" ${!state.paths.size || state.asking ? "disabled" : ""}>${state.paths.size ? tr("選んだ {0} 件の構成案を頼む",{0:state.paths.size}) : tr("選んだ範囲の構成案を頼む")}</button></div>
      <p class="org-tree-context">${tr(state.paths.size ? "選んだファイルを動かした場合の配置です。" : "Bridge の配置例です。「現在のフォルダ」で枝やファイルを選ぶと、その範囲だけ試せます。")}</p>
      <div class="org-tree-pair">${panel("current","現在のフォルダ",current,tr("対象 {0} 件",{0:projections.length}))}
      ${panel("future","整理後のフォルダ案",future,tr("移動候補 {0} 件",{0:changes}))}</div>
      ${plan.truncated ? `<p>${tr("調査上限に達しました")}</p>` : ""}${plan.unreadable ? `<p>${tr("読み取り対象外 {0} 件",{0:plan.unreadable})}</p>` : ""}</div>`;
  }

  function hydrate(root = document) {
    root.querySelectorAll(".org-branch-check[data-mixed]").forEach(el => { el.indeterminate = true; });
  }
  function pairLeaf(event) {
    const from = event.target.closest?.(".org-leaf");
    if (!from || from.contains(event.relatedTarget)) return;
    const pair = from.closest(".org-tree-pair");
    const active = event.type === "pointerover" || event.type === "focusin";
    for (const leaf of pair.querySelectorAll("[data-org-origin=" + CSS.escape(from.dataset.orgOrigin) + "]")) {
      leaf.classList.toggle("org-paired", active);
    }
  }
  for (const name of ["pointerover", "pointerout", "focusin", "focusout"]) document.addEventListener(name, pairLeaf);
  document.addEventListener("toggle", e => {
    const el = e.target;
    if (!el.isConnected || !el.matches?.("details[data-org-dir]")) return;
    const key = el.dataset.orgDir, group = groups.get(key);
    if (!group) return;
    if (!group.state.query.trim()) opened.set(key, el.open);
    if (el.open && !el.querySelector(":scope > ul")) {
      el.insertAdjacentHTML("beforeend", children(group.dir, group.side, group.state, group.expand));
      hydrate(el);
    }
  }, true);
  return {render, hydrate, pathsFor: key => groups.get(key)?.dir.paths || [], reset: () => opened.clear()};
})();
