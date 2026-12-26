/* PC task references. Only the document catalog can authorize a displayed path. */
import "../locales/task-documents.js";
import { recommendDocuments, bodyQuery, bodyMatches } from "./document-recommendations.js";

export const taskDocuments = (() => {
  const enabled = () => SERVED && D?.packs?.some(p => p.enabled && p.routes?.includes("docs"));
  const documentPath = /\.(?:md|markdown|pdf|docx|pptx|html?|drawio|svg|png|jpe?g|webp|gif|txt|csv)$/i;
  const key = id => "focus-task-documents-v1:" + id;
  let history = {}, queue = Promise.resolve();
  const records = id => new Map(Object.entries(history[id] || {}));

  // Serialize opens and writes in this tab. The server merges only the changed fields.
  function enqueue(action) {
    const job = queue.then(action);
    queue = job.catch(() => toast(tr("保存できませんでした。"), "err"));
    return queue;
  }
  async function sync(action, changes) {
    const reply = await apiAnswer("/api/task-documents", { action, changes });
    if (!reply.history || typeof reply.history !== "object") throw new Error("Invalid history");
    history = reply.history;
  }
  function refresh(db) {
    return enqueue(async () => {
      try { await sync("list"); }
      catch {
        toast(tr("記録を読み込めませんでした"), "err");
        return;
      }
      // Only move entries for known tasks and paths in this workspace.
      for (const { id } of TASKS) {
        let raw, pairs;
        try {
          raw = localStorage.getItem(key(id));
          if (!raw) continue;
          pairs = JSON.parse(raw);
        } catch { continue; }
        if (!Array.isArray(pairs)) continue;
        const changes = [], keep = [];
        for (const pair of pairs) {
          if (!Array.isArray(pair) || !db.paths.has(pair[0]) || !pair[1] || typeof pair[1] !== "object") {
            keep.push(pair);
            continue;
          }
          const patch = pair[1];
          const valid = Object.keys(patch).length && Object.entries(patch).every(([field, value]) =>
            field === "state" ? ["", "pin", "hide"].includes(value) :
              ["made", "read"].includes(field) && Number.isSafeInteger(value) && value >= 0);
          if (valid) changes.push({ task: id, path: pair[0], patch });
          else keep.push(pair);
        }
        if (!changes.length) continue;
        for (let i = 0; i < changes.length; i += 500) await sync("import", changes.slice(i, i + 500));
        if (localStorage.getItem(key(id)) !== raw) continue;
        if (keep.length) localStorage.setItem(key(id), JSON.stringify(keep));
        else localStorage.removeItem(key(id));
      }
    });
  }
  function change(id, path, patch) {
    if (!enabled() || !BY_ID[id] || !documentPath.test(path) || !path.startsWith("/") || path.includes("/.")) return;
    return enqueue(() => sync("update", [{ task: id, path, patch }]));
  }

  // Ambiguous relative names must never select an arbitrary root.
  function index(docs) {
    const paths = new Map(), relative = new Map();
    for (const doc of docs) {
      if (!documentPath.test(doc.path)) continue;
      paths.set(doc.path, doc);
      const k = JSON.stringify([doc.project, doc.rel]);
      relative.set(k, relative.has(k) && relative.get(k) !== doc.path ? null : doc.path);
    }
    return { paths, relative };
  }
  function collect(t, catalog) {
    const saved = records(t.id), found = new Map();
    function add(raw, reason, rank, time = 0) {
      if (!raw || /^https?:/i.test(raw)) return;
      const name = String(raw).split("#")[0].replace(/^\.\//, "");
      const path = name.startsWith("/") ? name : name.startsWith("file:") ? linuxPath(name) : catalog.relative.get(JSON.stringify([t.project.id, name]));
      const doc = catalog.paths.get(path);
      if (!doc) return;
      const entry = saved.get(path);
      const row = found.get(path) || { doc, reasons: new Set(), rank, time, state: entry?.state };
      row.reasons.add(reason);
      row.rank = Math.min(rank, row.rank);
      row.time = Math.max(time, row.time);
      found.set(path, row);
    }
    function scan(text, reason, rank) {
      for (const m of String(text || "").matchAll(/`([^`\n]+)`|\]\(([^)\n]+)\)|(?:^|[\s、。「（:：])([^\s`「」、。()（）]+?\.[a-z0-9]+)(?=$|[\s、。」）,:：;]|#|$)/gi))
        add(m[1] || m[2] || m[3], reason, rank);
    }
    for (const l of t.links || []) add(l.url, "作業リンク", 0);
    scan(t.resume_note, "再開メモ", 1);
    scan(t.next_action, "次の一手", 1);
    for (const [path, entry] of saved) {
      if (entry.made) add(path, "成果物", 2, entry.made);
      if (entry.read) add(path, "参照履歴", 3, entry.read);
      if (entry.state === "pin") add(path, "固定済み", -1);
    }
    for (const log of [...(t.log || [])].reverse()) scan(log.note, "進捗ログ", 4);
    for (const l of t.parentT?.links || []) add(l.url, "親タスク", 5);
    return [...found.values()].sort((a, b) => a.rank - b.rank || b.time - a.time);
  }

  let pending, cached, source, checked = 0;
  async function catalog() {
    if (DOCS.list && Date.now() - checked > 15000) {
      checked = Date.now();
      await docsCheckIndex({ self: true });
    }
    if (!DOCS.list) {
      pending ||= apiGetAnswer("/api/docs?fresh=1").then(j => {
        if (!DOCS.list) docsSetCatalog(j);
      }).finally(() => { pending = null; });
      await pending;
    }
    if (source !== DOCS.list) {
      source = DOCS.list;
      cached = index(source);
      checked = Date.now();
    }
    const db = cached;
    await refresh(db);
    return db;
  }
  async function show(t, container) {
    if (!enabled() || !container) return;
    let db;
    try { db = await catalog(); } catch { return; }
    if (!container.isConnected || !enabled()) return;
    let revision = 0;
    const paint = () => {
      const version = ++revision;
      const rows = collect(t, db);
      const visible = rows.filter(r => r.state !== "hide");
      const hidden = rows.filter(r => r.state === "hide");
      const excluded = new Set(rows.map(r => r.doc.path));
      const suggestions = recommendDocuments(t, db.paths, TASKS, history, excluded);
      for (const [path, entry] of records(t.id)) {
        const doc = db.paths.get(path);
        if (entry.state === "hide" && doc && !hidden.some(r => r.doc.path === path))
          hidden.push({doc, reasons:new Set(), state:"hide"});
      }
      const button = (state, label) => `<button type="button" class="btn sm" data-ref-state="${state}">${esc(tr(label))}</button>`;
      const row = ({ doc, reasons, state, hint }) => `<div data-ref-path="${esc(doc.path)}" style="display:flex;gap:6px;align-items:center;margin:6px 0">
        <button type="button" class="btn sm" style="flex:1;min-width:0;display:block;text-align:start;height:auto;white-space:normal;overflow-wrap:anywhere" data-doc="${esc(doc.path)}" title="${esc(doc.path)}">
        <b>${esc(doc.title || doc.rel)}</b><small class="sub" style="display:block">${esc(hint || [...reasons].map(k => tr(k)).join(" · "))}</small></button>
        ${state === "hide" ? button("", "再表示") : state === "pin" ? button("", "固定を解除") : button("pin", "資料を固定") + button("hide", "資料を隠す")}</div>`;
      const extra = (list, label) => list.length ? `<details><summary>${esc(tr(label))} (${list.length})</summary>${list.map(row).join("")}</details>` : "";
      container.innerHTML = rows.length || hidden.length ? `<section class="d-sec"><h4>${I.file}${tr("関連資料")}</h4>${visible.slice(0,3).map(row).join("")}${extra(visible.slice(3),"もっと見る")}${extra(hidden,"非表示")}</section>` : "";
      const append = cards => {
        const section = container.querySelector("[data-document-suggestions]");
        if (section) section.insertAdjacentHTML("beforeend", cards.join(""));
        else container.insertAdjacentHTML("beforeend", `<section class="d-sec" data-document-suggestions><h4>${I.file}${tr("おすすめの資料")}</h4>${cards.join("")}</section>`);
      };
      if (suggestions.length) {
        const cards = suggestions.map(({doc, words, used}) => row({doc, hint: [
          words.length ? tr("共通の言葉　{words}", {words:words.slice(0,3).join(" · ")}) : "",
          used ? tr("似たタスクで使用") : ""
        ].filter(Boolean).join(" · ")}));
        append(cards);
      }
      if (suggestions.length >= 3) return;
      const query = bodyQuery(t);
      if (!query) return;
      apiGetAnswer("/api/task-document-suggestions?" + query).then(({hits}) => {
        if (version !== revision || !container.isConnected || !enabled()) return;
        const extra = bodyMatches(t, db.paths, history, excluded, suggestions, hits);
        if (extra.length) append(extra.map(({doc, snippet}) => row({doc, hint:tr("本文の一致　{text}", {text:snippet})})));
      }).catch(() => {}); // Keep existing links and suggestions available.
    };
    container.onclick = async e => {
      if (!e.target.closest("[data-doc]")) e.stopPropagation();
      const button = e.target.closest("[data-ref-state]");
      if (!button) return;
      button.disabled = true;
      await change(t.id, button.closest("[data-ref-path]").dataset.refPath, { state: button.dataset.refState });
      paint();
    };
    paint();
  }
  function attach(bar, path) {
    if (!documentPath.test(path) || bar.querySelector("[data-related-tasks]")) return;
    const anchor = bar.querySelector(".mdoc-path");
    if (!anchor) return;
    anchor.insertAdjacentHTML("afterend", iconBtn(I.board, tr("関連タスク"), "data-related-tasks"));
    bar.querySelector("[data-related-tasks]").onclick = async () => {
      const dialog = document.createElement("dialog");
      dialog.className = "ask wide";
      dialog.innerHTML = `<form method="dialog"><header class="ask-head"><h3>${tr("関連タスク")}</h3>${closeBtn("data-close", { cls: "", escKey: true, submit: true })}</header><div class="sub" style="overflow-wrap:anywhere">${esc(path.split("/").pop())}</div><div role="status">${tr("読み込み中…")}</div></form>`;
      dialog.onclose = () => dialog.remove();
      dialog.onkeydown = e => e.stopPropagation();
      document.body.append(dialog);
      dialog.showModal();
      const list = dialog.querySelector("[role=status]");
      let db;
      try { db = await catalog(); } catch (error) { list.textContent = error.message; return; }
      if (!dialog.open) return;
      const items = TASKS.flatMap(t => {
        const row = collect(t, db).find(r => r.doc.path === path && r.state !== "hide");
        return row ? [`<p><button type="button" class="btn sm" style="max-width:100%;white-space:normal;height:auto;text-align:start" data-ref-task="${esc(t.id)}">${esc(t.title)} · ${esc(t.id)}</button><br><small class="sub">${esc([...row.reasons].map(k => tr(k)).join(" · "))}</small></p>`] : [];
      });
      list.innerHTML = items.join("") || `<p>${tr("関連タスクはありません")}</p>`;
      list.onclick = async e => {
        const target = e.target.closest("[data-ref-task]");
        if (!target) return;
        dialog.close();
        if (await docEditLeaveOk()) openTask(target.dataset.refTask);
      };
    };
  }
  return { show, change, attach, index, collect };
})();
