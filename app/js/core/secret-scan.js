/* Notice secrets before a chat message is sent (PC and phone).
 * The patterns come from tools/secrets_vault.py (secret-patterns.js). The server hides what they match anyway;
 * this gives the person the choice, and also points out long random strings, which the server leaves alone. */
"use strict";

const SEC_ASCII_NAME = "[A-Za-z0-9](?:[.\\-]?[A-Za-z0-9]){0,59}";
const SEC_NAME_CHAR = "[A-Za-z0-9ぁ-ゖ゙-ゟァ-ヺー-ヿ々〇㐀-鿿豈-﫿０-９Ａ-Ｚａ-ｚ𠀀-𲎯]";
const SEC_NAME = `${SEC_NAME_CHAR}(?:[.\\-]?${SEC_NAME_CHAR}){0,59}`;
const SEC_REF = () => new RegExp(`🔒(?:『(${SEC_NAME})』|(${SEC_ASCII_NAME})(?![A-Za-z0-9]|[.-][A-Za-z0-9]))`, "gu");
const secMask = (len) => "●".repeat(Math.min(Math.max(len || 8, 6), 16));

// The first letters tell which value it is; never more than a quarter of it
const secPeek = (value) => { const n = Math.min(4, Math.floor(value.length / 4)); return value.slice(0, n) + secMask(value.length - n); };

// Card numbers have a check digit; test numbers such as 4242 4242 4242 4242 are not secrets (_card in secrets_vault.py)
function secretIsCard(value) {
  const digits = [...value.replace(/\D/g, "")].map(Number);
  const sum = digits.reverse().reduce((n, d, i) => n + (i % 2 ? d * 2 - (d > 4 ? 9 : 0) : d), 0);
  return sum % 10 === 0 && new Set(digits).size > 3;
}
// The same result as find_raw on the server: [{ kind, start, end, value }]
function secretScan(text) {
  const taken = [...text.matchAll(SEC_REF())].map((m) => [m.index, m.index + m[0].length]), hits = [];
  const free = (a, b) => !taken.some(([x, y]) => a < y && x < b);
  for (const [kind, rx] of SECRET_PATTERNS) {
    for (const m of text.matchAll(rx)) {
      const v = m.groups.v, a = m.index + m[0].lastIndexOf(v), b = a + v.length;
      if (!free(a, b) || (kind === "card-number" && !secretIsCard(v))) continue;
      taken.push([a, b]); hits.push({ kind, start: a, end: b, value: v });
    }
  }
  return hits.sort((x, y) => x.start - y.start);
}
// Long random strings outside links and paths. Hashes and IDs in one case, and names in camelCase, are left out.
function secretMaybe(text, hits = []) {
  const links = [...text.matchAll(/[a-z][a-z0-9+.-]{1,20}:\/\/\S+/gi)].map((m) => [m.index, m.index + m[0].length]);
  const skip = [...links, ...hits.map((h) => [h.start, h.end])], found = [];
  for (const m of text.matchAll(/(?<![\w/.+=@-])[A-Za-z0-9_+=-]{24,}(?![\w/.@])/g)) {
    const value = m[0], a = m.index, b = a + value.length;
    if (skip.some(([x, y]) => a < y && x < b) || !/[a-z]/.test(value) || !/[A-Z]/.test(value) || (value.match(/\d/g) || []).length < 3) continue;
    const kinds = [...value].map((c) => (/\d/.test(c) ? 0 : /[a-z]/.test(c) ? 1 : 2));
    if (kinds.filter((k, i) => i && k !== kinds[i - 1]).length < value.length * 0.4) continue;
    found.push({ kind: "maybe-key", maybe: true, start: a, end: b, value });
  }
  return found;
}
const secretReplace = (text, hits, to) => {
  let out = "", pos = 0;
  for (const h of hits) { out += text.slice(pos, h.start) + to(h); pos = h.end; }
  return out + text.slice(pos);
};

let secretAsking = false;
/** What to send instead of `text`, or null to stay in the box. Resolves at once when nothing looks like a secret.
 *  vault(text, hits): moves the values to the vault and returns the text with 🔒names (PC only). */
async function secretBeforeSend(text, { mobile = false, vault = null } = {}) {
  if (secretAsking) return null;
  const sure = secretScan(text), hits = [...sure, ...secretMaybe(text, sure)].sort((x, y) => x.start - y.start);
  if (!hits.length) return text;
  secretAsking = true;
  try {
    const locked = hits.some((h) => SECRET_NEVER_SENT.includes(h.kind));   // these are hidden whatever the answer is
    const btn = (value, label, cls = "") => `<button value="${value}" class="${mobile ? "m-btn" : "btn"} ${cls}">${esc(label)}</button>`;
    const quiet = mobile ? "ghost" : "";
    const dlg = document.createElement("dialog"); dlg.className = `ask secret-ask${mobile ? " mobile" : ""}`;
    dlg.setAttribute("aria-labelledby", "secret-ask-title");
    dlg.innerHTML = `<form method="dialog"><h3 id="secret-ask-title">${esc(tr("秘密の値かもしれない文字があります"))}</h3>
      <ul>${hits.map((h) => `<li><code>${esc(secPeek(h.value))}</code>${h.maybe ? `<span>${esc(tr("長いランダムな文字列"))}</span>` : ""}</li>`).join("")}</ul>
      <p class="ask-hint">${esc(tr(locked ? "決済や AI の鍵・秘密鍵は、そのままでは送れません。" : "AI に渡す前に選んでください。"))}</p>
      <div class="ask-actions">${btn("cancel", tr("戻る"), quiet)}${locked ? "" : btn("as-is", tr("そのまま送る"), quiet)}
        ${vault ? btn("vault", tr("保管庫に入れて送る"), quiet) : ""}${btn("hide", tr("伏せて送る"), "primary")}</div></form>`;
    document.body.appendChild(dlg);
    const answer = await new Promise((resolve) => {
      dlg.addEventListener("close", () => resolve(dlg.returnValue), { once: true });
      dlg.showModal(); dlg.querySelector('[value="hide"]').focus();
    });
    dlg.remove();
    if (answer === "hide") return secretReplace(text, hits, () => "[REDACTED]");
    if (answer === "vault") return await vault(text, hits);
    if (answer !== "as-is") return null;
    // The server hides known shapes unless it is told about this answer first
    if (sure.length) await api("/api/chat", { action: "allow-secrets", text });
    return text;
  } catch (e) {
    if (!e.cancel) toast(tr("送れませんでした: {error}", { error: e.message }), mobile ? { err: true } : "err");
    return null;
  } finally { secretAsking = false; }
}
