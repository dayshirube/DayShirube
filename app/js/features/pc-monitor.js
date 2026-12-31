/* Load history of a Mac, Windows, Windows with WSL, or Linux. Sampling and notifications run in the local server. */
"use strict";

const PC_MONITOR = { hours: 1, at: null, data: null, busy: false, error: "", revealed: null, retry: null };

function pcMonitorTarget() {
  const at = Number(new URLSearchParams(location.hash.split("?")[1]).get("event"));
  return route() === "pc" && Number.isFinite(at) && at > 0 ? at : null;
}

window.addEventListener("hashchange", () => { PC_MONITOR.revealed = null; });

function pcMonitorNeedsRefresh() {
  const d = PC_MONITOR.data;
  return PC_MONITOR.error === "waiting" || (d?.enabled &&
    (d.sample_error || !d.samples.length || (d.platform && PC_MONITOR.at === null)));
}

function pcRetryMonitor() {
  if (!document.hidden && route() === "pc" && document.querySelector("[data-pc-monitor]") && pcMonitorNeedsRefresh()) {
    pcLoadMonitor({ refresh: true });
  }
}

function pcScheduleMonitor() {
  if (PC_MONITOR.retry !== null || !pcMonitorNeedsRefresh()) return;
  const d = PC_MONITOR.data;
  const interval = PC_MONITOR.error === "waiting" || d?.sample_error ? 10000 : d?.samples.length ? 30000 : 4000;
  PC_MONITOR.retry = setTimeout(() => {
    PC_MONITOR.retry = null;
    pcRetryMonitor();
  }, interval);
}

document.addEventListener("visibilitychange", pcRetryMonitor);

async function pcLoadMonitor({ refresh = false, hours = PC_MONITOR.hours, enabled } = {}) {
  const at = pcMonitorTarget();
  if (PC_MONITOR.busy || (!refresh && PC_MONITOR.at === at && (PC_MONITOR.data || PC_MONITOR.error))) return;
  clearTimeout(PC_MONITOR.retry);
  PC_MONITOR.retry = null;
  if (PC_MONITOR.at !== at) PC_MONITOR.data = null;
  PC_MONITOR.at = at;
  const query = new URLSearchParams({ hours });
  if (at !== null) query.set("event", String(at));
  const path = `/api/pc/monitor?${query}`;
  PC_MONITOR.busy = true;
  try {
    const headers = { "X-Focus": "1" };
    const options = { cache: "no-store", headers };
    if (enabled !== undefined) {
      headers["Content-Type"] = "application/json";
      options.method = "POST";
      options.body = JSON.stringify({ enabled });
    }
    const response = await fetch(path, options);
    if (response.status === 404) {
      const health = await apiGet("/api/health").catch(() => null);
      if (health?.reload?.pending && !health.reload.error) {
        PC_MONITOR.error = "waiting";
        return;
      }
    }
    if (!response.ok) throw new Error(String(response.status));
    PC_MONITOR.data = await response.json();
    PC_MONITOR.hours = hours;
    PC_MONITOR.error = "";
  } catch (error) {
    if (PC_MONITOR.error !== "waiting" || !(error instanceof TypeError)) PC_MONITOR.error = "failed";
    if (enabled !== undefined) toast(tr("監視の設定を変更できませんでした"), "err");
  } finally {
    PC_MONITOR.busy = false;
    pcScheduleMonitor();
    if (document.querySelector("[data-pc-monitor]")) render(false, { ifChanged: true });
  }
}

function pcMonitorTime(at, full = false) {
  return new Date(at * 1000).toLocaleString(uiLocale(), {
    ...(full ? { month: "numeric", day: "numeric" } : {}),
    hour: "2-digit", minute: "2-digit",
  });
}

const PC_PRESSURE = { normal: ["正常", 0], warn: ["注意", 1], critical: ["危険", 2] };
const PC_MONITOR_REASON = { both: "CPU 高負荷とメモリプレッシャー", cpu: "CPU 高負荷", memory: "メモリプレッシャー上昇" };
const PC_WINDOWS_REASON = { both: "CPU と物理メモリの高負荷", cpu: "CPU 高負荷", memory: "物理メモリの高負荷" };
const PC_WSL_REASON = { ...PC_WINDOWS_REASON, both: "CPU と WSL のメモリの高負荷", memory: "WSL のメモリの高負荷" };
const pcMonitorX = (at, d) => (at - d.start) / (d.end - d.start) * 600;
const pcMonitorPressure = (value) => PC_PRESSURE[value] ? tr(PC_PRESSURE[value][0]) : "—";

const PC_MONITOR_METRICS = [
  { key: "cpu", label: "CPU の負荷", max: 100, read: (row) => row[1], format: (v) => `${v}%` },
  { key: "pressure", label: "メモリプレッシャー", max: 2, read: (row) => PC_PRESSURE[row[2]]?.[1], format: (v) => pcMonitorPressure(["normal", "warn", "critical"][v]) },
  { key: "swap", label: "スワップ使用量", read: (row) => row[3], format: (v) => `${v.toFixed(1)} GB` },
];
const PC_WINDOWS_METRICS = [
  PC_MONITOR_METRICS[0],
  { key: "memory", label: "物理メモリの使用率", max: 100, read: (row) => row[4], format: (v) => `${v}%` },
];
const PC_WSL_METRICS = [
  ...PC_WINDOWS_METRICS,
  { key: "wsl", label: "WSL のメモリの使用率", max: 100, read: (row) => row[5], format: (v) => `${v}%` },
];
const PC_LINUX_METRICS = [...PC_WINDOWS_METRICS, PC_MONITOR_METRICS[2]];
const pcMonitorMetrics = (d) => ({ linux: PC_LINUX_METRICS, windows: PC_WINDOWS_METRICS, wsl: PC_WSL_METRICS })[d.platform] || PC_MONITOR_METRICS;
const pcMonitorReason = (event) => tr((event.memory_pct == null ? PC_MONITOR_REASON : event.inside ? PC_WSL_REASON : PC_WINDOWS_REASON)[event.reason]);

function pcMonitorValue(metric, row) {
  const value = metric.read(row);
  return value == null ? "—" : metric.format(value);
}

function pcMonitorChart(d, metric, max, cursor, selected) {
  const { key, label, read } = metric;
  const step = key === "pressure";
  const y = (v) => (96 - v / max * 96).toFixed(1);
  let previous = null;
  const paths = d.samples.map((row) => {
    const value = read(row);
    if (value == null) { previous = null; return ""; }
    const x = pcMonitorX(row[0], d).toFixed(1);
    const py = y(value);
    const point = previous != null && row[0] - previous <= 45
      ? (step ? `H${x}V${py}` : `L${x} ${py}`) : `M${x} ${py}h0.01`;
    previous = row[0];
    return point;
  }).join("");
  const alerts = d.events.map(({ at }) => {
    const x = pcMonitorX(at, d).toFixed(1);
    return `<line class="pc-monitor-alert" x1="${x}" x2="${x}" y1="0" y2="96"/>`;
  }).join("");
  const ticks = step ? [2, 1, 0] : [max, max / 2, 0];
  const high = y(85);
  const threshold = key === "cpu" ? `<rect class="pc-monitor-hot-zone" width="600" height="${high}"/><line class="pc-monitor-threshold" x1="0" x2="600" y1="${high}" y2="${high}"><title>${tr("CPU の通知しきい値 85%")}</title></line>` : "";
  return `<div class="pc-monitor-chart pc-lane-${key}"><div class="pc-lane-head"><b>${tr(label)}</b><strong data-pc-value="${key}">${pcMonitorValue(metric, selected)}</strong></div>
    <div class="pc-spark">
      ${ticks.map((value) => `<i style="top:${y(value) / 96 * 100}%">${key === "swap" ? value + (value === max ? " GB" : "") : metric.format(value)}</i>`).join("")}
      <svg viewBox="0 0 600 96" preserveAspectRatio="none" role="img" aria-label="${tr(label)}" data-pc-chart>
        ${threshold}${[150, 300, 450].map((x) => `<line x1="${x}" x2="${x}" y1="0" y2="96"/>`).join("")}
        <line x1="0" x2="600" y1="48" y2="48"/>${alerts}<path class="pc-monitor-series" d="${paths}"/>
        <line class="pc-monitor-cursor" x1="${cursor}" x2="${cursor}" y1="0" y2="96"/>
        ${d.samples.length === 1 && read(selected) != null ? `<circle class="pc-monitor-dot" cx="${cursor}" cy="${y(read(selected))}" r="3"/>` : ""}
      </svg>
    </div></div>`;
}

function pcMonitorReading(row, d) {
  if (d.platform === "wsl") return tr("{0} ｜ CPU {1}% ｜ 物理メモリ {2}% ｜ WSL {3}%", {
    0: pcMonitorTime(row[0], true), 1: row[1], 2: row[4], 3: row[5],
  });
  if (d.platform === "windows" || d.platform === "linux") return tr("{0} ｜ CPU {1}% ｜ 物理メモリ {2}%", {
    0: pcMonitorTime(row[0], true), 1: row[1], 2: row[4],
  });
  return tr("{0} ｜ CPU {1}% ｜ メモリ {2} ｜ スワップ {3}", {
    0: pcMonitorTime(row[0], true), 1: row[1], 2: pcMonitorPressure(row[2]), 3: pcMonitorValue(PC_MONITOR_METRICS[2], row),
  });
}

function pcMonitorEvent(event) {
  const value = event.reason === "memory"
    ? (event.memory_pct == null ? pcMonitorPressure(event.pressure) : `${event.inside ? event.wsl_pct : event.memory_pct}%`)
    : `${event.peak_cpu}%`;
  return `<li><a class="pc-event-link" href="#/pc?event=${event.at}"><time>${pcMonitorTime(event.at, true)}</time>
    <span>${pcMonitorReason(event)}</span><b>${value}</b></a></li>`;
}

function pcMonitorCauses(event) {
  return `<section class="pc-monitor-focused" data-pc-monitor-target>
    <div class="pc-section-head"><h3 tabindex="-1">${tr("原因候補")}</h3><time>${pcMonitorTime(event.at, true)}</time></div>
    <p class="pc-focus-reason">${pcMonitorReason(event)}<span>${tr("検知前の CPU 最大 {0}%", { 0: event.peak_cpu })}</span></p>
    ${pcUsageTable(event.top_cpu || [], event.top_mem || [])}
    <a class="pc-history-back" href="#/pc">${tr("直近の履歴に戻る")}</a>
  </section>`;
}

function pcMonitorReveal(at) {
  if (PC_MONITOR.revealed === at) return;
  requestAnimationFrame(() => {
    if (pcMonitorTarget() !== at || PC_MONITOR.revealed === at) return;
    const target = document.querySelector("[data-pc-monitor-target]");
    if (!target) return;
    PC_MONITOR.revealed = at;
    const heading = target.matches("[tabindex='-1']") ? target : target.querySelector("[tabindex='-1']");
    heading?.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
  });
}

function pcMonitorPanel(processes) {
  pcLoadMonitor();
  if (!PC_MONITOR.busy) pcScheduleMonitor();
  const at = pcMonitorTarget();
  const d = PC_MONITOR.at === at ? PC_MONITOR.data : null;
  const title = `<h2>${tr("負荷の推移")}</h2>`;
  const waiting = PC_MONITOR.error === "waiting";
  const retry = PC_MONITOR.error ? `<button class="btn sm" data-pc-monitor-refresh>${tr("再試行")}</button>` : "";
  const watch = waiting && !PC.watch ? `<button class="btn sm" data-pc-watch ${PC.watching ? "disabled" : ""}><span>${PC.watching ? tr("見張り中…") : tr("{0} 秒見張る", { 0: PC_WATCH_SEC })}</span></button>` : "";
  if (!d) return `<section class="panel pc-monitor" data-pc-monitor><div class="pc-section-head">${title}</div>
    <div class="pc-history-grid"><div class="ds-empty-line"><strong>${tr(waiting ? "サーバーの切り替え待ち" : PC_MONITOR.error ? "負荷の履歴を読み込めませんでした" : "履歴を読み込み中…")}</strong>
    ${waiting ? `<small>${tr("進行中の作業が終わると、負荷の記録を始めます")}</small>` : ""}
    <div class="pc-monitor-actions">${watch}${retry}</div></div>${processes}</div></section>`;

  const range = [1, 6, 24].map((hours) => `<button class="${hours === PC_MONITOR.hours ? "on" : ""}" data-pc-monitor-range="${hours}" aria-pressed="${hours === PC_MONITOR.hours}">${tr("{0} 時間", { 0: hours })}</button>`).join("");
  const focused = d.events.find((event) => event.at === at);
  const sampleIndex = focused ? d.samples.findIndex((row) => row[0] === at) : -1;
  const selectedIndex = sampleIndex >= 0 ? sampleIndex : d.samples.length - 1;
  const selected = d.samples[selectedIndex];
  const events = d.events.filter((event) => event !== focused).reverse();
  if (at !== null) pcMonitorReveal(at);
  const swapMax = Math.ceil(Math.max(2, ...d.samples.map((row) => row[3] ?? 0)) / 2) * 2;
  const full = new Date(d.start * 1000).toDateString() !== new Date(d.end * 1000).toDateString();
  const charts = selected ? `<div class="pc-monitor-charts">
    ${pcMonitorMetrics(d).map((metric) => pcMonitorChart(d, metric, metric.max ?? swapMax, pcMonitorX(selected[0], d).toFixed(1), selected)).join("")}
    <div class="pc-monitor-axis">${[0, 1, 2, 3, 4].map((i) => `<span>${pcMonitorTime(d.start + (d.end - d.start) * i / 4, full && (i === 0 || i === 4))}</span>`).join("")}</div>
    <label class="pc-monitor-scrub"><span>${tr("表示時刻")}</span><input type="range" min="0" max="${d.samples.length - 1}" value="${selectedIndex}" data-pc-monitor-scrub aria-valuetext="${esc(pcMonitorReading(selected, d))}"><output data-pc-monitor-reading>${pcMonitorTime(selected[0], true)}</output></label>
    ${pcMonitorApps.panel(d, selected[0])}
  </div>` : `<div class="pc-monitor-none">${DSUI.empty({ icon: I.chart, title: tr(!d.enabled ? "負荷の監視はオフです" : d.sample_error ? "負荷を計測できていません" : "負荷データの記録待ち"),
    body: !d.enabled ? tr("オンにすると、CPU・メモリの推移がここに並びます") : d.sample_error ? "" : tr("最初の測定値を自動で表示します") })}</div>`;
  const toggle = `<button class="btn sm pc-monitor-toggle" data-pc-monitor-toggle aria-label="${tr("負荷の監視と通知")}" aria-pressed="${d.enabled}" title="${tr("負荷の監視と通知")}"><i aria-hidden="true"></i>${tr(d.enabled ? "監視オン" : "監視オフ")}</button>`;
  const chartError = d.sample_error && selected ? `<p role="status" class="pc-chart-message">${tr("一時的に計測できません。空白は未計測です。")}</p>` : "";
  const fetchError = PC_MONITOR.error ? `<p role="status" class="pc-chart-message">${tr("負荷の履歴を更新できませんでした")} ${retry}</p>` : "";
  const missing = at !== null && !focused ? `<div class="pc-chart-message" data-pc-monitor-target tabindex="-1" role="status">${tr("この高負荷の記録は見つかりませんでした。直近の履歴を表示しています。")} <a href="#/pc">${tr("直近の履歴に戻る")}</a></div>` : "";
  const eventRows = (rows) => `<ol class="pc-event-list">${rows.map(pcMonitorEvent).join("")}</ol>`;
  const eventSummary = `<h3>${tr("高負荷の記録")}</h3><span class="sub">${tr("{0} 件", { 0: events.length })}</span>`;
  return `<section class="panel pc-monitor" data-pc-monitor>
    <div class="pc-section-head">${title}<div class="pc-monitor-actions"><span class="seg" role="group" aria-label="${tr("表示する期間")}">${range}</span>
      ${toggle}</div></div>
    ${chartError}${fetchError}${missing}
    <div class="pc-history-grid">${charts}<aside class="pc-history-side">
      ${focused ? pcMonitorCauses(focused) : ""}
      ${focused ? (events.length ? `<div class="pc-other-events"><div class="pc-section-head"><h3>${tr("ほかの検知時刻")}</h3></div>${eventRows(events)}</div>` : "") :
        `<div class="pc-section-head">${eventSummary}</div>
        ${events.length ? eventRows(events) :
          `<p class="pc-event-empty">${tr(d.samples.length ? "この期間の高負荷はありません" : "検知した時刻はここに表示されます")}</p>`}
        ${processes}`}
    </aside></div>
  </section>`;
}

function pcSelectSample(panel, index) {
  const d = PC_MONITOR.data;
  const row = d?.samples[index];
  if (!row) return;
  const input = panel.querySelector("[data-pc-monitor-scrub]");
  input.value = index;
  input.setAttribute("aria-valuetext", pcMonitorReading(row, d));
  panel.querySelector("[data-pc-monitor-reading]").textContent = pcMonitorTime(row[0], true);
  for (const [i, value] of [...panel.querySelectorAll("[data-pc-value]")].entries()) {
    value.textContent = pcMonitorValue(pcMonitorMetrics(d)[i], row);
  }
  const x = pcMonitorX(row[0], d).toFixed(1);
  for (const line of panel.querySelectorAll(".pc-monitor-cursor")) {
    line.setAttribute("x1", x);
    line.setAttribute("x2", x);
  }
  pcMonitorApps.select(row[0]);
}

document.addEventListener("input", (event) => {
  const input = event.target;
  if (input.matches?.("[data-pc-monitor-scrub]")) pcSelectSample(input.closest("[data-pc-monitor]"), Number(input.value));
});

document.addEventListener("click", (event) => {
  const chart = event.target.closest?.("[data-pc-chart]");
  if (chart && PC_MONITOR.data?.samples.length) {
    const { start, end, samples } = PC_MONITOR.data;
    const box = chart.getBoundingClientRect();
    const at = start + (event.clientX - box.left) / box.width * (end - start);
    const index = samples.reduce((best, row, i) => Math.abs(row[0] - at) < Math.abs(samples[best][0] - at) ? i : best, 0);
    if (Math.abs(samples[index][0] - at) <= 45) pcSelectSample(chart.closest("[data-pc-monitor]"), index);
    return;
  }
  const button = event.target.closest?.("[data-pc-monitor] button");
  if (!button) return;
  if (button.hasAttribute("data-pc-monitor-toggle")) pcLoadMonitor({ refresh: true, enabled: !PC_MONITOR.data.enabled });
  if (button.hasAttribute("data-pc-monitor-refresh")) pcLoadMonitor({ refresh: true });
  if (button.hasAttribute("data-pc-monitor-range")) pcLoadMonitor({ refresh: true, hours: Number(button.dataset.pcMonitorRange) });
});
