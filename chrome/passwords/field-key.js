// This isolated-world control never reads form values or submits the form.
(() => {
  if (window !== top || location.protocol !== "https:" || globalThis.dsFieldKey) return;
  const id = "field-" + encodeURIComponent(location.hostname);
  const host = document.createElement("dayshirube-key");
  host.style.cssText = "all:initial!important;position:fixed!important;z-index:2147483647!important;width:30px!important;height:30px!important";
  const shadow = host.attachShadow({mode: "closed"});
  const style = document.createElement("style");
  style.textContent = `
    button {display:grid;place-items:center;width:30px;height:30px;padding:0;cursor:pointer;
      border:2px solid white;border-radius:10px;background:#245dcd;color:white;
      box-shadow:0 1px 5px #14284a42}
    button:hover {background:#1749ad}
    button:focus-visible {outline:2px solid #245dcd;outline-offset:2px}
    @media print {button {display:none}}
  `;
  const button = document.createElement("button");
  button.type = "button";
  button.title = "DayShirube Dev";
  button.setAttribute("aria-label", button.title);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "19");
  svg.setAttribute("height", "19");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", "M10.8 12.2 19 4M16 7l3 3M13 10l2 2M12 15a4 4 0 1 1-8 0 4 4 0 1 1 8 0");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "2.2");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("fill", "none");
  svg.append(path);
  button.append(svg);
  shadow.append(style, button);

  let field, frame;
  function eligible(input) {
    if (!(input instanceof HTMLInputElement) || input.type !== "password" ||
        input.matches(":disabled,[readonly]") || input.closest("[inert],[aria-hidden=true]") ||
        input.autocomplete.includes("one-time-code") || !input.checkVisibility({checkOpacity:true, checkVisibilityCSS:true})) return false;
    const form = input.form;
    return !form || ((!form.hasAttribute("method") || form.method !== "get") &&
      (!form.hasAttribute("action") || URL.parse(form.action)?.origin === location.origin));
  }
  function hide() {
    control.prompt?.render(null);
    host.remove();
  }
  function render() {
    frame = 0;
    if (!chrome.runtime?.id) return dispose();
    const current = document.activeElement;
    if (current !== host && current !== control.prompt?.host) field = current;
    if (!field?.isConnected || field.type !== "password") observer.disconnect();
    if (document.hidden || !eligible(field)) return hide();
    const r = field.getBoundingClientRect();
    const w = document.documentElement.clientWidth, h = innerHeight;
    const y = r.top + r.height / 2;
    if (r.width < 48 || r.height < 16 || y < 15 || y > h - 15 ||
        document.elementFromPoint(r.left + r.width / 2, y) !== field) return hide();
    // Prefer the outside edge so site-provided reveal buttons remain usable.
    const free = x => x >= 1 && x + 31 <= w &&
      !document.elementFromPoint(x + 15, y)?.closest("a,button,input,select,textarea,[role=button]");
    const right = r.right + 5, left = r.left - 35;
    const x = free(right) ? right : free(left) ? left : r.right - 35;
    if (x < 0 || x + 30 > w) return hide();
    host.style.setProperty("left", Math.round(x) + "px", "important");
    host.style.setProperty("top", Math.round(y - 15) + "px", "important");
    if (!host.isConnected) document.documentElement.append(host);
    control.prompt?.render(field, r);
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(render);
  }
  button.addEventListener("mousedown", event => event.preventDefault());
  function open(event) {
    event.stopPropagation();
    if (!event.isTrusted || !eligible(field) || ![field, host, control.prompt?.host].includes(document.activeElement)) return;
    field.focus({preventScroll:true});
    if (document.activeElement === field) chrome.runtime.sendMessage({action:"openKey"}).catch(dispose);
  }
  button.addEventListener("click", open);
  const events = ["focusin", "focusout", "resize", "scroll", "visibilitychange", "pageshow"];
  const observer = new MutationObserver(schedule);
  function monitor() {
    observer.disconnect();
    control.prompt?.watch(document.activeElement);
    if (document.activeElement?.matches("input[type=password]")) {
      observer.observe(document.documentElement, {subtree:true, childList:true, attributes:true,
        attributeFilter:["type","disabled","readonly","hidden","autocomplete","class","aria-hidden","inert","method","action"]});
    }
    schedule();
  }
  function remove(msg, sender, respond) {
    if (sender.id !== chrome.runtime.id) return;
    if (msg?.action === "offering") respond(!!control.prompt?.host.isConnected);
    if (msg?.action === "dismissOffer") control.prompt?.dismiss();
    if (msg?.action === "stopSuggest" && msg.id === id) control.prompt?.dispose();
    if (msg?.action === "removeKey" && msg.id === id) dispose();
  }
  function dispose() {
    control.prompt?.dispose();
    cancelAnimationFrame(frame);
    observer.disconnect();
    for (const name of events) window.removeEventListener(name, name.startsWith("focus") ? monitor : schedule, true);
    if (chrome.runtime?.id) chrome.runtime.onMessage.removeListener(remove);
    host.remove();
    delete globalThis.dsFieldKey;
  }
  const control = globalThis.dsFieldKey = {schedule, open, eligible};
  chrome.runtime.onMessage.addListener(remove);
  for (const name of events) window.addEventListener(name, name.startsWith("focus") ? monitor : schedule, true);
  monitor();
})();
