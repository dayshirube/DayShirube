// Optional companion to the key. Never inspect input contents or interrupt submission.
(() => {
  const key = globalThis.dsFieldKey;
  if (!key || key.prompt) return;
  const host = document.createElement("dayshirube-save");
  host.style.cssText = "all:initial!important;position:fixed!important;z-index:2147483647!important";
  const root = host.attachShadow({mode:"closed"});
  const style = document.createElement("style");
  style.textContent = `
    div {display:flex;align-items:center;background:white;border:1px solid #a8c3f6;
      border-radius:18px;box-shadow:0 2px 8px #14284a22;overflow:hidden}
    button {font:600 13px/30px system-ui;color:#174da5;background:#f1f6ff;cursor:pointer;
      border:0;padding:0 10px;white-space:nowrap}
    button + button {font-size:17px;font-weight:400;padding:0;width:30px;background:white;color:#526682}
    button:hover {background:#dbe9ff}
    button:focus-visible {outline:2px solid #245dcd;outline-offset:-3px}
    @media print {div {display:none}}
  `;
  const row = document.createElement("div");
  const offer = document.createElement("button"), close = document.createElement("button");
  offer.type = close.type = "button";
  close.textContent = "×";
  row.append(offer, close);
  root.append(style, row);
  const dismissed = new WeakSet();
  let candidate, watched;
  function watch(field) {
    if (field === watched) return;
    watched?.removeEventListener("input", input);
    watched?.removeEventListener("keydown", escape);
    watched = field?.matches("input[type=password]") ? field : null;
    watched?.addEventListener("input", input);
    watched?.addEventListener("keydown", escape);
  }
  function login(input) {
    if (!key.eligible(input)) return false;
    if (/new-password/i.test(input.autocomplete) ||
        /new.?pass|confirm|repeat|again|確認|再入力|新しい|パスワードの作成/i.test(
          [input.name, input.id, input.placeholder, input.getAttribute("aria-label"),
            ...Array.from(input.labels || [], l => l.textContent)].join(" "))) return false;
    const fields = Array.from(input.form ? input.form.elements : document.querySelectorAll("input"))
      .filter(e => e instanceof HTMLInputElement && e.form === input.form);
    if (fields.some(e => e !== input && e.type === "password")) return false;
    return input.autocomplete.includes("current-password") ||
      fields.some(e => e.type === "email" || e.autocomplete.includes("username") ||
        (e.type === "text" && /user|login|email|account/i.test(e.name + " " + e.id)));
  }
  function clear() {
    candidate = null;
    host.remove();
  }
  function input(event) {
    const field = event.target;
    if (!(field instanceof HTMLInputElement) || field.type !== "password") return;
    if (!event.isTrusted || !["insertText","insertFromPaste","insertCompositionText"].includes(event.inputType) ||
        field !== document.activeElement || dismissed.has(field) || !login(field)) {
      if (candidate === field) clear();
      return;
    }
    candidate = field;
    key.schedule();
  }
  function render(field, rect) {
    if (!candidate) return;
    if (candidate !== field || !login(field)) return clear();
    if (!offer.textContent) return;
    if (!host.isConnected) document.documentElement.append(host);
    const width = host.offsetWidth;
    const x = Math.min(rect.right, document.documentElement.clientWidth - 4) - width;
    // Stay above the field, away from the site's submit button.
    const y = rect.top - host.offsetHeight - 4;
    if (x < 4 || y < 4) return clear();
    host.style.setProperty("left", Math.round(x) + "px", "important");
    host.style.setProperty("top", Math.round(y) + "px", "important");
  }
  function dismiss(event) {
    if ((event && !event.isTrusted) || !candidate) return;
    dismissed.add(candidate);
    if (document.activeElement === host) candidate.focus({preventScroll:true});
    clear();
  }
  function escape(event) {
    if (candidate && event.key === "Escape") dismiss(event);
  }
  function reset(event) {
    if (candidate && event.target === candidate.form) clear();
  }
  row.addEventListener("mousedown", event => event.preventDefault());
  offer.addEventListener("click", event => {
    if (candidate && login(candidate)) key.open(event);
  });
  close.addEventListener("click", dismiss);
  row.addEventListener("keydown", escape);
  const events = {submit:reset, reset, pagehide:clear};
  function dispose() {
    watch(null);
    clear();
    for (const [name, fn] of Object.entries(events)) window.removeEventListener(name, fn, true);
    delete key.prompt;
  }
  const prompt = key.prompt = {render, host, dispose, dismiss, watch};
  watch(document.activeElement);
  for (const [name, fn] of Object.entries(events)) window.addEventListener(name, fn, true);
  chrome.runtime.sendMessage({action:"offerLabels"}).then(labels => {
    if (key.prompt !== prompt) return;
    offer.textContent = labels.offer;
    close.title = labels.dismiss;
    close.setAttribute("aria-label", labels.dismiss);
    key.schedule();
  }).catch(() => { if (key.prompt === prompt) dispose(); });
})();
