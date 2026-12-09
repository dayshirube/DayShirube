/* 選択肢は PC とスマホのチャットで揃える。 */
"use strict";

function chatDefaultOptions(options, defaultId, fallback = "既定") {
  const label = options.find(([id]) => id === defaultId)?.[1] || defaultId;
  const name = defaultId ? tr("{0}（既定）", { 0: tr(label) }) : tr(fallback);
  return [["", name], ...options.filter(([id]) => id && id !== defaultId)];
}

function chatVisibleModels(agent, models, current) {
  const hidden = agent?.chat_defaults?.hidden_models || [];
  return models.filter(([id]) => !id || id === current || !hidden.includes(id));
}

function chatEffortOptions(agent, labels) {
  if (!agent?.efforts) return [];
  const efforts = agent.efforts.map(([id, label]) => [id, labels[id] || label]);
  return chatDefaultOptions(efforts, agent.chat_defaults?.effort);
}

function chatSpeedOptions(agent, model) {
  if (!agent?.speeds) return [];
  const canUseFast = !agent.fast_models || agent.fast_models.includes(model || agent.chat_defaults?.model);
  const speeds = agent.speeds.filter(([id]) => id && (id !== "fast" || canUseFast));
  if (!speeds.length) return [];
  const defaultSpeed = speeds.some(([id]) => id === agent.chat_defaults?.speed) ? agent.chat_defaults.speed : speeds[0][0];
  return chatDefaultOptions(speeds, defaultSpeed);
}

function chatFailureText(event) {
  const text = event.exit_code != null && event.text ? tr(event.text) : event.text;
  return event.detail ? `${text} — ${event.detail}` : text;
}
