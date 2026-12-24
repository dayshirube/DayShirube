/* 選択肢は PC とスマホのチャットで揃える。 */
"use strict";

function chatModelLabel(id, label = id) {
  if (label && label !== id) return label;
  const gpt = /^gpt-(\d+(?:\.\d+)*)(?:-([a-z]+))?$/.exec(id);
  if (gpt) {
    const [, version, name] = gpt;
    return `GPT-${version}${name ? " " + name[0].toUpperCase() + name.slice(1) : ""}`;
  }
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-(\d{8}))?$/.exec(id);
  if (claude) {
    const [, name, major, minor, date] = claude;
    return `Claude ${name[0].toUpperCase() + name.slice(1)} ${major}${minor ? "." + minor : ""}${date ? " (" + date + ")" : ""}`;
  }
  return id;
}

function chatDefaultOptions(options, defaultId, fallback = "既定") {
  const label = options.find(([id]) => id === defaultId)?.[1] || defaultId;
  const name = defaultId ? tr("{0}（既定）", { 0: tr(label) }) : tr(fallback);
  return [["", name], ...options.filter(([id]) => id && id !== defaultId)];
}

// What DayShirube AI puts first (tools/ai_priority.py), offered in the model menu.
const AI_PRIORITY_NOTE = {
  "priority-save": "安い AI だけ。抜けが少し増えます",
  "priority-balance": "仕事に合わせて AI を使い分けます",
  "priority-accurate": "正確な AI だけ。費用は高くなります",
};
const aiDefaultModelNote = (agent) => AI_PRIORITY_NOTE[agent.chat_defaults?.model || agent.default_model]
  || (agent.default_model ? "設定 → AI で既定を変更できます" : "依頼に応じて自動で選びます");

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
  if (event.claude_quota) {
    const { window, resets_at: resetAt } = event.claude_quota;
    const label = window === "five_hour" ? tr("Claude の5時間枠に達しました。")
      : window === "seven_day" ? tr("Claude の7日間枠に達しました。")
      : window === "seven_day_overage_included" ? tr("Claude の Fable 7日枠に達しました。")
      : tr("Claude の利用上限に達しました。");
    if (!Number.isFinite(resetAt) || resetAt * 1000 <= Date.now()) return label;
    const reset = new Date(resetAt * 1000).toLocaleString(document.documentElement.lang || undefined, {
      month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
    });
    return label + " " + tr("{0} に枠がリセットされます。", { 0: reset });
  }
  const text = event.exit_code != null && event.text ? tr(event.text) : event.text;
  return event.detail ? `${text} — ${event.detail}` : text;
}
