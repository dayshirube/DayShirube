/* The model, effort, speed and permission picked for each conversation, shared by the PC and phone chats.
 * Two copies exist: this browser's (picks not sent yet, and the permission) and the server's (`choice` in the
 * session list: what the last message was sent with). The newer one wins, so a pick survives another window,
 * another device and a conversation that got its ID after its pane had moved on. The permission never leaves the browser. */
"use strict";

const chatChoices = (() => {
  const KEY = "focus-chat-sess-set", LIMIT = 300;
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { return {}; } };
  const fields = (v) => ({ model: v?.model || "", effort: v?.effort || "", speed: v?.speed || "", mode: v?.mode || "" });
  const same = (a, b) => { const x = fields(a), y = fields(b); return Object.keys(x).every((k) => x[k] === y[k]); };
  const newer = (a, b) => (a && (a.at || 0) >= (b?.at || 0) ? a : b);
  const known = read();   // at: when it was picked. 0 = only a guess (never written); missing = saved before times were kept

  function get(sid, session, guess) {
    let saved = newer(known[sid], read()[sid]);
    if (saved?.at === 0) saved = null;
    const sent = session?.choice;
    if (sent && sent.agent === (session.agent || "claude") && (sent.at || 0) > (saved?.at || 0)) {
      known[sid] = { ...fields(sent), mode: saved?.mode || known[sid]?.mode || "", at: sent.at };
    } else known[sid] = saved || { ...fields(guess), at: 0 };
    return fields(known[sid]);
  }
  // Remember what a pane shows. Nothing is written unless it differs from what this window last knew.
  function keep(sid, values) {
    if (!sid) return;
    const next = { mode: known[sid]?.mode, ...values };
    if (known[sid] && same(known[sid], next)) return;
    known[sid] = { ...fields(next), at: Date.now() };
    const all = read();   // another window may have written since
    all[sid] = known[sid];
    const ids = Object.keys(all);
    if (ids.length > LIMIT) ids.sort((a, b) => (all[a].at || 0) - (all[b].at || 0)).slice(0, ids.length - LIMIT).forEach((id) => delete all[id]);
    try { localStorage.setItem(KEY, JSON.stringify(all)); } catch {}
  }
  // A pane restored from the previous visit: not a new pick, so anything with a time beats it
  const seed = (sid, values) => { if (sid && !known[sid]) known[sid] = { ...fields(values), at: 0 }; return fields(known[sid]); };
  return { get, keep, seed };
})();
