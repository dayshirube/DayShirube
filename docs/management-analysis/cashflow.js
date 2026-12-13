// Yen amounts, rounded when sales are split between current and deferred receipts.
const CashFlow = (() => {
  const defaults = {fixed:380000, deferred:30, investment:0, reserve:500000};
  const opening = {cash:760000, receivables:150000, equipment:240000, debt:400000, equity:750000};

  function close(previous, {sales, contribution, fixed, deferred, investment, loan=0}) {
    const receivables=Math.round(sales*deferred/100);
    const increase=receivables-previous.receivables;
    const receipts=sales-increase;
    const depreciation=Math.min(previous.equipment,10000);
    const profit=contribution-fixed-depreciation;
    const repayment=Math.min(previous.debt,20000);
    const operating=profit+depreciation-increase;
    const investing=investment ? -investment : 0;
    const financing=loan-repayment;
    const net=operating+investing+financing;
    const cash=previous.cash+net;
    const debt=previous.debt+financing;
    const equipment=previous.equipment+investment-depreciation;
    const equity=previous.equity+profit;
    const assets=cash+receivables+equipment;
    return {sales,contribution,fixed,profit,receipts,increase,depreciation,repayment,loan,
      operating,investing,financing,net,start:previous.cash,cash,receivables,equipment,debt,equity,assets};
  }

  function history(actual) {
    let previous=opening;
    return actual.map(([sales,contribution],i)=>previous=close(previous,{
      ...defaults,sales,contribution,investment:[0,0,120000,0,0,160000][i],loan:i===3?150000:0
    }));
  }

  // The strategy simulator returns cumulative figures. Initial campaign expenses
  // are already included in profit; the extra capital investment is paid once.
  function forecast(last,series,settings) {
    let previous=last;
    return series.map((row,i)=>previous=close(previous,{
      ...settings,investment:i===0?settings.investment:0,
      sales:row.revenue-(series[i-1]?.revenue??0),
      contribution:row.profit-(series[i-1]?.profit??0)
    }));
  }
  function outlook(rows,reserve) {
    const low=Math.min(...rows.map(r=>r.cash));
    return {low,lowIndex:rows.findIndex(r=>r.cash===low),below:rows.findIndex(r=>r.cash<reserve),
      short:rows.findIndex(r=>r.cash<0),need:Math.max(0,reserve-low)};
  }
  return {defaults,opening,close,history,forecast,outlook};
})();
if (typeof module!=='undefined') module.exports=CashFlow;
