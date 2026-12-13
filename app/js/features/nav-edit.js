/* Bridge — サイドバーを整える（使わない画面を隠す）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= サイドバーを整える: 画面ごとに出す・隠すを選ぶ（data/ui.yaml の nav_hidden。人ごと） =================
let navVisibilityWrite = Promise.resolve();

function setNavItemVisible(routeName, visible) {
  const result = navVisibilityWrite.then(async () => {
    const hidden = new Set(D.ui?.nav_hidden || []);
    if (visible) hidden.delete(routeName);
    else hidden.add(routeName);
    const next = [...hidden];
    const ui = SERVED ? await api("/api/ui", { nav_hidden: next }) : { nav_hidden: next };
    D.ui = { ...(D.ui || {}), nav_hidden: ui.nav_hidden };
    applyNav();
  });
  navVisibilityWrite = result.catch(() => {});
  return result;
}

// 隠した画面は、サイドバーとキーの割り当てから外れる（URL で開くことはできる）。「チャット」は隠せない
function navEditOpen() {
  if ($("#navEditDlg")) return;
  const rows = [];
  let group = "";
  $$("#nav > *").forEach((el) => {
    if (el.classList.contains("nav-group")) { group = el.textContent; rows.push(`<h4>${esc(group)}</h4>`); return; }
    if (!el.matches("a[data-route]")) return;
    const r = el.dataset.route, name = el.querySelector("span")?.textContent || r, icon = el.querySelector("svg")?.outerHTML || "";
    const fixed = r === "chat";
    rows.push(`<label class="ne-row ${fixed ? "fixed" : ""}"><span class="ne-ic">${icon}</span><span class="ne-name">${esc(name)}${el.dataset.ext ? `<small>${tr("拡張")}</small>` : ""}</span>
      <input type="checkbox" class="ne-sw" data-ne-route="${esc(r)}" ${el.hidden ? "" : "checked"} ${fixed ? "disabled" : ""} aria-label="${tr("{0} を出す", { 0: esc(name) })}"></label>`);
  });
  const dlg = document.createElement("dialog"); dlg.className = "ask ne-dlg"; dlg.id = "navEditDlg";
  dlg.innerHTML = `<form method="dialog"><header class="ask-head"><h3>${tr("サイドバーを整える")}</h3>
      <button type="submit" class="icon-btn" value="ok" aria-label="${tr("閉じる")}" title="${tr("閉じる（Esc）")}">${I.x}</button></header>
    ${typeof navStyleSeg === "function" ? navStyleSeg() : ""}
    <div data-nav-folder-settings></div>
    <p class="ask-hint">${tr("使わない画面はオフにして隠せます。")}</p>
    <div class="ne-list">${rows.join("")}</div></form>`;
  document.body.appendChild(dlg);
  navFolderSettings($("[data-nav-folder-settings]", dlg));
  dlg.addEventListener("change", async (e) => {
    const sw = e.target.closest("[data-ne-route]"); if (!sw) return;
    const link = $(`#nav a[data-route="${CSS.escape(sw.dataset.neRoute)}"]`);
    sw.disabled = true;
    try {
      await setNavItemVisible(sw.dataset.neRoute, sw.checked);
      if (!SERVED) toast(tr("この設定は serve 経由（http://localhost:8765）で保存できます"), "warn");
    } catch (ex) {
      toast(tr("保存できませんでした: {error}", { error: ex.message }), "err");
    } finally {
      sw.checked = !link?.hidden;
      sw.disabled = false;
    }
  });
  dlg.addEventListener("close", () => dlg.remove()); showDismissibleDialog(dlg);
}
$("#navEditBtn")?.addEventListener("click", navEditOpen);
