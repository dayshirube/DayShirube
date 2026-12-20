// Runs in the main frame's isolated world. The fill probe returns only form metadata.
function inspectForm(ticket, origin) {
  if (window !== top || location.protocol !== "https:" || location.origin !== origin || document.hidden) return null;
  const available = e => !e.matches(":disabled, [readonly]") && e.getClientRects().length > 0 &&
    getComputedStyle(e).visibility === "visible" && !e.closest("[inert], [aria-hidden=true]");
  const hints = e => [e.name, e.id, e.placeholder, e.getAttribute("aria-label"), ...[...e.labels || []].map(l => l.textContent)].join(" ");
  const current = e => e.autocomplete.includes("current-password") || /current|old.?pass|現在|古い/i.test(hints(e));
  const fresh = e => e.autocomplete.includes("new-password") || /new.?pass|新しい|パスワードの作成/i.test(hints(e));
  const repeat = e => /confirm|repeat|again|確認|再入力/i.test(hints(e));
  const identify = () => {
    const fields = [...document.querySelectorAll('input[type=password]')].filter(available);
    const first = fields[0];
    if (!first || fields.length > 3 || fields.some(e => e.form !== first.form)) return null;
    if (first.form && (first.form.method === "get" && first.form.hasAttribute("method") ||
        first.form.hasAttribute("action") && new URL(first.form.action).origin !== origin)) return null;
    const skip = fields.length > 1 && current(first);
    const next = skip ? fields.slice(1) : fields;
    if (next.some(e => e.value) || repeat(next[0])) return null;
    const create = !next.some(current) && (next.length === 1 ? fresh(next[0]) :
      next.length === 2 && (repeat(next[1]) || next.every(fresh)));
    if (!create && (fields.length !== 1 || fresh(first))) return null;
    const ids = create ? [] : [...(first.form || document).querySelectorAll('input')].filter(e =>
      available(e) && ["text", "email", "tel"].includes(e.type) &&
      (e.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      (e.type === "email" || e.autocomplete.includes("username") || /user|mail|login|identifier/i.test(e.name + " " + e.id)));
    const max = Math.min(128, ...next.map(e => e.maxLength < 0 ? 128 : e.maxLength));
    const min = Math.max(12, ...next.map(e => e.minLength));
    if (create && min > max) return null;
    return {next, form: first.form, id: ids.length === 1 ? ids[0] : null,
      info: {origin, mode: create ? "create" : "login", count: next.length, length: create ? Math.min(max, Math.max(20, min)) : 0}};
  };
  const target = identify();
  if (!target) return null;
  const href = location.href, until = performance.now() + 90000;
  const clear = () => {
    if (globalThis.dsFill?.ticket === ticket) delete globalThis.dsFill;
    removeEventListener("pagehide", clear);
    clearTimeout(timer);
  };
  const timer = setTimeout(clear, 90000);
  addEventListener("pagehide", clear, {once: true});
  globalThis.dsFill = {ticket, apply(reply) {
    clear();
    if (!reply || !reply.pw || location.href !== href || performance.now() > until) return false;
    const now = identify();
    if (!now || target.form !== now.form || target.id !== now.id || now.info.mode !== target.info.mode ||
        now.info.count !== target.info.count || now.next.some((e, i) => e !== target.next[i] ||
          e.maxLength >= 0 && e.maxLength < reply.pw.length)) return false;
    if (now.id?.value && reply.user && now.id.value !== reply.user) return false;
    const entries = now.next.map(e => [e, reply.pw]);
    if (now.id && !now.id.value && reply.user) entries.unshift([now.id, reply.user]);
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    for (const [e, value] of entries) set.call(e, value);
    for (const [e] of entries) {
      e.dispatchEvent(new Event("input", {bubbles: true}));
      e.dispatchEvent(new Event("change", {bubbles: true}));
    }
    if (!entries.every(([e, value]) => e.isConnected && e.value === value)) return false;
    if (reply.rotation && now.info.mode === "create") {
      // Bridge the short native round trip without copying the generated value.
      const record = globalThis.dsChangeFields = {ticket, form:now.form, fields:now.next};
      const forget = () => {
        if (globalThis.dsChangeFields === record) delete globalThis.dsChangeFields;
        for (const field of record.fields) field.removeEventListener("input", forget);
      };
      for (const field of record.fields) field.addEventListener("input", forget);
      setTimeout(forget, 5000);
    }
    return true;
  }};
  return target.info;
}

function completeForm(ticket, reply) {
  return globalThis.dsFill?.ticket === ticket && globalThis.dsFill.apply(reply);
}

// The popup's explicit save action targets only the focused field. Keep the
// reference in the isolated world until Dev authorizes this single transfer.
function selectPasswordField(ticket, origin) {
  const field = document.activeElement;
  const href = location.href, form = field?.form;
  const valid = () => window === top && !document.hidden && location.protocol === "https:" &&
    location.origin === origin && location.href === href && field === document.activeElement &&
    field instanceof HTMLInputElement && field.type === "password" && field.form === form &&
    !field.matches(":disabled, [readonly]") && !field.closest("[inert], [aria-hidden=true]") &&
    !field.autocomplete.includes("one-time-code") && field.getClientRects().length > 0 &&
    getComputedStyle(field).visibility === "visible" &&
    (!form || ((!form.hasAttribute("method") || form.method !== "get") &&
      (!form.hasAttribute("action") || new URL(form.action).origin === origin)));
  if (!valid()) return null;
  const deadline = performance.now() + 90000;
  const clear = () => {
    if (globalThis.dsSelected?.ticket === ticket) delete globalThis.dsSelected;
    field.removeEventListener("input", clear);
    removeEventListener("pagehide", clear);
    clearTimeout(timer);
  };
  const timer = setTimeout(clear, 90000);
  field.addEventListener("input", clear, {once: true});
  addEventListener("pagehide", clear, {once: true});
  globalThis.dsSelected = {ticket, take(approved) {
    clear();
    if (!approved || performance.now() >= deadline || !valid()) return null;
    const value = field.value;
    return value && new TextEncoder().encode(value).length <= 4096 ? value : null;
  }};
  return {origin, mode: "requestSave"};
}

function releasePasswordField(ticket, approved) {
  return globalThis.dsSelected?.ticket === ticket ? globalThis.dsSelected.take(approved) : null;
}
