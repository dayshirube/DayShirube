/* DayShirube — マイパックで値の派生を作る・編集する。 */
"use strict";

function packCustomizeActions(p) {
  if (!p.customize && !p.customization) return "";
  const button = (mode, label) => `<button type="button" class="pk-action" data-pack-customize="${mode}" data-customize-id="${esc(p.id)}">${esc(tr(label))}</button>`;
  return button("derive", "値の派生を作る") + (p.customization && !p.source ? button("edit", "変更した値を編集") : "");
}

function packCustomizeDialog(sheet) {
  const dialog = document.createElement("dialog");
  dialog.className = "ask pk-fork-review pk-customize";
  const overrides = structuredClone(sheet.overrides);
  const layouts = structuredClone(sheet.values);
  const create = !sheet.id;
  const draftId = ("my-" + sheet.parent).slice(0, 41);
  const parent = (D.packs || []).find(p => p.id === sheet.parent);
  const title = parent && parent.official ? tr(parent.name) : sheet.name;
  const defaultName = tr("{0}（自分用）", { 0: title });
  const fields = Object.entries(sheet.fields).map(([key, field]) => {
    const label = esc(tr(field.label));
    if (field.type === "layout") return `<fieldset data-custom-layout="${esc(key)}"><legend>${label}</legend><div data-custom-rows></div>
      <button type="button" class="btn sm" data-custom-reset>${esc(tr("元の表示と順番に戻す"))}</button></fieldset>`;
    if (field.type === "choice") {
      const options = Object.fromEntries(field.items);
      const inherited = tr(options[sheet.inherited[key]]);
      return `<label class="ds-field">${label}<select class="ds-input" data-custom-field="${esc(key)}">
        <option value="">${esc(tr("元の設定を使う（{0}）", { 0: inherited }))}</option>
        ${field.items.map(([id, name]) => `<option value="${esc(id)}" ${overrides[key] === id ? "selected" : ""}>${esc(tr(name))}</option>`).join("")}
        </select></label>`;
    }
    const hint = sheet.inherited[key] === field.default ? tr(field.default) : sheet.inherited[key];
    return `<label class="ds-field">${label}<input class="ds-input" data-custom-field="${esc(key)}" maxlength="240"
      value="${esc(overrides[key] || "")}" placeholder="${esc(hint)}"></label>`;
  }).join("");
  dialog.innerHTML = `<form method="dialog"><h3>${esc(tr(create ? "値の派生を作る" : "変更した値を編集"))}</h3>
    ${sheet.skipped?.length ? `<p class="pk-err" role="status">${esc(tr("元の更新で使えなくなった設定: {0}", { 0: sheet.skipped.join("・") }))}</p>` : ""}
    <div class="pk-customize-fields">${create ? `<label class="ds-field">${esc(tr("新しいパックの ID"))}
      <input class="ds-input" name="id" value="${esc(draftId)}" maxlength="41" pattern="[a-z0-9][a-z0-9\\-]{0,40}" required></label>
      <label class="ds-field">${esc(tr("パックの名前"))}<input class="ds-input" name="name" value="${esc(defaultName)}" maxlength="80" required></label>` : ""}
      ${fields}</div>${askActions(tr("保存する"))}</form>`;

  function drawLayout(set) {
    const key = set.dataset.customLayout;
    const { order, hidden } = layouts[key];
    const labels = Object.fromEntries(sheet.fields[key].items);
    set.querySelector("[data-custom-rows]").innerHTML = order.map((id, i) => {
      const name = tr(labels[id]);
      return `<div class="pk-customize-row" data-custom-row="${esc(id)}">
        <label><input type="checkbox" data-custom-visible ${hidden.includes(id) ? "" : "checked"}>${esc(name)}</label>
        <button type="button" class="btn sm" data-custom-move="-1" aria-label="${esc(tr("{0}を上へ", { 0: name }))}" ${i === 0 ? "disabled" : ""}>${I.chevronUp}</button>
        <button type="button" class="btn sm" data-custom-move="1" aria-label="${esc(tr("{0}を下へ", { 0: name }))}" ${i === order.length - 1 ? "disabled" : ""}>${I.chevronDown}</button>
      </div>`;
    }).join("");
  }
  dialog.querySelectorAll("[data-custom-layout]").forEach(drawLayout);
  function rememberLayout(key, part) {
    const change = { ...overrides[key] };
    const value = layouts[key][part];
    const inherited = sheet.inherited[key][part];
    const equal = part === "hidden" ? value.length === inherited.length && value.every(id => inherited.includes(id))
      : value.every((id, index) => inherited[index] === id);
    if (equal) delete change[part];
    else change[part] = [...value];
    if (Object.keys(change).length) overrides[key] = change;
    else delete overrides[key];
  }
  dialog.addEventListener("input", ({ target }) => {
    const key = target.dataset.customField;
    if (key) {
      const value = target.value.trim();
      if (!value || value === sheet.inherited[key]) delete overrides[key];
      else overrides[key] = value;
    } else if (target.matches("[data-custom-visible]")) {
      const set = target.closest("[data-custom-layout]");
      const key = set.dataset.customLayout;
      layouts[key].hidden = Array.from(set.querySelectorAll("[data-custom-visible]:not(:checked)"),
        box => box.closest("[data-custom-row]").dataset.customRow);
      rememberLayout(key, "hidden");
    }
  });
  dialog.addEventListener("click", ({ target }) => {
    const button = target.closest("[data-custom-move], [data-custom-reset]");
    if (!button) return;
    const set = button.closest("[data-custom-layout]");
    const key = set.dataset.customLayout;
    if (button.hasAttribute("data-custom-reset")) {
      layouts[key] = structuredClone(sheet.inherited[key]);
      delete overrides[key];
      drawLayout(set);
      return;
    }
    const id = button.closest("[data-custom-row]").dataset.customRow;
    const order = layouts[key].order;
    const index = order.indexOf(id), next = index + Number(button.dataset.customMove);
    [order[index], order[next]] = [order[next], order[index]];
    rememberLayout(key, "order");
    drawLayout(set);
    const row = set.querySelector(`[data-custom-row="${id}"]`);
    (row?.querySelector(`[data-custom-move="${button.dataset.customMove}"]:not(:disabled)`) || row?.querySelector("input"))?.focus();
  });
  return new Promise(resolve => {
    document.body.appendChild(dialog);
    dialog.addEventListener("close", () => {
      const form = new FormData(dialog.querySelector("form"));
      const result = dialog.returnValue === "ok" ? { id: sheet.id || form.get("id"), name: form.get("name"),
        parent: sheet.parent, token: sheet.token, edit: !create, overrides } : null;
      dialog.remove();
      resolve(result);
    }, { once: true });
    dialog.showModal();
  });
}

document.addEventListener("click", async event => {
  const button = event.target.closest?.("[data-pack-customize]");
  if (!button || button.disabled) return;
  button.disabled = true;
  try {
    const sheet = await api("/api/pack-customize", { action: "load", id: button.dataset.customizeId, derive: button.dataset.packCustomize === "derive" });
    const result = await packCustomizeDialog(sheet);
    if (result) {
      await api("/api/pack-customize", { action: "save", ...result });
      location.reload();
    }
  } catch (error) {
    toast(tr("保存できませんでした: {error}", { error: error.message }), "err");
  } finally {
    button.disabled = false;
  }
});
