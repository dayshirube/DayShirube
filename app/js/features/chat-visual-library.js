"use strict";

// The library is shared by chats in this workspace. Each opening makes a
// working copy, so two chats can try different values without sharing edits.
const chatVisualLibrary = (() => {
  const request = body => api("/api/chat-visuals", body);
  const icons = { table: I.sheet, csv: I.sheet, tsv: I.sheet, widget: I.sliders, map: I.pin,
    stats: I.chart, diagram: I.board, mermaid: I.board, svg: I.image, gallery: I.image, refs: I.book,
    compare: I.swap, timeline: I.clock };
  const rowsOf = table => [...table.querySelector("table").rows].map(row =>
    [...row.cells].map(cell => cell.textContent.trim()));

  function snapshot(tab) {
    const data = { lang: tab.lang };
    if (tab.table) data.rows = rowsOf(tab.table);
    else data.src = tab.src;
    if (tab.fields) data.fields = JSON.parse(tab.fields);
    if (tab.map) data.view = [tab.map.center.lat, tab.map.center.lng, tab.map.zoom];
    return data;
  }

  function failure(error) {
    if (error.message === "sensitive") return tr("秘密の値らしき文字があるため保存できません");
    if (error.message === "too_large") return tr("1 MBを超える表示は保存できません");
    return tr("保存した表示を扱えませんでした。もう一度お試しください");
  }

  async function save(tab, button, history = false) {
    if (button.disabled) return;
    button.disabled = true;
    try {
      const data = snapshot(tab);
      if (history) {
        data.revision = tab.revision;
        data.versions = tab.versions.map((v, index) => ({
          ...(index === tab.revision ? {} : snapshot(v)), parent: v.parent ?? null,
          versionName: v.versionName || undefined, changeReason: v.changeReason || undefined
        }));
      }
      const title = await ask({ title: tr(history ? "履歴ごと保存" : "表示を保存"), label: tr("名前"), value: tab.title,
        singleLine: true, required: true, ok: tr("保存"), maxLength: 100,
        hint: history ? tr("全{0}版を保存します。別の会話でも履歴を開けます。", { 0: data.versions.length }) :
          tr("このワークスペースにコピーを保存します。別の会話からも開けます。") });
      if (!title || !button.isConnected) return;
      await request({ action: "save", title, ...data });
      toast(tr("保存しました"));
    } catch (e) { toast(failure(e), "err"); }
    finally { button.disabled = false; }
  }

  // Only text cells are persisted, never DOM markup or chat actions.
  function tableOf(rows) {
    const box = document.createElement("div");
    box.className = "chat-table";
    const table = document.createElement("table");
    table.style.setProperty("--columns", rows[0].length);
    const head = table.createTHead(), body = table.createTBody();
    rows.forEach((cells, i) => {
      const row = (i ? body : head).insertRow();
      for (const text of cells) {
        const cell = document.createElement(i ? "td" : "th");
        cell.textContent = text;
        row.append(cell);
      }
    });
    box.append(table);
    return box;
  }

  function restore(item) {
    if (!item.versions) return restoreView(item);
    const {lang, title, revision} = item;
    const versions = item.versions.map((v, i) => ({
      ...restoreView(i === revision ? item : { ...v, lang, title }), parent: v.parent,
      versionName: v.versionName, changeReason: v.changeReason
    }));
    const active = versions[revision];
    return { ...active, versions, revision, previous: versions[active.parent] };
  }

  function restoreView(item) {
    const { lang, title, view, fields } = item;
    const table = lang === "table" ? tableOf(item.rows) : null;
    return { lang, title, table, src: table ? JSON.stringify(item.rows) : item.src,
      left: 0, fields: fields && JSON.stringify(fields),
      map: view && { center: { lat: view[0], lng: view[1] }, zoom: view[2] },
      message: null, position: null };
  }

  function prompt(tab) {
    const format = tab.table ? "Markdown table" : tab.lang;
    return tr("次の保存版を修正して、{0}で完成版を1つ返して。", { 0: format }) +
      "\n" + JSON.stringify({ format, source: tab.src });
  }

  async function show(from) {
    chpShow(chpShell("visuals", tr("保存した表示"), '<div class="visual-library"></div>'), from);
    const root = drawer.querySelector(".visual-library"), panel = CHP;
    const current = () => panel === CHP && root.isConnected && drawer.classList.contains("open") && chatVisible();
    root.innerHTML = loadingNote(tr("読み込み中…"));
    let items;
    try { ({items} = await request({ action: "list" })); }
    catch (e) {
      root.innerHTML = `<p class="sub">${esc(failure(e))}</p><button class="btn" data-chp-open="visuals">${esc(tr("再試行"))}</button>`;
      return;
    }
    if (!current()) return;
    root.innerHTML = `<label class="chp-search">${I.search}<input type="search" aria-label="${esc(tr("検索"))}" placeholder="${esc(tr("検索"))}"></label>
      <div class="visual-list"></div>`;
    const search = root.querySelector("input"), list = root.querySelector(".visual-list");
    function paint() {
      const q = search.value.trim().toLowerCase();
      const matches = items.filter(x => (x.title + " " + chatVisual.label(x.lang)).toLowerCase().includes(q));
      list.innerHTML = matches.map(x => {
        const stamp = new Date(x.saved).toLocaleString(document.documentElement.lang);
        return `<div class="visual-entry">
          <button type="button" class="chat-pick-opt chat-doc-row" data-visual-load="${esc(x.id)}"><i class="visual-kind">${icons[x.lang] || I.split}</i>
            <span><b>${esc(x.title)}</b><small>${esc(chatVisual.label(x.lang))}${x.count ? " · " + esc(tr("全{0}版", { 0:x.count })) : ""} · ${esc(stamp)}</small></span>
          </button>
          ${iconBtn(I.trash, tr("削除") + " · " + x.title, `data-visual-remove="${esc(x.id)}"`, {cls:"sm"})}
        </div>`;
      }).join("") || `<p class="sub">${esc(items.length ? tr("該当なし") : tr("右に開いた表や試算を保存すると、ここから開けます。"))}</p>`;
    }
    search.oninput = paint;
    paint();
    let loading = false;
    list.onclick = async e => {
      const button = e.target.closest("button");
      if (!button || loading || !current()) return;
      const {visualLoad, visualRemove} = button.dataset;
      const item = items.find(x => x.id === (visualLoad || visualRemove));
      if (!item) return;
      loading = true;
      try {
        if (visualRemove) {
          if (!await askOk(tr("保存版「{0}」を削除しますか？", { 0: item.title }), { ok: tr("削除"), danger: true }) || !current()) return;
          await request({ action: "delete", id: item.id });
          items = items.filter(x => x !== item);
          paint();
          toast(tr("削除しました"));
        } else {
          const stored = await request({ action: "get", id: item.id });
          if (current() && button.isConnected) chatVisual.openSaved(restore(stored), button);
        }
      } catch (err) { if (current()) toast(failure(err), "err"); }
      finally { loading = false; }
    };
  }
  return { save, saveHistory: (tab, button) => save(tab, button, true), show, prompt };
})();
