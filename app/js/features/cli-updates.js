/* Bridge — AI CLI updates: the line and button in the connection drawer, and the badge in Settings → AI.
 * The server compares versions once a day and runs the update (tools/cli_updates.py, /api/cli-updates). */
"use strict";

const CLI_UPDATES = { data: null, at: 0, loading: false };
const CLI_UPDATES_FRESH = 10 * 60 * 1000;

async function loadCliUpdates() {
  if (!SERVED || CLI_UPDATES.loading || Date.now() - CLI_UPDATES.at < CLI_UPDATES_FRESH) return;
  CLI_UPDATES.loading = true;
  try {
    CLI_UPDATES.data = await api("/api/cli-updates");
    if (route() === "settings" && Object.values(CLI_UPDATES.data).some((row) => row.behind)) render(false);
  } catch { /* the badge is only a hint; the drawer reports errors */ }
  CLI_UPDATES.at = Date.now();
  CLI_UPDATES.loading = false;
}

function cliUpdateBadge(agent) {
  loadCliUpdates();
  const row = CLI_UPDATES.data?.[agent];
  return row?.behind ? `<span class="badge st-waiting" data-cli-update-badge>${I.alert}${tr(row.required ? "CLI の更新が必要" : "CLI の更新あり")}</span>` : "";
}

function cliUpdateLine(u, allowed) {
  if (!u) return "";
  const job = u.job || {};
  const note = (text, warn) => `<small class="sub${warn ? " conn-update-warn" : ""}">${warn ? I.alert : ""}${text}</small>`;
  let body = "", button = u.newer || u.required;
  if (job.state === "running") {
    body = `<small class="sub"><span class="motion-spinner" aria-hidden="true"></span> ${tr("CLI を更新しています…")}</small>`;
    button = false;
  } else if (job.state === "opened" && button) {
    body = note(esc(tr("{0} を開きました。アプリが更新されると、新しい版を使います", { 0: u.app })));
  } else if (job.state === "failed") {
    body = note(tr("CLI を更新できませんでした"), true)
      + `<pre class="conn-update-error">${esc(job.error === "timeout" ? tr("時間内に終わりませんでした") : job.error)}</pre>`
      + (job.command ? agentCmd(job.command) : "");
    button = true;
  } else if (u.required) {
    body = note(esc(tr("DayShirube には版 {0} 以降が必要です", { 0: u.minimum })), true);
  } else if (job.state === "unchanged" && u.newer) {
    body = note(tr("更新しても版が変わりませんでした"), true);
  } else if (u.newer) {
    body = note(esc(tr("版 {0} が出ています", { 0: u.latest })));
  } else if (job.state === "done") {
    body = note(esc(tr("版 {0} に更新しました", { 0: job.to || u.version })));
  } else if (u.latest || job.state === "unchanged") {
    body = note(tr("最新の版です"));
  } else if (u.agent === "antigravity") {
    button = true;   // no public version list: its own command looks for a new version
  }
  if (button && !u.can_update) body += note(tr("入れたときと同じ方法で更新してください"));
  else if (button && allowed) {
    const label = u.method === "app" ? esc(tr("{0} を開いて更新", { 0: u.app })) : tr(u.latest || u.required ? "今すぐ更新" : "更新を確かめる");
    body += `<div class="conn-acts"><button type="button" class="btn sm" data-cli-update="${esc(u.agent)}">${I.refresh}${label}</button></div>`;
  }
  return `<div class="conn-update" role="status" data-cli-update-line="${esc(u.agent)}">${body}</div>`;
}

function paintCliUpdate(line, u) {
  if (CLI_UPDATES.data) CLI_UPDATES.data[u.agent] = u;
  if (line.isConnected) line.outerHTML = cliUpdateLine(u, true);
  return drawer.querySelector(`[data-cli-update-line="${u.agent}"]`);
}

// Follow a running update while its drawer stays open, then show the drawer again with the new version.
async function followCliUpdate(line, agent) {
  while (line?.isConnected && drawer.classList.contains("open")) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    if (!line.isConnected) return;
    let u;
    try { u = (await api("/api/cli-updates"))[agent]; } catch { continue; }
    if (!u || u.job?.state === "running") continue;
    if (!line.isConnected || !drawer.classList.contains("open")) return;
    if (CLI_UPDATES.data) CLI_UPDATES.data[agent] = u;
    if (u.job?.state === "done") openAgentSetup(agent);
    else paintCliUpdate(line, u);
    if (route() === "settings") render(false);
    return;
  }
}

document.addEventListener("click", async (e) => {
  const button = e.target.closest?.("[data-cli-update]");
  if (!button || button.disabled) return;
  const agent = button.dataset.cliUpdate, line = button.closest("[data-cli-update-line]");
  button.disabled = true;
  try {
    const u = await api("/api/cli-updates", { agent });
    followCliUpdate(paintCliUpdate(line, u), agent);
  } catch (ex) {
    button.disabled = false;
    toast(tr(ex.message), "err");
  }
});
