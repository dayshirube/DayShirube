/* Bridge — AI CLI updates: the panel and badge in Settings → AI, and the line and button in the connection drawer.
 * The server compares versions once a day and runs the update (tools/cli_updates.py, /api/cli-updates). */
"use strict";

const CLI_UPDATES = { data: null, at: 0, loading: false, error: false, starting: false, refused: {} };
const CLI_UPDATES_FRESH = 10 * 60 * 1000;

async function loadCliUpdates() {
  if (!SERVED || CLI_UPDATES.loading || Date.now() - CLI_UPDATES.at < CLI_UPDATES_FRESH) return;
  CLI_UPDATES.loading = true;
  try {
    CLI_UPDATES.data = await api("/api/cli-updates");
    CLI_UPDATES.error = false;
    if (route() === "settings" && Object.values(CLI_UPDATES.data).some((row) => row.behind)) render(false);
  } catch { CLI_UPDATES.error = true; }
  CLI_UPDATES.at = Date.now();
  CLI_UPDATES.loading = false;
  paintCliUpdatePanel();
  watchCliUpdates();
}

const cliUpdateRunning = () => Object.values(CLI_UPDATES.data || {}).some((row) => row.job?.state === "running");

// "AI updates" in Settings → AI: every CLI with its version and state, and one button for all of them.
function cliUpdatePanel() {
  if (!SERVED) return "";
  loadCliUpdates();
  const rows = Object.values(CLI_UPDATES.data || {});
  if (CLI_UPDATES.data && !rows.length) return `<section class="panel" data-cli-update-panel hidden></section>`;
  const busy = CLI_UPDATES.starting || cliUpdateRunning();
  const all = rows.some((row) => row.allowed && row.can_update)
    ? `<button type="button" class="btn sm" data-cli-update-all ${busy ? "disabled" : ""}>${busy ? '<span class="motion-spinner" aria-hidden="true"></span>' : I.refresh}${tr("すべて更新")}</button>` : "";
  const list = rows.map((row) => `<div class="cli-row" data-cli-update-row="${esc(row.agent)}">
      <span class="int-icon" aria-hidden="true">${aiConnIcon(row.agent)}</span>
      <div class="cli-row-name"><b>${esc(CLI_LABELS[row.agent] || row.agent)}</b>${row.version ? `<small class="sub">${esc(tr("版 {0}", { 0: row.version }))}</small>` : ""}</div>
      ${cliUpdateLine(row, row.allowed, CLI_UPDATES.refused[row.agent])}</div>`).join("");
  const body = CLI_UPDATES.data ? list
    : CLI_UPDATES.error ? `<p class="sub" role="status">${tr("更新を確認できませんでした")} <button type="button" class="btn sm" data-cli-update-retry>${tr("再試行")}</button></p>`
      : loadingShape("rows");
  return `<section class="panel" data-cli-update-panel><div class="panel-head"><h2>${I.refresh}${tr("AI の更新")}</h2>${all}</div>${body}</section>`;
}
const CLI_LABELS = { claude: "Claude Code", codex: "Codex", antigravity: "Antigravity" };

function paintCliUpdatePanel() {
  const panel = document.querySelector("[data-cli-update-panel]");
  if (!panel) return;
  const focused = panel.contains(document.activeElement) ? document.activeElement : null;
  const again = focused?.matches("[data-cli-update-all]") ? "[data-cli-update-all]"
    : focused?.dataset.cliUpdate ? `[data-cli-update="${focused.dataset.cliUpdate}"]` : "";
  panel.outerHTML = cliUpdatePanel();
  if (again) document.querySelector(`[data-cli-update-panel] ${again}`)?.focus({ preventScroll: true });
}

function cliUpdateBadge(agent) {
  loadCliUpdates();
  const row = CLI_UPDATES.data?.[agent];
  return row?.behind ? `<span class="badge st-waiting" data-cli-update-badge>${I.alert}${tr(row.required ? "CLI の更新が必要" : "CLI の更新あり")}</span>` : "";
}

function cliUpdateLine(u, allowed, refused = "") {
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
  if (refused && job.state !== "running") body = note(esc(tr(refused)), true) + body;
  return `<div class="conn-update" role="status" data-cli-update-line="${esc(u.agent)}">${body}</div>`;
}

function paintCliUpdateDrawer() {
  const line = drawer.querySelector("[data-cli-update-line]"), row = CLI_UPDATES.data?.[line?.dataset.cliUpdateLine];
  if (row) line.outerHTML = cliUpdateLine(row, row.allowed);
}

// Follow running updates while the panel or the drawer shows them.
let cliUpdateWatching = false;
async function watchCliUpdates() {
  if (cliUpdateWatching || !cliUpdateRunning()) return;
  cliUpdateWatching = true;
  try {
    while (cliUpdateRunning()) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (!document.querySelector("[data-cli-update-panel]") && !(drawer.classList.contains("open") && drawer.querySelector("[data-cli-update-line]"))) {
        CLI_UPDATES.at = 0;   // read again the next time the settings open
        return;
      }
      let rows;
      try { rows = await api("/api/cli-updates"); } catch { continue; }
      const ended = Object.keys(rows).filter((agent) => CLI_UPDATES.data[agent]?.job?.state === "running" && rows[agent].job?.state !== "running");
      CLI_UPDATES.data = rows;
      if (!ended.length) continue;
      const shown = drawer.classList.contains("open") && drawer.querySelector("[data-cli-update-line]")?.dataset.cliUpdateLine;
      if (ended.includes(shown)) {
        if (rows[shown].job?.state === "done") openAgentSetup(shown);   // the drawer also shows the version
        else paintCliUpdateDrawer();
      }
      if (route() === "settings") render(false);   // the badge on the connection card
      paintCliUpdatePanel();
    }
  } finally { cliUpdateWatching = false; }
}

document.addEventListener("click", async (e) => {
  const button = e.target.closest?.("[data-cli-update]");
  if (!button || button.disabled) return;
  const agent = button.dataset.cliUpdate;
  button.disabled = true;
  try {
    const row = await api("/api/cli-updates", { agent });
    CLI_UPDATES.data = { ...CLI_UPDATES.data, [agent]: row };
    delete CLI_UPDATES.refused[agent];
    paintCliUpdateDrawer();
    paintCliUpdatePanel();
    watchCliUpdates();
  } catch (ex) {
    button.disabled = false;
    toast(tr(ex.message), "err");
  }
});

document.addEventListener("click", async (e) => {
  if (e.target.closest?.("[data-cli-update-retry]")) {
    Object.assign(CLI_UPDATES, { at: 0, error: false });
    return paintCliUpdatePanel();
  }
  const button = e.target.closest?.("[data-cli-update-all]");
  if (!button || button.disabled) return;
  CLI_UPDATES.starting = true;
  paintCliUpdatePanel();
  try {
    const result = await api("/api/cli-updates", { all: true });
    Object.assign(CLI_UPDATES, { data: result.rows, refused: result.refused, at: Date.now() });
    if (!result.checked) toast(tr("新しい版を確認できませんでした"), "err");
    else if (!result.started.length && !Object.keys(result.refused).length) toast(tr("すべて最新の版です"));
  } catch (ex) {
    toast(tr(ex.message), "err");
  }
  CLI_UPDATES.starting = false;
  paintCliUpdatePanel();
  watchCliUpdates();
});
