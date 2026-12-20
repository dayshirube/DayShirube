/* Password ledger screen (#/passwords). Data and locking: vault.js, encryption: box.js. */
"use strict";
(() => {
  const id = "passwords", PV = PasswordVault, B = PasswordBox;
  const { t: tr, esc } = DSUI;
  const CATS = { work: "仕事", private: "私用", dev: "開発" };
  const APP_KEYS = /^(dayshirube-cloud|slack-bot|openai-api|support-guest-.+)$/;   // the app itself reads these from the memo vault
  const S = { q: "", cat: null };

  const fail = (e) => { if (!e.cancel) DSUI.toast(tr(e.message), { kind: "err" }); };
  const find = (key) => PV.items.find((x) => x.id === key);
  const catOf = (x) => CATS[x.category] ? x.category : "none";
  const host = (url) => { try { return new URL(url).host; } catch { return ""; } };
  function shown() {
    const words = S.q.toLowerCase().split(/\s+/).filter(Boolean);
    return PV.items.filter((x) => (!S.cat || catOf(x) === S.cat) && words.every((w) => [x.title, x.user, x.url, x.note].join("\n").toLowerCase().includes(w)))
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  }

  function row(x) {
    const copy = (kind, word, text, off) => `<button type="button" class="btn sm" data-pw-${kind}="${esc(x.id)}" title="${esc(text)}" aria-label="${esc(`${x.title}: ${text}`)}"${off ? " disabled" : ""}>${I.copy}${esc(word)}</button>`;
    const sub = [x.user, host(x.url), x.note].filter(Boolean).map(esc).join('<i aria-hidden="true">·</i>'), link = tr("ログインページを開く");
    return `<li class="pw-row">
      <span class="pw-mark" aria-hidden="true">${esc([...x.title][0]?.toUpperCase() || "?")}</span>
      <button type="button" class="pw-main" data-pw-edit="${esc(x.id)}" aria-label="${esc(tr("{0} を編集", { 0: x.title }))}"><b>${esc(x.title)}</b>${sub ? `<span>${sub}</span>` : ""}</button>
      <span class="pw-cat">${CATS[x.category] ? esc(tr(CATS[x.category])) : ""}</span>
      <span class="pw-date" title="${esc(tr("パスワードを最後に変えた日"))}">${esc((x.changed || "").replaceAll("-", "/"))}</span>
      <span class="pw-act">${copy("user", "ID", tr("ID をコピー"), !x.user)}${copy("copy", tr("パスワード"), tr("パスワードをコピー"))}${x.url
        ? `<a class="icon-btn" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" title="${esc(link)}" aria-label="${esc(`${x.title}: ${link}`)}">${I.link}</a>`
        : `<button type="button" class="icon-btn" title="${esc(link)}" aria-label="${esc(`${x.title}: ${link}`)}" disabled>${I.link}</button>`}</span></li>`;
  }
  function list() {
    const items = shown();
    if (items.length) return `<ul class="ds-card pw-list">${items.map(row).join("")}</ul>`;
    return PV.items.length ? DSUI.empty({ title: tr("見つかりませんでした") })
      : DSUI.empty({ title: tr("まだ何も入っていません"), body: tr("よく使うものから1件入れてみましょう。"), button: { label: tr("追加"), primary: true, data: { "pw-add": "1" } } });
  }
  function menu() {
    const s = PV.state, item = (act, name, note = "") => ({ attrs: `data-pw-do="${act}"`, name: tr(name), note: note && tr(note) });
    return pickHtml({ label: tr("その他の操作"), icon: "ellipsis", iconOnly: true, down: true, actions: true, cls: "pw-menu", groups: [
      { h: tr("控え"), items: [item("export", "控えを書き出す", "故障や買い替えに備えるファイル"), item("import", "控えを読み込む")] },
      { h: tr("取り込む"), items: [...(s.app ? [item("keychain", "右パネルで保存したログインを移す")] : []), item("memo", "メモ帳の「🔒 秘密」から移す")] },
      { h: tr("開き方"), items: [item("pass", "合言葉を変える"), ...(s.touch ? [item("touch", s.enrolled ? "Touch ID で開くのをやめる" : "Touch ID で開けるようにする")] : []),
        { ...item("minutes", "自動で閉じるまでの時間"), note: tr("{0}分", { 0: PV.minutes() }) },
        ...(s.quickKey ? [{ ...item("quick", s.quickOn ? "どのアプリからも呼び出すのをやめる" : "どのアプリからも呼び出す"), note: s.quickKey }] : [])] },
    ] });
  }
  function view() {
    const s = PV.state, wrap = (html) => `<div data-pw-root class="pw">${html}</div>`;
    if (s.error) return wrap(DSUI.empty({ title: tr("読み込めませんでした"), body: s.error, button: { label: tr("もう一度"), data: { "pw-retry": "1" } } }));
    if (!s.loaded) return wrap("");
    if (!s.exists) return wrap(DSUI.empty({ icon: I.shield, title: tr("合言葉を決めて始めます"), body: tr("ID とパスワードを暗号化して、この PC にしまいます。開けられるのは合言葉を知っている人だけです。"), button: { label: tr("合言葉を決める"), primary: true, data: { "pw-setup": "1" } } }));
    if (!s.open) return wrap(DSUI.empty({ icon: I.shield, title: tr("鍵がかかっています"), button: { label: tr(s.enrolled ? "Touch ID で開く" : "合言葉で開く"), primary: true, data: { "pw-open": "1" } } }));
    return wrap(`<div class="ds-bar">
        <input type="search" class="ds-input pw-q" data-pw-q value="${esc(S.q)}" placeholder="${esc(tr("サービス名・ID で探す"))}" aria-label="${esc(tr("サービス名・ID で探す"))}" autocomplete="off" spellcheck="false">
        <div data-pw-cats></div><span class="ds-spacer"></span>
        <button type="button" class="btn" data-pw-close>${I.shield}${tr("鍵をかける")}</button>${menu()}
        <button type="button" class="btn primary" data-pw-add>${I.plus}${tr("追加")}</button>
      </div>
      ${PV.generatedHost ? `<div class="ds-card ds-bar pw-pending"><span>${esc(tr("{0} で生成したパスワードは、鍵をかけると消えます。", {0: PV.generatedHost}))}</span>
        <button type="button" class="btn" data-pw-generated>${esc(tr("保存する"))}</button></div>` : ""}
      <div data-pw-list>${list()}</div>`);
  }

  // Unbiased random password. Look-alike characters (0/O, 1/l/I) are left out because people sometimes retype them.
  function generate(length = 20) {
    const sets = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz", "23456789", "-_.!"], chars = sets.join("");
    const pick = () => { const max = 256 - 256 % chars.length; let b; do [b] = B.random(1); while (b >= max); return chars[b % chars.length]; };
    for (;;) {
      const out = Array.from({ length }, pick).join("");
      if (sets.every((s) => [...out].some((c) => s.includes(c)))) return out;
    }
  }
  function passwordTools(x, length) {
    const input = document.querySelector('.ds-modal [name="value"]'); if (!input) return;
    const box = document.createElement("div"); box.className = "pw-tools";
    box.innerHTML = `<button type="button" class="ds-btn" data-k="peek">${esc(tr("表示"))}</button><button type="button" class="ds-btn" data-k="make">${esc(tr(length ? "作り直す" : "自動で作る"))}</button>`;
    input.closest(".ds-field").after(box);
    const peek = box.querySelector('[data-k="peek"]');
    const reveal = (on) => { input.type = on ? "text" : "password"; peek.textContent = tr(on ? "隠す" : "表示"); };
    peek.onclick = () => {
      if (input.type === "password" && !input.value && x) {
        if (/[\r\n]/.test(x.value)) return DSUI.toast(tr("複数行の値は、コピーして使ってください"), { kind: "warn" });   // a one-line field would drop the line breaks
        input.value = x.value;
      }
      reveal(input.type === "password");
    };
    if (length) { input.readOnly = true; input.value = generate(length); }
    box.querySelector('[data-k="make"]').onclick = () => { input.value = generate(length); if (!length) reveal(true); };
  }
  PV.onCreate(({ host, count, length }, user) => {
    const done = DSUI.dialog({
      title: tr("パスワードを作成"), ok: tr("入力"),
      body: tr(count === 2 ? "{0} の新しいパスワードと確認欄に入力します。" : "{0} の新しいパスワード欄に入力します。", { 0: host }),
      fields: [
        { name: "value", label: tr("パスワード（{0}文字）", { 0: length }), type: "password", mono: true, autocomplete: "off" },
        { name: "user", label: tr("保存用の ID・メールアドレス（任意）"), value: user || "", maxlength: 200, autocomplete: "off" },
      ],
    });
    passwordTools(null, length);
    return done;
  });
  async function edit(key) {
    await PV.open();
    const x = key ? find(key) : null;
    if (key && !x) return;
    const done = DSUI.dialog({
      title: x ? x.title : tr("パスワードを追加"), ok: tr("保存"),
      values: x ? { title: x.title, user: x.user, url: x.url, category: x.category, note: x.note } : { category: CATS[S.cat] ? S.cat : "" },
      fields: [
        { name: "title", label: tr("サービス名"), required: true, maxlength: 80, autocomplete: "off", placeholder: tr("例: 会社の Wi-Fi") },
        { name: "user", label: tr("ID・メールアドレス"), maxlength: 200, autocomplete: "off" },
        { name: "value", label: tr("パスワード"), type: "password", required: !x, mono: true, maxlength: 5000, autocomplete: "new-password", placeholder: x ? tr("変えないときは空のまま") : "" },
        { name: "url", label: tr("ログインページ"), maxlength: 500, autocomplete: "off", inputmode: "url", placeholder: "https://" },
        { name: "category", label: tr("分類"), type: "select", options: [{ value: "", label: tr("なし") }, ...Object.entries(CATS).map(([value, text]) => ({ value, label: tr(text) }))] },
        { name: "note", label: tr("補足"), maxlength: 200, autocomplete: "off" },
      ],
      onSave: (v) => PV.put(PV.entry(v, x)).then(() => ({})),
      ...(x ? { more: { label: tr("削除"), danger: true, confirm: tr("「{0}」を削除しますか？元に戻せません。", { 0: x.title }) },
        onMore: () => PV.save((items) => items.filter((y) => y.id !== x.id)).then(() => ({ deleted: true })) } : {}),
    });
    passwordTools(x);
    const r = await done;
    if (r) DSUI.toast(tr(r.deleted ? "削除しました" : "保存しました"));
  }

  const passFields = (label) => [
    { name: "pass", label, type: "password", required: true, autocomplete: "new-password", hint: tr("関係のない言葉を4つほど並べると、強くて覚えやすくなります。") },
    { name: "again", label: tr("もう一度"), type: "password", required: true, autocomplete: "new-password" },
  ];
  const passCheck = (v) => B.weak(v.pass) ? tr("条件を満たしていません: {0}", { 0: tr(B.weak(v.pass)) }) : v.pass !== v.again ? tr("2つの合言葉がちがいます") : "";
  /** A dialog that sets a passphrase, with the conditions ticked off while typing. */
  function passDialog(o) {
    const done = DSUI.dialog({ ...o, validate: passCheck });
    const modal = [...document.querySelectorAll(".ds-modal")].at(-1), pass = modal.querySelector('[name="pass"]'), again = modal.querySelector('[name="again"]');
    const list = document.createElement("ul"); list.className = "pw-rules";
    const draw = () => {
      const rules = [...B.rules(pass.value).map((r) => ({ ...r, typed: pass.value })), { id: "same", text: "2つの入力が同じ", ok: pass.value === again.value, typed: again.value }];
      list.innerHTML = rules.map((r) => {
        const state = !r.typed ? "" : r.ok ? "ok" : "ng";   // nothing typed yet: neither right nor wrong
        return `<li data-rule="${r.id}" class="${state}"><span role="img" aria-label="${esc(tr(state === "ok" ? "満たしています" : state ? "まだ満たしていません" : "未入力"))}">${state === "ok" ? I.check : state ? I.x : ""}</span>${esc(tr(r.text))}</li>`;
      }).join("");
    };
    again.closest(".ds-field").after(list);
    for (const el of [pass, again]) el.addEventListener("input", draw);
    draw();
    return done;
  }
  async function setup() {
    const r = await passDialog({ title: tr("合言葉を決める"), ok: tr("始める"), fields: passFields(tr("合言葉")),
      body: tr("合言葉はどこにも保存しません。忘れると誰にも開けられないので、紙に書いて安全な場所に置いてください。"),
      onSave: (v) => PV.setup(v.pass).then(() => ({})) });
    if (r) DSUI.toast(tr("使えるようになりました"));
  }
  async function changePass() {
    await PV.open();
    await PV.confirmOwner(tr("合言葉を変える"));
    const r = await passDialog({ title: tr("合言葉を変える"), ok: tr("変える"), fields: passFields(tr("新しい合言葉")), onSave: (v) => PV.changePassphrase(v.pass).then(() => ({})) });
    if (r) DSUI.toast(tr("合言葉を変えました"));
  }
  async function chooseMinutes() {
    const r = await DSUI.dialog({ title: tr("自動で閉じるまでの時間"), ok: tr("保存"), values: { minutes: String(PV.minutes()) },
      fields: [{ name: "minutes", label: tr("使わないまま過ぎたら閉じる"), type: "select", options: PV.MINUTES.map((n) => ({ value: String(n), label: tr("{0}分", { 0: n }) })) }] });
    if (r) { PV.setMinutes(Number(r.minutes)); rerender(); }
  }

  // ---------- backup file: the same sealed box, with its own passphrase ----------
  async function exportFile() {
    await PV.open();
    if (!PV.items.length) return DSUI.toast(tr("控えに入れるものがまだありません"));
    await PV.confirmOwner(tr("控えを書き出す"));
    const r = await passDialog({ title: tr("控えを書き出す"), ok: tr("書き出す"), fields: passFields(tr("控えの合言葉")),
      body: tr("USB メモリなど、この PC の外に置いてください。開くには、ここで決める合言葉が要ります。"),
      onSave: async (v) => { const { box, raw } = await B.create(v.pass, PV.items); raw.fill(0); return { box, n: PV.items.length }; } });
    if (!r) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(r.box, null, 1) + "\n"], { type: "application/octet-stream" }));
    a.download = `dayshirube-passwords-${DSUI.date.iso(new Date())}.dsvault`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    DSUI.toast(tr("{0}件の控えを書き出しました", { 0: r.n }));
  }
  function importFile() {
    const input = document.createElement("input"); input.type = "file"; input.accept = ".dsvault";
    input.addEventListener("change", async () => {
      const file = input.files?.[0]; if (!file) return;
      try {
        let box;
        try { if (file.size > 8_000_000) throw 0; box = B.check(JSON.parse(await file.text())); }
        catch (e) { throw e instanceof Error && !(e instanceof SyntaxError) ? e : new Error("パスワードの控えのファイルではありません"); }
        await merge(box);
      } catch (e) { fail(e); }
    });
    input.click();
  }
  async function merge(box) {
    await PV.open();
    let incoming = [];
    const ok = await DSUI.dialog({ title: tr("控えを読み込む"), ok: tr("中身を確かめる"), fields: [{ name: "pass", label: tr("控えの合言葉"), type: "password", required: true, autocomplete: "off" }],
      onSave: async (v) => {
        try { const raw = await B.unlock(box, v.pass); try { incoming = await B.read(box, await B.session(raw)); } finally { raw.fill(0); } }
        catch (e) { throw new Error(tr(e.message)); }
        return true;
      } });
    if (!ok) return;
    await PV.open();
    const FIELDS = ["title", "user", "value", "url", "category", "note"], mine = new Map(PV.items.map((x) => [x.id, x])), fresh = [], differ = []; let same = 0;
    for (const x of incoming) {
      if (!x || typeof x.id !== "string" || typeof x.value !== "string" || !x.value) continue;
      const item = { ...PV.entry(x, { id: x.id, value: x.value, created: x.created, changed: x.changed }) }, cur = mine.get(x.id);
      if (!cur) fresh.push(item); else if (FIELDS.some((f) => cur[f] !== item[f])) differ.push(item); else same++;
    }
    if (!fresh.length && !differ.length) return DSUI.toast(tr("控えの{0}件は、すべて今の内容と同じです", { 0: same }));
    const names = differ.slice(0, 5).map((x) => mine.get(x.id).title).join("、") + (differ.length > 5 ? "…" : "");
    const r = await DSUI.dialog({ title: tr("控えを読み込む"), ok: tr("読み込む"),
      body: tr("新しい {0}件・同じ {1}件・内容がちがう {2}件", { 0: fresh.length, 1: same, 2: differ.length }) + (names ? `（${names}）` : ""),
      fields: differ.length ? [{ name: "mode", label: tr("内容がちがうもの"), type: "select", options: [{ value: "keep", label: tr("今の内容を残す") }, { value: "replace", label: tr("控えの内容に置き換える") }] }] : [],
      onSave: async (v) => {
        const swap = v.mode === "replace" ? differ : [], ids = new Set(swap.map((x) => x.id));
        await PV.save((items) => { const have = new Set(items.map((x) => x.id)); return [...items.filter((x) => !ids.has(x.id)), ...swap, ...fresh.filter((x) => !have.has(x.id))]; });
        return { swapped: swap.length };
      } });
    if (r) DSUI.toast(tr("追加 {0}件・置き換え {1}件", { 0: fresh.length, 1: r.swapped }));
  }

  // ---------- move from the memo vault ----------
  async function fromMemo() {
    await PV.open();
    const items = (await loadSecrets(true)).filter((x) => !APP_KEYS.test(x.name));
    if (!items.length) return DSUI.toast(tr("移せるものはありません"));
    const r = await DSUI.dialog({ title: tr("メモ帳の「🔒 秘密」から移す"), ok: tr("移す"),
      body: tr("移したものはメモ帳の保管庫から消えます。メモや AI の連携で使っている鍵は選ばないでください。"),
      fields: [{ name: "names", type: "checks", label: tr("移すもの"), required: true, options: items.map((x) => ({ value: x.name, label: x.memos?.length ? `${x.name}（${tr("メモ {0}件で使用中", { 0: x.memos.length })}）` : x.name })) }],
      onSave: async (v) => {
        const moved = [];
        for (const name of v.names) moved.push(PV.entry({ title: name, value: (await secApi({ action: "get", name })).value, note: items.find((x) => x.name === name)?.note }));
        await PV.save((all) => [...all, ...moved]);
        for (const name of v.names) SEC.list = (await secApi({ action: "delete", name })).secrets;   // only after the ledger is saved
        return { n: moved.length };
      } });
    if (r) DSUI.toast(tr("{0}件を移しました", { 0: r.n }));
  }
  async function fromKeychain() {
    const r = await PV.takeKeychain();
    DSUI.toast(tr("{0}件を移しました", { 0: r.moved }) + (r.kept ? tr("。内容がちがう{0}件は元の場所に残しました", { 0: r.kept }) : ""));
  }
  const ACTIONS = { export: exportFile, import: importFile, keychain: fromKeychain, memo: fromMemo, pass: changePass, minutes: chooseMinutes, touch: () => PV.setTouch(!PV.state.enrolled), quick: () => PV.setQuick(!PV.state.quickOn) };

  function bind({ el }) {
    const root = el.querySelector("[data-pw-root]"); if (!root) return;
    const redraw = () => { root.querySelector("[data-pw-list]").innerHTML = list(); };
    const cats = root.querySelector("[data-pw-cats]");
    if (cats) {
      const items = [...Object.entries(CATS), ["none", "分類なし"]].map(([value, text]) => ({ value, label: tr(text), count: PV.items.filter((x) => catOf(x) === value).length })).filter((x) => x.count);
      if (S.cat && !items.some((x) => x.value === S.cat)) { S.cat = null; redraw(); }
      if (items.length > 1) DSUI.chips(cats, { items, value: S.cat, onChange: (v) => { S.cat = v; redraw(); } });
    }
    const q = root.querySelector("[data-pw-q]");
    if (q) q.oninput = () => { S.q = q.value; redraw(); };
    root.onclick = async (e) => {
      const b = e.target.closest("button"); if (!b) return;
      const d = b.dataset;
      try {
        if (d.pwDo) await ACTIONS[d.pwDo]();
        else if ("pwGenerated" in d) await PV.saveGenerated();
        else if ("pwAdd" in d) await edit();
        else if (d.pwEdit) await edit(d.pwEdit);
        else if (d.pwUser) await copyText(find(d.pwUser).user, tr("ID をコピーしました"));
        else if (d.pwCopy) { await PV.open(); const x = find(d.pwCopy); await PV.copy(x.value, tr("「{0}」のパスワードをコピーしました", { 0: x.title })); }
        else if ("pwSetup" in d) await setup();
        else if ("pwOpen" in d) await PV.open();
        else if ("pwClose" in d) PV.lock();
        else if ("pwRetry" in d) await PV.load();
      } catch (err) { fail(err); }
    };
  }
  const rerender = () => { if (route() === id) render(false); };
  PV.onChange(rerender);
  packView({ route: id, title: "パスワード", group: "info", render: view });
  VIEW_AFTER[id] = bind;
})();
