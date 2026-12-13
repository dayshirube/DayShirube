/* Remember small fingerprints of linked work on this device, never chat bodies or document contents. */
"use strict";
const chatCatchup = (() => {
  const cache = new WeakMap();
  const fingerprint = value => chatDelegateId("", "snapshot", JSON.stringify(value ?? null)).slice(0,16);
  function show(p) {
    const slot = $(`.chat-main[data-pane="${CH.panes.indexOf(p)}"] .ct-catch`);
    if (!slot) return;
    const snapshot = cache.get(p);
    const n = snapshot?.sid === p.cur ? snapshot.rows.length : 0;
    slot.hidden = !n;
    if (n) slot.innerHTML = `<button class="ds-btn sm ghost" data-ct-open="changes">${I.refresh}${tr("前回から変わった{count}件", {count:n})}${I.right}</button>`;
  }
  async function read(p) {
    const sid = p.cur, msgs = p.msgs;
    if (!sid || !msgs.length || route() !== "chat") return;
    const snapshot = { sid, rows: [] };
    cache.set(p, snapshot);
    const old = chatTools.stored("seen", sid) || {};
    const tasks = new Set(), docs = new Set();
    if (p.task) tasks.add(p.task);
    for (const m of msgs) {
      if (["user","assistant"].includes(m.role)) {
        for (const id of String(m.text || "").match(CIN_TASK_RE) || []) tasks.add(id);
        for (const [, code, link] of String(m.text || "").matchAll(/\x60([^\x60\n]+\/[^\x60\n]+)\x60|\[[^\]]*\]\(([^)\n]+)\)/g)) {
          const s = code || link;
          if (s && CHAT_DOC_RE.test(s)) docs.add(chatLocalFile(s, chatCwd(p))?.path);
        }
      }
      if (m.path && CHAT_DOC_RE.test(m.path)) docs.add(m.path);
    }
    const next = {};
    for (const id of [...tasks].slice(-60)) {
      const t = BY_ID[id];
      if (!t) continue;
      const data = { status:t.status, due:t.due || "", next:fingerprint(t.next_action), log:fingerprint(t.log?.at(-1)) };
      next[id] = data;
      const prev = old[id];
      if (!prev) continue;
      const changes = [];
      if (data.status !== prev.status) changes.push(tr(STATUS[prev.status] || "状態") + " → " + tr(STATUS[data.status] || "状態"));
      if (data.due !== prev.due) changes.push(tr("期限") + " " + (prev.due || "—") + " → " + (data.due || "—"));
      if (data.next !== prev.next) changes.push(tr("次の一手") + " · " + (t.next_action || "—"));
      if (data.log !== prev.log) changes.push(tr("進捗ログ") + " · " + (t.log?.at(-1)?.note || "—"));
      if (changes.length) snapshot.rows.push({id, title: id + " " + t.title, changes});
    }
    docs.delete(undefined);
    if (docs.size) {
      if (SERVED) await docsLoadCatalog();
      if (cache.get(p) !== snapshot || p.cur !== sid || p.msgs !== msgs) return;
      for (const path of [...docs].slice(-40)) {
        const doc = DOCS.catalog?.docs?.find(d => d.path === path);
        const key = "doc:" + fingerprint(path);
        if (!doc?.mtime) { if (old[key]) next[key] = old[key]; continue; }
        next[key] = fingerprint([doc.mtime, doc.ts, doc.size]);
        if (old[key] && old[key] !== next[key]) snapshot.rows.push({path, title:doc.title || chatBaseName(path), changes:[tr("資料を更新") + " · " + doc.mtime]});
      }
    }
    chatTools.stored("seen", sid, next);
    show(p);
  }
  function changes({p,body}) {
    const snap = cache.get(p);
    const rows = snap?.sid === p.cur ? snap.rows : [];
    body.innerHTML = rows.length ? rows.map(r => `<button type="button" class="ct-item" ${r.id ? "data-task" : "data-doc"}="${esc(r.id || r.path)}">
      ${r.id ? I.checks : I.file}<span>${esc(r.title)}${r.changes.map(x => `<small>${esc(x)}</small>`).join("")}</span></button>`).join("") :
      DSUI.empty({ icon: I.refresh, title: tr("変更はありません") });
  }
  return {read,show,changes};
})();
