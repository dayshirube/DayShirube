/* Cloud operations pack, page side. The sandboxed screen asks by message; only this script talks to the server. */
"use strict";
(() => {
  const id = "cloud-costs", sync = "cloud.sync.v1", reports = "cloud.log-report.v1";
  const SCOPE = /^[a-z][a-z0-9-]{0,23}$/, MONTH = /^20[2-9]\d-(0[1-9]|1[0-2])$/;
  const frame = () => document.querySelector(`iframe[data-pack-frame="${id}"][data-pack-route="${id}"]`);
  const fromFrame = (event) => event.origin === "null" && event.source && event.source === frame()?.contentWindow;
  const store = (args) => api("/api/pack-store", { id, ...args });
  const read = async () => (await store({ action: "get" })).value;
  const ask = (action, args = {}) => api("/api/cloud-costs?" + new URLSearchParams({ action, ...args }));
  let busy = false, state = "checking", checked = 0;
  function notify(next) {
    state = next;
    frame()?.contentWindow?.postMessage({ type: sync, state }, "*");
  }
  const jobs = new Map();
  function publish(scope, report) {
    jobs.set(scope, report);
    frame()?.contentWindow?.postMessage({ type: reports, scope, report }, "*");
  }
  async function finishReport(scope, label, run, failed) {
    const answer = run.msgs.filter((m) => m.role === "assistant" && m.text?.trim()).at(-1)?.text?.trim();
    if (failed || !answer) return publish(scope, { label, state: "failed" });
    const report = { label, state: "ready", at: Date.now(), text: answer.length > 4000 ? answer.slice(0, 4000) + "…" : answer };
    try {
      const expected = await read();
      if (!expected) throw Error();
      await store({ action: "set", value: { ...expected, logReports: { ...expected.logReports, [scope]: report } }, expected });
    } catch { report.temporary = true; }
    publish(scope, report);
  }
  // The screen may propose a prompt, but only the person's answer to this dialog starts a chat.
  async function logReport({ scope, text, label }, port) {
    if (text === undefined) return port.postMessage({ report: jobs.get(scope) || (await read())?.logReports?.[scope] });
    if (typeof text !== "string" || !/^(クラウド監視の記録を分析してください。|Analyze the cloud monitoring records\.)/.test(text) || text.length > 4000 ||
        typeof label !== "string" || label.length > 120 || document.querySelector("dialog[open]") || jobs.get(scope)?.state === "running")
      return port.postMessage({ state: "busy" });
    const title = tr("ログ分析") + " ・ " + label;
    const ok = await askOk(tr("生成AIに送信して分析しますか？") + "\n" + title + "\n" + tr("新しいチャットで実行し、回答をクラウド運用室に保存します。") + "\n\n" + text,
      { ok: tr("送信して分析"), danger: false });
    if (!ok || jobs.get(scope)?.state === "running") return port.postMessage({ state: "cancel" });
    publish(scope, { label, state: "running" });
    port.postMessage({ state: "running" });
    const failed = () => publish(scope, { label, state: "failed" });
    try { if (!await chatRunBg(text, title, (run, bad) => finishReport(scope, label, run, bad))) failed(); } catch { failed(); }
  }
  addEventListener("message", async (event) => {
    const message = event.data || {}, port = event.ports[0];
    if (!fromFrame(event)) return;
    if (message.type === sync) return notify(state);
    if (!port || typeof message.scope !== "string" || !SCOPE.test(message.scope)) return;
    try {
      const { scope, month } = message;
      if (message.type === reports) await logReport(message, port);
      else if (message.type === "cloud.operations.v1") port.postMessage(await ask("operations", { scope }));
      else if (message.type === "cloud.errors.v1") port.postMessage(await ask("errors", { scope }));
      else if (message.type === "cloud.resource.costs.v1" && MONTH.test(month))
        port.postMessage(await ask("resources", { scope, month, annual: message.annual === true ? "1" : "" }));
    } catch { port.postMessage({ state: "failed" }); }
    finally { port.close(); }
  });
  // Save one month at a time, and only over the value that was read. A newer cutoff is never replaced by an older one.
  async function check() {
    if (busy || document.hidden || Date.now() - checked < 60000) return;
    busy = true;
    checked = Date.now();
    try {
      const before = await read();
      if (!before?.envs?.length) return notify("setup");
      const result = await ask("check");
      if (result.state !== "ready") return notify(result.state);
      const { month, patch, today } = result;
      if (!MONTH.test(month) || patch?.through?.slice(0, 7) !== month || !Array.isArray(patch.services) || !Array.isArray(patch.daily)) return notify("format");
      const prev = before.months?.[month] || {};
      if (prev.through && prev.through >= patch.through) return notify("current");
      const value = { ...before, updated: today, months: { ...before.months, [month]: { ...prev, through: patch.through, services: patch.services, daily: patch.daily } } };
      try { await store({ action: "set", value, expected: before }); } catch { return notify("conflict"); }
      notify("saved");
    } catch { notify("failed"); }
    finally { busy = false; }
  }
  setInterval(check, 15 * 60 * 1000);
  document.addEventListener("visibilitychange", check);
  check();
})();
