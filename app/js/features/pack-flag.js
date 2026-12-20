// Report a pack from outside the app to the official catalog (docs/pack-safety.md ④).
// The "…" menu opens a dialog; the filled GitHub issue form opens in a new tab and the person sends it there.
function packFlagAction(p) {
  if (!SERVED || p.official || p.code_fork || p.error || !(p.source || p.source_catalog)) return "";
  return `<button type="button" class="pk-action" data-pk-flag="${esc(p.id)}">${I.alert}${tr("問題を知らせる")}</button>`;
}

const PACK_FLAG_REPO = "https://github.com/dayshirube/packs/issues/new";

function packFlagUrl(item, kind, details, max) {
  const q = new URLSearchParams({ template: "report.yml", title: `[${tr("通報")}] ${item.id} ${kind}` });
  for (const [k, v] of [["pack", item.id], ["version", item.version], ["sha256", item.sha256], ["source", item.source],
    ["kind", kind], ["details", details.trim().slice(0, max)]]) if (v) q.set(k, v);
  return `${PACK_FLAG_REPO}?${q}`;
}

async function packFlagOpen(id) {
  let info;
  try { info = await api("/api/packs", { action: "flag", id }); } catch (e) { toast(e.message || tr("開けませんでした")); return; }
  const { item, kinds, max } = info;
  const dlg = document.createElement("dialog");
  dlg.className = "ask pk-flag";
  dlg.innerHTML = `<form method="dialog">
    <h3>${esc(tr("「{0}」の問題を知らせる", { 0: item.name }))}</h3>
    <p class="pk-flag-lead">${esc(tr("公式の置き場（GitHub）に知らせます。送る前に GitHub で中身を確かめられます。書いた内容は公開されます。"))}</p>
    <fieldset class="pk-flag-kinds"><legend>${esc(tr("どんな問題ですか"))}</legend>
      ${kinds.map((k, i) => `<label><input type="radio" name="kind" value="${esc(k)}"${i ? "" : " checked"}>${esc(tr(k))}</label>`).join("")}
    </fieldset>
    <label class="pk-flag-details">${esc(tr("気づいたこと（任意）"))}
      <textarea name="details" rows="3" maxlength="${max}" placeholder="${esc(tr("どの画面で何が起きたか。自分の情報は書かないでください"))}"></textarea></label>
    ${item.enabled ? `<label class="pk-cf-ack"><input type="checkbox" name="stop" checked>${esc(tr("このパックを今すぐ止める"))}</label>` : ""}
    ${askActions(tr("GitHub で送る"), { cancel: tr("やめる"), value: "send" })}
  </form>`;
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.querySelector("form").addEventListener("submit", async ev => {
    const f = ev.target;
    if (ev.submitter?.value !== "send") return;   // cancel closes the dialog
    ev.preventDefault();
    // Build and open synchronously so the browser does not block the new tab.
    window.open(packFlagUrl(item, f.kind.value, f.details.value, max), "_blank", "noopener");
    const stop = f.stop?.checked;
    dlg.close();
    if (!stop) { toast(tr("GitHub で送ってください")); return; }
    try { await api("/api/packs", { id: item.id, enabled: false }); location.reload(); }
    catch (e) { toast(e.message || tr("止められませんでした")); }
  });
  dlg.showModal();
}

document.addEventListener("click", e => {
  const b = e.target.closest?.("[data-pk-flag]"); if (!b) return;
  e.preventDefault();
  b.closest("details")?.removeAttribute("open");
  packFlagOpen(b.dataset.pkFlag);
});
