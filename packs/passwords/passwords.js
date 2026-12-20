/* Password ledger (#/passwords). Shows the vault entries (app/js/features/secrets.js) with a title, ID, login page and
 * category. Values are fetched one at a time when copied; the list never holds them. Backup files: tools/vault_backup.py. */
"use strict";
(() => {
  const id = "passwords";
  const { t: tr, esc } = DSUI;
  const CATS = { work: "仕事", private: "私用", dev: "開発" };
  const S = { q: "", cat: null, failed: false };

  const call = async (body) => {
    try { return await secApi(body); }
    catch (e) { throw e.cancel ? e : new Error(tr(e.message)); }
  };
  const fail = (e) => { if (!e.cancel) DSUI.toast(e.message, { kind: "err" }); };
  const all = () => (SEC.list || []).filter((x) => !x.internal);
  const label = (x) => x.title || x.name;
  const find = (name) => all().find((x) => x.name === name);
  const catOf = (x) => CATS[x.category] ? x.category : "none";
  const host = (url) => { try { return new URL(url).host; } catch { return ""; } };
  function shown() {
    const words = S.q.toLowerCase().split(/\s+/).filter(Boolean);
    return all().filter((x) => (!S.cat || catOf(x) === S.cat)
      && words.every((w) => [label(x), x.name, x.user, x.url, x.note].join("\n").toLowerCase().includes(w)))
      .sort((a, b) => label(a).localeCompare(label(b), undefined, { numeric: true }));
  }

  function row(x) {
    const copy = (kind, word, text, off) => `<button type="button" class="btn sm" data-pw-${kind}="${esc(x.name)}" title="${esc(text)}" aria-label="${esc(`${label(x)}: ${text}`)}"${off ? " disabled" : ""}>${I.copy}${esc(word)}</button>`;
    const act = (kind, icon, text, off) => `<button type="button" class="icon-btn" data-pw-${kind}="${esc(x.name)}" title="${esc(text)}" aria-label="${esc(`${label(x)}: ${text}`)}"${off ? " disabled" : ""}>${icon}</button>`;
    const sub = [x.user, host(x.url), x.note].filter(Boolean).map(esc).join('<i aria-hidden="true">·</i>');
    return `<li class="pw-row">
      <span class="pw-mark" aria-hidden="true">${esc([...label(x)][0].toUpperCase())}</span>
      <button type="button" class="pw-main" data-pw-edit="${esc(x.name)}" aria-label="${esc(tr("{0} を編集", { 0: label(x) }))}"><b>${esc(label(x))}</b>${sub ? `<span>${sub}</span>` : ""}</button>
      <span class="pw-cat">${x.category ? esc(tr(CATS[x.category] || "")) : ""}</span>
      <span class="pw-date" title="${esc(tr("パスワードを最後に変えた日"))}">${esc((x.changed || "").slice(0, 10).replaceAll("-", "/"))}</span>
      <span class="pw-act">${copy("user", "ID", tr("ID をコピー"), !x.user)}${copy("copy", tr("パスワード"), tr("パスワードをコピー"))}${x.url
        ? `<a class="icon-btn" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" title="${esc(tr("ログインページを開く"))}" aria-label="${esc(`${label(x)}: ${tr("ログインページを開く")}`)}">${I.link}</a>`
        : act("open", I.link, tr("ログインページを開く"), true)}</span></li>`;
  }
  function list() {
    const items = shown();
    if (items.length) return `<ul class="ds-card pw-list">${items.map(row).join("")}</ul>`;
    return all().length ? DSUI.empty({ title: tr("見つかりませんでした") })
      : DSUI.empty({ title: tr("まだ何も入っていません"), body: tr("よく使うものから1件入れてみましょう。"), button: { label: tr("追加"), primary: true, data: { "pw-add": "1" } } });
  }
  function view() {
    if (!SEC.list && !S.failed) loadSecrets().then(() => { S.failed = !SEC.list; if (route() === id) render(false); });
    if (!SEC.list) return `<div data-pw-root>${S.failed ? DSUI.empty({ title: tr("読み込めませんでした"), button: { label: tr("もう一度"), data: { "pw-retry": "1" } } }) : ""}</div>`;
    const lk = SEC.lock || {};
    return `<div data-pw-root class="pw">
      <div class="ds-bar">
        <input type="search" class="ds-input pw-q" data-pw-q value="${esc(S.q)}" placeholder="${esc(tr("サービス名・ID で探す"))}" aria-label="${esc(tr("サービス名・ID で探す"))}" autocomplete="off" spellcheck="false">
        <div data-pw-cats></div><span class="ds-spacer"></span>
        ${lk.on && lk.open_for ? `<button type="button" class="btn" data-pw-close>${I.shield}${tr("今すぐ鍵をかける")}</button>` : ""}
        <button type="button" class="btn" data-pw-lock>${I.shield}${lk.on ? tr("鍵: オン") : tr("鍵を付ける")}</button>
        <button type="button" class="btn" data-pw-export>${I.down}${tr("控えを書き出す")}</button>
        <button type="button" class="btn" data-pw-import>${I.file}${tr("控えを読み込む")}</button>
        <button type="button" class="btn primary" data-pw-add>${I.plus}${tr("追加")}</button>
      </div><div data-pw-list>${list()}</div></div>`;
  }

  // Unbiased random password. Look-alike characters (0/O, 1/l/I) are left out because people sometimes retype them.
  function generate(length = 20) {
    const sets = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz", "23456789", "-_.!"], chars = sets.join("");
    const pick = () => { const b = new Uint8Array(1), max = 256 - 256 % chars.length; do crypto.getRandomValues(b); while (b[0] >= max); return chars[b[0] % chars.length]; };
    for (;;) {
      const out = Array.from({ length }, pick).join("");
      if (sets.every((s) => [...out].some((c) => s.includes(c)))) return out;
    }
  }
  function passwordTools(current) {
    const input = document.querySelector('.ds-modal [name="value"]'); if (!input) return;
    const box = document.createElement("div"); box.className = "pw-tools";
    box.innerHTML = `<button type="button" class="ds-btn" data-k="peek">${esc(tr("表示"))}</button><button type="button" class="ds-btn" data-k="make">${esc(tr("自動で作る"))}</button>`;
    input.closest(".ds-field").after(box);
    const peek = box.querySelector('[data-k="peek"]');
    const reveal = (on) => { input.type = on ? "text" : "password"; peek.textContent = tr(on ? "隠す" : "表示"); };
    peek.onclick = async () => {
      if (input.type === "text") return reveal(false);
      if (!input.value && current) {
        try {
          const { value } = await call({ action: "get", name: current });
          if (!input.isConnected) return;
          // A one-line field would drop the line breaks of a private key, so those are only shown in the memo's vault list.
          if (/[\r\n]/.test(value)) return DSUI.toast(tr("複数行の値は、メモ帳の「🔒 秘密」で表示できます"), { kind: "warn" });
          input.value = value;
        } catch (e) { return fail(e); }
      }
      reveal(true);
    };
    box.querySelector('[data-k="make"]').onclick = () => { input.value = generate(); reveal(true); };
  }

  async function edit(name) {
    const x = name ? find(name) : null;
    if (name && !x) return;
    const done = DSUI.dialog({
      title: x ? label(x) : tr("パスワードを追加"), ok: tr("保存"),
      values: x ? { title: label(x), user: x.user, url: x.url, category: x.category, note: x.note } : { category: CATS[S.cat] ? S.cat : "" },
      fields: [
        { name: "title", label: tr("サービス名"), required: true, maxlength: 80, autocomplete: "off", placeholder: tr("例: 会社の Wi-Fi") },
        { name: "user", label: tr("ID・メールアドレス"), maxlength: 200, autocomplete: "off" },
        { name: "value", label: tr("パスワード"), type: "password", required: !x, mono: true, autocomplete: "new-password", placeholder: x ? tr("変えないときは空のまま") : "" },
        { name: "url", label: tr("ログインページ"), maxlength: 500, autocomplete: "off", inputmode: "url", placeholder: "https://" },
        { name: "category", label: tr("分類"), type: "select", options: [{ value: "", label: tr("なし") }, ...Object.entries(CATS).map(([value, text]) => ({ value, label: tr(text) }))] },
        { name: "note", label: tr("補足"), maxlength: 200, autocomplete: "off" },
      ],
      onSave: async (v) => {
        const body = { action: "set", title: v.title, user: v.user, url: v.url, category: v.category, note: v.note.trim() };
        if (x) body.name = x.name;
        if (v.value) body.value = v.value;
        SEC.list = (await call(body)).secrets;
      },
      ...(x ? { more: { label: tr("削除"), danger: true, confirm: tr("「{0}」を削除しますか？元に戻せません。", { 0: label(x) })
          + (x.memos?.length ? "\n" + tr("メモ {0}件で使っています。", { 0: x.memos.length }) : "") },
        onMore: async () => { SEC.list = (await call({ action: "delete", name: x.name })).secrets; return { deleted: true }; } } : {}),
    });
    passwordTools(x?.name);
    const r = await done;
    if (r) DSUI.toast(tr(r.deleted ? "削除しました" : "保存しました"));
    if (route() === id) render(false);
  }

  async function exportFile() {
    const r = await DSUI.dialog({
      title: tr("控えを書き出す"), ok: tr("書き出す"),
      body: tr("故障や買い替えに備えるファイルです。USB メモリなど、この PC の外に置いてください。控えのパスワードを忘れると開けません。"),
      fields: [
        { name: "password", label: tr("控えのパスワード（8文字以上）"), type: "password", required: true, autocomplete: "new-password" },
        { name: "again", label: tr("もう一度"), type: "password", required: true, autocomplete: "new-password" },
      ],
      validate: (v) => [...v.password].length < 8 ? tr("控えのパスワードは8文字以上にしてください") : v.password !== v.again ? tr("2つのパスワードがちがいます") : "",
      onSave: (v) => call({ action: "export", password: v.password }),
    });
    if (!r) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([r.data], { type: "application/octet-stream" })); a.download = r.file;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    DSUI.toast(tr("{0}件の控えを書き出しました", { 0: r.count }));
  }

  function chooseFile() {
    const input = document.createElement("input"); input.type = "file"; input.accept = ".dsvault";
    input.addEventListener("change", async () => {
      const file = input.files?.[0]; if (!file) return;
      if (file.size > 10_000_000) return DSUI.toast(tr("パスワードの控えのファイルではありません"), { kind: "err" });
      try { await importFile(await file.text()); } catch (e) { fail(e); }
    });
    input.click();
  }
  async function importFile(data) {
    let password = "";
    const c = await DSUI.dialog({ title: tr("控えを読み込む"), ok: tr("中身を確かめる"),
      fields: [{ name: "password", label: tr("控えのパスワード"), type: "password", required: true, autocomplete: "off" }],
      onSave: (v) => { password = v.password; return call({ action: "import-check", data, password }); } });
    if (!c) return;
    if (!c.new && !c.differ.length) return DSUI.toast(tr("控えの{0}件は、すべて今の内容と同じです", { 0: c.same }));
    const names = c.differ.slice(0, 5).join("、") + (c.differ.length > 5 ? "…" : "");
    const r = await DSUI.dialog({ title: tr("控えを読み込む"), ok: tr("読み込む"),
      body: tr("新しい {0}件・同じ {1}件・内容がちがう {2}件", { 0: c.new, 1: c.same, 2: c.differ.length }) + (names ? `（${names}）` : ""),
      fields: c.differ.length ? [{ name: "mode", label: tr("内容がちがうもの"), type: "select", options: [{ value: "keep", label: tr("今の内容を残す") }, { value: "replace", label: tr("控えの内容に置き換える") }] }] : [],
      onSave: (v) => call({ action: "import", data, password, replace: v.mode === "replace" }) });
    if (!r) return;
    SEC.list = r.secrets;
    DSUI.toast(tr("追加 {0}件・置き換え {1}件", { 0: r.added, 1: r.replaced }));
    if (route() === id) render(false);
  }

  function bind({ el }) {
    const root = el.querySelector("[data-pw-root]"); if (!root) return;
    const redraw = () => { root.querySelector("[data-pw-list]").innerHTML = list(); };
    const cats = root.querySelector("[data-pw-cats]");
    if (cats) {
      const count = (k) => all().filter((x) => catOf(x) === k).length;
      const items = [...Object.entries(CATS), ["none", "分類なし"]].map(([value, text]) => ({ value, label: tr(text), count: count(value) })).filter((x) => x.count);
      if (!items.some((x) => x.value === S.cat)) { if (S.cat) { S.cat = null; redraw(); } }
      if (items.length > 1) DSUI.chips(cats, { items, value: S.cat, onChange: (v) => { S.cat = v; redraw(); } });
    }
    const q = root.querySelector("[data-pw-q]");
    if (q) q.oninput = () => { S.q = q.value; redraw(); };
    root.onclick = async (e) => {
      const b = e.target.closest("button"); if (!b) return;
      const d = b.dataset;
      try {
        if ("pwAdd" in d) await edit();
        else if (d.pwEdit) await edit(d.pwEdit);
        else if (d.pwUser) await copyText(find(d.pwUser).user, tr("ID をコピーしました"));
        else if (d.pwCopy) { const x = find(d.pwCopy); await copyText((await call({ action: "get", name: x.name })).value, tr("「{0}」のパスワードをコピーしました", { 0: label(x) })); }
        else if ("pwExport" in d) await exportFile();
        else if ("pwImport" in d) chooseFile();
        else if ("pwLock" in d) { await secLockSettings(); if (route() === id) render(false); }
        else if ("pwClose" in d) { await call({ action: "lock" }); DSUI.toast(tr("保管庫に鍵をかけました")); render(false); }
        else if ("pwRetry" in d) { S.failed = false; render(false); }
      } catch (err) { fail(err); }
    };
  }

  packView({ route: id, title: "パスワード", group: "info", render: view });
  VIEW_AFTER[id] = bind;
})();
