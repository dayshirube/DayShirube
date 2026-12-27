// Isolated world, current document only. No page events are synthesized.
// The popup reports only that the first marker appeared. Further steps stay local.
function showChromeGuide(origin, labels, deadline) {
  if (window !== top || location.origin !== origin || document.hidden || Date.now() >= deadline ||
      !Array.isArray(labels) || !labels.length || labels.length > 4 ||
      labels.some(s => typeof s !== "string" || !s.trim() || s.length > 70)) return false;
  globalThis.dsGuideClose?.();
  const start = location.href;
  const host = document.createElement("div");
  host.setAttribute("data-dayshirube-guide", "");
  host.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important;display:block!important";
  const shadow = host.attachShadow({mode:"closed"});
  const make = (parent, tag, text) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  };
  const ring = make(shadow,"div");
  ring.style.cssText = "position:fixed;box-sizing:border-box;border:3px solid #00867e;border-radius:9px;box-shadow:0 0 0 2px white,0 0 0 9999px #07192444";
  const panel = make(shadow,"section");
  panel.setAttribute("role","region");
  panel.setAttribute("aria-label","DayShirube");
  panel.style.cssText = "position:fixed;box-sizing:border-box;pointer-events:auto;max-width:min(320px,100vw - 16px);width:320px;max-height:calc(100vh - 16px);overflow:auto;overflow-wrap:anywhere;padding:14px;background:white;color:#112f39;font:600 15px/1.5 system-ui,sans-serif;border-top:4px solid #08786f;border-radius:12px;box-shadow:0 6px 28px #142c3940";
  const title = make(panel,"div");
  title.style.cssText = "font:600 12px/1.6 system-ui;color:#306760;margin-bottom:5px";
  const words = make(panel,"div");
  words.setAttribute("aria-live","polite");
  const controls = make(panel,"div");
  controls.style.cssText = "display:flex;gap:7px;flex-wrap:wrap;justify-content:flex-end;margin-top:11px";
  const en = !chrome.i18n.getUILanguage().startsWith("ja");
  const button = (label, fn) => {
    const b = make(controls,"button",label);
    b.type = "button";
    b.style.cssText = "font:500 14px system-ui;border:1px solid #b1cbc8;background:white;color:#193740;border-radius:8px;padding:7px 12px;cursor:pointer";
    b.onclick = e => { if (e.isTrusted) fn(); };
    return b;
  };
  let index, target, href, timer;
  const events = new AbortController();
  function close() {
    events.abort();
    clearInterval(timer);
    host.remove();
    if (globalThis.dsGuideClose === close) delete globalThis.dsGuideClose;
  }
  const back = button(en ? "Back" : "戻る", () => select(index-1));
  button(en ? "Close" : "閉じる", close);
  const next = button("", () => index+1 < labels.length ? select(index+1) : close());
  next.style.background = "#08786f";
  next.style.color = "#fff";
  function find(i) {
    if (document.hidden || location.href !== start || Date.now() >= deadline || !host.isConnected) return null;
    const text = labels[i];
    try {
      const result = readingStep(origin,{kind:"guide",text},null,false,deadline);
      return result && result.target ? result : null;
    } catch { return null; }
  }
  function place() {
    const r = target.getBoundingClientRect(), w = innerWidth, h = innerHeight;
    const x = Math.max(0,r.left), y = Math.max(0,r.top), right = Math.min(w,r.right), bottom = Math.min(h,r.bottom);
    if (right <= x || bottom <= y) return close();
    const px = n => Math.round(n)+"px";
    Object.assign(ring.style,{left:px(x-4),top:px(y-4),width:px(right-x+8),height:px(bottom-y+8)});
    const ph = panel.offsetHeight, pw = panel.offsetWidth;
    const below = bottom+12, above = y-ph-12;
    const top = below+ph <= h-8 ? below : above >= 8 ? above : Math.max(8,h-ph-8);
    Object.assign(panel.style,{left:px(Math.max(8,Math.min(w-pw-8,x))),top:px(top)});
  }
  function select(i) {
    const hit = find(i);
    if (!hit) { close(); return false; }
    index = i; target = hit.target; href = hit.href;
    title.textContent = "DayShirube　·　"+(i+1)+" / "+labels.length;
    words.textContent = hit.search ? (en ? "Type your search in the highlighted box." : "囲まれた検索欄にキーワードを入力します。")
      : en ? "Select “"+labels[i]+"” on the page." : "ページの「"+labels[i]+"」を押します。";
    back.hidden = i === 0;
    next.textContent = i+1 === labels.length ? (en ? "Done" : "完了") : (en ? "Next" : "次へ");
    target.scrollIntoView({behavior:"instant",block:"center",inline:"nearest"});
    place();
    return host.isConnected;
  }
  document.documentElement.append(host);
  globalThis.dsGuideClose = close;
  if (!select(0)) return false;
  for (const name of ["pagehide","hashchange","popstate","visibilitychange"])
    window.addEventListener(name,close,{capture:true,signal:events.signal});
  window.addEventListener("keydown",e=>{if(e.key==="Escape")close();},{capture:true,signal:events.signal});
  for (const name of ["scroll","resize"]) window.addEventListener(name,place,{capture:true,passive:true,signal:events.signal});
  timer = setInterval(()=>{
    const current = find(index);
    if (!current || current.target !== target || current.href !== href) return close();
    place();
  },250);
  return true;
}
