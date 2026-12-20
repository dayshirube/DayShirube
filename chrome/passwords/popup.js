"use strict";
const statusLine = document.querySelector("p"), button = document.querySelector("button");
async function show() {
  const [tab] = await chrome.tabs.query({currentWindow: true, active: true});
  if (!tab?.url?.startsWith("https://")) { statusLine.textContent = words.unsupported; return; }
  document.querySelector("bdi").textContent = new URL(tab.url).origin;
  const last = await chrome.action.getTitle({tabId: tab.id});
  statusLine.textContent = Object.values(words).includes(last) ? last : words.intro;
  button.textContent = words.open;
  button.hidden = false;
  button.onclick = async () => {
    button.hidden = true;
    const state = await chrome.runtime.sendMessage({action: "begin", tab: tab.id, url: tab.url}).catch(() => "offline");
    statusLine.textContent = words[state] || words.offline;
  };
}
show();
