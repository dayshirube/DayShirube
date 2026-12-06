/* 日付別の計測値と、同じ記録を使うグラフ・立体表示の共通計算。 */
const BodyMetrics = (() => {
  "use strict";
  const parts = {
    chest: "胸囲", waist: "腹囲", hip: "ヒップ", arm: "上腕囲", thigh: "太もも囲",
  };
  const depths = {chestDepth:"胸部の厚み", waistDepth:"腹部の厚み", hipDepth:"ヒップの厚み"};
  const numeric = {weight: "体重", fat: "体脂肪率", height: "身長", ...parts, ...depths};
  const units = field => field === "weight" ? "kg" : field === "fat" ? "%" : "cm";
  const positive = v => typeof v === "number" && Number.isFinite(v) && v > 0;
  const measured = (row, field) => positive(row?.[field]);
  const shaped = row => Object.keys(parts).some(key => measured(row, key));
  const today = () => {
    const d = new Date();
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
  };
  const dayNumber = date => Date.parse(date + "T00:00:00Z") / 86400000;
  const isoFromDay = n => new Date(n * 86400000).toISOString().slice(0,10);
  const formatDay = (date, full = false) => new Date(date + "T00:00:00Z").toLocaleDateString(DSUI.locale(), {
    ...(full ? {year: "numeric"} : {}), month: "short", day: "numeric", timeZone: "UTC",
  });
  const decimal = value => value.toFixed(1);
  const measurementFormat = new Intl.NumberFormat("ja-JP",{useGrouping:false,minimumFractionDigits:1,maximumFractionDigits:2});
  const reading = value => measurementFormat.format(value);
  const signed = n => (Math.abs(n) < .005 ? "" : n > 0 ? "+" : "−") + reading(Math.abs(n));

  // RFM (Woolcott & Bergman, 2018). Only apply the explicitly selected adult equation
  // to this date's waist measurement. Preserve the device reading as a separate source.
  function estimate(row) {
    if (!measured(row, "height") || !measured(row, "waist") || !["male", "female"].includes(row.formula)) return null;
    const value = (row.formula === "male" ? 64 : 76) - 20 * row.height / row.waist;
    return value > 0 && value < 100 ? value : null;
  }
  function fatValue(row) {
    if (measured(row, "fat")) return {value: reading(row.fat), source: "体組成計"};
    const n = estimate(row);
    return n === null ? null : {value: String(Math.round(n)), source: "RFM推定"};
  }

  // 半径1の楕円の周長から相似な断面を作る。厚みも実測してある部位は
  // 前後径を固定し、周長が入力値に一致する横幅を二分法で求める。
  const proportions = {chest:[.54,.71],waist:[.465,.75],hip:[.55,.76],arm:[.167,1.06],thigh:[.312,1.09]};
  function perimeter(a,b) {
    const h = ((a-b)/(a+b))**2;
    return Math.PI*(a+b)*(1+3*h/(10+Math.sqrt(4-3*h)));
  }
  function section(row, part) {
    const [fraction, ratio] = proportions[part];
    const circumference = row?.[part] || (row?.height || 170)*fraction;
    const depth = row?.[part+"Depth"];
    if (measured(row,part) && positive(depth) && 2*depth < circumference) {
      let left = 0, right = circumference/2;
      for (let i = 0; i < 30; i++) {
        const middle = (left+right)/2;
        if (perimeter(middle,depth/2) > circumference) right = middle; else left = middle;
      }
      return {width:left+right, depth, measuredDepth:true};
    }
    const width = 2*circumference/perimeter(1,ratio);
    return {width, depth:width*ratio, measuredDepth:false};
  }

  // A day is also the store key. Only dates actually recorded count in the rolling mean.
  function weightSeries(rows, period, end) {
    const lastDay = dayNumber(end);
    const startDay = period === "all" ? -Infinity : lastDay - Number(period) + 1;
    const points = [];
    let weekStart = 0, priorStart = 0, weekTotal = 0, priorTotal = 0;
    const weights = rows.filter(row => measured(row, "weight")).map(row => ({...row, day: dayNumber(row.date)}));
    for (const [i, row] of weights.entries()) {
      weekTotal += row.weight;
      while (weights[weekStart].day < row.day - 6) {
        const weight = weights[weekStart++].weight;
        weekTotal -= weight;
        priorTotal += weight;
      }
      while (priorStart < weekStart && weights[priorStart].day < row.day - 13) priorTotal -= weights[priorStart++].weight;
      if (row.day >= startDay && row.day <= lastDay) {
        const count = i - weekStart + 1, priorCount = weekStart - priorStart;
        points.push({date:row.date,day:row.day,weight:row.weight,mean:weekTotal/count,count,
          priorCount,priorMean:priorCount ? priorTotal/priorCount : null});
      }
    }
    return points;
  }
  return {parts, depths, numeric, units, positive, measured, shaped, today, dayNumber, isoFromDay, formatDay, decimal, reading, signed, estimate, fatValue, section, weightSeries};
})();
