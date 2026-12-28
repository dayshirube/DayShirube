/* Initial work selection. Folder paths stay local and are never part of the AI prompt. */
"use strict";

const startRegistered = (path) => chatFolders().find((f) => f.path === path);
const startEmptyGroup = () => ({ folders: [] });
const startGroupFilled = (g) => !!(g.project || g.folders.length || ["name", "task", "deadline", "goal", "summary", "due", "member"].some((k) => g[k]?.trim()));
const startHandoff = () => START.data?.handoff || {};
function startProjectFields(v) {
  const groups = v.groups || [startEmptyGroup()];
  const paths = groups.flatMap((g) => g.folders);
  const available = chatFolders().filter((f) => !paths.includes(f.path));
  const unlinked = PROJECTS.filter((p) => p.id !== "misc" && p.status === "active" &&
    !groups.some((g) => g.project === p.id) && !chatFolders().some((f) => f.pid === p.id));
  const manual = startAiSelection().manual;
  const entries = groups.map((g, i) => {
    const input = (name, label, max, type = "text", hint = "") => `<label class="ds-field">${tr(label)}
      <input type="${type}" name="${name}" value="${esc(g[name] || "")}" maxlength="${max}" ${hint ? `placeholder="${esc(tr(hint))}"` : ""} ${(name === "name" && (!startSigninCovers() || groups.length > 1 || startGroupFilled(g))) || (name === "task" && g.deadline) ? "required" : ""}></label>`;
    const project = PROJECTS.find((p) => p.id === g.project);
    return `<fieldset data-start-group="${i}" data-start-project="${esc(g.project || "")}">
      ${groups.length > 1 ? `<legend>${tr("プロジェクト {n}", { n: i + 1 })}</legend>` : ""}
      <div class="start-acts">
        <button type="button" class="btn sm" data-pick-folder>${I.folder}${tr(g.folders.length ? "同じプロジェクトに追加" : "この PC から選ぶ")}</button>
        ${!g.folders.length && !project ? `<button type="button" class="btn sm" data-name-only>${tr("名前だけで始める")}</button>` : ""}
        ${groups.length > 1 ? `<button type="button" class="btn sm" data-remove-group>${tr("取り消す")}</button>` : ""}
      </div>
      ${g.folders.map((path) => `<div class="start-folder"><label><input type="radio" name="place" value="${esc(path)}" ${path === (v.place || paths[0]) ? "checked" : ""}>
        <span><b>${esc(chatBaseName(path))}</b> ${startRegistered(path) ? tr("登録済み") : ""}<small>${esc(path)}</small></span></label>
        ${iconBtn(I.trash, tr("外す"), "data-remove-folder")}</div>${startFiles(path, g)}`).join("")}
      ${project ? `<b>${tr("登録済み")} · ${esc(project.name)}</b>` : input("name", "プロジェクト名", 40, "text", "例：サイトのリニューアル")}
      <div class="start-task-pair">
        ${input("task", "最初にやること（任意）", 120, "text", "例：トップページの原稿を確認する")}
        ${input("deadline", "タスクの期限（任意）", 10, "date")}
      </div>
      ${project ? "" : `<details ${g.open || g.goal || g.summary || g.due || g.member ? "open" : ""}><summary>${tr("目的・状況・目標日・関係者（任意）")}</summary>
        ${input("goal", "目的（任意）", 200)}${input("summary", "現在の状況（任意）", 200)}${input("due", "プロジェクトの目標日", 10, "date")}${input("member", "関係者の名前", 40)}</details>`}
    </fieldset>`;
  });
  return `${available.length || unlinked.length ? `<label class="ds-field">${tr("登録済みの作業先を使う")}<select data-reuse-folder><option value="">${tr("選んでください")}</option>
    ${unlinked.map((p) => `<option value="${esc(p.id)}" data-existing-project>${esc(p.name)}</option>`).join("")}
    ${available.map((f) => `<option value="${esc(f.path)}">${esc(f.p.name)} · ${esc(f.path)}</option>`).join("")}</select></label>` : ""}
    ${paths.length ? `<small class="sub">${tr(manual ? "最初に開くフォルダを選んでください。" : "最初に開くフォルダを選んでください。AI は選んだ場所で始まります。")}</small>` : ""}
    ${groups.some((g) => g.folders.length > 1) ? `<small class="sub">${tr("同じプロジェクトの別のフォルダも、AI の作業範囲に含まれることがあります。")}</small>` : ""}
    ${entries.join("")}
    <button type="button" class="btn sm" data-new-group>${I.plus || ""}${tr("別のプロジェクトを作る")}</button>
    <div class="start-result" data-project-summary aria-live="polite">${startProjectSummary({ ...v, groups })}</div>`;
}

function startProjectSummary(v) {
  const tasks = v.groups.filter((g) => g.task?.trim());
  const count = v.groups.flatMap((g) => g.folders).filter((path) => !startRegistered(path)).length;
  if (!count && !tasks.length && !v.groups.some((g) => g.project || g.name?.trim())) {
    return `<span>${tr("プロジェクト名だけで保存できます。最初のタスクを入れると「今日」に表示されます。")}</span>`;
  }
  const title = (g) => g.name?.trim() || PROJECTS.find((p) => p.id === g.project)?.name || "";
  return `${tasks.length ? `<small>${tr("今日の見本")}</small>` : ""}
    ${tasks.map((g) => `<div class="start-preview-task"><span>${esc(title(g))}</span><b>${esc(g.task)}</b><time>${esc(g.deadline || "")}</time></div>`).join("")}
    ${v.place ? `<small>${tr("最初の作業先")} · ${esc(v.place)}</small>` : ""}
    <span>${tr("新規登録　プロジェクト {p} 件・フォルダ {f} 件・タスク {t} 件", { p: v.groups.filter((g) => !g.project && g.name?.trim()).length, f: count, t: tasks.length })}</span>
    <small>${startFileSummary(v.groups)}</small>`;
}

function startReadProjects(form) {
  for (const b of form.querySelectorAll("[data-select-files]")) {
    const unchecked = b.closest("[data-start-files]").querySelector('[data-state="missing"] input:not(:checked)');
    b.textContent = tr(unchecked ? "不足分を選択" : "資料の選択を解除");
  }
  const fd = new FormData(form);
  for (const row of form.querySelectorAll("[data-start-group]")) {
    const task = row.querySelector("[name=task]");
    task.required = !!row.querySelector("[name=deadline]").value;
    task.setCustomValidity(task.required && !task.value.trim() ? tr("期限を設定するタスクを入力してください") : "");
  }
  const rows = [...form.querySelectorAll("[data-start-group]")];
  const groups = rows.map((row) => ({
    ...startFilesRead(row),
    ...Object.fromEntries([...row.querySelectorAll("input[name]:not([type=radio])")].map((el) => [el.name, el.value])),
    folders: [...row.querySelectorAll("[name=place]")].map((el) => el.value),
    project: row.dataset.startProject, open: !!row.querySelector("details[open]"),
  }));
  rows.forEach((row, i) => { const name = row.querySelector("[name=name]"); if (name) name.required = !startSigninCovers() || rows.length > 1 || startGroupFilled(groups[i]); });
  return { kind: "projects", groups, place: fd.get("place") || "",
    request: form.dataset.request ||= aiRequestId() };
}

function startChangeGroups(form, change) {
  const v = startReadProjects(form);
  change(v.groups);
  const paths = v.groups.flatMap((g) => g.folders);
  if (!paths.includes(v.place)) v.place = paths[0] || "";
  START.draft = v;
  START.saveError = "";
  render(false);
}

async function startIncludeFolder(form, index, path) {
  let files;
  try {
    ({ files } = await api("/api/start", { kind: "folder-files", path }));
  } catch (err) {
    toast(tr("資料を確認できませんでした: {error}", { error: err.message }), "err");
    return;
  }
  if (!form.isConnected || START.saving) return;
  startChangeGroups(form, (groups) => {
    if (groups.some((g) => g.folders.includes(path))) return;
    const match = startRegistered(path);
    let group = groups[index];
    if (match) {
      const found = groups.find((g) => g.project === match.pid);
      if (found) group = found;
      else if (group.project || group.folders.length || group.name || group.task || group.goal || group.summary || group.member || group.due || group.deadline) {
        group = startEmptyGroup();
        groups.push(group);
      }
      group.project = match.pid;
    }
    group.folders.push(path);
    (group.inventory ||= {})[path] = files;
    (group.entries ||= {})[path] = [];
    if (!group.project && !group.name) group.name = chatBaseName(path).slice(0, 40);
  });
}

document.addEventListener("change", (e) => {
  if (!e.target.matches("[data-reuse-folder]") || !e.target.value) return;
  if (!e.target.selectedOptions[0].hasAttribute("data-existing-project")) {
    startIncludeFolder(e.target.form, 0, e.target.value);
    e.target.value = "";
    return;
  }
  startChangeGroups(e.target.form, (groups) => {
    const empty = groups.find((g) => !g.project && !g.folders.length && !g.name && !g.task && !g.goal && !g.summary && !g.member && !g.due && !g.deadline);
    if (empty) empty.project = e.target.value;
    else groups.push({ project: e.target.value, folders: [] });
  });
});
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.('[data-start-form="projects"] button');
  if (!b || START.saving) return;
  const form = b.form, row = b.closest("[data-start-group]"), index = Number(row?.dataset.startGroup);
  if (b.matches("[data-name-only]")) row.querySelector("[name=name]").focus();
  if (b.matches("[data-new-group]")) {
    const next = form.querySelectorAll("[data-start-group]").length;
    startChangeGroups(form, (groups) => groups.push(startEmptyGroup()));
    document.querySelector(`[data-start-group="${next}"] [name=name]`)?.focus();
  }
  if (b.matches("[data-remove-group]")) startChangeGroups(form, (groups) => groups.splice(index, 1));
  if (b.matches("[data-remove-folder]")) startChangeGroups(form, (groups) => {
    const group = groups[index];
    group.folders = group.folders.filter((path) => path !== b.parentElement.querySelector("input").value);
    if (!group.folders.length) group.project = "";
  });
  if (!b.matches("[data-pick-folder]")) return;
  b.disabled = true;
  try {
    const res = await api("/api/folders", { action: "pick", kind: "work" });
    if (res.path && form.isConnected && !START.saving) {
      const existing = [...form.querySelectorAll("[name=place]")].find((el) => el.value === res.path);
      if (existing) {
        existing.focus();
        toast(tr("このフォルダは選択済みです。"));
      } else await startIncludeFolder(form, index, res.path);
    }
  } catch (err) { toast(tr("選ぶ画面を開けませんでした: {error}", { error: err.message }), "err"); }
  finally { b.disabled = false; }
});

function startSelection() {
  const state = startHandoff();
  const items = (state.items || []).filter((x) => PROJECTS.some((p) => p.id === x.project));
  const item = items.find((x) => x.folders.includes(state.place)) || items[0];
  const place = item?.folders.includes(state.place) ? state.place : "";
  const project = PROJECTS.find((p) => p.id === item?.project);
  const missing = !!state.place && (!place || startRegistered(place)?.pid !== item.project || !START.data.available.includes(place));
  return { items, project, place, missing, task: BY_ID[item?.task] };
}

function startTodayTasks() {
  if (startHandoff().day !== iso(TODAY)) return "";
  return startSelection().items.map((x) => BY_ID[x.task]).filter((t) => t && !["done", "dropped"].includes(t.status))
    .map((t) => `<div class="readonly-note start-banner"><b>${tr("最初にやること")}</b>
      <button class="btn sm" data-task="${esc(t.id)}">${esc(t.id)}　${esc(t.title)}</button></div>`).join("");
}

function startSummary() {
  const { items, place, missing, project } = startSelection();
  const v = startStep("hours").actions[0].values;
  const day = startDayModel(v);
  const focus = D.profile?.preferences?.focus_time;
  const ui = D.ui || {};
  const skin = lookSkins().find((p) => p.id === ui.skin);
  const brightness = LOOK_THEMES.find(([id]) => id === (ui.theme || ""));
  const color = LOOK_ACCENTS.find(([id]) => id === ui.accent);
  const selection = startAiSelection();
  const values = {
    welcome: [skin ? (skin.official ? tr(skin.name) : skin.name) : tr("標準"), brightness && tr(brightness[1]), color && tr(color[1])].filter(Boolean).join(" · "),
    ai: selection.manual ? tr("AI なし") : selection.agents[0] ? startAgentName(selection.agents[0]) : startWish().ai ? "DayShirube AI" : "",
    hours: day && [v.work_start + " – " + v.work_end, startDayParts(day).sum, focus && tr(focus)].filter(Boolean).join(" · "),
    projects: project?.name || startStep("projects").detail,
    phone: tr({ wish: "申し込み後に登録", kept: "ほかの PC のまま" }[startPhoneChoice()] || "登録済み"),
    buy: !startBuyPlan() ? (startSigninOn() ? startPlanName() : tr("なし")) : startBuyChoice() === "invite" ? tr("招待") : tr("申し込み済み"),
  };
  const review = startSetupPages().map((id) => {
    const later = startDeferred(id);
    return `<button type="button" data-start-go="${id}" class="start-review-item">
      <small>${tr(startLabel(id))}</small>
      <b>${later ? tr("あとで決める") : esc(values[id] || "–")}</b>${later ? I.clock : I.edit}</button>`;
  }).join("");
  return `<div class="start-result start-summary">
    ${v.name ? `<b>${esc(tr("{name}さん、お待たせしました。", { name: v.name }))}</b>` : ""}
    <nav class="start-review" aria-label="${tr("設定を見直す")}">${review}</nav>
    ${items.map((x) => {
      const label = items.length > 1 ? PROJECTS.find((p) => p.id === x.project).name : "";
      const folders = x.folders.length ? tr("フォルダ {n} 件", { n: x.folders.length }) : "";
      const task = BY_ID[x.task];
      const detail = [label, folders].filter(Boolean).join(" · ");
      return detail || task ? `<span>${esc(detail || tr("最初にやること"))}${task ? `<b>${esc(x.task)}　${esc(task.title)}</b>` : ""}</span>` : "";
    }).join("")}
    ${items.map(startDocLinks).join("")}
    ${missing ? `<strong>${tr("作業先が見つかりません。プロジェクトから選び直してください。")}</strong>`
      : place || !selection.manual ? `<small>${tr("最初の作業先")} · ${esc(place || tr("ワークスペース"))}</small>` : ""}
    ${selection.manual ? "" : `<small>${tr("下書きは自分で送信するまで AI に届きません。")}</small>`}
  </div>`;
}

function startPrompt(project, task) {
  const focus = !startHandoff().hours_deferred && D.profile?.preferences?.focus_time;
  return [tr("今日やることを整理したい。"), project?.name,
    task ? tr("登録済みの {id}「{title}」を重複登録せず、最初の一歩を提案して。", { id: task.id, title: task.title })
      : tr("まず私に、今日終わらせたいことを聞いて。"),
    focus && tr("集中したい時間帯は「{time}」。", { time: tr(focus) }),
    tr("勤務時間、休憩、会議を考慮して、保存前に時間割の案を見せて。")].filter(Boolean).join("\n");
}
