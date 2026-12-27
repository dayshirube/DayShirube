/* The Mac host accepts only fixed status codes from the browsing extension. */
"use strict";
const chatChromeBrowse = (() => {
  let task;
  const stop = {status:"stop"};
  const host = window.DayShirubeHost ||= {};
  const valid = () => task && Date.now() < task.until && CH.runs[task.job] === task.run;
  host.chromeBrowse = m => {
    if (!valid() || task.origin !== m.origin) return stop;
    if (m.action === "claim" && !task.claimed) {
      task.claimed = true;
      // Older extensions must never execute guidance as a list of clicks.
      if (task.guide) return {status:"guide", ticket:task.ticket, labels:task.steps, until:task.until};
      return {status:"plan", ticket:task.ticket, query:task.query, steps:task.steps, until:task.until};
    }
    if (!task.claimed || m.ticket !== task.ticket) return stop;
    if (m.action === "check") return {status:"ok"};
    task.finish(m.action);
    return stop;
  };
  host.endChromeBrowse = () => task?.finish("stop");
  return (event, run) => new Promise(resolve => {
    if (task || !run?.job || CH.runs[run.job] !== run || host.passwordBusy?.()) {
      resolve({error:"Another Chrome request is active or the conversation ended."});
      return;
    }
    const guide = event.op === "chrome-guide";
    const finish = code => {
      if (task?.finish !== finish) return;
      clearInterval(timer);
      task = null;
      if (guide) return resolve(code === "shown"
        ? {screen:"Chrome displayed the first highlight. No clicks or typing. User completion is unknown."}
        : {error:"Guide unavailable or stopped. Check the page, label and Browse version. Do not click instead."});
      resolve(code === "done" ? {screen:"Approved Chrome steps completed. No page contents shared."} :
        {error: code === "blocked" ? "Not a supported reading action. Stopped without retry." :
          "Chrome request stopped or expired. Earlier steps may have completed. Do not retry automatically."});
    };
    task = {guide, job:run.job, run, origin:event.url, query:event.value || "", steps:event.steps || [],
      ticket:crypto.randomUUID(), until:Date.now()+90000, finish};
    const timer = setInterval(() => { if (!valid()) finish("stop"); }, 500);
    DSUI.toast(tr("Chromeの対象タブでBrowse拡張を開いてください。90秒で終了します。"));
  });
})();
