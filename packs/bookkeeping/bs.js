// Balance sheet tab (blue-return statement page 4): opening on Jan 1 and closing at the selected month end.
window.BKBalance = (ctx) => {
  const { esc, yen } = DSUI;
  const LABEL = { 普通預金: "普通預金（決算書は「その他の預金」）" };

  function view() {
    const y = ctx.year(), ym = ctx.ym(), all = ctx.allEntries();
    const b = BK.balanceSheet(all, ctx.settings(), y, ym);
    const end = ym.endsWith("-12") ? "12月31日（期末）" : `${Number(ym.slice(5))}月末`;
    if (!b.assets.length && !b.liabs.length && !b.capital.open && !b.capital.close && !b.profit) {
      return `<div class="ds-card">${DSUI.empty({ title: `${y}年の残高はまだありません`, body: "承認した仕訳から、資産・負債・元入金を集計します" })}</div>${ctx.openingPanel()}`;
    }
    const head = `<thead><tr><th>科目</th><th class="bk-num">1月1日（期首）</th><th class="bk-num">${esc(end)}</th></tr></thead>`;
    const line = (r) => `<tr><td>${esc(LABEL[r.name] || r.name)}</td><td class="bk-num">${esc(yen(r.open))}</td><td class="bk-num">${esc(yen(r.close))}</td></tr>`;
    const total = (label, o, c) => `<tr class="bk-total"><td>${esc(label)}</td><td class="bk-num">${esc(yen(o))}</td><td class="bk-num">${esc(yen(c))}</td></tr>`;
    return `${b.balanced ? "" : `<p class="bk-warn">左右の合計が合いません。下の「期首残高を直す」で期首の残高を確かめてください</p>`}
      ${b.unknown.length ? `<p class="bk-warn">科目の一覧に無い科目があります：${esc(b.unknown.join("、"))}</p>` : ""}
      <div class="bk-bs">
        <div class="ds-card bk-scroll"><div class="ds-h">資産の部</div><table class="ds-table">${head}<tbody>
          ${b.assets.map(line).join("")}${total("合計", b.total.assetsOpen, b.total.assetsClose)}</tbody></table></div>
        <div class="ds-card bk-scroll"><div class="ds-h">負債・資本の部</div><table class="ds-table">${head}<tbody>
          ${b.liabs.map(line).join("")}
          ${line({ name: "元入金", open: b.capital.open, close: b.capital.close })}
          <tr><td>青色申告特別控除前の所得金額</td><td class="bk-num"></td><td class="bk-num">${esc(yen(b.profit))}</td></tr>
          ${total("合計", b.total.rightOpen, b.total.rightClose)}</tbody></table></div>
      </div>
      <p class="bk-note">承認した仕訳だけを数えます。期首は前の年の期末から繰り越し、事業主貸・事業主借と前の年の所得は元入金にまとめます。</p>${ctx.openingPanel()}`;
  }
  return { view };
};
