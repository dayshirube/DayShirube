"use strict";

// A tab belongs to one block of one completed message. Two identical calculators
// must not share edits, even if their preview cache keys are identical.
const chatVisual = (() => {
  let serial = 0;
  const blocks = new WeakMap();
  const views = new WeakMap();
  const inputs = new WeakMap();
  const allowed = new Set(["diagram", "mermaid", "svg", "map", "stats", "compare", "timeline",
    "refs", "gallery", "widget", "csv", "tsv"]);
  const button = () => iconBtn(I.split, tr("横に開く"), "data-visual-open", { cls: "sm" });

  function tables(root) {
    for (const grid of root.querySelectorAll("table")) {
      if (!grid.tHead || grid.closest("pre,.cpv,.cw,.visual-table,table table")) continue;
      let table = grid.closest(".chat-table");
      if (!table) {
        table = document.createElement("div");
        table.className = "chat-table";
        grid.replaceWith(table);
        table.append(grid);
      }
      const unit = document.createElement("div");
      unit.className = "visual-table";
      table.replaceWith(unit);
      unit.insertAdjacentHTML("afterbegin", button());
      unit.append(table);
    }
  }

  function decorate(wrap, lang, src) {
    if (!allowed.has(lang) || !wrap.closest(".chat-msg.ai:not(.live)")) return;
    blocks.set(wrap, { lang, src });
    wrap.querySelector(".cpv-bar .memo-spacer").insertAdjacentHTML("afterend", button());
  }

  const tabFor = node => views.get(node?.closest(".visual-before, .visual-body"));
  const visibleTab = () => tabFor(drawer.querySelector(".visual-body"));
  function matchingWidget(node) {
    const msg = node.closest(".chat-msg.ai:not(.live)");
    const pane = CH.panes[Number(msg?.closest(".chat-log")?.dataset.pane)];
    if (!pane) return null;
    const tabs = chpPanelOf(pane.cur || pane.msgs, false)?.tabs;
    const wrap = node.closest(".cpv");
    const info = blocks.get(wrap);
    if (info?.lang !== "widget" || !tabs?.length) return null;
    const i = [...msg.querySelectorAll("[data-visual-open]")].indexOf(wrap.querySelector("[data-visual-open]"));
    return tabs.find(t => t.kind === "visual" && t.lang === "widget" && t.src === info.src &&
      t.position === i && t.message === Number(msg.dataset.ctMsg));
  }
  function blockInfo(button) {
    const wrap = button.closest(".cpv, .visual-table");
    if (!wrap) return null;
    if (wrap.classList.contains("visual-table")) {
      const table = wrap.querySelector(".chat-table");
      return table && { lang: "table", src: table.innerHTML, table };
    }
    return blocks.get(wrap);
  }
  function findSource(tab) {
    if (!tab || tab.message === null || chpOwner !== chatPanelKey() || !CHP.tabs.includes(tab)) return null;
    chatLater.whole(document.querySelector(`.chat-log[data-pane="${CH.ap}"]`));
    const msg = document.querySelector(`.chat-log[data-pane="${CH.ap}"] .chat-msg.ai:not(.live)[data-ct-msg="${tab.message}"]`);
    const button = msg?.querySelectorAll("[data-visual-open]")[tab.position];
    const info = button && blockInfo(button);
    return info?.src === tab.src && info.lang === tab.lang ? button : null;
  }
  function sourceMessage(node) {
    if (!drawer.classList.contains("open") || !chatVisible()) return null;
    const tab = tabFor(node);
    if (tab?.message === null && CHP.tabs.includes(tab) && chpOwner === chatPanelKey()) {
      // A saved copy has no originating message. Its draft belongs to the active pane.
      return chatTa()?.closest(".chat-main[data-pane]");
    }
    return findSource(tab)?.closest(".chat-msg.ai");
  }
  function label(lang) {
    if (lang === "widget") return tr("操作画面");
    if (lang === "table") return tr("表");
    if (lang === "mermaid") return "Mermaid";
    if (lang === "refs") return tr("文献一覧");
    return tr(CPV_KINDS[lang]);
  }
  // A request is scoped to the exact outgoing message. Switching panels while
  // the model is working must never retarget a reply.
  const requests = new WeakMap();
  function requestText(tab, source) {
    if (tab.message === null) return chatVisualLibrary.prompt(tab);
    const format = tab.lang === "table" ? "Markdown table" : tab.lang;
    const turn = 1 + CH.msgs.slice(tab.message + 1).filter(m => m.role === "user").length;
    const peers = [...source.closest(".chat-msg").querySelectorAll("[data-visual-open]")].filter(b => blockInfo(b)?.lang === tab.lang);
    return turn === 1 && peers.length === 1
      ? tr("直前の回答の{0}を変更して。完成版を同じ形式で1つ返して。", { 0: label(tab.lang) + " (" + format + ")" })
      : tr("直近から{0}番目の回答の{1}（{2}個目）を修正し、同じ形式で完成版を1つ返して。", {
        0: turn, 1: format, 2: peers.indexOf(source) + 1
      });
  }
  function revise(tab) {
    const source = findSource(tab), ta = chatTa();
    if ((!source && tab.message !== null) || !ta) return toast(tr("元の返事が見つかりません"), "warn");
    if (chatBusy()) return toast(tr("処理中です。終わってから選んでください"));
    const prefix = requestText(tab, source);
    const draft = CHP.visualDraft;
    const text = draft && ta.value.startsWith(draft.prefix) ? ta.value.slice(draft.prefix.length).trimStart() : ta.value;
    const fullPrefix = prefix + "\n" +
      tr("返信の先頭に「💡 短い版名｜変更理由」の形式で1行提案し、空行を入れて。理由は依頼に基づき、不明なら変更点を書いて。");
    CHP.visualDraft = { tab, prefix: fullPrefix, target: prefix, message: tab.message, position: tab.position, revision: tab.revision };
    ta.value = fullPrefix + "\n" + text;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  function sent(key, outbound) {
    const panel = chpPanelOf(key, false);
    const draft = panel?.visualDraft;
    if (!draft) return;
    if (!outbound.text.startsWith(draft.target) || !panel.tabs.includes(draft.tab)) {
      delete panel.visualDraft;
      return;
    }
    requests.set(outbound, { panel, draft });
  }

  function finished(run, event) {
    const user = run.msgs.findLast(m => m.role === "user");
    const request = requests.get(user);
    if (!request) return;
    requests.delete(user);
    const { panel, draft } = request, { tab } = draft;
    if (panel.visualDraft === draft) delete panel.visualDraft;
    if (!event.ok || event.stopped || !panel.tabs.includes(tab) ||
        tab.message !== draft.message || tab.position !== draft.position || tab.revision !== draft.revision) return;
    const answer = run.msgs.slice(run.msgs.indexOf(user) + 1).findLast(m => m.role === "assistant" && m.text?.trim());
    if (!answer || cwFenceOpen(answer.text)) return unchanged(panel);
    // The typewriter may still be running, or the conversation may be hidden.
    // Only accept the rendered, completed answer to this specific request.
    tab.expected = { text: answer.text, user: user.text, index: run.msgs.indexOf(answer),
      suggestion: user.text.startsWith(draft.prefix) ? suggestedNote(answer.text) : undefined };
    const pane = paneOfMsgs(run.msgs);
    chatLater.whole(document.querySelector(`.chat-log[data-pane="${pane}"]`));
    const msg = document.querySelector(`.chat-log[data-pane="${pane}"] .chat-msg.ai:not(.live)[data-ct-msg="${tab.expected.index}"]`);
    if (msg && !chatTyping(answer)) queueMicrotask(() => { if (msg.isConnected) enhance(msg); });
  }

  function unchanged(panel) {
    if (panel === CHP && chatVisible()) toast(tr("更新する表示を1つに絞れないため、元のままにしました"), "warn");
  }

  // Only the opening line of a matched reply can propose metadata. Never
  // interpret the body of a table, widget or code block as a suggestion.
  function suggestedNote(text) {
    const first = text.trimStart().split("\n", 1)[0].trim();
    if (!first.startsWith("💡") || first.includes("[REDACTED]") || chatRedactKeys(first) !== first) return;
    const parts = first.slice("💡".length).split(/[｜|]/).map(s => s.trim());
    if (parts.length !== 2 || !parts[0] || !parts[1] || parts[0].length > 60 || parts[1].length > 300) return;
    return { name: parts[0], reason: parts[1] };
  }

  function applyReply(msg) {
    const pane = CH.panes[Number(msg.closest(".chat-log")?.dataset.pane)];
    if (!pane) return;
    const panel = chpPanelOf(pane.cur || pane.msgs, false);
    const index = Number(msg.dataset.ctMsg);
    const tab = panel?.tabs.find(t => t.expected && t.expected.index === index);
    if (!tab || pane.msgs[index]?.text !== tab.expected.text ||
        pane.msgs.slice(0, index).findLast(m => m.role === "user")?.text !== tab.expected.user) return;
    if (msg.querySelector("pre:not([data-cpv])")) return;
    const buttons = [...msg.querySelectorAll("[data-visual-open]")];
    const matches = buttons.filter(b => blockInfo(b)?.lang === tab.lang);
    const { suggestion } = tab.expected;
    delete tab.expected;
    if (matches.length !== 1) return unchanged(panel);
    const target = matches[0], wrap = target.closest(".cpv, .visual-table");
    const { src, table } = blockInfo(target);
    if (!src.trim() || wrap.querySelector(".cpv-err,.dg-error")) return unchanged(panel);
    // Appending after a restore creates another branch, preserving every later version.
    tab.versions ??= [];
    tab.revision ??= 0;
    capture(tab);
    tab.versions.push({ lang: tab.lang, message: index, position: buttons.indexOf(target), src,
      table: table?.cloneNode(true), fields: undefined, map: undefined, left: 0,
      title: titleOf(wrap, tab.lang), parent: tab.revision, suggestion });
    activate(tab, tab.versions.length - 1);
    if (panel === CHP && tab === visibleTab() && drawer.classList.contains("open")) chpOpen(tab, target);
  }

  // Keep only view data. Never copy the tab's history, pending requests or live frames.
  function capture(tab) {
    const { lang, title, message, position, src, table, fields, map, left, parent } = tab;
    // Keep the annotations on the original revision, independent of the active view.
    tab.versions[tab.revision] = { ...tab.versions[tab.revision],
      lang, title, message, position, src, table, fields, map, left, parent };
  }

  function activate(tab, revision) {
    const version = tab.versions[revision];
    Object.assign(tab, version);
    tab.revision = revision;
    tab.previous = tab.versions[version.parent];
    delete tab.expected;
    delete tab.comparison;
  }

  function restoreVersion(tab, revision) {
    if (!tab?.versions?.[revision] || tab.revision === revision) return;
    capture(tab);
    activate(tab, revision);
    chpOpen(tab, findSource(tab));
  }

  function undo(tab) {
    if (tab?.previous) restoreVersion(tab, tab.parent);
  }

  // A reply may arrive as a new row, or gain its previews after syntax
  // highlighting. Batch only changed completed rows; never modify live tables.
  const row = ".chat-log .chat-msg.ai[data-ct-msg]:not(.live)";
  function enhance(msg) {
    tables(msg);
    for (const wrap of msg.querySelectorAll(".cpv[data-cpv-key]")) {
      if (blocks.has(wrap)) continue;
      const code = wrap.querySelector(":scope > pre code");
      const lang = code?.className.match(/language-([\w-]+)/)?.[1]?.toLowerCase();
      if (!allowed.has(lang)) continue;
      const name = wrap.querySelector(".cpv-lang");
      if (name) name.textContent = label(lang);
      decorate(wrap, lang, code.textContent.replace(/\n$/, ""));
    }
    applyReply(msg);
  }
  new MutationObserver(records => {
    const rows = new Set();
    for (const record of records) for (const el of record.addedNodes) {
      if (el.nodeType !== 1 || !el.isConnected) continue;
      if (el.matches(".cpv,.cpv-bar")) {
        const msg = el.closest(row);
        if (msg) rows.add(msg);
      } else if (el.matches(row)) rows.add(el);
      else if (!el.closest(".chat-msg")) el.querySelectorAll(row).forEach(m => rows.add(m));
    }
    rows.forEach(enhance);
  }).observe(document.getElementById("view"), { childList: true, subtree: true });

  document.querySelectorAll(row).forEach(enhance);

  function titleOf(wrap, lang) {
    const title = wrap.querySelector(".cw-title, .dg-title, .cmap-title")?.textContent.trim() ||
      [...wrap.querySelectorAll("thead th")].slice(0, 3).map(th => th.textContent.trim()).join(" · ");
    return title.slice(0, 70) || label(lang);
  }

  async function open(button) {
    if (!chatDockFits() || !chatVisible() || !await chatPanelCanSwitch() || !button.isConnected) return;
    const msg = button.closest(".chat-msg.ai:not(.live)");
    if (!msg || Number(msg.closest(".chat-log")?.dataset.pane) !== CH.ap || chpOwner !== chatPanelKey()) return;
    const info = blockInfo(button);
    if (!info) return;
    const { lang, src, table } = info;
    const message = Number(msg.dataset.ctMsg);
    const position = [...msg.querySelectorAll("[data-visual-open]")].indexOf(button);
    const wrap = button.closest(".cpv, .visual-table");
    let tab = CHP.tabs.find(t => t.kind === "visual" && t.message === message &&
      t.position === position && t.lang === lang && t.src === src);
    if (!tab) {
      tab = { kind: "visual", id: String(++serial), lang, src, message, position,
        title: titleOf(wrap, lang), table: table?.cloneNode(true) };
      const map = wrap.querySelector(".cmap-box")?.cmap;
      if (map) tab.map = { center: map.getCenter(), zoom: map.getZoom() };
      tab.left = wrap.querySelector(".chat-table")?.scrollLeft || 0;
      tab.fields = inputs.get(wrap.querySelector("iframe.cw-frame"));
      chpNote(tab);
    }
    if (drawer.classList.contains("open") && visibleTab() === tab) return;
    chpOpen(tab, button);
  }

  function openSaved(data, from) {
    if (!chatDockFits() || chpOwner !== chatPanelKey()) return;
    const tab = { ...data, kind: "visual", id: String(++serial) };
    chpNote(tab);
    chpOpen(tab, from);
  }

  function show(tab, from) {
    const back = iconBtn(I.left, tr("元の返事に戻る"), "data-visual-back", { cls: "sm" });
    chpShow(chpShell("visual", tab.title, '<div class="visual-body md-body chat-md"></div>',
      `data-visual-id="${tab.id}"`), from);
    const root = drawer.querySelector(".visual-body");
    views.set(root, tab);
    root.insertAdjacentHTML("afterbegin", `<div class="visual-actions">
      <button type="button" class="btn sm" data-visual-revise>${I.edit}${esc(tr(tab.message === null ? "内容を添えて変更" : "チャットで変更"))}</button>
      <button type="button" class="btn sm" data-visual-save>${I.star}${esc(tr("保存"))}</button>
      ${iconBtn(I.archive, tr("保存した表示"), 'data-chp-open="visuals"')}
      ${tab.previous ? `<button type="button" class="btn sm" data-visual-undo>${I.undo}${esc(tr("前の表示に戻す"))}</button>` : ""}
      ${tab.previous ? `<button type="button" class="btn sm" data-visual-compare aria-pressed="false">${I.split}<span>${esc(tr("変更前と比較"))}</span></button>` : ""}
    </div>`);
    root.insertAdjacentHTML("beforeend", '<div class="visual-pair"><div class="visual-current"></div></div>');
    renderCurrent(root.querySelector(".visual-current"), tab, back);
    if (tab.versions) {
      mountHistory(root, tab);
      const toggle = root.querySelector("[data-visual-compare]");
      if (toggle) toggle.onclick = () => setComparison(root, tab, tab.comparison == null ? tab.parent : null);
      if (tab.comparison != null) setComparison(root, tab, tab.comparison);
    }
    drawer.scrollTop = 0;
  }

  function renderCurrent(root, tab, back) {
    const header = drawer.querySelector(".mdoc-bar");
    const close = header.querySelector(".mdoc-close");
    if (tab.message !== null) header.insertAdjacentHTML("afterbegin", back);
    if (tab.table) root.append(tab.table.cloneNode(true));
    else {
      const bar = renderBlock(root, tab);
      if (bar && !tab.previous) {
        bar.querySelector(".cpv-lang")?.remove();
        if (tab.message !== null) bar.prepend(header.querySelector("[data-visual-back]"));
        bar.append(close);
        header.remove();
      }
    }
    if (tab.lang === "compare") {
      const original = findSource(tab);
      const msg = original?.closest(".chat-msg.ai");
      const box = root.querySelector(".cw");
      if (msg && box) {
        cwFill(box, tab.lang, tab.src, "", !cwNextUser(msg));
        cwMarkChosen(box, msg);
      }
    }
    restoreScroll(root, tab);
  }

  function renderBlock(root, tab, previous = false) {
    const pre = document.createElement("pre"), code = document.createElement("code");
    code.className = "language-" + tab.lang;
    code.textContent = tab.src + "\n";
    pre.append(code);
    root.append(pre);
    // Use the same parsers, diagram rendering, export buttons and isolated frames as the reply.
    cpvEnhance(root).catch(() => { root.textContent = tab.src; });
    const bar = root.querySelector(".cpv-bar");
    if (bar) {
      // Keep the panel's code switch separate from the inline preview cache.
      bar.closest(".cpv").dataset.cpvKey = previous ? "visual-before" : "visual-panel";
      bar.querySelector('[data-cpv-tab="preview"]')?.click();
    }
    return bar;
  }

  function restoreScroll(root, tab) {
    const table = root.querySelector(".chat-table");
    if (table) {
      table.scrollLeft = tab.left;
      table.onscroll = () => { tab.left = table.scrollLeft; };
    }
  }

  // Compare displayed cells by position, including rows or columns present on just one side.
  function markChanges(pair) {
    const [before, after] = pair.querySelectorAll("table");
    if (!before || !after) return;
    let count = 0;
    const left = Array.from(before.rows), right = Array.from(after.rows);
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      const a = left[i]?.cells || [], b = right[i]?.cells || [];
      for (let j = 0; j < Math.max(a.length, b.length); j++) {
        if (a[j]?.textContent === b[j]?.textContent) continue;
        a[j]?.classList.add("visual-changed");
        b[j]?.classList.add("visual-changed");
        count++;
      }
    }
    const note = document.createElement("div");
    note.className = "visual-diff-note sub";
    note.textContent = tr("同じ位置で比べたセルの違い　{0}件", { 0: count });
    pair.before(note);
  }

  const versionLabel = index => tr("第{0}版", { 0: index + 1 });

  function versionTitle(tab, index) {
    const name = tab.versions[index].versionName;
    return name ? versionLabel(index) + " · " + name : versionLabel(index);
  }

  function applyNote(root, tab, index, name, reason) {
    const version = tab.versions[index];
    version.versionName = name;
    version.changeReason = reason;
    delete version.suggestion;
    // Update only labels so comparisons, widget inputs and scroll position survive.
    for (const label of root.querySelectorAll(`[data-version-label="${index}"]`)) {
      label.textContent = versionTitle(tab, index);
    }
    const edit = root.querySelector(`[data-version-edit="${index}"]`);
    edit.closest(".visual-revision").querySelector(".visual-reason").textContent = reason;
    root.querySelector(`[data-note-for="${index}"]`)?.remove();
  }

  function showSuggestion(root, tab, box) {
    const index = tab.revision, version = tab.versions[index], note = version.suggestion;
    if (!note || version.versionName || version.changeReason) return;
    const card = document.createElement("div");
    card.className = "visual-suggestion";
    card.dataset.noteFor = index;
    card.innerHTML = `<div><small>${I.spark}${esc(tr("AIの提案"))} · ${esc(versionLabel(index))}</small>
        <b>${esc(note.name)}</b><span>${esc(note.reason)}</span></div>
      <div class="visual-note-actions">
        <button type="button" class="btn sm primary" data-note-accept>${esc(tr("この案を採用"))}</button>
        ${iconBtn(I.edit, tr("名前と変更理由を編集"), "data-note-edit")}
        <button type="button" class="btn sm" data-note-dismiss>${esc(tr("見送る"))}</button>
      </div>`;
    card.querySelector("[data-note-accept]").onclick = () => {
      applyNote(root, tab, index, note.name, note.reason);
      box.querySelector("summary").focus({preventScroll:true});
    };
    card.querySelector("[data-note-edit]").onclick = e => editVersion(root, tab, index, e.currentTarget);
    card.querySelector("[data-note-dismiss]").onclick = () => {
      delete tab.versions[index].suggestion;
      card.remove();
      box.querySelector("summary").focus({preventScroll:true});
    };
    box.before(card);
  }

  function editVersion(root, tab, index, button) {
    const dialog = document.createElement("dialog");
    dialog.className = "ask visual-edit";
    dialog.setAttribute("aria-label", versionLabel(index) + " · " + tr("名前と変更理由を編集"));
    dialog.innerHTML = `<form method="dialog">
      <h3>${esc(versionLabel(index))}</h3>
      <label>${esc(tr("版の名前"))}<input type="text" maxlength="60" autocomplete="off"></label>
      <label>${esc(tr("変更理由"))}<textarea rows="3" maxlength="300"></textarea></label>
      ${root.querySelector("[data-visual-save-history]") ?
        `<p class="ask-hint">${esc(tr("タブを閉じた後も残すには、［履歴ごと保存］を使います。"))}</p>` : ""}
      ${askActions(tr("適用"))}</form>`;
    const name = dialog.querySelector("input"), reason = dialog.querySelector("textarea");
    const version = tab.versions[index];
    const note = version.suggestion;
    name.value = version.versionName || note?.name || "";
    reason.value = version.changeReason || note?.reason || "";
    name.onkeydown = e => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        reason.focus();
      }
    };
    dialog.onclose = () => {
      dialog.remove();
      if (dialog.returnValue !== "ok" || !button.isConnected) return;
      applyNote(root, tab, index, name.value.trim(), reason.value.trim());
      if (!button.isConnected) root.querySelector(".visual-history summary").focus({preventScroll:true});
    };
    document.body.append(dialog);
    showDismissibleDialog(dialog);
    name.select();
  }

  // Walk newest first. Keep a lane until its parent appears, then reuse it.
  function revisionGraph(versions, current) {
    const waiting = new Map(), free = [], lanes = [], route = new Set();
    let count = 0;
    for (let i = current; i != null; i = versions[i].parent) route.add(i);
    for (let i = versions.length - 1; i >= 0; --i) {
      const incoming = waiting.get(i);
      const lane = incoming ? incoming[0] : free.pop() ?? count++;
      lanes[i] = lane;
      if (incoming) {
        for (let j = 1; j < incoming.length; j++) free.push(incoming[j]);
        waiting.delete(i);
      }
      const parent = versions[i].parent;
      if (parent == null) continue;
      if (!waiting.has(parent)) waiting.set(parent, []);
      waiting.get(parent).push(lane);
    }
    const spacing = count > 4 ? 16 : 22;
    return { route, x: lanes.map(lane => 18 + lane * spacing), width: 36 + (count - 1) * spacing };
  }

  function drawBranches(tree, versions, graph) {
    const rows = [...tree.querySelectorAll(".visual-revision")].reverse();
    const svg = tree.querySelector("svg");
    // Buttons can wrap when the panel narrows or the comparison label changes.
    const resize = new ResizeObserver(() => {
      if (!tree.isConnected || !tree.offsetHeight) return;
      const y = rows.map(row => row.offsetTop + row.offsetHeight / 2);
      const edges = [];
      for (let i = 1; i < versions.length; i++) {
        const parent = versions[i].parent;
        const x = graph.x[i], end = graph.x[parent], bottom = y[parent];
        const bend = Math.min(32, (bottom - y[i]) / 2);
        const path = x === end ? `V${bottom}` :
          `V${bottom - bend} Q${x} ${bottom} ${end} ${bottom}`;
        edges.push(`<path class="${graph.route.has(i) ? "on-route" : ""}" d="M${x} ${y[i]} ${path}"/>`);
      }
      svg.innerHTML = edges.join("");
    });
    rows.forEach(row => resize.observe(row));
  }

  function mountHistory(root, tab) {
    const box = document.createElement("details");
    box.className = "visual-history";
    box.open = !!tab.historyOpen;
    const graph = revisionGraph(tab.versions, tab.revision);
    const rows = tab.versions.map((v, i) => {
      const current = i === tab.revision;
      return `<div class="visual-revision" role="group" aria-label="${esc(versionLabel(i))}" ${current ? 'aria-current="true"' : ""}>
        <span aria-hidden="true" class="visual-node${graph.route.has(i) ? " on-route" : ""}" style="left:${graph.x[i]}px"></span>
        <button type="button" class="visual-preview" data-preview-index="${i}" aria-haspopup="dialog"
          aria-label="${esc(tr("拡大") + " · " + versionLabel(i))}"></button>
        <div class="visual-lineage"><b data-version-label="${i}">${esc(versionTitle(tab, i))}</b>
          <small>${esc(i === 0 ? tr("初版") : tr("第{0}版から変更", { 0: v.parent + 1 }))}</small>
          <span class="visual-reason">${esc(v.changeReason || "")}</span></div>
        ${iconBtn(I.edit, versionLabel(i) + " · " + tr("名前と変更理由を編集"), `data-version-edit="${i}"`)}
        ${current ? `<strong>${esc(tr("表示中"))}</strong>` :
          `<button type="button" class="btn sm" data-version-compare="${i}" aria-pressed="false">${esc(tr("比較"))}</button>
           <button type="button" class="btn sm" data-version-restore="${i}">${esc(tr("この版を開く"))}</button>`}
      </div>`;
    });
    box.innerHTML = `<summary>${esc(tr("変更履歴 · {0}", { 0: tab.versions.length }))}<span data-version-label="${tab.revision}">${esc(versionTitle(tab, tab.revision))}</span></summary>
      <div class="visual-revisions"><div class="visual-tree" style="--tree-width:${graph.width}px">
        <svg aria-hidden="true"></svg>${rows.reverse().join("")}
      </div></div>`;
    drawBranches(box.querySelector(".visual-tree"), tab.versions, graph);
    if (typeof chatVisualLibrary !== "undefined" && chatVisualLibrary.saveHistory) {
      box.insertAdjacentHTML("beforeend", `<button type="button" class="btn sm" data-visual-save-history>${I.star}${esc(tr("履歴ごと保存"))}</button>`);
    }
    box.ontoggle = () => {
      if (!box.isConnected) return;
      tab.historyOpen = box.open;
      if (box.open) {
        for (const node of box.querySelectorAll(".visual-preview:empty")) {
          const i = Number(node.dataset.previewIndex);
          chatVisualPreview(node, i === tab.revision ? tab : tab.versions[i]);
        }
      }
    };
    box.onclick = e => {
      const button = e.target.closest("button");
      if (!button) return;
      const {previewIndex, versionCompare, versionRestore, versionEdit} = button.dataset;
      if (previewIndex != null) {
        // Browse in version-number order across branches, independent of the active tab.
        const versions = tab.versions.map((v, i) => ({
          ...v, heading: versionTitle(tab, i), fields: i === tab.revision ? tab.fields : v.fields
        }));
        chatVisualZoom(button, versions, Number(previewIndex));
      } else if (versionEdit != null) {
        editVersion(root, tab, Number(versionEdit), button);
      } else if (versionCompare != null) {
        const index = Number(versionCompare);
        setComparison(root, tab, tab.comparison === index ? null : index);
      } else if (versionRestore != null) {
        tab.historyOpen = true;
        restoreVersion(tab, Number(versionRestore));
      } else if (button.hasAttribute("data-visual-save-history")) {
        capture(tab);
        chatVisualLibrary.saveHistory(tab, button);
      }
    };
    root.querySelector(".visual-pair").before(box);
    showSuggestion(root, tab, box);
  }

  function setComparison(root, tab, index) {
    const pair = root.querySelector(".visual-pair");
    const button = root.querySelector("[data-visual-compare]");
    const on = index != null;
    if (button) {
      button.setAttribute("aria-pressed", String(on));
      button.querySelector("span").textContent = tr(on ? "比較を閉じる" : "変更前と比較");
    }
    for (const pick of root.querySelectorAll("[data-version-compare]")) {
      const active = Number(pick.dataset.versionCompare) === index;
      pick.setAttribute("aria-pressed", String(active));
      pick.textContent = tr(active ? "比較を閉じる" : "比較");
    }
    if (pair.querySelector(".visual-before")) {
      pair.querySelector(".visual-before").remove();
      pair.querySelector(".visual-caption")?.remove();
      root.querySelector(".visual-diff-note")?.remove();
      for (const cell of pair.querySelectorAll(".visual-changed")) cell.classList.remove("visual-changed");
    }
    tab.comparison = index;
    if (on) {
      const before = document.createElement("div");
      before.className = "visual-before";
      pair.prepend(before);
      // Keep history frozen even when a map moves or a widget posts control values.
      const copy = { ...tab.versions[index] };
      views.set(before, copy);
      if (copy.table) before.append(copy.table.cloneNode(true));
      else renderBlock(before, copy, true);
      restoreScroll(before, copy);
      const frame = before.querySelector("iframe.cw-frame");
      if (frame) frame.inert = true;
      for (const el of pair.children) {
        const label = document.createElement("div");
        label.className = "visual-caption";
        const old = el === before;
        const caption = old ? (tab.lang === "widget" ? tr("比較対象（閲覧のみ）") : tr("比較対象")) : tr("表示中");
        const revision = old ? index : tab.revision;
        label.innerHTML = `<span><span data-version-label="${revision}">${esc(versionTitle(tab, revision))}</span> · ${esc(caption)}</span>`;
        el.prepend(label);
      }
      if (["table", "csv", "tsv"].includes(tab.lang)) markChanges(pair);
    }
    for (const box of pair.querySelectorAll(".cmap-box")) box.cmap?.invalidateSize();
  }

  function mapReady(box, map) {
    const tab = tabFor(box);
    if (!tab) return;
    if (tab.map) map.setView(tab.map.center, tab.map.zoom, { animate: false });
    map.on("moveend", () => { tab.map = { center: map.getCenter(), zoom: map.getZoom() }; });
  }

  document.addEventListener("click", e => {
    const save = e.target.closest?.("#drawer .visual-actions [data-visual-save]");
    if (save && visibleTab()) {
      if (typeof chatVisualLibrary === "undefined") {
        chpLoadVisual();
        return toast(tr("保存した表示を扱えませんでした。もう一度お試しください"), "err");
      }
      return chatVisualLibrary.save(visibleTab(), save);
    }
    if (e.target.closest?.(".visual-actions [data-visual-revise]")) return revise(visibleTab());
    if (e.target.closest?.(".visual-actions [data-visual-undo]")) return undo(visibleTab());
    const pick = e.target.closest?.(".visual-body .cw-pick");
    if (pick) {
      const source = findSource(tabFor(pick));
      const msg = source?.closest(".chat-msg.ai");
      if (!msg || cwNextUser(msg)) return toast(tr("いちばん新しい返事の中でだけ使えます"), "warn");
      const original = [...source.closest(".cpv").querySelectorAll(".cw-pick")].find(b => b.dataset.chatChoice === pick.dataset.chatChoice);
      original?.click();
      return;
    }
    const button = e.target.closest?.(".chat-log [data-visual-open]");
    if (button) { e.preventDefault(); void open(button); return; }
    if (e.target.closest?.("[data-visual-back]")) {
      const source = findSource(visibleTab());
      if (!source) return toast(tr("元の返事が見つかりません"), "warn");
      source.scrollIntoView({ block: "center" });
      source.focus({ preventScroll: true });
    }
  });

  function remember(frame, state) {
    if (typeof state !== "string" || state.length > 16000) return;
    inputs.set(frame, state);
    const side = tabFor(frame);
    const tab = side || matchingWidget(frame);
    if (!tab || tab.lang !== "widget" || CW_SRC.get(frame) !== tab.src) return;
    tab.fields = state;
    if (tab !== visibleTab()) return;
    drawer.querySelector(".visual-revision[aria-current] .visual-preview")?.updateFields?.(state);
    const other = side ? findSource(tab)?.closest(".cpv")?.querySelector("iframe.cw-frame")
      : drawer.querySelector(".visual-current iframe.cw-frame");
    if (other && CW_SRC.get(other) === tab.src) {
      // The inline frame can outlive its tab (manual close or the eight-tab limit).
      inputs.set(other, state);
      other.contentWindow?.postMessage({ cwRestore: state }, "*");
    }
  }

  function saved(node) {
    const tab = tabFor(node) || matchingWidget(node);
    return tab?.fields ?? inputs.get(node);
  }

  return { enhance, sent, finished, show, mapReady, sourceMessage, remember, saved, label, openSaved };
})();
