/* Bridge — メモ帳の @メンバー・タスクのチップ・「タスクにする」・テンプレート（memo.js から呼ぶ）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= @メンバー（people.yaml）・本文のタスク ID（状態つき） =================
const MDR_TASK = /(^|[^A-Za-z0-9_-])([A-Z][A-Z0-9]*-\d+)(?![A-Za-z0-9_-])/g;
let MDR_PRE = { src: null, re: null, map: null };
// @名前（別名も）を探す正規表現。長い名前から順に当てる（メールの a@b は除く）
function mdrPeople() {
  const people = MDX.people();   // PC は PEOPLE、スマホは /api/data の people（memo-host.js）
  if (MDR_PRE.src === people) return MDR_PRE;
  const map = new Map();
  for (const p of people || []) for (const n of [p.name, ...(p.aliases || [])]) if (n && !map.has(n)) map.set(n, p);
  const alt = [...map.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  MDR_PRE = { src: people, map, re: alt ? new RegExp(`(^|[^A-Za-z0-9._%+-])@(${alt})`, "g") : null };
  return MDR_PRE;
}
// 文字列の中の @メンバー・タスク ID を [{from, to, kind, person|task}] で返す
function mdrFind(text) {
  const out = []; const { re, map } = mdrPeople(); let m;
  if (re && text.includes("@")) { re.lastIndex = 0; while ((m = re.exec(text))) { const at = m.index + m[1].length; out.push({ from: at, to: at + 1 + m[2].length, kind: "person", person: map.get(m[2]) }); } }
  MDR_TASK.lastIndex = 0;
  while ((m = MDR_TASK.exec(text))) { const t = MDX.task(m[2]); if (t) { const at = m.index + m[1].length; out.push({ from: at, to: at + m[2].length, kind: "task", task: t }); } }
  return out.sort((a, b) => a.from - b.from);
}
const mdrTip = (t) => `${t.title || ""}（${MDX.stLabel(t.status)}）`;
// 読む画面: @メンバー → メンバーの画面、タスク ID → タスクを開くチップ（コード・リンクの中はそのまま）
function mdrPreview(root) {
  if (!root) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.parentElement.closest("code, pre, a, button") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const t of nodes) {
    const hits = mdrFind(t.data); if (!hits.length) continue;
    const frag = document.createDocumentFragment(); let last = 0;
    for (const h of hits) {
      if (h.from < last) continue;
      frag.append(t.data.slice(last, h.from));
      const b = document.createElement("button"); b.type = "button";
      if (h.kind === "person") { b.className = "mdr-person"; b.dataset.person = h.person.key; b.textContent = t.data.slice(h.from, h.to); b.title = [h.person.name, h.person.role].filter(Boolean).join(" · "); }
      else { b.className = `mdr-task st-${h.task.status}`; b.dataset.openTask = h.task.id; b.dataset.taskOpen = h.task.id; b.dataset.st = MDX.stLabel(h.task.status); b.textContent = h.task.id; b.title = mdrTip(h.task); }
      frag.append(b); last = h.to;
    }
    frag.append(t.data.slice(last)); t.replaceWith(frag);
  }
}

// 書く画面（Toast UI）: @ で候補・@メンバーとタスク ID をチップの見た目に・Ctrl（⌘）+クリックで開く
function mdrCreate() {
  const S = { view: null, menu: null, q: null, items: [], act: 0, from: 0, to: 0, ctx: null };
  const mod = /Mac/.test(navigator.platform) ? "⌘" : "Ctrl";
  function plugin(ctx) {
    S.ctx = ctx; const { Plugin } = ctx.pmState; const { Decoration, DecorationSet } = ctx.pmView;
    const pm = new Plugin({
      props: {
        decorations(state) {
          const decos = [];
          state.doc.descendants((n, pos) => {
            if (n.type.name === "codeBlock") return false;
            if (!n.isText || n.marks.some((mk) => mk.type.name === "code" || mk.type.name === "link")) return true;
            for (const h of mdrFind(n.text)) {
              decos.push(Decoration.inline(pos + h.from, pos + h.to, h.kind === "person"
                ? { class: "mdr-person", "data-mdr-person": h.person.key, title: tr("{0}+クリックで {1} を開く", { 0: mod, 1: h.person.name }) }
                : { class: `mdr-task st-${h.task.status}`, "data-mdr-task": h.task.id, "data-st": MDX.stLabel(h.task.status), title: `${mdrTip(h.task)} — ${tr("{0}+クリックで開く", { 0: mod })}` }));
            }
            return true;
          });
          return DecorationSet.create(state.doc, decos);
        },
        handleClick(view, _pos, ev) {
          if (!(ev.metaKey || ev.ctrlKey)) return false;
          const p = ev.target.closest?.("[data-mdr-person]"); if (p && typeof openPerson === "function") { openPerson(p.dataset.mdrPerson); return true; }
          const t = ev.target.closest?.("[data-mdr-task]"); if (t) { openTask(t.dataset.mdrTask); return true; }
          return false;
        },
      },
      view(v) { S.view = v; return { update: (vv, prev) => { S.view = vv; check(vv, prev); } }; },
    });
    return { wysiwygPlugins: [() => pm] };
  }
  function check(v, prev) {
    const sel = v.state.selection; if (!sel.empty || !v.hasFocus()) { close(); return; }
    const $f = sel.$from; if (!$f.parent.isTextblock || $f.parent.type.name === "codeBlock") { close(); return; }
    const before = $f.parent.textBetween(0, $f.parentOffset, "\n", "￼"); const m = before.match(/(?:^|[^A-Za-z0-9._%+-])[@＠]([^\s@＠]{0,20})$/);
    if (!m) { close(); return; }
    if (S.q == null && prev && prev.doc.eq(v.state.doc)) return;
    const q = m[1].toLowerCase();
    const hits = (MDX.people() || []).filter((p) => !q || [p.name, p.role, ...(p.aliases || [])].join(" ").toLowerCase().includes(q)).slice(0, 8);
    if (!hits.length) { close(); return; }
    S.from = $f.pos - m[1].length - 1; S.to = $f.pos; if (S.q !== q) S.act = 0; S.q = q; S.items = hits; draw();
  }
  function draw() {
    if (!S.menu) {
      S.menu = document.createElement("div"); S.menu.className = "mdb-menu mdl-menu"; S.menu.setAttribute("role", "listbox"); document.body.appendChild(S.menu);
      S.menu.addEventListener("mousedown", (e) => e.preventDefault());
      S.menu.addEventListener("click", (e) => { const b = e.target.closest("[data-mdr-i]"); if (b) pick(+b.dataset.mdrI); });
    }
    S.menu.innerHTML = S.items.map((p, i) => `<button type="button" role="option" class="${i === S.act ? "on" : ""}" aria-selected="${i === S.act}" data-mdr-i="${i}"><span class="mdb-ic">${MDX.ic("users")}</span><span class="mdl-opt"><b>${esc(p.name)}</b>${p.role ? `<small>${esc(p.role)}</small>` : ""}</span></button>`).join("");
    S.menu.hidden = false;
    const c = S.view.coordsAtPos(S.from); const h = S.menu.offsetHeight, w = S.menu.offsetWidth;
    S.menu.style.left = Math.max(8, Math.min(c.left, innerWidth - w - 8)) + "px";
    S.menu.style.top = (c.bottom + 6 + h > innerHeight && c.top - h - 6 > 0 ? c.top - h - 6 : c.bottom + 6) + "px";
  }
  function close() { S.q = null; if (S.menu) S.menu.hidden = true; }
  function pick(i) {
    const p = S.items[i]; if (!p) return; const v = S.view; close();
    const t = v.state.tr.insertText(`@${p.name} `, S.from, S.to);
    v.dispatch(t.setSelection(S.ctx.pmState.TextSelection.create(t.doc, S.from + p.name.length + 2))); v.focus();
  }
  function onKey(e) {
    if (S.q == null || e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { S.act = (S.act + (e.key === "ArrowDown" ? 1 : -1) + S.items.length) % S.items.length; draw(); }
    else if (e.key === "Enter" || e.key === "Tab") pick(S.act);
    else if (e.key === "Escape") close();
    else return;
    e.preventDefault(); e.stopPropagation();
  }
  return {
    plugin,
    attach(_ed, el) { el.addEventListener("keydown", onKey, true); el.addEventListener("focusout", () => setTimeout(() => { if (!S.view?.hasFocus()) close(); }, 150)); },
    refresh() { if (S.view) S.view.dispatch(S.view.state.tr.setMeta("mdr", 1)); },   // タスクの状態が変わったら塗り直す
  };
}

// ================= 「/」の「タスクにする」: 今の行からタスクを作り、行の末尾に ID を付ける =================
const MDR_PROJ = "focus-memo-task-proj";   // 前に選んだ大枠
function mdrTaskDialog(title) {
  return new Promise((resolve) => {
    const projs = MDX.projects().filter((p) => p.status !== "done"); if (!projs.length) { MDX.toast(tr("大枠がありません。先に大枠を作ってください"), "err"); resolve(null); return; }
    const ctxProj = MDX.contextProject(); const last = localStorage.getItem(MDR_PROJ);
    const sel = projs.find((p) => p.id === ctxProj) || projs.find((p) => p.id === last) || projs[0];
    const dlg = document.createElement("dialog"); dlg.className = MDX.pc() ? "ask" : "m-mdr-task-dialog";
    dlg.setAttribute("aria-labelledby", "mdr-task-title");
    dlg.innerHTML = `<form method="dialog"><h3 id="mdr-task-title">${tr("タスクにする")}</h3>
      <label>${tr("タイトル")}<input type="text" name="t" required maxlength="200" value="${esc(title)}"></label>
      <label>${tr("大枠")}<select name="p">${projs.map((p) => `<option value="${esc(p.id)}" ${p === sel ? "selected" : ""}>${esc(p.short || p.name)}</option>`).join("")}</select></label>
      <p class="err" role="alert" hidden></p>
      ${askActions(tr("作る"), { mobile: !MDX.pc() })}</form>`;
    const form = dlg.querySelector("form");
    const error = form.querySelector(".err");
    let created = null, saving = false;
    form.addEventListener("submit", async (e) => {
      if (e.submitter?.value === "cancel") return;
      e.preventDefault();
      const title = form.t.value.trim(), project = form.p.value;
      if (saving || !title) return;
      saving = true;
      error.hidden = true;
      const controls = [...form.elements];
      controls.forEach((el) => { el.disabled = true; });
      try {
        created = await api("/api/task", { action: "add", project, title });
        localStorage.setItem(MDR_PROJ, project);
        dlg.close();
      } catch (ex) {
        error.textContent = tr("タスクを作れませんでした: {0}", { 0: ex.message });
        error.hidden = false;
        controls.forEach((el) => { el.disabled = false; });
        saving = false;
      }
    });
    dlg.addEventListener("cancel", (e) => { if (saving) e.preventDefault(); });
    document.body.appendChild(dlg);
    dlg.addEventListener("close", () => { dlg.remove(); resolve(created); });
    dlg.showModal(); const inp = dlg.querySelector("input"); inp.focus(); inp.select();
  });
}
// md-blocks.js の「/」のメニューに足す項目（S: view・ctx を持つ）
function mdrSlashItems(S) {
  return [{ k: "task", label: tr("タスクにする"), keys: "task todo たすく jira", icon: MDX.ic("target"), run: async () => {
    const v = S.view; const $f = v.state.selection.$from; if (!$f.parent.isTextblock) return;
    const doc = v.state.doc, end = $f.end();
    const text = [...$f.parent.textContent.replace(MDR_TASK, "$1").trim()].slice(0, 200).join("");
    const created = await mdrTaskDialog(text);
    if (!created) { v.focus(); return; }
    MDX.taskData(created.data);
    const id = created.result.id, w = S.view;
    if (w.state.doc === doc || MDX.pc()) {
      const at = w.state.doc === doc ? end : w.state.selection.$from.end();
      const pre = at > 0 && /\S$/.test(w.state.doc.textBetween(Math.max(0, at - 1), at)) ? " " : "";
      w.dispatch(w.state.tr.insertText(`${pre}${id}`, at));
      if (w.dom.isConnected) w.focus();
    }
    MDX.toast(tr("{0} を作りました", { 0: id }), "ok", { label: tr("タスクを開く"), run: () => openTask(id) });
  } }];
}

// ================= テンプレート（空の新しいページで選ぶ）。自分のものは data/memos/templates/*.md =================
const mdrToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
function memoBuiltinTpls(c) {
  const mt = c.context?.kind === "meeting" ? c.context : null; const when = mt ? `${mt.date || mdrToday()} ${mt.time || ""}`.trim() : mdrToday();
  return [
    { key: "minutes", name: tr("議事録"), title: mt?.title || "", text: `- ${tr("日時")}: ${when}\n- ${tr("参加者")}: @\n\n## ${tr("議題")}\n1. \n\n## ${tr("決定事項")}\n- \n\n## ToDo\n- [ ] \n` },
    { key: "decision", name: tr("決定の記録"), text: `> [!NOTE] ${tr("決定")}\n> \n\n- ${tr("決めた日")}: ${mdrToday()}\n- ${tr("決めた人")}: @\n\n## ${tr("背景")}\n\n\n## ${tr("選択肢")}\n| ${tr("案")} | ${tr("良い点")} | ${tr("気になる点")} |\n| --- | --- | --- |\n|  |  |  |\n\n## ${tr("決めたこと・理由")}\n\n` },
    { key: "kpt", name: tr("ふりかえり（KPT）"), text: `- ${tr("期間")}: ${mdrToday()}\n\n## Keep\n- \n\n## Problem\n- \n\n## Try\n- [ ] \n` },
    { key: "design", name: tr("設計メモ"), text: `[TOC]\n\n## ${tr("目的")}\n\n\n## ${tr("背景・前提")}\n\n\n## ${tr("方式")}\n\n\n## ${tr("検討した案")}\n| ${tr("案")} | ${tr("良い点")} | ${tr("気になる点")} |\n| --- | --- | --- |\n|  |  |  |\n\n## ${tr("課題")}\n- [ ] \n` },
  ];
}
function memoTplHtml(c) {
  if (c.id || c.text.trim() || MEMO.mode === "view") return "";   // PC の画面だけ（スマホは mobile/memo.js の memoTplChips）
  const own = (MEMO.tpls || []).map((t) => `<span class="memo-tpl own"><button type="button" data-memo-tpl="own:${esc(t.name)}">${I.file}${esc(t.name)}</button><button type="button" class="memo-tpl-x" data-memo-tpl-del="${esc(t.name)}" aria-label="${tr("テンプレート「{0}」を消す", { 0: t.name })}">${I.x}</button></span>`).join("");
  return `<div class="memo-tpls"><span class="sub">${tr("テンプレート")}</span>${memoBuiltinTpls(c).map((t) => `<button type="button" class="memo-tpl" data-memo-tpl="${t.key}">${I.note}${esc(t.name)}</button>`).join("")}${own}</div>`;
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-memo-tpl]"); const x = e.target.closest?.("[data-memo-tpl-del]");
  if ((!b && !x) || !MDX.pc()) return; const c = MEMO.cur;
  if (x) {
    if (!(await askOk(tr("テンプレート「{0}」を削除しますか？", { 0: x.dataset.memoTplDel })))) return;
    try { const r = await api("/api/memo", { action: "template", name: x.dataset.memoTplDel, text: "" }); MEMO.tpls = r.memo.templates; render(false); } catch (ex) { toast(ex.message, "err"); }
    return;
  }
  if (!b || !c) return;
  const k = b.dataset.memoTpl; const t = k.startsWith("own:") ? (MEMO.tpls || []).find((x) => x.name === k.slice(4)) : memoBuiltinTpls(c).find((x) => x.key === k);
  if (!t) return;
  if (t.title && !c.title) { c.title = t.title; memoChanged("title", c.title); }
  c.text = t.text; MEMO.edText = null; MEMO.edFocus = true; memoChanged("text", c.text); render(false);
});
// Save the current page as a template from the note toolbar.
document.addEventListener("click", async (e) => {
  if (!e.target.closest?.("[data-memo-tpl-save]") || !MEMO.cur?.text.trim()) return;
  const name = await ask({ title: tr("テンプレートに保存"), label: tr("名前"), value: MEMO.cur.title || "", singleLine: true, required: true, maxLength: 40, ok: tr("保存") });
  if (!name) return;
  if ((MEMO.tpls || []).some((t) => t.name === name) && !(await askOk(tr("テンプレート「{0}」を上書きしますか？", { 0: name })))) return;
  try { const r = await api("/api/memo", { action: "template", name, text: MEMO.cur.text }); MEMO.tpls = r.memo.templates; toast(tr("テンプレート「{0}」に保存しました。新しいページで選べます", { 0: name }), "ok"); }
  catch (ex) { toast(tr("保存できませんでした: {0}", { 0: ex.message }), "err"); }
});
