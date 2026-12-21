/* A personal copy of a pack that now ships as a standard pack (bookkeeping, cloud-costs, ...) can switch to the standard
 * version from its card in My packs. The copy moves to the shelf (restorable from 見つける) and the records stay
 * (tools/pack_switch.py). */
"use strict";

const packSwitchNote = (p) => (SERVED && p.standard_version ? esc(tr("標準版 v{0} があります", { 0: p.standard_version })) : "");
const packSwitchButton = (p) => (SERVED && p.standard_version
  ? `<button type="button" class="pk-action" data-pack-switch="${esc(p.id)}">${tr("標準版にする")}</button>` : "");

document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-pack-switch]"); if (!b) return;
  const p = (D.packs || []).find((x) => x.id === b.dataset.packSwitch && x.standard_version); if (!p) return;
  const text = tr("「{0}」を標準版 v{1} に切り替えますか？", { 0: packDisplayName(p), 1: p.standard_version }) + "\n"
    + tr("記録はそのまま使えます。今の版（v{0}）は消さずに packs/_uninstalled/ に残します。", { 0: p.version || "" });
  if (!(await askOk(text, { ok: tr("標準版にする") }))) return;
  b.disabled = true;
  try {
    const res = await api("/api/packs", { action: "switch-standard", id: p.id });
    if (packAssetsChanged(res.packs)) { packReload(); return; }
    D.packs = res.packs; D.pack_shelf = res.pack_shelf;
    applyNav(); render(false);
    toast(tr("「{0}」を標準版にしました", { 0: packDisplayName(p) }));
  } catch (ex) { b.disabled = false; toast(tr("保存できませんでした: {error}", { error: ex.message }), "err"); }
});
