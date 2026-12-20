// Use the same form, transferred fields and confirmation fingerprint as the browser.
const fs = require("node:fs");
global.window = global;
global.crypto ||= require("node:crypto").webcrypto;
global.DSUI = {esc:String, yen:String};
for (const name of ["calc","return-form","return-calc","return-view","filing-model"]) require("../../" + name + ".js");
(async () => {
  const {settings, months, marks, report, seal} = JSON.parse(fs.readFileSync(0,"utf8"));
  const year = report.year;
  BK.bindChart(settings, months);
  const r = BKReturn.build(Object.values(months).flatMap(x=>x.entries), settings, year,
    Object.keys(months).filter(m=>months[m].period_history?.at(-1)?.action==="close"), marks);
  require("node:assert/strict").deepEqual(r, report);
  console.log(JSON.stringify({token:await BKFiling.token(year,settings,months,marks),
    fields:BKFiling.fields(r, marks), errors:BKReturnView({}).blockers(r,marks,seal)}));
})();
