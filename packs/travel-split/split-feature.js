/* 割り勘のグループは機能専用の保存先に置き、旅行パックからも同じ画面を開く。 */
(() => {
  "use strict";
  const id = "travel-split";
  const url = "#/" + id;
  const groupKey = () => new URLSearchParams(location.hash.split("?")[1] || "").get("group") || "";
  const store = (action, args = {}) => api("/api/pack-store", {id, group: "groups", action, ...args});
  const {t, esc} = DSUI;
  const text = (message, values) => esc(t(message, values));
  const money = n => t("{amount}円", {amount: Math.round(n).toLocaleString(DSUI.locale())});
  const state = {loaded: null, loading: null, version: 0, groups: {}, record: null, error: "", saving: false, draft: {}};
  const refresh = () => { if (route() === id) render(false); };
  let focus;

  async function load(key) {
    const version = ++state.version;
    state.loading = key;
    let error = "", groups = {}, record = null;
    try {
      if (key) {
        record = (await store("get", {key})).value;
        if (!record) throw Error("このグループが見つかりません。");
      } else {
        groups = (await store("list")).records;
      }
    } catch (ex) {
      error = ex.message;
    }
    if (version !== state.version) return;
    Object.assign(state, {loaded: key, loading: null, error, record, groups});
    refresh();
  }

  const back = () => `<a class="sf-back" href="${url}" data-split-home>← ${text("グループ一覧")}</a>`;
  const submit = caption => `<button type="submit" class="btn primary" ${state.saving ? "disabled" : ""}>${text(caption)}</button>`;

  // The picture of the first screen: one receipt, shared by three people
  const WELCOME_ART = `<svg viewBox="0 0 480 320" preserveAspectRatio="xMidYMid meet">
    <path class="wa-path" stroke-dasharray="2 9" d="M112 118C150 60 180 60 200 90M368 118C330 60 300 60 280 90M240 268v-20"/>
    <g class="wa-1"><g transform="translate(168 44)"><path class="wa-paper" d="M12 0h120a12 12 0 0 1 12 12v176l-12 10-12-10-12 10-12-10-12 10-12-10-12 10-12-10-12 10-12-10-12 10-12-10V12A12 12 0 0 1 12 0z"/><rect class="wa-ink" x="22" y="24" width="62" height="9" rx="4.5"/><rect class="wa-line" x="22" y="54" width="54" height="7" rx="3.5"/><rect class="wa-line" x="100" y="54" width="22" height="7" rx="3.5"/><rect class="wa-line" x="22" y="74" width="42" height="7" rx="3.5"/><rect class="wa-line" x="100" y="74" width="22" height="7" rx="3.5"/><rect class="wa-line" x="22" y="94" width="58" height="7" rx="3.5"/><rect class="wa-line" x="100" y="94" width="22" height="7" rx="3.5"/><path d="M22 118h100" stroke="var(--line)" stroke-width="2" stroke-dasharray="5 5"/><rect class="wa-main" x="78" y="134" width="44" height="12" rx="6"/></g></g>
    <g class="wa-2"><g transform="translate(104 152)"><circle class="wa-paper" r="33"/><circle r="27" fill="#eb6834"/><circle class="wa-white" cy="-6" r="8.5"/><path class="wa-white" d="M-15 17a15 13 0 0 1 30 0z"/></g></g><g class="wa-3"><g transform="translate(376 152)"><circle class="wa-paper" r="33"/><circle r="27" fill="#1baf7a"/><circle class="wa-white" cy="-6" r="8.5"/><path class="wa-white" d="M-15 17a15 13 0 0 1 30 0z"/></g></g><g class="wa-4"><g transform="translate(240 268)"><circle class="wa-paper" r="33"/><circle r="27" fill="var(--accent)"/><circle class="wa-white" cy="-6" r="8.5"/><path class="wa-white" d="M-15 17a15 13 0 0 1 30 0z"/></g></g></svg>`;

  function home() {
    const groups = Object.entries(state.groups).filter(([, info]) => info)
      .sort((a, b) => String(b[1].updated || "").localeCompare(String(a[1].updated || "")));
    const count = n => Number.isSafeInteger(n) && n >= 0 ? n : "—";
    const rows = groups.map(([key, info]) =>
      `<li><a href="${url}?group=${encodeURIComponent(key)}" data-split-open>
        <strong>${esc(info.title)}</strong><span>${text("{count}人", {count: count(info.memberCount)})} · ${info.expenseCount === 1 ? text("支出1件") : text("支出{count}件", {count: count(info.expenseCount)})}</span></a></li>`).join("");
    return `<div class="sf-grid">
      ${rows ? `<section class="panel"><h2>${text("グループ一覧")}</h2><ul class="sf-groups">${rows}</ul></section>`
        : DSUI.welcome({ stack: true, art: WELCOME_ART, title: t("誰が払っても、最後にまとめて精算"), body: t("支出を記録すると、一人あたりの額と、誰が誰にいくら渡すかを計算します。") })}
      <section class="panel"><h2>${text("新しいグループ")}</h2><form data-split-create><fieldset ${state.saving ? "disabled" : ""}>
        <label>${text("グループ名")}<input name="title" maxlength="100" required placeholder="${text("週末の食事会")}" value="${esc(state.draft.title || "")}"></label>
        <label>${text("メンバー（1行に1人）")}<textarea name="members" rows="4" required placeholder="${text("青木\n吉田")}">${esc(state.draft.members || "")}</textarea></label>
        ${submit("グループを作る")}</fieldset></form></section></div>`;
  }

  function expenseForm(record) {
    const options = record.members.map(name => `<option value="${esc(name)}" ${name === state.draft.payer ? "selected" : ""}>${esc(name)}</option>`).join("");
    return `<section class="panel"><h2>${text("支出を記録")}</h2><form data-split-expense><fieldset ${state.saving ? "disabled" : ""}>
      <label>${text("支出の内容")}<input name="label" maxlength="120" placeholder="${text("夕食")}" required value="${esc(state.draft.label || "")}"></label>
      <div class="sf-fields"><label>${text("金額（円）")}<input name="amount" type="number" min="1" step="1" inputmode="numeric" required value="${esc(state.draft.amount || "")}"></label>
      <label>${text("払った人")}<select name="payer">${options}</select></label></div>
      ${submit("支出を追加")}</fieldset></form></section>`;
  }

  function balances(result) {
    const rows = result.rows.map(row => {
      const amount = Math.round(row.balance);
      const balance = amount > 0 ? t("受け取る {amount}", {amount: money(amount)})
        : amount < 0 ? t("払う {amount}", {amount: money(-amount)}) : money(0);
      return `<tr><th scope="row">${esc(row.name)}</th><td>${esc(money(row.paid))}</td><td>${esc(money(row.share))}</td><td>${esc(balance)}</td></tr>`;
    }).join("");
    const moves = result.transfers.map((transfer, index) =>
      `<li><span>${esc(transfer.from)} → ${esc(transfer.to)} <b>${esc(money(transfer.amount))}</b></span>
        <button type="button" class="btn sm" data-split-settle="${index}" ${state.saving ? "disabled" : ""}>${text("精算した")}</button></li>`).join("");
    return `<section class="panel"><h2>${text("精算")}</h2><div class="sf-scroll"><table data-split-balances>
      <thead><tr><th scope="col">${text("メンバー")}</th><th scope="col">${text("立て替え")}</th><th scope="col">${text("負担")}</th><th scope="col">${text("残り")}</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
      ${moves ? `<ul class="sf-moves">${moves}</ul>` : result.paid ? `<p class="sf-note">${text("精算は済んでいます。")}</p>` : ""}</section>`;
  }

  function detail(record) {
    const history = record.spend.slice().reverse().map(item => `<li><span><strong>${esc(item.label)}</strong><small>${text("{name} が支払い", {name: item.paidBy})}</small></span><b>${esc(money(item.amount))}</b></li>`).join("");
    const settled = record.settlements.map((item, index) => `<li><span>${esc(item.from)} → ${esc(item.to)} <b>${esc(money(item.amount))}</b></span>
      ${DSUI.iconButton("undo", text("取り消す"), {data:{splitUndo:index}, disabled:state.saving})}</li>`).reverse().join("");
    return `${back()}<h1>${esc(record.index.title)}</h1><p class="sf-note">${text("{count}人で均等に割ります。", {count: record.members.length})}</p>
      <div class="sf-grid">${expenseForm(record)}${balances(SplitSettlement.settle(record))}</div>
      <section class="panel" data-split-history><h2>${text("支出の履歴")}</h2>
        ${history ? `<ul class="sf-history">${history}</ul>` : `<p class="sf-note">${text("まだ支出はありません。")}</p>`}</section>
      ${settled ? `<section class="panel"><h2>${text("精算の履歴")}</h2><ul class="sf-history">${settled}</ul></section>` : ""}`;
  }

  function view() {
    const key = groupKey();
    const active = document.activeElement;
    focus = state.loaded === key && active?.name && active.closest(".sf-app form")
      ? {name: active.name, start: active.selectionStart, end: active.selectionEnd} : null;
    let page;
    if (!SERVED) page = `<p>${text("編集サーバーで開くと、グループを作って支出を記録できます。")}</p>`;
    else if (state.loaded !== key) page = DSUI.loading("rows", DSUI.t("記録を読み込み中…"));
    else if (state.error) page = `${key ? back() : ""}<p role="alert">${text(state.error)}</p><button type="button" class="btn" data-split-reload>${text("再試行")}</button>`;
    else page = key ? detail(state.record) : home();
    return `<div class="sf-app">${page}</div>`;
  }

  packView({route: id, title: "割り勘", group: "record", render: view});
  VIEW_AFTER[id] = ({quiet, el}) => {
    const key = groupKey();
    if (SERVED && state.loaded !== key && state.loading !== key) load(key);
    if (quiet && focus) {
      const field = el.querySelector(".sf-app form")?.elements.namedItem(focus.name);
      if (field && !field.matches(":disabled")) {
        field.focus({preventScroll: true});
        if (focus.start != null) field.setSelectionRange(focus.start, focus.end);
      }
    }
  };
  addEventListener("hashchange", () => {
    state.version++;
    Object.assign(state, {loaded: null, loading: null, draft: {}});
  });
  document.addEventListener("input", e => {
    if (e.target.closest(".sf-app form") && e.target.name) state.draft[e.target.name] = e.target.value;
  });

  function createRecord(values) {
    const title = String(values.get("title")).trim();
    if (!title) throw Error("グループ名を入力してください。");
    const members = String(values.get("members")).split(/\r?\n/).map(name => name.trim()).filter(Boolean);
    if (members.length < 2) throw Error("メンバーを2人以上入力してください。");
    if (new Set(members).size !== members.length) throw Error("メンバーを区別できるよう、違う名前を入力してください。");
    return {index: {title, memberCount: members.length, expenseCount: 0}, currency: "JPY", members, spend: [], settlements: []};
  }

  function addExpense(record, values) {
    const label = String(values.get("label")).trim(), amount = Number(values.get("amount")), paidBy = values.get("payer");
    if (!label) throw Error("支出の内容を入力してください。");
    if (!Number.isSafeInteger(amount) || amount < 1) throw Error("金額は1円以上の整数で入力してください。");
    if (!Number.isSafeInteger(record.spend.reduce((sum, row) => sum + row.amount, amount))) throw Error("合計金額が大きすぎます。");
    if (!record.members.includes(paidBy)) throw Error("払った人を選んでください。");
    const spend = [...record.spend, {label, amount, paidBy}];
    return {...record, index: {...record.index, expenseCount: spend.length}, spend};
  }

  async function save(key, next, expected, clearDraft = false) {
    if (state.saving) return;
    state.saving = true;
    const locationAtStart = location.hash;
    next.index = {...next.index, updated: new Date().toISOString()};
    refresh();
    try {
      try {
        await store("set", {key, value: next, expected});
      } catch (ex) {
        // 応答を受け取れなかったときも、保存済みの支出は二重に登録しない。
        const saved = await store("get", {key}).catch(() => null);
        if (JSON.stringify(saved?.value) !== JSON.stringify(next)) throw ex;
      }
      if (location.hash !== locationAtStart) return;
      if (expected) {
        state.record = next;
        if (clearDraft) state.draft = {};
      } else {
        location.hash = url + "?group=" + encodeURIComponent(key);
      }
    } catch (ex) {
      if (location.hash === locationAtStart) {
        DSUI.toast(t(ex.message), {kind: "err"});
        await load(groupKey());
      }
    } finally {
      state.saving = false;
      refresh();
    }
  }

  document.addEventListener("submit", e => {
    const form = e.target;
    if (!form.matches("[data-split-create], [data-split-expense]")) return;
    e.preventDefault();
    if (state.saving) return;
    try {
      const values = new FormData(form);
      if (form.hasAttribute("data-split-create")) save(crypto.randomUUID(), createRecord(values), null);
      else save(groupKey(), addExpense(state.record, values), state.record, true);
    } catch (ex) { DSUI.toast(t(ex.message), {kind: "err"}); }
  });

  document.addEventListener("click", e => {
    const btn = e.target.closest(".sf-app button");
    if (!btn) return;
    if (btn.hasAttribute("data-split-reload")) { load(groupKey()); return; }
    if (state.saving) return;
    const record = state.record;
    if (btn.hasAttribute("data-split-undo")) {
      const index = Number(btn.dataset.splitUndo);
      if (record.settlements[index]) save(groupKey(), {...record, settlements: record.settlements.filter((_, i) => i !== index)}, record);
      return;
    }
    if (!btn.hasAttribute("data-split-settle")) return;
    const transfer = SplitSettlement.settle(record).transfers[Number(btn.dataset.splitSettle)];
    if (transfer) save(groupKey(), {...record, settlements: [...record.settlements, transfer]}, record);
  });
})();
