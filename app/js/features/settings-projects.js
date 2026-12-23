/* Project display settings and work-folder registration. */
"use strict";

const PROJECT_COLOR_NAMES = ["青", "オレンジ", "青緑", "黄", "ピンク", "緑", "紫", "赤"];

function settingsProjects() {
  const folders = (D.folders || []).filter((folder) => !["資料", "docs"].includes(folder.role));
  const rows = PROJECTS.map((project) => {
    const id = esc(project.id);
    const linked = folders.filter((folder) => folder.project === project.id);
    const folderRows = linked.map((folder) => `<div class="set-agent project-folder-row">
      <div><b>${esc(folder.name)}</b><small class="sub">${esc(folder.path)}</small></div>
      <button type="button" class="btn sm" data-project-folder-remove="${esc(folder.path)}" aria-label="${esc(tr("「{0}」の登録を外す", { 0: folder.name }))}">${tr("登録を外す")}</button>
    </div>`).join("");
    return `<div class="set-block project-settings-row">
      <div class="set-agent">
        <span class="dot" style="--pc:${esc(project.color)}" aria-hidden="true"></span>
        <div><b>${esc(project.name || project.id)}</b></div>
        <button type="button" class="btn sm" data-project-edit="${id}" aria-label="${esc(tr("{0}を編集", { 0: project.name || project.id }))}">${tr("編集")}</button>
      </div>
      <details class="project-folders" data-detail-key="project-folders:${id}">
        <summary>${tr("作業フォルダ（{0}件）", { 0: linked.length })}</summary>
        ${folderRows}
        <button type="button" class="btn sm" data-project-folder-add="${id}">${I.plus}${tr("フォルダを足す")}</button>
      </details>
    </div>`;
  }).join("");
  return `<section class="panel reveal project-settings">
    <header class="panel-head"><h2>${I.folder}${tr("プロジェクト")}</h2>
      <button type="button" class="btn primary sm" data-project-edit="">${I.plus}${tr("プロジェクトを追加")}</button>
    </header>
    ${rows || `<p class="sub">${tr("プロジェクトがありません")}</p>`}
  </section>`;
}

function settingsProjectEdit(project, opener) {
  const dialog = document.createElement("dialog");
  dialog.className = "ask project-settings-edit";
  const name = project?.name || "";
  const currentColor = project ? PROJECT_COLOR_NAMES.findIndex((_, i) => project.color === `var(--c${i + 1})`) + 1 : 0;
  const colors = PROJECT_COLOR_NAMES.map((label, i) => {
    const color = i + 1;
    return `<label class="project-color-choice" title="${esc(tr(label))}">
      <input type="radio" name="color" value="${color}" aria-label="${esc(tr(label))}" ${color === currentColor ? "checked" : ""}>
      <span style="--pc:var(--c${color})" aria-hidden="true">${I.check}</span>
    </label>`;
  }).join("");
  dialog.setAttribute("aria-labelledby", "project-settings-edit-title");
  dialog.innerHTML = `<form method="dialog">
    <h3 id="project-settings-edit-title">${tr(project ? "プロジェクトを編集" : "プロジェクトを追加")}</h3>
    <label>${tr("プロジェクト名")}<input type="text" name="name" maxlength="${Math.max(40, name.length)}" value="${esc(name)}" required autofocus></label>
    ${project ? `<fieldset class="project-color-field"><legend>${tr("色")}</legend><div class="project-color-options">${colors}</div></fieldset>` : ""}
    <p class="sub project-edit-error" role="alert" hidden></p>
    ${askActions(tr(project ? "変更を保存" : "登録"))}
  </form>`;
  const form = $("form", dialog);
  const status = $(".project-edit-error", form);
  const buttons = $$("button", form);
  let saving = false;
  form.addEventListener("submit", async (event) => {
    if (event.submitter?.value === "cancel") return;
    event.preventDefault();
    if (saving) return;
    const nextName = form.elements.name.value.trim();
    const req = project ? { action: "update", id: project.id } : { action: "add", name: nextName };
    if (project) {
      const color = Number(form.elements.color.value);
      if (nextName !== name) req.name = nextName;
      if (color && color !== currentColor) req.color = color;
      if (!("name" in req || "color" in req)) { dialog.close(); return; }
    }
    saving = true;
    status.hidden = true;
    buttons.forEach((button) => { button.disabled = true; });
    try {
      const result = await api("/api/settings/projects", req);
      apply(result.data, false);
      dialog.close();
      toast(tr("保存しました"), "ok");
    } catch (error) {
      status.textContent = error.message;
      status.hidden = false;
    } finally {
      saving = false;
      buttons.forEach((button) => { button.disabled = false; });
    }
  });
  dialog.addEventListener("cancel", (event) => { if (saving) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    dialog.remove();
    const id = opener.dataset.projectEdit;
    (opener.isConnected ? opener : $(`[data-project-edit="${CSS.escape(id)}"]`))?.focus({ preventScroll: true });
  }, { once: true });
  document.body.appendChild(dialog);
  dialog.showModal();
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest?.("[data-project-edit], [data-project-folder-add], [data-project-folder-remove]");
  if (!button) return;
  const { projectEdit, projectFolderAdd, projectFolderRemove } = button.dataset;
  if (projectEdit !== undefined) {
    const project = PROJECTS.find((p) => p.id === projectEdit);
    if (project || projectEdit === "") settingsProjectEdit(project, button);
  } else if (projectFolderAdd !== undefined) {
    docsAddDlg({ fixedProject: projectFolderAdd, force: true });
  } else {
    const folder = (D.folders || []).find((f) => f.path === projectFolderRemove && !["資料", "docs"].includes(f.role));
    if (folder) await docsRemoveFolder({ ...folder, work: true });
  }
});
