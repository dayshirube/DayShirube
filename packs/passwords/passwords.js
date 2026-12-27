/* Password ledger screen (#/passwords). Data and locking: vault.js, encryption: box.js. */
"use strict";
(() => {
  const id = "passwords", PV = PasswordVault, B = PasswordBox;
  const { t: tr, esc } = DSUI;
  const CATS = { work: "仕事", private: "私用", dev: "開発" };
  const APP_KEYS = /^(dayshirube-cloud|slack-bot|openai-api|support-guest-.+)$/;   // the app itself reads these from the memo vault
  const S = { q: "", cat: null, history: null, reusedOnly: false, safety: null };

  const fail = (e) => { if (!e.cancel) DSUI.toast(tr(e.message), { kind: "err" }); };
  const find = (key) => PV.items.find((x) => x.id === key);
  const catOf = (x) => CATS[x.category] ? x.category : "none";
  const host = (url) => { try { return new URL(url).host; } catch { return ""; } };
  function shown(groups) {
    const words = S.q.toLowerCase().split(/\s+/).filter(Boolean);
    return PV.items.filter((x) => !x.draftOnly && (!S.reusedOnly || groups.has(x.id)) && (!S.cat || catOf(x) === S.cat)
      && words.every((w) => [x.title, x.user, x.url, x.note].join("\n").toLowerCase().includes(w)))
      .sort((a, b) => (S.reusedOnly && groups.get(a.id) - groups.get(b.id)) || a.title.localeCompare(b.title, undefined, { numeric: true }));
  }

  function historyPanel(x) {
    const action = (what, label, i = "") => `<button type="button" class="btn sm${what === "delete" || what === "clear" ? " pw-remove" : ""}" data-pw-past="${what}" data-key="${esc(x.id)}" data-index="${i}">${esc(label)}</button>`;
    const rows = x.history.map((h, i) => {
      const date = new Date(h.at);
      return `<li><time datetime="${date.toISOString()}"><b>#${i+1}</b>${esc(date.toLocaleString(document.documentElement.lang || undefined))}</time>
        <span>${action("copy", tr("コピー"), i)}${action("restore", tr("復元"), i)}${action("delete", tr("削除"), i)}</span></li>`;
    }).join("");
    return `<section class="pw-history"><div><strong>${esc(tr("変更履歴"))}</strong>${action("clear", tr("すべて削除"))}</div>
      <p>${esc(tr("変更前のパスワードを新しい順に最大{0}件残します。", {0: PV.HISTORY_LIMIT}))}</p>
      <ol>${rows}</ol></section>`;
  }
  function row(x, group) {
    const tag = x.kind === "pin" ? tr("接続用PIN") : group ? tr("使い回し #{0}", {0: group}) : "";
    const count = x.history?.length || 0, expanded = count > 0 && S.history === x.id;
    const past = count ? `<button type="button" class="btn sm pw-toggle" aria-expanded="${expanded}" data-pw-history="${esc(x.id)}" aria-label="${esc(x.title + " · " + tr("変更履歴") + " " + count)}">${I.clock}<span>${esc(tr("履歴"))}</span>${count}</button>` : "";
    const copy = (kind, word, text, off) => `<button type="button" class="btn sm" data-pw-${kind}="${esc(x.id)}" title="${esc(text)}" aria-label="${esc(`${x.title}: ${text}`)}"${off ? " disabled" : ""}>${I.copy}${esc(word)}</button>`;
    const sub = [x.user, host(x.url), x.note].filter(Boolean).map(esc).join('<i aria-hidden="true">·</i>'), link = tr("ログインページを開く");
    return `<li class="pw-row">
      <span class="pw-mark" aria-hidden="true">${esc([...x.title][0]?.toUpperCase() || "?")}</span>
      <button type="button" class="pw-main" data-pw-edit="${esc(x.id)}" aria-label="${esc([tr("{0} を編集", { 0: x.title }), tag].filter(Boolean).join(" · "))}">
        <span class="pw-title"><b>${esc(x.title)}</b>${tag ? `<span class="badge st-waiting pw-reuse-tag">${esc(tag)}</span>` : ""}</span>${sub ? `<span>${sub}</span>` : ""}</button>
      <span class="pw-cat">${CATS[x.category] ? esc(tr(CATS[x.category])) : ""}</span>
      <span class="pw-date" title="${esc(tr("パスワードを最後に変えた日"))}">${esc((x.changed || "").replaceAll("-", "/"))}</span>
      <span class="pw-act">${past}${copy("user", "ID", tr("ID をコピー"), !x.user)}${copy("copy", x.kind === "pin" ? "PIN" : tr("パスワード"), x.kind === "pin" ? tr("PINをコピー") : tr("パスワードをコピー"))}${x.url
        ? `${DSUI.iconButton(I.link, `${x.title}: ${link}`, { href: x.url, tip: link })}`
        : `${DSUI.iconButton(I.link, `${x.title}: ${link}`, { tip: link, disabled: true })}`}</span>${expanded ? historyPanel(x) : ""}</li>`;
  }
  function list() {
    const groups = PasswordSafety.reuseGroups(PV.logins);
    if (!groups.size) S.reusedOnly = false;
    const items = shown(groups);
    const notice = groups.size ? `<div class="ds-card pw-reuse">
        ${I.alert}<div><strong>${esc(tr("パスワードの使い回し · {0}件", {0: groups.size}))}</strong>
        <div>${esc(tr("同じ番号の登録は、同じパスワードを使っています。"))}</div></div>
        <button type="button" class="btn sm" data-pw-reuse aria-pressed="${S.reusedOnly}">${esc(tr(S.reusedOnly ? "絞り込みを解除" : "使い回しだけ表示"))}</button>
      </div>` : "";
    if (items.length) return notice + `<ul class="ds-card pw-list">${items.map(x => row(x, groups.get(x.id))).join("")}</ul>`;
    if (PV.items.length && PV.items.every(x => x.draftOnly)) return "";
    return PV.items.length ? notice + DSUI.empty({ title: tr("見つかりませんでした") })
      : DSUI.empty({ title: tr("まだ何も入っていません"), body: tr("よく使うものから1件入れてみましょう。"), button: { label: tr("追加"), primary: true, data: { "pw-add": "1" } } });
  }
  function menu() {
    const s = PV.state, item = (act, name, note = "") => ({ attrs: `data-pw-do="${act}"`, name: tr(name), note: note && tr(note) });
    return pickHtml({ label: tr("その他の操作"), icon: "ellipsis", iconOnly: true, down: true, actions: true, cls: "pw-menu", groups: [
      { h: tr("控え"), items: [item("export", "控えを書き出す", "故障や買い替えに備えるファイル"), item("import", "控えを読み込む")] },
      { h: tr("取り込む"), items: [...(s.app && !s.windows ? [item("keychain", "右パネルで保存したログインを移す")] : []), item("memo", "メモ帳の「🔒 秘密」からコピー")] },
      { h: tr("開き方"), items: [item("pass", "合言葉を変える"), ...(s.touch ? [item("touch", s.windows ? (s.enrolled ? "Windows Hello で開くのをやめる" : "Windows Hello で開けるようにする") : s.enrolled ? "Touch ID で開くのをやめる" : "Touch ID で開けるようにする")] : []),
        { ...item("minutes", "自動で閉じるまでの時間"), note: tr("{0}分", { 0: PV.minutes() }) },
        ...(s.quickKey ? [{ ...item("quick", s.quickOn ? "どのアプリからも呼び出すのをやめる" : "どのアプリからも呼び出す"), note: s.quickKey }] : [])] },
    ] });
  }
  // The picture of the first and the locked screen: entries whose passwords are hidden, behind a shield
  const WELCOME_ART = `<svg viewBox="0 0 480 320" preserveAspectRatio="xMidYMid meet">
    <g class="wa-1"><rect class="wa-paper" x="126" y="40" width="250" height="150" rx="16" opacity=".55"/></g>
    <g class="wa-2"><g transform="translate(92 66)"><rect class="wa-paper" width="282" height="188" rx="16"/><rect class="wa-main" x="20" y="22" width="34" height="34" rx="10"/><rect class="wa-white" x="31" y="33" width="12" height="12" rx="4" opacity=".9"/><rect class="wa-ink" x="68" y="27" width="96" height="8" rx="4"/><circle class="wa-line" cx="72" cy="48" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="85" cy="48" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="98" cy="48" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="111" cy="48" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="124" cy="48" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="137" cy="48" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="150" cy="48" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="163" cy="48" r="3.6" style="opacity:.32"/><rect class="wa-good" x="20" y="76" width="34" height="34" rx="10"/><rect class="wa-white" x="31" y="87" width="12" height="12" rx="4" opacity=".9"/><rect class="wa-ink" x="68" y="81" width="72" height="8" rx="4"/><circle class="wa-line" cx="72" cy="102" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="85" cy="102" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="98" cy="102" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="111" cy="102" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="124" cy="102" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="137" cy="102" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="150" cy="102" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="163" cy="102" r="3.6" style="opacity:.32"/><rect class="wa-warm" x="20" y="130" width="34" height="34" rx="10"/><rect class="wa-white" x="31" y="141" width="12" height="12" rx="4" opacity=".9"/><rect class="wa-ink" x="68" y="135" width="112" height="8" rx="4"/><circle class="wa-line" cx="72" cy="156" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="85" cy="156" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="98" cy="156" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="111" cy="156" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="124" cy="156" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="137" cy="156" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="150" cy="156" r="3.6" style="opacity:.32"/><circle class="wa-line" cx="163" cy="156" r="3.6" style="opacity:.32"/><path d="M20 66h242M20 120h242" stroke="var(--line)"/></g></g>
    <g class="wa-4"><g transform="translate(312 158)"><path class="wa-main" d="M48 0l44 15v36c0 29-19 47-44 57C23 98 4 80 4 51V15z"/><path fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" d="M30 54l13 13 24-26"/></g></g></svg>`;
  function view() {
    const s = PV.state, wrap = (html) => `<div data-pw-root class="pw">${html}</div>`;
    if (s.error) return wrap(DSUI.empty({ title: tr("読み込めませんでした"), body: s.error, button: { label: tr("再試行"), data: { "pw-retry": "1" } } }));
    if (!s.loaded) return wrap(SERVED ? DSUI.loading("rows") : "");
    if (!s.exists) return wrap(DSUI.welcome({ art: WELCOME_ART, title: tr("合言葉を決めて始めます"), body: tr("ID とパスワードを暗号化して、この PC にしまいます。開けられるのは合言葉を知っている人だけです。"),
      buttons: [{ label: tr("合言葉を決める"), icon: I.shield, data: { "pw-setup": "1" } }] }));
    if (!s.open) return wrap(DSUI.welcome({ art: WELCOME_ART, title: tr("鍵がかかっています"), buttons: [{ label: tr(s.enrolled ? (s.windows ? "Windows Hello で開く" : "Touch ID で開く") : "合言葉で開く"), icon: I.shield, data: { "pw-open": "1" } }] }));
    if (S.safety && PasswordRotation.active) return wrap(PasswordRotation.view(breach));
    if (S.safety) return wrap(PasswordSafety.view(PV.logins, S.safety, breach));
    return wrap(`<div class="ds-bar">
        <input type="search" class="ds-input pw-q" data-pw-q value="${esc(S.q)}" placeholder="${esc(tr("サービス名・ID で探す"))}" aria-label="${esc(tr("サービス名・ID で探す"))}" autocomplete="off" spellcheck="false">
        <div data-pw-cats></div><span class="ds-spacer"></span>
        <button type="button" class="btn" data-pw-safety>${I.chart}${esc(tr("安全性チェック"))}</button>
        <button type="button" class="btn" data-pw-close>${I.shield}${tr("鍵をかける")}</button>${menu()}
        <button type="button" class="btn" data-pw-pin>＋ ${esc(tr("接続用PIN"))}</button>
        <button type="button" class="btn primary" data-pw-add>${I.plus}${tr("追加")}</button>
      </div>
      ${statusPanel()}
      ${PV.generatedHost ? `<div class="ds-card ds-bar pw-pending"><span>${esc(tr("{0} で生成したパスワードは、鍵をかけると消えます。", {0: PV.generatedHost}))}</span>
        <button type="button" class="btn" data-pw-generated>${esc(tr("保存する"))}</button></div>` : ""}
      <div data-pw-list>${list()}</div>`);
  }

  function statusPanel() {
    const info = PV.backupState();
    const note = info ? tr("控えの書き出し開始 {0}", {0:new Date(info.at).toLocaleString()}) +
      (info.stale ? " · " + tr("その後に変更あり") : " · " + tr("その後の変更なし")) : tr("この端末での控えの書き出し記録なし");
    const status = '<div class="pw-backup-note">' + esc(note) + '</div>';
    return status + PV.items.filter(x => x.pending).map(x =>
      `<div class="ds-card pw-reuse"><div><strong>${esc(tr("確認待ち"))} · ${esc(x.title)}</strong>
        <div>${esc([host(x.url), x.user].filter(Boolean).join(" · "))}</div>
        <div>${esc(tr("サイトでの変更・登録が成功したら確定してください。"))}</div></div>
        ${[["copy","候補をコピー"],["discard","候補を破棄"],["accept","成功を確認"]].map(([action,label]) =>
          `<button type="button" class="btn sm${action === "accept" ? " primary" : ""}" data-pw-pending="${action}" data-key="${esc(x.id)}">${esc(tr(label))}</button>`).join("")}</div>`).join("");
  }
  async function candidate(id, action) {
    const item = find(id);
    if (!item?.pending) return;
    if (action === "copy") {
      await PV.confirmOwner(tr("候補をコピー"));
      if (find(id) === item) await PV.copy(item.pending,tr("候補をコピーしました"));
      return;
    }
    const accept = action === "accept";
    const ok = await DSUI.dialog({title:accept ? tr("サイトでの成功を確認しましたか？") : tr("候補を破棄しますか？"),
      body:[item.title, item.user, host(item.url)].filter(Boolean).join(" · "),
      ok:accept ? tr("保管庫に確定") : tr("候補を破棄")});
    if (ok) await PV.resolvePending(item,accept);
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
    input.setAttribute("data-private","");
    const box = document.createElement("div"); box.className = "pw-tools";
    box.innerHTML = `${DSUI.iconButton("eye", tr("表示"), { data: { k: "peek" }, on: false })}<button type="button" class="ds-btn" data-k="make">${esc(tr(length ? "作り直す" : "自動で作る"))}</button>`;
    input.closest(".ds-field").after(box);
    const peek = box.querySelector('[data-k="peek"]');
    const reveal = (on) => { input.type = on ? "text" : "password"; peek.setAttribute("aria-pressed", on); peek.title = tr(on ? "隠す" : "表示"); peek.setAttribute("aria-label", peek.title); };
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
  PV.onCreate(({ host, count, length, autosave, rotation }, user) => {
    if (rotation) {
      const done = DSUI.dialog({
        title: [rotation.title, rotation.user].filter(Boolean).join(" · "),
        body: host + "\n" + tr("新しいパスワードを入力します。サイトで変更後、Dev に戻って保存してください。"),
        ok: tr("入力"),
        fields: [{name:"value", label:tr("パスワード（{0}文字）", {0:length}), type:"password", mono:true, autocomplete:"off"}],
      });
      passwordTools(null, length);
      return done;
    }
    const done = DSUI.dialog({
      title: tr("パスワードを作成"), ok: tr("入力"),
      body: tr(count === 2 ? "{0} の新しいパスワードと確認欄に入力します。" : "{0} の新しいパスワード欄に入力します。", { 0: host }),
      fields: [
        { name: "value", label: tr("パスワード（{0}文字）", { 0: length }), type: "password", mono: true, autocomplete: "off" },
        { name: "user", label: tr("保存用の ID・メールアドレス（任意）"), value: user || "", maxlength: 200, autocomplete: "off" },
        ...(autosave ? [autosave] : []),
      ],
    });
    passwordTools(null, length);
    return done;
  });
  async function edit(key, pin = false) {
    await PV.open();
    const x = key ? find(key) : null;
    if (key && !x) return;
    if (x?.pending) return DSUI.toast(tr("先に確認待ちの候補を確認してください"));
    if (x?.kind === "pin") {
      pin = true;
      await PV.confirmOwner(tr("接続用PINを確認"));
      if (find(key) !== x) return;
    }
    const done = DSUI.dialog({
      title: x ? x.title : pin ? tr("接続用PINを追加") : tr("パスワードを追加"), ok: tr("保存"),
      values: x ? { title: x.title, user: x.user, url: x.url, category: x.category, note: x.note } : { category: CATS[S.cat] ? S.cat : "" },
      fields: [
        { name: "title", label: pin ? tr("端末の名前") : tr("サービス名"), required: true, maxlength: 80, autocomplete: "off", placeholder: tr("例: 会社の Wi-Fi") },
        { name: "user", label: tr("ID・メールアドレス"), maxlength: 200, autocomplete: "off" },
        { name: "value", label: pin ? "PIN" : tr("パスワード"), type: "password", required: !x, mono: true, maxlength: 5000, autocomplete: "new-password", placeholder: x ? tr("変えないときは空のまま") : "" },
        { name: "url", label: tr("ログインページ"), maxlength: 500, autocomplete: "off", inputmode: "url", placeholder: "https://" },
        { name: "category", label: tr("分類"), type: "select", options: [{ value: "", label: tr("なし") }, ...Object.entries(CATS).map(([value, text]) => ({ value, label: tr(text) }))] },
        { name: "note", label: tr("補足"), maxlength: 200, autocomplete: "off" },
      ],
      onSave: (v) => PV.put(PV.entry(pin ? {...v,kind:"pin"} : v, x), x).then(() => ({})),
      ...(x ? { more: { label: tr("削除"), danger: true, confirm: tr("「{0}」を削除しますか？元に戻せません。", { 0: x.title }) },
        onMore: () => PV.save((items) => items.filter((y) => y.id !== x.id)).then(() => ({ deleted: true })) } : {}),
    });
    passwordTools(x);
    if (pin) document.querySelector('.ds-modal [data-k="make"]')?.remove();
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
      onSave: async (v) => { const tag = PV.backupTag(), snapshot = PV.items;
        if (!tag) throw new Error(tr("保管庫を開いてください"));
        const {box,raw} = await B.create(v.pass, snapshot); raw.fill(0);
        if (!PV.state.open) throw new Error(tr("保管庫を開いてください"));
        return {box, n:snapshot.length, tag}; } });
    if (!r) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(r.box, null, 1) + "\n"], { type: "application/octet-stream" }));
    a.download = `dayshirube-passwords-${DSUI.date.iso(new Date())}.dsvault`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    PV.noteExport(r.tag);
    DSUI.toast(tr("{0}件の書き出しを開始しました。保存先を確認してください。", {0:r.n}));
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
    const FIELDS = ["title", "user", "value", "url", "category", "note", "kind", "pending", "draftOnly"], mine = new Map(PV.items.map((x) => [x.id, x])), fresh = [], differ = []; let same = 0;
    for (const x of incoming) {
      if (!x || typeof x.id !== "string" || typeof x.value !== "string" || !x.value) continue;
      const item = PV.fromBackup(x), cur = mine.get(x.id);
      if (!cur) fresh.push(item); else if (FIELDS.some((f) => cur[f] !== item[f]) || JSON.stringify(cur.history || []) !== JSON.stringify(item.history)) differ.push(item); else same++;
    }
    if (!fresh.length && !differ.length) return DSUI.toast(tr("控えの{0}件は、すべて今の内容と同じです", { 0: same }));
    const names = differ.slice(0, 5).map((x) => mine.get(x.id).title).join("、") + (differ.length > 5 ? "…" : "");
    const r = await DSUI.dialog({ title: tr("控えを読み込む"), ok: tr("読み込む"),
      body: tr("新しい {0}件・同じ {1}件・内容がちがう {2}件", { 0: fresh.length, 1: same, 2: differ.length }) + (names ? `（${names}）` : ""),
      fields: differ.length ? [{ name: "mode", label: tr("内容がちがうもの"), type: "select", options: [{ value: "keep", label: tr("今の内容を残す") }, { value: "replace", label: tr("控えの内容に置き換える") }] }] : [],
      onSave: async (v) => {
        const swap = v.mode === "replace" ? differ : [], ids = new Set(swap.map((x) => x.id));
        await PV.save(items => {
          const have = new Map(items.map(x => [x.id, x]));
          const replaced = swap.map(x => PV.fromBackup(x, have.get(x.id)));
          return [...items.filter(x => !ids.has(x.id)), ...replaced, ...fresh.filter(x => !have.has(x.id))];
        });
        return { swapped: swap.length };
      } });
    if (r) DSUI.toast(tr("追加 {0}件・置き換え {1}件", { 0: fresh.length, 1: r.swapped }));
  }

  // ---------- copy selected entries from the memo vault ----------
  async function fromMemo() {
    await PV.open();
    const items = (await loadSecrets(true)).filter((x) => !APP_KEYS.test(x.name));
    if (!items.length) return DSUI.toast(tr("移せるものはありません"));
    const r = await DSUI.dialog({ title: tr("メモ帳の「🔒 秘密」からコピー"), ok: tr("コピー"),
      body: tr("元の秘密はメモ帳に残ります。連携用の鍵は選ばないでください。"),
      fields: [{name:"pin", type:"check", label:tr("選んだものを接続用PINとしてコピーする")},
        { name: "names", type: "checks", label: tr("コピーするもの"), required: true, options: items.map((x) => ({ value: x.name, label: x.memos?.length ? `${x.name}（${tr("メモ {0}件で使用中", { 0: x.memos.length })}）` : x.name })) }],
      onSave: async (v) => {
        const moved = [];
        for (const name of v.names) moved.push(PV.entry({ kind: v.pin ? "pin" : undefined, title: name, value: (await secApi({ action: "get", name })).value, note: items.find((x) => x.name === name)?.note }));
        await PV.save((all) => [...all, ...moved]);
        return { n: moved.length };
      } });
    if (r) DSUI.toast(tr("{0}件をコピーしました", { 0: r.n }));
  }
  async function fromKeychain() {
    const r = await PV.takeKeychain();
    DSUI.toast(tr("{0}件を移しました", { 0: r.moved }) + (r.kept ? tr("。内容がちがう{0}件は元の場所に残しました", { 0: r.kept }) : ""));
  }
  const ACTIONS = { export: exportFile, import: importFile, keychain: fromKeychain, memo: fromMemo, pass: changePass, minutes: chooseMinutes, touch: () => PV.setTouch(!PV.state.enrolled), quick: () => PV.setQuick(!PV.state.quickOn) };

  // Keep only transient entry IDs. Leaving the report or changing the vault
  // invalidates requests, outstanding consent and results together.
  let breach = null, generation = 0;
  function clearBreach() {
    generation++;
    breach?.controller?.abort();
    breach = null;
    if (["breach", "missed"].includes(S.safety)) S.safety = "review";
  }
  window.addEventListener("hashchange", clearBreach);
  window.addEventListener("pagehide", clearBreach);
  async function checkBreach(root) {
    if (breach?.controller) { clearBreach(); render(false); return; }
    if (!PV.state.open || !PV.logins.length || !S.safety) return;
    const ticket = generation;
    const consent = DSUI.dialog({
      title: tr("保管庫の{0}件を照合しますか？", {0:PV.logins.length}),
      body: tr("現在のパスワードを端末内でハッシュ化し、先頭5文字だけを Pwned Passwords に送ります。パスワード本体、ID、サイト名、履歴、合言葉は送りません。接続元の IP アドレスは照合先に伝わります。"),
      ok: tr("漏えいを照合"),
    });
    document.querySelector('.ds-modal [data-r="0"]')?.focus();
    if (!await consent || generation !== ticket || !PV.state.open || !root.isConnected || route() !== id) return;
    clearBreach();
    const controller = new AbortController();
    breach = {controller, completed:0};
    render(false);
    const result = await PasswordBreach.scan(controller.signal, completed => {
      if (controller.signal.aborted) return;
      breach.completed = completed;
      const status = document.querySelector('.pw-safety .ps-breach [role="status"]');
      if (status) status.textContent = tr("照合中 · {0} / {1}", {0:completed, 1:PV.logins.length});
    });
    if (controller.signal.aborted || !PV.state.open || route() !== id) return;
    breach = result;
    S.safety = "review";
    render(false);
  }

  function bind({ el }) {
    const root = el.querySelector("[data-pw-root]"); if (!root) return;
    const redraw = () => { root.querySelector("[data-pw-list]").innerHTML = list(); };
    const cats = root.querySelector("[data-pw-cats]");
    if (cats) {
      const items = [...Object.entries(CATS), ["none", "分類なし"]].map(([value, text]) => ({ value, label: tr(text), count: PV.items.filter((x) => !x.draftOnly && catOf(x) === value).length })).filter((x) => x.count);
      if (S.cat && !items.some((x) => x.value === S.cat)) { S.cat = null; redraw(); }
      if (items.length > 1) DSUI.chips(cats, { items, value: S.cat, onChange: (v) => { S.cat = v; redraw(); } });
    }
    const q = root.querySelector("[data-pw-q]");
    if (q) q.oninput = () => { S.q = q.value; redraw(); };
    root.onclick = async (e) => {
      const b = e.target.closest("button"); if (!b) return;
      const d = b.dataset;
      try {
        if (d.pwPending) { if (e.isTrusted) await candidate(d.key,d.pwPending); }
        else if ("pwPin" in d) await edit(null, true);
        else if (d.pwDo) await ACTIONS[d.pwDo]();
        else if ("pwGenerated" in d) await PV.saveGenerated();
        else if ("pwAdd" in d) await edit();
        else if (d.pwRotate) {
          if (["chrome", "chromeChange", "saveDetected"].includes(d.pwRotate) && !e.isTrusted) return;
          if (d.pwRotate === "start") PasswordRotation.start(PasswordSafety.targets(PV.logins, S.safety, breach).filter(id => !find(id)?.pending));
          else await PasswordRotation.action(d.pwRotate, generate);
          if (route() === id) render(false);
        }
        else if ("pwScan" in d && e.isTrusted) await checkBreach(root);
        else if ("pwSafety" in d || "pwBack" in d || d.pwFilter) {
          if (!d.pwFilter) clearBreach();
          S.safety = "pwBack" in d ? null : d.pwFilter || "review";
          render(false);
          const target = S.safety ? '[data-pw-filter][aria-pressed="true"]' : "[data-pw-safety]";
          document.querySelector(target)?.focus({preventScroll: true});
        }
        else if ("pwReuse" in d) {
          S.reusedOnly = !S.reusedOnly;
          redraw();
          root.querySelector("[data-pw-reuse]")?.focus({preventScroll: true});
        }
        else if (d.pwHistory) {
          S.history = S.history === d.pwHistory ? null : d.pwHistory;
          redraw();
          root.querySelector(`[data-pw-history="${CSS.escape(d.pwHistory)}"]`)?.focus({preventScroll: true});
        }
        else if (d.pwPast) await PV.manageHistory(d.key, d.pwPast, Number(d.index));
        else if (d.pwEdit) await edit(d.pwEdit);
        else if (d.pwUser) await copyText(find(d.pwUser).user, tr("ID をコピーしました"));
        else if (d.pwCopy && e.isTrusted) {
          await PV.open(); const x = find(d.pwCopy);
          if (!x || x.draftOnly) return;
          if (x.kind === "pin") await PV.confirmOwner(tr("接続用PINを確認"));
          if (find(x.id) === x) await PV.copy(x.value, x.kind === "pin" ? tr("PINをコピーしました") : tr("「{0}」のパスワードをコピーしました", {0:x.title}));
        }
        else if ("pwSetup" in d) await setup();
        else if ("pwOpen" in d) await PV.open();
        else if ("pwClose" in d) PV.lock();
        else if ("pwRetry" in d) await PV.load();
      } catch (err) { fail(err); }
    };
  }
  const rerender = (replaced) => {
    PasswordRotation.sync(replaced);
    clearBreach();
    if (!PV.state.open) { S.reusedOnly = false; S.safety = null; }
    if (!PV.state.open || !find(S.history)?.history?.length) S.history = null;
    if (route() === id) render(false);
  };
  PV.onChange(rerender);
  packView({ route: id, title: "パスワード", group: "info", render: view });
  VIEW_AFTER[id] = bind;
})();
