/* 単独の割り勘グループと旅行の費用画面で使う精算計算。 */
window.SplitSettlement = (() => {
  "use strict";

  const step = currency => currency === "JPY" ? 1 : 0.01;

  function currencyFor(group, entries) {
    if (group.currency === "JPY" || (group.fx?.rate > 0 && group.fx.currency === group.currency)) return "JPY";
    if (entries.every(row => row.priceCurrency !== "JPY")) return group.currency;
    return entries.every(row => row.priceCurrency === "JPY") ? "JPY" : null;
  }

  function transfersFor(rows, unit) {
    const ordered = balances => balances.sort((a, b) => b.left - a.left);
    const creditors = ordered(rows.filter(row => row.balance >= unit / 2)
      .map(row => ({name: row.name, left: row.balance})));
    const debtors = ordered(rows.filter(row => row.balance <= -unit / 2)
      .map(row => ({name: row.name, left: -row.balance})));
    const transfers = [];
    let payer = 0, recipient = 0;
    while (payer < debtors.length && recipient < creditors.length) {
      const from = debtors[payer], to = creditors[recipient];
      const payment = Math.min(from.left, to.left);
      const amount = Math.round(payment / unit) * unit;
      if (amount >= unit) transfers.push({from: from.name, to: to.name, amount});
      from.left -= payment;
      to.left -= payment;
      if (from.left < unit / 2) payer++;
      if (to.left < unit / 2) recipient++;
    }
    return transfers;
  }

  function settle(group, {roundShares = true} = {}) {
    const members = group.members || [];
    if (members.length < 2) return {ready: false};
    const expenses = group.spend || [];
    const paid = expenses.filter(expense => expense.paidBy);
    const unpaid = expenses.length - paid.length;
    const done = group.settlements || [];
    const cur = currencyFor(group, [...paid, ...done]);
    if (!cur) return {ready: true, cur, unpaid, done};

    const unit = step(cur);
    const value = entry => cur === "JPY" && group.currency !== "JPY" && entry.priceCurrency !== "JPY"
      ? entry.amount * group.fx.rate : entry.amount;
    const ledger = new Map(members.map(name => [name, {name, paid: 0, share: 0, balance: 0}]));
    for (const expense of paid) {
      const people = expense.split?.length ? expense.split : members;
      const amount = value(expense);
      if (roundShares) {
        // 最小通貨単位に分け、余りを参加者順に割り当てて合計を支出と一致させる。
        const units = Math.round(amount / unit);
        const share = Math.floor(units / people.length);
        const remainder = units % people.length;
        ledger.get(expense.paidBy).paid += units * unit;
        people.forEach((name, index) => {
          ledger.get(name).share += (share + (index < remainder ? 1 : 0)) * unit;
        });
      } else {
        ledger.get(expense.paidBy).paid += amount;
        for (const name of people) ledger.get(name).share += amount / people.length;
      }
    }
    for (const payment of done) {
      const amount = value(payment);
      ledger.get(payment.from).balance += amount;
      ledger.get(payment.to).balance -= amount;
    }
    const rows = [...ledger.values()];
    for (const row of rows) row.balance += row.paid - row.share;
    return {ready: true, cur, rows, transfers: transfersFor(rows, unit), unpaid, done, paid: paid.length};
  }

  return {settle, step};
})();
