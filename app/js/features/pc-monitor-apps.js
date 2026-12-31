/* Load history (pc-monitor.js): memory and CPU per app at the time that is selected on the graph (macOS). */
"use strict";

const pcMonitorApps = (() => {
  const WAIT = 120;   // ms: dragging the time does not ask for every sample on the way
  const seen = new Map();   // time → apps (null: not recorded)
  let timer = null, wanted = null;

  const row = (n, cpu, v, most, parts = "") => `<tr><th scope="row">${esc(n)}${parts}</th>
    <td class="pc-usage-value cpu"><strong>${cpu}%</strong></td>
    <td class="pc-usage-value memory">${most ? barLine(v / most * 100, { slim: true, cls: "pc-usage-track" }) : ""}<strong>${pcMb(v)}</strong></td></tr>`;

  // What an app is made of, unless it is one kind of process with the name of the app itself.
  const partsOf = (app) => app.parts.length > 1 || (app.parts[0] && app.parts[0].n !== app.n)
    ? `<small>${app.parts.map((p) => `<span>${esc(p.n)}${p.c > 1 ? ` ×${p.c}` : ""} ${pcMb(p.v)}</span>`).join("")}</small>` : "";

  function table(apps) {
    if (!apps) return `<p class="pc-event-empty">${tr("この時刻のアプリ別の記録はありません")}</p>`;
    const most = Math.max(1, ...apps.rows.map((app) => app.v));
    return `<table class="pc-usage-table"><thead><tr><th scope="col">${tr("アプリ")}</th><th scope="col">CPU</th><th scope="col">${tr("メモリ")}</th></tr></thead>
      <tbody>${apps.rows.map((app) => row(app.n, app.cpu, app.v, most, partsOf(app))).join("")}
      ${apps.rest ? row(tr("ほか {0} 件", { 0: apps.rest.apps }), apps.rest.cpu, apps.rest.v, 0) : ""}</tbody></table>
      ${apps.rough ? `<p class="pc-event-empty">${tr("Mac が混んでいたため、値は目安です")}</p>` : ""}`;
  }

  function show(at, failed = false) {
    const box = document.querySelector("[data-pc-monitor-apps]");
    if (!box) return;
    box.removeAttribute("aria-busy");
    box.querySelector("time").textContent = pcMonitorTime(at, true);
    box.querySelector("[data-pc-apps-body]").innerHTML = failed
      ? `<p class="pc-event-empty">${tr("アプリ別の記録を読み込めませんでした")}</p>` : table(seen.get(at));
  }

  async function load(at) {
    let failed = false;
    try {
      const response = await fetch(`/api/pc/monitor?apps=${at}`, { cache: "no-store", headers: { "X-Focus": "1" } });
      if (!response.ok) throw new Error(String(response.status));
      seen.set(at, (await response.json()).apps);
    } catch { failed = true; }
    if (wanted === at) show(at, failed);
  }

  return {
    // The history comes with the apps of the sample it shows first (d.apps). Windows records none.
    panel(d, at) {
      if (d.apps === undefined) return "";
      clearTimeout(timer);
      wanted = at;
      seen.clear();
      seen.set(at, d.apps);
      return `<section class="pc-monitor-apps" data-pc-monitor-apps>
        <div class="pc-section-head"><h3>${tr("アプリ別の使用量")}</h3><time>${pcMonitorTime(at, true)}</time></div>
        <div data-pc-apps-body>${table(d.apps)}</div></section>`;
    },
    select(at) {
      const box = document.querySelector("[data-pc-monitor-apps]");
      if (!box) return;
      clearTimeout(timer);
      wanted = at;
      if (seen.has(at)) return show(at);
      box.setAttribute("aria-busy", "true");   // the rows of the last time stay until the new ones arrive
      timer = setTimeout(() => load(at), WAIT);
    },
  };
})();
