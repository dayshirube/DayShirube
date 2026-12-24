/* 設定 → AI の、チャットで使う AI ごとの既定値。 */
"use strict";

let settingsAntigravity = null;
function settingsChatModels(agent) {
  let catalog;
  if (agent.ok && agent.id === "codex") catalog = chatCodexFolder("project=");
  if (agent.ok && agent.id === "antigravity") {
    if (!settingsAntigravity) {
      settingsAntigravity = {};
      apiGet("/api/agent-setup?agent=antigravity").then((data) => { settingsAntigravity = data; }).catch(() => {})
        .finally(() => { if (route() === "settings" && setTab() === "ai") render(false); });
    }
    catalog = settingsAntigravity;
  }
  const models = new Map(agent.models.filter(([id]) => id));
  for (const [id, name] of catalog?.models || []) {
    if ((name && name !== id) || !models.has(id)) models.set(id, name);
  }
  const cli = catalog?.model || agent.default_model;
  if (cli && agent.id !== "claude" && !models.has(cli)) models.set(cli, cli);
  if (AI_PRIORITY_NOTE[agent.default_model]) {
    return chatDefaultOptions(Array.from(models, ([id, name]) => [id, chatModelLabel(id, name)]), agent.default_model);
  }
  return [["", tr("自動で選ぶ")], ...Array.from(models, ([id, name]) => [id, chatModelLabel(id, name)])];
}

function settingsChatDefaults(chat) {
  const limitOptions = chat.max_running_options.map((value) => [value, tr("最大{0}件", { 0: value })]);
  const pick = (agent, field, label, icon, options) => {
    const id = `set-chat-${agent.id}-${field}`, value = agent.chat_defaults[field];
    const selected = options.find(([key]) => key === value) || options[0];
    const title = `${agent.label} ${tr(label)}`;
    return pickHtml({ id, cap: tr(label), icon, label: tr(selected[1]), title, down: true, cls: "set-pick",
      disabled: SETTINGS.saving, groups: [{ items: options.map(([key, name]) => ({
        attrs: `data-set-chat-default="${field}" data-agent="${esc(agent.id)}" data-v="${esc(key)}"`,
        name: tr(name), on: key === value,
        note: field === "model" ? tr(AI_PRIORITY_NOTE[key || agent.default_model] || "")
          : field === "mode" ? tr(key ? chatModeNotes(agent)[key] || "" : "「新しい会話の許可」の共通設定を使います。")
          : field === "speed" && key === "fast" ? tr(agent.fast_models ? "Opus の高速モード。追加の利用クレジットを消費します" : agent.id === "bridge-ai" ? "高速時のモデル単価は標準の2倍です" : CHAT_PICK.speed.note.fast) : "",
      })) }] });
  };
  const rows = chat.agents.filter((agent) => agent.chat_defaults && !agent.account_provider).map((agent) => {
    const models = settingsChatModels(agent);
    const modes = [["", "共通設定"], ...chatModeOptions(agent).filter(([key]) => key !== "allow-all").map(([key, name]) => [key, chatPickShort(name)])];
    const effortOptions = agent.efforts?.map(([key, name]) => [key, key ? CHAT_EFFORT_LABEL[key] || name : "自動で選ぶ"]);
    const hidden = agent.chat_defaults.hidden_models || [];
    const candidates = models.filter(([id]) => id);
    const visible = candidates.filter(([id]) => !hidden.includes(id)).length;
    const modelList = candidates.length ? pickHtml({
      id: `set-chat-${agent.id}-hidden_models`, cap: tr("表示するモデル"), icon: "list",
      label: tr("{0} / {1} 件", { 0: visible, 1: candidates.length }), down: true, multiple: true, cls: "set-pick", disabled: SETTINGS.saving,
      groups: [{ h: tr("チャットに表示するモデル"), items: candidates.map(([id, name]) => ({
        attrs: `data-set-chat-model="${esc(id)}" data-agent="${esc(agent.id)}"`, name: tr(name), on: !hidden.includes(id),
      })) }],
    }) : "";
    return `<div class="set-chat-agent"><b>${esc(agent.id === "claude" ? "Claude Code" : agent.label)}</b>
      <div class="set-chat-picks">
        ${models.length > 1 ? pick(agent, "model", "モデル", "spark", models) : ""}
        ${effortOptions ? pick(agent, "effort", "深さ", "flame", effortOptions) : ""}
        ${agent.speeds ? pick(agent, "speed", "速度", "bolt", agent.speeds) : ""}
        ${chatAppOk() ? pick(agent, "mode", "許可", "shield", modes) : ""}
        ${modelList}
        ${pick(agent, "max_running", "同時実行", "chat", limitOptions)}
      </div></div>`;
  });
  return `<section class="panel reveal set-chat-defaults" style="--i:1"><div class="panel-head"><h2>${I.chat}${tr("チャットの既定値と同時実行数")}</h2></div>
    <div class="set-block"><p class="sub set-chat-note">${tr("会話で選んだモデル・深さ・速度・許可を優先します。表示するモデルはチャットの候補を絞ります。")}</p><div class="set-chat-agents">${rows.join("")}</div></div></section>`;
}

function settingsChatModelMenuState(view) {
  const menu = view.querySelector(".set-chat-picks .chat-pick.open [aria-multiselectable]");
  if (!menu) return null;
  const active = document.activeElement;
  return {
    triggerId: menu.parentElement.querySelector("[data-chat-pick]").id,
    top: menu.scrollTop,
    model: menu.contains(active) ? active.dataset.setChatModel : null,
  };
}

function settingsRestoreChatModelMenu(state) {
  const trigger = document.getElementById(state.triggerId);
  if (!trigger) return;
  const box = trigger.parentElement, menu = box.querySelector("[role=listbox]");
  box.classList.add("open");
  trigger.setAttribute("aria-expanded", "true");
  const option = [...menu.querySelectorAll("[data-set-chat-model]")].find((item) => item.dataset.setChatModel === state.model);
  option?.focus({ preventScroll: true });
  menu.scrollTop = state.top;
}

document.addEventListener("click", async (e) => {
  const option = e.target.closest("[data-set-chat-default], [data-set-chat-model]");
  if (!option || SETTINGS.saving) return;
  const { agent, setChatDefault: field, setChatModel: model, v } = option.dataset;
  if (model) {
    const hidden = SETTINGS.data.chat.agents.find((item) => item.id === agent)?.chat_defaults.hidden_models || [];
    const value = hidden.includes(model) ? hidden.filter((id) => id !== model) : [...hidden, model];
    await settingsSaveChange({ chat_default: { agent, field: "hidden_models", value } });
    return;
  }
  const button = option.closest(".chat-pick").querySelector("[data-chat-pick]");
  chatPickClose();
  if (option.getAttribute("aria-selected") !== "true") {
    button.disabled = true;
    await settingsSaveChange({ chat_default: { agent, field, value: field === "max_running" ? Number(v) : v } });
  }
  document.getElementById(button.id)?.focus({ preventScroll: true });
});
