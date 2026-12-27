/* The AI's Web tab of one conversation: on the right when the person is there, out of sight in the Mac app when they are not.
 * A site cannot send native requests or name another tab. Every operation was approved on a card before it gets here. */
"use strict";

const chatWebAssist = (() => {
  const KEEP = 6;               // pages kept alive for conversations that are not on screen
  const LOAD_MS = 12000;        // tools/chat_screen.py waits 25 seconds for the whole operation
  const shownView = () => drawer.classList.contains("open") && !document.hidden && route() === "chat"
    && drawer.querySelector('.chp-view[data-chp="web"] .chat-web-native')?.closest("[data-wid]");
  const pending = new Map();
  let can = null;
  if (typeof WEB_NATIVE !== "undefined" && WEB_NATIVE) {
    DayShirubeHost.webAssistResult = ({ key, result }) => pending.get(key)?.(result);
  }

  /** One message to the app and its answer. null: no answer in time. */
  function ask(message, ms) {
    const key = crypto.randomUUID();
    return new Promise((resolve) => {
      const finish = (result) => { pending.delete(key); clearTimeout(timer); resolve(result || null); };
      const timer = setTimeout(() => finish(null), ms);
      pending.set(key, finish);
      try { window.webkit.messageHandlers.dsWeb.postMessage({ ...message, key }); } catch { finish(null); }
    });
  }

  /** An older app only works on the page that is on screen. */
  function background() {
    if (typeof WEB_NATIVE === "undefined" || !WEB_NATIVE) return Promise.resolve(false);
    can ||= ask({ op: "webAssistInfo" }, 1500).then((r) => { if (!r) can = null; return r?.background === true; });
    return can;
  }

  const originOf = (address) => { try { return new URL(address).origin; } catch { return ""; } };
  const keyOf = (run) => run?.sid || run?.msgs || chpOwner;

  /** The conversation's tab with this site: the one it has in front, else the latest the AI used. */
  function tabOf(run, origin) {
    const panel = chpPanelOf(keyOf(run), false);
    const tabs = (panel?.tabs || []).filter((t) => t.kind === "web" && WEBS.get(t.id)?.mode === "native" && originOf(WEBS.get(t.id).url) === origin);
    return tabs.find((t) => chpKey(t) === panel.cur) || tabs.sort((a, b) => (WEBS.get(b.id).ai || 0) - (WEBS.get(a.id).ai || 0))[0];
  }

  async function loaded(wid) {
    for (const end = Date.now() + LOAD_MS; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
      const W = WEBS.get(wid);
      if (!W) return false;
      if (W.loading === false) return true;
    }
    return false;
  }

  async function open(run, url, behind) {
    let wid;
    if (behind) {
      wid = "w" + ++webSeq;
      WEBS.set(wid, { hist: [url.href], i: 0, url: url.href, label: "", title: "", mode: "native", info: { native: true }, read: null, creation: null, seq: 1 });
      const panel = chpPanelOf(keyOf(run));
      chpNote({ kind: "web", id: wid, url: url.href, title: "" }, panel);
      panel.open = true;   // it is on the right when the person comes to the conversation
      WEBS.get(wid).ai = Date.now();
      webNativeBehind(wid, url.href);
    } else {
      const before = shownView();
      await chatOpenWeb(url, "");
      const view = shownView();
      if (!view || view === before || view.dataset.url !== url.href) return { error: "The Web tab did not open." };
      wid = view.dataset.wid;
      WEBS.get(wid).ai = Date.now();
    }
    const ready = await loaded(wid);
    if (!WEBS.has(wid)) return { error: "The Web tab was closed." };
    const now = originOf(WEBS.get(wid).url);
    return { screen: `Opened a Web tab for ${url.origin}. ${ready ? "The page has loaded" : "The page is still loading"}${now && now !== url.origin ? " and moved to " + now : ""}. Login is not verified. Use web-look.` };
  }

  /** Bring the AI's tab to the right, for the person who has just come to the conversation. */
  async function show(tab) {
    await chpOpen(tab);
    for (const end = Date.now() + 3000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
      if (shownView()?.dataset.wid === tab.id) { await new Promise((r) => setTimeout(r, 200)); return true; }
    }
    return false;
  }

  async function act(run, e, url, job) {
    const view = shownView(), front = view && CH.cur === (run?.sid ?? CH.cur) && originOf(view.dataset.url) === url.origin;
    const tab = front ? { kind: "web", id: view.dataset.wid } : tabOf(run, url.origin);
    const W = tab && WEBS.get(tab.id);
    if (!W || !job) return { error: "This conversation has no tab with the approved site. Use web-open first, or ask the person to open it on the right." };
    if (e.op === "web-review" && !front && !(await show(tab))) return { error: "Show the approved site in this chat's right Web panel first." };
    const behind = !front && e.op !== "web-review";
    if (behind && !(await background())) return { error: "Show the approved site in this chat's right Web panel first." };
    if (W.loading) await loaded(tab.id);
    const address = W.url;
    const current = () => WEBS.get(tab.id) === W && W.url === address && originOf(address) === url.origin
      && (behind || shownView()?.dataset.wid === tab.id);
    if (!current()) return { error: "The Web tab moved to another site. Ask the person to check it." };
    if (webIsLogin(new URL(address))) return { error: "Login requires the person. Do not read or fill this page." };
    W.ai = Date.now();
    const result = await ask({ op: "webAssist", id: tab.id, job, action: e.op, origin: url.origin,
      ref: e.target?.ref || 0, label: e.target?.text || "", value: e.value || "", background: behind }, 5000);
    if (!result) return { error: "No response from the Mac browser. Check the Mac app version." };
    return current() ? result : { error: "The Web tab changed. Ask the person to check it." };
  }

  async function run(e, chat, behind = false) {
    if (typeof WEB_NATIVE === "undefined" || !WEB_NATIVE) return { error: "Web assistance requires the DayShirube Mac app." };
    const url = new URL(e.url);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash)
      return { error: "Invalid HTTPS address." };
    if (e.op === "chrome-open") {
      if (!(await ask({op:"chromeBrowseInfo"}, 1500))?.browse) return {error:"Requires DayShirube Dev for Mac."};
      return (await ask({op:"chromeOpen", url:url.href}, 8000))?.opened
        ? {screen:"Handed the URL to Chrome. Page contents and connection status are unknown."}
        : {error:"Chrome launch unconfirmed. Do not retry automatically."};
    }
    if (e.op === "chrome-browse" || e.op === "chrome-guide") {
      if (!(await ask({op: "chromeBrowseInfo"}, 1500))?.browse)
        return {error: "Requires DayShirube Dev for Mac with the Browse extension."};
      return chatChromeBrowse(e, chat);
    }
    return e.op === "web-open" ? open(chat, url, behind) : act(chat, e, url, chat?.job);
  }

  /** Tabs the app must not drop although their conversation is not on screen. */
  function keep() {
    const open = new Set([CHP, ...chatPanels.values()].flatMap((p) => p.tabs.filter((t) => t.kind === "web").map((t) => t.id)));
    return [...WEBS].filter(([id, W]) => W.ai && open.has(id)).sort((a, b) => b[1].ai - a[1].ai).slice(0, KEEP).map(([id]) => id);
  }
  return Object.assign(run, { background, keep });
})();
