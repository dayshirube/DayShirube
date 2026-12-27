"use strict";
importScripts("form.js", "strings.js", "field-sites.js", "outcome.js");

const nativeHost = "com.dayshirube.dev.passwords";
let pending;
async function mark(tabId, status) {
  const success = ["done", "saved", "separate", "detected"].includes(status);
  const color = success ? "#167648" : status === "waiting" ? "#2362cc" : "#a64326";
  await Promise.all([
    chrome.action.setBadgeBackgroundColor({tabId, color}),
    chrome.action.setBadgeText({tabId, text: success ? "✓" : status === "waiting" ? "…" : status === "pending" ? "…" : status === "kept" ? "" : "!"}),
    chrome.action.setTitle({tabId, title: words[status]}),
  ]).catch(() => {});
}
async function start(tab, saving = false, expires = Date.now() + 8000) {
  if (!tab?.active || !tab.url?.startsWith("https://")) return "unsupported";
  const tabId = tab.id, origin = new URL(tab.url).origin;
  if (pending) return "busy";
  const task = {tabId, windowId: tab.windowId, ticket: crypto.randomUUID()};
  // Keep a rejected probe visible even if the popup loses focus.
  async function reportFailure(status) {
    await mark(tabId, status);
    return status;
  }
  // A delayed worker start or form probe must not open Dev after the popup times out.
  if (Date.now() >= expires) return "reload";
  pending = task;
  let probeTimer;
  try {
    const [probe] = await Promise.race([
      chrome.scripting.executeScript({target: {tabId}, func: saving ? selectPasswordField : inspectForm, args: [task.ticket, origin]}),
      new Promise((_, reject) => { probeTimer = setTimeout(() => reject(Error("Form timeout")), expires - Date.now()); }),
    ]);
    clearTimeout(probeTimer);
    if (task.cancelled) return "cancel";
    if (Date.now() >= expires) return await reportFailure("inaccessible");
    if (!probe?.result || !probe.documentId || probe.frameId !== 0) return await reportFailure(saving ? "select" : "unsupported");
    task.documentId = probe.documentId;
    await mark(tabId, "waiting");
    if (task.cancelled || Date.now() >= expires) return await reportFailure("cancel");
    const port = task.port = chrome.runtime.connectNative(nativeHost);
    const finish = async reply => {
      if (task !== pending || task.finished) return;
      task.finished = true;
      clearTimeout(task.timer);
      port.disconnect();
      let status = reply?.status || "offline";
      const approved = saving && status === "approved" && typeof reply.receipt === "string";
      if (!approved && status !== "fill" && !Object.hasOwn(words, status)) status = "offline";
      let selected = null;
      try {
        const current = await chrome.tabs.get(tabId);
        if (task.cancelled || !current.active || current.windowId !== tab.windowId || current.url !== tab.url) status = "cancel";
        else if (saving) {
          const [result] = await chrome.scripting.executeScript({
            target: {tabId, documentIds: [task.documentId]}, func: releasePasswordField, args: [task.ticket, approved],
          });
          if (approved) {
            selected = result?.result;
            status = selected && !task.cancelled ? "store" : "select";
          } else if (status === "fill") status = "cancel";
        } else if (status === "fill") {
          const [result] = await chrome.scripting.executeScript({
            target: {tabId, documentIds: [task.documentId]}, func: completeForm, args: [task.ticket, {pw: reply.pw, user: reply.user || "", rotation:reply.rotation === true}],
          });
          status = result?.result === true ? "done" : "cancel";
        }
      } catch { status = "cancel"; }
      if (reply?.receipt) {
        const mode = approved && status === "store" ? "store" : !saving && status === "done" ? "filled" : "aborted";
        const message = {mode, origin, receipt: reply.receipt};
        if (mode === "store") message.pw = selected;
        const result = await chrome.runtime.sendNativeMessage(nativeHost, message).catch(() => null);
        if (mode === "filled" && reply.rotation && result?.status === "kept" && result.outcome) {
          // Failure to observe never invalidates a completed fill.
          await chrome.scripting.executeScript({
            target:{tabId, documentIds:[task.documentId]}, func:watchChange,
            args:[task.ticket, origin, result.outcome, false],
          }).catch(() => {});
        } else if (mode !== "aborted") status = ["saved", "separate", "kept", "pending"].includes(result?.status) ? result.status : "unsaved";
      }
      await mark(tabId, status);
      pending = null;
    };
    task.cancel = () => { task.cancelled = true; finish({status: "cancel"}); };
    port.onMessage.addListener(finish);
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; finish(null); });
    task.timer = setTimeout(task.cancel, 90000);
    port.postMessage(probe.result);
    return "waiting";
  } catch {
    if (task.cancelled) return "cancel";
    task.finished = true;
    clearTimeout(task.timer);
    task.port?.disconnect();
    return await reportFailure(task.documentId ? "offline" : "inaccessible");
  } finally {
    clearTimeout(probeTimer);
    if (pending === task && (!task.port || task.finished)) pending = null;
  }
}
function cancel() {
  if (!pending) return;
  pending.cancelled = true;
  pending.cancel?.();
}
chrome.tabs.onActivated.addListener(({tabId, windowId}) => {
  if (pending?.windowId === windowId && pending.tabId !== tabId) cancel();
});
chrome.tabs.onUpdated.addListener((id, change) => {
  if (pending?.tabId === id && (change.url || change.status === "loading")) cancel();
});
chrome.tabs.onRemoved.addListener(id => { if (pending?.tabId === id) cancel(); });
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL("popup.html") || !["begin", "save"].includes(msg?.action)) return;
  chrome.tabs.query({active: true, currentWindow: true}).then(([tab]) => tab?.id === msg.tab && tab.url === msg.url ? start(tab, msg.action === "save", msg.expires) : "cancel").then(respond, () => respond("offline"));
  return true;
});

// Draw the same key in the toolbar at each device scale.
function drawKey(size) {
  const ctx = new OffscreenCanvas(size, size).getContext("2d");
  ctx.scale(size / 24, size / 24);
  ctx.fillStyle = "#245dcd";
  ctx.beginPath();
  ctx.roundRect(0, 0, 24, 24, 6);
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = "white";
  ctx.lineCap = "round";
  ctx.stroke(new Path2D("M10.8 12.2 19 4M16 7l3 3M13 10l2 2"));
  ctx.beginPath();
  ctx.arc(8, 15, 4, 0, Math.PI * 2);
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}
chrome.action.setIcon({imageData: {16:drawKey(16), 32:drawKey(32)}});
