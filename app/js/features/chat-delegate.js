/* DayShirube — チャット・AI bot 共通の依頼フォーム。 */
"use strict";

async function openDelegateDialog({ session, bot, run, index, message = "", target = "" }) {
  const [catalog, botStatus] = await Promise.all([apiGet("/api/chat"), packOffRoutes().has("bots") ? { cli: false } : api("/api/bots")]);
  const agents = new Set((catalog.agents || []).filter((a) => a.ok).map((a) => a.id));
  const canReply = (agent) => ["claude", "codex"].includes(agent || "claude");
  const chats = catalog.sessions.filter((s) => s.id !== session && canReply(s.agent) && agents.has(s.agent || "claude"));
  const bots = botStatus.cli ? botStatus.bots.filter((b) => !b.error && b.id !== bot) : [];
  const fresh = (catalog.agents || []).filter((a) => a.ok);   // 新しいチャットを始められる AI（同じ会話のフォルダで動く）
  const options = `<option value="" disabled selected>${tr("依頼先を選ぶ")}</option>
    ${fresh.length ? `<optgroup label="${esc(tr("新しいチャット"))}">${fresh.map((a) =>
      `<option value="new-chat|${esc(a.id)}">${esc(tr("新しいチャット"))}（${esc(a.label || a.id)}）</option>`).join("")}</optgroup>` : ""}
    ${chats.length ? `<optgroup label="${esc(tr("既存のチャット"))}">${chats.map((s) =>
      `<option value="chat|${esc(s.id)}">${esc(s.title)}</option>`).join("")}</optgroup>` : ""}
    ${bots.length ? `<optgroup label="${esc(tr("AI bot"))}">${bots.map((b) =>
      `<option value="bot|${esc(b.id)}">${esc(b.name)}</option>`).join("")}</optgroup>` : ""}`;
  if (!chats.length && !bots.length && !fresh.length) {
    toast(tr("依頼できる相手がありません"), "warn");
    return;
  }
  const canResume = session ? canReply(catalog.sessions.find((s) => s.id === session)?.agent) : botStatus.cli;
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const dialog = document.createElement("dialog");
  dialog.className = "ask";
  dialog.setAttribute("aria-label", tr("別の相手に頼む"));
  dialog.innerHTML = `<form method="dialog"><h3>${tr("別の相手に頼む")}</h3>
    <div class="delegate-targets"></div>
    <div><button type="button" class="btn sm" data-delegate-add>${tr("依頼先を追加")}</button></div>
    <p class="ask-hint">${tr("相手に渡すのは、ここに書いた依頼文だけです。")}</p>
    ${canResume ? `<label class="chat-bot-resume"><input type="checkbox" name="resume">${tr(bot ?
      "結果がそろったら元の bot でまとめる" : "結果がそろったらこの会話を自動で再開する")}</label>` : ""}
    <p class="err" role="alert" hidden></p>
    ${askActions(tr("依頼する"), { value: "send" })}</form>`;
  document.body.appendChild(dialog);
  const form = $("form", dialog);
  const container = $(".delegate-targets", dialog);
  const add = $("[data-delegate-add]", dialog);
  const send = $("button[value=send]", dialog);
  const update = () => {
    add.disabled = container.children.length >= (fresh.length ? 5 : Math.min(5, chats.length + bots.length));
    for (const button of $$("[data-delegate-remove]", container)) button.hidden = container.children.length === 1;
  };
  const addRow = (initial = "") => {
    const row = document.createElement("div");
    row.className = "delegate-target";
    row.innerHTML = `<label>${tr("依頼先")}<select name="target" required>${options}</select></label>
      <label>${tr("依頼する内容")}<textarea name="message" rows="3" maxlength="4000" required>${esc(initial)}</textarea></label>
      <div><button type="button" class="btn sm" data-delegate-remove>${tr("この依頼先を外す")}</button></div>`;
    container.appendChild(row);
    $("[data-delegate-remove]", row).onclick = () => { row.remove(); update(); };
    update();
    return row;
  };
  const first = $("select", addRow(message));
  if (target && $(`option[value="${CSS.escape(target)}"]`, first)) first.value = target;
  if (target && form.elements.resume) form.elements.resume.checked = true;
  add.onclick = () => $("select", addRow()).focus();
  dialog.addEventListener("close", () => dialog.remove());
  form.addEventListener("submit", async (event) => {
    if (event.submitter?.value === "cancel") return;
    event.preventDefault();
    if (send.disabled) return;
    const targets = [...container.children].map((row) => {
      const [kind, target] = $("select", row).value.split("|");
      return { kind, id: target, message: $("textarea", row).value.trim() };
    });
    send.disabled = true;
    const error = $(".err", dialog);
    error.hidden = true;
    const body = { action: "delegate", request: id, targets, auto_resume: !!form.elements.resume?.checked };
    try {
      if (session) await postChatBotRequest(session, body);
      else {
        const data = await api("/api/bots", { ...body, bot, run, index, view: bot, agent: CH.agent });
        if (route() === "bots" && botsCur()?.id === bot) {
          BOTS.data = data; botsNavBadge(); botsPaint(); botsWatch();
        }
      }
      dialog.close();
    } catch (err) {
      error.textContent = tr(err.message); error.hidden = false; send.disabled = false;
    }
  });
  showDismissibleDialog(dialog);
}
