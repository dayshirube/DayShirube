/* The card for a token in the chat: the AI writes a ```secret block (JSON, docs/chat-content.md "secret") with the name, the note,
 * the last day and, if a program needs it, the .env file; the person only pastes the value.
 * The value goes from the field to the vault (/api/secrets). It is never part of a message, so no AI and no chat log gets it. */
"use strict";

const chatSecret = (() => {
  const KEYS = { name: 60, title: 80, note: 200, expires: 10, url: 500 };
  // What the person typed, by card. A reply is drawn again when the chat changes, and a half-filled card must stay. In memory only.
  const drafts = new Map();

  function parse(text) {
    let raw; try { raw = JSON.parse(text); } catch { return null; }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const spec = {};
    for (const [key, max] of Object.entries(KEYS)) spec[key] = typeof raw[key] === "string" ? raw[key].trim().slice(0, max) : "";
    spec.name = spec.name.replace(/^🔒/, "").replace(/[\s_]+/g, "-");
    if (!secNameOk(spec.name)) return null;
    if (!/^\d{4}-\d\d-\d\d$/.test(spec.expires)) spec.expires = "";
    if (!/^https:\/\/[^\s"'<>]+$/.test(spec.url)) spec.url = "";
    if (typeof raw.env?.file === "string" && typeof raw.env?.key === "string") spec.env = { file: raw.env.file.slice(0, 500), key: raw.env.key.slice(0, 100) };
    return spec;
  }

  /** Called from chatReplyHtml. The element draws itself when it enters the page (connectedCallback). */
  function dom(root, complete) {
    for (const code of root.querySelectorAll("pre > code.language-secret")) {
      const spec = parse(code.textContent);
      if (!spec) continue;
      const box = document.createElement("chat-secret");
      box.dataset.spec = JSON.stringify(spec);
      if (!complete) box.dataset.wait = "";
      code.parentElement.replaceWith(box);
    }
  }

  // By conversation: the same card in a later chat asks for a new value
  const doneKey = (box) => chatDelegateId(CH.panes[box.closest(".chat-main[data-pane]")?.dataset.pane]?.cur || "", "secret", box.dataset.spec);
  const where = (env) => `<code title="${esc(env.file)}">${esc(env.file.split("/").slice(-2).join("/"))}</code>`;

  function draw(box) {
    let spec; try { spec = JSON.parse(box.dataset.spec); } catch { return; }
    const key = box.dataset.spec, off = "wait" in box.dataset || !SERVED ? " disabled" : "", done = chatTools.stored("secrets", doneKey(box));
    const head = (sub, state = "") => `<div class="chat-secret-h"><span class="chat-secret-icon${state}" aria-hidden="true">${state ? I.check : I.lock}</span>
      <div><b>${esc(spec.title || tr("トークンを保管庫に入れる"))}</b><small>${sub}</small></div>
      ${spec.url && !state ? `<a class="btn sm" href="${esc(spec.url)}" target="_blank" rel="noopener noreferrer">${tr("発行ページを開く")}</a>` : ""}</div>`;
    if (done && !drafts.has(key)) {
      box.innerHTML = head(`🔒${esc(done.name)}${done.env ? ` → ${where(done.env)} ${esc(done.env.key)}` : ""}`, " done")
        + `<div class="chat-secret-foot"><span class="chat-secret-note">${tr("保存しました。AI には名前だけが伝わります。")}</span><button type="button" class="btn sm" data-cs-again>${tr("入れ直す")}</button></div>`;
      box.querySelector("[data-cs-again]").onclick = () => { drafts.set(key, {}); draw(box); box.querySelector("[name=value]").focus(); };
      return;
    }
    const d = drafts.get(key) || {}, v = (name) => esc(d[name] ?? spec[name]);
    const field = (multi) => multi ? `<textarea name="value" rows="4" class="sec-hidden" data-private` : `<input type="password" name="value"`;
    box.innerHTML = `<form autocomplete="off">${head(tr("値は保管庫に直接入り、AI には渡りません"))}
      <div class="chat-secret-value">${field(d.multi)} autocomplete="off" spellcheck="false" aria-label="${tr("トークンの値")}" placeholder="${tr("ここにトークンを貼り付け")}"${off}>${d.multi ? "</textarea>" : ""}
        <button type="button" class="btn sm" data-cs-peek${off}>${tr("表示")}</button></div>
      <div class="chat-secret-more">
        <label>${tr("名前")}<input name="name" value="${v("name")}" spellcheck="false"${off}></label>
        <label>${tr("有効期限（任意）")}<input type="date" name="expires" value="${v("expires")}"${off}></label>
        <label class="wide">${tr("補足（任意）")}<input name="note" maxlength="200" value="${v("note")}"${off}></label></div>
      ${spec.env ? `<label class="ds-check chat-secret-env"><input type="checkbox" name="env" ${d.env === false ? "" : "checked"}${off}><span>${tr("{file} の {key} にも書き込む", { file: where(spec.env), key: `<code>${esc(spec.env.key)}</code>` })}</span></label>` : ""}
      <p class="sec-err" role="alert" hidden></p>
      <div class="chat-secret-foot"><button type="button" class="btn sm" data-cs-kept hidden>${tr("保管済みの値を使う")}</button>
        <button type="submit" class="btn primary sm"${off}>${I.lock}${tr("保存して続ける")}</button></div></form>`;
    const form = box.querySelector("form"), f = form.elements;
    f.value.value = d.value || "";
    const keep = () => drafts.set(key, { value: f.value.value, name: f.name.value, expires: f.expires.value, note: f.note.value, env: f.env?.checked, multi: f.value.tagName === "TEXTAREA" });
    form.addEventListener("input", keep);
    form.addEventListener("change", keep);
    // A private key has several lines, which a password field would join
    f.value.addEventListener("paste", (e) => {
      const text = (e.clipboardData?.getData("text/plain") || "").trim();
      if (!text) return;
      e.preventDefault();
      const { value: old, selectionStart: a, selectionEnd: b } = f.value, value = old.slice(0, a) + text + old.slice(b), multi = value.includes("\n");
      // blur first: the change event of the old field would write its value over the new one
      if (multi !== (f.value.tagName === "TEXTAREA")) { f.value.blur(); keep(); drafts.set(key, { ...drafts.get(key), value, multi }); draw(box); box.querySelector("[name=value]").focus(); return; }
      f.value.setRangeText(text, a, b, "end");
      keep();
    });
    box.querySelector("[data-cs-peek]").onclick = (e) => {
      const input = f.value, hide = input.tagName === "TEXTAREA" ? input.classList.toggle("sec-hidden") : input.type === "text";
      if (input.tagName !== "TEXTAREA") { input.type = hide ? "password" : "text"; input.toggleAttribute("data-private", !hide); }
      e.target.textContent = hide ? tr("表示") : tr("隠す");
    };
    form.addEventListener("submit", (e) => { e.preventDefault(); save(box, spec, false); });
    const kept = box.querySelector("[data-cs-kept]");
    kept.onclick = () => save(box, spec, true);
    // A token that is already in the vault can go to the file without being pasted again
    const showKept = () => { const s = secFind(cleanName(f.name.value)); kept.hidden = !s || !spec.env || !f.env.checked || !!off; };
    form.addEventListener("input", showKept);
    if (SERVED && !off) loadSecrets().then(() => { if (form.isConnected) showKept(); });
  }
  const cleanName = (text) => text.trim().replace(/^🔒/, "").replace(/[\s_]+/g, "-");

  async function save(box, spec, kept) {
    const form = box.querySelector("form"), f = form.elements, err = form.querySelector(".sec-err");
    const fail = (text, el) => { err.textContent = text; err.hidden = false; el?.focus(); };
    if (form.inert) return;
    err.hidden = true;
    const name = cleanName(f.name.value), env = spec.env && f.env.checked ? spec.env : null, value = f.value.value.trim();
    if (!secNameOk(name)) return fail(tr("名前には日本語・英数字を使えます。区切りにはハイフンかピリオドを使い、60文字以内で入力してください。"), f.name);
    if (!kept && !value) return fail(tr("トークンを貼り付けてください"), f.value);
    form.inert = true;
    try {
      await loadSecrets(true);
      if (!kept && secFind(name) && !await askOk(tr("「{0}」はもうあります。値を上書きしますか？", { 0: name }))) return;
      const body = kept ? { action: "env", name } : { action: "set", name, value, note: f.note.value.trim(), expires: f.expires.value };
      let r;
      try { r = await secApi({ ...body, ...(env ? { env } : {}) }); }
      catch (ex) {
        if (!ex.exists) throw ex;
        if (!await askOk(`${ex.message}\n${tr("新しい値に置き換えますか？")}`)) return;
        r = await secApi({ ...body, env: { ...env, replace: true } });
      }
      SEC.list = r.secrets;
      const key = box.dataset.spec;
      drafts.delete(key);
      chatTools.stored("secrets", doneKey(box), { name, ...(env ? { env } : {}) });
      toast(tr("🔒{0} を保管庫に保存しました", { 0: name }));
      secSynced(r);
      tell(box, name, env);
      if (box.isConnected) draw(box);
    } catch (ex) {
      if (!ex.cancel) fail(tr("保存できませんでした: {error}", { error: ex.message }));
    } finally { form.inert = false; }
  }

  /** The next message: only the name and the place. */
  function tell(box, name, env) {
    const pane = box.closest(".chat-main[data-pane]");
    if (!pane) return;
    chatActivate(+pane.dataset.pane);
    if (chatLocked()) return;   // the reply is still running: the person writes when it has ended
    const ref = secReference(name);
    chatSend(env ? tr("{ref} を保管庫に保存し、{file} の {key} に設定しました。続けてください。", { ref, file: "`" + env.file + "`", key: "`" + env.key + "`" })
      : tr("{ref} を保管庫に保存しました。続けてください。", { ref }));
  }

  customElements.define("chat-secret", class extends HTMLElement { connectedCallback() { draw(this); } });
  return { dom, parse };
})();
