"use strict";
importScripts("form.js", "strings.js");

const nativeHost = "com.dayshirube.dev.passwords";
let pending;
async function mark(tabId, status) {
  const color = status === "done" ? "#167648" : status === "waiting" ? "#2362cc" : "#a64326";
  await Promise.all([
    chrome.action.setBadgeBackgroundColor({tabId, color}),
    chrome.action.setBadgeText({tabId, text: status === "done" ? "✓" : status === "waiting" ? "…" : "!"}),
    chrome.action.setTitle({tabId, title: words[status]}),
  ]).catch(() => {});
}
async function start(tab) {
  if (pending) return "busy";
  if (!tab?.active || !tab.url?.startsWith("https://")) return "unsupported";
  const tabId = tab.id, origin = new URL(tab.url).origin;
  const task = {tabId, windowId: tab.windowId, ticket: crypto.randomUUID()};
  pending = task;
  try {
    const [probe] = await chrome.scripting.executeScript({target: {tabId}, func: inspectForm, args: [task.ticket, origin]});
    if (!probe?.result || !probe.documentId || probe.frameId !== 0 || task.cancelled) return "unsupported";
    task.documentId = probe.documentId;
    await mark(tabId, "waiting");
    if (task.cancelled) return "cancel";
    const port = task.port = chrome.runtime.connectNative(nativeHost);
    const finish = async reply => {
      if (task !== pending || task.finished) return;
      task.finished = true;
      clearTimeout(task.timer);
      port.disconnect();
      let status = reply?.status || "offline";
      if (status !== "fill" && !Object.hasOwn(words, status)) status = "offline";
      try {
        const current = await chrome.tabs.get(tabId);
        if (task.cancelled || !current.active || current.windowId !== tab.windowId || current.url !== tab.url) status = "cancel";
        else if (status === "fill") {
          const [result] = await chrome.scripting.executeScript({
            target: {tabId, documentIds: [task.documentId]}, func: completeForm, args: [task.ticket, reply],
          });
          status = result?.result === true ? "done" : "cancel";
        }
      } catch { status = "cancel"; }
      pending = null;
      await mark(tabId, status);
    };
    task.cancel = () => { task.cancelled = true; finish({status: "cancel"}); };
    port.onMessage.addListener(finish);
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; finish(null); });
    task.timer = setTimeout(task.cancel, 90000);
    port.postMessage(probe.result);
    return "waiting";
  } catch { return "offline"; }
  finally { if (!task.port) pending = null; }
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
  if (sender.url !== chrome.runtime.getURL("popup.html") || msg?.action !== "begin") return;
  chrome.tabs.query({active: true, currentWindow: true}).then(([tab]) => tab?.id === msg.tab && tab.url === msg.url ? start(tab) : "cancel").then(respond, () => respond("offline"));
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
