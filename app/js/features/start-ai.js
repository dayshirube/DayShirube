/* DayShirube — AI connections during Getting started. */
"use strict";

// just: the agent that connected a moment ago, so its status mark pops in once.
// phoneLink: linking was started from the AI step ("スマホで使っているアカウントをつなぐ").
const START_AI = { connections: new Map(), pricing: null, just: null, phoneLink: false };
const startAgentKey = () => "focus-start-agent:" + D.root;
const startSpinner = () => `<span class="motion-spinner" aria-hidden="true"></span>`;

function startAiSelection() {
  const saved = localStorage.getItem(startAgentKey());
  const empty = { agents: [], continued: false };
  if (!saved) return empty;
  // Earlier versions stored a single provider ID under this key.
  if (!saved.startsWith("{")) return { agents: [saved], continued: true };
  try {
    const { agents, continued, manual } = JSON.parse(saved);
    return { agents: agents.filter((id) => typeof id === "string"), continued: continued === true, manual: manual === true };
  } catch { return empty; }
}

const startAgents = () => startAiSelection().agents;

function startAiDone() {
  const selection = startAiSelection();
  return selection.continued && (selection.manual || selection.agents.length > 0 || startWish().ai);
}

function finishStartAi(manual = false) {
  const selection = startAiSelection();
  if (!manual && !selection.agents.length && !startWish().ai) return false;
  localStorage.setItem(startAgentKey(), JSON.stringify({ ...selection, manual, continued: true }));
  return true;
}

function startConnectResult(agent, phase) {
  const selection = startAiSelection();
  const hasAgent = selection.agents.includes(agent);
  if (phase === "ready" && !hasAgent) { selection.agents.push(agent); START_AI.just = { agent, at: Date.now() }; }
  else if (phase === "setup" && hasAgent) selection.agents = selection.agents.filter((id) => id !== agent);
  else return;
  localStorage.setItem(startAgentKey(), JSON.stringify(selection));
}

function startAiCheckButton(agent, label, busy = false) {
  return `<button type="button" class="btn sm" data-start-check-agent="${esc(agent)}" ${busy ? 'disabled aria-busy="true"' : ""}>
    ${busy ? startSpinner() : ""}${tr(label)}</button>`;
}

function startAiStatus(agent) {
  if (!startAgents().includes(agent)) return "";
  const since = START_AI.just?.agent === agent ? startSince(START_AI.just.at, 900) : -1;
  return `<span class="start-ok${since < 0 ? "" : ` just" style="--start-elapsed:${since}ms`}" role="status">${I.check}${tr("接続済み")}</span>`;
}

function startCliHelp(agent, state) {
  if (state.phase === "error") return `<small class="sub" role="status">${tr("接続を確認できませんでした")}</small>`;
  const s = state.info;
  if (!s || state.phase !== "setup") return "";
  if (!s.path) return `<b>${tr("CLI が未検出")}</b>${agentInstall(s, startAiCheckButton(agent, "CLI を探し直す"))}`;
  const login = state.login;
  const label = agentAuth(s) === "unknown" ? "ログインの確認が必要" : "ログインが必要";
  const manual = agentManualLogin(s);
  return `<b>${tr(label)}</b>
    ${login ? `<p class="sub" role="status">${login === "opening" ? startSpinner() + " " : ""}${tr({
      opening: "ログインを開いています…",
      waiting: "開いたウィンドウでログインしてください。完了すると、自動で確認します。",
      failed: "ログイン画面を開けませんでした。下のコマンドをターミナルで実行してください。",
      expired: "ログインが終わったら［ログインを確かめる］を押してください。",
    }[login])}</p>` : ""}
    <div class="conn-acts">
      ${s.login_launch ? `<button type="button" class="btn sm" data-start-login="${esc(agent)}"
        ${login === "opening" || login === "waiting" ? "disabled" : ""}>${tr("ログインを開く")}</button>` : ""}
      ${startAiCheckButton(agent, "ログインを確かめる")}
    </div>
    ${s.login_launch ? `<details class="conn-more" ${login === "failed" ? "open" : ""}>
      <summary>${tr("ターミナルでログインする")}</summary>${manual}</details>` : manual}`;
}

function startCliRow(item) {
  const agent = item.agent;
  const state = START_AI.connections.get(agent) || {};
  const busy = state.phase === "checking";
  const connected = startAgents().includes(agent);
  const help = startCliHelp(agent, state);
  return `<li class="start-agent${connected ? " on" : ""}" data-start-ai-row="${esc(agent)}" tabindex="-1">
    ${aiConnIcon(agent)}<div class="start-agent-n"><b>${esc(item.name)}</b><small>${esc(item.plan)}</small></div>
    ${!busy ? startAiStatus(agent) : ""}
    ${state.phase === "setup" ? "" : startAiCheckButton(agent, busy ? "確認中…" : state.phase === "error" ? "再試行" : connected ? "再確認" : "つなぐ", busy)}
    ${help ? `<div class="start-agent-help">${help}</div>` : ""}</li>`;
}

// DayShirube AI is only picked here; linking and the subscription happen in the last step (start-buy.js).
function startCloudActions(path) {
  const agent = path.agent;
  const { phase, info } = START_AI.connections.get(agent) || {};
  const row = (body) => `<div class="start-path-go" data-start-ai-row="${esc(agent)}" tabindex="-1">${body}</div>`;
  if (startAgents().includes(agent)) return row(startAiStatus(agent));
  if (phase === "checking") return row(`<small class="sub" role="status">${startSpinner()} ${tr("確認中…")}</small>`);
  const notes = {
    payment: "お支払いの確認が取れるまで DayShirube AI を一時停止しています。",
    empty: "AI の利用枠を使い切りました。設定の「利用枠」で残りと更新日を確認できます。",
    consent: "無料試用にはデータ送信への同意が必要です。",
  };
  const notice = phase === "setup" && info?.reason === "plan"
    ? `<small class="sub" role="status">${tr("DayShirube AI を使うには、AI 付きの有料プランを選んでください。契約済みの別の AI もこの画面でつなげます。")}</small>`
    : phase === "setup" && notes[info?.reason] ? `<small class="sub" role="status">${tr(notes[info.reason])}</small>
    ${info.reason === "consent" && info.consent_url ? `<a class="btn sm" href="${esc(info.consent_url)}" target="_blank" rel="noopener noreferrer">${tr("無料試用のデータ送信を確認する")}</a>`
      : `<a class="btn sm" href="#/settings?tab=usage">${tr("利用枠を見る")}${I.arrow || ""}</a>`}
    ${startAiCheckButton(agent, "接続を確認する")}` : "";
  return row(notice + startWishToggle("ai", "DayShirube AI を使う",
    "契約済みの方は、最後に契約したアカウントをつないでください。") + startAiPhoneLink());
}

// Already using DayShirube AI on the phone: link this PC to that account here and connect,
// without going through the subscribe step (a free trial carries over as it is).
function startAiPhoneLink() {
  // The account is not read just to draw this step; the click reads it first.
  const a = ACCT.data;
  if (a?.linked && !a.key_invalid) return "";
  if (START_AI.phoneLink && (a?.pairing || a?.key_invalid)) return startAccountLink();
  return `<div class="start-ai-phone"><button type="button" class="btn sm acct-quiet" data-start-ai-phone
    ${ACCT.busy || ACCT.retryAt > Date.now() ? "disabled" : ""}>${tr("スマホで使っているアカウントをつなぐ")}</button></div>`;
}

async function startAiPhoneConnect() {
  const win = window.open("", "_blank");   // opened on the click, so the sign-in page is not blocked
  if (!ACCT.data) await loadAccount();
  START_AI.phoneLink = true;
  START_BUY.linking = "";
  if (ACCT.data?.linked && !ACCT.data.key_invalid) {   // linked already: just connect DayShirube AI
    win?.close();
    window.dispatchEvent(new CustomEvent("bridge:account-linked"));
    return;
  }
  await accountConnect(win, undefined, false);
}

// Linked from the AI step: connect DayShirube AI. When the account cannot use it yet, pick it so the
// last step offers the plan.
window.addEventListener("bridge:account-linked", async () => {
  if (!START_AI.phoneLink) return;
  START_AI.phoneLink = false;
  await checkStartAgent("bridge-ai");
  if (!startAgents().includes("bridge-ai")) setStartWish({ ai: true });
  render(false);
});

function startAiPaths(step) {
  const cards = step.paths.map((path) => {
    // recommended: the first card for where the install came from (tools/install_channel.py)
    const rec = path.recommended ? `<span class="badge start-path-rec">${esc(path.recommended)}</span>` : "";
    const head = `<div class="start-path-h">${path.items ? "" : aiConnIcon(path.agent)}<b>${esc(path.title)}</b>${rec}<span class="badge">${esc(path.tag)}</span></div>
      ${path.desc ? `<p class="start-path-d">${esc(path.desc)}</p>` : ""}`;
    const content = path.items ? `<ul class="start-agents">${path.items.map(startCliRow).join("")}</ul>`
      : startAiPlans() + startCloudActions(path);
    return `<section class="start-path${path.recommended ? " is-recommended" : ""}" data-start-path="${esc(path.id)}">${head}${content}</section>`;
  });
  return startPreference() + `<div class="start-paths">${cards.join(`<span class="start-or">${tr("併用も可")}</span>`)}</div>`;
}

function paintStartAi(agent) {
  const page = document.querySelector('#view [data-start-page="ai"]');
  if (!page) return;
  const selector = `[data-start-ai-row="${CSS.escape(agent)}"]`;
  const row = page.querySelector(selector);
  const path = startStep("ai").paths.find((p) => p.agent === agent || p.items?.some((item) => item.agent === agent));
  if (!row || !path) return;
  const wasFocused = row.contains(document.activeElement);
  row.outerHTML = path.items ? startCliRow(path.items.find((item) => item.agent === agent)) : startCloudActions(path);
  if (wasFocused) {
    const updated = page.querySelector(selector);
    (updated.querySelector("button:not([disabled])") || updated).focus({ preventScroll: true });
  }
  // Once the page entrance is over, drop its class so the replaced box does not slide in again.
  if (startSince(START.enter.at, 1600) < 0) page.classList.remove("start-enter", "back");
  page.querySelector("[data-start-preference]").outerHTML = startPreference();
  page.querySelector('[data-start-go="next"]').disabled = !startAgents().length && !startWish().ai;
}

async function checkStartAgent(agent) {
  if (START_AI.connections.get(agent)?.phase === "checking") return;
  const state = { phase: "checking" };
  START_AI.connections.set(agent, state);
  paintStartAi(agent);
  try {
    if (agent === "bridge-ai") {
      const result = await apiGet("/api/start?agent=bridge-ai");
      state.info = result;
      state.phase = result.state;
    } else {
      state.info = await apiGet("/api/agent-setup?agent=" + encodeURIComponent(agent));
      state.phase = state.info.path && agentAuth(state.info) === "signed_in" ? "ready" : "setup";
    }
  } catch { state.phase = "error"; }
  startConnectResult(agent, state.phase);
  paintStartAi(agent);
}

async function openStartAgentLogin(agent) {
  const state = START_AI.connections.get(agent);
  if (!state || state.phase !== "setup" || ["opening", "waiting"].includes(state.login)) return;
  state.login = "opening";
  paintStartAi(agent);
  const current = () => START_AI.connections.get(agent) === state;
  try {
    await api("/api/agent-setup", { action: "open-login", agent });
  } catch {
    if (current()) { state.login = "failed"; paintStartAi(agent); }
    return;
  }
  if (!current()) return;
  state.login = "waiting";
  paintStartAi(agent);
  const deadline = Date.now() + 120000;
  const check = async () => {
    if (!current()) return;
    if (!document.hidden) {
      try {
        const result = await apiGet("/api/start?agent=" + encodeURIComponent(agent));
        if (!current()) return;
        if (result.state === "ready") {
          state.phase = "ready";
          startConnectResult(agent, "ready");
          paintStartAi(agent);
          return;
        }
      } catch { /* Let the user finish signing in or check again manually. */ }
    }
    if (Date.now() < deadline) { setTimeout(check, 5000); return; }
    state.login = "expired";
    paintStartAi(agent);
  };
  setTimeout(check, 3500);
}

document.addEventListener("click", (e) => {
  const retry = e.target.closest?.("[data-start-retry-plans]");
  if (retry) {
    START_AI.pricing = null;
    retry.closest("[data-start-plans]").outerHTML = startAiPlans();
    return;
  }
  if (e.target.closest?.("[data-start-ai-phone]")) { startAiPhoneConnect(); return; }
  const check = e.target.closest?.("[data-start-check-agent]");
  if (check) { checkStartAgent(check.dataset.startCheckAgent); return; }
  const login = e.target.closest?.("[data-start-login]");
  if (login) openStartAgentLogin(login.dataset.startLogin);
});

// Read public prices without looking up the linked account.
function startAiPlans() {
  if (!START_AI.pricing) {
    START_AI.pricing = { loading: true };
    apiGet("/api/account?plans=1").then((pricing) => { START_AI.pricing = pricing; })
      .catch(() => { START_AI.pricing = {}; })
      .finally(() => { const box = document.querySelector("[data-start-plans]"); if (box) box.outerHTML = startAiPlans(); });
  }
  if (START_AI.pricing.loading) return `<div data-start-plans><p class="start-plans-wait sub">${tr("料金を確かめています…")}</p></div>`;
  const plans = (START_AI.pricing.plans || []).filter((p) => ["ai", "set"].includes(p.id));
  if (!plans.some((p) => p.price > 0)) return `<div data-start-plans class="start-plans-wait" role="status">
    ${tr("料金を取得できませんでした。")} <button class="btn sm" type="button" data-start-retry-plans>${tr("再試行")}</button></div>`;
  const row = (p) => {
    const price = p.price == null ? `<small>${tr("料金未掲載")}</small>` : `${acctYen(p.price)}${p.price > 0 ? `<small>${tr(" / 月")}</small>` : ""}`;
    const quota = Number.isSafeInteger(p.included_microusd) && p.included_microusd > 0 ? tr("毎月のAI利用枠") : "";
    const note = [quota, p.id === "set" ? tr("スマホからも使える") : ""].filter(Boolean).join(uiLanguage === "ja" ? " ＋ " : " + ") || tr((p.features || [])[0] || "");
    return `<li data-start-plan="${esc(p.id)}"><span class="start-plan-n">${esc(tr(p.name))}<small>${esc(note)}</small></span><b class="start-plan-p">${price}</b></li>`;
  };
  const message = START_AI.pricing.billing === false ? tr("現在、新規のお申し込みは受け付けていません。")
    : START_AI.pricing.test ? tr("テスト中・請求は発生しません")
    : tr("申し込みは最後にまとめて行います。Stripe で手続きし、毎月自動更新されます。");
  return `<div data-start-plans><ul class="start-plans">${plans.map(row).join("")}</ul>
    ${message ? `<p class="start-plans-wait sub">${message}</p>` : ""}</div>`;
}

const startAgentName = (id) => ({ claude: "Claude Code", codex: "Codex", antigravity: "Antigravity", "bridge-ai": "DayShirube AI" })[id] || id;

function startPreference() {
  const agents = startAgents();
  // The box unfolds once, when the first AI connects, instead of pushing the cards down at a stroke.
  const since = agents.length === 1 && START_AI.just ? startSince(START_AI.just.at, 600) : -1;
  return `<div data-start-preference${since < 0 ? "" : ` class="just" style="--start-elapsed:${since}ms"`}>${agents.length ? `<b>${tr("最初に相談する AI")}</b>
    ${agents.map((id, i) => `<label><input type="radio" name="start-agent" value="${esc(id)}" ${i ? "" : "checked"}> ${esc(startAgentName(id))}</label>`).join("")}` : ""}</div>`;
}

document.addEventListener("change", (e) => {
  if (!e.target.matches("[data-start-preference] input")) return;
  const saved = startAiSelection();
  saved.agents = [e.target.value, ...saved.agents.filter((id) => id !== e.target.value)];
  localStorage.setItem(startAgentKey(), JSON.stringify(saved));
});
