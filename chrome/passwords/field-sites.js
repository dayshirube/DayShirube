"use strict";
// Only the extension popup can opt a host in. A page key can only reopen
// that popup, never initiate a vault operation or supply a destination.
const fieldFile = "field-key.js", offerFile = "save-prompt.js";
const siteKey = hostname => "field-" + encodeURIComponent(hostname);
async function registered(id) {
  return (await chrome.scripting.getRegisteredContentScripts({ids: [id]})).length > 0;
}
async function inject(tab, origin, files) {
  // Pin injection to the document that passed the origin check.
  const [probe] = await chrome.scripting.executeScript({
    target: {tabId: tab.id}, func: expected => location.origin === expected, args: [origin],
  });
  if (probe?.result && probe.documentId) {
    await chrome.scripting.executeScript({target: {tabId: tab.id, documentIds: [probe.documentId]}, files});
  }
}
async function removeKey(id) {
  if (await registered(id)) await chrome.scripting.unregisterContentScripts({ids: [id]});
  // Unregistering prevents future injections. Dismiss live copies, too.
  const tabs = await chrome.tabs.query({url: "https://" + decodeURIComponent(id.slice(6)) + "/*"});
  await Promise.allSettled(tabs.map(tab => chrome.tabs.sendMessage(tab.id, {action: "removeKey", id}, {frameId: 0})));
}
async function fieldAction(msg, sender) {
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  if (!tab?.url?.startsWith("https://")) return false;
  const url = new URL(tab.url);
  const id = siteKey(url.hostname), pattern = "https://" + url.hostname + "/*";
  if (msg.action === "openKey") {
    if (sender.frameId !== 0 || sender.tab?.id !== tab.id || sender.url !== tab.url ||
        sender.origin !== url.origin || !await registered(id)) return false;
    await chrome.action.openPopup({windowId: tab.windowId});
    return true;
  }
  if (sender.url !== chrome.runtime.getURL("popup.html") || tab.id !== msg.tab || tab.url !== msg.url) return false;
  const [script] = await chrome.scripting.getRegisteredContentScripts({ids:[id]});
  if (msg.action === "fieldState") return {enabled:!!script, suggest:!!script?.js.includes(offerFile)};
  if (msg.action === "fieldDisable") {
    await removeKey(id);
    await chrome.permissions.remove({origins: [pattern]});
    return true;
  }
  if (!(await chrome.permissions.getAll()).origins.includes(pattern)) return false;
  if (msg.action === "suggest") {
    if (!script || typeof msg.enable !== "boolean") return false;
    // Keep the site preference in the registration, including across restarts.
    const js = msg.enable ? [fieldFile, offerFile] : [fieldFile];
    await chrome.scripting.updateContentScripts([{id, js}]);
    const tabs = await chrome.tabs.query({url:pattern});
    await Promise.allSettled(tabs.map(t => msg.enable
      ? inject(t, new URL(t.url).origin, js)
      : chrome.tabs.sendMessage(t.id, {action:"stopSuggest", id}, {frameId:0})));
    return true;
  }
  if (!script) {
    await chrome.scripting.registerContentScripts([{id, matches: [pattern], js: [fieldFile], allFrames: false}]);
  }
  await inject(tab, url.origin, script?.js || [fieldFile]);
  return true;
}
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (msg?.action === "offerLabels") {
    respond({offer: words.offer, dismiss: words.dismiss});
    return;
  }
  if (!["openKey", "fieldState", "fieldEnable", "fieldDisable", "suggest"].includes(msg?.action)) return;
  fieldAction(msg, sender).then(respond, () => respond(false));
  return true;
});
chrome.permissions.onRemoved.addListener(async ({origins}) => {
  if (!origins?.length) return;
  const allowed = (await chrome.permissions.getAll()).origins;
  for (const script of await chrome.scripting.getRegisteredContentScripts()) {
    if (script.id.startsWith("field-") && !allowed.includes(script.matches[0])) await removeKey(script.id);
  }
});
