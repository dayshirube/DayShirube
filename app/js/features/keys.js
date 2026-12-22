/* Bridge — ショートカットキーの一覧（キーボードの絵で見せる）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// Pass the keys as numbered translation values so only shortcuts get keycaps.
const hintKeys = (...keys) => keys.map(key => `<kbd>${esc(key)}</kbd>`);

// ================= ショートカットキー: 日本語キーボードの絵に、割り当てたキーを色で出す。乗せる・押すと説明 =================
// キーの並び（JIS）。各キーは [表示, 幅, id]。
const kbLetters = (row) => [...row].map((k) => [k.toUpperCase(), 1, k]);
const KB_NUMBERS = [...kbLetters("1234567890"), ["-", 1, "-"], ["^", 1, "^"], ["¥", 1, "¥"]];
const KB_QWERTY = [...kbLetters("qwertyuiop"), ["@", 1, "@"], ["[", 1, "["]];
const KB_HOME_ROW = [...kbLetters("asdfghjkl"), [";", 1, ";"], [":", 1, ":"], ["]", 1, "]"]];
const KB_SHIFT_ROW = [...kbLetters("zxcvbnm"), [",", 1, ","], [".", 1, "."], ["/", 1, "/"], ["\\", 1, "\\"]];
const KB_WINDOWS_ROWS = [
  [["Esc", 1, "escape"], ...KB_NUMBERS, ["BS", 1, "backspace"]],
  [["Tab", 1.5, "tab"], ...KB_QWERTY, ["Enter", 1.5, "enter"]],
  [["Caps", 1.75, "capslock"], ...KB_HOME_ROW, ["", 1.25, "enter2"]],
  [["Shift", 2.25, "shift"], ...KB_SHIFT_ROW, ["Shift", 1.75, "shift2"]],
  [["Ctrl", 1.5, "control"], ["Win", 1.25, "meta"], ["Alt", 1.25, "alt"], ["無変換", 1.25, "nonconvert"], ["Space", 4.5, " "], ["変換", 1.25, "convert"], ["かな", 1.25, "kana"], ["Alt", 1.25, "alt2"], ["Ctrl", 1.5, "control2"]],
];
const KB_MAC_ROWS = [
  [["Esc", 1.5, "escape"], ...Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, 1, `f${i + 1}`]), ["⏻", 1, "power"]],
  [["1", 1.25, "1"], ...KB_NUMBERS.slice(1), ["⌫", 1.25, "backspace"]],
  [["⇥", 1, "tab"], ...KB_QWERTY, ["", 1.5, "enter2"]],
  [["⌃", 1.25, "control"], ...KB_HOME_ROW, ["⏎", 1.25, "enter"]],
  [["⇧", 1.85, "shift"], ...KB_SHIFT_ROW, ["⇧", 1.85, "shift2"]],
];
const KB_MAC_BOTTOM = [
  ["⇪", 1, "capslock"], ["⌥", 1, "alt"], ["⌘", 1.25, "meta"], ["英数", 1.25, "eisu"],
  ["Space", 3.75, " "], ["かな", 1.25, "kana"], ["⌘", 1.25, "meta2"], ["fn", 1, "fn"],
];
const KB_ARROWS = { arrowup: "↑", arrowdown: "↓", arrowleft: "←", arrowright: "→" };
const KB_MAC_CAPS = { control: "⌃", meta: "⌘", alt: "⌥", shift: "⇧", enter: "⏎", tab: "⇥", backspace: "⌫" };
const KB_MAC_POSITION = { home: ["fn", "arrowleft"], end: ["fn", "arrowright"] };
const KB_MODIFIERS = [["ctrlKey", "control"], ["metaKey", "meta"], ["altKey", "alt"], ["shiftKey", "shift"]];
const KB_GROUPS = { nav: "画面の切り替え", any: "どこでも" };
// 1つのキーだけで動くもの（id → [グループ, キーの下の短い名前, 説明]）
function kbSingles() {
  const navName = (r) => $(`#nav a[data-route="${r}"] span`)?.textContent ||
    tr(NAV_SUBS[NAV_ALIAS[r]]?.find(([route]) => route === r)?.[1] || r);
  const m = {};
  NAV_KEY_LIST.forEach(([k, r]) => { m[k] = ["nav", navName(r), tr("{0}の画面へ", { 0: navName(r) })]; });
  m.m = ["any", tr("音声"), tr("音声入力を始める・止める。チャットの画面では会話の入力欄へ、ほかの画面では上の検索欄（タスク・人・リンク）へ書き起こす。入力中は Ctrl+M")];
  m.f = ["any", tr("文字で押す"), tr("画面のボタンやカードに文字を出す。その文字を打つと押せる。入力中は Ctrl+;（Mac は ⌘+;）")];
  m["/"] = ["any", tr("検索"), tr("検索欄へ。Shift を押しながら（?）でこの一覧")];
  m.n = ["any", tr("タスク追加"), tr("タスクを追加（編集モードのとき）")];
  m.escape = ["any", tr("閉じる"), tr("開いている画面・ダイアログを閉じる／検索を消す／入力欄から出る（出た後は数字キーなどで画面を移れる）。ドラッグ中は取り消し")];
  m.enter = ["any", tr("押す"), tr("枠が付いている所を押す。入力欄では入力を始める")];
  m.arrowup = ["any", tr("上へ"), tr("枠を上へ動かす。いちばん上では検索のバーが出る")];
  m.arrowdown = ["any", tr("下へ"), tr("枠を下へ動かす")];
  m.arrowleft = ["any", tr("左へ"), tr("枠を左へ動かす。左の端ではサイドバーが出る。資料ではフォルダを閉じる")];
  m.arrowright = ["any", tr("右へ"), tr("枠を右へ動かす。資料ではフォルダを開く")];
  return m;
}
// 組み合わせのキー（画面ごと）。押すキーの id の並び
const kbCombos = (mac, primary = mac ? "meta" : "control") => [
  ["どこでも", [[`${primary} k`, "操作・画面・タスク・会話を名前で探す"], ["f", "画面のボタンに文字を出して押す"], [`${primary} ;`, "入力中に、ボタンに文字を出して押す"], ["shift arrowleft", "前の日・左のタブへ"], ["shift arrowright", "次の日・右のタブへ"], ["shift j", "下へスクロール"], ["shift k", "上へスクロール"], ["shift i", "入力欄へ"], ["shift d", "選んでいるタスクを完了にする・戻す"], ["shift e", "画面での編集を切り替え"], ["alt n", "新しい会話を始める"]]],
  ["メモ帳・資料の編集", [[`${primary} s`, "保存"], [`${primary} b`, "太字"], [`${primary} i`, "斜体"], [`${primary} k`, "リンク"], [`${primary} shift 8`, "箇条書き"], [`${primary} shift 7`, "番号付き"], [`${primary} shift 9`, "ToDo"]]],
  ["チャット", [["enter", "送信"], ["shift enter", "改行"], [mac ? "meta v" : "control v", "画像を貼り付け"], ["escape", "入力欄から出る（数字キーで画面を移れる）"], ["alt arrowup", "前の会話へ"], ["alt arrowdown", "次の会話へ"], ["alt 4", "入力中のまま画面を移る"], ["m", "音声入力（入力欄の外）"], ["control m", "音声入力（入力中）"]]],
  ["ノート", [[`${primary} enter`, "知りたいことで学び始める"]]],
  ["資料", [["v", "サイドバー／カード一覧を切り替え"], ["arrowup", "前の項目へ"], ["arrowdown", "次の項目へ"], ["arrowright", "フォルダを開く・中に入る"], ["arrowleft", "フォルダを閉じる・親へ戻る"], ["enter", "選んだ資料を開く"], ["home", "先頭の項目へ"], ["end", "最後の項目へ"], ["escape", "資料を閉じて元の項目へ・カードの見出しへ戻る"]]],
  ["画面内の表示", [["x", "表示を順に切り替える"]]],
];
const kbCap = (id, mac) => (mac && KB_MAC_CAPS[id]) || KB_ARROWS[id] ||
  ({ control: "Ctrl", meta: "Win", alt: "Alt", shift: "Shift", enter: "Enter", escape: "Esc", fn: "fn", home: "Home", end: "End", " ": "Space" }[id] || id.toUpperCase());
// Preserve the selected control when opening shortcuts with the mouse.
$("#keysBtn").addEventListener("mousedown", e => {
  if (e.button === 0) e.preventDefault();
});
function showKeys() {
  if ($("#keysDlg")) return;
  const mac = /^mac/i.test(navigator.userAgentData?.platform || navigator.platform);
  const single = kbSingles();
  const layoutIds = (ids) => mac ? ids.flatMap((id) => KB_MAC_POSITION[id] || [id]) : ids;
  const caps = (ids) => ids.map((id) => `<kbd>${esc(kbCap(id, mac))}</kbd>`).join("<em>+</em>");
  const key = ([cap, w, id]) => { const s = single[id];
    return `<div class="kb-key ${s ? "on kbg-" + s[0] : ""} ${cap ? "" : "blank"}" style="flex:${w} 1 0" data-kb="${esc(id)}"${s ? ` tabindex="0" data-kb-desc="${esc(s[2])}"` : ""}><b>${esc(tr(cap))}</b>${s ? `<small>${esc(s[1])}</small>` : ""}</div>`; };
  const row = (keys) => `<div class="kb-row">${keys.map(key).join("")}</div>`;
  const arrow = (id) => key([KB_ARROWS[id], 1, id]);
  const arrows = `<div class="kb-arrows">${row([["", 1, ""], ["↑", 1, "arrowup"], ["", 1, ""]])}
    <div class="kb-row">${arrow("arrowleft")}${arrow("arrowdown")}${arrow("arrowright")}</div></div>`;
  const macBottom = `<div class="kb-row">${KB_MAC_BOTTOM.map(key).join("")}${arrow("arrowleft")}
    <div class="kb-arrow-stack">${arrow("arrowup")}${arrow("arrowdown")}</div>${arrow("arrowright")}</div>`;
  const board = `<div class="kb-board${mac ? " kb-board-mac" : ""}" aria-hidden="true"><div class="kb-main">${(mac ? KB_MAC_ROWS : KB_WINDOWS_ROWS).map(row).join("")}${mac ? macBottom : ""}</div>${mac ? "" : arrows}</div>`;
  const legend = `<div class="kb-legend">${Object.entries(KB_GROUPS).map(([g, l]) => `<span class="kbg-${g}"><i></i>${tr(l)}</span>`).join("")}<span class="kb-legend-note">${tr("文字を入力している間は効きません")}</span></div>`;
  const groups = kbCombos(mac);
  const comboLabels = new Map((mac ? [...kbCombos(mac, "control"), ...groups] : groups)
    .flatMap(([h, xs]) => xs.map(([ids, t]) => [ids, tr(h) + ": " + tr(t)])));
  const combos = `<div class="kb-combos">${groups.map(([h, xs]) => `<section><h4>${esc(tr(h))}</h4>${xs.map(([ids, t]) => `<button type="button" class="kb-combo" data-kb-combo="${esc(ids)}" data-kb-label="${esc(comboLabels.get(ids))}"><span>${caps(layoutIds(ids.split(" ")))}</span>${esc(tr(t))}</button>`).join("")}</section>`).join("")}</div>`;
  const dlg = document.createElement("dialog"); dlg.className = "ask keys-dlg"; dlg.id = "keysDlg";
  dlg.innerHTML = `<form method="dialog"><div class="kb-head">
    <header class="ask-head"><h3>${tr("ショートカットキー")}</h3><span class="memo-spacer"></span>
      <button type="button" class="btn sm" data-tour-replay>${I.spark || ""}${tr("この画面の説明")}</button>
      ${closeBtn('value="ok"', { cls: "", escKey: true, submit: true })}</header>
    <div class="kb-cap" aria-live="polite" tabindex="-1" autofocus><span class="kb-cap-k"></span><span class="kb-cap-t">${tr("キーにマウスを乗せるか、")}<b>${tr("実際に押してみて")}</b>${tr("ください（ここでは画面は切り替わりません）")}</span></div></div>
    <div class="kb-basic"><b>${tr("これだけで使えます")}</b><span><kbd>←</kbd><kbd>↑</kbd><kbd>↓</kbd><kbd>→</kbd>${tr("枠を動かす")}</span><span><kbd>Enter</kbd>${tr("押す")}</span><span><kbd>Esc</kbd>${tr("戻る")}</span></div>
    ${board}${legend}<h4 class="kb-sub">${tr("画面ごとの組み合わせ")} <span class="sub">${tr("（押すと、キーボードの上で光ります）")}</span></h4>${combos}</form>`;
  const context = viewHints.forShortcuts($("#view"));
  if (context) {
    const hint = document.createElement("div");
    hint.className = "kb-context";
    hint.setAttribute("aria-label", tr("この画面の操作"));
    hint.append(context);
    $(".ask-head .memo-spacer", dlg).replaceWith(hint);
  }
  document.body.appendChild(dlg);
  const capK = $(".kb-cap-k", dlg), capT = $(".kb-cap-t", dlg), def = capT.innerHTML;
  // 押したキーの複製を、キーの上にポンと浮かせて消す
  const boardEl = $(".kb-board", dlg), still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const popKey = (k) => {
    if (still) return;
    const b = boardEl.getBoundingClientRect(), r = k.getBoundingClientRect();
    const p = document.createElement("div");
    p.className = `kb-pop ${[...k.classList].filter((c) => c.startsWith("kbg-")).join(" ")}`;
    p.innerHTML = `<b>${k.querySelector("b")?.innerHTML || ""}</b>${k.querySelector("small") ? `<small>${k.querySelector("small").innerHTML}</small>` : ""}`;
    Object.assign(p.style, { left: `${r.left - b.left}px`, top: `${r.top - b.top}px`, width: `${Math.max(r.width, 46)}px`, height: `${r.height}px` });
    p.addEventListener("animationend", () => p.remove());
    boardEl.appendChild(p);
  };
  const light = (ids, text, pop) => {
    const positions = layoutIds(ids);
    $$(".kb-key.lit", dlg).forEach((k) => k.classList.remove("lit"));
    positions.forEach((id) => $$(`.kb-key[data-kb="${CSS.escape(id)}"], .kb-key[data-kb="${CSS.escape(id)}2"]`, dlg).forEach((k) => { k.classList.remove("lit"); void k.offsetWidth; k.classList.add("lit"); }));
    if (pop) positions.forEach((id) => { const k = $(`.kb-key[data-kb="${CSS.escape(id)}"]`, dlg); if (k) popKey(k); });
    capK.innerHTML = caps(positions); capT.innerHTML = text || def;
  };
  dlg.addEventListener("pointerover", (e) => { const k = e.target.closest(".kb-key[data-kb-desc]"); if (k) light([k.dataset.kb], esc(k.dataset.kbDesc)); const c = e.target.closest("[data-kb-combo]"); if (c) light(c.dataset.kbCombo.split(" "), esc(c.dataset.kbLabel)); });
  dlg.addEventListener("focusin", (e) => { const k = e.target.closest(".kb-key[data-kb-desc]"); if (k) light([k.dataset.kb], esc(k.dataset.kbDesc)); });
  dlg.addEventListener("click", (e) => { const c = e.target.closest("[data-kb-combo]"); if (c) { e.preventDefault(); light(c.dataset.kbCombo.split(" "), esc(c.dataset.kbLabel), true); } });
  // 実際に押したキーを光らせて、意味を出す（Esc は閉じる）
  dlg.addEventListener("keydown", (e) => {
    if (e.key === "Escape" || e.key === "Tab" || ((e.key === "Enter" || e.key === " ") && e.target.closest?.("button"))) return;
    e.preventDefault();
    // Option や Shift を押すと記号になる数字キーは、物理キーの位置で判定する。
    const digit = (e.altKey || e.shiftKey) && e.code.match(/^(?:Digit|Numpad)(\d)$/)?.[1];
    const letter = e.altKey && e.code.match(/^Key([A-Z])$/)?.[1].toLowerCase();   // Option changes the character on a Mac
    const raw = digit || letter || (e.key === "?" ? "/" : e.key.toLowerCase());
    const ids = [...KB_MODIFIERS.filter(([flag, id]) => e[flag] && raw !== id).map(([, id]) => id), raw];
    const s = single[raw];
    const combo = comboLabels.get(ids.join(" "));
    const helpKey = e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey;
    const description = combo || (helpKey && tr("この一覧（いま開いています）")) || (ids.length === 1 && s?.[2]);
    light(ids, description ? esc(description) : `<span class="sub">${esc(tr("{0} には何も割り当てていません", { 0: kbCap(raw, mac) }))}</span>`, !e.repeat);
  });
  dlg.addEventListener("close", () => dlg.remove()); showDismissibleDialog(dlg);
  // 開いたときの演出: 割り当てのあるキーを左上から順に軽く光らせる
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) $$(".kb-key.on", dlg).forEach((k, i) => { k.style.animationDelay = `${i * 28}ms`; k.classList.add("intro"); });
}
