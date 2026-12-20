// Tamper check card and the opening balance editor. Digests are computed by DayShirube, not here.
window.BKIntegrity = (ctx) => {
  const { esc, yen } = DSUI;
  let found = null;
  const KIND = { changed: "内容が変わっています", missing: "消えています", added: "記録にない追加です" };
  const FIELD = { date: "日付", dr: "借方", cr: "貸方", amount: "金額", status: "状態" };
  const ACTION = { start: "記録の開始", accept: "食い違いを確認", restart: "記録の取り直し" };
  const when = (at) => new Date(at).toLocaleString("ja-JP");
  const money = (v) => typeof v === "number" ? yen(v) : v ?? "なし";

  async function load() {
    // Older app versions have no seal store and return null.
    found = await DayShirube.call("store.get", { group: "seal", key: "status" });
  }
  const bad = () => ["mismatch", "broken"].includes(found?.state);
  const banner = () => bad() ? `<p class="bk-warn" role="alert">確定した内容が、画面の操作を通さずに変わっています。「決算・消費税」の「帳簿の点検」を確かめてください</p>` : "";

  function describe({ item, kind, before, after }) {
    const [type, a, ...rest] = item.split(":");
    const name = { entry: `仕訳 ${rest.join(":")}（${a}）`, period: `${a} の締めの履歴`, opening: `${a}年の期首残高` }[type];
    const keys = [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])];
    const diff = before && after ? keys.filter((k) => before[k] !== after[k]).map((k) => `${FIELD[k] || k} ${money(before[k])} → ${money(after[k])}`)
      : [Object.values(before || after || {}).filter((v) => !["ok", "void"].includes(v)).map(money).join(" ")];
    return `<p class="bk-memo"><b>${esc(name)}</b>　${KIND[kind]}<br>${esc(diff.join("、") || "摘要・取引先・履歴など、金額と科目以外")}</p>`;
  }

  function card() {
    if (!found) return `<section class="ds-card"><div class="ds-h">帳簿の点検</div><p class="bk-memo">DayShirube 本体を新しくすると使えます。</p></section>`;
    const { state, items, issues, since, events } = found;
    const text = {
      empty: "確定した仕訳ができると、自動で記録を始めます。",
      unstarted: `確定済み${items}件の記録がまだありません。内容を確かめてから始めてください。始めるまで、仕訳の確定と期首残高の変更は止まります。`,
      ok: `確定した仕訳・締め・期首残高の${items}件が、記録と一致しています。`,
      mismatch: `${issues.length}件が記録と食い違っています。確かめるまで、仕訳の確定と出力を止めます。`,
      broken: "点検の記録そのものが壊れています。確かめるまで、仕訳の確定と出力を止めます。",
    }[state];
    const action = { unstarted: "記録を始める", mismatch: "確かめた内容を記録", broken: "記録を取り直す" }[state];
    return `<section class="ds-card" id="bkSeal"><div class="ds-bar"><div class="ds-h">帳簿の点検</div><span class="ds-spacer"></span>
        ${bad() ? `<button class="ds-btn sm" data-act="seal-ask">原因を調べる</button>` : ""}
        ${action ? `<button class="ds-btn sm${state === "unstarted" ? " primary" : ""}" data-act="seal-review">${action}</button>` : ""}</div>
      <p class="${bad() ? "bk-warn" : "bk-memo"}">${esc(text)}${state === "ok" ? `　${esc(when(since))}から` : ""}</p>
      ${issues.slice(0, 20).map(describe).join("")}${issues.length > 20 ? `<p class="bk-memo">ほか${issues.length - 20}件</p>` : ""}
      ${events.length ? `<details><summary>点検の履歴（${events.length}件）</summary>${events.slice().reverse().map((e) =>
        `<p class="bk-memo">${esc(when(e.at))}　${esc(ACTION[e.action] || e.action)}　${esc(e.actor)}　${esc(e.reason || "")}</p>${(e.issues || []).map(describe).join("")}`).join("")}</details>` : ""}</section>`;
  }

  async function review() {
    const { state, token } = found, start = state === "unstarted";
    await DSUI.dialog({
      title: start ? "帳簿の点検を始める" : "確かめた内容を記録", ok: start ? "記録を始める" : "今の内容で記録", wide: true,
      body: start ? "今の確定済みの内容を基準にします。これより前の変更は見つけられません。"
        : "今の内容を正しいものとして記録します。誤った変更なら、記録せずにバックアップから戻してください。食い違いと理由は履歴に残ります。",
      fields: start ? [] : [{ name: "reason", label: "原因と確かめた内容", required: true, maxlength: 300, type: "textarea", rows: 3 }],
      onSave: async (v) => {
        await DayShirube.call("store.set", { group: "seal", key: "review", value: { token, reason: (v.reason || "").trim() } });
        await ctx.reload();
        ctx.draw();
      },
    });
  }

  // Opening balances: the capital account is always the difference, so both sides match.
  async function editOpening() {
    const y = String(ctx.year()), s = ctx.settings();
    const shown = BK.openingFor(ctx.allEntries(), s, Number(y));
    const explicit = Object.keys(s.opening?.[y] || {}).length > 0;
    const accounts = BK.accountsOf(s, Number(y)).filter((a) => ["asset", "liability"].includes(a.type) && !["事業主貸", "事業主借"].includes(a.name));
    const field = (a, i) => ({ name: "a" + i, label: a.name, value: shown[a.name] ? String(shown[a.name]) : "", pattern: "-?[0-9]*", inputmode: "numeric" });
    const pairs = (type) => {
      const list = accounts.map((a, i) => [a, i]).filter(([a]) => a.type === type).map(([a, i]) => field(a, i));
      return list.reduce((rows, f, i) => { if (i % 2) rows.at(-1).row.push(f); else rows.push({ row: [f] }); return rows; }, []);
    };
    const save = async (after, reason) => {
      const raw = await DayShirube.call("store.get"), latest = raw || {};
      if (JSON.stringify(latest.opening?.[y]) !== JSON.stringify(s.opening?.[y])) throw new Error("期首残高が変わりました。開き直してください");
      const before = latest.opening?.[y] || {}, opening = { ...latest.opening, [y]: after };
      if (!Object.keys(after).length) delete opening[y];
      if (!reason) throw new Error("理由を記入してください");
      const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
      if (keys.every((k) => before[k] === after[k])) throw new Error("変更がありません");
      const next = { v: 1, ...latest, opening, opening_history: [...(latest.opening_history || []),
        { year: y, at: new Date().toISOString(), by: "screen", reason, before, after }] };
      ctx.check(next);
      await DayShirube.call("store.set", { value: next, expected: raw });
      await ctx.reload();
      ctx.draw();
    };
    await DSUI.dialog({
      title: y + "年の期首残高", ok: "変更を記録", wide: true,
      body: "1月1日（開業した年は開業日）の残高を円で入力します。元入金は資産と負債の差から計算します。",
      fields: [{ group: "資産", open: true, fields: pairs("asset") }, { group: "負債", open: true, fields: pairs("liability") },
        { name: "reason", label: "変更の理由・根拠", required: true, maxlength: 200, placeholder: "例 前年の決算書の期末残高" }],
      ...(explicit ? { more: { label: "前年からの繰越に戻す", confirm: y + "年の入力を外し、前年の期末から繰り越しますか？" }, onMore: (v) => save({}, v.reason.trim()) } : {}),
      onSave: (v) => {
        const after = {};
        let capital = 0;
        for (const [i, a] of accounts.entries()) {
          const n = Number(String(v["a" + i] ?? "").trim() || 0);
          if (!Number.isSafeInteger(n)) throw new Error(a.name + "は整数の円で入力してください");
          if (n) after[a.name] = n;
          capital += a.type === "asset" ? n : -n;
        }
        if (capital) after["元入金"] = capital;
        return save(after, v.reason.trim());
      },
    });
  }
  function openingPanel() {
    const y = String(ctx.year()), s = ctx.settings();
    const history = (s.opening_history || []).filter((e) => e.year === y);
    const line = (e) => [...new Set([...Object.keys(e.before), ...Object.keys(e.after)])].filter((k) => e.before[k] !== e.after[k])
      .map((k) => `${k} ${yen(e.before[k] || 0)} → ${yen(e.after[k] || 0)}`).join("、");
    return `<section class="ds-card"><div class="ds-bar"><div class="ds-h">${esc(y)}年の期首残高</div><span class="ds-spacer"></span>
        <button class="ds-btn sm" data-act="opening-edit">期首残高を直す</button></div>
      <p class="bk-memo">${Object.keys(s.opening?.[y] || {}).length ? "入力した残高を使っています。" : "前年の期末から繰り越しています。"}変更には理由が必要で、変更前の金額も残ります。</p>
      ${history.length ? `<details><summary>変更履歴（${history.length}件）</summary>${history.slice().reverse().map((e) =>
        `<p class="bk-memo">${esc(when(e.at))}　${esc(e.actor || "")}　${esc(e.reason)}<br>${esc(line(e))}</p>`).join("")}</details>` : ""}</section>`;
  }

  async function click(act) {
    if (act === "seal-review") await review();
    else if (act === "seal-ask") await DSUI.chat("会計帳簿の点検で食い違いが出た。ledger.py seal の結果と暗号化バックアップの過去の世代を比べ、何がいつ変わったかを調べて。まだ直したり記録したりしないで。");
    else if (act === "opening-edit") await editOpening();
  }
  return { load, banner, card, openingPanel, click, state: () => found?.state };
};
