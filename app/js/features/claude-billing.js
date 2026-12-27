/* DayShirube: how Claude Code is paid for, and whether its sign-in still holds.
 * The server keeps both in the limits (tools/claude_billing.py): billing, payg_since / payg_cost / payg_ok (a switch from the
 * plan), payg_days (estimated price by day) and login ({ state, expires }). */
"use strict";

const claudeBilling = (() => {
  const SEEN = "claude-login-soon";   // the expiry the user has closed the notice for
  const SOON_DAYS = 3;
  let returning = 0;
  const payg = () => CH.limits?.billing === "api";
  const usd = (cost) => `$${(cost || 0).toFixed(2)}`;
  const stamp = (at) => uiStamp(new Date(at).getTime() / 1000);
  const loginBtn = (label = "プランでログイン") => `<button type="button" class="btn sm" data-claude-relogin>${tr(label)}</button>`;
  const since = (limits) => tr("{0} から約 {1}（DayShirube のチャットの目安）", { 0: esc(stamp(limits.payg_since)), 1: usd(limits.payg_cost) });

  function spent(limits) {
    const today = iso(new Date()), days = Object.entries(limits?.payg_days || {});
    const sum = (from) => days.reduce((all, [day, cost]) => all + (day.startsWith(from) ? cost : 0), 0);
    return { today: sum(today), month: sum(today.slice(0, 7)) };
  }
  function loginEnds() {
    const at = CH.limits?.login?.state === "in" && new Date(CH.limits.login.expires).getTime();
    return at && at - Date.now() <= SOON_DAYS * 86400e3 ? CH.limits.login.expires : "";
  }
  const notice = (title, text, actions, tone = "warn") => `<div class="notice ${tone}" role="alert">${I.alert}<span><b>${title}</b>${text ? `<br>${text}` : ""}</span>${actions}</div>`;
  function banner(agent) {
    if (agent !== "claude" || !CH.limits) return "";
    const L = CH.limits;
    if (payg()) return !L.payg_since || L.payg_ok === L.payg_since ? "" : notice(tr("Claude が従量課金に切り替わっています"),
      L.payg_cost ? since(L) : tr("プランのログインが外れています。送る前に確認します。"),
      loginBtn() + closeBtn("data-claude-billing-ok", { label: "従量課金のまま使う" }));
    if (L.login?.state === "out") return notice(tr("Claude のログインが切れています"), "", loginBtn("ログイン"));
    const ends = loginEnds();
    return ends && localStorage.getItem(SEEN) !== ends ? notice(tr("Claude のログインがまもなく切れます"), tr("{0} まで", { 0: esc(stamp(ends)) }),
      loginBtn("ログインし直す") + closeBtn("data-claude-login-later"), "") : "";
  }
  const costs = (limits) => { const x = spent(limits); return `${tr("今日")} <b>${usd(x.today)}</b> · ${tr("今月")} <b>${usd(x.month)}</b>`; };
  // Bottom left of the chat, in place of the plan's windows.
  function side() {
    return `<div class="chat-limit-head"><b>${tr("{0} の代金（目安）", { 0: "Claude" })}</b>${chatLimitRefreshButton("claude")}</div>
      <div class="sub">${costs(CH.limits)}</div>
      <a class="btn sm" href="#/claude">${tr("内訳を見る")}</a>`;
  }
  // Top of the AI Agents screen.
  function panel(limits) {
    if (limits?.billing !== "api") return "";
    return `<section class="panel reveal cl-lim" style="--i:0" data-claude-cost><div class="panel-head"><h2>${I.clock}${tr("{0} の代金（目安）", { 0: "Claude" })}</h2>
        ${limits.payg_since ? loginBtn() : ""}</div>
      <p>${costs(limits)}</p>${limits.payg_since ? `<p class="sub">${since(limits)}</p>` : ""}
      <p class="sub">${tr("DayShirube のチャットの分です。実際の請求は {0} で確かめてください。", { 0: '<a href="https://platform.claude.com/" target="_blank" rel="noopener noreferrer">Claude Console ↗</a>' })}</p></section>`;
  }
  function paint() {
    for (const box of document.querySelectorAll("[data-claude-billing]")) {
      const html = banner(box.dataset.claudeBilling);
      if (box.dataset.shown === html) continue;
      box.dataset.shown = html;
      box.innerHTML = html;
    }
  }
  function warn(items) {
    if (document.hidden) return;
    const item = items.find((x) => Object.hasOwn(CLAUDE_NOTIFICATION_LABELS, x.kind) && !x.seen);
    const key = item && "ai-warning:" + item.id;
    if (!item || sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    toast(tr(CLAUDE_NOTIFICATION_LABELS[item.kind]), "warn", { label: tr("ログイン"), lead: "", run: login });
  }
  // The sign-in itself needs a browser, so the server opens it. Without that, show the manual steps.
  async function login() {
    try { await api("/api/agent-setup", { action: "open-login", agent: "claude" }); }
    catch { openAgentSetup("claude"); return; }
    toast(tr("ログイン画面を開きました。終わると自動で戻ります。"));
    const turn = ++returning, before = CH.limits?.login?.expires, end = Date.now() + 300e3;
    const look = async () => {
      if (turn !== returning || Date.now() > end) return;
      try {
        const { limits } = await api("/api/chat", { action: "claude-login" });
        if (limits.billing !== "api" && limits.login?.state === "in" && limits.login.expires !== before) {
          setClaudeLimits(limits);
          chatPaintLimits();
          toast(tr("プランでログインしました"));
          refreshClaudeLimits(true);
          return;
        }
      } catch { /* the server may be restarting */ }
      setTimeout(look, 4000);
    };
    setTimeout(look, 4000);
  }
  document.addEventListener("click", async (event) => {
    if (event.target.closest("[data-claude-relogin]")) login();
    else if (event.target.closest("[data-claude-login-later]")) { localStorage.setItem(SEEN, loginEnds()); paint(); }
    else if (event.target.closest("[data-claude-billing-ok]")) {
      try { setClaudeLimits((await api("/api/chat", { action: "claude-payg-ok" })).limits); }
      catch (error) { toast(error.message, "err"); }
    }
  });
  return { banner, side, panel, paint, warn, login };
})();
