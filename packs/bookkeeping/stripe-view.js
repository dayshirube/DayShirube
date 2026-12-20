// Persist only normalized Stripe fields, never the uploaded CSV or a cached verdict.
window.BKStripeView = ({all, settings, month, draw, reload}) => {
  const {esc, yen}=DSUI, group="stripe";
  let saved={}, draft=null, error="", selectedMonth="";
  async function load() {
    const next={};
    for (const key of Object.keys(await DayShirube.call("store.list",{group}) || {})) {
      if (/^\d{4}-\d\d$/.test(key)) next[key]=await DayShirube.call("store.get",{group,key});
    }
    saved=next;
    draft=null;
    error="";
  }
  function result(report) {
    const key=month();
    const x=BKStripeCheck.reconcile(key,{...saved,[key]:report},all(),settings());
    const label={charge:"決済",refund:"返金",dispute:"資金拘束",dispute_reversal:"返還",fee:"手数料",payout:"銀行入金",payout_reversal:"入金取消"};
    const amounts=[["月初残高",report.opening,x.start],["取引の純額",report.activity,x.activity],
      ["銀行への振替",report.payouts,x.payouts],["月末残高",report.ending,x.end]];
    const large=new TextEncoder().encode(JSON.stringify(report)).length>256*1024;
    return `<section class="ds-card bk-stripe">
      <div class="ds-bar bk-ev-bar"><strong>${esc(key)}　${draft?"プレビュー":"保存済み"}</strong>
        <span class="ds-spacer"></span><strong class="${x.issues.length?"bk-low":""}">${x.issues.length?"要確認 "+x.issues.length+"件":"照合一致"}</strong>
      </div>
      <p class="bk-memo">決済総額 ${yen(x.totals.charges)}　返金 ${yen(x.totals.refunds)}　手数料 ${yen(x.totals.fees)}　係争による増減 ${yen(x.totals.disputes)}</p>
      <table class="ds-table"><thead><tr><th>項目</th><th class="bk-num">公式</th><th class="bk-num">照合先</th><th class="bk-num">差額</th></tr></thead>
        <tbody>${amounts.map(([name,a,b])=>`<tr><td>${name}</td><td class="bk-num">${yen(a)}</td><td class="bk-num">${yen(b)}</td><td class="bk-num ${a!==b?"bk-low":""}">${yen(a-b)}</td></tr>`).join("")}</tbody></table>
      <p class="bk-note">月初・月末は承認済みの帳簿、取引・振替はCSV明細と比較します。差額は公式から照合先を引いた金額です。</p>
      ${x.issues.length?`<details open><summary>確認する項目</summary><ul>${x.issues.map(i=>`<li>${esc(i)}</li>`).join("")}</ul></details>`:""}
      <div class="ds-bar bk-ev-bar">${draft?`<button class="ds-btn primary sm" data-act="st-save" ${large?"disabled":""}>${saved[key]?"この月の記録を置き換える":"照合記録を保存"}</button>
        <button class="ds-btn sm" data-act="st-cancel">取り消す</button>${large?"月の保存上限256 KiBを超えています。プレビューのみ利用できます。":""}`:
        `<button class="ds-btn sm" data-act="st-ask">照合内容を相談</button>`}</div>
    </section><section class="ds-card bk-stripe"><strong>取引と入金　${report.rows.length}件</strong>
      ${report.rows.map(r=>`<details><summary>${esc(r.date.slice(5))}　${esc(Object.hasOwn(label,r.category)?label[r.category]:r.category)}　${yen(r.net)} <span class="bk-note">${esc(x.notes[r.id]||"")} ${esc((x.matches[r.id]||[]).join(" / ")||"未照合")}</span></summary>
        <div>総額 ${yen(r.gross)}　手数料 ${yen(r.fee)}　純額 ${yen(r.net)} ${esc(r.status||"")}</div>
        ${x.links[r.id]?`<div>関連明細　${esc(x.links[r.id].join(" / "))}</div>`:""}
        <div class="bk-memo">${esc([...new Set([r.id,r.source,r.charge,r.intent,r.invoice,r.subscription,r.payout].filter(Boolean))].join(" / "))}</div></details>`).join("")}</section>`;
  }
  function view() {
    const key=month();
    if (selectedMonth!==key) { draft=null; error=""; selectedMonth=key; }
    const report=draft || saved[key];
    let html="";
    try { if (report) html=result(report); }
    catch (e) { html=`<p class="bk-warn">${esc(e.message)}</p>`; }
    return `<section class="ds-card bk-stripe"><div class="ds-h">Stripe 残高レポート</div>
      <p>${esc(key)} の残高サマリー・取引明細・入金明細を一緒に選択してください。</p>
      <label class="ds-btn sm bk-file-picker">CSVを3件選択<input id="bkStripeFiles" type="file" multiple accept=".csv,text/csv" aria-label="Stripe CSV 3件"></label>
      <p class="bk-note">円建て・日本時間・英語列名のCSV。保存するのは金額、日付、区分、状態、関連IDです。仕訳は変更しません。</p>
      ${error?`<p role="alert" class="bk-warn">${esc(error)}</p>`:""}</section>${html}`;
  }
  function mount() {
    const input=document.getElementById("bkStripeFiles"), key=month();
    input.onchange=async()=>{
      input.disabled=true;
      try {
        const files=[...input.files];
        if (files.length!==3) throw new Error("3ファイルをまとめて選択してください");
        const parsed=BKStripeCheck.parse(key,await Promise.all(files.map(f=>f.text())));
        if (!input.isConnected) return;
        BKStripeCheck.reconcile(key,{...saved,[key]:parsed},all(),settings());
        draft=parsed;
        error="";
      } catch (e) {
        if (!input.isConnected) return;
        draft=null;
        error=e.message;
      }
      draw();
    };
  }
  async function click(el) {
    const key=month();
    if (el.dataset.act==="st-ask") return DSUI.chat(`会計帳簿の ${key} の保存済みStripe照合を再計算して、差額と未照合の原因、必要な仕訳案を教えて。まだ登録しないで。`);
    if (el.dataset.act==="st-save" && draft?.month===key) {
      el.disabled=true;
      await DayShirube.call("store.set",{group,key,value:draft,expected:saved[key]??null});
      await reload();
      DSUI.toast("Stripeの照合記録を保存しました");
    }
    draft=null;
    draw();
  }
  return {load,view,mount,click};
};
