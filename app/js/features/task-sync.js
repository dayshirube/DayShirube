/* Settings > Account: what is kept the same on the person's own PCs. Today that is the tasks of the projects they choose.
 * The panel appears only when the gateway offers this, or when something is already shared here.
 * Server: tools/task_sync_desk.py (/api/task-sync). How the syncing works: docs/commands/task-sync.md. */
"use strict";

const TS = { here: null, there: null, owner: "", at: 0, loading: 0, turn: 0, busy: "", error: "" };

const TS_WHY = {
  not_yet: "まだ確かめていません",
  offline: "つながらないため、あとで続きを送ります",
  busy: "ファイルが続けて書き換わっているため、あとでやり直します",
  signed_out: "Cloud の接続が切れています。つなぎ直してください",
  no_plan: "Cloud の契約を確認できません。タスクはこの PC に残っています",
  off: "この接続先では、まだ使えません",
  closed: "ほかの PC で終わりにしました。タスクはこの PC に残っています",
  already_there: "同じ大枠か、同じ番号の頭文字の大枠が、すでにそろえられています",
  already_here: "この PC に、同じ番号の頭文字の大枠があります",
  already_on: "この PC では、すでにそろえています",
  not_shared: "ほかの PC で終わりになっています",
  too_new: "新しい版で始められています。この PC の DayShirube を更新してください",
  git_sync: "この PC は GitHub でワークスペース全体を同期しています。二重になるため、一緒には使えません。",
  missing: "大枠のファイルが見つかりません",
  unreadable: "大枠のファイルを読めないため、送らずに止めました",
  many_gone: "タスクが一度に5件以上消えているため、送らずに止めました",
  too_many_projects: "そろえられる数を超えています",
  too_large: "大きすぎるため、送っていません",
  full: "預けられる量を超えています",
  secret: "パスワードやトークンらしい文字があるため、送っていません",
  number: "番号の形が違うため、送っていません",
};
const TS_FIELD = { title: "タスク名", status: "状態", due: "期限", priority: "優先度", next_action: "次の一手", waiting_for: "待っている内容", resume_note: "再開メモ",
  estimate_h: "見積", parent: "親タスク", links: "リンク", requirements: "完了の条件", people: "一緒に作業する人", name: "名前", goal: "目的", color: "色" };
const tsWhy = (code) => tr(TS_WHY[String(code).split(":")[0]] || "うまくいきませんでした。もう一度試してください。");
const tsProject = (id) => PROJECTS.find((p) => p.id === id);
const tsName = (id) => tsProject(id)?.name || TS.there?.there.find((p) => p.id === id)?.name || id;

function tsLoad(force = false) {
  const owner = accountIdentity(ACCT.data);
  if (TS.owner !== owner) Object.assign(TS, { owner, here: null, there: null, at: 0, loading: 0, turn: TS.turn + 1, error: "" });
  if (TS.busy || (!force && (TS.loading || Date.now() - TS.at < 60000))) return;
  const turn = ++TS.turn, current = () => TS.turn === turn;   // an answer from before a press must not replace what the press changed
  TS.loading = turn;
  TS.at = Date.now();
  const paint = () => {
    if (route() !== "settings" || setTab() !== "account" || document.querySelector("dialog[open]")) return;
    const menu = openMoreMenu();   // drawing again would close an open "…" menu under the pointer, so it waits until the menu closes
    if (menu) menu.addEventListener("toggle", paint, { once: true }); else render(false);
  };
  (async () => {
    try {
      const here = await api("/api/task-sync");
      if (!current() || !here.linked) return;
      TS.here = here;
      if (here.here.length) paint();
      const there = await api("/api/task-sync?there=1");
      if (current() && there.linked) TS.there = there;
    } catch { if (current() && TS.here) TS.error = tr("確認できませんでした。画面を開き直してください。"); } finally { if (current()) { TS.loading = 0; paint(); } }
  })();
}

// One side of a difference. "*" is the task itself: one PC deleted it while the other changed it
function tsSide(row, side) {
  const raw = row[side];
  if (row.field === "*") return tr(raw === "deleted" ? "消した" : "残して直した");
  const known = row.field === "status" ? STATUS[raw] : row.field === "priority" ? PRI[raw] : "";
  return known ? tr(known) : raw || tr("（なし）");
}

function tsDifference(project, row) {
  const own = row.task === "@project";
  const title = own ? tsName(project) : BY_ID[row.task]?.title || row.task;
  const what = row.field === "*" ? tr("タスク全体") : tr(TS_FIELD[row.field] || row.field);
  const side = (name, label) => `<div class="ts-side">
      <small>${label}</small><p>${esc(tsSide(row, name))}</p>
      <button type="button" class="btn sm" data-ts="choose" data-ts-side="${name}" data-ts-project="${esc(project)}" data-ts-task="${esc(row.task)}"
        data-ts-field="${esc(row.field)}" data-ts-code="${esc(row.code)}" aria-label="${esc(tr("「{0}」の{1}: {2}の内容を残す", { 0: title, 1: what, 2: label }))}"
        ${TS.busy ? "disabled" : ""}>${I.check}${tr("こちらを残す")}</button></div>`;
  return `<div class="ts-diff" role="group" aria-label="${esc(`${title} · ${what}`)}">
    <div class="ts-diff-head"><b>${esc(title)}</b><span class="badge">${esc(what)}</span></div>
    <div class="ts-sides">${side("mine", tr("この PC"))}${side("theirs", tr("ほかの PC"))}</div></div>`;
}

function tsRow(row) {
  const p = tsProject(row.id), n = row.held.length, gone = ["closed", "not_shared"].includes(row.why);
  const state = n ? `<span class="badge st-waiting">${I.alert}${tr("{count} 件を選んでください", { count: n })}</span>`
    : row.ok ? `<span class="badge st-done">${I.check}${tr("そろっています")}</span>` : `<small class="sub">${esc(tsWhy(row.why))}</small>`;
  const act = (name, icon, label) => menuItem(icon, label, `data-ts="${name}" data-ts-project="${esc(row.id)}"`);
  return `<li class="ts-row" data-ts-row="${esc(row.id)}">
    <div class="ts-line"><span class="dot" style="--pc:${esc(p?.color || "var(--ink-3)")}" aria-hidden="true"></span>
      <div class="ts-name"><b>${esc(tsName(row.id))}</b>${state}</div>
      ${gone ? `<button type="button" class="btn sm" data-ts="leave" data-ts-project="${esc(row.id)}" ${TS.busy ? "disabled" : ""}>${tr("一覧から外す")}</button>`
        : moreMenu(`ts-more-${row.id}`, [act("leave", I.x, tr("この PC だけやめる")), act("end", I.trash, tr("すべての PC でやめる"))], { label: tr("「{0}」のその他の操作", { 0: tsName(row.id) }) })}
    </div>
    ${row.held.map((d) => tsDifference(row.id, d)).join("")}
    ${row.blocked.length ? `<ul class="ts-kept">${row.blocked.map((b) => `<li><b>${esc(BY_ID[b.task]?.title || b.task)}</b> ${esc(tsWhy(b.why))}</li>`).join("")}</ul>` : ""}</li>`;
}

function tsThereRow(found) {
  const clash = PROJECTS.some((p) => p.id === found.id || p.prefix === found.prefix);
  return `<li class="ts-row"><div class="ts-line"><span class="dot ts-away" aria-hidden="true"></span>
    <div class="ts-name"><b>${esc(found.name)}</b><small class="sub">${esc(clash ? tsWhy("already_here") : tr("ほかの PC にあります"))}</small></div>
    ${clash ? "" : `<button type="button" class="btn sm" data-ts="join" data-ts-project="${esc(found.id)}" ${TS.busy || TS.here.git ? "disabled" : ""}>${I.down || ""}${tr("この PC でも使う")}</button>`}
    </div></li>`;
}

const tsRest = () => PROJECTS.filter((p) => !TS.here.here.some((r) => r.id === p.id) && !TS.there?.there.some((r) => r.id === p.id));

function taskSyncPanel(account) {
  if (!account.linked || account.key_invalid) return "";
  tsLoad();
  const { here, there } = TS, cloud = there?.cloud;
  if (!here || (!here.here.length && cloud !== "ok" && cloud !== "no_plan")) return "";
  const open = cloud === "ok" && !here.git, away = open ? there.there.filter((p) => !here.here.some((r) => r.id === p.id)) : [];
  const rows = here.here.map(tsRow).join("") + away.map(tsThereRow).join("");
  const note = here.git ? notice("warn", esc(tsWhy("git_sync")))
    : cloud === "no_plan" ? notice("info", tr("Cloud のプランで使えます"), `<a class="btn sm" href="#/settings?tab=usage" data-set-tab="usage">${tr("プランを見る")}</a>`)
    : there?.newer ? notice("info", tr("ほかに {count} 件あります。この PC の DayShirube を更新すると受け取れます", { count: there.newer })) : "";
  return `<section class="panel reveal ts-panel" style="--i:1" aria-busy="${!!TS.busy}">
    <header class="panel-head"><h2>${tr("ほかの PC とそろえるもの")}</h2>
      ${here.here.length ? `<span class="ts-when">${here.at ? `<small class="sub">${tr("{0} に確認", { 0: esc(uiStamp(here.at)) })}</small>` : ""}
        ${iconBtn(I.refresh, tr("今すぐ確かめる"), `data-ts="now" ${TS.busy ? "disabled" : ""}`)}</span>` : ""}</header>
    ${note}
    ${rows || open ? `<div class="ts-kind"><h3>${tr("タスク")}</h3>
      ${rows ? `<ul class="ts-list">${rows}</ul>` : `<p class="sub">${tr("選んだ大枠のタスクだけを、自分の PC 同士で同じ内容にします。")}</p>`}
      ${open ? `<button type="button" class="btn sm" data-ts-pick ${TS.busy ? "disabled" : ""}>${I.plus}${tr("大枠を選ぶ")}</button>` : ""}</div>` : ""}
    ${open ? `<div class="ts-kind"><button class="btn sm" type="button" data-portable>${tr("スキル・AIの約束・時間割をそろえる")}</button></div>` : ""}
    <p class="ts-status sub" role="status">${TS.busy ? esc(TS.busy) : ""}</p>
    ${TS.error ? `<p class="ts-error" role="alert">${esc(TS.error)}</p>` : ""}</section>`;
}

async function tsAct(request, saying) {
  if (TS.busy) return false;
  Object.assign(TS, { busy: saying, error: "", loading: 0, turn: TS.turn + 1 });
  render(false);
  let done = null;
  try {
    done = await api("/api/task-sync", request);
    TS.here = { git: done.git, at: done.at, here: done.here };
    if (done.again) TS.error = tr("表示したあとに内容が変わったため、反映していません。もう一度選んでください。");
  } catch (e) {
    TS.error = e.code ? tsWhy(e.code) : e.message;
  }
  TS.busy = "";
  tsLoad(true);
  if (done?.data) apply(done.data, false); else render(false);
  return !!done && !done.again;
}

// Choose a project, see what would be sent and what stays, then start. Nothing is sent before the last button
function tsPick() {
  const dialog = document.createElement("dialog"), rest = tsRest();
  dialog.className = "ask ts-pick";
  dialog.setAttribute("aria-labelledby", "ts-pick-title");
  dialog.innerHTML = `<form method="dialog"><h3 id="ts-pick-title">${tr("そろえる大枠を選ぶ")}</h3>
    ${rest.length ? `<div class="ts-choices" role="radiogroup" aria-labelledby="ts-pick-title">${rest.map((p) => `<label><input type="radio" name="project" value="${esc(p.id)}">
      <span class="dot" style="--pc:${esc(p.color)}" aria-hidden="true"></span><b>${esc(p.name || p.id)}</b><small class="sub">${tr("タスク {count} 件", { count: p.tasks.length })}</small></label>`).join("")}</div>`
      : `<p class="ask-hint">${tr("選べる大枠はありません")}</p>`}
    <div class="ts-preview" aria-live="polite"></div>
    ${rest.length ? askActions(tr("そろえ始める"), { attrs: "disabled" }) : askActions(null, { cancel: tr("閉じる") })}</form>`;
  document.body.appendChild(dialog);
  const box = $(".ts-preview", dialog), ok = $("button[value=ok]", dialog);
  let asked = 0;
  dialog.addEventListener("change", async (event) => {
    const mine = ++asked;
    ok.disabled = true;
    box.innerHTML = loadingShape("lines");
    try {
      const seen = await api("/api/task-sync", { action: "preview", project: event.target.value });
      if (mine !== asked) return;
      const kept = [seen.logs_kept_here ? tr("古い進捗の記録 {count} 件", { count: seen.logs_kept_here }) : "",
        seen.links_kept_here ? tr("この PC のファイルへのリンク {count} 件", { count: seen.links_kept_here }) : "", tr("メモ・計画・資料・チャット")].filter(Boolean);
      box.innerHTML = `<dl><dt>${tr("送るもの")}</dt><dd>${tr("タスク {count} 件", { count: seen.tasks })} · ${tr("進捗の記録 {count} 件", { count: seen.logs })}</dd>
        <dt>${tr("送らないもの")}</dt><dd>${kept.join(" · ")}</dd></dl>
        <p class="sub">${tr("タスクは、運営者が技術的には読める形で DayShirube Cloud に預かります。ほかの人の名前が入っていないかも確かめてください。会社の仕事は、会社が認めている場合だけ選んでください。")}</p>`;
      ok.disabled = false;
    } catch (e) {
      if (mine === asked) box.innerHTML = `<p role="alert">${esc(e.code ? tsWhy(e.code) : e.message)}</p>`;
    }
  });
  dialog.addEventListener("close", () => {
    const project = dialog.returnValue === "ok" ? $("input[name=project]:checked", dialog)?.value : "";
    dialog.remove();
    if (project) tsAct({ action: "start", project }, tr("タスクを送っています…"));
  });
  showDismissibleDialog(dialog);
}

document.addEventListener("click", async (event) => {
  if (event.target.closest("[data-ts-pick]")) return tsPick();
  const button = event.target.closest("[data-ts]");
  if (!button || button.disabled) return;
  const { ts: action, tsProject: project, tsTask: task, tsField: field, tsSide: side, tsCode: code } = button.dataset, name = tsName(project);
  if (action === "now") return tsAct({ action }, tr("確かめています…"));
  if (action === "join") return tsAct({ action, project }, tr("タスクを受け取っています…"));
  if (action === "choose") return tsAct({ action, project, task, field, side, code }, tr("反映しています…"));
  openMoreMenu()?.hidePopover();
  const closed = action === "leave" && TS.here.here.find((r) => r.id === project)?.why === "closed";
  const sure = closed || await askOk(action === "leave"
    ? tr("「{0}」を、この PC だけやめますか？\nタスクはこの PC に残り、ほかの PC はそのまま続きます。この PC で再開するには、すべての PC でやめてから始め直します。", { 0: name })
    : tr("「{0}」を、すべての PC でやめますか？\n預けた内容を Cloud から消します。タスクは、それぞれの PC に残ります。", { 0: name }),
  { ok: tr("やめる"), danger: action === "end" });
  if (sure) tsAct({ action, project }, tr("終わりにしています…"));
});
