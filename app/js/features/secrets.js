/* Bridge — 秘密の保管庫（メモ帳の 🔒名前）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= 秘密（トークン・パスワード・接続文字列）を、メモの本文から切り離す =================
// 値は data/secrets.private.yaml（Git に入れない・Claude に読ませない）。メモには 🔒名前 だけが残り、AI はそれしか見ない。
// 画面では ●●●● で出し、押すと「コピー」「表示」。貼り付けに秘密らしいものがあれば、保管庫へ移してから貼る。
const SEC = { list: null, loading: null, lock: { on: false } };
const secRefName = (match) => match[1] || match[2];
const secReference = (name) => /^[A-Za-z0-9.-]+$/.test(name) ? `🔒${name}` : `🔒『${name}』`;
const secRefs = (text) => [...new Set([...(text || "").matchAll(SEC_REF())].map(secRefName))];
async function loadSecrets(force = false) {
  if (!SERVED) return [];
  if (SEC.list && !force) return SEC.list;
  SEC.loading ||= apiGet("/api/secrets").then((j) => {
    SEC.list = j.secrets; SEC.lock = j.lock || { on: false };
    return SEC.list;
  }).catch((e) => { toast(tr("秘密の一覧を読めませんでした: {error}", { error: e.message }), "err"); return SEC.list || []; }).finally(() => { SEC.loading = null; });
  return SEC.loading;
}
// 保管庫の API。鍵がかかっていたら（423）パスワードを聞いて開け、もう一度呼ぶ。やめたら Error("cancel")
async function secApi(body) {
  for (;;) {
    const r = await fetch("/api/secrets", { method: "POST", headers: { "Content-Type": "application/json", "X-Focus": "1" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (r.status === 423 && j.locked) { if (!await secUnlock()) throw Object.assign(new Error(tr("鍵を開けませんでした")), { cancel: true }); continue; }
    if (!r.ok || j.error) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { exists: !!j.exists });   // exists: a .env already has another value
    if (j.lock) SEC.lock = j.lock;
    return j;
  }
}
const secErr = (e, msg) => { if (!e.cancel) toast(msg ? tr(msg, { error: e.message }) : e.message, "err"); };
// パスワードの窓。fields: [[name, label, autocomplete]]。決まったら {name: 値, minutes}、やめたら null。send で送り、エラーは窓の中に出す
function secPwDialog({ title, hint = "", fields, minutes = null, ok = tr("開ける"), send }) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog"); dlg.className = "ask sec-dlg sec-pw";
    dlg.innerHTML = `<form method="dialog"><h3>${I.key}${esc(title)}</h3>
      ${fields.map(([n, label, ac, opt]) => `<label>${esc(label)}<input type="password" name="${n}" ${opt ? "" : "required"} autocomplete="${ac}" spellcheck="false"></label>`).join("")}
      ${minutes != null ? `<label>${tr("一度開けたら、開いたままにする時間")}<select name="minutes">${[1, 5, 15, 60].map((m) => `<option value="${m}" ${m === minutes ? "selected" : ""}>${tr("{0}分", { 0: m })}</option>`).join("")}</select></label>` : ""}
      <p class="sec-err" role="alert" hidden></p>${hint ? `<p class="ask-hint">${hint}</p>` : ""}
      ${askActions(ok)}</form>`;
    document.body.appendChild(dlg);
    const f = $("form", dlg).elements, err = $(".sec-err", dlg);
    $("form", dlg).addEventListener("submit", async (e) => {
      if (e.submitter?.value !== "ok") return; e.preventDefault(); err.hidden = true;
      const v = Object.fromEntries(fields.map(([n]) => [n, f[n].value])); if (f.minutes) v.minutes = +f.minutes.value;
      if (f.password2 && v.password !== v.password2) { err.textContent = tr("確認のパスワードが合いません"); err.hidden = false; f.password2.focus(); return; }
      try { await send(v); dlg.remove(); resolve(v); }
      catch (ex) { err.textContent = ex.message; err.hidden = false; const i = $("input", dlg); i.value = ""; i.focus(); }
    });
    dlg.addEventListener("close", () => { if (dlg.isConnected) { dlg.remove(); resolve(null); } });
    dlg.showModal(); $("input", dlg).focus();
  });
}
async function secUnlock() {
  return !!await secPwDialog({ title: tr("保管庫の鍵を開ける"), fields: [["password", tr("パスワード"), "current-password"]],
    hint: tr("値の表示・コピー・削除の前に聞きます。開けたら {0}分は聞きません。", { 0: SEC.lock.minutes || 5 }),
    send: async (v) => { await api("/api/secrets", { action: "unlock", password: v.password }).then((j) => { SEC.lock = j.lock; }); } });
}
// 鍵の設定（保管庫の一覧から）。付ける・変える・外す
async function secLockSettings() {
  const lk = SEC.lock || {};
  const send = (body) => async (v) => { const j = await api("/api/secrets", { ...body(v) }); SEC.lock = j.lock; };
  if (!lk.on) {
    const v = await secPwDialog({ title: tr("保管庫にパスワードを付ける"), ok: tr("付ける"), minutes: 5,
      fields: [["password", tr("新しいパスワード（4文字以上）"), "new-password"], ["password2", tr("もう一度"), "new-password"]],
      hint: tr("付けると、値の表示・コピー・削除・上書きの前にパスワードを聞きます。忘れると外せないので、パスワードの管理アプリなどに控えてください。"),
      send: send((v) => ({ action: "lock-set", password: v.password, minutes: v.minutes })) });
    if (v) toast(tr("保管庫にパスワードを付けました"));
    return;
  }
  const what = await new Promise((res) => {
    const dlg = document.createElement("dialog"); dlg.className = "ask sec-dlg";
    dlg.innerHTML = `<form method="dialog"><header class="ask-head"><h3>${I.key}${tr("保管庫のパスワード")}</h3>
      ${closeBtn('value="cancel"', { cls: "", escKey: true, submit: true })}</header>
      <p class="sub">${tr("オン。開けたら {0}分は聞きません。", { 0: lk.minutes })}</p>
      ${askActions(tr("変える"), { cancel: null, value: "change", left: `<button value="off" class="btn danger">${tr("パスワードを外す")}</button>` })}</form>`;
    document.body.appendChild(dlg); dlg.addEventListener("close", () => { const r = dlg.returnValue; dlg.remove(); res(r); }); dlg.showModal();
  });
  if (what === "change") {
    const v = await secPwDialog({ title: tr("保管庫のパスワードを変える"), ok: tr("変える"), minutes: lk.minutes || 5,
      fields: [["current", tr("今のパスワード"), "current-password"], ["password", tr("新しいパスワード（時間だけ変えるなら空のまま）"), "new-password", true], ["password2", tr("もう一度"), "new-password", true]],
      send: send((v) => ({ action: "lock-set", current: v.current, minutes: v.minutes, ...(v.password ? { password: v.password } : {}) })) });
    if (v) toast(tr("変えました"));
  } else if (what === "off") {
    const v = await secPwDialog({ title: tr("保管庫のパスワードを外す"), ok: tr("外す"), fields: [["current", tr("今のパスワード"), "current-password"]],
      send: send((v) => ({ action: "lock-off", current: v.current })) });
    if (v) toast(tr("保管庫のパスワードを外しました"));
  }
}

const secNameOk = (name) => [...name].length <= 60 && new RegExp(`^(?:${SEC_NAME})$`, "u").test(name);
const secFind = (name) => (SEC.list || []).find((s) => s.name === name);
const secUnique = (base) => { const has = (n) => secFind(n); let n = base, i = 2; while (has(n)) n = `${base}-${i++}`; return n; };
async function secCopy(name) {
  try { const j = await secApi({ action: "get", name }); await navigator.clipboard.writeText(j.value); toast(tr("🔒{0} をコピーしました", { 0: name })); }
  catch (e) { secErr(e, "コピーできませんでした: {error}"); }
}

// 追加・編集のダイアログ。決まったら名前を返す（キャンセルは null）
const secEnvPlace = (x) => x.file.split(/[\\/]/).slice(-2).join("/");
/** Tell what happened to the .env files that had the old value (`synced` of /api/secrets), and ask about one that holds another value. */
async function secSynced(r) {
  const say = (x) => ({ file: secEnvPlace(x), key: x.key });
  const rows = r.synced || [], done = rows.filter((x) => x.done);
  if (done.length) toast(tr("{0} も新しい値にしました", { 0: done.map((x) => `${secEnvPlace(x)} ${x.key}`).join(", ") }));
  for (const x of rows) {
    if (x.gone) toast(tr("{file} に {key} が無いため、更新先から外しました", say(x)));
    if (x.error) toast(tr("{file} の {key} は更新できませんでした: {error}", { ...say(x), error: x.error }), "err");
    if (x.exists && await askOk(`${tr("{file} の {key} には、保管庫と違う値が入っています。", say(x))}\n${tr("新しい値に置き換えますか？")}`)) {
      try { await secApi({ action: "env", name: r.name, env: { file: x.file, key: x.key, replace: true } }); toast(tr("{0} も新しい値にしました", { 0: `${secEnvPlace(x)} ${x.key}` })); }
      catch (ex) { secErr(ex); }
    }
  }
}
// Show/hide toggle of a value: the eye stays, and the state is told by the color and the name.
const secEye = (button, shown) => {
  button.classList.toggle("on", shown); button.title = tr(shown ? "隠す" : "表示"); button.setAttribute("aria-label", button.title);
};
function secEdit({ name = "", value = "", note = "", expires = "", rename = null, title = tr("秘密を保管庫に入れる") } = {}) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog"), envs = (rename && secFind(rename)?.envs) || []; dlg.className = "ask sec-dlg";
    dlg.innerHTML = `<form method="dialog"><h3>${I.lock}${esc(title)}</h3>
      <label>${tr("名前")}<input name="sname" required autocomplete="off" spellcheck="false" placeholder="${tr("例: 審査用パスワード")}" value="${esc(name)}"></label>
      <label>${tr("保存する内容{0}", { 0: rename ? tr("（空欄なら変更しません）") : "" })}<div class="sec-val"><textarea name="svalue" rows="3" data-private ${rename ? "" : "required"} autocomplete="off" spellcheck="false" class="sec-hidden" placeholder="${tr("パスワードなど")}">${esc(value)}</textarea>${iconBtn(I.eye, tr("表示"), "data-sec-peek")}</div></label>
      <label>${tr("補足（任意）")}<input name="snote" maxlength="200" autocomplete="off" placeholder="${tr("例: 使いみち")}" value="${esc(note)}"></label>
      <label>${tr("有効期限（任意）")}<input type="date" name="sexpires" value="${esc(expires)}"></label>
      ${envs.length ? `<label class="ds-check sec-envs"><input type="checkbox" name="ssync" checked><span>${tr(".env の値も更新する")}<small>${envs.map((x) => `<code title="${esc(x.file)}">${esc(secEnvPlace(x))}</code> ${esc(x.key)}`).join("<br>")}</small></span></label>` : ""}
      <p class="sec-err" role="alert" hidden></p>
      <p class="ask-hint">${tr("この端末の保管庫に保存します。メモに残るのは名前だけです。")}</p>
      ${askActions(tr("保存"))}</form>`;
    document.body.appendChild(dlg);
    const f = $("form", dlg).elements;
    $("[data-sec-peek]", dlg).onclick = (e) => { const h = f.svalue.classList.toggle("sec-hidden"); secEye(e.currentTarget, !h); };
    $("form", dlg).addEventListener("submit", async (e) => {
      if (e.submitter?.value !== "ok") return; e.preventDefault();
      const err = $(".sec-err", dlg); err.hidden = true;
      const n = f.sname.value.trim().replace(/^🔒/, "").replace(/[\s_]+/g, "-"); f.sname.value = n;
      if (!secNameOk(n)) { err.textContent = tr("名前には日本語・英数字を使えます。区切りにはハイフンかピリオドを使い、60文字以内で入力してください。"); err.hidden = false; f.sname.focus(); return; }
      if (n !== rename && secFind(n) && !await askOk(tr("「{0}」はもうあります。値を上書きしますか？", { 0: n }))) return;
      try {
        const body = { action: "set", name: n, note: f.snote.value.trim(), expires: f.sexpires.value }; if (f.svalue.value) body.value = f.svalue.value; if (rename) body.rename = rename; if (f.ssync && !f.ssync.checked) body.sync = false;
        const r = await secApi(body); SEC.list = r.secrets;
        if (r.renamed_in?.length) { toast(tr("名前を変えました（メモ {0}件の参照も）", { 0: r.renamed_in.length })); MEMO.list = null; if (MEMO.cur?.id && r.renamed_in.includes(MEMO.cur.id) && !MEMO.cur.dirty) { const id = MEMO.cur.id; MEMO.cur = null; memoOpen(id); } }
        dlg.remove(); resolve(n); if (!r.renamed_in?.length) toast(tr("🔒{0} を保管庫に保存しました", { 0: n })); secSynced(r);
      } catch (ex) { if (!ex.cancel) { err.textContent = tr("保存できませんでした: {error}", { error: ex.message }); err.hidden = false; } }   // ダイアログの裏の toast は見えないので、ダイアログの中に出す
    });
    dlg.addEventListener("close", () => { if (dlg.isConnected) { dlg.remove(); resolve(null); } });
    dlg.showModal(); (name ? f.svalue : f.sname).focus();
  });
}

// メモの中の秘密の一覧（バーの「🔒 秘密」から）と、保管庫の全部
async function secPanel() {
  await loadSecrets(true);
  const used = secRefs(MEMO.cur?.text || "");
  const dlg = document.createElement("dialog"); dlg.className = "ask sec-dlg sec-panel";
  const ib = (k, name, icon, label) => `<button type="button" class="icon-btn sm" data-sec-${k}="${esc(name)}" title="${label}" aria-label="${label}">${icon}</button>`;
  const row = (s, name, here) => `<div class="sec-row ${s ? "" : "missing"}"><div class="sec-row-main"><span class="sec-chip" title="🔒${esc(name)}">🔒${esc(name)}</span>${here ? `<span class="sec-here">${tr("このメモ")}</span>` : ""}
      <span class="sec-row-note">${esc(s?.note || "")}${s ? "" : tr("保管庫にありません")}</span>${secretExpiryBadge(s)}</div>
      <span class="sec-row-act">${s ? ib("copy", name, I.copy, tr("コピー")) + ib("show", name, I.eye, tr("表示")) + ib("edit", name, I.edit, tr("編集")) + ib("del", name, I.trash, tr("保管庫から削除")) : `<button type="button" class="btn sm primary" data-sec-add="${esc(name)}">${tr("値を入れる")}</button>`}</span>
      <span class="sec-row-v" data-sec-v="${esc(name)}" hidden></span></div>`;
  const others = (SEC.list || []).filter((s) => !used.includes(s.name));   // このメモで使っているものを上に
  const rows = used.map((n) => row(secFind(n), n, true)).join("") + others.map((s) => row(s, s.name, false)).join("");
  dlg.innerHTML = `<form method="dialog"><header class="ask-head"><h3>${I.lock}${tr("秘密の保管庫")}</h3>
      ${closeBtn('value="ok"', { cls: "", escKey: true, submit: true })}</header>
    <div class="sec-list">${rows || `<p class="sub">${tr("まだありません。トークンをメモに貼り付けても入ります。")}</p>`}</div>
    <div class="ask-actions"><button type="button" class="btn sm" data-sec-new>${tr("{0}新しい秘密", { 0: I.plus })}</button>
      <button type="button" class="btn sm" data-sec-lock title="${tr("値の表示・コピー・削除の前にパスワードを聞く（任意）")}">${I.key}${SEC.lock?.on ? tr("パスワード: オン") : tr("パスワードを付ける")}</button>
      ${SEC.lock?.on && SEC.lock.open_for ? `<button type="button" class="btn sm" data-sec-lock-now title="${tr("開いたままの時間を待たずに閉じる")}">${tr("今すぐ鍵をかける")}</button>` : ""}<span class="memo-spacer"></span></div>
    <p class="sec-foot">${tr("値は Git・AI の外に保存。メモには 🔒名前 だけ残ります。")}</p></form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
    if (d.secCopy) secCopy(d.secCopy);
    else if (d.secShow) { const v = $(`[data-sec-v="${CSS.escape(d.secShow)}"]`, dlg); if (v.classList.contains("shown")) { v.classList.remove("shown"); v.hidden = true; v.textContent = ""; b.classList.remove("on"); b.title = tr("表示"); return; }
      try { const j = await secApi({ action: "get", name: d.secShow }); v.textContent = j.value; v.hidden = false; v.classList.add("shown"); b.classList.add("on"); b.title = tr("隠す"); } catch (ex) { secErr(ex); } }
    else if (d.secEdit) { const s = secFind(d.secEdit); dlg.close(); await secEdit({ name: s.name, note: s.note, expires: s.expires, rename: s.name, title: tr("秘密を編集") }); secPanel(); }
    else if (d.secAdd) { dlg.close(); await secEdit({ name: d.secAdd }); secPanel(); }
    else if (d.secDel) { const s = secFind(d.secDel); if (!await askOk(tr("🔒{0} を保管庫から削除しますか？{1}", { 0: d.secDel, 1: s?.memos?.length ? tr("\n（メモ {0}件が参照しています。参照は残り、値は戻せません）", { 0: s.memos.length }) : tr("（値は戻せません）") }))) return;
      try { const r = await secApi({ action: "delete", name: d.secDel }); SEC.list = r.secrets; dlg.close(); secPanel(); } catch (ex) { secErr(ex); } }
    else if ("secLock" in d) { dlg.close(); await secLockSettings(); secPanel(); }
    else if ("secLockNow" in d) { try { SEC.lock = (await api("/api/secrets", { action: "lock" })).lock; toast(tr("保管庫に鍵をかけました")); dlg.close(); secPanel(); } catch (ex) { toast(ex.message, "err"); } }
    else if ("secNew" in d) { dlg.close(); const n = await secEdit(); if (n && MEMO.cur && await askOk(tr("このメモに 🔒{0} を入れますか？", { 0: n }))) secInsertRef(n); else secPanel(); }
  });
  dlg.addEventListener("close", () => { dlg.remove(); if (route() === "memo") render(false); });
  dlg.showModal();
}

// 開いているメモのカーソルの位置に文を入れる（見たままのエディタ／Markdown 欄）
function memoInsertText(text) {
  if (MEMO.ed && $("#memoEdHost")) { MEMO.ed.focus(); MEMO.ed.insertText(text); return; }
  const ta = $("#memoText"); if (!ta) { memoChanged("text", (MEMO.cur.text ? MEMO.cur.text.replace(/\n*$/, "\n") : "") + text); render(false); return; }
  ta.focus(); if (MEMO.sel) ta.setSelectionRange(...MEMO.sel);
  if (!document.execCommand("insertText", false, text)) { ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, "end"); ta.dispatchEvent(new Event("input", { bubbles: true })); }
}
const secInsertRef = (name) => memoInsertText(secReference(name));
async function secInsert() {
  await loadSecrets();
  const n = await secEdit(); if (n) { secInsertRef(n); toast(tr("🔒{0} を保管庫に保存して、本文に入れました", { 0: n })); }
}

// Give each value a name that is not taken yet
function secNameHits(hits) {
  const names = [];
  for (const h of hits) { let n = secUnique(h.kind); while (names.includes(n)) n = n.replace(/(?:-(\d+))?$/, (m, d) => `-${(+d || 1) + 1}`); names.push(n); h.name = n; }
}
// Ask for the names, move the values to the vault, and return the text with 🔒names. null when cancelled.
async function secMoveHits(text, hits, { title, hint, ok, cancel, note }) {
  await loadSecrets(); secNameHits(hits);
  const dlg = document.createElement("dialog"); dlg.className = "ask sec-dlg";
  dlg.innerHTML = `<form method="dialog"><h3>${title}</h3>
    <p class="sub">${tr("AI に値を渡さないよう、保管庫へ移して 🔒名前 で貼ります。名前は変えられます。")}</p>
    ${hits.map((h, i) => `<label class="sec-hit"><span><b>${esc(h.kind)}</b> <code>${esc(secPeek(h.value))}</code></span><input name="n${i}" required pattern="(?=.{1,60}$)${SEC_NAME}" spellcheck="false" value="${esc(h.name)}"></label>`).join("")}
    ${hint ? `<p class="ask-hint">${hint}</p>` : ""}
    ${askActions(ok, { cancel })}</form>`;
  document.body.appendChild(dlg);
  const yes = await new Promise((res) => { dlg.addEventListener("close", () => res(dlg.returnValue === "ok")); dlg.showModal(); $("input", dlg)?.select(); });
  const f = $("form", dlg).elements; hits.forEach((h, i) => { h.name = f[`n${i}`].value.trim(); }); dlg.remove();
  if (!yes) return null;
  for (const h of hits) {
    const same = (SEC.list || []).find((s) => s.name === h.name);
    if (!same || await askOk(tr("「{0}」はもうあります。値を上書きしますか？（キャンセルで、今の値を使う）", { 0: h.name }))) { const r = await secApi({ action: "set", name: h.name, value: h.value, note }); SEC.list = r.secrets; }
  }
  return secretReplace(text, hits, (h) => secReference(h.name));
}
// The vault choice of the check before a chat message is sent (secret-scan.js)
const secMoveForChat = (text, hits) => secMoveHits(text, hits, { title: tr("保管庫に入れて送る"), ok: tr("保管庫に入れて送る"),
  cancel: tr("戻る"), note: tr("チャットから（{0}）", { 0: iso(new Date()) }) });

// 貼り付け: 秘密らしいものがあれば、保管庫へ移してから 🔒名前 で貼る
async function secOnPaste(text) {
  const hits = secretScan(text); if (!hits.length) return false;
  try {
    const out = await secMoveHits(text, hits, { title: tr("🔒 貼り付けに秘密らしいものがあります"), ok: tr("保管庫へ移して貼る"), cancel: tr("貼らない"),
      hint: tr("秘密でなければ「貼らない」にして、値を伏せた形で書き直してください（保存のときにも同じ見分け方で自動で保管庫へ移します）。"),
      note: tr("メモに貼り付け（{0}）", { 0: iso(new Date()) }) });
    if (out != null) { memoInsertText(out); toast(tr("秘密 {0}件を保管庫へ移して貼りました", { 0: hits.length })); }
  } catch (e) { secErr(e, "保管庫に入れられませんでした: {error}"); }
  return true;
}
document.addEventListener("paste", (e) => {
  if (route() !== "memo" || !e.target.closest?.("#memoEdHost, #memoText")) return;
  const text = e.clipboardData?.getData("text/plain") || ""; if (!text) return;
  if (!secretScan(text).length) return;
  e.preventDefault(); e.stopPropagation(); secOnPaste(text);
}, true);

// 本文の 🔒名前 を押したら、その場に小さな窓（●●●●・コピー・表示）
function secPop(name, x, y) {
  $("#secPop")?.remove();
  const s = secFind(name); const pop = document.createElement("div"); pop.id = "secPop"; pop.className = "sec-pop";
  pop.innerHTML = `<span class="sec-chip">🔒${esc(name)}</span><span class="sec-row-v">${s ? secMask(s.length) : tr("（保管庫にありません）")}</span>${s?.note ? `<small>${esc(s.note)}</small>` : ""}${secretExpiryBadge(s)}
    <span class="sec-row-act">${s ? `${iconBtn(I.copy, tr("コピー"), "data-pop-copy")}${iconBtn(I.eye, tr("表示"), "data-pop-show")}` : `<button type="button" class="btn sm primary" data-pop-add>${tr("値を入れる")}</button>`}</span>`;
  document.body.appendChild(pop);
  const r = pop.getBoundingClientRect(); pop.style.left = Math.min(x, innerWidth - r.width - 12) + "px"; pop.style.top = (y + 14 + r.height > innerHeight ? y - r.height - 10 : y + 14) + "px";
  pop.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if ("popCopy" in b.dataset) { secCopy(name); pop.remove(); }
    else if ("popShow" in b.dataset) { const v = $(".sec-row-v", pop); if (v.classList.contains("shown")) { v.classList.remove("shown"); v.textContent = secMask(s.length); secEye(b, false); return; }
      try { v.textContent = (await secApi({ action: "get", name })).value; v.classList.add("shown"); secEye(b, true); } catch (ex) { secErr(ex); } }
    else if ("popAdd" in b.dataset) { pop.remove(); await secEdit({ name }); }
  });
}
// 押した位置の文字に 🔒名前 があれば、その名前
function secRefAt(e) {
  if (e.target.id === "memoText") { const ta = e.target, i = ta.selectionStart; for (const m of ta.value.matchAll(SEC_REF())) if (m.index <= i && i <= m.index + m[0].length) return secRefName(m); return null; }
  const chip = e.target.closest?.("[data-sec-ref]"); if (chip) return chip.dataset.secRef;
  const cr = document.caretRangeFromPoint?.(e.clientX, e.clientY); const n = cr?.startContainer;
  if (!n || n.nodeType !== 3) return null;
  for (const m of n.data.matchAll(SEC_REF())) if (m.index <= cr.startOffset && cr.startOffset <= m.index + m[0].length) return secRefName(m);
  return null;
}
document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  if (!e.target.closest("#secPop")) $("#secPop")?.remove();
  if (e.target.closest("[data-sec-insert]")) { secInsert(); return; }
  if (e.target.closest("[data-sec-panel]")) { secPanel(); return; }
  if (route() !== "memo" || !e.target.closest("#memoEdHost, #memoText, .memo-preview")) return;
  const name = secRefAt(e); if (!name) return;
  loadSecrets().then(() => secPop(name, e.clientX, e.clientY));
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("#secPop")?.remove(); });

// 「見る」「Markdown」のできあがりで、🔒名前 を ●●●● の札にする（押すと上の小窓）
function secDecorate(root) {
  if (!root) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.data.includes("🔒") && !n.parentElement.closest("[data-sec-ref]") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
  const nodes = []; while (w.nextNode()) nodes.push(w.currentNode);
  for (const n of nodes) {
    const frag = document.createDocumentFragment(); let pos = 0;
    for (const m of n.data.matchAll(SEC_REF())) {
      const name = secRefName(m);
      frag.append(n.data.slice(pos, m.index));
      const s = document.createElement("button"); s.type = "button"; s.className = "sec-chip sec-ref"; s.dataset.secRef = name; s.title = tr("押すとコピー・表示");
      s.textContent = `🔒${name} ${secMask(secFind(name)?.length)}`; frag.append(s); pos = m.index + m[0].length;
    }
    if (pos) { frag.append(n.data.slice(pos)); n.replaceWith(frag); }
  }
}
// 開いているメモの秘密の数（バーの札）
function secBarHtml() {
  if (!SERVED || !MEMO.cur) return "";
  const n = secRefs(MEMO.cur.text).length;
  return `<button class="btn sm" data-sec-insert title="${tr("トークン・パスワードなどを保管庫に入れて、本文には 🔒名前 だけを書く（AI に値を渡さない）")}">${I.lock}${tr("秘密を入れる")}</button>`
    + `<button class="badge sec-badge" data-sec-panel title="${tr("このメモで使っている秘密と、保管庫の一覧（コピー・表示・編集）")}">${I.lock}${n ? tr("秘密 {0}", { 0: n }) : tr("保管庫")}</button>`;
}
