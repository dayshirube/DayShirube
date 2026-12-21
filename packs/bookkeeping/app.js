// Bookkeeping pack screen. Settings live in the default store, journal entries in the
// "journal" group, one record per month (key "YYYY-MM").
(async () => {
  const { esc, yen, date } = DSUI;
  const $ = (id) => document.getElementById(id);
  const GROUP = "journal";
  let settings = {}, months = {}, pre = { v: 1, items: [] }, ym = date.today().slice(0, 7), tab = "pending";

  BKGuard.useSettings(()=>settings);
  const closed = book => book?.period_history?.at(-1)?.action === "close";
  await DSUI.theme();

  const year = () => Number(ym.slice(0, 4));
  const yearEntries = (y = year()) => Object.entries(months)
    .filter(([k]) => k.startsWith(y + "-")).flatMap(([, r]) => r.entries || []);
  const upTo = (y, m) => yearEntries(y).filter((e) => e.date <= `${m}-31`);
  const pending = () => Object.values(months).flatMap((r) => r.entries || []).filter((e) => e.status === "pending")
    .sort((a, b) => a.date.localeCompare(b.date));

  function blocked(err) {
    $("view").textContent = "帳簿を開けません。取込中断時はチャットで「帳簿の点検と復旧をして」と依頼し、再読込してください。 " + (err.message || err);
    $("tabs").replaceChildren();
    months = {}; settings = {}; pre = {items:[]};
    $("month").inert = true;
    throw err;
  }
  async function load() {
    try { await readBooks(); } catch(err) { blocked(err); }
  }
  async function readBooks() {
    settings = (await DayShirube.call("store.get")) || {};
    const keys = Object.keys((await DayShirube.call("store.list", { group: GROUP })) || {});
    months = {};
    for (const k of keys) months[k] = (await DayShirube.call("store.get", { group: GROUP, key: k })) || { entries: [] };
    BK.bindChart(settings,months);
    for (const {entries} of Object.values(months)) {
      for (const e of entries || []) if (e.voucher && BKGuard.active(e)) BKGuard.group(entries,e);
    }
    pre = (await DayShirube.call("store.get", { group: "preopening", key: "items" })) || { v: 1, items: [] };
    await subs.load();
    await insights.load();
    await outlook.load();
    await intake.load();
    await evidenceUi.load();
    await reconcileUi.load();
    await settlement.load();
    await stripeCheck.load();
    await integrity.load();
    await returnUi.load();
  }

  // Re-read the month and apply the change to the latest copy, so entries the AI added meanwhile survive.
  // `expected` still guards the short window between this read and the write.
  async function updateMonth(key, change) {
    const raw = await DayShirube.call("store.get", { group: GROUP, key }), latest = raw || { v: 1, schema_version: 2, month: key, entries: [] };
    if (![1,2].includes(latest.schema_version ?? 1)) throw new Error("未対応の帳簿の版です");
    if (closed(latest)) throw new Error(key+" は締め済みです。決算・消費税から解除してください");
    const next = structuredClone(latest);
    change(next);
    BKGuard.startup({...months,[key]:next});
    const opening=BK.openingFor(Object.values(months).flatMap(m=>m.entries || []),settings,Number(key.slice(0,4)));
    next.tax_default ||= BK.taxProfile(settings,key.slice(0,4),months);
    const es = next.entries || [];
    const y=key.slice(0,4);
    const names=new Set([...es.flatMap(e=>[e.dr,e.cr]),...Object.keys(opening),...(latest.account_profile || []).map(a=>a.name)]);
    const profile=BK.accountsOf(settings,y).filter(a=>!BK.ACCOUNTS.includes(a) && names.has(a.name));
    if (profile.length) next.account_profile=profile;
    for (const e of es) if (e.status==="pending" && (!Number.isSafeInteger(e.amount) || e.amount<=0))
      throw new Error("承認待ちの金額は1円以上の整数で指定してください");
    if (es.some((x) => x.fx)) next.v = 2;
    next.index = { count: es.filter((e) => e.status === "ok").length, pending: es.filter((e) => e.status === "pending").length };
    const saved = await DayShirube.call("store.set", { group: GROUP, key, value: next, expected: raw });
    months[key] = saved?.entries ? saved : next;
    BK.bindChart(settings,months);
    await integrity.load();
  }

  const stamp = (e, before) => {
    e.history = (e.history || []).concat([{ at: new Date().toISOString(), by: "screen", before }]);
  };
  const snapshot = (e) => ({ date: e.date, dr: e.dr, cr: e.cr, amount: e.amount, fx: e.fx, tax: e.tax, partner: e.partner, memo: e.memo, status: e.status });

  const duplicate = e => BKGuard.similar(months[e.date.slice(0,7)]?.entries || [],e);
  const eligible = e => BKGuard.known(e) && !closed(months[e.date.slice(0,7)]) && !e.voucher && (e.confidence ?? 0) >= 0.9 && BKGuard.validTax(e) && !e.tax.endsWith("_partial") && !duplicate(e);
  async function approve(list) {
    const byMonth = {};
    for (const e of list) (byMonth[e.date.slice(0, 7)] ||= new Set()).add(e.id);
    if (Object.keys(byMonth).length !== 1) throw new Error("月ごとに承認してください");
    for (const [key, ids] of Object.entries(byMonth)) {
      await updateMonth(key, (r) => {
        for (const id of ids) {
          const x = BKGuard.current(r.entries, list.find(e=>e.id===id));
          if (x.voucher || x.status !== "pending") throw new Error("承認待ちの仕訳を選んでください");
          BKGuard.check(r.entries,x);
          stamp(x,snapshot(x));
          x.status = "ok";
        }
      });
    }
    DSUI.toast(`${list.length}件を帳簿に入れました`);
    draw();
  }

  const accOptions = (date, current) => {
    const options=BK.accountsOf(settings,date.slice(0,4)).map(a=>({value:a.name,label:a.name}));
    if (!options.some(a=>a.value===current)) options.unshift({value:current,label:"未登録・変更してください "+current});
    return options;
  };
  const taxOptions = () => Object.entries(BK.TAX).map(([value, label]) => ({ value, label }));

  async function editVoucher(e,key,audit) {
    const rows=BKGuard.group(months[key].entries,e);
    const posted=e.status==="ok";
    async function commit(fields,reason) {
      await settlement.load();
      if (e.fx_payment && !fields && Object.values(months).some(m=>(m.entries || []).some(x=>
          BKGuard.active(x) && x.fx_payment?.origin===e.fx_payment.origin && x.voucher!==e.voucher &&
          x.fx_payment.remaining_yen<e.fx_payment.remaining_yen)))
        throw new Error("後の外貨決済から順に取り消してください");
      if (rows.some(x=>settlement.used(x.id))) throw new Error("先に消込を解除してください");
      await updateMonth(key,r=>BKGuard.reviseGroup(r.entries,rows,fields,reason.trim()));
      draw();
    }
    const total=rows.reduce((sum,x)=>sum+x.amount,0);
    await DSUI.dialog({
      title:"複合伝票 "+e.voucher, wide:true, body:"借方・貸方 各"+yen(total)+" ／ "+audit,
      ok:posted?"全行を訂正":"全行を承認",
      fields:[
        {name:"date",label:"伝票日付",type:"date",value:e.date,required:true},
        ...rows.flatMap((x,i)=>[
          {row:["dr","cr"].map((k,j)=>({name:k+i,label:(i+1)+"行目 "+(j?"貸方":"借方"),type:"select",options:accOptions(x.date,x[k]),value:x[k]}))},
          {row:[{name:"amount"+i,label:"金額（円）",type:"number",min:1,step:1,value:x.amount,required:true},
            {name:"tax"+i,label:"税区分",type:"select",options:[{value:"",label:"選択してください"},...taxOptions()],required:true,value:x.tax || ""}]},
          {name:"memo"+i,label:"摘要",value:x.memo || ""}
        ]),
        {name:"reason",label:posted?"訂正・取消理由":"重複候補を別取引と確認した理由",required:posted,maxlength:200}
      ],
      more:{label:"全行を取り消す",danger:true,confirm:"この伝票を全行取り消しますか？"},
      onMore:v=>commit(null,v.reason),
      onSave:v=>commit(rows.map((x,i)=>({date:v.date,dr:v["dr"+i],cr:v["cr"+i],amount:v["amount"+i],
        tax:v["tax"+i],memo:v["memo"+i].trim()})),v.reason)
    });
  }
  async function edit(e) {
    const key = e.date.slice(0, 7);
    const audit = [e.id, e.reversed_by && "反対仕訳 "+e.reversed_by, e.reverses && "元仕訳 "+e.reverses, e.corrects && "訂正元 "+e.corrects, e.moved_to && "訂正先 "+e.moved_to,
      ...(e.history || []).map(h=>[h.at,h.by,h.actor,h.reason].filter(Boolean).join(" "))].filter(Boolean).join(" ／ ");
    if (closed(months[key])) return DSUI.dialog({title:key+" 締め済み",body:audit,ok:"閉じる",cancel:false});
    if (!BKGuard.active(e)) return DSUI.dialog({title:e.reverses?"反対仕訳":"取消済み",body:audit,ok:"閉じる",cancel:false});
    if (e.voucher) return editVoucher(e,key,audit);
    async function commit(fields, reason) {
      await settlement.load();
      if (e.fx && settlement.used(e.id)) throw new Error("先に外貨決済の伝票を取り消すか、手動の消込を解除してください");
      if (settlement.used(e.id)) throw new Error("「消込」で対応付けを解除してから訂正してください");
      await updateMonth(key,r=>BKGuard.revise(r.entries,e,fields,reason.trim()));
      draw();
    }
    await DSUI.dialog({
      body: audit,
      title: e.status === "pending" ? "候補を直して承認" : "仕訳の訂正・取消", ok: e.status === "pending" ? "直して承認" : "訂正を記録", wide: true,
      fields: [
        { row: [{ name: "date", label: "発生日（計上日）", type: "date", value: e.date, required: true },
          { name: "amount", label: e.fx ? "確定円額" : "金額（税込）", type: "number", value: e.amount, min: 1, step: 1, required: true, disabled: Boolean(e.fx) }] },
        { row: [{ name: "dr", label: "借方", type: "select", options: accOptions(e.date,e.dr), value: e.dr },
          { name: "cr", label: "貸方", type: "select", options: accOptions(e.date,e.cr), value: e.cr }] },
        { row: [{ name: "tax", label: "税区分", type: "select", options: [{value:"",label:"選択してください"},...taxOptions()], required:true, value: e.tax || "" },
          { name: "partner", label: "取引先", value: e.partner || "" }] },
        {row:[{name:"invoice_date",label:"請求日",type:"date",value:e.invoice_date || ""},
              {name:"paid_date",label:"決済日",type:"date",value:e.paid_date || ""}]},
        {row:[{name:"service_from",label:"提供開始",type:"date",value:e.service_from || ""},
              {name:"service_to",label:"提供終了",type:"date",value:e.service_to || ""}]},
        ...(e.fx ? [{ name: "fxInfo", label: "外貨・換算根拠（金額の訂正はチャットで依頼）", value: BK.fxText(e.fx), disabled: true }] : []),
        { name: "memo", label: "摘要", value: e.memo || "" },
        { name:"reason",label:e.status==="ok" ? "訂正・取消理由" : "重複候補を別取引と確認した理由",required:e.status==="ok",maxlength:200 },
      ],
      more: { label:"取り消す", danger:true, confirm:"この仕訳を取り消しますか？　元の仕訳と履歴は残ります。" },
      onMore: v=>commit(null,v.reason),
      onSave: async v=>{
        if (v.date.slice(0,7)!==key) throw new Error("月を変更する場合は、元の仕訳を理由付きで取り消し、正しい月に別途登録してください");
        if (Boolean(v.service_from)!==Boolean(v.service_to) || v.service_from>v.service_to)
          throw new Error("提供期間の開始日と終了日を確認してください");
        await commit({ date:v.date, invoice_date:v.invoice_date, paid_date:v.paid_date, service_from:v.service_from, service_to:v.service_to, amount:e.fx ? e.amount : v.amount, dr:v.dr, cr:v.cr, tax:v.tax, partner:v.partner.trim(), memo:v.memo.trim() },v.reason);
      },
    });
  }

  const dayHtml = (d) => esc(d.slice(0, 4) === date.today().slice(0, 4) ? date.md(d) : d.replaceAll("-", "/"));
  const pairHtml = (e) => `<span class="bk-pair">${esc(e.dr)}<span class="bk-arrow">／</span>${esc(e.cr)}</span>`;
  const scheduleText = e => [e.contract && "契約 "+e.contract, e.invoice_date && "請求 "+e.invoice_date,
    e.paid_date && "決済 "+e.paid_date, e.service_from && "提供 "+e.service_from+"〜"+e.service_to].filter(Boolean).join(" ／ ");
  const memoHtml = (e) => `${scheduleText(e)?`<div class="bk-memo">${esc(scheduleText(e))}</div>`:""}${e.voucher ? `<div class="bk-memo">伝票 ${esc(e.voucher)}・${esc(e.part)}/${esc(e.parts)}</div>` : ""}${e.reversed_by ? "反対仕訳あり ／ " : ""}${esc(e.memo || "")}${e.fx ? `<div class="bk-memo">${esc(BK.fxText(e.fx))}</div>` : ""}${e.partner ? `<div class="bk-memo">${esc(e.partner)}</div>` : ""}`;

  // Stripe monthly totals from the stripe-sales extension -> candidates keyed by `ext`.
  const extLine = (c) => Object.values(months).flatMap((r) => r.entries || []).find((x) => x.ext === c.ext && BKGuard.active(x));
  function stripeState(c) {
    const cur = extLine(c);
    if (!cur) return ["new", "未取り込み"];
    if (cur.dr !== c.dr || cur.cr !== c.cr) return ["differs", "借方・貸方に差あり"];
    if (cur.amount === c.amount) return ["same", cur.status === "ok" ? "承認済み" : "承認待ち"];
    return cur.status === "pending" ? ["update", "金額が変わった"] : ["differs", `承認済みと差あり（${yen(cur.amount)}）`];
  }
  async function importStripe(m, cands, source = "stripe") {
    const now = new Date().toISOString();
    await updateMonth(m, (r) => {
      r.entries ||= [];
      const ids = new Set(r.entries.map((x) => x.id));
      if (source==="stripe") {
        for (const e of r.entries.filter(x=>BKGuard.active(x) && x.ext?.startsWith("stripe:"+m+":"))) {
          const expected=cands.find(x=>x.ext===e.ext);
          if (!expected || expected.dr!==e.dr || expected.cr!==e.cr ||
              (e.status==="ok" && expected.amount!==e.amount))
            throw new Error("Stripeの既存仕訳と集計が異なります。元の仕訳を確認してください");
        }
      }
      for (const c of cands) {
        const cur = r.entries.find((x) => x.ext === c.ext && BKGuard.active(x));
        if (!cur) {
          let n = 1, id;
          while (ids.has(id = `j-${c.date.replaceAll("-", "")}-${String(n).padStart(3, "0")}`)) n++;
          ids.add(id);
          r.entries.push({ evidence: "", ...c, id, source, status: "pending", history: [{ at: now, by: source, before: null }] });
        } else if (cur.status === "pending" && cur.amount !== c.amount) {
          cur.history = (cur.history || []).concat([{ at: now, by: source, before: { amount: cur.amount, memo: cur.memo } }]);
          Object.assign(cur, { amount: c.amount, memo: c.memo });
        }
      }
    });
  }
  async function fillStripe(refresh = false) {
    const el = $("bkStripe"), m = ym;
    if (!el) return;
    const res = await BKStripe.month(m, refresh);
    if (!el.isConnected || m !== ym || !res || ["outside", "disabled", "invalid"].includes(res.state)) return;
    if (res.state !== "ok") {
      el.innerHTML = `<div class="ds-card"><div class="ds-h">Stripe の売上</div><p class="ds-muted">集計を取得できませんでした（${esc(res.state)}）。しばらくして開き直してください</p></div>`;
      return;
    }
    const t = res.totals || {}, cands = BK.stripeEntries(m, t);
    const open = m >= date.today().slice(0, 7);
    const states = cands.map(stripeState);
    const missing = (months[m]?.entries || []).some(e => BKGuard.active(e) &&
      e.ext?.startsWith("stripe:" + m + ":") && !cands.some(c => c.ext === e.ext));
    const mismatch = missing || states.some(([k]) => k === "differs");
    const todo = !open && !mismatch && states.some(([k]) => k === "new" || k === "update");
    el.innerHTML = `<div class="ds-card"><div class="ds-bar"><div class="ds-h">Stripe の売上（${esc(m)}）</div><span class="ds-spacer"></span>
        <button type="button" class="ds-btn sm" data-act="stripe-refresh">明細を再取得</button>
        ${todo ? `<button type="button" class="ds-btn primary sm" data-act="stripe-import">仕訳の候補にする</button>` : ""}</div>
      ${cands.length ? `<table class="ds-table"><tbody>${cands.map((c, i) => `<tr><td>${pairHtml(c)}</td><td class="bk-num">${esc(yen(c.amount))}</td>
        <td class="bk-hide-sm ${states[i][0] === "differs" ? "bk-low" : "ds-muted"}">${esc(open ? "月の途中" : states[i][1])}</td></tr>`).join("")}</tbody></table>`
        : `<p class="ds-muted">この月の決済はありません</p>`}
      ${mismatch ? `<p class="bk-warn">既存仕訳と集計が異なります。仕訳帳とStripeの明細を確認してください。</p>` : ""}
      ${t.fees == null ? `<p class="bk-warn">手数料は Stripe の明細待ちです。あとで開き直すと加わります</p>` : ""}
      <p class="bk-note">${open ? "月が終わったら候補にできます。" : ""}Stripe から銀行への入金は、口座の明細で「普通預金／Stripe残高」として記帳します。集計 ${esc(res.checked || "")}</p></div>`;
    el.dataset.month = m;
    el.dataset.candidates = JSON.stringify(cands);
  }

  function viewPending() {
    return `<div class="ds-bar"><button class="ds-btn sm" data-act="ask-period">契約を期間で配分</button>
      <span class="bk-memo">前受・前払や年をまたぐ契約の仕訳案をチャットで確認</span></div><div id="bkStripe"></div>` + viewPendingList();
  }
  function viewPendingList() {
    const list = pending();
    if (!list.length) {
      return `<div class="ds-card">${DSUI.empty({ title: "承認待ちはありません", body: "明細の CSV・レシート・Stripe の売上をチャットで渡すと、AI が仕訳の候補をここに並べます", button: { label: "取り込みを頼む", data: { act: "ask-import" } } })}</div>`;
    }
    const sure = {};
    for (const e of list.filter(eligible)) sure[e.date.slice(0,7)] = (sure[e.date.slice(0,7)] || 0) + 1;
    return `<div class="ds-card"><div class="ds-bar"><b>${list.length}件</b><span class="ds-muted">確信度の低いものから見てください</span><span class="ds-spacer"></span>
      ${Object.entries(sure).map(([m,n])=>`<button type="button" class="ds-btn primary sm" data-act="approve-sure" data-month="${esc(m)}">${esc(m)} 確信度の高い ${n}件を承認</button>`).join("")}</div>
      <div class="bk-scroll"><table class="ds-table"><thead><tr><th>日付</th><th>借方／貸方</th><th>摘要</th><th class="bk-num">金額</th><th class="bk-hide-sm">税区分</th><th></th></tr></thead><tbody>
      ${list.slice().sort((a, b) => (a.confidence ?? 0) - (b.confidence ?? 0)).map((e) => `<tr>
        <td>${dayHtml(e.date)}</td><td>${pairHtml(e)}</td>
        <td>${memoHtml(e)}${e.allocation ? `<div class="bk-memo">事業 ${esc(Number(e.allocation.ratio)*100)}%　${esc(e.allocation.basis)}${e.allocation.effective ? esc("（"+e.allocation.effective+"から）") : ""}</div>` : ""}
          ${typeof e.tax==="string" && e.tax.endsWith("_partial") && BKGuard.validTax(e) ? `<div class="bk-warn">未登録仕入・${BK.credit(e)}%控除。保存要件と上限を確認して個別承認</div>` : ""}
          ${BKGuard.known(e) ? "" : `<div class="bk-warn">未登録の科目を「直す」で変更してください</div>`}${BKGuard.validTax(e) ? "" : `<div class="bk-warn">「直す」で日付・税区分・仕入先を確認</div>`}${duplicate(e) ? `<div class="bk-warn">重複候補 ${esc(duplicate(e).id)}・要確認</div>` : ""}${e.note ? `<div class="bk-memo bk-low">${esc(e.note)}</div>` : ""}</td>
        <td class="bk-num">${esc(yen(e.amount))}</td><td class="bk-hide-sm">${esc(BK.TAX[e.tax] || "")}</td>
        <td><div class="bk-actions"><button type="button" class="ds-btn sm ghost" data-act="edit" data-id="${esc(e.id)}">${e.voucher ? "伝票を確認" : "直す"}</button>
          <button type="button" class="ds-btn sm" data-act="approve" ${e.voucher || !BKGuard.known(e) || closed(months[e.date.slice(0,7)]) || !BKGuard.validTax(e) || duplicate(e) ? "disabled" : ""} data-id="${esc(e.id)}">承認</button></div></td></tr>`).join("")}
      </tbody></table></div></div>`;
  }

  function viewJournal() {
    const list = (months[ym]?.entries || []).filter((e) => e.status !== "pending").sort((a, b) => a.date.localeCompare(b.date));
    if (!list.length) return `<div class="ds-card">${DSUI.empty({ title: "この月の仕訳はまだありません", body: "承認した仕訳がここに並びます" })}</div>`;
    return `<div class="ds-card bk-scroll"><table class="ds-table"><thead><tr><th>日付</th><th>借方／貸方</th><th>摘要</th><th class="bk-num">金額</th><th class="bk-hide-sm">税区分</th></tr></thead><tbody>
      ${list.map((e) => `<tr class="bk-row${e.status === "void" ? " void" : ""}" data-act="edit" data-id="${esc(e.id)}">
        <td>${dayHtml(e.date)}</td><td>${pairHtml(e)}</td><td>${memoHtml(e)}</td>
        <td class="bk-num">${esc(yen(e.amount))}</td><td class="bk-hide-sm">${esc(BK.TAX[e.tax] || "")}</td></tr>`).join("")}
      </tbody></table><p class="bk-note">確定後の取消は反対仕訳で相殺します。行を押すと理由と履歴を確認できます。</p></div>`;
  }

  // Start-up costs paid before the opening day: review items, then book one line on the opening day.
  function viewPreopening() {
    const start = settings.business?.start_date;
    const items = (pre.items || []).slice().sort((a, b) => a.date.localeCompare(b.date));
    if (!items.length) return `<div class="ds-card">${DSUI.empty({ title: "開業費の明細はまだありません", body: start ? `${start} より前の事業の支払いを、口座の明細から取り込むとここに並びます` : "「決算・消費税」→「事業の設定」で開業日を決めると使えます" })}</div>`;
    const kept = items.filter((i) => i.status !== "void");
    const entry = BK.preopeningEntry(items, start), cur = entry && extLine(entry);
    const byAcc = {};
    for (const i of kept) byAcc[i.account] = (byAcc[i.account] || 0) + Number(i.amount);
    const state = !entry ? "" : !cur ? "未作成" : cur.amount === entry.amount ? (cur.status === "ok" ? "承認済み" : "承認待ち") : cur.status === "pending" ? "金額が変わった" : `承認済みと差あり（${yen(cur.amount)}）`;
    return `<div class="ds-kpis"><div class="ds-kpi"><span>開業費</span><b>${esc(yen(entry?.amount || 0))}</b></div>
        ${Object.entries(byAcc).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="ds-kpi"><span>${esc(k)}</span><b>${esc(yen(v))}</b></div>`).join("")}</div>
      <div class="ds-card"><div class="ds-bar"><div class="ds-h">開業日（${esc(start || "未設定")}）の仕訳</div><span class="ds-muted">${esc(state)}</span><span class="ds-spacer"></span>
        ${entry && (!cur || (cur.status === "pending" && cur.amount !== entry.amount)) ? `<button type="button" class="ds-btn primary sm" data-act="pre-book">開業費／事業主借 ${esc(yen(entry.amount))} を承認待ちに</button>` : ""}</div>
        <p class="bk-note">開業前に事業のために払った費用です。経費にする年と額は決算のときに決めます（任意償却）。事業でないものは「除く」で外します。</p></div>
      <div class="ds-card bk-scroll"><table class="ds-table"><thead><tr><th>日付</th><th class="bk-hide-sm">科目</th><th>摘要</th><th class="bk-num">金額</th><th></th></tr></thead><tbody>
      ${items.map((i) => `<tr class="${i.status === "void" ? "bk-row void" : ""}"><td>${esc(date.md(i.date))}</td><td class="bk-hide-sm">${esc(i.account)}</td>
        <td><div class="bk-memo bk-show-sm">${esc(i.account)}</div>${esc(i.memo || "")}${i.note ? `<div class="bk-memo bk-low">${esc(i.note)}</div>` : ""}</td><td class="bk-num">${esc(yen(i.amount))}</td>
        <td><button type="button" class="ds-btn sm ghost" data-act="pre-toggle" data-ext="${esc(i.ext)}">${i.status === "void" ? "戻す" : "除く"}</button></td></tr>`).join("")}
      </tbody></table></div>`;
  }
  async function updatePre(change) {
    const raw = await DayShirube.call("store.get", { group: "preopening", key: "items" }), latest = raw || { v: 1, items: [] };
    const next = structuredClone(latest);
    change(next);
    next.index = { count: (next.items || []).filter((i) => i.status !== "void").length };
    await DayShirube.call("store.set", { group: "preopening", key: "items", value: next, expected: raw });
    pre = next;
  }

  const TYPE_LABEL = { asset: "資産", liability: "負債", equity: "資本", revenue: "収益", expense: "費用", unknown: "科目の一覧に無い" };
  function viewTrial() {
    const rows = BK.trial(upTo(year(), ym), settings, year(), BK.openingFor(Object.values(months).flatMap((r) => r.entries || []), settings, year()));
    if (!rows.length) return `<div class="ds-card">${DSUI.empty({ title: "まだ集計する仕訳がありません" })}</div>`;
    const groups = Object.keys(TYPE_LABEL).map((t) => [t, rows.filter((r) => r.type === t)]).filter(([, rs]) => rs.length);
    return `<div class="ds-card bk-scroll"><p class="ds-muted">${year()}年1月〜${Number(ym.slice(5))}月末の残高</p><table class="ds-table"><tbody>
      ${groups.map(([t, rs]) => `<tr class="ds-day"><td colspan="2">${esc(TYPE_LABEL[t])}</td></tr>
        ${rs.map((r) => `<tr><td>${esc(r.name)}<div class="bk-memo">${esc([r.subaccount,r.report_field].filter(Boolean).join(" ／ "))}</div></td><td class="bk-num">${esc(yen(r.balance))}</td></tr>`).join("")}`).join("")}
      </tbody></table></div>`;
  }

  function periodPanel() {
    const book = months[ym], locked = closed(book);
    const count = book?.entries.filter(e=>e.status==="pending").length || 0;
    const history = book?.period_history || [];
    return `<section class="ds-card"><div class="ds-bar">
      <div class="ds-h">${esc(ym)}　${locked?"締め済み":"未締め"}</div><span class="ds-spacer"></span>
      <button class="ds-btn sm" data-act="period" ${count && !locked?"disabled":""}>${locked?"締めを解除":"この月を締める"}</button></div>
      <p class="bk-memo">${count?`承認待ち${count}件を先に確認してください。`:"締めた月は仕訳の取込・承認・訂正を停止します。"}</p>
      ${history.length?`<details><summary>締め・解除の履歴（${history.length}件）</summary>
        ${history.slice().reverse().map(e=>`<p class="bk-memo">${esc(new Date(e.at).toLocaleString("ja-JP"))}　${e.action==="close"?"締め":"解除"}　${esc(e.actor||e.by)}　${esc(e.reason)}</p>`).join("")}</details>`:""}</section>`;
  }
  async function changePeriod() {
    const key = ym, raw = months[key] || null, locked = closed(raw);
    const label = locked ? "締めを解除" : "この月を締める";
    await DSUI.dialog({title:key+" "+label, ok:label,
      fields:[{name:"reason",label:locked?"解除の理由":"締めの確認内容",required:true}],
      onSave:async v=>{
        const reason=v.reason.trim();
        if (!reason) throw new Error("理由を記入してください");
        const next=structuredClone(raw || {entries:[]});
        if (!locked && next.entries.some(e=>e.status==="pending")) throw new Error("承認待ちが残っています");
        (next.period_history ||= []).push({action:locked?"reopen":"close",by:"screen",at:new Date().toISOString(),reason});
        await DayShirube.call("store.set",{group:GROUP,key,value:next,expected:raw});
        await load();
        draw();
      }});
  }

  function viewClosing() {
    const y = year(), es = yearEntries(y);
    const p = BK.pl(es, settings, y), c = BK.ctax(es, settings, y, months);
    const b = c.periods.at(-1) || {};
    return `<div class="ds-bar"><button class="ds-btn sm" data-act="monthly">月末点検を開く</button><span class="bk-memo">未解決の項目を確認してタスクにする</span></div>${periodPanel()}${integrity.card()}<div class="ds-kpis">
        <div class="ds-kpi"><span>売上</span><b>${esc(yen(p.revenueTotal))}</b></div>
        <div class="ds-kpi"><span>経費</span><b>${esc(yen(p.expenseTotal))}</b></div>
        <div class="ds-kpi"><span>所得（控除前）</span><b>${esc(yen(p.profit))}</b></div>
        <div class="ds-kpi"><span>消費税の目安</span><b>${c.total===null ? "保留" : esc(yen(c.total))}</b></div></div>
      <section class="ds-card">
        <div class="ds-h">帳簿と証憑の保存</div>
        <div class="ds-bar">
          <button class="ds-btn sm" data-act="book-backup">全期間をバックアップ</button>
          <button class="ds-btn sm" data-act="owner-mode">Macの本人確認を相談</button>
          <button class="ds-btn sm" data-act="book-migrate">旧帳簿の移行を点検</button>
          <button class="ds-btn sm" data-act="book-protect">復旧鍵と別媒体を点検</button>
          <button class="ds-btn sm" data-act="book-verify">保存内容を検証</button>
          <button class="ds-btn sm primary" data-act="book-export">${y}年のCSVを出力</button>
          <button class="ds-btn sm" data-act="book-pdf">${y}年のCSV・PDFを出力</button>
        </div>
        <p class="bk-memo">チャットに依頼文を作ります。バックアップは暗号化されます。CSVとPDFはこのPCに平文で保存し、証憑の原本は含めません。</p>
      </section>
      <section class="ds-card">
        <div class="ds-bar"><div class="ds-h">税務調査資料</div><span class="ds-spacer"></span>
          <button class="ds-btn sm" data-act="book-audit">${y}年の税務調査資料を作る</button></div>
        <p class="bk-memo">帳簿・証憑台帳・固定資産・消費税設定・家事按分・月締め履歴・規程を、検索できる目次と一緒にこのPCへ保存します。平文の資料です。原本ZIPは追加で選べます。</p>
      </section>
      <section class="ds-card">
        <div class="ds-bar"><div class="ds-h">銀行明細の家事按分</div><span class="ds-spacer"></span>
          <button class="ds-btn sm" data-act="book-ratio">割合の変更を相談</button></div>
        <p class="bk-memo">取引日に有効な割合を使います。変更する場合は、適用開始日と根拠を残します。</p>
        ${(settings.rules || []).filter(r=>Array.isArray(r.ratio_history)).map(r=>`<details><summary>${esc(r.match)}（${r.ratio_history.length}件）</summary>
          ${r.ratio_history.map(h=>`<p class="bk-memo">${esc(h.effective)}から　${esc(Number(h.ratio)*100)}%　${esc(h.basis)}</p>`).join("")}</details>`).join("")}
      </section>
      <div class="ds-card bk-scroll"><div class="ds-h">${y}年分の損益計算書</div><table class="ds-table"><tbody>
        ${p.revenue.map((r) => `<tr><td>${esc(r.name)}<div class="bk-memo">${esc([r.subaccount,r.report_field].filter(Boolean).join(" ／ "))}</div></td><td class="bk-num">${esc(yen(r.balance))}</td></tr>`).join("")}
        <tr class="bk-total"><td>売上の計</td><td class="bk-num">${esc(yen(p.revenueTotal))}</td></tr>
        ${p.expense.map((r) => `<tr><td>${esc(r.name)}<div class="bk-memo">${esc([r.subaccount,r.report_field].filter(Boolean).join(" ／ "))}</div></td><td class="bk-num">${esc(yen(r.balance))}</td></tr>`).join("")}
        <tr class="bk-total"><td>経費の計</td><td class="bk-num">${esc(yen(p.expenseTotal))}</td></tr>
        <tr class="bk-total"><td>差引金額（青色申告特別控除前の所得）</td><td class="bk-num">${esc(yen(p.profit))}</td></tr>
      </tbody></table></div>
      <div class="ds-card"><div class="ds-bar"><div class="ds-h">消費税（${esc(c.methodName)}）</div><span class="ds-spacer"></span>
        <button type="button" class="ds-btn sm ghost" data-act="settings">事業の設定</button></div>
        ${c.periods.map(t=>`<p class="bk-memo">${esc(t.effective)}から　${t.tax_status==="exempt"?"免税":"課税"}（${esc(BK.METHODS[t.tax_method])}）${t.invoice_date?"　登録日 "+esc(t.invoice_date):""}</p>`).join("")}
        ${c.total===null ? "" : `<table class="ds-table"><tbody>
          <tr><td>課税売上（税込 10%／8%）</td><td class="bk-num">${esc(yen(c.sum.sale10))}／${esc(yen(c.sum.sale8))}</td></tr>
          <tr><td>課税標準額</td><td class="bk-num">${esc(yen(c.base))}</td></tr>
          <tr><td>売上の消費税（国税）</td><td class="bk-num">${esc(yen(c.salesTax))}</td></tr>
          ${c.method==="honsoku" ? `<tr><td>仕入税額（国税・控除分）</td><td class="bk-num">${esc(yen(c.buyTax))}</td></tr>` : ""}
          <tr><td>納める国税／地方消費税</td><td class="bk-num">${esc(yen(c.national))}／${esc(yen(c.local))}</td></tr>
        </tbody></table>`}
        ${c.warn.map((w) => `<p class="bk-warn">${esc(w)}</p>`).join("")}
        <p class="bk-note">税込経理での目安です。${b.invoice_no ? "" : "インボイスの登録番号が未設定です。"}申告の前に、作成コーナーの計算と突き合わせてください。</p></div>`;
  }

  async function editSettings() {
    const y = year();
    const periods = BK.taxPeriods(BK.taxProfile(settings,y,months),y);
    const b = {...settings.business, invoice_no:"", invoice_date:"", tax_method:"", ...periods.at(-1)};
    await DSUI.dialog({
      title: "事業の設定", ok: "保存",
      fields: [
        { row: [{ name: "name", label: "屋号", value: b.name || "" }, { name: "start_date", label: "開業日", type: "date", value: b.start_date || "" }] },
        { row: [{name:"effective",label:y+"年の適用開始日",type:"date",value:b.effective || y+"-01-01"},
          {name:"invoice_date",label:"インボイス登録日",type:"date",value:b.invoice_date || ""}] },
        { name: "invoice_no", label: "インボイスの登録番号", value: b.invoice_no || "", pattern: "^(T\\d{13})?$", hint: "T と13桁の数字" },
        { group:"3割特例の確認（2027・2028年分）",open:b.tax_method==="3wari",fields:[
          {name:"base_sales",label:"基準期間の課税売上高（円）",value:b.base_sales ?? "",pattern:"[0-9]*",hint:"0円の場合も0を入力"},
          {name:"three_eligible",label:"登録を機に免税から課税になった個人で、適用除外がないこと",type:"select",
            value:b.three_eligible===true?"yes":"",options:[{value:"",label:"未確認・対象外"},{value:"yes",label:"確認済み"}]}]},
        { row: [{ name: "tax_method", label: y+"年の消費税の計算", type: "select", value: b.tax_method,
            options: [{value:"",label:"選択してください"},...Object.entries(BK.METHODS).map(([value, label]) => ({ value, label }))] },
          { name: "kani_type", label: y+"年の簡易課税の事業区分", type: "select", value: String(b.kani_type || 5),
            options: [1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: `第${n}種` })) }] },
      ],
      onSave: async (v) => {
        const raw = await DayShirube.call("store.get"), latest = raw || {};
        if (JSON.stringify(latest.tax_by_year?.[y])!==JSON.stringify(settings.tax_by_year?.[y]))
          throw new Error("税務設定が更新されました。開き直してください");
        const period = {effective:v.effective, tax_method:v.tax_method, kani_type:Number(v.kani_type),
          three_eligible:v.three_eligible==="yes", base_sales:String(v.base_sales ?? "").trim()==="" ? null : Number(v.base_sales),
          tax_status:v.tax_method==="menzei"?"exempt":"taxable",invoice_no:v.invoice_no.trim(),invoice_date:v.invoice_date || ""};
        if (!BK.taxPeriods({periods:[period]},y).length) throw new Error("対象年の適用開始日と計算方式を指定してください");
        const timeline = [...periods.filter(t=>t.effective!==period.effective),period].sort((a,b)=>a.effective.localeCompare(b.effective));
        const tax_history = [...(latest.tax_history || []),{year:y,at:new Date().toISOString(),before:periods,after:timeline}];
        const next = { v: 1, ...latest, business: { ...(latest.business || {}), name: v.name.trim(), start_date: v.start_date || "" },
          tax_history, tax_by_year: { ...latest.tax_by_year, [y]: { ...timeline.at(-1), periods:timeline } } };
        await DayShirube.call("store.set", { value: next, expected: raw });
        settings = BK.bindChart(next,months);
        draw();
      },
    });
  }

  const integrity = BKIntegrity({ settings: () => settings, year, reload: load, draw: () => draw(),
    allEntries: () => Object.values(months).flatMap((r) => r.entries || []),
    check: (next) => BKGuard.startup(months, next) });
  const returnUi = BKReturnView({ reload: load, settings: () => settings, months: () => months, year, seal: () => integrity.state(), draw: () => draw(),
    allEntries: () => Object.values(months).flatMap((r) => r.entries || []) });
  const stripeCheck = BKStripeView({ settings:()=>settings, all:()=>Object.values(months).flatMap(r=>r.entries||[]), month:()=>ym, draw, reload:load });
  const settlement = BKSettlement({ settings:()=>settings, all:()=>Object.values(months).flatMap(r=>r.entries||[]), month:()=>ym, draw, reload:load });
  const reconcileUi = BKReconcile({ settings: () => settings, ym: () => ym, draw, reload: load,
    allEntries: () => Object.values(months).flatMap((r) => r.entries || []) });
  const bsUi = BKBalance({ settings: () => settings, year, ym: () => ym, openingPanel: () => integrity.openingPanel(),
    allEntries: () => Object.values(months).flatMap((r) => r.entries || []) });
  const assetsUi = BKAssets({ settings: () => settings, setSettings: (v) => { settings = BK.bindChart(v,months); }, extLine, months:()=>months, year, draw: () => draw(), merge: importStripe });
  const ledgerUi = BKLedger({ settings: () => settings, year, draw: () => draw(),
    allEntries: () => Object.values(months).flatMap((r) => r.entries || []) });
  const evidenceUi = BKEvidence({ settings: () => settings, year, ym: () => ym, draw: () => draw(),
    allEntries: () => Object.values(months).flatMap((r) => r.entries || []),
    preopening: () => (pre.items || []).filter((i) => i.ext).map((i) => ({
      ...i, id: "pre:" + i.ext, ext: "", dr: i.account, cr: "開業準備", preparation: true,
    })),
    // A line that needs no receipt (e.g. a bank fee shown on the statement). The reason goes to the history.
    skip: (e, reason) => updateMonth(e.date.slice(0, 7), (r) => {
      const x = r.entries.find((y) => y.id === e.id);
      if (x) { stamp(x, { receipt_skip: x.receipt_skip || "" }); x.history[x.history.length - 1].reason = reason; x.receipt_skip = reason; }
    }) });
  const insights = BKInsightsView({
    read:()=>({ym,settings,all:Object.values(months).flatMap(m=>m.entries||[]),items:evidenceUi.items()}),
    reload:async()=>{await load();draw();},draw
  });
  const subs = BKSubscriptionView({
    current:()=>ym, settings:()=>settings, all:()=>Object.values(months).flatMap(m=>m.entries||[]),
    reload:async()=>{await load();draw();}, draw
  });
  const inbox=BKInbox({read:()=>({ym,settings,subscriptions:subs.record(),all:Object.values(months).flatMap(m=>m.entries||[]),pre:pre.items||[],items:evidenceUi.items()}),
    go:v=>{tab=v;draw();},reload:async()=>{await load();draw();}});
  const intake=BKIntake({month:()=>ym,draw});
  const outlook=BKOutlookView({year,draw,reload:async()=>{await load();draw();},go:v=>{tab=v;draw();},
    read:()=>({settings,months,all:Object.values(months).flatMap(m=>m.entries||[]),subscriptions:subs.record(),
      reconcile:reconcileUi.rows,reconciled:reconcileUi.keys,settle:settlement.review,
      filing:returnUi.review,record:returnUi.recordOf})});
  const monthUi = BKMonthView({
    current:()=>ym, go:v=>{tab=v;draw();}, reload:async()=>{await load();draw();},
    read:()=>BKMonthCheck.collect({ym,settings,subscriptions:subs.record(),all:Object.values(months).flatMap(m=>m.entries||[]),
      pre:pre.items||[],items:evidenceUi.items(),rows:reconcileUi.review(),
      settlements:settlement.review(),filings:returnUi.review(year())})
  });
  const tabsUi = DSUI.tabs($("tabs"), { items: [], value: tab, groups: [
    { label: "記帳", values: ["pending", "intake", "journal", "evidence"] },
    { label: "照合", values: ["settle", "reconcile", "stripe", "monthly"] },
    { label: "経営", values: ["insights", "cash", "subscriptions", "estimate"] },
    { label: "帳票", values: ["ledger", "trial", "bs"] },
    { label: "決算・申告", values: ["assets", "preopening", "closing", "return"] }
  ], onChange: (v) => { tab = v; draw(); } });
  function draw() {
    const n = pending().length;
    tabsUi.set(tab, [{ value: "pending", label: "承認待ち", count: n || null }, { value: "journal", label: "仕訳帳" },
      { value: "insights", label: "分析" }, { value:"intake", label:"受信箱" }, { value:"cash", label:"資金繰り" }, { value:"estimate", label:"税金概算" }, { value: "ledger", label: "元帳・検索" }, { value: "evidence", label: "証憑" }, { value: "settle", label: "消込" }, { value: "reconcile", label: "月末照合" }, { value: "subscriptions", label: "サブスク" }, { value: "monthly", label: "月末点検" }, { value: "stripe", label: "Stripe照合" }, { value: "trial", label: "試算表" }, { value: "bs", label: "貸借対照表" }, { value: "assets", label: "固定資産" }, { value: "closing", label: "決算・消費税" }, { value: "return", label: "申告" },
      ...((pre.items || []).length || settings.business?.start_date ? [{ value: "preopening", label: "開業費" }] : [])]);
    $("status").textContent = settings.business?.name || "";
    try {
      if (["trial","closing","ledger","bs","reconcile","stripe","return"].includes(tab))
        BK.openingFor(Object.values(months).flatMap(m=>m.entries || []),settings,year());
    } catch (err) {
      if (!err.carry) throw err;
      $("view").innerHTML = '<section class="ds-card" role="alert"><div class="ds-h">繰越を保留しています</div><p>'+esc(err.message)+'</p></section>';
      return;
    }
    $("view").innerHTML = integrity.banner() + { pending: viewPending, journal: viewJournal, settle: settlement.view, reconcile: reconcileUi.view, intake:intake.view, cash:outlook.cash, estimate:outlook.tax, insights:insights.view, subscriptions:subs.view, monthly:monthUi.view, stripe: stripeCheck.view, trial: viewTrial, closing: viewClosing, return: returnUi.view, preopening: viewPreopening, assets: assetsUi.view, bs: bsUi.view, ledger: ledgerUi.view, evidence: evidenceUi.view }[tab]();
    if (tab === "pending") fillStripe();
    if (tab === "stripe") stripeCheck.mount();
    if (tab === "settle") settlement.mount();
    if (tab === "ledger") ledgerUi.mount();
    if (tab === "insights") insights.mount();
    if (tab === "monthly") {
      $("view").insertAdjacentHTML("afterbegin",'<div id="bk-inbox" data-monthly="1"></div>');
      monthUi.mount();
    }
    if(tab==="intake"||tab==="monthly")inbox.mount().catch(()=>DSUI.toast("受信箱を再読込してください",{kind:"warn"}));
  }

  // The chat AI may press these for the person: they only change the view or open the correction dialog,
  // whose saving still needs the person's own press (journal store). Everything else needs a real press.
  const AI_PRESS = new Set(["ret-step", "edit"]);
  $("view").addEventListener("click", async (ev) => {
    const el = ev.target.closest("[data-act]"); if (!el) return;
    if (!ev.isTrusted && !AI_PRESS.has(el.dataset.act)) return;
    const all = Object.values(months).flatMap((r) => r.entries || []);
    const e = all.find((x) => x.id === el.dataset.id);
    try {
      if (el.dataset.act.startsWith("intake-")) await intake.click(el);
      else if (el.dataset.act.startsWith("out-")) await outlook.click(el);
      else if (el.dataset.act.startsWith("ins-")) await insights.click(el);
      else if (el.dataset.act.startsWith("sub-")) await subs.click(el);
      else if (el.dataset.act==="monthly") { tab="monthly"; draw(); }
      else if (el.dataset.act.startsWith("asset-")) await assetsUi.onClick(el.dataset.act, el);
      else if (el.dataset.act.startsWith("st-")) await stripeCheck.click(el);
      else if (el.dataset.act.startsWith("link-")) await settlement.click(el);
      else if (el.dataset.act.startsWith("rec-")) await reconcileUi.onClick(el.dataset.act, el);
      else if (/^(seal|opening)-/.test(el.dataset.act)) await integrity.click(el.dataset.act);
      else if (el.dataset.act.startsWith("ret-")) await returnUi.click(el.dataset.act, el);
      else if (el.dataset.act.startsWith("ev-")) await evidenceUi.onClick(el.dataset.act, el);
      else if (el.dataset.act === "approve" && e) await approve([e]);
      else if (el.dataset.act === "approve-sure") await approve(pending().filter(x=>eligible(x) && x.date.slice(0,7)===el.dataset.month));
      else if (el.dataset.act === "edit" && e) await edit(e);
      else if (el.dataset.act === "period") await changePeriod();
      else if (el.dataset.act === "settings") await editSettings();
      else if (el.dataset.act === "pre-toggle") {
        await updatePre((r) => { const i = r.items.find((x) => x.ext === el.dataset.ext); if (i) { stamp(i, { status: i.status }); i.status = i.status === "void" ? "ok" : "void"; } });
        draw();
      } else if (el.dataset.act === "pre-book") {
        const entry = BK.preopeningEntry(pre.items, settings.business?.start_date);
        if (entry) { await importStripe(entry.date.slice(0, 7), [entry], "preopening"); DSUI.toast("開業費の仕訳を承認待ちに入れました"); }
        draw();
      }
      else if (el.dataset.act === "stripe-refresh") await fillStripe(true);
      else if (el.dataset.act === "stripe-import") {
        const box = $("bkStripe");
        const month=box.dataset.month;
        const displayed=box.dataset.candidates;
        const res=await BKStripe.month(month,true);
        if (!box.isConnected || !el.isConnected || ym!==month) return;
        if (res?.state !== "ok") throw new Error("Stripe の集計を読み直せませんでした");
        const next=BK.stripeEntries(month,res.totals || {});
        if (JSON.stringify(next)!==displayed) {
          await fillStripe();
          return DSUI.toast("Stripeの集計が変わりました。再確認してください");
        }
        await importStripe(month,next);
        DSUI.toast("Stripe の売上を承認待ちに入れました");
        draw();
      }
      else if (el.dataset.act === "owner-mode") await DSUI.chat("会計帳簿のMac本人確認モードの状態を確認し、有効化の条件と影響を教えて。まだ変更しないで。");
      else if (el.dataset.act === "book-migrate") await DSUI.chat("会計帳簿の旧年度について migrate で移行前の点検をして。対象月と帳票の比較結果を教えて。まだ移行しないで。");
      else if (el.dataset.act === "book-ratio") await DSUI.chat("会計帳簿の銀行明細の家事按分を変更したい。対象ルールと過去の割合、適用開始日、根拠を確認し、ratio で履歴の追加案を見せて。まだ保存しないで。");
      else if (el.dataset.act === "book-backup") await DSUI.chat("会計帳簿と証憑を全期間まとめて暗号化バックアップし、検証結果を教えて。復旧鍵や別保管の設定は変更しないで。");
      else if (el.dataset.act === "book-protect") await DSUI.chat("会計帳簿の復旧鍵と別媒体の保全状況を点検して。鍵の値は開示せず、backup key-info で世代を確認し、予備鍵と別媒体の確認手順を案内して。作成・更新・復元はまだしないで。");
      else if (el.dataset.act === "book-verify") await DSUI.chat("会計帳簿の最新バックアップを読み取り専用で検証して。保存・復元はしないで。");
      else if (el.dataset.act === "book-audit") {
        const y = year();
        const v = await DSUI.dialog({title:y+"年分の税務調査資料",ok:"依頼文を作る",
          body:"最新の帳簿を検算し、オフライン目次と12種類のCSVを作ります。目次にも取引先名や金額が含まれます。外部には送信しません。",
          fields:[{name:"receipts",type:"check",label:"証憑台帳にある原本をZIPで付ける（無効分も含む）"},
                  {name:"pdf",type:"check",label:"主要5帳票のPDFも付ける（Mac）"}]});
        if (v) await DSUI.chat(`会計帳簿の${y}年分の税務調査資料を作って。ledger.py export ${y}${v.receipts?" --receipts":""}${v.pdf?" --pdf":""} を実行し、原本ZIPは${v.receipts?"付けて":"付けずに"}、目次の保存場所、件数、検算結果と未確認の項目を教えて。外部には送らないで。`, {draft:true});
      }
      else if (el.dataset.act === "book-export") await DSUI.chat(`会計帳簿の${year()}年分のCSVを出力して。ledger.py export ${year()} --books-only で原本ZIPは付けず、保存場所と検算結果を教えて。`);
      else if (el.dataset.act === "book-pdf") await DSUI.chat(`会計帳簿の${year()}年分のCSV・PDFを出力して。ledger.py export ${year()} --pdf --books-only で原本ZIPは付けず、保存場所と検算結果を教えて。`);
      else if (el.dataset.act === "ask-period") await DSUI.chat("会計帳簿で契約を提供期間に配分したい。契約額、請求日、提供期間、決済済みの金額と日付、日割り・月割りの別を確認して、前受・前払や未決済額を含む月別の仕訳案を先に見せて。まだ登録しないで。");
      else if (el.dataset.act === "ask-import") await DSUI.chat(`${ym} のカード・口座の明細を会計帳簿に取り込んで、仕訳の候補を作って`);
    } catch (err) {
      DSUI.toast(String(err.message || err), { kind: "err" });
      await load(); draw();
    }
  });

  DSUI.month($("month"), { value: ym, onChange: (v) => { ym = v; draw(); } });
  await load();
  draw();
})();
