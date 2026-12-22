/* 資料の自動整理パック。AI は提案を登録し、原本への反映はこの画面から一件ずつ行う。 */
(() => {
  "use strict";
  const { t: tr, esc } = DSUI;   // 訳・エスケープ・知らせ・確かめる・空のとき・タブは部品（DSUI。docs/packs.md の「部品（pack-ui）」）
  const page = "document-organizer", endpoint = "/api/document-organizer";
  const flags = { place: "置き場所", name: "名前の見直し", age: "更新から日数が経過", marked: "本文に要確認の記載" };
  const kinds = { move: "移動・改名", update: "本文の更新", note: "改訂メモ", keep: "現行のまま", relocate: "構成の変更", editorial: "資料の改善" };
  const statuses = { pending: "確認待ち", applied: "適用済み", dismissed: "見送り", undone: "元に戻した", applying: "適用を再開", undoing: "復元を再開" };
  const tabs = { layout: "フォルダの整理", scan: "資料の改善", pending: "確認待ち", history: "履歴" };
  const layout = { paths: new Set(), category: "all", query: "", asking: false };
  const state = { folders: null, root: sessionStorage.getItem("organizer-folder") || "", days: 90, offset: 0,
    tab: sessionStorage.getItem("organizer-tab") === "scan" ? "scan" : "layout", focus: "all",
    board: null, selected: "", error: "", refusal: "", busy: false, again: false, seq: 0,
    impacts: {} };   // proposal id → the latest check of its references, kept when the list is read again (the server checks once more when applying)
  const root = () => state.folders?.find(f => f.id === state.root);
  function repaint() {
    if (route() !== page) return;
    const pickerId = document.activeElement?.closest(".org [data-chat-pick]")?.id;
    render(false);
    if (pickerId && document.activeElement === document.body) document.getElementById(pickerId)?.focus({preventScroll:true});
  }
  const pending = r => ["pending", "applying", "undoing"].includes(r.status);
  const recordsOnly = r => r.kind === "note" || r.kind === "keep" || (r.kind === "editorial" && r.mode !== "edit");
  const kindLabel = r => tr(r.kind === "editorial" ? OrganizerEditorial.labels[r.focus] : kinds[r.kind]);
  const moves = r => r.kind === "move" || r.kind === "relocate";
  const statusLabel = r => tr(r.status === "applied" && recordsOnly(r) ? "記録済み" : statuses[r.status]);
  function sourceLink(path, title) {
    const ext = /\.[^./]+$/.exec(path)?.[0].toLowerCase();
    if (state.board?.viewable_types && !state.board.viewable_types.includes(ext)) return `<code>${esc(title)}</code>`;
    const file = esc(root().path + "/" + path);
    if (/\.xlsx$/i.test(path)) {
      return chatAppOk()
        ? `<button class="inline-link org-doc" data-open-app="${file}" title="${tr("アプリで開く")}">${esc(title)} ↗</button>`
        : `<span>${esc(title)}</span>`;
    }
    return `<button class="inline-link org-doc" data-doc="${file}">${esc(title)}</button>`;
  }
  const empty = message => DSUI.empty({ body: tr(message) });
  const loading = message => `<p class="org-empty" role="status">${tr(message)}</p>`;
  const btn = (action, label, primary = false, disabled = false) => `<button type="button" class="btn sm${primary ? " primary" : ""}" data-org="${action}" ${disabled ? "disabled" : ""}>${tr(label)}</button>`;

  function picker(key, caption, icon, value, choices) {
    const cap = tr(caption), selected = choices.find(([id]) => id === value);
    return pickHtml({id: "org-" + key, cls: "org-pick org-pick-" + key, down: true, cap, icon,
      label: selected?.[1] || "—", title: selected?.[2] || cap, disabled: !choices.length,
      groups: [{h: cap, items: choices.map(([id, name, note]) => ({
        attrs: `data-org-pick="${key}" data-v="${esc(id)}"`, name, note, on: id === value,
      }))}]});
  }

  // silent: 表示を消さずに裏で読み直す（画面に戻ったとき。再読み込みのボタンの代わり）
  async function load(reloadFolders = false, silent = false) {
    const seq = ++state.seq;
    state.error = "";
    if (!silent) { state.busy = true; if (reloadFolders) state.folders = null; repaint(); }
    else if (reloadFolders) { const { folders } = await api(endpoint).catch(() => ({})); if (folders && seq === state.seq) state.folders = folders; }
    try {
      if (!state.folders) {
        const { folders } = await api(endpoint);
        if (seq !== state.seq) return;
        state.folders = folders;
        if (!root()) {
          state.root = folders[0]?.id || "";
          layout.paths.clear();
          layout.query = ""; OrganizerTrees.reset();
        }
      }
      if (root()) {
        const q = new URLSearchParams({ root: state.root, days: state.days, offset: state.offset, documents: "all" });
        if (state.tab === "layout") q.set("view", "layout");
        const data = await api(endpoint + "?" + q);
        if (seq !== state.seq) return;
        state.board = data;
        if (data.layout) {
          const present = new Set(data.layout.items.map(item => item.path));
          layout.paths = new Set([...layout.paths].filter(path => present.has(path)));
        }
        const listed = data.listed ?? data.candidates;
        if (state.offset && state.offset >= listed) {
          state.offset = Math.max(0, Math.floor((listed - 1) / 60) * 60);
          return load();
        }
      } else state.board = null;
    } catch (e) {
      if (seq === state.seq) { state.board = null; state.error = e.message; }
    } finally {
      if (seq === state.seq) {
        state.busy = false; repaint();
        if (state.again) { state.again = false; refreshQuietly(); }
      }
    }
  }

  function candidateList(data) {
    return OrganizerEditorial.list(data, state.focus, {link: sourceLink, flags, btn, picker});
  }

  function evidence(row) {
    if (!row.sources?.length) return "";
    return `<section class="org-evidence"><h4>${tr("照合した出典")}</h4><ul>${row.sources.map(s => {
      const link = s.path ? sourceLink(s.path, s.title)
        : `<a class="inline-link" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>`;
      return `<li>${link}<small>${tr("確認日")} ${esc(s.checked)}</small></li>`;
    }).join("")}</ul></section>`;
  }

  function layoutList(plan) {
    if (!plan) return loading("サーバーの更新待ちです。実行中のチャットが終わったら画面を再読み込みしてください。");
    return OrganizerTrees.render(plan, state.board.rows, layout, root().name, picker);
  }

  function redrawTree(target) {
    const paneScroll = [...document.querySelectorAll(".org-tree-scroll")].map(el => el.scrollTop);
    const position = target.id === "org-tree-query" ? target.selectionStart : null;
    const selector = target.id ? "#" + target.id : target.hasAttribute("data-org-path")
      ? "[data-org-path=" + CSS.escape(target.dataset.orgPath) + "]"
      : "[data-org-dirpick=" + CSS.escape(target.dataset.orgDirpick) + "]";
    repaint();
    const next = document.querySelector(selector);
    next?.focus({preventScroll: true});
    if (next && position !== null) next.setSelectionRange(position, position);
    document.querySelectorAll(".org-tree-scroll").forEach((el, i) => { el.scrollTop = paneScroll[i] || 0; });
  }

  function impactList(row) {
    if (row.kind !== "relocate") return "";
    const latest = state.impacts[row.id], found = latest ?? row.impacts ?? [];
    const location = i => {
      const label = i.path + (i.line ? ":" + i.line : "");
      return !i.path.startsWith("workspace/") && !i.path.split("/").some(part => part.startsWith("."))
        ? sourceLink(i.path, label) : `<code>${esc(label)}</code>`;
    };
    return `<section class="org-evidence"><h4>${tr(latest ? "最新の参照確認" : "提案時の参照確認")}</h4>
      ${found.length ? `<ul>${found.map(i => `<li>${location(i)} · ${esc(tr(i.reason))}</li>`).join("")}</ul>
      <p>${tr("参照元を整えてから再確認してください。")}</p>` : `<p>${tr("調査範囲で移動に影響する参照は見つかりませんでした。")}</p>`}
      ${row.status === "pending" ? btn("impact", "参照を再確認") : ""}</section>`;
  }

  function changes(row) {
    if (row.kind === "editorial") return OrganizerEditorial.detail(row);
    if (row.kind === "keep") return "";
    const move = moves(row);
    return `<div class="org-diff"><div><h4>${tr(move ? "現在のパス" : row.kind === "note" ? "見直す箇所" : "変更前")}</h4><pre>${esc(move ? row.path : row.before)}</pre></div>
      <div><h4>${tr(move ? "移動・改名後" : row.kind === "note" ? "改訂案" : "変更後")}</h4><pre>${esc(move ? row.to : row.after)}</pre></div></div>`;
  }

  function review(data) {
    const rows = data.rows.filter(r => pending(r) === (state.tab === "pending"));
    if (!rows.length) return empty(state.tab === "pending" ? "AI が登録した提案がここに届きます。" : "適用した提案と見送った提案がここに残ります。");
    const row = rows.find(r => r.id === state.selected) || rows[0];
    const original = moves(row) && row.status === "applied" ? row.to : row.path;
    const actions = [];
    if (row.status === "pending") actions.push(btn("dismiss", "見送る"));
    const blocked = row.status === "pending" && (state.impacts[row.id] ?? row.impacts)?.length > 0;
    if (["pending", "applying"].includes(row.status)) {
      const diagram = row.kind === "editorial" && row.mode === "edit" && /^\s*\x60{3}mermaid\s*$/im.test(row.after);
      const apply = btn("apply", recordsOnly(row) ? "確認結果を記録" : "この案を適用", true, blocked || diagram);
      actions.push(diagram ? apply.replace("data-org=", "data-await-diagram data-org=") : apply);
    }
    if (["applied", "undoing"].includes(row.status)) actions.push(btn("undo", "この操作を元に戻す"));
    return `<div class="org-review"><div class="org-choices" aria-label="${tr("提案の一覧")}">${rows.map(r => `<button class="org-choice" data-org-id="${esc(r.id)}" aria-pressed="${r.id === row.id}">
      <small>${kindLabel(r)} · ${statusLabel(r)}</small><strong>${esc(r.headline || r.title)}</strong><code>${esc(r.path)}</code></button>`).join("")}</div>
      <article class="org-detail" data-org-detail="${esc(row.id)}"><div class="org-meta"><span class="org-tag">${kindLabel(row)}</span><span>${row.mode === "question" ? tr("要確認") + " · " : ""}${statusLabel(row)} · ${esc(row.at.slice(0, 10))}</span></div>
      <h3>${esc(row.headline || row.title)}</h3>${sourceLink(original, row.kind === "editorial" ? row.title : original)}
      <p class="org-reason">${esc(row.reason)}</p>${changes(row)}${evidence(row)}${impactList(row)}
      ${actions.length ? `<div class="org-actions">${EDIT ? actions.join("") : `<small>${tr("右上のペンで編集モードにすると、提案を適用できます。")}</small>`}</div>` : ""}</article></div>`;
  }

  function view() {
    const data = state.board, workspace = root();
    const nums = data ? { scan: data.listed ?? data.candidates, pending: data.rows.filter(pending).length, history: data.rows.filter(r => !pending(r)).length } : {};
    const folders = (state.folders || []).map(f => [f.id, f.inside_docs ? tr(f.name) : f.name, cwdShort(f.path)]);
    // 上の段は本体の画面と同じ形（左に切り替え・右に対象の選択）。本文は白いパネルに入れる
    const seg = `<div class="seg org-seg" role="tablist" aria-label="${esc(tr("資料の自動整理"))}">${Object.entries(tabs).map(([value, label]) => {
      const n = value === "layout" ? null : nums[value];
      return `<button type="button" role="tab" data-org-tab="${value}" class="${value === state.tab ? "on" : ""}" aria-selected="${value === state.tab}">${tr(label)}${n === null ? "" : `<span class="org-seg-n">${n ?? "–"}</span>`}</button>`;
    }).join("")}</div>`;
    return `<section class="org">
      <div class="page-head org-head">${seg}<div class="head-tools org-controls">${picker("folder", "対象フォルダ", "folder", state.root, folders)}
      ${state.tab === "scan" ? picker("days", "古い資料の目安", "clock", String(state.days),
        [30, 90, 180, 365].map(n => [String(n), tr("{0} 日", {0:n})])) : ""}
      ${workspace && state.tab === "scan" ? `<button class="btn primary" data-org="ask" ${!data || state.busy || !data.total ? "disabled" : ""}>${I.spark}${tr("まとめて診断を頼む")}</button>` : ""}</div></div>
      <div class="panel org-panel">
      ${[state.refusal, state.error].filter(Boolean).map(text => `<p role="alert" class="org-error">${esc(text)}</p>`).join("")}
      ${state.busy ? DSUI.loading("rows", tr("資料を確認しています…")) : !workspace ? empty("ワークスペースに data/docs を作るか、作業フォルダを登録してください。")
        : data ? (state.tab === "layout" ? layoutList(data.layout) : state.tab === "scan" ? candidateList(data) : review(data)) : ""}</div></section>`;
  }

  async function ask(item) {
    const folder = root();
    const scope = item ? `この1件を対象にする。相対パスは ${JSON.stringify(item.path)}。`
      : `scan ${folder.id} --all で、まだ調べていないものを優先して最大5件選ぶ。`;
    const focus = state.focus === "all" ? "重複・冗長、事実関係、内部矛盾、論理構成、図の追加や改善"
      : OrganizerEditorial.labels[state.focus];
    const text = `「資料の自動整理」の organize-documents スキルで資料本文を診断する。ワークスペースで python3 tools/tasks.py organize-docs guide を読み、「資料の改善」の手順を使う。対象フォルダ ID は ${folder.id}、見直しの目安は ${state.days} 日。${scope}\n診断する観点は ${focus}。本文全体と必要な出典を確かめ、読者が困る理由、正確な原文と具体的な改善案を kind=editorial で一件ずつ propose に登録する。矛盾は両方の記述を示す。事実の訂正には一次資料を付け、確かめられないことは question とする。図が役立つ場合は実際に表示できる Mermaid 図を改善案に含める。適切な箇所には指摘を作らない。原本の編集・移動は行わず、結果を画面の「資料の改善」から見られるようにする。`;
    await DSUI.chat(text, { title: tr("資料の自動整理") + " · " + (item?.title || folder.name) });
  }

  async function decide(action, id) {
    const row = state.board?.rows.find(r => r.id === id), key = state.root;
    if (!row || !EDIT) return;
    const prompts = { apply: recordsOnly(row) ? "この確認結果を履歴に記録しますか？" : "この提案を適用しますか？", dismiss: "この提案を見送りますか？", undo: "この操作を元に戻しますか？" };
    const buttons = { apply: recordsOnly(row) ? "記録する" : "適用する", dismiss: "見送る", undo: "元に戻す" };
    const path = moves(row) ? (action === "undo" ? row.to + " → " + row.path : row.path + " → " + row.to) : row.path;
    if (!await DSUI.confirm(tr(prompts[action]), { body: root().name + "\n" + path, ok: tr(buttons[action]), danger: action !== "dismiss" })) return;
    try {
      await api(endpoint, { root: key, id, action, confirmed: true, review_token: row.review_token });
      DSUI.toast(tr({ apply: recordsOnly(row) ? "確認結果を記録しました" : "提案を適用しました", dismiss: "提案を見送りました", undo: "元に戻しました" }[action]));
      if (key === state.root) await load();
    } catch (e) {
      if (key === state.root) { state.refusal = e.message; repaint(); }
    }
  }

  async function askLayout() {
    const folder = root();
    if (layout.asking || !layout.paths.size || !folder) return;
    layout.asking = true;
    repaint();
    try {
      const { selection } = await api(endpoint, {action: "select-layout", root: folder.id, paths: [...layout.paths]});
      const text = `organize-documents の「リポジトリ構成」の手順に従う。ワークスペースで python3 tools/tasks.py organize-docs selection ${folder.id} ${selection} を実行すると、本人が選んだファイルと版が読める。選択範囲で Bridge 標準・固定パス・コードと設定の参照を照合し、妥当な移動だけを kind=relocate、selection=${selection} として一件ずつ propose に登録する。手順は organize-docs guide で読める。原本を編集・移動せず、「確認待ち」を案内する。`;
      await DSUI.chat(text, { title: tr("リポジトリ構成") + " · " + folder.name });
    } catch (e) {
      if (folder.id === state.root) state.refusal = e.message;
    } finally { layout.asking = false; repaint(); }
  }

  async function refreshImpact(id) {
    const key = state.root;
    try {
      const result = await api(endpoint + "?" + new URLSearchParams({root: key, impact: id}));
      if (key === state.root) { state.impacts[id] = result.impacts; repaint(); }
    } catch (e) { if (key === state.root) { state.refusal = e.message; repaint(); } }
  }

  document.addEventListener("change", e => {
    if (e.target.matches(".org [data-org-path], .org [data-org-dirpick]")) {
      const paths = e.target.dataset.orgDirpick ? OrganizerTrees.pathsFor(e.target.dataset.orgDirpick) : [e.target.dataset.orgPath];
      for (const path of paths) { if (e.target.checked) layout.paths.add(path); else layout.paths.delete(path); }
      redrawTree(e.target);
    }
  });

  function choose(option) {
    const key = option.dataset.orgPick, value = option.dataset.v;
    const trigger = option.closest(".chat-pick").querySelector("[data-chat-pick]");
    chatPickClose();
    trigger.focus({preventScroll:true});
    if (option.getAttribute("aria-selected") === "true") return;
    if (key === "category") { layout.category = value; redrawTree(trigger); return; }
    if (key === "focus") { state.focus = value; repaint(); return; }
    if (key === "folder") {
      state.root = value;
      sessionStorage.setItem("organizer-folder", state.root);
      layout.paths.clear(); layout.category = "all"; layout.query = ""; OrganizerTrees.reset();
    } else if (key === "days") state.days = Number(value);
    else return;
    state.offset = 0; state.selected = ""; state.board = null;
    load();
  }
  document.addEventListener("input", e => {
    if (e.target.id === "org-tree-query" && !e.isComposing) { layout.query = e.target.value; redrawTree(e.target); }
  });
  document.addEventListener("compositionend", e => {
    if (e.target.id === "org-tree-query") { layout.query = e.target.value; redrawTree(e.target); }
  });

  document.addEventListener("click", e => {
    const b = e.target.closest(".org button"); if (!b) return;
    if (!b.matches("[data-chat-pick]")) state.refusal = "";   // why something was refused stays until the next press, also through background reads
    if (b.dataset.orgPick) { choose(b); return; }
    if (b.dataset.orgTab) { if (b.dataset.orgTab !== state.tab) switchTab(b.dataset.orgTab); return; }
    if (b.dataset.orgId) { state.selected = b.dataset.orgId; repaint(); return; }
    if (b.dataset.orgReview) { state.tab = "pending"; state.selected = b.dataset.orgReview; repaint(); document.querySelector(".org-detail h3")?.scrollIntoView({block:"nearest"}); return; }
    if (b.hasAttribute("data-org-ask")) { ask(state.board.items[Number(b.dataset.orgAsk)]); return; }
    switch (b.dataset.org) {
      case "ask": ask(); break;
      case "ask-layout": askLayout(); break;
      case "impact": refreshImpact(b.closest("[data-org-detail]").dataset.orgDetail); break;
      case "prev": if (state.offset) { state.offset -= 60; load(); } break;
      case "next": if (state.offset + 60 < (state.board.listed ?? state.board.candidates)) { state.offset += 60; load(); } break;
      case "apply": case "dismiss": case "undo": decide(b.dataset.org, b.closest("[data-org-detail]").dataset.orgDetail); break;
    }
  });

  packView({ route: page, title: "資料の自動整理", group: "info", render: view,
    icon: '<path d="M3 7a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="m8 14 2 2 5-5"/>' });
  // タブ（上の段の切り替え）
  function switchTab(next) {
    state.tab = next; state.selected = "";
    if (["layout","scan"].includes(state.tab)) sessionStorage.setItem("organizer-tab", state.tab);
    if (state.tab === "layout" && !state.board?.layout) load(); else repaint();
  }
  // 開いたままチャットで提案が増えたときは、画面に戻ったときに静かに読み直す
  const refreshQuietly = () => {
    if (state.busy) { state.again = true; return; }   // what is being read may be older than the return to this window
    if (route() === page && SERVED && state.folders && !document.querySelector(".org .chat-pick.open")) load(true, true);
  };
  window.addEventListener("focus", refreshQuietly);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshQuietly(); });
  VIEW_AFTER[page] = ({ quiet }) => {
    OrganizerTrees.hydrate();
    OrganizerEditorial.hydrate();
    if (SERVED && !quiet && !state.busy) load(true);
  };
})();
