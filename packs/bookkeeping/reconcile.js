// Month-end comparisons are independent of the journal. Derive every book balance on draw.
window.BKReconcile = ({ settings, ym, allEntries, draw, reload }) => {
  const { esc, yen } = DSUI;
  const group = "reconcile";
  const records = new Map();

  async function load() {
    records.clear();
    const keys = Object.keys(await DayShirube.call("store.list", { group }) || {});
    for (const key of keys) records.set(key, await DayShirube.call("store.get", { group, key }));
  }

  function rows(key = ym()) {
    const year = Number(key.slice(0, 4)), s = settings();
    const entries = allEntries().filter((e) => e.date.slice(0, 7) <= key);
    const opening = BK.openingFor(entries, s, year);
    const book = BK.balances(entries.filter((e) => e.date.startsWith(year + "-")), s, year, opening);
    const names = new Set(["普通預金", "Stripe残高", "未払金", "売掛金", "買掛金", "現金", "前受金", "前払金"]);
    for (const a of BK.accountsOf(s,year)) {
      if (["asset", "liability"].includes(a.type) && !BK.ACCOUNTS.some((x) => x.name === a.name)) names.add(a.name);
    }
    const items = records.get(key)?.items || {};
    return [...names].map((name) => {
      const item = Object.hasOwn(items, name) ? items[name] : null;
      const actual = item?.amount ?? null, value = book[name] ?? 0;
      const pending = entries.filter((e) => e.status === "pending" && (e.dr === name || e.cr === name)).length;
      const debit=BK.accountsOf(s,year).find(a=>a.name===name)?.type==="asset";
      const matching=item?.lines ? BKMovements.match(entries,name,key,debit,item.lines) : null;
      return { name, matching, book: value, actual, basis: item?.basis || "", diff: actual === null ? null : actual - value, pending };
    });
  }

  function movements(m) {
    if (!m) return '<span class="bk-memo">明細未照合</span>';
    const issues=m.date_diff.length+m.statement_only.length+m.book_only.length;
    const show=(label,row,note)=>`<div><span>${label}　${esc(row.date)}　${esc(note)}</span><b>${esc(yen(row.amount))}</b></div>`;
    return `<details class="bk-breakdown"><summary><span class="${issues?"bk-warn":"bk-match"}">明細一致 ${m.exact.length}件・要確認 ${issues}件</span></summary>
      ${m.statement_only.map(x=>show("明細のみ・記帳漏れ候補",x,x.memo)).join("")}
      ${m.book_only.map(x=>show("帳簿のみ・二重計上候補",x,x.ids.join(" / "))).join("")}
      ${m.date_diff.map(x=>show("日付差の候補",x.statement,"帳簿 "+x.book.date+" "+x.book.ids.join(" / "))).join("")}
      ${m.exact.map(x=>show("一致",x.statement,[x.statement.memo,...x.book.ids].join(" "))).join("")}
    </details>`;
  }

  function detail(name) {
    const key = ym();
    const ledger = BK.generalLedger(allEntries(), settings(), Number(key.slice(0, 4)), name);
    const start = ledger.rows.filter((r) => r.date.slice(0, 7) < key).at(-1)?.balance ?? ledger.opening;
    const lines = ledger.rows.filter((r) => r.date.startsWith(key));
    const history = (records.get(key)?.history || []).filter((h) => h.name === name);
    const line = (text, amount) => `<div><span>${esc(text)}</span><b>${esc(yen(amount))}</b></div>`;
    return `<details class="bk-breakdown"><summary>当月の動き（${lines.length}件）</summary>
      ${line("月初残高", start)}
      ${lines.map((r) => line([r.date.slice(5).replace("-", "/"), r.other, r.partner || r.memo, "取引後残高"].filter(Boolean).join("　"), r.balance)).join("")}
      ${history.length ? '<p>過去の照合額</p>' + history.slice().reverse().map((h) => line(h.before.basis, h.before.amount)).join("") : ""}
      </details>`;
  }

  function view() {
    const record = records.get(ym());
    if (record && (record.v !== 1 || record.month !== ym() || !record.items ||
        Object.values(record.items).some((i) => !Number.isSafeInteger(i?.amount)))) {
      return '<div class="ds-card">照合記録の月・版・金額を確認してください。上書きを止めています。</div>';
    }
    const list = rows();
    const missing = Object.keys(record?.items || {}).filter((n) => !list.some((r) => r.name === n));
    const matched = list.filter((r) => r.diff === 0).length;
    const off = list.filter((r) => r.diff !== null && r.diff !== 0).length;
    return `<section class="ds-card bk-recon">
      <div class="ds-bar"><strong>${esc(ym().replace("-", "年"))}月末</strong>
        <span class="${off ? "bk-low" : ""}">差額あり ${off}</span><span>残高一致 ${matched}</span>
        <span>未入力 ${list.length - matched - off}</span><span class="ds-spacer"></span>
        <button class="ds-btn sm" data-act="rec-ask">月末の点検を頼む</button></div>
      <p class="bk-memo">残高と明細を別々に確認します。差額 ＝ 明細残高 − 帳簿残高。帳簿には承認済みの仕訳だけを含みます。未払金は月末に残る支払額を入力します。</p>
      ${missing.length ? `<p class="bk-warn">科目を確認してください（照合対象外）　${esc(missing.join("、"))}</p>` : ""}
      ${list.map((r) => `<article class="bk-rec-row">
        <div class="bk-rec-label"><strong>${esc(r.name)}</strong>
          ${r.pending ? `<div class="bk-warn">月末までの承認待ち ${r.pending}件</div>` : ""}</div>
        <div class="bk-rec-money"><small>帳簿残高</small>${esc(yen(r.book))}</div>
        <div class="bk-rec-money"><small>明細残高</small>${r.actual === null ? "未入力" : esc(yen(r.actual))}</div>
        <div class="bk-rec-money"><small>差額</small>${r.diff === null ? "—" : r.diff === 0 ? '<b class="bk-match">一致</b>' :
          `<b class="bk-low">${r.diff > 0 ? "+" : ""}${esc(yen(r.diff))}</b>`}</div>
        <button class="ds-btn sm" data-act="rec-edit" data-name="${esc(r.name)}">${r.actual === null ? "残高を入力" : "修正"}</button>
        <div class="bk-rec-detail">${detail(r.name)}${movements(r.matching)}${r.basis ? `<span class="bk-memo">${esc(r.basis)}</span>` : ""}</div>
      </article>`).join("")}
    </section>`;
  }

  async function onClick(action, el) {
    const key = ym(), name = el.dataset.name;
    if (action === "rec-ask") {
      return DSUI.chat(`会計帳簿の${key}の月末残高を照合して。差額、承認待ち、二重計上の可能性を調べて、確認事項だけを示して。仕訳や照合記録は変更しないで。`);
    }
    const raw = records.get(key) ?? null;
    const current = raw && Object.hasOwn(raw.items, name) ? raw.items[name] : null;
    async function save(item) {
      const next = structuredClone(raw || { v: 1, month: key, items: {} });
      if (current) (next.history ||= []).push({ name, at: new Date().toISOString(), before: current });
      if (item) next.items = { ...next.items, [name]: item };
      else delete next.items[name];
      try {
        await DayShirube.call("store.set", { group, key, value: next, expected: raw });
      } catch (err) {
        await reload();
        draw();
        throw new Error(`${err.message || err}　閉じて最新の残高を確認してください。`);
      }
      records.set(key, next);
      draw();
    }
    await DSUI.dialog({
      title: `${key}　${name}`, ok: "保存", body: "明細残高を記録します。仕訳は変わりません。",
      fields: [
        { name: "actual", label: "月末の明細残高（円）", value: current?.amount ?? "", required: true, placeholder: "例　12,340" },
        {name:"movements",label:"当月の明細（任意）",type:"textarea",rows:4,
          value:current?.lines ? current.lines.map(x=>[x.date,x.amount,x.memo].join(" ").trim()).join("\n") || "なし" : "",
          hint:"日付 増減額 摘要を1行ずつ。残高が減るときはマイナス。桁区切りなし。取引ゼロは「なし」、空欄は未照合。",
          placeholder:key+"-05 12000 入金例"},
        { name: "basis", label: "確認した資料", value: current?.basis || "", required: true, maxlength: 100, placeholder: "例　月末の利用明細" },
      ],
      more: current ? { label: "未入力に戻す", confirm: "この科目の明細残高を未入力に戻しますか？　履歴は残ります。" } : null,
      onMore: () => save(null),
      onSave: ({ actual, basis, movements }) => {
        const text = actual.normalize("NFKC").trim();
        const amount = Number(text.replaceAll(",", ""));
        if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text) || !Number.isSafeInteger(amount)) throw new Error("残高は円単位の整数で入力してください");
        const lines=BKMovements.parse(movements,key);
        return save({ amount, ...(lines ? {lines} : {}), basis: basis.trim(), at: new Date().toISOString() });
      },
    });
  }
  function review() {
    const r=records.get(ym());
    if(r && (r.v!==1 || r.month!==ym() || !r.items || Object.values(r.items).some(i=>!Number.isSafeInteger(i?.amount))))
      throw Error("月末照合の記録を確認してください");
    return rows();
  }
  return { load, view, rows, keys:()=>[...records.keys()], onClick, review };
};
