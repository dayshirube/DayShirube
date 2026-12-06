/* 体重と直近7暦日の記録の平均。左右キーやタップでその日の数値を読む。 */
const BodyChart = (() => {
  "use strict";
  const {t: tr} = DSUI;
  const M = BodyMetrics;
  function weekComparison(point) {
    const delta = point.priorCount ? M.signed(point.mean-point.priorMean) : null;
    function week(label, first, last, mean, count) {
      const from=M.isoFromDay(first), to=M.isoFromDay(last);
      const showYear=from.slice(0,4)!==to.slice(0,4);
      return `<div class="bm-week"><span>${tr(label)}<small>${tr("{n}日分",{n:count})}</small></span>
        <strong>${count ? M.reading(mean)+"<small> kg</small>" : tr("未計測")}</strong>
        <span class="bm-week-period"><time datetime="${from}">${M.formatDay(from,showYear)}</time> – <time datetime="${to}">${M.formatDay(to,showYear)}</time></span></div>`;
    }
    return `<div class="bm-week-head"><h3>${tr("7日平均の比較")}</h3>
      ${delta===null ? "" : `<span class="bm-week-diff">${tr("前の7日比")} <b>${delta} kg</b></span>`}</div>
      <div class="bm-week-grid">${week("前の7日",point.day-13,point.day-7,point.priorMean,point.priorCount)}
        ${week("選択日までの7日",point.day-6,point.day,point.mean,point.count)}</div>`;
  }
  function mount(root, rows, period, selectedDay, onSelect) {
    const svg = root.querySelector("svg"), readout = root.querySelector("[data-bm-chart-read]");
    const panel=root.closest(".bm-trend"), headline=panel.querySelector("[data-bm-weight]"), dateLabel=panel.querySelector("[data-bm-weight-date]");
    const weekPanel=root.querySelector(".bm-weeks"), latest=panel.querySelector("[data-bm-latest]");
    const steps = panel.querySelectorAll("[data-bm-step]");
    const today = M.today(), points = M.weightSeries(rows, period, today);
    if (!points.length) return;
    let start = period === "all" ? points[0].day : M.dayNumber(today) - Number(period) + 1;
    let end = period === "all" ? points.at(-1).day : M.dayNumber(today);
    const singleDay = end === start;
    if (singleDay) {start -= .5; end += .5;}
    const values = points.flatMap(p => [p.weight, p.mean]);
    const min = values.reduce((a,b) => Math.min(a,b)), max = values.reduce((a,b) => Math.max(a,b));
    const aim = Math.max(.2, (max - min) / 3.1), magnitude = 10 ** Math.floor(Math.log10(aim));
    const step = [1,2,2.5,5,10].find(n => n * magnitude >= aim) * magnitude;
    let low = Math.max(0, Math.floor((min - step*.2) / step) * step);
    let high = Math.ceil((max + step*.2) / step) * step;
    while ((high - low) / step < 3) {high += step; if (low >= step) low -= step;}
    let active=points.findIndex(p => p.date===selectedDay), displayed="", x, y, width;
    if (active < 0) active=points.length-1;
    function highlight(index) {
      active = Math.max(0, Math.min(index, points.length - 1));
      const p = points[active], px = x(p.day), py = y(p.weight);
      svg.querySelector(".bm-guide").setAttribute("transform",`translate(${px} 0)`);
      svg.querySelector(".bm-point").setAttribute("transform",`translate(${px} ${py})`);
      if (p.date===displayed) return;
      displayed=p.date;
      headline.textContent=M.reading(p.weight);
      dateLabel.textContent=tr("{date}の計測",{date:M.formatDay(p.date,true)});
      latest.hidden=active===points.length-1;
      for (const b of steps) b.disabled=active+Number(b.dataset.bmStep)<0 || active+Number(b.dataset.bmStep)>=points.length;
      weekPanel.innerHTML=weekComparison(p);
      onSelect(active===points.length-1 ? "" : p.date);
      readout.textContent = tr("{date}　体重 {weight} kg ・ 7日平均 {mean} kg（{count}日分）",
        {date:M.formatDay(p.date),weight:M.reading(p.weight),mean:M.reading(p.mean),count:p.count});
      svg.setAttribute("aria-valuenow", active + 1);
      svg.setAttribute("aria-valuetext", readout.textContent);
    }
    function draw() {
      width = svg.getBoundingClientRect().width;
      if (width < 60) return;
      const H = 147, left = 36, right = 13, top = 10, bottom = H - 25;
      const space = width - left - right;
      x = n => left + (n - start) * space / (end - start);
      y = n => top + (high - n) * (bottom - top) / (high - low);
      const path = field => points.map((p, i) => `${i ? "L":"M"}${x(p.day).toFixed(2)},${y(p[field]).toFixed(2)}`).join(" ");
      svg.setAttribute("viewBox", `0 0 ${width} ${H}`);
      let grid = "", labels = "";
      for (let v = low; v <= high + step*.01; v += step) {
        grid += `<line class="bm-gridline" x1="${left}" x2="${width-right}" y1="${y(v)}" y2="${y(v)}"/>
          <text x="${left-7}" y="${y(v)+3}" text-anchor="end">${Number(v.toFixed(2))}</text>`;
      }
      const count = width < 360 ? 3 : 5;
      const days = singleDay ? [points[0].day] : new Set(Array.from({length:count}, (_,i) => Math.round(start + (end-start)*i/(count-1))));
      for (const day of days) {
        const date = new Date(day*86400000);
        const label = end-start>365 ? date.getUTCFullYear()+"/"+(date.getUTCMonth()+1) : (date.getUTCMonth()+1)+"/"+date.getUTCDate();
        labels += `<text x="${x(day)}" y="${H-4}" text-anchor="${day===start?"start":day===end?"end":"middle"}">${label}</text>`;
      }
      const line = path("weight");
      svg.innerHTML = `<defs><linearGradient id="bm-fill" x1="0" x2="0" y1="0" y2="1" gradientUnits="objectBoundingBox">
        <stop offset="0" stop-color="var(--bm-teal)" stop-opacity=".24"/><stop offset="1" stop-color="var(--bm-teal)" stop-opacity=".02"/></linearGradient></defs>
        ${grid}${labels}<path class="bm-area" d="${line} L${x(points.at(-1).day)},${bottom} L${x(points[0].day)},${bottom} Z"/>
        <path class="bm-weight-line" d="${line}"/><path class="bm-mean-line" d="${path("mean")}"/>
        ${points.length < 55 ? points.map(p => `<circle class="bm-dot" r="2.5" cx="${x(p.day)}" cy="${y(p.weight)}"/>`).join("") : ""}
        <line class="bm-guide" y1="${top}" y2="${bottom}"/><g class="bm-point"><circle r="6"/></g>`;
      highlight(active);
    }
    svg.setAttribute("aria-valuemin", 1); svg.setAttribute("aria-valuemax", points.length);
    latest.onclick = () => {if (x) highlight(points.length-1); svg.focus({preventScroll:true});};
    for (const b of steps) b.onclick = () => {if (x) highlight(active+Number(b.dataset.bmStep));};
    svg.onpointermove = svg.onpointerdown = event => {
      if (!x) return;
      const px = event.clientX - svg.getBoundingClientRect().left;
      let lo = 0, hi = points.length-1;
      while (lo < hi) {
        const middle = Math.floor((lo + hi)/2);
        if (px <= (x(points[middle].day)+x(points[middle+1].day))/2) hi = middle; else lo = middle+1;
      }
      highlight(lo);
    };
    svg.onkeydown = e => {
      const next = {ArrowLeft:active-1,ArrowRight:active+1,Home:0,End:points.length-1};
      if (!(e.key in next) || !x) return;
      e.preventDefault(); e.stopPropagation(); highlight(next[e.key]);
    };
    const observer = new ResizeObserver(draw); observer.observe(svg); draw();
    return () => observer.disconnect();
  }
  return {mount};
})();
