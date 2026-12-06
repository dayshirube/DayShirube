/* Bridge — メモ帳の部品（memo-refs.js・memo-history.js）を PC の画面（index.html）とスマホの画面（m.html）の両方で使うための窓口
 * PC: MEMO・PEOPLE・BY_ID・PROJECTS・I・apiGet・toast(文, 種類, 操作)・apply
 * スマホ: M・D（/api/data）・IC・api・toast(文, { err, label, run })・taskById
 * 素の JS（ビルド不要）。memo-refs.js・memo-history.js より先に読み込む。 */
"use strict";

const MDX_IC = {   // スマホの IC に無いアイコン（core/icons.js と同じ絵）
  users: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3"/></svg>',
  file: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
  note: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 3v18M12 8h4M12 12h4"/></svg>',
  target: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/></svg>',
  undo: '<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
};

const MDX = {
  pc: () => typeof MEMO !== "undefined",
  ic: (k) => (typeof I !== "undefined" && I[k]) || (typeof IC !== "undefined" && IC[k]) || MDX_IC[k] || "",
  people() {
    if (typeof PEOPLE !== "undefined") return PEOPLE;
    const src = (typeof D !== "undefined" && D?.people) || [];
    if (MDX._pSrc !== src) { MDX._pSrc = src; MDX._p = src.map((x) => ({ ...x, aliases: [].concat(x.aliases || []), key: x.name })); }
    return MDX._p;
  },
  task: (id) => typeof BY_ID !== "undefined" ? BY_ID[id] : typeof taskById === "function" ? taskById(id) : null,
  projects: () => MDX.pc() ? PROJECTS : D?.projects || [],
  contextProject: () => MDX.pc() ? MDX.task(MEMO.cur?.context?.task)?.project?.id : MDX.task(memoCtx()?.task)?.proj?.id,
  taskData(data) {
    if (MDX.pc()) return apply(data, false);
    D = data; mcache.set("data", D);
  },
  stLabel: (s) => tr({ todo: "未着手", doing: "進行中", waiting: "待ち", done: "完了", dropped: "中止" }[s] || s || ""),
  get: (path) => typeof apiGet === "function" ? apiGet(path) : api(path),
  // 知らせ: kind は "ok"・"err"・"warn"。act は { label, run }
  toast(msg, kind, act) {
    if (MDX.pc()) return toast(msg, kind, act);
    return toast(msg, { ...(kind === "err" ? { err: true } : {}), ...(act || {}) });
  },
  async confirm(msg) {
    if (typeof askOk === "function") return askOk(msg);
    return window.DSUI?.confirm ? DSUI.confirm(msg, { danger: true }) : window.confirm(msg);
  },
  // 今開いているメモ（PC: 書いているメモ。スマホ: 読むシートのメモ）。{ id, text, comments }
  cur: () => MDX.pc() ? MEMO.cur : (typeof M !== "undefined" ? M.memoSheet?.m : null) || null,
  // コメントの印を付ける読む画面
  previewRoot: () => document.querySelector(MDX.pc() ? ".memo-preview" : ".m-sheet-bg .m-md"),
  onMemoPage: () => MDX.pc() ? (typeof route === "function" && route() === "memo") : !!(typeof M !== "undefined" && M.memoSheet?.m),
};
