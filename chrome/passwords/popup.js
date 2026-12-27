"use strict";
// Contact the signed Dev process only. Do not pass the current URL to the health check.
(async () => {
  const line = document.getElementById("connection");
  const ja = chrome.i18n.getUILanguage().startsWith("ja");
  line.textContent = ja ? "Devとの接続を確認中…" : "Checking Dev…";
  const reply = await chrome.runtime.sendNativeMessage("com.dayshirube.dev.passwords", {mode:"ping"}).catch(() => null);
  const ok = reply?.status === "connected";
  line.dataset.state = ok ? "connected" : "offline";
  line.textContent = ok ? (ja ? "● Dev に接続済み" : "● Connected to Dev")
    : (ja ? "Dev との接続を確認できません" : "Dev connection unconfirmed");
})();
const statusLine = document.querySelector("p"), fill = document.querySelector("#fill"), save = document.querySelector("#save");
async function show() {
  const [tab] = await chrome.tabs.query({currentWindow: true, active: true});
  if (!tab?.url?.startsWith("https://")) { statusLine.textContent = words.unsupported; return; }
  document.querySelector("bdi").textContent = new URL(tab.url).origin;
  const title = () => chrome.action.getTitle({tabId:tab.id});
  const last = await title().catch(() => null);
  fill.textContent = words.open;
  save.textContent = words.save;
  fill.hidden = save.hidden = false;
  fill.onclick = () => begin("begin");
  save.onclick = () => begin("save");
  function render(message) {
    statusLine.textContent = message;
    fill.disabled = save.disabled = message === words.waiting || message === words.checking;
    for (const input of document.querySelectorAll('input[type="checkbox"]')) input.disabled = fill.disabled;
  }
  // Dev may answer after the initial reply, or while this popup is closed.
  // Read only this tab's existing toolbar status while confirmation is pending.
  async function follow() {
    const deadline = Date.now() + 92000;
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 350));
      const message = await title().catch(() => null);
      if (message !== words.waiting) {
        render(Object.values(words).includes(message) ? message : words.cancel);
        return;
      }
    }
    render(words.offline);
  }
  render(Object.values(words).includes(last) ? last : words.intro);
  if (last === words.waiting) void follow();
  if (chrome.action.openPopup && Number(navigator.userAgent.match(/Chrome\/(\d+)/)?.[1]) >= 127) {
    const toggle = document.querySelector("#inline");
    const suggest = document.querySelector("#suggest");
    const pattern = "https://" + new URL(tab.url).hostname + "/*";
    const access = {origins: [pattern]};
    const request = (action, enable) => chrome.runtime.sendMessage({action, enable, tab: tab.id, url: tab.url});
    function reflect(state) {
      toggle.checked = !!state?.enabled;
      suggest.checked = !!state?.suggest;
      suggest.closest("label").hidden = !toggle.checked;
    }
    toggle.nextElementSibling.textContent = words.inline;
    suggest.nextElementSibling.textContent = words.suggest;
    reflect(await request("fieldState").catch(() => false));
    if (suggest.checked && await chrome.tabs.sendMessage(tab.id, {action:"offering"}, {frameId:0}).catch(() => false) && !fill.disabled) {
      document.body.classList.add("offering");
      if (statusLine.textContent === words.intro) render(words.offer);
      fill.before(save);
    }
    toggle.closest("label").hidden = false;
    toggle.onchange = suggest.onchange = async ({target}) => {
      const enable = target.checked;
      toggle.disabled = suggest.disabled = true;
      try {
        if (target === toggle && enable && !await chrome.permissions.request(access)) { toggle.checked = false; return; }
        const action = target === suggest ? "suggest" : enable ? "fieldEnable" : "fieldDisable";
        if (!await request(action, enable)) throw Error("Field setting unavailable");
        reflect(await request("fieldState"));
        if (!suggest.checked && document.body.classList.contains("offering")) {
          document.body.classList.remove("offering");
          statusLine.textContent = words.intro;
          save.before(fill);
        }
      } catch {
        reflect(await request("fieldState").catch(() => false));
        statusLine.textContent = words.fieldError;
      } finally { toggle.disabled = suggest.disabled = false; }
    };
  }
  async function begin(action) {
    render(words.checking);
    if (document.body.classList.contains("offering")) {
      chrome.tabs.sendMessage(tab.id, {action:"dismissOffer"}, {frameId:0}).catch(() => {});
    }
    // A worker that fails to start cannot post a badge or a reply.
    let timer, state;
    try {
      state = await Promise.race([
        chrome.runtime.sendMessage({action, tab: tab.id, url: tab.url, expires: Date.now() + 8000}),
        new Promise(resolve => { timer = setTimeout(() => resolve("reload"), 10000); }),
      ]);
    } catch { state = "reload"; }
    finally { clearTimeout(timer); }
    render(words[state] || words.reload);
    if (state === "waiting") await follow();
  }
}
show();
