/* Bridge — サイドバーを整える（使わない画面を隠す）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= サイドバーを整える: 画面ごとに出す・隠すを選ぶ（data/ui.yaml の nav_hidden。人ごと） =================
// 隠した画面は、サイドバーとキーの割り当てから外れる（URL で開くことはできる）。「今日」は隠せない
function navEditOpen() {
  if ($("#navEditDlg")) return;
  const rows = [];
  let group = "";
  $$("#nav > *").forEach((el) => {
    if (el.classList.contains("nav-group")) { group = el.textContent; rows.push(`<h4>${esc(group)}</h4>`); return; }
    if (!el.matches("a[data-route]")) return;
    const r = el.dataset.route, name = el.querySelector("span")?.textContent || r, icon = el.querySelector("svg")?.outerHTML || "";
    const fixed = r === "today";
    rows.push(`<label class="ne-row ${fixed ? "fixed" : ""}"><span class="ne-ic">${icon}</span><span class="ne-name">${esc(name)}${el.dataset.ext ? `<small>${tr("拡張")}</small>` : ""}</span>
      <input type="checkbox" class="ne-sw" data-ne-route="${esc(r)}" ${el.hidden ? "" : "checked"} ${fixed ? "disabled" : ""} aria-label="${tr("{0} を出す", { 0: esc(name) })}"></label>`);
  });
  const dlg = document.createElement("dialog"); dlg.className = "ask ne-dlg"; dlg.id = "navEditDlg";
  dlg.innerHTML = `<form method="dialog"><header class="ask-head"><h3>${tr("サイドバーを整える")}</h3>
      <button type="submit" class="icon-btn" value="ok" aria-label="${tr("閉じる")}" title="${tr("閉じる（Esc）")}">${I.x}</button></header>
    ${typeof navStyleSeg === "function" ? navStyleSeg() : ""}
    <p class="ask-hint">${tr("使わない画面はオフにして隠せます。")}</p>
    <div class="ne-list">${rows.join("")}</div></form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener("change", async (e) => {
    const sw = e.target.closest("[data-ne-route]"); if (!sw) return;
    const prev = D.ui?.nav_hidden || [];
    const switches = $$("[data-ne-route]", dlg);
    const listed = new Set(switches.map((x) => x.dataset.neRoute));
    const hidden = [...prev.filter((route) => !listed.has(route)), ...switches.filter((x) => !x.checked).map((x) => x.dataset.neRoute)];
    D.ui = { ...(D.ui || {}), nav_hidden: hidden }; applyNav();
    if (!SERVED) { toast(tr("この設定は serve 経由（http://localhost:8765）で保存できます"), "warn"); return; }
    try { const ui = await api("/api/ui", { nav_hidden: hidden }); D.ui = { ...D.ui, nav_hidden: ui.nav_hidden }; applyNav(); }
    catch (ex) { D.ui = { ...(D.ui || {}), nav_hidden: prev }; applyNav(); sw.checked = !sw.checked; toast(tr("保存できませんでした: {error}", { error: ex.message }), "err"); }
  });
  dlg.addEventListener("close", () => dlg.remove()); showDismissibleDialog(dlg);
}
$("#navEditBtn")?.addEventListener("click", navEditOpen);
