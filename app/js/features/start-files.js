/* Optional, per-folder starter documents. Only checked names are used on save. */
"use strict";

function startFiles(path, group) {
  const files = group.inventory?.[path];
  if (!files) return "";
  const picked = group.entries?.[path] || [];
  const statuses = { existing: "既存", blocked: "対象外", protected: "既存・同期なし", syncing: "同期中" };
  const missing = ENTRY_FILES.filter((name) => files[name] === "missing");
  const selectLabel = missing.some((name) => !picked.includes(name)) ? "不足分を選択" : "資料の選択を解除";
  const entries = ENTRY_FILES.map((name) => {
    const status = files[name];
    const writable = status === "missing" || status === "sync";
    const title = tr(ENTRY_FILE_LABELS[name]);
    return `<label class="start-file" data-entry="${name}" data-state="${status}" title="${esc(tr(ENTRY_FILE_ROLES[name]))}">
      ${writable ? `<input type="checkbox" value="${name}" ${picked.includes(name) ? "checked" : ""}>` : I.file}
      <span>${esc(title)}<small>${name}</small></span>
      <small>${tr(writable ? (status === "sync" ? "自動同期" : "新規作成") : statuses[status])}</small>
    </label>`;
  });
  return `<section class="start-files" data-start-files="${esc(path)}" aria-label="${esc(chatBaseName(path))}">
    <header><b>${tr("フォルダの資料")}</b>
      ${missing.length ? `<button class="btn sm" type="button" data-select-files>${tr(selectLabel)}</button>` : ""}</header>
    <div>${entries.join("")}</div>
    ${["README.md", "CHANGELOG.md", "STATUS.yaml", "TASKS.md"].some(n => ["existing", "protected", "syncing"].includes(files[n]))
      ? `<button class="btn sm" type="button" data-start-suggest>${I.file}${tr("資料から初期設定を提案")}</button>` : ""}
    <small class="sub">${tr("既存の資料はそのまま残します。")}
    ${missing.includes("README.md") || missing.includes("STATUS.yaml") ? tr("新規作成時は、目的を README と状況に、最初のタスクを状況に記載します。") : ""}
    ${files["TASKS.md"] === "sync" ? tr("自動同期を選ぶと、このプロジェクトのタスク一覧を継続して書き出します。") : ""}</small>
  </section>`;
}

function startFilesRead(row) {
  const inventory = {}, entries = {};
  for (const panel of row.querySelectorAll("[data-start-files]")) {
    const path = panel.dataset.startFiles;
    inventory[path] = Object.fromEntries([...panel.querySelectorAll("[data-entry]")].map((el) => [el.dataset.entry, el.dataset.state]));
    entries[path] = [...panel.querySelectorAll("input:checked")].map((el) => el.value);
  }
  return { inventory, entries };
}

document.addEventListener("click", (event) => {
  const button = event.target.closest?.("[data-select-files]");
  if (!button || START.saving) return;
  const boxes = [...button.closest("[data-start-files]").querySelectorAll('[data-state="missing"] input')];
  const select = boxes.some((box) => !box.checked);
  for (const box of boxes) box.checked = select;
  startRemember(button.form);
});

function startFileSummary(groups) {
  const choices = groups.flatMap((g) => g.folders.flatMap((path) => g.entries?.[path] || []));
  const sync = choices.filter((name) => name === "TASKS.md").length;
  const create = choices.length - sync;
  return [create && tr("資料を {n} 件作成", { n: create }), sync && tr("タスクの同期を {n} 件開始", { n: sync })]
    .filter(Boolean).join(" · ") || tr("資料の作成・同期設定の変更はありません。");
}

function startDocLinks(item) {
  return item.folders.map((path) => {
    const docs = item.docs?.[path];
    if (!docs || !Object.keys(docs).length) return "";
    const links = ENTRY_FILES.filter((name) => docs[name]).map((name) =>
      `<button class="btn sm" type="button" data-doc="${esc(docs[name])}" title="${esc(docs[name])}">${I.file}${esc(tr(ENTRY_FILE_LABELS[name]))}</button>`);
    return `<div class="start-doc-links"><small title="${esc(path)}">${esc(chatBaseName(path))}</small>${links.join("")}</div>`;
  }).join("");
}
