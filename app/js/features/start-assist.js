/* Project suggestions are optional. Nothing from a folder is sent on selection. */
"use strict";

async function startSuggestProject(button) {
  const panel = button.closest("[data-start-files]");
  const row = panel.closest("[data-start-group]");
  const path = panel.dataset.startFiles;
  button.disabled = true;
  let preview;
  try {
    preview = await api("/api/start", { kind: "project-preview", path });
  } catch (err) {
    toast(tr(err.message), "err");
    return;
  } finally { button.disabled = false; }
  if (!row.isConnected || START.saving) return;
  if (!preview.excerpt) return toast(tr("読み取れる資料がありません。手入力で続けられます。"));
  const primary = startAgents()[0];
  const agent = !startAiSelection().manual && ["claude", "codex", "bridge-ai"].includes(primary) && primary;
  const dialog = document.createElement("dialog");
  dialog.className = "ask start-insight";
  const labels = { name: "プロジェクト名", goal: "目的（任意）", summary: "現在の状況（任意）", task: "最初にやること（任意）" };
  dialog.innerHTML = `<form method="dialog">
    <div class="ask-head"><h3>${tr("資料から初期設定を提案")}</h3><small>${esc(chatBaseName(path))}</small></div>
    <label>${tr("資料の抜粋（編集できます）")}<textarea rows="7" maxlength="4500" spellcheck="false">${esc(preview.excerpt)}</textarea></label>
    ${agent ? `<small>${tr("送る前に秘密情報を除いてください。上の抜粋だけを送ります。契約に応じて利用枠や料金が発生します。")}</small>
      <button type="button" class="btn" data-start-analyze>${esc(tr("{agent} に送って提案を作る", { agent: startAgentName(agent) }))}</button>`
      : `<small>${tr("この PC で読み取った候補です。外部には送信しません。")}</small>`}
    <div role="status" data-insight-status></div><div data-insight-fields></div>
    <small>${tr("チェックした項目だけ入力欄に反映します。保存前に修正できます。")}</small>
    ${askActions(tr("入力欄に反映"))}</form>`;
  const fields = dialog.querySelector("[data-insight-fields]");
  const status = dialog.querySelector("[data-insight-status]");
  const confirm = dialog.querySelector('[value="ok"]');
  function show(values, source) {
    const items = Object.keys(labels).filter(key => values[key] && row.querySelector(`[name="${key}"]`));
    fields.innerHTML = items.map(key => {
      const old = row.querySelector(`[name="${key}"]`).value.trim();
      const safe = !old || old === values[key] || (key === "name" && old === chatBaseName(path));
      return `<label><input type="checkbox" value="${key}" ${safe ? "checked" : ""}>
        <span><small>${tr(labels[key])}</small><b>${esc(values[key])}</b>${safe ? "" : `<small>${esc(tr("入力済み：{value}", { value: old }))}</small>`}</span></label>`;
    }).join("");
    status.textContent = items.length ? source : tr("候補が見つかりませんでした。");
    confirm.disabled = !items.length;
    dialog.onsubmit = (event) => {
      if (event.submitter !== confirm || !row.isConnected) return;
      let focus;
      for (const input of fields.querySelectorAll("input:checked")) {
        const target = row.querySelector(`[name="${input.value}"]`);
        target.value = values[input.value].slice(0, target.maxLength);
        const details = target.closest("details");
        if (details) details.open = true;
        focus ||= target;
      }
      if (focus) {
        startRemember(button.form);
        dialog.addEventListener("close", () => focus.focus());
      }
    };
  }
  show(preview.fields, tr("PC で読み取った候補"));
  const analyze = dialog.querySelector("[data-start-analyze]");
  analyze?.addEventListener("click", async () => {
    const area = dialog.querySelector("textarea");
    if (!area.value.trim()) return area.focus();
    analyze.disabled = area.disabled = confirm.disabled = true;
    status.textContent = tr("提案を作っています…");
    try {
      const result = await api("/api/start", { kind: "project-suggest", agent, excerpt: area.value.trim() });
      show(result.fields, tr("AI の提案"));
    } catch (err) {
      status.textContent = tr(err.message);
      confirm.disabled = !fields.childElementCount;
    } finally { analyze.disabled = area.disabled = false; }
  });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.appendChild(dialog);
  showDismissibleDialog(dialog);
}

function startRoutineFields(v) {
  const data = START.data.routine;
  if (!data) return "";
  const r = { ...data, ...v.reminders };
  const check = (key, label) => `<label><input type="checkbox" name="${key}" ${r[key] ? "checked" : ""}> ${tr(label)}</label>`;
  return `<details class="start-routine" ${v.routineOpen ? "open" : ""}><summary>${tr("カレンダーと通知")}</summary>
    <div><section>
      <b>${tr("予定を時間割に反映")}</b>
      <small>${data.google ? tr("Google カレンダー設定済み") : tr("カレンダーの非公開 ICS リンクで予定を読み込めます。")}</small>
      ${icsAvailable() ? `<button type="button" class="btn sm" data-start-ics>${tr("ICS 購読を管理")} <span>${data.feeds ?? "–"}</span></button>
        <small>${tr("購読の変更はすぐに保存されます。")}</small>` : ""}
    </section><section>
      <b>${tr("PC の通知")}</b>
      ${r.available ? `${check("notify_os", "時間割を通知する")}
        <div data-reminder-options ${r.notify_os ? "" : "hidden"}>
        ${check("notify_meetings", "会議も知らせる")}
        <label>${tr("会議の何分前に知らせるか")} <input type="number" name="notify_minutes" value="${esc(String(r.notify_minutes))}" min="1" max="120" required ${r.notify_os && r.notify_meetings ? "" : "disabled"}></label>
        ${check("notify_review", "棚卸を知らせる")}${check("notify_sound", "通知で音を鳴らす")}</div>
        <button type="button" class="btn sm" data-set-notify-test>${tr("テスト通知を送る")}</button>`
        : `<small>${tr("この PC では使えません")}</small>`}
    </section></div></details>`;
}

function startReadRoutine(form, req) {
  const panel = form.querySelector(".start-routine");
  if (!panel) return;
  req.routineOpen = panel.open;
  const enabled = form.elements.notify_os;
  if (!enabled) return;
  const minutes = form.elements.notify_minutes;
  minutes.disabled = !enabled.checked || !form.elements.notify_meetings.checked;
  panel.querySelector("[data-reminder-options]").hidden = !enabled.checked;
  req.reminders = {};
  for (const input of panel.querySelectorAll("input")) {
    if (input.disabled || (!enabled.checked && input !== enabled)) continue;
    const value = input === minutes ? input.valueAsNumber : input.checked;
    if (START.data.routine[input.name] !== value) req.reminders[input.name] = value;
  }
}

document.addEventListener("click", async (event) => {
  const suggest = event.target.closest?.("[data-start-suggest]");
  if (suggest && !START.saving) return startSuggestProject(suggest);
  const ics = event.target.closest?.("[data-start-ics]");
  if (ics) await openIcsManager((count) => {
    START.data.routine.feeds = count;
    ics.querySelector("span").textContent = count;
  });
});

// Never turn a preview into a write on reload, while retrying, or on a stale response.
let startOffer = null;
function startFirstDay() {
  const handoff = startHandoff();
  if (!handoff.request || handoff.deferred || !handoff.items?.some(item => item.task && BY_ID[item.task])) return "";
  const offer = handoff.first_day ? { saved: true, date: handoff.first_day }
    : startOffer?.request === handoff.request ? startOffer : null;
  return `<section class="start-offer" data-start-offer aria-live="polite">${startOfferBody(offer)}</section>`;
}

function startOfferBody(offer) {
  const heading = `<b>${I.cal}${tr("初日の時間割")}</b>`;
  const retry = `<button type="button" class="btn sm" data-start-propose-day>${tr("時間割を提案")}</button>`;
  if (!offer) return `<header>${heading}${retry}</header>`;
  if (offer.pending) return `<header>${heading}<small>${tr("空き時間を確認しています…")}</small></header>`;
  if (offer.saved) {
    const draft = isPlanDraft(D.daily?.[offer.date]);
    const label = draft ? "{date} の下書きを開く" : "{date} の時間割を開く";
    const hint = EDIT ? "下書きを開き、［このままでよい］で確定できます。"
      : "下書きを開き、［編集をオンにする］→［このままでよい］で確定できます。";
    return `<header>${heading}<button class="btn sm" type="button" data-vday-open="${esc(offer.date)}">${esc(tr(label, { date: offer.date }))}</button></header>
      ${draft && offer.date >= iso(TODAY) ? `<small>${tr(hint)}</small>` : ""}`;
  }
  if (!offer.blocks?.length) return `<header>${heading}${retry}</header><small>${esc(offer.error || tr("2週間以内の平日に、下書きを作れる空き枠がありません。既存の時間割はそのままです。"))}</small>`;
  const tasks = offer.blocks.filter(b => b.task);
  const time = (b) => `<time>${esc(b.start)}–${esc(b.end)}</time>`;
  const first = tasks[0];
  return `<header>${heading}<small>${esc(offer.date)} · ${tr("作業 {n} 枠", { n: tasks.length })}</small></header>
    <details><summary><span>${time(first)} ${esc(planTitle(first.title))}</span><span>${tr("時間割の詳細")}</span></summary>
      <ol>${offer.blocks.map(b => `<li class="${b.task ? "work" : ""}">${time(b)}<span>${esc(planTitle(b.title))}</span></li>`).join("")}</ol>
    </details>
    <small>${tr("既存の日誌を避け、空いている営業日に提案します。見積なしは仮に60分です。")}
    ${offer.busy ? tr("カレンダーの予定 {n} 件を避けました。", { n: offer.busy }) : ""}
    ${offer.push ? tr("Google カレンダーへの自動書き出しが有効です。") : ""}</small>
    <div class="start-acts"><button type="button" class="btn sm" data-start-propose-day>${tr("作り直す")}</button>
      <button type="button" class="btn sm primary" data-start-accept>${tr("下書きとして保存")}</button></div>`;
}

async function startRequestPlan(accept = false) {
  const request = startHandoff().request;
  if (!request || startHandoff().first_day || (startOffer?.pending && startOffer.request === request)) return;
  const req = { kind: "first-day", request, tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
  if (accept) {
    if (startOffer?.request !== request || !startOffer.key) return;
    req.accept = startOffer.key;
  }
  const current = startOffer = { request, pending: true };
  const paint = () => {
    const el = document.querySelector("#view [data-start-offer]");
    if (el && startOffer === current && startHandoff().request === request) el.innerHTML = startOfferBody(current);
  };
  paint();
  try {
    const { data, ...proposal } = await api("/api/start", req);
    Object.assign(current, proposal);
    if (proposal.saved && startHandoff().request === request) startHandoff().first_day = proposal.date;
    if (data) {
      if (route() === "start" && !START.draft && startOffer === current) apply(data, false);
      else hydrate(data);
    }
  } catch (err) {
    current.error = tr(err.message);
  } finally {
    current.pending = false;
    paint();
  }
}

document.addEventListener("click", (event) => {
  const action = event.target.closest?.("[data-start-offer] button[data-start-propose-day], [data-start-offer] button[data-start-accept]");
  if (action) startRequestPlan(action.hasAttribute("data-start-accept"));
});
