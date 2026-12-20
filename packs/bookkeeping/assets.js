// Fixed asset register tab. Assets live in settings.assets; journal lines are added as pending
// candidates keyed by `ext` (entry into the business and the year-end depreciation).
window.BKAssets = (ctx) => {
  const { esc, yen, date } = DSUI;

  function entriesFor(year) {
    const assets=ctx.settings().assets || [];
    BK.validateAssets(assets);
    const lines=assets.flatMap(a=>BK.assetEntries(a,year));
    const expected=new Map(lines.map(c=>[c.ext,c]));
    const existing=new Set();
    for (const book of Object.values(ctx.months())) for (const e of book.entries || []) {
      if (!BKGuard.active(e)) continue;
      if (!expected.has(e.ext) && (e.source!=="assets" || !e.date.startsWith(year+"-"))) continue;
      const c=expected.get(e.ext);
      if (!c || existing.has(e.ext) || ["date","dr","cr","amount","tax"].some(k=>e[k]!==c[k]))
        throw new Error("登録済みの資産仕訳を確認・取消してから再作成してください。"+e.id);
      existing.add(e.ext);
    }
    return lines;
  }
  function stateOf(c) {
    const cur = ctx.extLine(c);
    if (!cur) return "new";
    if (cur.amount === c.amount) return "same";
    return cur.status === "pending" ? "update" : "differs";
  }

  function view() {
    const y = ctx.year(), assets = ctx.settings().assets || [];
    if (!assets.length) {
      return `<div class="ds-card">${DSUI.empty({ title: "固定資産はまだありません", body: "10万円以上の PC など、何年も使う物を登録すると、毎年の減価償却を計算します", button: { label: "資産を足す", data: { act: "asset-add" } } })}</div>`;
    }
    let cands;
    try { cands=entriesFor(y); }
    catch (err) {
      return `<div class="ds-card"><p class="bk-warn">${esc(err.message)}</p><div class="ds-bar">${assets.map(a=>
        `<button class="ds-btn sm" data-act="asset-edit" data-id="${esc(a.id)}">${esc(a.name)}を修正</button>`).join("")}</div></div>`;
    }
    const rows = assets.map((a) => ({ a, d: BK.depYear(a, y) }));
    const states = cands.map(stateOf);
    const todo = states.some((s) => s === "new" || s === "update");
    const differs = cands.filter((c, i) => states[i] === "differs");
    const sum = (k) => rows.reduce((t, r) => t + (r.d[k] || 0), 0);
    return `<div class="ds-kpis"><div class="ds-kpi"><span>${y}年の減価償却（事業分）</span><b>${esc(yen(sum("biz")))}</b></div>
        <div class="ds-kpi"><span>年末の帳簿価額</span><b>${esc(yen(sum("closing")))}</b></div></div>
      <div class="ds-card"><div class="ds-bar"><button type="button" class="ds-btn sm" data-act="asset-add">資産を足す</button><span class="ds-spacer"></span>
        ${todo ? `<button type="button" class="ds-btn primary sm" data-act="asset-book">${y}年の仕訳を承認待ちに</button>` : cands.length ? `<span class="ds-muted">${y}年の仕訳は入っています</span>` : ""}</div>
        ${differs.length ? `<p class="bk-warn">承認済みの仕訳と金額が違うものがあります（${differs.map((c) => esc(c.memo)).join("、")}）。差額の仕訳を足すか確かめてください</p>` : ""}
        <div class="bk-scroll"><table class="ds-table"><thead><tr><th>資産</th><th class="bk-num bk-hide-sm">取得価額</th><th class="bk-num bk-hide-sm">期首</th><th class="bk-num">${y}年の償却</th><th class="bk-num">期末</th></tr></thead><tbody>
        ${rows.map(({ a, d }) => `<tr class="bk-row" data-act="asset-edit" data-id="${esc(a.id)}">
          <td>${esc(a.name)}<div class="bk-memo">${esc((a.in_service || a.acquired).replaceAll("-", "/"))}から・${esc(BK.KINDS[a.kind || "normal"])}・事業 ${Number(((a.ratio ?? 1) * 100).toFixed(12))}%${a.disposed ? `・${esc(a.disposed)} ${a.disposal==="sale" ? "売却 "+esc(yen(a.sale_price))+"（"+BK.saleIncome(a)+"）" : "除却"}${d.removed?"・処分簿価 "+esc(yen(d.removed)):""}` : ""}</div></td>
          <td class="bk-num bk-hide-sm">${esc(yen(a.cost))}</td><td class="bk-num bk-hide-sm">${esc(yen(d.opening))}</td>
          <td class="bk-num">${esc(yen(d.dep))}${d.priv ? `<div class="bk-memo">事業分 ${esc(yen(d.biz))}</div>` : ""}</td><td class="bk-num">${esc(yen(d.closing))}</td></tr>`).join("")}
        </tbody></table></div>
        <p class="bk-note">開業前に買って私用で使っていた物は、開業日までの分を耐用年数の1.5倍で目減りさせてから償却します（国税庁 No.2109）。10万円未満は使い始めた年の経費です。</p></div>`;
  }

  async function edit(a) {
    const s = ctx.settings(), start = s.business?.start_date || date.today();
    const isNew = !a;
    a = a || { id: "a-" + Date.now().toString(36), name: "", acquired: "", cost: null, life: 4, in_service: start, ratio: 1, kind: "normal", funded: "owner" };
    const save = async (change) => {
      const raw = await DayShirube.call("store.get"), latest = raw || {};
      const next = structuredClone(latest);
      next.v = next.v || 1;
      next.assets = (next.assets || []).filter((x) => x.id !== a.id);
      const item = change();
      if (JSON.stringify(latest.assets)!==JSON.stringify(ctx.settings().assets)) throw new Error("資産台帳を再読込してください");
      if (item) next.assets.push(item);
      BK.validateAssets(next.assets);
      await DayShirube.call("store.set", { value: next, expected: raw });
      ctx.setSettings(next);
      ctx.draw();
    };
    await DSUI.dialog({
      title: isNew ? "固定資産を足す" : "固定資産を直す", ok: "保存", wide: true,
      fields: [
        { name: "name", label: "名前", value: a.name, required: true, maxlength: 60 },
        { row: [{ name: "acquired", label: "買った日", type: "date", value: a.acquired, required: true },
          { name: "cost", label: "本体価格（税込・手数料を除く）", type: "number", value: a.cost, min: 1, required: true }] },
        { row: [{ name: "in_service", label: "事業に使い始めた日", type: "date", value: a.in_service, required: true },
          { name: "ratio", label: "事業の割合（%）", type: "number", value: Number(((a.ratio ?? 1) * 100).toFixed(12)), min: 0.01, step: 0.01, max: 100, required: true }] },
        { row: [{ name: "life", label: "耐用年数", type: "number", value: a.life || 4, min: 2, max: 20, hint: "PC は4年" },
          { name: "kind", label: "償却の方法", type: "select", value: a.kind || "normal", options: Object.entries(BK.KINDS).map(([value, label]) => ({ value, label })) }] },
        { group: "詳しく", open: false, fields: [
          { name: "funded", label: "取得の仕訳", type: "select", value: a.funded || "owner",
            options: [{ value: "owner", label: "事業主借で入れる（私用のお金・私用から移した）" }, { value: "booked", label: "別に仕訳を入れた" }] },
          { name:"disposal",label:"処分区分",type:"select",value:a.disposal || "",
            options:[{value:"",label:"保有中"},{value:"sale",label:"売却（普通預金に入金）"},{value:"scrap",label:"除却（無償廃棄）"}] },
          { name:"core_asset",label:"10万円未満・一括償却資産の売却時",type:"select",value:a.core_asset?"yes":"no",
            options:[{value:"no",label:"通常の備品"},{value:"yes",label:"業務の性質上、基本的に重要な資産"}] },
          { name:"sale_price",label:"売却代金（税込・円）",type:"number",value:a.sale_price ?? "",min:0,
            hint:"事業専用の資産が対象です。銀行明細との二重計上に注意してください" },
          { name: "disposed", label: "手放した日", type: "date", value: a.disposed || "" },
          { name: "memo", label: "メモ（分割払いなど）", value: a.memo || "" }] },
      ],
      more: isNew ? null : { label: "削除", danger: true, confirm: "台帳から消しますか？（入れた仕訳は残ります）" },
      onMore: () => save(() => null),
      onSave: async (v) => {
        if (!(v.ratio > 0 && v.ratio <= 100)) throw new Error("事業の割合を確認してください");
        if (v.in_service < v.acquired) throw new Error("使い始めた日が買った日より前です");
        if (v.kind === "lump3" && (v.cost < 100000 || v.cost >= 200000)) throw new Error("一括償却は10万円以上20万円未満の物です");
        if (Number(v.sale_price) && v.disposal!=="sale") throw new Error("売却代金と処分区分を確認してください");
        await save(() => ({ id: a.id, name: v.name.trim(), acquired: v.acquired, cost: Number(v.cost), life: Number(v.life) || 4,
          in_service: v.in_service, ratio: Number((Number(v.ratio) / 100).toFixed(4)), kind: v.kind, funded: v.funded, disposal:v.disposal || "", core_asset:v.core_asset==="yes", sale_price:v.disposal==="sale"?Number(v.sale_price):null, disposed: v.disposed || "", memo: v.memo.trim() }));
      },
    });
  }

  async function onClick(act, el) {
    if (act === "asset-add") return edit(null);
    if (act === "asset-edit") return edit((ctx.settings().assets || []).find((a) => a.id === el.dataset.id));
    if (act === "asset-book") {
      const byMonth = {};
      for (const c of entriesFor(ctx.year())) (byMonth[c.date.slice(0, 7)] ||= []).push(c);
      for (const [m,cs] of Object.entries(byMonth)) {
        byMonth[m]=cs.filter(c=>stateOf(c)!=="same");
        if (byMonth[m].length && ctx.months()[m]?.period_history?.at(-1)?.action==="close")
          throw new Error(m+" は締め済みです");
      }
      for (const [m, cs] of Object.entries(byMonth)) if (cs.length) await ctx.merge(m, cs, "assets");
      DSUI.toast("固定資産の仕訳を承認待ちに入れました");
      ctx.draw();
    }
  }

  return { view, onClick };
};
