// Browser sessions contain navigation metadata only. Opening the pack never reloads a saved URL.
function browserTabs({key,root,tabs,current,activate,add,refresh}) {
  const closed = [];
  const sessionKey = key + ":session";
  let drag = "", remember = localStorage.getItem(sessionKey+":off") !== "1";
  function safe(href) {
    const u = chatWebUrl(href);
    return u && u.origin !== location.origin && !webIsLogin(u) && !u.hash &&
      ![...u.searchParams.keys()].some(k=>/token|code|password|secret|signature|session|credential|auth|key|^sig$/i.test(k));
  }
  function snapshot(w) {
    if (!safe(w.url) || w.info?.login) return null;
    const reader=w.slot?.querySelector(".chp-reader");
    const scroll=reader?.clientHeight ? reader.scrollTop : w.scroll || 0;
    return {url:w.url, title:w.title || "", scroll, read:w.mode==="read" || !!w.restoreRead};
  }
  function save() {
    if (!remember) return;
    try {
      const saved = [...tabs.values()].map(snapshot).filter(Boolean).slice(-50);
      localStorage.setItem(sessionKey,JSON.stringify(saved));
    } catch { /* Browsing works even with storage disabled. */ }
  }
  function restore() {
    if (!remember) return;
    let items;
    try { items = JSON.parse(localStorage.getItem(sessionKey)); } catch { return; }
    if (!Array.isArray(items)) return;
    for (const item of items.slice(-50)) {
      if (typeof item?.url === "string" && safe(item.url)) add(null,item);
    }
  }
  function wake() {
    const w = tabs.get(current());
    if (!w?.lazy) return;
    w.lazy = false;
    webGo(chatWebUrl(w.url),{wid:current(),mode:w.restoreRead?"read":null});
    delete w.restoreRead;
  }
  function close(id) {
    const w = tabs.get(id);
    if (!w) return;
    const keys=[...tabs.keys()], at=keys.indexOf(id), item=snapshot(w);
    if (item) {
      closed.push({...item,at});
      if (closed.length>15) closed.shift();
    }
    w.slot?.remove();
    tabs.delete(id); WEBS.delete(id);
    if (!tabs.size) return add();
    if (id===current()) activate(keys[at+1] || keys[at-1]);
    refresh();
  }
  function move(id, to) {
    const items=[...tabs], i=items.findIndex(([k])=>k===id);
    if (i<0 || to<0 || to>=items.length || i===to) return;
    items.splice(to,0,...items.splice(i,1));
    tabs.clear();
    for (const [k,w] of items) tabs.set(k,w);
    refresh();
  }
  function reopen() {
    const item=closed.pop();
    if (!item) return toast(tr("復元できるタブはありません"));
    add(null,item);
    move(current(),Math.min(item.at,tabs.size-1));
    refresh();
  }
  function shortcut(key) {
    const r=root();
    if (!r || drawer.classList.contains("open") || document.querySelector("dialog[open],.ds-modal:not([hidden])")) return false;
    const ids=[...tabs.keys()], index=ids.indexOf(current());
    const click=sel=>r.querySelector(".wb-page "+sel)?.click();
    switch(key) {
      case "t": add(); break;
      case "w": close(current()); break;
      case "shift+t": reopen(); break;
      case "l": {
        if (r.querySelector(".wb-page .chat-web-native")) window.DayShirubeHost.webFocusAddr();
        else { const q=r.querySelector(".wb-page [data-web-addr] input,.wb-query"); q?.focus(); q?.select(); }
        break;
      }
      case "d": if (!webLibMarked(tabs.get(current()).url)) click("[data-web-star]"); else toast(tr("すでにブックマークにあります")); break;
      case "r": click("[data-web-reload]"); break;
      case "[": click("[data-web-back]"); break;
      case "]": click("[data-web-fwd]"); break;
      case "shift+b": r.querySelector("[data-wb=bar]")?.click(); break;
      case "tab": case "shift+tab":
        activate(ids[(index+(key==="tab"?1:-1)+ids.length)%ids.length]); refresh(); break;
      default: {
        if (!/^[1-9]$/.test(key)) return false;
        const id = key==="9" ? ids.at(-1) : ids[Number(key)-1];
        if (id) { activate(id); refresh(); }
      }
    }
    return true;
  }
  if (window.DayShirubeHost) window.DayShirubeHost.browserKey = shortcut;
  window.addEventListener("keydown",e=>{
    if (e.defaultPrevented || e.isComposing || e.altKey || !(e.metaKey || e.ctrlKey)) return;
    if (e.key==="Tab" && !e.ctrlKey) return;
    if (shortcut((e.shiftKey?"shift+":"")+e.key.toLowerCase())) { e.preventDefault(); e.stopPropagation(); }
  },true);
  const target=e=>e.target.closest?.(".wb-tab");
  document.addEventListener("dragstart",e=>{
    const el=target(e); if (!el) return;
    drag=el.dataset.id;
    e.dataTransfer.setData("text/plain",drag);
    e.dataTransfer.effectAllowed="move";
  });
  document.addEventListener("dragover",e=>{
    const el=target(e); if (!drag || !el) return;
    e.preventDefault(); el.classList.add("wb-drop");
  });
  document.addEventListener("dragleave",e=>target(e)?.classList.remove("wb-drop"));
  document.addEventListener("drop",e=>{
    const el=target(e); if (!drag || !el) return;
    e.preventDefault(); el.classList.remove("wb-drop");
    move(drag,[...tabs.keys()].indexOf(el.dataset.id)); drag="";
  });
  document.addEventListener("dragend",()=>{ drag=""; root()?.querySelectorAll(".wb-drop").forEach(x=>x.classList.remove("wb-drop")); });
  window.addEventListener("pagehide",save);
  return {restore,save,wake,close,reopen,canReopen:()=>closed.length>0,
    remember:()=>remember,
    toggle() {
      remember=!remember;
      localStorage.setItem(sessionKey+":off",remember?"0":"1");
      if (!remember) localStorage.removeItem(sessionKey);
      refresh();
    }
  };
}
