/* マイパックの、自分用コード派生の作成・更新。 */
"use strict";

function packCodeForkActions(p) {
  const button = (action, label) =>
    `<button type="button" class="pk-action" data-pack-code="${action}" data-pack-code-id="${esc(p.id)}">${esc(tr(label))}</button>`;
  if (p.code_fork && p.error) return button("help", "コード派生の修正をAIに相談");
  if (p.error) return "";
  if (p.forkable) return button("create", "自分用のコード派生を作る");
  if (!p.code_fork) return "";
  return button("preview", p.based_on.updated ? "元の更新を取り込む" : "元の更新を確認")
    + (p.can_undo ? button("undo", "前の版に切り替える") : "")
    + button("help", "コード派生の修正をAIに相談");
}

function packCodeForkCreate(p) {
  const dlg = document.createElement("dialog");
  dlg.className = "ask";
  dlg.innerHTML = `<form method="dialog">
    <h3>${esc(tr("自分用のコード派生を作る"))}</h3>
    <p>${esc(tr("「{0}」のコードをコピーし、元と同じデータを使います。", { 0: packDisplayName(p) }))}</p>
    <label class="ds-field">${esc(tr("新しいパックの ID"))}
      <input class="ds-input" name="id" value="${esc(("my-" + p.id).slice(0, 41))}" maxlength="41"
        pattern="[a-z0-9][a-z0-9\\-]{0,40}" required>
    </label>
    <label class="ds-field">${esc(tr("パックの名前"))}
      <input class="ds-input" name="name" value="${esc(tr("{0}（自分用）", { 0: packDisplayName(p) }))}" maxlength="80">
    </label>
    ${askActions(tr("作る"))}
  </form>`;
  return new Promise(resolve => {
    document.body.appendChild(dlg);
    dlg.addEventListener("close", () => {
      const fields = new FormData(dlg.querySelector("form"));
      dlg.remove();
      resolve(dlg.returnValue === "ok" ? { id: fields.get("id"), name: fields.get("name") } : null);
    }, { once: true });
    dlg.showModal();
    dlg.querySelector("[name=id]").select();
  });
}

function packCodeForkReview(change) {
  const blocked = change.error || change.conflicts.length;
  const sections = [];
  for (const [key, label] of [["added", "追加"], ["removed", "削除"], ["changed", "変更"], ["conflicts", "競合"]]) {
    if (!change[key].length) continue;
    const rows = change[key].map(path => {
      const patch = Object.hasOwn(change.diffs, path) ? change.diffs[path] : "";
      return patch ? `<li><details><summary>${esc(path)}</summary><pre>${esc(patch)}</pre></details></li>` : `<li>${esc(path)}</li>`;
    });
    sections.push(`<section><h4>${esc(tr(label))}</h4><ul>${rows.join("")}</ul></section>`);
  }
  const dlg = document.createElement("dialog");
  dlg.className = "ask pk-fork-review";
  dlg.innerHTML = `<form method="dialog">
    <h3>${esc(tr(blocked ? "取り込みを止めました" : "元の更新を取り込む"))}</h3>
    <p>${esc(tr("元の版 {0} → {1}", { 0: change.from, 1: change.to }))}</p>
    ${!blocked && change.kept ? `<p>${esc(tr("手元で直したところを引き継ぎます。"))}</p>` : ""}
    <div class="pk-fork-diffs">${sections.join("")}</div>
    ${change.error ? `<p class="pk-err">${esc(change.error)}</p>` : ""}
    ${change.disable ? `<p>${esc(tr("権限・通信先・AIへの指示に変更があります。取り込み後は停止します。"))}</p>` : ""}
    ${askActions(blocked ? null : tr("元の更新を取り込む"), { cancel: blocked ? tr("閉じる") : undefined })}
  </form>`;
  return new Promise(resolve => {
    document.body.appendChild(dlg);
    dlg.addEventListener("close", () => {
      dlg.remove();
      resolve(dlg.returnValue === "ok");
    }, { once: true });
    dlg.showModal();
    dlg.querySelector("button[value=cancel]").focus();
  });
}

// Also used for remixes and for received packs edited here (change: the review that came with the update check)
async function packCodeForkUpdate(p, change = null) {
  change ||= await api("/api/pack-code-fork", { action: "preview", id: p.id });
  if (!change.available) {
    toast(tr("元の更新はありません"));
    return false;
  }
  if (change.conflicts.length) return packForkResolve(p, change);
  if (!(await packCodeForkReview(change))) return false;
  await api("/api/pack-code-fork", { action: "apply", id: p.id, token: change.token });
  return true;
}

document.addEventListener("click", async e => {
  const button = e.target.closest?.("[data-pack-code]");
  if (!button) return;
  const p = (D.packs || []).find(p => p.id === button.dataset.packCodeId);
  if (!p || button.disabled) return;
  button.disabled = true;
  try {
    switch (button.dataset.packCode) {
      case "create": {
        const fields = await packCodeForkCreate(p);
        if (!fields) return;
        const result = await api("/api/pack-code-fork", { action: "create", parent: p.id, ...fields });
        if (button.closest("#drawer")) closeDrawer();
        D.packs = result.packs;
        render(false);
        toast(tr("コード派生を作りました"));
        break;
      }
      case "preview":
        if (await packCodeForkUpdate(p)) location.reload();
        break;
      case "undo":
        if (await askOk(tr("「{0}」を前の版に切り替えますか？", { 0: p.name }), { ok: tr("前の版に切り替える") })) {
          await api("/api/pack-code-fork", { action: "undo", id: p.id });
          location.reload();
        }
        break;
      case "help":
        await chatOpenDraft([
          tr("パック「{0}」（{1}）のコード派生の動作を確認し、必要な修正を提案してください。", { 0: p.name, 1: p.id }),
          p.error || "",
        ].filter(Boolean).join("\n"));
        break;
    }
  } catch (ex) {
    toast(tr("保存できませんでした: {error}", { error: ex.message }), "err");
  } finally {
    button.disabled = false;
  }
});
