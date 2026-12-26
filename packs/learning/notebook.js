/* Bridge — ノート（学習ノート・教科書）
 * 素の JS（ビルド不要）。/packs.js に本体と同じ名前空間でつながるので、全体を (() => { … })() で包み、ほかのファイル（本体の docs.js・calendar-links.js、lesson.js）が使うものだけ末尾で window に出す。
 * 訳・エスケープ・日付・知らせは部品（DSUI。docs/packs.md の「部品（pack-ui）」）を通す。 */
(() => {
"use strict";
const { t: tr, esc } = DSUI, { parse: pd } = DSUI.date;

// ================= ノート: 科目の地図（理解度）・教科書の章・今日の復習。学ぶのは AI と1対1（/learn） =================
const NB = { imgs: [], data: null, loading: null, subject: localStorage.getItem("focus-nb-subject") || "", topic: null, mapOpen: false };
const NB_LV = ["未", "なんとなく", "説明できる", "教えられる"];
function loadNotebook(force = false) {
  if (NB.loading) return NB.loading;
  if (NB.data && !force) return;
  if (!SERVED) { NB.data = D.learning || { subjects: [], due: [], ready: false }; return; }
  NB.loading = (async () => {
    try { NB.data = await api("/api/learning"); } catch (e) { NB.data = D.learning || { subjects: [], due: [], ready: false }; DSUI.toast(tr("ノートを読めませんでした: {error}", { error: e.message }), { kind: "err" }); }
    NB.loading = null;
    if (route() === "notebook") render(false);
  })();
  return NB.loading;
}
const nbSubject = () => { const ss = NB.data?.subjects || []; return ss.find((s) => s.subject === NB.subject) || ss[0]; };
function selectNotebookSubject(subject) {
  NB.subject = subject;
  NB.topic = null;
  try { localStorage.setItem("focus-nb-subject", subject); } catch {}
}
// ---- 章のページ: 1ページ目は章のファイル、2ページ目からは chapters/NN_項目/MM_話題.md。資料のビューアの上下に、ページをめくる帯を出す ----
const nbChapterPages = (c) => c.pages?.length ? c.pages : [{ path: c.path, title: c.title }];
const nbPageTitle = (p, i) => `${i + 1}. ${p.title}`;
function nbPageOf(path) {
  for (const s of (NB.data || D.learning)?.subjects || []) for (const c of s.chapters || []) {
    const pages = nbChapterPages(c);
    const i = pages.findIndex((p) => p.path === path); if (i >= 0) return { s, c, pages, i };
  }
  return null;
}
async function nbLoadPage(path) {
  const page = nbPageOf(path);
  const dir = (NB.data || D.learning)?.dir;
  if (!dir || (NB.data && page)) return page;
  const prefix = `${dir.replace(/\/+$/, "")}/`;
  if (!path.startsWith(prefix) || !/^[^/]+\/chapters\/.+\.md$/.test(path.slice(prefix.length))) return page;
  await loadNotebook(!page);
  return nbPageOf(path);
}
function nbChapterTree(subject, docs) {
  const byPath = new Map(docs.map((d) => [d.path, d]));
  return subject.chapters.map((c) => {
    const key = `nb|${c.path}`;
    const rows = nbChapterPages(c).map((p, i) => {
      const doc = byPath.get(p.path);
      return docRow({ ...doc, path: p.path, title: nbPageTitle(p, i), rel: doc?.rel || p.path }, 1, false);
    }).join("");
    return `<details class="doc-dir" data-dkey="${esc(key)}" ${DOCS.open.has(key) ? "open" : ""}>
      <summary>${I.note}<span class="dir-n">${esc(c.title)}</span><span class="doc-dir-caret" aria-hidden="true">${I.right}</span></summary>${rows}</details>`;
  }).join("");
}
function nbPagerHtml(path, where) {
  const x = nbPageOf(path); if (!x) return "";
  const { c, pages, i } = x, n = pages.length, prev = pages[i - 1], next = pages[i + 1];
  const tabs = `<div class="nb-pg-tabs">${pages.map((p, k) => {
    const title = esc(nbPageTitle(p, k));
    return `<button type="button" class="nb-pg-tab ${k === i ? "on" : ""}" data-nb-page="${esc(p.path)}" title="${title}" aria-label="${title}"${k === i ? ' aria-current="page"' : ""}>${k + 1}</button>`;
  }).join("")}</div>`;
  const add = `<button type="button" class="btn sm" data-nb-page-add="${esc(c.rel)}" title="${tr("このページから派生した話題・続きを、AI と学んで新しいページにする")}">${tr("{0}次のページを AI と", { 0: I.plus })}</button>`;
  if (where === "top") return `<nav class="nb-pager top" aria-label="${tr("章のページ")}"><span class="nb-pg-book">${I.note}<b>${esc(c.title)}</b></span>${tabs}<span class="sub">${tr("{0} / {1} ページ", { 0: i + 1, 1: n })}</span></nav>`;
  return `<nav class="nb-pager bottom" aria-label="${tr("章のページ")}">
    ${prev ? `<button type="button" class="nb-pg-turn prev" data-nb-page="${esc(prev.path)}"><small>${tr("‹ 前のページ")}</small><b>${esc(prev.title)}</b></button>` : "<span></span>"}
    <div class="nb-pg-mid">${tabs}${!next ? add : ""}</div>
    ${next ? `<button type="button" class="nb-pg-turn next" data-nb-page="${esc(next.path)}"><small>${tr("次のページ ›")}</small><b>${esc(next.title)}</b></button>` : "<span></span>"}</nav>`;
}
// 資料のビューア（docs.js の openDoc）が、本文を出した後に呼ぶ。章のページなら上下に帯を出し、めくった向きに本文を滑らせる
function nbPagerMount(path) {
  const art = drawer.querySelector(".md-body"); if (!art || !nbPageOf(path)) { NB.flip = null; return; }
  art.insertAdjacentHTML("beforebegin", nbPagerHtml(path, "top")); art.insertAdjacentHTML("afterend", nbPagerHtml(path, "bottom"));
  if (NB.flip && !matchMedia("(prefers-reduced-motion: reduce)").matches) art.classList.add("nb-flip-" + NB.flip);
  NB.flip = null;
}
function nbTurn(to) {
  const cur = DOCS.cur?.path, a = nbPageOf(cur), b = nbPageOf(to); if (!b || to === cur) return;
  NB.flip = a && b.c === a.c && b.i < a.i ? "prev" : "next";
  DOCS.stack[DOCS.stack.length - 1] = to;   // めくるのは「戻る」の履歴に積まない（同じ章の中の移動）
  openDoc(to, { push: false });
}
document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const pg = e.target.closest("[data-nb-page]"); if (pg) { e.preventDefault(); nbTurn(pg.dataset.nbPage); return; }
  const ad = e.target.closest("[data-nb-page-add]");
  if (ad) { const x = nbPageOf(DOCS.cur?.path); if (x) { closeDrawer(); nbChat("page", x.s, x.c); } }
});
// ← → でページをめくる（章を開いているときだけ。文字の入力中・編集中は効かない）
document.addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight"].includes(e.key) || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  if (!drawer.classList.contains("open") || !drawer.querySelector(".nb-pager") || e.target.closest?.("input,textarea,select,[contenteditable],.toastui-editor-defaultUI,.monaco-editor")) return;
  const x = nbPageOf(DOCS.cur?.path); const p = x?.pages[x.i + (e.key === "ArrowRight" ? 1 : -1)];
  e.preventDefault(); e.stopImmediatePropagation(); if (p) nbTurn(p.path);
}, true);
const nbDate = (d) => d ? DSUI.date.mdw(d) : "";
// AI と学ぶ（チャット）。ask=知りたいことから / topic=地図の項目から / chapter=章の続き / review=今日の復習
function nbChat(kind, s, x) {
  const due = (NB.data || D.learning)?.due || [];
  const text = kind === "review"
    ? `学習ノートの今日の復習をしたい（${due.length}件: ${due.map((d) => d.title).join("、")}）。/learn の「復習」の手順で、章ごとに確認の問題を出して、答えを見て結果を残して。`
    : kind === "ask"
    ? `/learn で学びたい。知りたいこと: ${x}${NB.imgs.length ? `\n（添付の画像 ${NB.imgs.length}枚も見て、そこに写っていることを踏まえて）` : ""}\n地図（${s?.title || tr("科目")}）の中の位置を最初に示してから、基礎→仕組み→私の現場での例の順に説明して。最後に確認の問題を出して、章に残して。`
    : kind === "topic"
    ? `学習ノート「${s.title}」で「${x.a.title} › ${x.t.title}」を学びたい。/learn の手順で、まず地図の中の位置（まわりの項目とのつながり）を示してから、基礎→仕組み→私の現場での例の順に説明して。最後に確認の問題を出して、章にまとめて。`
    : kind === "notes"
    ? `学習ノート「${s.title}」の未整理の学び（${(s.notes || []).length}件: ${(s.notes || []).map((n) => n.q).join("／")}）を章にまとめたい。/learn の「未整理の学びを章にする」の手順で、既存の章に書き足すか新しい章にするかを決めて、地図の中の位置も示して。`
    : kind === "chapter"
    ? `学習ノートの章「${x.title}」（${x.rel}・${(x.pages || []).length || 1}ページ）の続きを /learn で学びたい。章のページを読んで、まだ書いていない隣の話題か、理解があやしいところを一緒に深めて。書き足すのは /learn の「ページを分ける」に従って、今のページか新しいページに。`
    : kind === "page"
    ? `学習ノートの章「${x.title}」（${x.rel}・今 ${(x.pages || []).length || 1}ページ）に、次のページを /learn で作りたい。章のページを読んで、そこから派生する話題・続きの候補を2〜3個出して、私が選んだものを学んでから、新しいページ（/learn の「ページを分ける」の置き場）に書いて。`
    : `学習ノート「${s?.title || ""}」で学びたい。/learn の手順で、地図と理解度を見て、今の仕事に効く順に今日学ぶところを一緒に決めて。`;
  NB.data = null;   // 終わったら読み直す
  const title = kind === "review" ? tr("復習") : kind === "ask" ? tr("学ぶ: {0}", { 0: x }) : kind === "topic" ? tr("学ぶ: {0}", { 0: x.t.title }) : kind === "chapter" ? tr("学ぶ: {0}", { 0: x.title }) : kind === "page" ? tr("次のページ: {0}", { 0: x.title }) : kind === "notes" ? tr("未整理の学びを章に") : tr("学ぶ: {0}", { 0: s?.title || "" });
  const imgs = kind === "ask" ? NB.imgs : []; if (kind === "ask") NB.imgs = [];
  DSUI.chat(text, { title, images: imgs });
}
function nbAsk() {
  const ta = $("#nbAsk"); let q = ta?.value.trim();
  if (!q && NB.imgs.length) q = tr("この画像に写っていること");
  if (!q) { ta?.focus(); DSUI.toast(tr("知りたいことを書いてください"), { kind: "warn" }); return; }
  try { localStorage.removeItem("focus-nb-ask"); } catch {}
  nbChat("ask", nbSubject(), q);
}
// 「今、何を知りたい？」の画像（Ctrl+V の貼り付け・ドラッグ＆ドロップ・ボタン）。チャットの添付と同じ縮小をして、最初のメッセージに付ける
const nbImgsHtml = () => NB.imgs.map((x, k) => `<span class="chat-thumb"><img src="${esc(x.url)}" alt="">${DSUI.removeButton(tr("外す"), { data: { nbImgDel: k } })}</span>`).join("");
async function nbAddImages(files) {
  for (const f of files) {
    if (NB.imgs.length >= CHAT_IMG_MAX) { DSUI.toast(tr("画像は {0} 枚までです", { 0: CHAT_IMG_MAX }), { kind: "err" }); break; }
    try { NB.imgs.push(await chatImgPrep(f)); } catch (err) { DSUI.toast(err.message, { kind: "err" }); }
  }
  const b = $(".nb-imgs"); if (b) b.innerHTML = nbImgsHtml();
}
document.addEventListener("paste", (e) => {
  if (e.target.id !== "nbAsk") return;
  const files = [...(e.clipboardData?.items || [])].filter((x) => x.kind === "file" && x.type.startsWith("image/")).map((x) => x.getAsFile()).filter(Boolean);
  if (!files.length) return; e.preventDefault(); nbAddImages(files);
});
document.addEventListener("dragover", (e) => { const m = e.target.closest?.(".nb-ask"); if (!m || ![...(e.dataTransfer?.types || [])].includes("Files")) return; e.preventDefault(); m.classList.add("drop"); });
document.addEventListener("dragleave", (e) => { const m = e.target.closest?.(".nb-ask"); if (m && !m.contains(e.relatedTarget)) m.classList.remove("drop"); });
document.addEventListener("drop", (e) => {
  const m = e.target.closest?.(".nb-ask"); if (!m) return; m.classList.remove("drop");
  const files = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith("image/")); if (!files.length) return;
  e.preventDefault(); nbAddImages(files);
});
// The picture of the first screen: a map of a subject (how far each part is learned) with a chapter in front
const NB_WELCOME_ART = `<svg viewBox="0 0 480 320" preserveAspectRatio="xMidYMid meet">
  <path class="wa-path" d="M150 150C120 110 110 90 88 78M150 150c50-60 90-80 140-84M150 150c-20 50-34 74-62 92M150 150c60 0 110-10 160 10M290 66c40 0 70 6 98 26"/>
  <g class="wa-1"><circle class="wa-paper" cx="150" cy="150" r="36"/><circle cx="150" cy="150" r="30" fill="none" stroke="var(--line)" stroke-width="5"/><circle cx="150" cy="150" r="30" fill="none" stroke="var(--accent)" stroke-width="5" stroke-linecap="round" stroke-dasharray="132 188" transform="rotate(-90 150 150)"/><circle cx="150" cy="150" r="13" fill="var(--accent)"/></g><g class="wa-2"><circle class="wa-paper" cx="88" cy="78" r="23"/><circle cx="88" cy="78" r="17" fill="none" stroke="var(--line)" stroke-width="5"/><circle cx="88" cy="78" r="17" fill="none" stroke="#1baf7a" stroke-width="5" stroke-linecap="round" stroke-dasharray="107 107" transform="rotate(-90 88 78)"/><circle cx="88" cy="78" r="7" fill="#1baf7a"/><circle class="wa-paper" cx="290" cy="66" r="26"/><circle cx="290" cy="66" r="20" fill="none" stroke="var(--line)" stroke-width="5"/><circle cx="290" cy="66" r="20" fill="none" stroke="#6250d6" stroke-width="5" stroke-linecap="round" stroke-dasharray="57 126" transform="rotate(-90 290 66)"/><circle cx="290" cy="66" r="8" fill="#6250d6"/><circle class="wa-paper" cx="88" cy="242" r="23"/><circle cx="88" cy="242" r="17" fill="none" stroke="var(--line)" stroke-width="5"/><circle cx="88" cy="242" r="17" fill="none" stroke="#eda100" stroke-width="5" stroke-linecap="round" stroke-dasharray="32 107" transform="rotate(-90 88 242)"/><circle cx="88" cy="242" r="7" fill="#eda100"/><circle class="wa-paper" cx="388" cy="92" r="21"/><circle cx="388" cy="92" r="15" fill="none" stroke="var(--line)" stroke-width="5"/><circle cx="388" cy="92" r="15" fill="none" stroke="var(--accent)" stroke-width="5" stroke-linecap="round" stroke-dasharray="14 94" transform="rotate(-90 388 92)"/><circle cx="388" cy="92" r="6" fill="var(--accent)"/></g>
  <g class="wa-4"><g transform="translate(226 134)"><rect class="wa-paper" width="196" height="146" rx="14"/><rect class="wa-main" x="20" y="22" width="34" height="8" rx="4"/><rect class="wa-ink" x="20" y="40" width="124" height="11" rx="5.5"/><rect class="wa-line" x="20" y="66" width="156" height="7" rx="3.5"/><rect class="wa-line" x="20" y="82" width="140" height="7" rx="3.5"/><rect class="wa-soft" x="20" y="102" width="156" height="26" rx="8"/><circle class="wa-good" cx="36" cy="115" r="6"/><rect class="wa-line" x="50" y="112" width="86" height="7" rx="3.5"/></g></g></svg>`;
document.addEventListener("click", (e) => {
  if (e.target.closest?.("[data-nb-create]")) DSUI.chat(tr("学習ノートを作って。学びたい科目："), { title: tr("学習ノートを作る"), draft: true, beside: true });
});
function viewNotebook() {
  if (typeof NBL !== "undefined" && NBL.path && typeof viewLesson === "function") return viewLesson();   // 章を開いているときは、レッスンの画面（lesson.js）
  loadNotebook();
  const o = NB.data;
  if (!o) return DSUI.loading("cards");
  if (!o.ready || !o.subjects.length) return DSUI.welcome({ art: NB_WELCOME_ART, title: tr("学びたいことを、地図と教科書に"),
    body: tr("科目の全体を地図にして、AI と話しながら章を書きためます。ノートは ~/projects/learning に作ります。"),
    buttons: [{ label: tr("チャットで学習ノートを作る"), icon: "plus", data: { nbCreate: "1" } }],
    steps: [{ title: tr("科目を決める"), body: tr("全体を地図にします") }, { title: tr("AI と学ぶ"), body: tr("分かったことが章になります") }, { title: tr("間をあけて復習する"), body: tr("忘れかけた頃に並びます") }] });
  const s = nbSubject(); const due = o.due || []; const st = o.stats || {};
  let draft = ""; try { draft = localStorage.getItem("focus-nb-ask") || ""; } catch {}
  const chips = o.subjects.length > 1 ? `<div class="ds-chips nb-subjects" role="group" aria-label="${esc(tr("科目"))}">${o.subjects.map((x) => DSUI.chip({ label: x.title, data: { nbSubject: x.subject } }, x.subject === s.subject)).join("")}</div>` : "";
  // 1. 今、何を知りたい？（入口）。疑問の積み残しを候補に
  const sugg = [...(s.open_questions || []).map((q) => ({ q, k: tr("疑問") })),
    ...s.areas.flatMap((a) => (a.topics || []).filter((t) => t.touched && (+t.level || 0) <= 1 && !t.chapter).map((t) => ({ q: tr("{0}とは？（{1}）", { 0: t.title, 1: a.title }), k: tr("仕事で触れた") }))).slice(0, 2)].slice(0, 3);
  // 候補の見出しは本文だけ（「→ 章に書いた」などの経緯は外し、全文はホバーで）
  const suggLab = (q) => q.split(/\s*→/)[0].trim();
  const ask = `<section class="panel nb-ask reveal" style="--i:1">
    <h2 class="nb-ask-h">${tr("今、何を知りたい？")}</h2>
    <textarea id="nbAsk" class="nb-ask-ta" rows="2" placeholder="${tr("例: ローカルの state をリモートに渡す方法を色々知りたい／Private Endpoint とサービスエンドポイントの違いは？")}">${esc(draft)}</textarea>
    <div class="nb-ask-bar chat-actions">${folderPickHtml("#nbAsk", { compact: true, images: "data-nb-attach" })}<button class="btn primary chat-action-icon" data-nb-ask aria-label="${tr("AI と学ぶ")}" data-tip="${tr("AI と学ぶ|Ctrl+Enter でも始められます")}">${I.send}</button></div>
    <div class="chat-imgs nb-imgs">${nbImgsHtml()}</div>
    ${sugg.length ? `<div class="nb-sugg"><span class="sub">${tr("候補:")}</span>${sugg.map((x) => `<button class="nb-sugg-b" data-nb-sugg="${esc(suggLab(x.q))}" title="${esc(x.k)}: ${esc(x.q)}">${esc(suggLab(x.q))}</button>`).join("")}</div>` : ""}</section>`;
  // 2. 進み具合
  const stat = (v, l, sub = "") => `<div class="nb-stat"><b>${v}</b><span>${l}</span>${sub ? `<small>${sub}</small>` : ""}</div>`;
  const okN = (s.count[2] || 0) + (s.count[3] || 0);
  const stats = `<section class="nb-stats reveal" style="--i:2">${stat(st.chapters || 0, tr("教科書の章"), st.chapters_week ? tr("今週 +{0}", { 0: st.chapters_week }) : "")}${stat(st.reviews_week || 0, tr("今週の復習"))}${stat(`${st.streak || 0}<em>${tr("日")}</em>`, tr("続いている"), st.today ? tr("今日も学んだ") : st.streak ? tr("今日はまだ") : "")}${stat(`${okN}<em>/${s.topics}</em>`, tr("説明できる項目"))}</section>`;
  // 3. 今日の復習
  const dueHtml = due.length ? `<section class="panel nb-due has reveal" style="--i:3"><div class="panel-head"><h2>${tr("{0}今日の復習", { 0: I.clock })} <span class="count">${due.length}</span></h2><button class="btn sm primary" data-nb-learn="review">${tr("{0}復習する（15分）", { 0: I.users })}</button></div>
      ${due.map((d) => `<button class="nb-ch" data-nbl-open="${esc(d.path)}"><b>${esc(d.title)}</b><small>${esc(d.subject_title)}${d.late ? tr(" · {0}日遅れ", { 0: d.late }) : ""}</small></button>`).join("")}</section>` : "";
  // 4'. 作業中に聞いたこと（未整理の学び）。どの会話からでも learn-note で溜まり、ここから章にまとめる
  const notes = s.notes || [];
  const inbox = notes.length ? `<section class="panel nb-inbox reveal" style="--i:3"><div class="panel-head"><h2>${tr("{0}あとで章にする", { 0: I.plus })} <span class="count">${notes.length}</span></h2><span class="sub">${tr("作業中の会話で聞いたこと")}</span><button class="btn sm primary" data-nb-learn="notes">${tr("{0}章にまとめる", { 0: I.users })}</button></div>
      ${notes.slice(0, 6).map((n) => `<div class="nb-note"><b>${esc(n.q)}</b>${n.gist ? `<span>${esc(n.gist)}</span>` : ""}<small>${esc(nbDate(n.date))}${n.from ? ` · ${esc(n.from)}` : ""}</small></div>`).join("")}${notes.length > 6 ? `<div class="sub" style="padding:4px 12px">${tr("ほか {0}件", { 0: notes.length - 6 })}</div>` : ""}</section>` : "";
  // 4. The textbook (cards, shelves, search): shelf.js
  const book = `<section class="nb-book"><div class="nb-sec-h"><h2>${tr("{0}教科書", { 0: I.note })}</h2><span class="sub">${tr("{0} · {1}章", { 0: esc(s.title), 1: s.chapters.length })}</span></div>
    ${s.chapters.length ? nbShelfHtml(s) : DSUI.empty({ icon: '<svg viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/></svg>', body: tr("まだ章はありません。上の「今、何を知りたい？」から学ぶと、最初の章ができます") })}</section>`;
  // 5. 地図（畳んでおく）
  const sel = NB.topic && s.areas.flatMap((a) => (a.topics || []).map((t) => ({ a, t }))).find((x) => x.t.id === NB.topic);
  const detail = sel ? (() => { const { a, t } = sel; const lv = +t.level || 0;
    return `<div class="nb-detail"><div class="nb-detail-h"><b>${esc(t.title)}</b><span class="sub">${esc(a.title)}</span></div>
      ${t.why ? `<p class="nb-why">${tr("仕事では: {0}", { 0: esc(t.why) })}</p>` : ""}
      <div class="nb-lvset" role="group" aria-label="${tr("理解度")}">${NB_LV.map((l, i) => `<button class="${i === lv ? "on" : ""} lv${i}" data-nb-level="${i}" title="${tr("理解度を「{0}」にする", { 0: tr(l) })}">${tr(l)}</button>`).join("")}</div>
      <div class="nb-links">${t.chapter ? `<button class="btn sm" data-doc="${esc(o.dir + "/" + t.chapter)}">${tr("{0}章を読む", { 0: I.note })}</button>` : ""}${(t.refs || []).map((r) => `<button class="btn sm" data-doc="${esc(r)}" title="${esc(r)}">${I.file}${esc(r.split("/").pop().replace(/\.md$/, ""))}</button>`).join("")}</div>
      <button class="btn primary sm" data-nb-learn="topic">${tr("{0}この項目を AI と学ぶ", { 0: I.users })}</button></div>`; })() : "";
  const areaRows = (s.areas_sum || []).map((a) => { const area = s.areas.find((x) => x.id === a.id) || {};
    return `<div class="nb-arow"><div class="nb-arow-h">${nbShelfHas(s, a.title) ? `<button type="button" class="nb-arow-b" data-nb-area="${esc(a.title)}" aria-pressed="${nbShelfArea(s) === a.title}" title="${esc(tr("この分野の章だけを出す"))}">${esc(a.title)}</button>` : `<b>${esc(a.title)}</b>`}<span class="sub">${tr("説明できる {0}/{1}", { 0: a.ok, 1: a.n })}</span></div>
      <div class="nb-abar"><i class="ok" style="width:${a.n ? (a.ok / a.n) * 100 : 0}%"></i><i class="touched" style="width:${a.n ? ((a.touched - a.ok) / a.n) * 100 : 0}%"></i></div>
      ${NB.mapOpen ? `<div class="nb-topics">${(area.topics || []).map((t) => `<button class="nb-topic lv${+t.level || 0} ${sel?.t === t ? "on" : ""}" data-nb-topic="${esc(t.id)}" title="${esc(tr(NB_LV[+t.level || 0]))}${t.why ? "｜" + esc(t.why) : ""}">${t.chapter ? I.note : ""}${esc(t.title)}</button>`).join("")}</div>` : ""}</div>`; }).join("");
  const map = `<section class="panel nb-map reveal" style="--i:4"><div class="panel-head"><h2>${tr("{0}全体の地図", { 0: I.target })}</h2><button class="btn sm" data-nb-map>${NB.mapOpen ? tr("項目を隠す") : tr("項目も見る")}</button></div>
    <p class="sub nb-map-note">${tr("今学んでいることが、{0} 全体のどこかを見るためのもの。緑＝説明できる、オレンジ＝仕事で触れた（なんとなく）、灰＝まだ", { 0: esc(s.title) })}</p>
    ${detail}<div class="nb-arows">${areaRows}</div></section>`;
  const side = `${dueHtml}${map}
    <section class="panel reveal" style="--i:5"><div class="panel-head"><h2>${tr("{0}学習ログ", { 0: I.log })}</h2>${s.questions ? `<button class="btn sm" data-doc="${esc(s.questions)}">${tr("{0}疑問の積み残し", { 0: I.alert })}</button>` : ""}</div>
      ${s.logs.length ? s.logs.map((l) => `<button class="nb-ch" data-doc="${esc(l.path)}"><b>${esc(nbDate(l.date))}</b></button>`).join("") : DSUI.empty({ icon: false, body: tr("まだありません") })}</section>`;
  return chips + `
  <div class="nb-layout">
    <div class="nb-main">${ask}${stats}${inbox}${book}</div>
    <div class="stack" style="gap:20px">${side}</div>
  </div>`;
}
document.addEventListener("click", async (e) => {
  if (!(e.target instanceof Element)) return; const el = e.target;
  const sb = el.closest("[data-nb-subject]"); if (sb) { selectNotebookSubject(sb.dataset.nbSubject); render(false); return; }
  const tp = el.closest("[data-nb-topic]"); if (tp) { NB.topic = NB.topic === tp.dataset.nbTopic ? null : tp.dataset.nbTopic; render(false); return; }
  const lv = el.closest("[data-nb-level]");
  if (lv) { const s = nbSubject(); if (!SERVED) { DSUI.toast(tr("理解度の変更は serve 経由で使えます"), { kind: "err" }); return; }
    try { NB.data = await api("/api/learning", { action: "level", subject: s.subject, topic: NB.topic, level: +lv.dataset.nbLevel }); DSUI.toast(tr("理解度を「{0}」にしました", { 0: tr(NB_LV[+lv.dataset.nbLevel]) })); render(false); } catch (ex) { DSUI.toast(tr("変えられませんでした: {error}", { error: ex.message }), { kind: "err" }); } return; }
  const ln = el.closest("[data-nb-learn]");
  if (ln) { const s = nbSubject(); const k = ln.dataset.nbLearn;
    if (k === "topic") { const x = s.areas.flatMap((a) => (a.topics || []).map((t) => ({ a, t }))).find((y) => y.t.id === NB.topic); if (x) nbChat("topic", s, x); }
    else nbChat(k, s); return; }
  if (el.closest("[data-nb-ask]")) { nbAsk(); return; }
  if (el.closest("[data-nb-attach]")) { chatPickClose(); const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/png,image/jpeg,image/gif,image/webp"; inp.multiple = true; inp.onchange = () => nbAddImages([...inp.files]); inp.click(); return; }
  const di = el.closest("[data-nb-img-del]"); if (di) { NB.imgs.splice(+di.dataset.nbImgDel, 1); const b = $(".nb-imgs"); if (b) b.innerHTML = nbImgsHtml(); return; }
  const sg = el.closest("[data-nb-sugg]"); if (sg) { const ta = $("#nbAsk"); if (ta) { ta.value = sg.dataset.nbSugg; ta.focus(); try { localStorage.setItem("focus-nb-ask", ta.value); } catch {} } return; }
  if (el.closest("[data-nb-map]")) { NB.mapOpen = !NB.mapOpen; if (!NB.mapOpen) NB.topic = null; render(false); return; }
  const chb = el.closest("[data-nb-chapter]"); if (chb) { const s = nbSubject(); const c = s.chapters.find((x) => x.rel === chb.dataset.nbChapter); if (c) nbChat("chapter", s, c); return; }
});
window.addEventListener("hashchange", () => {
  if (route() === "notebook") loadNotebook(true);
});
document.addEventListener("input", (e) => { if (e.target.id === "nbAsk") { try { localStorage.setItem("focus-nb-ask", e.target.value); } catch {} } });
document.addEventListener("keydown", (e) => { if (e.target.id === "nbAsk" && e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); nbAsk(); } });

// 学習パックの画面を本体に足す（features/packs.js の packView）
packView({ route: "notebook", title: "ノート", render: viewNotebook, after: "memo",
  icon: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5M9 8h7M9 11.5h5"/>' });

// 今日の画面の右の列に「今日の復習」の欄を足す（features/packs.js の packSlotAdd）
// 自分時間の右の列にも同じ欄を出す（1分ごとに描き直す画面なので、出てくるときの動きは付けない）
const nbDueCard = (reveal) => D.learning?.due?.length ? `<section class="panel ${reveal ? "reveal " : ""}nb-due has" style="--i:4"><div class="panel-head"><h2>${I.note}${tr("今日の復習")} <span class="count">${D.learning.due.length}</span></h2><button class="btn sm primary" data-nb-learn="review">${I.users}${tr("復習する（15分）")}</button></div><div class="sub">${D.learning.due.slice(0, 4).map((d) => esc(d.title)).join("、")}${D.learning.due.length > 4 ? " ほか" : ""}</div></section>` : "";
packSlotAdd("today.side", () => nbDueCard(true));
packSlotAdd("today.personal.side", () => nbDueCard(false));

// ほかのファイルが使うもの（本体の docs.js・calendar-links.js、lesson.js）
Object.assign(window, { NB, nbSubject, selectNotebookSubject, nbPageTitle, nbPageOf, nbLoadPage, nbChapterTree, nbPagerMount, nbDate, nbChat, viewNotebook });
})();
