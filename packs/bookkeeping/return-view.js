// Filing tab: copy the return-form values in the order of the tax agency's return site, and keep what was entered.
// Amounts come from BKReturn; the "return" group only stores the owner's marks (one record per year).
window.BKReturnView = (ctx) => {
  const { esc, yen } = DSUI;
  const group = "return", METHOD_SMALL = "少額特例";
  const STEPS = [["pl", "損益計算書"], ["monthly", "月別売上・仕入"], ["depreciation", "減価償却"], ["deduction", "青色申告特別控除"], ["bs", "貸借対照表"], ["check", "最後の照合"]];
  // These lines are filled from another step on the return site, so they are compared here, not marked.
  const LINKED = { "売上（収入）金額": "monthly", "仕入金額（製品製造原価）": "monthly", "減価償却費": "depreciation" };
  const ENTRY = { "給料賃金": "支払先の内訳も入力", "利子割引料": "支払先の内訳も入力", "地代家賃": "支払先の内訳も入力" };
  const ZERO = `<button type="button" class="ds-btn sm" data-act="ret-zero">今年は0円に決める</button>`;
  const CHECKS = [["income", "青色申告特別控除前の所得金額", (r) => r.totals["㊸"]], ["assets", "貸借対照表の資産の合計（期末）", (r) => r.bs.total.assetsClose]];
  const titleOf = (id) => STEPS.find(([x]) => x === id)[1];
  const records = new Map();
  let step = "pl";
  const filings = window.BKFilingView?.(ctx, blockers);

  const blank = (year) => ({ v: 1, year, items: {}, deduction: null, check: {} });
  const recordOf = (year) => records.get(String(year)) || blank(year);
  const amount = (label, value) => ({ label, text: String(value), shown: yen(value) });
  const word = (label, value) => ({ label, text: String(value), shown: String(value) });

  async function load() {
    records.clear();
    await filings.load();
    for (const key of Object.keys(await DayShirube.call("store.list", { group }) || {}))
      records.set(key, await DayShirube.call("store.get", { group, key }));
  }

  function result() {
    const year = ctx.year(), months = ctx.months();
    const closed = Object.keys(months).filter((k) => months[k]?.period_history?.at(-1)?.action === "close");
    const r = BKReturn.build(ctx.allEntries(), ctx.settings(), year, closed, recordOf(year)), seal = ctx.seal();
    if (["mismatch", "broken"].includes(seal)) { r.issues.push({ level: "stop", code: "seal", text: "「帳簿の点検」に確かめていない食い違いがあります" }); r.ready = false; }
    else if (seal === "unstarted") r.issues.push({ level: "warn", code: "seal", text: "「帳簿の点検」をまだ始めていません" });
    return r;
  }

  // One row is one entry on the return site: what to copy, and a single "entered" mark for all of it.
  function rowsOf(r) {
    const pl = r.pl.filter((x) => x.amount).map((x) => ({ key: "pl:" + x.label, no: x.no || "追加", label: x.label, via: LINKED[x.label],
      note: LINKED[x.label] ? `「${titleOf(LINKED[x.label])}」から入力` : ENTRY[x.label] || (x.parts.length > 1 ? x.parts.map((p) => `${p.account} ${yen(p.amount)}`).join("、") : ""),
      values: [...(x.blank ? [word("科目名", x.label)] : []), amount("金額", x.amount)] }));
    const monthly = r.monthly.filter((m) => m.sales || m.purchases).map((m) => ({ key: "month:" + m.month, label: Number(m.month.slice(5)) + "月",
      values: [...(m.sales ? [amount("売上", m.sales)] : []), ...(m.purchases ? [amount("仕入", m.purchases)] : [])] }));
    if (r.misc_income) monthly.push({ key: "misc", label: "雑収入", values: [amount("金額", r.misc_income)] });
    for (const [side, name] of [["sales", "売上先"], ["purchases", "仕入先"]]) {
      const { top, rest, unnamed } = r.partners[side];
      for (const p of top) monthly.push({ key: `partner:${side}:${p.name}`, label: name + "の明細", values: [word("名称", p.name), amount("金額", p.amount)] });
      if (rest) monthly.push({ key: `rest:${side}`, label: name + " 上記以外の計", note: unnamed ? `取引先が空の仕訳 ${yen(unnamed)}を含む` : "", values: [amount("金額", rest)] });
    }
    const depreciation = r.depreciation.map((d) => ({ key: "dep:" + d.id, label: d.name,
      extra: d.id !== "startup" || d.dep ? "" : r.startup_zero
        ? `<p class="bk-match">今年は0円に決定　${esc(day(r.startup_zero.at))}${r.startup_zero.reason ? `<br>${esc(r.startup_zero.reason)}` : ""}</p><button type="button" class="ds-btn sm ghost" data-act="ret-zero-undo">決定を取り消す</button>` : ZERO,
      note: d.id === "startup" ? "任意償却の入れ方は、作成コーナーの案内で確かめてください" : d.note === "私用から転用" ? "私用から転用した資産。入れ方は、作成コーナーの案内で確かめてください" : "",
      values: [word("名称", d.name), ...(d.acquired ? [word("取得年月", d.acquired)] : []), ...(d.cost === null ? [] : [amount("取得価額", d.cost)]),
        word("償却方法", d.method), ...(d.life ? [word("耐用年数", d.life)] : []), ...(d.months ? [word("償却期間の月数", d.months)] : []), word("事業専用割合（％）", d.ratio),
        amount("償却前の残高", d.opening), ...(d.method === METHOD_SMALL ? [word("摘要", "措法28の2")] : [])],
      compare: [["本年の償却費", d.dep], ["必要経費", d.biz], ["未償却残高", d.closing]] }));
    const bs = [...r.bs.assets.map((x) => [x, "資産"]), ...r.bs.liabilities.map((x) => [x, "負債"])].filter(([x]) => x.open || x.close)
      .map(([x, side]) => ({ key: `bs:${side}:${x.label}`, no: side, label: x.label, note: x.blank ? "空欄の行に科目名から入力" : "",
        values: [...(x.blank ? [word("科目名", x.label)] : []), amount("期首", x.open), amount("期末", x.close)] }));
    for (const [key, no, label] of [["draw", "資産", "事業主貸"], ["loan", "資本", "事業主借"]])
      if (r.bs[key]) bs.push({ key: "bs:" + key, no, label, note: "期末だけ", values: [amount("期末", r.bs[key])] });
    const { open, close } = r.bs.capital;
    if (open || close) bs.push({ key: "bs:capital", no: "資本", label: "元入金", note: "期首と期末は同じ金額", values: [amount("期首", open), amount("期末", close)] });
    return { pl, monthly, depreciation, bs };
  }

  const snapshot = (row) => [...row.values.map((v) => [v.label, v.text]), ...(row.compare || []).map(([label, v]) => [label, String(v)])];
  function stateOf(row, saved) {
    if (!saved) return "todo";
    return JSON.stringify(saved.values) === JSON.stringify(snapshot(row)) ? "done" : "changed";
  }
  const day = (at) => new Date(at).toLocaleDateString("ja-JP");
  const pretty = (text) => /^-?\d{4,}$/.test(text) ? Number(text).toLocaleString("ja-JP") : text;
  function previous(row, saved) {
    const now = new Map(snapshot(row)), before = new Map(saved.values);
    return [...new Set([...before.keys(), ...now.keys()])].filter((k) => before.get(k) !== now.get(k)).map((k) => `${k} ${pretty(before.get(k) ?? "なし")}`).join("、");
  }
  // Marks whose line has disappeared from the books still need a correction on the return site.
  const orphans = (rows, saved, id) => Object.entries(saved.items).filter(([key, v]) => v.step === id && !rows[id].some((r) => r.key === key));

  const deductionsFor = (year) => BKReturn.formFor(year).deductions.filter((d) => d.from_year <= year).sort((a, b) => b.from_year - a.from_year)[0].options;
  const checkState = (r, saved) => {
    const diffs = CHECKS.map(([key, , value]) => saved.check[key] === undefined ? null : saved.check[key] - value(r));
    return diffs.some((d) => d === null) ? "todo" : diffs.every((d) => !d) ? "done" : "changed";
  };

  function blockers(r, saved, seal) {
    const errors = [];
    if (!r.ready) errors.push("写す前に直すことを解消してください");
    if (seal !== "ok") errors.push("帳簿の点検を完了してください");
    if (r.issues.some(i => i.code === "open")) errors.push("対象の月を締めてください");
    if (r.issues.some(i => i.code === "startup")) errors.push("開業費の償却を決めてください");
    if (saved.form !== r.form || saved.year !== r.year) errors.push("対象年と様式を確認してください");
    if (!deductionsFor(r.year).some(o => o.amount === saved.deduction)) errors.push("控除を選んでください");
    if (checkState(r, saved) !== "done") errors.push("最後の照合で2つの金額を合わせてください");
    const rows = Object.values(rowsOf(r)).flat();
    if (Object.entries(saved.items).some(([key, mark]) => {
      const row = rows.find(x => x.key === key);
      return !row || stateOf(row, mark) !== "done";
    })) errors.push("変更された入力済みの欄を確認してください");
    return errors;
  }

  function progress(id, r, rows, saved) {
    if (id === "deduction") return deductionsFor(r.year).some((o) => o.amount === saved.deduction) ? yen(saved.deduction) : "本人が選ぶ";
    if (id === "check") return { todo: "未確認", done: "一致", changed: "不一致" }[checkState(r, saved)];
    const states = rows[id].filter((x) => !x.via).map((x) => stateOf(x, saved.items[x.key])), changed = states.filter((s) => s === "changed").length + orphans(rows, saved, id).length;
    if (!states.length && !changed) return "入力なし";
    return `${states.filter((s) => s === "done").length} / ${states.length}${changed ? `　変更 ${changed}` : ""}`;
  }

  function rowHtml(row, saved, ready) {
    const state = stateOf(row, saved), off = ready ? "" : " disabled";
    const entered = row.via ? `<button type="button" class="ds-btn sm ghost" data-act="ret-step" data-step="${row.via}">明細を開く</button>`
      : `<button type="button" class="ds-btn sm${state === "done" ? " ghost bk-match" : ""}" data-act="ret-mark" data-key="${esc(row.key)}" aria-pressed="${state === "done"}"${off}>${{ todo: "入力済みにする", done: "✓ 入力済み", changed: "入力し直した" }[state]}</button>`;
    return `<div class="bk-ret-row" data-key="${esc(row.key)}">
      <div class="bk-ret-name"><span class="bk-ret-no">${esc(row.no || "")}</span><div><b>${esc(row.label)}</b>${row.note ? `<div class="bk-memo">${esc(row.note)}</div>` : ""}${row.extra || ""}</div></div>
      <div class="bk-ret-values">${row.values.map((v) => `<div class="bk-ret-value"><span class="bk-memo">${esc(v.label)}</span><b>${esc(v.shown)}</b>
        <button type="button" class="ds-btn sm" data-act="ret-copy" data-text="${esc(v.text)}" aria-label="${esc(`${row.label}の${v.label}をコピー`)}"${off}>コピー</button></div>`).join("")}
        ${row.compare ? `<p class="bk-memo">作成コーナーの計算結果と比べる：${row.compare.map(([label, v]) => `${esc(label)} ${esc(yen(v))}`).join("　")}</p>` : ""}</div>
      <div class="bk-ret-mark">${state === "changed" ? `<span class="bk-low"><b>値が変更</b><br>前回 ${esc(previous(row, saved))}</span>` : ""}
        ${entered}</div></div>`;
  }

  function listHtml(id, r, rows, saved) {
    const gone = orphans(rows, saved, id).map(([key, v]) => `<div class="bk-ret-row"><div class="bk-ret-name"><span class="bk-ret-no"></span><div><b>${esc(v.label)}</b>
        <div class="bk-low">帳簿から無くなりました。作成コーナーの入力も消してください</div></div></div>
      <div class="bk-ret-values"><p class="bk-memo">前回 ${v.values.map(([k, t]) => `${esc(k)} ${esc(pretty(t))}`).join("、")}</p></div>
      <div class="bk-ret-mark"><button type="button" class="ds-btn sm" data-act="ret-gone" data-key="${esc(key)}"${r.ready ? "" : " disabled"}>消した</button></div></div>`).join("");
    const body = rows[id].map((x) => rowHtml(x, saved.items[x.key], r.ready)).join("") + gone;
    return body || `<p class="bk-memo">この年に入力する金額はありません。</p>`;
  }

  const FOOT = {
    pl: (r) => `<div class="bk-ret-total"><b>控除前の所得　${esc(yen(r.totals["㊸"]))}</b><span class="${r.ready ? "bk-match" : "bk-low"}">${r.ready ? "損益計算書・貸借対照表・帳簿が一致" : "直すことが残っています"}</span></div>`,
    monthly: (r) => `<p class="bk-note">月別と年間の合計は、どちらか一方だけ入力します。${r.reduced.sales || r.reduced.purchases ? `軽減税率の対象は、売上 ${esc(yen(r.reduced.sales))}・仕入 ${esc(yen(r.reduced.purchases))}（記入は省略できます）。` : ""}</p>`,
    depreciation: (r) => `<div class="bk-ret-total"><b>必要経費の合計　${esc(yen(r.depreciation.reduce((t, d) => t + d.biz, 0)))}</b></div>`,
    bs: (r) => `<div class="bk-ret-total"><b>合計　期首 ${esc(yen(r.bs.total.assetsOpen))}　期末 ${esc(yen(r.bs.total.assetsClose))}</b></div><p class="bk-note">控除前の所得（${esc(yen(r.bs.profit))}）は、作成コーナーが損益計算書から引き継ぎます。</p>`,
  };

  function deductionHtml(r, saved) {
    const chosen = deductionsFor(r.year).find((o) => o.amount === saved.deduction), profit = r.totals["㊸"];
    const used = chosen ? Math.min(chosen.amount, Math.max(profit, 0)) : 0;
    return `<p class="bk-memo">条件に合うものを本人が選びます。自動では決めません。</p>
      ${deductionsFor(r.year).map((o) => `<button type="button" class="bk-ret-choice${o === chosen ? " on" : ""}" data-act="ret-deduction" data-amount="${o.amount}" aria-pressed="${o === chosen}"${r.ready ? "" : " disabled"}>
        <b>${esc(yen(o.amount))}</b><span class="bk-memo">${esc(o.condition)}</span></button>`).join("")}
      ${chosen ? `<div class="bk-ret-total"><b>控除後の所得の目安　${esc(yen(profit - used))}</b><span class="bk-memo">控除できる額 ${esc(yen(used))}（所得が上限）</span></div>` : ""}`;
  }

  function checkHtml(r, saved) {
    return `<p class="bk-memo">作成コーナーに出た金額を入れると、帳簿との差を出します。</p>
      ${CHECKS.map(([key, label, value]) => {
        const entered = saved.check[key], diff = entered === undefined ? null : entered - value(r);
        return `<div class="bk-ret-total"><b>${esc(label)}</b><span>帳簿 ${esc(yen(value(r)))}</span><span>作成コーナー ${entered === undefined ? "未入力" : esc(yen(entered))}</span>
          ${diff === null ? "" : `<span class="${diff ? "bk-low" : "bk-match"}">${diff ? "差 " + esc(yen(diff)) : "一致"}</span>`}</div>`;
      }).join("")}
      <button type="button" class="ds-btn primary" data-act="ret-check"${r.ready ? "" : " disabled"}>作成コーナーの金額を入れる</button>
      ${filings.view(r,saved)}`;
  }

  function view() {
    const year = ctx.year();
    let r;
    try { r = result(); } catch (err) {
      return `<section class="ds-card" role="alert"><div class="ds-h">${year}年分は表示できません</div><p>${esc(err.message)}</p></section>`;
    }
    const rows = rowsOf(r), saved = recordOf(year), stops = r.issues.filter((i) => i.level === "stop"), warns = r.issues.filter((i) => i.level === "warn");
    const body = step === "deduction" ? deductionHtml(r, saved) : step === "check" ? checkHtml(r, saved) : listHtml(step, r, rows, saved) + FOOT[step](r);
    const list = (items) => `<ul>${items.map((i) => `<li>${esc(i.text)}${i.code === "startup" ? `　${ZERO}` : ""}</li>`).join("")}</ul>`;
    const at = STEPS.findIndex(([id]) => id === step), next = STEPS[at + 1];
    return `<div class="bk-ret">
      ${stops.length ? `<section class="ds-card bk-ret-stop" role="alert"><div class="ds-bar"><div class="ds-h">写す前に直すこと　${stops.length}件</div><span class="ds-spacer"></span>
        <button type="button" class="ds-btn sm" data-act="ret-ask">直し方を相談</button></div>${list(stops)}<p class="bk-memo">直すまで、コピーと入力済みの記録は止まります。</p></section>` : ""}
      ${warns.length ? `<details class="ds-card bk-ret-warn"${stops.length ? "" : " open"}><summary>確かめること　${warns.length}件</summary>${list(warns)}</details>` : ""}
      <div class="bk-ret-body"><nav class="ds-card bk-ret-steps" aria-label="入力の順番">${STEPS.map(([id, label], i) => `<button type="button" data-act="ret-step" data-step="${id}"${id === step ? ' class="on" aria-current="step"' : ""}>
          <b>${i + 1} ${label}</b><span class="bk-memo">${esc(progress(id, r, rows, saved))}</span></button>`).join("")}</nav>
        <section class="ds-card"><div class="ds-h">${year}年分　${STEPS[at][1]}</div>${body}
          ${next ? `<div class="bk-actions bk-ret-next"><button type="button" class="ds-btn" data-act="ret-step" data-step="${next[0]}">次へ：${next[1]}</button></div>` : ""}</section></div>
      <p class="bk-note">確定申告書等作成コーナーの入力順です。年は上の月で切り替えます。様式：${esc(r.form_name)}</p></div>`;
  }

  // Apply to the latest copy, so marks made in another window survive.
  async function save(change) {
    const year = ctx.year(), key = String(year), raw = await DayShirube.call("store.get", { group, key });
    const next = { ...blank(year), ...structuredClone(raw || {}) };
    change(next);
    next.form = BKReturn.formFor(year).id;
    await DayShirube.call("store.set", { group, key, value: next, expected: raw });
    records.set(key, next);
    ctx.draw();
  }

  async function click(act, el) {
    if (act === "ret-step") { step = el.dataset.step; ctx.draw(); return; }
    const r = result();
    if (act.startsWith("ret-file-")) return filings.click(act.slice(9), el, r, recordOf(r.year));
    if (act === "ret-ask") {
      await DSUI.chat(`会計帳簿の${r.year}年分を決算書に写す前に直すことがあります。ledger.py return ${r.year} の「要修正」を調べて、原因の仕訳と直し方を教えて。まだ登録や変更はしないで。`);
      return;
    }
    // A decision about the books, not a copied value, so it can be made before everything is settled.
    if (act === "ret-zero") {
      const row = r.depreciation.find((d) => d.id === "startup");
      if (!row || row.dep) throw new Error("帳簿が変わりました。もう一度確かめてください");
      await DSUI.dialog({ title: `${r.year}年の開業費の償却を0円にする`, ok: "0円に決める",
        body: `残高 ${yen(row.closing)}は、全額を翌年へ繰り越します。仕訳は作りません。`,
        fields: [{ name: "reason", label: "理由（任意）", maxlength: 200 }],
        onSave: async (v) => save((rec) => { rec.startup_zero = { balance: row.closing, reason: (v.reason || "").trim(), at: new Date().toISOString() }; }) });
      return;
    }
    if (act === "ret-zero-undo") { await save((rec) => { delete rec.startup_zero; }); return; }
    if (!r.ready) throw new Error("写す前に直すことが残っています");
    if (act === "ret-copy") { await DSUI.copy(el.dataset.text, `コピーしました：${pretty(el.dataset.text)}`); return; }
    const at = new Date().toISOString(), key = el.dataset.key;
    if (act === "ret-mark") {
      const row = rowsOf(r)[step].find((x) => x.key === key);
      if (!row || row.via) throw new Error("帳簿が変わりました。もう一度確かめてください");
      const done = stateOf(row, recordOf(r.year).items[key]) === "done";
      await save((rec) => { if (done) delete rec.items[key]; else rec.items[key] = { step, label: row.label, values: snapshot(row), at }; });
    } else if (act === "ret-gone") await save((rec) => { delete rec.items[key]; });
    else if (act === "ret-deduction") await save((rec) => { const n = Number(el.dataset.amount); rec.deduction = rec.deduction === n ? null : n; });
    else if (act === "ret-check") {
      const saved = recordOf(r.year);
      await DSUI.dialog({ title: "作成コーナーの金額", ok: "照合する",
        fields: CHECKS.map(([name, label]) => ({ name, label: label + "（円）", value: saved.check[name] === undefined ? "" : String(saved.check[name]), required: true, inputmode: "numeric", hint: "赤字は先頭に - を付ける" })),
        onSave: async (v) => {
          const check = { at };
          for (const [name, label] of CHECKS) {
            const text = String(v[name] ?? "").normalize("NFKC").replace(/[,\s¥]/g, "").replace(/^[−△▲]/, "-");
            if (!/^-?\d+$/.test(text) || !Number.isSafeInteger(Number(text))) throw new Error(label + "は円単位の整数で入力してください");
            check[name] = Number(text) || 0;
          }
          await save((rec) => { rec.check = check; });
        } });
    }
  }
  return { view, load, click, blockers, recordOf, review:year=>filings.review(year) };
};
