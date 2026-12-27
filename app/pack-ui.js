/* DayShirube — パックの画面の部品（DSUI）。本体と同じ見た目・動きで、世界観をそろえる。
 * 同じファイルを2か所で使う:
 *   枠の中のパック … <script src="/pack-sdk.js"></script><script src="/pack-ui.js"></script> と /pack-ui.css
 *   本体の画面（標準パック）… index.html が読み込み済み。見た目は ui-parts.css、訳・知らせ・確かめるは本体のもの（js/core/ui-host.js）
 * 枠の中（sandbox）では <form> の送信と alert()・confirm() が使えないので、確かめるのは DSUI.confirm・DSUI.dialog、知らせは DSUI.toast。
 * パックは本体の内部（tr・esc・pd・toast など）を直接呼ばず、ここを通す。約束の版は DSUI.version。使い方は docs/packs.md の「部品（pack-ui）」。 */
"use strict";
(() => {
  const VERSION = 1;
  const host = () => window.DSUI_HOST || null;   // 本体の画面なら js/core/ui-host.js が置く。読むのは呼ばれたとき
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fill = (text, values = {}) => String(text).replace(/\{(\w+)\}/g, (k, n) => Object.hasOwn(values, n) ? values[n] : k);

  // ---------- Translation inside a pack frame ----------
  // The app names the frame after its display language. A pack that ships a table calls
  //   DSUI.translate?.({ en: { "追加": "Add", "{0}件の記事": "{0} articles" } })
  // and keeps writing its screen in Japanese: text and labels are replaced as they appear, before they are painted.
  // A language without its own table reads English. A pack without a table stays as it is.
  // Put translate="no" on anything a person or an AI wrote. A value may be a function of the captured parts.
  const JA = /[ぁ-んァ-ヶ一-龥々]/, LANG_NAME = /^dayshirube-lang=([a-z]{2}(?:-[A-Za-z]{2,4})?)$/;
  const LANG_ATTRS = ["title", "aria-label", "placeholder", "alt", "label", "data-tip"];
  const lang = LANG_NAME.exec(window.name)?.[1] || "ja";
  // Words that pack-ui.js and pack-blocks.js show by themselves
  const PARTS_EN = {
    "閉じる": "Close", "外す": "Remove",
    "再生": "Play", "再生位置": "Position", "速さ": "Speed", "大きく表示": "View larger", "消音": "Mute", "前の手順": "Previous step", "次の手順": "Next step", "もう一度": "Again", "止める": "Pause",
    "元の大きさに戻す": "Back to normal size", "AI の解説": "AI explains", "自分への関係": "What it means for me", "AI の見立て": "AI’s view", "発表の要点": "Key points to present", "メモ": "Notes",
    "前のスライド": "Previous slide", "次のスライド": "Next slide", "{0}枚目": "Slide {0}", "← → で送れます": "Use ← → to move", "立体の図": "3D figure", "ドラッグで回せます": "Drag to turn",
    "図を描いています…": "Drawing the figure…", "動画を開く": "Open video", "1問だけ": "One question", "式を確かめてください": "Check the formula", "この部品は読み込めませんでした": "Couldn’t load this part",
    "前の月": "Previous month", "月を選ぶ": "Choose month", "前の年": "Previous year", "次の年": "Next year", "今月に戻る": "Back to this month", "次の月": "Next month", "今日": "Today", "日付": "Date", "日付なし": "No date", "時": "Hour", "分": "Minute", "現在": "Now", "時刻を設定": "Set time", "時刻なし": "No time", "分類": "Category", "元に戻す": "Undo",
    "キャンセル": "Cancel", "読み込み中…": "Loading…", "保存中…": "Saving…", "{0}を入力してください": "Enter {0}", "減らす": "Less", "増やす": "More", "本体の窓口（/pack-sdk.js）を読み込んでください": "Load the app’s interface (/pack-sdk.js)", "コピーできませんでした": "Couldn’t copy",
    "コピーしました": "Copied",
  };
  let words = null, rules = [];
  const dates = () => {
    const at = (y, m, d, opts) => new Date(+y, m - 1, +d).toLocaleDateString(lang, opts), long = { year: "numeric", month: "short", day: "numeric" }, year = new Date().getFullYear();
    return [[/^(\d{4})年(\d{1,2})月(\d{1,2})日[（(].[）)]$/, (y, m, d) => at(y, m, d, { ...long, weekday: "short" })], [/^(\d{4})年(\d{1,2})月(\d{1,2})日$/, (y, m, d) => at(y, m, d, long)],
      [/^(\d{4})年(\d{1,2})月$/, (y, m) => at(y, m, 1, { year: "numeric", month: "short" })], [/^(\d{1,2})月(\d{1,2})日[（(].[）)]$/, (m, d) => at(year, m, d, { month: "short", day: "numeric" })],
      [/^(\d{1,2})月(\d{1,2})日$/, (m, d) => at(year, m, d, { month: "short", day: "numeric" })], [/^(\d{1,2})月$/, (m) => at(year, m, 1, { month: "short" })], [/^([+-]?[\d,.]+)円$/, (n) => n.replace(/^([+-]?)/, "$1¥")],
      [/^(\d{1,2}:\d{2})〜(\d{1,2}:\d{2})(?:\s+([\s\S]+))?$/, (a, b, rest) => `${a}–${b}${rest ? " " + rest : ""}`], [/^([^:]+?)\s(\d{1,2}:\d{2}〜\d{1,2}:\d{2}.*)$/, (name, rest) => name + " " + rest],
      [/^(.+) ([¥$]?[\d,.]+%?)$/, (name, n) => name + " " + n, 0]];
  };
  function say(text) {
    if (!words || !JA.test(text)) return text;
    const [, lead, body, tail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text), key = body.replace(/\s+/g, " ");
    const tidy = (x) => JA.test(x) ? x : x.replace(/、/g, ", ").replace(/〜/g, "–").replace(/（(.*?)）/g, " ($1)").trim();   // marks around figures
    const put = (to, parts = []) => typeof to === "function" ? to(...parts) : to.replace(/\{(\d+)\}/g, (k, n) => parts[n] ?? k);
    if (words.has(key)) return lead + put(words.get(key)) + tail;
    for (const { re, to, weak, solid } of rules) {
      if (solid < 60 && body.includes("\n")) continue;   // a short pattern must not join the lines of a report
      const m = re.exec(body); if (!m) continue;
      const parts = m.slice(1).map((x) => x && tidy(say(x)));
      if (weak && parts.some((x) => JA.test(x))) continue;   // a short pattern such as "{0}件" must not swallow a whole sentence
      return lead + put(to, parts) + tail;
    }
    // An arrow or a mark next to known words: "費用 →"
    const marked = /^((?:[▶▷●○◆◇✓✕×←+＋Ⅱ•・]\s*)*)([\s\S]+?)((?:\s*[→↗↘↓↑›…▾])*)$/.exec(key);
    if (marked && (marked[1] || marked[3])) { const said = say(marked[2]); if (said !== marked[2]) return lead + marked[1].replace(/・\s*/, "· ") + said + marked[3] + tail; }
    // Lines, sentences and lists put together from known pieces
    for (const [cut, glue, loose] of [[/\n/, "\n", 1], [/ ?／ ?/, " / ", 1], [/ [·・] /, " · ", 1], [/　/, " ", 1], [/[:：] /, ": ", 1], [/(?<=。)/, " "], [/ \/ /, " / "], [/・/, ", "], [/、/, ", "]]) {
      const pieces = body.split(cut); if (pieces.length < 2) continue;
      const said = pieces.map((x) => { const to = say(x).trim(); return to === x.trim() && /。$/.test(to) && say(to.slice(0, -1)) !== to.slice(0, -1) ? say(to.slice(0, -1)) + "." : to; });
      if (loose ? said.some((x, i) => x !== pieces[i].trim()) : said.every((x) => !JA.test(x))) return lead + said.join(glue) + tail;
    }
    return text;
  }
  function sayNode(node) {
    if (node.nodeType === 3) {
      const tag = node.parentElement;
      if (!tag || !/[ぁ-んァ-ヶ一-龥々]|\d〜/.test(node.data) || tag.closest('[translate="no"], script, style, textarea, [contenteditable]')) return;
      // A line break in the source of a page is only a space, unless the style keeps it
      const text = /\S\s*\n\s*\S/.test(node.data) && !/^(pre|break)/.test(getComputedStyle(tag).whiteSpace) ? node.data.replace(/\s*\n\s*/g, " ") : node.data;
      const said = JA.test(text) ? say(text) : text.replace(/〜/g, "–"); if (said === text) return;
      if (tag.tagName === "OPTION" && !tag.hasAttribute("value")) tag.setAttribute("value", tag.text);   // the saved value stays as the pack wrote it
      node.data = said;
    } else if (node.nodeType === 1) {
      if (node.closest('[translate="no"]')) return;
      for (const name of LANG_ATTRS) { const was = node.getAttribute(name); if (was && JA.test(was)) { const said = say(was); if (said !== was) node.setAttribute(name, said); } }
      if (!/^(SCRIPT|STYLE|TEXTAREA)$/.test(node.tagName)) node.childNodes.forEach(sayNode);
    }
  }
  function translate(tables) {
    if (host() || lang === "ja") return false;
    const table = tables[lang] || tables.en; if (!table) return false;
    words ||= new Map();
    const all = { ...(tables[lang] && lang !== "en" ? {} : PARTS_EN), ...table };
    for (const [from, to] of Object.entries(all)) if (/^・ ?./.test(from) && typeof to === "string") all[from.replace(/^・ ?/, "")] ??= to.replace(/^· ?/, "");   // the same words when the mark was cut off
    for (const [from, to] of Object.entries(all)) {
      words.set(from, to);
      if (!/\{\d+\}/.test(from)) continue;
      const solid = from.replace(/\{\d+\}/g, "").length, order = [...from.matchAll(/\{(\d+)\}/g)].map((m) => +m[1]);
      const re = new RegExp("^" + from.split(/\{\d+\}/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")).join(solid < 5 ? "([\\s\\S]+?)" : "([\\s\\S]*?)") + "$");
      rules.push({ re, solid, weak: solid < 5, to: order.every((n, i) => n === i) ? to : (...got) => { const by = []; order.forEach((n, i) => { by[n] = got[i]; }); return typeof to === "function" ? to(...by) : to.replace(/\{(\d+)\}/g, (k, n) => by[n] ?? k); } });
    }
    rules = [...rules.filter((x) => !x.own), ...dates().map(([re, to, solid = 99]) => ({ re, to, solid, weak: !solid, own: 1 }))].sort((a, b) => b.solid - a.solid);
    document.documentElement.lang = tables[lang] ? lang : "en";
    if (!translate.on) {
      translate.on = new MutationObserver((list) => { for (const m of list) m.type === "childList" ? m.addedNodes.forEach(sayNode) : sayNode(m.target); });
      translate.on.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: LANG_ATTRS });
    }
    sayNode(document.documentElement);
    return true;
  }
  const t = (text, values) => host()?.t ? host().t(text, values || {}) : fill(words?.has(text) && typeof words.get(text) === "string" ? words.get(text) : say(fill(text, values)), values);   // 画面の言葉（本体の言語に合わせて訳す）
  const locale = () => host()?.locale?.() || (words ? lang : "ja-JP");
  const ICON = {
    down: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
    up: '<svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg>',
    left: '<svg viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></svg>',
    right: '<svg viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    minus: '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    refresh: '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5"/></svg>',
    inbox: '<svg viewBox="0 0 24 24"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.8 1.1z"/></svg>',
    // Same shapes as app/js/core/icons.js, so an action looks the same in the app and in a pack
    edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>',
    copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
    eye: '<svg viewBox="0 0 24 24"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    undo: '<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>',
    external: '<svg viewBox="0 0 24 24"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
  };
  const svg = (icon) => !icon ? "" : String(icon).startsWith("<svg") ? icon : ICON[icon] || "";

  // 日付（YYYY-MM-DD の文字列と Date の行き来。時差でずれないよう手元の日付で数える）
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => { if (!s) return null; const [y, m, d] = String(s).slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d || 1); };
  const addDays = (d, n) => { const x = typeof d === "string" ? parse(d) : new Date(d); x.setDate(x.getDate() + n); return typeof d === "string" ? iso(x) : x; };
  const localToday = () => iso(new Date());
  const ym = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  const asDate = (d) => typeof d === "string" ? parse(d) : d;
  // 画面に出す日付: md → 12/3、weekday → 木（en は Thu。width は short・narrow・long）、mdw → 12/3（木）、title → 12月3日（木）（en は Thu, Dec 3）
  const weekday = (d, width = "short") => asDate(d).toLocaleDateString(locale(), { weekday: width });
  const md = (d) => { const x = asDate(d); return `${x.getMonth() + 1}/${x.getDate()}`; };
  const ja = () => locale().startsWith("ja");
  const date = Object.freeze({ today: localToday, iso, parse, addDays, md, weekday,
    mdw: (d) => ja() ? `${md(d)}（${weekday(d)}）` : `${weekday(d)} ${md(d)}`,
    title: (d) => { const x = asDate(d); return ja() ? `${x.getMonth() + 1}月${x.getDate()}日（${weekday(x, "narrow")}）` : x.toLocaleDateString(locale(), { weekday: "short", month: "short", day: "numeric" }); },
    format: (d, opts = { month: "numeric", day: "numeric" }) => asDate(d).toLocaleDateString(locale(), opts) });
  const dataAttrs = (data) => Object.entries(data || {}).map(([k, v]) => ` data-${esc(k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()))}="${esc(v)}"`).join("");

  // 本体の色・角丸・文字を受け取って当てる（ライト・ダーク・着せ替え・文字の大きさ）。開いている間に本体の見た目が変わっても当て直す。本体の画面では何もしない
  const STYLE_KEY = /^--[a-z0-9-]{1,30}$/;
  const applyStyle = (st) => {
    const root = document.documentElement;
    for (const [k, v] of Object.entries(st || {})) if (STYLE_KEY.test(k) && typeof v === "string") v ? root.style.setProperty(k, v) : root.style.removeProperty(k);
    root.toggleAttribute("data-chat-room", !!root.style.getPropertyValue("--chat-room"));   // the chat covers the bottom of this frame (pack-ui.css)
  };
  let themeOn = false;
  async function theme() {
    if (host() || typeof DayShirube === "undefined") return;
    if (!themeOn) {
      themeOn = true;
      addEventListener("message", (e) => { if (e.source === parent && e.data?.dayshirube === 1 && e.data.style) applyStyle(e.data.style); });
    }
    try { applyStyle(await DayShirube.call("ui.style")); } catch {}
  }

  // 開いているメニューは1つだけ。外を押す・Esc で閉じる
  let openPick = null;
  const closePick = () => { if (!openPick) return; openPick.classList.remove("open"); openPick.querySelector(".ds-pick-btn")?.setAttribute("aria-expanded", "false"); openPick = null; };
  addEventListener("pointerdown", (e) => { if (openPick && !openPick.contains(e.target)) closePick(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") closePick(); });
  function toggle(root) {
    const was = openPick === root; closePick(); if (was) return;
    const panel = root.closest(".ds-modal > [role=dialog]");
    if (panel) {
      const bounds = panel.getBoundingClientRect(), box = root.getBoundingClientRect();
      const above = box.top - bounds.top, below = bounds.bottom - box.bottom;
      root.classList.toggle("up", above > below);
      root.querySelector(".ds-pick-menu").style.maxHeight = Math.min(380, Math.max(above, below) - 16) + "px";
    }
    root.classList.add("open"); root.querySelector(".ds-pick-btn").setAttribute("aria-expanded", "true"); openPick = root;
    (root.querySelector(".ds-pick-opt.on, .ds-month-grid .on") || root.querySelector(".ds-pick-opt, .ds-month-grid button"))?.focus();
  }
  // 横並びのボタンを矢印キーで移る（切り替え・札・タブ）
  function arrows(el, sel, move = (button) => button.focus()) {
    el.onkeydown = (e) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
      const bs = [...el.querySelectorAll(sel)], i = bs.indexOf(document.activeElement); if (i < 0) return;
      e.preventDefault(); move(bs[(i + (e.key === "ArrowRight" ? 1 : -1) + bs.length) % bs.length]);
    };
  }

  // Options may include a note and an icon, using the same icon format as tabs.
  function pick(el, o, select) {
    const groups = o.groups || [{ h: "", items: o.items || [] }];
    const all = groups.flatMap((g) => g.items);
    let value = o.value ?? all[0]?.value;
    const pickIcon = (icon) => icon ? `<span class="ds-pick-icon" aria-hidden="true">${svg(icon)}</span>` : "";
    const draw = () => {
      const cur = all.find((x) => x.value === value) || all[0] || { name: "" };
      el.className = `ds-pick${o.up ? " up" : ""}${o.right ? " right" : ""}`;
      const label = o.label ? ` aria-label="${esc(`${o.label}: ${cur.name}`)}"` : "";
      el.innerHTML = `<button type="button" class="ds-pick-btn" aria-haspopup="listbox" aria-expanded="false"${label}>${o.cap ? `<small>${esc(o.cap)}</small>` : ""}${pickIcon(cur.icon)}<b>${esc(cur.name)}</b><span class="ds-chev">${ICON.down}</span></button>
        <div class="ds-pick-menu" role="listbox" aria-label="${esc(o.label || o.cap || "")}">${groups.filter((g) => g.items.length).map((g) => `${g.h ? `<div class="ds-pick-h">${esc(g.h)}</div>` : ""}${g.items.map((x) =>
          `<button type="button" role="option" class="ds-pick-opt${x.value === value ? " on" : ""}" aria-selected="${x.value === value}" data-v="${esc(x.value)}">${pickIcon(x.icon)}<span><b>${esc(x.name)}</b>${x.note ? `<small>${esc(x.note)}</small>` : ""}</span>${x.value === value ? ICON.check : ""}</button>`).join("")}`).join("")}</div>`;
      if (select) {
        const button = el.querySelector(".ds-pick-btn");
        button.id = select.id + "-button";
        button.disabled = select.disabled;
      }
    };
    draw();
    el.onclick = (e) => {
      if (e.target.closest(".ds-pick-btn")) return toggle(el);
      const opt = e.target.closest(".ds-pick-opt"); if (!opt) return;
      const v = all.find((x) => String(x.value) === opt.dataset.v)?.value;
      closePick();
      const changed = v !== value;
      if (changed) { value = v; draw(); }
      el.querySelector(".ds-pick-btn").focus({ preventScroll: true });
      if (changed) o.onChange?.(v);
    };
    el.onkeydown = (e) => {
      if (!el.classList.contains("open")) {
        if (select && ["ArrowDown", "ArrowUp"].includes(e.key)) { e.preventDefault(); toggle(el); }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault(); e.stopPropagation();
        closePick(); el.querySelector(".ds-pick-btn").focus({ preventScroll: true });
        return;
      }
      if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
      e.preventDefault();
      const opts = [...el.querySelectorAll(".ds-pick-opt")], i = opts.indexOf(document.activeElement);
      opts[(i + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length]?.focus();
    };
    return {
      get value() { return value; },
      set(v, items) {
        if (openPick === el) closePick();
        if (items) {
          groups.splice(0, groups.length, ...(Array.isArray(items[0]?.items) ? items : [{ h: "", items }]));
          all.splice(0, all.length, ...groups.flatMap((g) => g.items));
        }
        value = v ?? all[0]?.value;
        draw();
      },
    };
  }

  // 月を選ぶ: ‹ [2026年11月 ▾] ›。押すと年と12か月の表。o = { value: "YYYY-MM", onChange }
  function month(el, o = {}) {
    let value = o.value || localToday().slice(0, 7), year = Number(value.slice(0, 4));
    const label = (v) => new Date(Number(v.slice(0, 4)), Number(v.slice(5)) - 1, 1).toLocaleDateString(locale(), { year: "numeric", month: "long" });
    const shift = (n) => { const [y, m] = value.split("-").map(Number); set(ym(new Date(y, m - 1 + n, 1)), true); };
    const draw = () => {
      const now = localToday().slice(0, 7);
      el.className = "ds-month";
      el.innerHTML = `<button type="button" class="ds-btn icon ghost" data-m="-1" aria-label="${esc(t("前の月"))}">${ICON.left}</button>
        <div class="ds-pick"><button type="button" class="ds-pick-btn" aria-haspopup="dialog" aria-expanded="false"><b>${esc(label(value))}</b><span class="ds-chev">${ICON.down}</span></button>
          <div class="ds-pick-menu" role="dialog" aria-label="${esc(t("月を選ぶ"))}">
            <div class="ds-month-year"><button type="button" class="ds-btn icon ghost sm" data-y="-1" aria-label="${esc(t("前の年"))}">${ICON.left}</button><span>${esc(new Date(year, 0, 1).toLocaleDateString(locale(), { year: "numeric" }))}</span><button type="button" class="ds-btn icon ghost sm" data-y="1" aria-label="${esc(t("次の年"))}">${ICON.right}</button></div>
            <div class="ds-month-grid">${Array.from({ length: 12 }, (_, i) => { const v = `${year}-${pad(i + 1)}`;
              return `<button type="button" data-v="${v}" class="${v === value ? "on" : ""}${v === now ? " now" : ""}">${esc(new Date(year, i, 1).toLocaleDateString(locale(), { month: "short" }))}</button>`; }).join("")}</div>
            ${value !== now ? `<div style="padding:6px 4px 2px"><button type="button" class="ds-btn sm" data-v="${now}" style="width:100%">${esc(t("今月に戻る"))}</button></div>` : ""}
          </div></div>
        <button type="button" class="ds-btn icon ghost" data-m="1" aria-label="${esc(t("次の月"))}">${ICON.right}</button>`;
    };
    function set(v, fire) { const changed = v !== value; value = v; year = Number(v.slice(0, 4)); draw(); if (changed && fire) o.onChange?.(v); }
    draw();
    el.onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      const pk = el.querySelector(".ds-pick");
      if (b.dataset.m) return shift(Number(b.dataset.m));
      if (b.classList.contains("ds-pick-btn")) return toggle(pk);
      if (b.dataset.y) { year += Number(b.dataset.y); draw(); el.querySelector(".ds-pick").classList.add("open"); openPick = el.querySelector(".ds-pick"); return; }
      if (b.dataset.v) { closePick(); set(b.dataset.v, true); }
    };
    return { get value() { return value; }, set: (v) => set(v, false), shift };
  }

  // 切り替え（2〜4個の表示の切り替え）。o = { items: [{ value, label, icon }], value, onChange }。icon は ICON の名前か <svg>
  function seg(el, o) {
    let value = o.value ?? o.items[0]?.value;
    const draw = () => { el.className = "ds-seg"; el.setAttribute("role", "group");
      el.innerHTML = o.items.map((x) => `<button type="button" data-v="${esc(x.value)}" aria-pressed="${x.value === value}">${svg(x.icon)}${esc(x.label)}</button>`).join(""); };
    draw(); arrows(el, "button[data-v]");
    el.onclick = (e) => { const b = e.target.closest("button[data-v]"); if (!b) return; const v = o.items.find((x) => String(x.value) === b.dataset.v)?.value;
      if (v === value) return; value = v; draw(); el.querySelector(`[data-v="${CSS.escape(b.dataset.v)}"]`)?.focus(); o.onChange?.(v); };
    return { get value() { return value; }, set(v) { value = v; draw(); } };
  }

  // A group maps a label to a list of existing item values. The public value
  // always identifies a page, even when the user changes the parent group.
  function tabs(el, o) {
    let value = o.value ?? o.items[0]?.value;
    const last = o.memory || new Map();
    const active = '[aria-selected="true"]', parent = '[data-group][aria-pressed="true"]';
    const currentRow = () => el.querySelector(parent) && document.activeElement?.hasAttribute("data-group") ? parent : active;
    const button = x => `<button type="button" role="tab" data-v="${esc(x.value)}" aria-selected="${x.value === value}" tabindex="${x.value === value ? 0 : -1}">${svg(x.icon)}${esc(x.label)}${x.count != null ? `<small>${esc(x.count)}</small>` : ""}</button>`;
    let groups;
    function draw() {
      const restore = el.contains(document.activeElement) && currentRow();
      const items = o.items;
      groups = (o.groups || []).map(({ label, values }) => ({
        label, items: values.map(v => items.find(x => x.value === v)).filter(Boolean)
      })).filter(g => g.items.length);
      // Never hide a page introduced by a newer pack or a dynamic data source.
      if (items.length <= 5 || groups.length < 2 || items.some(x => !groups.some(g => g.items.includes(x)))) groups = [];
      if (groups.length && !items.some(x => x.value === value)) value = items[0].value;
      const group = groups.find(g => g.items.some(x => x.value === value));
      if (group) {
        last.set(group.label, value);
        el.removeAttribute("role");
        el.className = "ds-tab-groups";
        el.innerHTML = `<div class="ds-seg" role="group" aria-label="${esc(o.groupLabel || t("分類"))}">${groups.map((g,i) => {
          const n = g.items.reduce((sum,x) => sum + (Number(x.count) || 0), 0);
          return `<button type="button" data-group="${i}" aria-pressed="${g === group}" tabindex="${g === group ? 0 : -1}">${esc(g.label)}${n && g !== group ? `<small>${n}</small>` : ""}</button>`;
        }).join("")}</div><div class="ds-tabs" role="tablist" aria-label="${esc(group.label)}">${group.items.map(button).join("")}</div>`;
      } else {
        el.className = "ds-tabs";
        el.setAttribute("role", "tablist");
        el.innerHTML = items.map(button).join("");
      }
      if (restore) (el.querySelector(restore) || el.querySelector(active))?.focus({ preventScroll: true });
    }
    function select(b) {
      if (!b) return;
      const group = groups[b.dataset.group];
      const item = group ? group.items.find(x => x.value === last.get(group.label)) || group.items[0]
        : o.items.find(x => String(x.value) === b.dataset.v);
      if (!item || item.value === value) return;
      value = item.value;
      draw();
      el.querySelector(group ? parent : active)?.focus();
      o.onChange?.(value);
    }
    draw();
    el.onclick = e => select(e.target.closest("button"));
    el.onkeydown = e => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const b = e.target.closest("button");
      if (!b) return;
      const row = b.parentElement, isParent = b.hasAttribute("data-group");
      const next = { ArrowLeft: b.previousElementSibling || row.lastElementChild,
        ArrowRight: b.nextElementSibling || row.firstElementChild,
        Home: row.firstElementChild, End: row.lastElementChild }[e.key];
      if (next) { e.preventDefault(); select(next); }
      else if (groups.length && (isParent ? e.key === "ArrowDown" : e.key === "Escape")) {
        e.preventDefault();
        e.stopPropagation();
        el.querySelector(isParent ? active : parent).focus();
      }
    };
    return { get value() { return value; }, set(v, items) { if (items) o.items = items; value = v; draw(); } };
  }

  // 札（絞り込み・状態を選ぶ）。o = { items: [{ value, label, count }], value（1つ）か values（multi のとき）, multi, onChange }
  // 1つ選ぶ札で同じ札を押すと外れる（value は null）。札を書くだけなら chip() で HTML を作る
  function chip(x, on = false) {
    return `<button type="button" class="ds-chip${on ? " on" : ""}" aria-pressed="${on}"${x.value != null ? ` data-v="${esc(x.value)}"` : ""}${dataAttrs(x.data)}>${svg(x.icon)}${esc(x.label)}${x.count != null ? `<small>${esc(x.count)}</small>` : ""}</button>`;
  }
  function chips(el, o) {
    let sel = new Set(o.multi ? (o.values || []) : o.value != null ? [o.value] : []);
    const draw = () => { el.className = "ds-chips"; el.setAttribute("role", "group"); el.innerHTML = o.items.map((x) => chip(x, sel.has(x.value))).join(""); };
    const cur = () => o.multi ? o.items.map((x) => x.value).filter((v) => sel.has(v)) : ([...sel][0] ?? null);
    draw(); arrows(el, ".ds-chip");
    el.onclick = (e) => {
      const b = e.target.closest(".ds-chip[data-v]"); if (!b) return;
      const v = o.items.find((x) => String(x.value) === b.dataset.v)?.value;
      if (o.multi) sel.has(v) ? sel.delete(v) : sel.add(v);
      else sel = sel.has(v) ? new Set() : new Set([v]);
      draw(); el.querySelector(`[data-v="${CSS.escape(b.dataset.v)}"]`)?.focus(); o.onChange?.(cur());
    };
    return { get value() { return cur(); }, set(v, items) { if (items) o.items = items; sel = new Set(o.multi ? (v || []) : v != null ? [v] : []); draw(); } };
  }

  // 空のとき。o = { title, body, icon（ICON の名前か <svg>）, button: { label, primary, data: { act: "add" } } }。HTML の文字列を返す
  // ボタンを押したときの動きは、パックが data-* で拾う
  // While something loads: the shape of what is coming (js/core/loading.js). kind: rows, list, cards, photos, area, stats, form, doc or lines.
  function loading(kind = "rows", label = t("読み込み中…")) {
    if (!themeOn) theme();   // often the first thing on the page: take the colours of the app before it shows
    return typeof loadingShape === "function" ? loadingShape(kind, esc(label)) : `<div class="ds-empty" role="status">${esc(label)}</div>`;
  }
  function empty(o = {}) {
    if (typeof o === "string") o = { title: o };
    const b = o.button;
    return `<div class="ds-empty">${o.icon !== false ? `<span class="ds-empty-icon" aria-hidden="true">${svg(o.icon || "inbox")}</span>` : ""}
      ${o.title ? `<b>${esc(o.title)}</b>` : ""}${o.body ? `<p>${esc(o.body)}</p>` : ""}
      ${b ? `<button type="button" class="ds-btn sm${b.primary === false ? "" : " primary"}"${dataAttrs(b.data)}>${svg(b.icon)}${esc(b.label)}</button>` : ""}</div>`;
  }

  // The first screen of a pack that has no data yet: what it is for, the one thing to press, and a picture of what will be here.
  // o = { title, body, buttons: [{ label, icon, primary, data }], note, art: "<svg viewBox='0 0 480 320'>…" (shapes: .wa-* in ui-parts.css),
  //       steps: [{ title, body }] (an order, numbered) or points: [{ icon, title, body }] (no order), stack: true to keep the picture on top }. Returns HTML.
  // A list or a section that is empty inside a screen in use stays with empty().
  function welcome(o = {}) {
    const list = o.steps || o.points || [], tag = o.steps ? "ol" : "ul";
    const button = (b) => `<button type="button" class="ds-btn${b.primary === false ? "" : " primary"}"${dataAttrs(b.data)}>${svg(b.icon)}${esc(b.label)}</button>`;
    return `<section class="ds-welcome${o.stack ? " stack" : ""}"><div class="ds-welcome-main">
      <div class="ds-welcome-text"><h2>${esc(o.title)}</h2>${o.body ? `<p>${esc(o.body)}</p>` : ""}
        ${o.buttons?.length ? `<div class="ds-welcome-do">${o.buttons.map(button).join("")}</div>` : ""}${o.note ? `<small>${esc(o.note)}</small>` : ""}</div>
      ${o.art ? `<div class="ds-welcome-art" aria-hidden="true">${o.art}</div>` : ""}</div>
      ${list.length ? `<${tag} class="ds-welcome-list">${list.map((x, i) => `<li><span class="ds-welcome-mark" aria-hidden="true">${o.steps ? i + 1 : svg(x.icon || "check")}</span>
        <div><b>${esc(x.title)}</b>${x.body ? `<span>${esc(x.body)}</span>` : ""}</div></li>`).join("")}</${tag}>` : ""}</section>`;
  }

  // The one refresh button: an icon only, the name in its tooltip. Only for data that does not come by itself
  // (fetched from outside, measured again). o = { data: { act: "reload" }, busy, disabled }. Returns HTML.
  function refresh(label, o = {}) {
    const name = esc(o.busy ? t("取得中…") : t(label));
    return `<button type="button" class="ds-btn icon ghost ds-refresh"${dataAttrs(o.data)} aria-label="${name}" title="${name}"${o.busy ? ' aria-busy="true"' : ""}${o.busy || o.disabled ? " disabled" : ""}>${ICON.refresh}</button>`;
  }

  // An action whose icon says enough: no text, the name in its tooltip. icon: a DSUI.icon name or <svg>.
  // o = { data: { act: "edit" }, id, tip (longer explanation; "name|explanation" shows both in the app), danger, on (a toggle: true / false),
  //   disabled, kind ("ghost" | "primary" | "" for an outlined button), href (a link that opens in a new tab),
  //   submit (closes <form method="dialog">), cls, attrs (raw, already escaped) }.
  // When to use an icon and when to keep the text: docs/development/icon-actions.md. Returns HTML.
  function iconButton(icon, label, o = {}) {
    const name = esc(t(label)), tip = o.tip ? t(o.tip) : "", rich = tip.includes("|"), kind = o.kind ?? "ghost";
    const said = rich && host() ? `data-tip="${esc(tip)}"` : `title="${tip ? esc(rich ? tip.split("|").pop() : tip) : name}"`;
    const common = `class="ds-btn icon${kind ? ` ${kind}` : ""} sm${o.danger ? " danger" : ""}${o.cls ? ` ${o.cls}` : ""}"${o.id ? ` id="${esc(o.id)}"` : ""}${dataAttrs(o.data)}${o.attrs ? ` ${o.attrs}` : ""} aria-label="${name}" ${said}`;
    return o.href ? `<a ${common} href="${esc(o.href)}" target="_blank" rel="noopener noreferrer">${svg(icon)}</a>`
      : `<button type="${o.submit ? "submit" : "button"}" ${common}${o.on == null ? "" : ` aria-pressed="${!!o.on}"`}${o.disabled ? " disabled" : ""}>${svg(icon)}</button>`;
  }
  // The × at the top of a panel or dialog
  const closeButton = (o = {}) => iconButton("x", o.label || "閉じる", o);
  // The small × inside a chip or a row of the pack's own list: remove this one item
  const removeButton = (label = "外す", o = {}) => `<button type="button" class="ds-x${o.cls ? ` ${o.cls}` : ""}"${dataAttrs(o.data)} aria-label="${esc(t(label))}" title="${esc(t(label))}">${ICON.x}</button>`;

  // 下に一言。undo を渡すと「元に戻す」。kind: "ok"・"warn"（気をつけて）・"err"
  let toastEl, toastT;
  function toast(text, { undo, kind = "ok", ms = 5000 } = {}) {
    if (host()?.toast) return host().toast(text, { undo, kind });
    if (!toastEl) { toastEl = document.createElement("div"); toastEl.setAttribute("role", "status"); document.body.append(toastEl); }
    toastEl.className = `ds-toast${kind === "err" || kind === "warn" ? " " + kind : ""}`;
    toastEl.innerHTML = `<span>${esc(text)}</span>${undo ? `<button type="button">${esc(t("元に戻す"))}</button>` : ""}`;
    toastEl.querySelector("button")?.addEventListener("click", () => { toastEl.classList.remove("show"); undo(); }, { once: true });
    requestAnimationFrame(() => toastEl.classList.add("show")); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove("show"), ms);
  }

  // 画面の上に出す枠。Esc・外を押すとキャンセル（null）。{ el, done(値), promise } を返す
  function modal(build, { label = "", onKey, busy } = {}) {
    const back = document.activeElement;
    const el = document.createElement("div"); el.className = "ds-modal";
    el.innerHTML = `<div role="dialog" aria-modal="true" aria-label="${esc(label)}">${build}</div>`;
    let resolve; const promise = new Promise((r) => { resolve = r; });
    const key = (e) => {
      if (!el.contains(e.target) && e.target.closest?.("dialog[open], .ds-modal")) return;   // 上に重ねた確かめる枠のキーは見ない
      if (openPick && el.contains(openPick) && (e.key === "Escape" || e.key === "Tab")) {
        const trigger = openPick.querySelector(".ds-pick-btn");
        closePick();
        trigger.focus({ preventScroll: true });
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return; }
      }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return done(null); }
      if (e.key === "Tab") {   // 枠の外へフォーカスが出ないように
        const fs = [...el.querySelectorAll("button, input, select, textarea")].filter((x) => !x.disabled && x.getClientRects().length);
        const i = fs.indexOf(document.activeElement);
        if (fs.length && (e.shiftKey ? i <= 0 : i === fs.length - 1)) { e.preventDefault(); fs[e.shiftKey ? fs.length - 1 : 0].focus(); }
        return;
      }
      onKey?.(e);
    };
    const done = (v) => {
      if (!el.isConnected || (v === null && busy?.())) return;
      if (openPick && el.contains(openPick)) closePick();
      el.remove(); removeEventListener("keydown", key, true); back?.focus?.(); resolve(v);
    };
    el.addEventListener("pointerdown", (e) => { if (e.target === el) done(null); });
    addEventListener("keydown", key, true);
    document.body.append(el);
    return { el, done, promise };
  }

  // 確かめる（confirm() の代わり）。戻り値は Promise<boolean>
  function confirm(title, { body = "", ok, danger = false } = {}) {
    if (host()?.confirm) return host().confirm(title, { body, ok, danger });
    const m = modal(`<h3>${esc(title)}</h3>${body ? `<p>${esc(body)}</p>` : ""}
      <div class="ds-actions"><button type="button" class="ds-btn" data-r="0">${esc(t("キャンセル"))}</button><button type="button" class="ds-btn ${danger ? "danger" : "primary"}" data-r="1">${esc(ok || "OK")}</button></div>`, { label: title });
    m.el.addEventListener("click", (e) => { const b = e.target.closest("[data-r]"); if (b) m.done(b.dataset.r === "1"); });
    m.el.querySelector(`[data-r="${danger ? 0 : 1}"]`).focus();
    return m.promise.then((v) => v === true);
  }

  // 入力欄を並べる。fields = [{ name, label, type: text|number|date|time|url|textarea|select|check|checks, value, placeholder, options: [{ value, label }], required, hint, rows, mono, suggest, disabled }]
  // rows: textarea の行数。mono: 等幅の文字（コード・記法を書く欄）。suggest: 入力の候補（文字の配列）。disabled: 見せるだけで触れない
  // checks: options から複数選ぶ（値は選んだ value の配列）。
  // min・max・step・maxlength・pattern・inputmode・autocomplete はそのまま入力欄に付ける（ブラウザが確かめる。決定のときにも見る）。number で step が無ければ小数も通す
  // { row: [欄, 欄, …] } は横に並べる（狭い画面では折り返す）。{ group: "見出し", open, fields: [欄, …] } は開閉できるまとまり（細かい設定を畳んでおく）
  let listSeq = 0;
  function field(f, values) {
    if (f.row) return `<div class="ds-fields">${f.row.map((x) => field(x, values)).join("")}</div>`;
    if (f.group != null) return `<details class="ds-group"${f.open ? " open" : ""}><summary>${ICON.right}${esc(f.group)}</summary><div class="ds-form">${(f.fields || []).map((x) => field(x, values)).join("")}</div></details>`;
    const v = values[f.name] ?? f.value ?? "", id = `ds-f-${esc(f.name)}`;
    const attrs = `${f.required ? " required" : ""}${f.disabled ? " disabled" : ""}${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ""}${["min", "max", "step", "maxlength", "pattern", "inputmode", "autocomplete"].map((k) => f[k] != null ? ` ${k}="${esc(f[k])}"` : "").join("")}${f.type === "number" && f.step == null ? ' step="any"' : ""}`;
    const cls = `ds-input${f.mono ? " mono" : ""}`;
    const list = f.suggest?.length ? `ds-list-${++listSeq}` : "";
    const input = f.type === "textarea" ? `<textarea class="${cls}" id="${id}" name="${esc(f.name)}" rows="${Number(f.rows) || 3}"${attrs}>${esc(v)}</textarea>`
      : f.type === "select" ? `<select class="ds-input" id="${id}" name="${esc(f.name)}"${attrs}>${(f.options || []).map((x) => `<option value="${esc(x.value)}"${String(x.value) === String(v) ? " selected" : ""}>${esc(x.label ?? x.value)}</option>`).join("")}</select>`
      : f.type === "check" ? `<label class="ds-check"><input type="checkbox" id="${id}" name="${esc(f.name)}"${v ? " checked" : ""}${f.disabled ? " disabled" : ""}>${esc(f.label)}</label>`
      : `<input class="${cls}" id="${id}" name="${esc(f.name)}" type="${esc(f.type || "text")}" value="${esc(v)}"${attrs}${list ? ` list="${list}"` : ""}>${list ? `<datalist id="${list}">${f.suggest.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>` : ""}`;
    if (f.type === "checks") { const on = new Set((Array.isArray(v) ? v : []).map(String));
      return `<fieldset class="ds-field ds-checks"><legend>${esc(f.label || "")}</legend><div>${(f.options || []).map((x) => `<label class="ds-check"><input type="checkbox" name="${esc(f.name)}" value="${esc(x.value)}" data-ds-many${on.has(String(x.value)) ? " checked" : ""}${f.disabled ? " disabled" : ""}>${esc(x.label ?? x.value)}</label>`).join("")}</div>${f.hint ? `<small>${esc(f.hint)}</small>` : ""}</fieldset>`; }
    return f.type === "check" ? `<div class="ds-field">${input}${f.hint ? `<small>${esc(f.hint)}</small>` : ""}</div>`
      : `<label class="ds-field" for="${id}"><span>${esc(f.label || "")}${f.required ? ' <i aria-hidden="true">*</i>' : ""}</span>${input}${f.hint ? `<small>${esc(f.hint)}</small>` : ""}</label>`;
  }
  const fields = (list, values = {}) => `<div class="ds-form">${list.map((f) => field(f, values)).join("")}</div>`;
  const flat = (list) => (list || []).flatMap((f) => f.row ? flat(f.row) : f.group != null ? flat(f.fields) : [f]);
  // 入力欄の値を読む（number は数、check は true/false）
  function values(el) {
    const out = {};
    for (const x of el.querySelectorAll("[name]")) if ("dsMany" in x.dataset) { (out[x.name] ||= []); if (x.checked) out[x.name].push(x.value); }
      else out[x.name] = x.type === "checkbox" ? x.checked : x.type === "number" ? (x.value === "" ? null : Number(x.value)) : x.value;
    return out;
  }

  // Keep named selects as the source of truth for values, validation and pack callbacks.
  function dialogPicks(el) {
    const picks = new Map();
    const focusTarget = input => picks.get(input)?.slot.querySelector(".ds-pick-btn") || input;
    for (const select of el.querySelectorAll("select.ds-input")) {
      const label = select.closest("label"), field = document.createElement("div"), slot = document.createElement("div");
      field.className = "ds-field";
      label.replaceWith(field);
      label.className = "";
      label.htmlFor = select.id + "-button";
      const caption = label.querySelector("span");
      const hint = label.querySelector("small");
      select.hidden = true;
      field.append(label, select, slot);
      if (hint) field.append(hint);
      const picker = pick(slot, {
        label: caption.textContent.replace(/\s*\*$/, "") || select.name,
        items: Array.from(select.options, option => ({ value: option.value, name: option.label })),
        value: select.value,
        onChange(value) {
          select.value = value;
          select.dispatchEvent(new Event("input", { bubbles: true }));
          select.dispatchEvent(new Event("change", { bubbles: true }));
        },
      }, select);
      picks.set(select, { picker, slot });
    }
    return {
      focusTarget,
      sync() {
        for (const [select, { picker }] of picks) {
          if (picker.value !== select.value || focusTarget(select).disabled !== select.disabled) picker.set(select.value);
        }
      },
    };
  }

  // 入力つきの枠（prompt()・自前の <dialog> の代わり）。o = { title, body, fields, values, ok, danger, wide, select, focus, error, more, validate(値) → 文字列ならエラーとして出す }
  // wide: 幅を広く（長い文を書く欄）。select: 最初の欄の文字を選んだ状態で開く（そのまま打ち直せる）。focus: 最初に入る欄の name（既定は触れる最初の欄）
  // error: 開いたときから出しておくエラー（保存に失敗して開き直すとき）。more: { label, danger, confirm } 左に置く別の操作（「消す」など）。
  //   onMore が無ければ、押すと確かめずに { ...値, $more: true } を返す。onMore(値) があれば、confirm の文で確かめてから onSave と同じく終わるまで待つ
  // onChange(入力欄, 枠): 入力欄の change で呼ぶ。他の欄の有効・無効や値を連動させる。
  // onSave(値): 決定で呼ぶ（async でよい）。終わるまで枠を開いたままボタンを止め、失敗（throw）したらそのエラーを出して書き直してもらう。
  //   成功したら閉じて、onSave の戻り値（undefined なら値）を返す
  // cancel: false は閉じるボタンだけでよい詳細表示に使う。
  // saveAnd: { label, disabled, onSave } は同じ入力チェックと保存中の制御を使う追加の確定操作。
  // 戻り値は Promise<値の object か null（キャンセル）>。Enter で決定（textarea の中は改行。⌘/Ctrl+Enter で決定）
  function dialog(o) {
    let saving = false;
    const show = (msg, input) => {
      const err = m.el.querySelector(".ds-error"); err.textContent = msg; err.hidden = false;
      if (input) { const g = input.closest("details"); if (g) g.open = true; picks.focusTarget(input).focus(); }
    };
    const submit = async (onSave = o.onSave) => {
      if (saving) return;
      const v = values(m.el);
      const miss = flat(o.fields).find((f) => {
        if (!f.required || f.type === "check" || !m.el.querySelector(`[name="${CSS.escape(f.name)}"]:not(:disabled)`)) return false;
        return f.type === "checks" ? !v[f.name]?.length : String(v[f.name] ?? "").trim() === "";
      });
      const bad = !miss && [...m.el.querySelectorAll("[name]")].find((x) => !x.disabled && x.checkValidity && !x.checkValidity());
      const msg = miss ? t("{0}を入力してください", { 0: miss.label || miss.name })
        : bad ? `${bad.closest(".ds-field")?.querySelector("span")?.textContent.replace(/\s*\*$/, "") || bad.name}: ${bad.validationMessage}` : o.validate?.(v);
      if (msg) return show(msg, miss ? m.el.querySelector(`[name="${CSS.escape(miss.name)}"]`) : bad);
      if (!onSave) return m.done(v);
      run(() => onSave(v), v);
    };
    // 保存・別の操作を、終わるまで枠を開いたまま動かす。失敗したらエラーを出して開いたまま
    const run = async (fn, v) => {
      saving = true; m.el.classList.add("busy"); m.el.querySelector(".ds-error").hidden = true;
      const controls = [...m.el.querySelectorAll("button, input, select, textarea")].filter((x) => !x.disabled); controls.forEach((x) => { x.disabled = true; });
      try { const r = await fn(); saving = false; m.done(r === undefined ? v : r); }
      catch (e) { saving = false; controls.forEach((x) => { x.disabled = false; }); show(e?.message || String(e)); }
      finally { m.el.classList.remove("busy"); }
    };
    const more = async () => {
      if (saving) return;
      if (!o.onMore) return m.done({ ...values(m.el), $more: true });
      saving = true;   // 確かめている間に閉じない
      const ok = !o.more.confirm || await confirm(o.more.confirm, { ok: o.more.label, danger: !!o.more.danger });
      saving = false;
      if (ok) run(() => o.onMore(values(m.el)), { ...values(m.el), $more: true });
    };
    const m = modal(`<h3>${esc(o.title || "")}</h3>${o.body ? `<p>${esc(o.body)}</p>` : ""}${o.fields?.length ? fields(o.fields, o.values) : ""}
      <p class="ds-error" role="alert"${o.error ? "" : " hidden"}>${esc(o.error || "")}</p>
      <div class="ds-actions">${o.more ? `<button type="button" class="ds-btn${o.more.danger ? " danger" : ""}" data-r="more">${esc(o.more.label)}</button><span class="ds-spacer"></span>` : ""}${o.cancel === false ? "" : `<button type="button" class="ds-btn" data-r="0">${esc(t("キャンセル"))}</button>`}<button type="button" class="ds-btn ${o.danger ? "danger" : "primary"}" data-r="1">${esc(o.ok || "OK")}</button>${o.saveAnd ? `<button type="button" class="ds-btn" data-r="save-and"${o.saveAnd.disabled ? " disabled" : ""}>${esc(o.saveAnd.label)}</button>` : ""}</div>`,
      { label: o.title, busy: () => saving, onKey: (e) => {
        const tag = e.target.tagName;
        if (e.key === "Enter" && !e.isComposing && tag !== "BUTTON" && (tag !== "TEXTAREA" || e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
      } });
    m.el.addEventListener("click", (e) => {
      const action = e.target.closest("[data-r]")?.dataset.r;
      if (action === "1") submit();
      if (action === "save-and") submit(o.saveAnd.onSave);
      if (action === "more") more();
      if (action === "0") m.done(null);
    });
    const picks = dialogPicks(m.el);
    m.el.addEventListener("change", (e) => {
      if (e.target.name) o.onChange?.(e.target, m.el);
      picks.sync();
    });
    if (o.wide) m.el.classList.add("wide");
    const first = (o.focus && m.el.querySelector(`[name="${CSS.escape(o.focus)}"]`)) || m.el.querySelector("[name]:not(:disabled)") || m.el.querySelector('[data-r="1"]');
    picks.focusTarget(first).focus(); if (o.select) first.select?.();
    return m.promise;
  }

  // 1つだけ書いてもらう（本体の ask() と同じ形）。o = { title, label, value, placeholder, ok, required, rows, hint, singleLine, mono, wide }
  // 戻り値は Promise<前後の空白を除いた文字列か null（キャンセル）>。既定は複数行（⌘/Ctrl+Enter で決定）、singleLine なら1行（Enter で決定）
  async function ask(o) {
    const r = await dialog({ title: o.title, ok: o.ok, wide: o.wide, select: true, fields: [{ name: "value", label: o.label, value: o.value ?? "", placeholder: o.placeholder,
      required: o.required, hint: o.hint, mono: o.mono, type: o.singleLine ? "text" : "textarea", rows: o.rows }] });
    return r ? String(r.value).trim() : null;
  }

  // 数を増減する欄（− 値 ＋）。ブラウザの数の欄（小さな上下の矢印）の代わり。HTML を返す
  // o = { name, value, min, max, step, unit, placeholder, label（読み上げ用）, data: { setPrefNum: "x" }（input に付ける data-*）, disabled }
  // − ＋ を押すと値を変えて input に input イベント、押し終わって少ししたら change イベントを出す（続けて押しても保存は1回）
  function stepper(o) {
    const step = Number(o.step) || 1, attr = (k) => o[k] != null ? ` ${k}="${esc(o[k])}"` : "";
    return `<span class="ds-stepper"><button type="button" class="ds-btn icon ghost sm" data-ds-step="-1" aria-label="${esc(t("減らす"))}"${o.disabled ? " disabled" : ""}>${ICON.minus}</button>`
      + `<input class="ds-input" type="number" inputmode="${step % 1 ? "decimal" : "numeric"}"${o.name ? ` name="${esc(o.name)}"` : ""} value="${esc(o.value ?? "")}" step="${step}"${attr("min")}${attr("max")}${attr("placeholder")}${o.label ? ` aria-label="${esc(o.label)}"` : ""}${dataAttrs(o.data)}${o.disabled ? " disabled" : ""}>`
      + `<button type="button" class="ds-btn icon ghost sm" data-ds-step="1" aria-label="${esc(t("増やす"))}"${o.disabled ? " disabled" : ""}>${ICON.plus}</button>${o.unit ? `<span class="ds-stepper-unit">${esc(o.unit)}</span>` : ""}</span>`;
  }
  const stepTimers = new WeakMap();
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.(".ds-stepper [data-ds-step]"); if (!b) return;
    const input = b.parentElement.querySelector("input"); if (!input || input.disabled) return;
    const step = Number(input.step) || 1, min = input.min === "" ? -Infinity : Number(input.min), max = input.max === "" ? Infinity : Number(input.max);
    const next = +Math.min(max, Math.max(min, (Number(input.value) || 0) + step * Number(b.dataset.dsStep))).toFixed(6);   // 0.1 刻みの誤差を丸める
    if (String(next) === input.value) return;
    input.value = String(next);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    clearTimeout(stepTimers.get(input));
    stepTimers.set(input, setTimeout(() => input.isConnected && input.dispatchEvent(new Event("change", { bubbles: true })), 450));
  });

  // 本体の機能につなぐ。本体の画面では本体のもの（js/core/ui-host.js）、枠の中では窓口（pack-sdk.js の DayShirube.call）を使う
  const sdk = (method, args) => typeof DayShirube === "undefined" ? Promise.reject(new Error(t("本体の窓口（/pack-sdk.js）を読み込んでください"))) : DayShirube.call(method, args);
  // 文字をコピーして一言出す。戻り値は Promise<boolean>（コピーできたか）
  async function copy(text, message) {
    if (host()?.copy) return host().copy(String(text), message);
    try { await navigator.clipboard.writeText(String(text)); }
    catch {
      const ta = document.createElement("textarea"); ta.value = String(text); document.body.append(ta); ta.select();
      const ok = document.execCommand("copy"); ta.remove();
      if (!ok) { toast(t("コピーできませんでした"), { kind: "err" }); return false; }
    }
    toast(message || t("コピーしました")); return true;
  }
  // AI に頼む。本体の画面では新しい会話を開き、本人の設定（preferences.ask_mode）で下書きに入れるか送る。枠の中では本人が確かめてチャットの下書きに入れる（送るのは本人）
  // o = { title: 会話の名前, images: 添える画像, draft: true なら下書きまで }（本体の画面だけ）。戻り値は Promise（断られたら false か { error }）
  // beside: true fills the composer beside the pressed screen without a dialog. The person sends it. Falls back to the usual draft.
  function chat(text, { title = "", images, draft = false, beside = false } = {}) {
    if (draft && host()) return host().chatDraft?.(String(text), { images, beside }) ?? Promise.resolve(false);
    if (host()?.chat) return host().chat(String(text), { title: String(title || text).slice(0, 60), images });
    return sdk("chat.draft", { text: say(String(text)), ...(beside && { beside: true }) });
  }
  // タスク・資料を本体の画面で開く。開けなかったら false。枠の中ではタスクに permissions: tasks が要る。資料は押した操作の中で呼ぶ
  function openTask(id) { return host()?.openTask ? Promise.resolve(host().openTask(id)) : sdk("ui.openTask", { id }); }
  function openDoc(path) { return host()?.openDoc ? Promise.resolve(host().openDoc(path)) : sdk("ui.openReference", { target: path }); }

  const yen = (n) => (n < 0 ? "-¥" : "¥") + Math.abs(Math.round(n)).toLocaleString("ja-JP");
  window.DSUI = Object.freeze({
    version: VERSION, get host() { return host() ? "app" : "frame"; },
    theme, pick, month, seg, tabs, chips, chip, empty, welcome, loading, refresh, iconButton, closeButton, removeButton, toast, confirm, dialog, ask, fields, values, stepper,
    copy, chat, openTask, openDoc,
    t, translate, esc, yen, date, today: localToday, locale, icon: Object.freeze({ ...ICON }),
  });
})();
