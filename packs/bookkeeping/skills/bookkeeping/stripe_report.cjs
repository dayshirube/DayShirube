// Read only. The same parser and reconciliation run in the pack frame.
"use strict";
const fs = require("node:fs");
global.window=global;
require("../../calc.js");
require("../../stripe-check.js");
try {
  const {months,reports,entries,settings}=JSON.parse(fs.readFileSync(0,"utf8"));
  const files=process.argv.slice(2);
  if (files.length) reports[months[0]]=BKStripeCheck.parse(months[0], files.map(p=>fs.readFileSync(p,"utf8")));
  const results=months.map(month=>{
    if (!reports[month]) throw new Error(month+" はStripe照合記録がありません");
    const result=BKStripeCheck.reconcile(month,reports,entries,settings);
    if (months.length===1) result.rows=reports[month].rows;
    return result;
  });
  console.log(JSON.stringify(results));
} catch (err) {
  console.error(err.message);
  process.exitCode=1;
}
