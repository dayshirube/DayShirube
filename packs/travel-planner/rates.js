/* 現地通貨1単位を円にそろえ、観測日ごとの値を予算に引き継ぐ。 */
window.TravelRates = (() => {
  "use strict";
  const { esc } = DSUI;   // エスケープ・日付は部品（DSUI）から
  const source = "https://frankfurter.dev/";
  const periods = [7, 30, 90, 180];
  const requests = new Map();
  let lastView = {};
  const number = new Intl.NumberFormat("ja-JP", {maximumSignificantDigits: 6});
  const yen = new Intl.NumberFormat("ja-JP", {maximumFractionDigits: 0});
  const dayMs = 86400000;
  const stamp = day => Date.parse(day + "T00:00:00Z");
  const shortDay = day => day.slice(5).replace("-", "/");

  function savedRate(trip) {
    const fx = trip.fx;
    return fx?.currency === trip.currency && fx.rate > 0
      ? '<span class="tr-fx-saved">見積に使用中　1 ' + esc(trip.currency) + ' = ' + number.format(fx.rate) + ' 円（' + esc(fx.date) + '）</span>' : "";
  }

  function render(trip) {
    const domestic = trip.currency === "JPY";
    return '<section class="tr-fx" data-tr-fx aria-label="為替の推移"><div class="tr-fx-heading"><div><h3>為替の推移</h3>' +
      (domestic ? '' : '<small>' + esc(trip.currency) + ' / JPY</small>') +
      '</div><div data-fx-periods></div></div><div data-fx-body aria-live="polite">' +
      (domestic ? '<p>旅費と予算はどちらも日本円です。1円単位でそのまま比較できます。</p>'
                : '<p>参照レートを取得しています…</p>' + savedRate(trip)) + '</div></section>';
  }

  function load(currency) {
    if (!requests.has(currency)) {
      requests.set(currency, apiGet("/api/travel-planner/rates?currency=" + encodeURIComponent(currency))
        .finally(() => requests.delete(currency)));
    }
    return requests.get(currency);
  }

  function chart(rows, availableWidth) {
    const width = Math.min(960, Math.max(255, availableWidth));
    const height = width < 420 ? 150 : 175;
    const top = 12, bottom = height - 20, left = 4, right = width - 66;
    const values = rows.map(point => point.rate);
    const lo = Math.min(...values), hi = Math.max(...values);
    const first = rows[0], last = rows[rows.length - 1];
    const firstMs = stamp(first.date), timeSpan = stamp(last.date) - firstMs;
    const pad = (hi - lo || hi * 0.01) * 0.14;
    const minScale = Math.max(0, lo - pad), maxScale = hi + pad;
    const y = value => bottom - (value - minScale) / (maxScale - minScale) * (bottom - top);
    const x = date => timeSpan ? left + (stamp(date) - firstMs) / timeSpan * (right - left) : (left + right) / 2;
    const line = rows.map(point => x(point.date).toFixed(2) + "," + y(point.rate).toFixed(2)).join(" ");
    const ticks = (hi === lo ? [lo] : [hi, (hi + lo) / 2, lo]).map(value =>
      '<line class="tr-fx-grid" x1="' + left + '" x2="' + right + '" y1="' + y(value) + '" y2="' + y(value) + '"/>' +
      '<text x="' + (right + 8) + '" y="' + (y(value) + 4) + '">' + number.format(value) + '</text>').join("");
    return '<svg class="tr-fx-plot" viewBox="0 0 ' + width + ' ' + height + '" role="slider" tabindex="0" aria-label="為替の推移。左右キーで日別の値を確認" ' +
      'aria-valuemin="1" aria-valuemax="' + rows.length + '" aria-valuenow="' + rows.length + '" aria-valuetext="' +
      esc(last.date + '、' + number.format(last.rate) + '円') + '">' +
      '<title>' + esc(first.date + 'から' + last.date + 'まで。安値' + number.format(lo) + '円、高値' + number.format(hi) + '円。') + '</title>' +
      ticks + (rows.length > 1 ? '<polygon class="tr-fx-area" points="' + left + ',' + bottom + ' ' + line + ' ' + right + ',' + bottom + '"/>' : '') +
      '<polyline class="tr-fx-line" points="' + line + '"/><circle cx="' + x(last.date) + '" cy="' + y(last.rate) + '" r="4" class="tr-fx-end"/>' +
      '<text x="' + left + '" y="' + (height - 2) + '">' + shortDay(first.date) + '</text>' +
      (rows.length > 1 ? '<text text-anchor="end" x="' + right + '" y="' + (height - 2) + '">' + shortDay(last.date) + '</text>' : '') +
      '<g class="tr-fx-marker" visibility="hidden" aria-hidden="true"><line y1="' + top + '" y2="' + bottom + '"/><circle r="4"/>' +
      '<g><rect rx="4" width="154" height="22"/><text x="7" y="15"></text></g></g></svg>';
  }

  function bind(root, trip, onRate) {
    const section = root.querySelector("[data-tr-fx]");
    if (!section || trip.currency === "JPY") return;
    const body = section.querySelector("[data-fx-body]");
    const controls = section.querySelector("[data-fx-periods]");
    const currency = trip.currency;
    const viewKey = [trip.id || trip.cover || "", currency].join("/");
    if (lastView.key !== viewKey) lastView = {key: viewKey, days: 90, amount: "100"};
    let days = lastView.days, data, amount = lastView.amount, adopted = trip.fx, displayed = [];

    function draw() {
      if (!data) return;
      const quoted = data.points || [];
      const latest = quoted[quoted.length - 1];
      const current = savedRate({...trip, fx: adopted});
      if (!latest) {
        controls.replaceChildren();
        body.innerHTML = '<p class="tr-fx-notice">' + esc(data.message || "参照レートを取得できませんでした。") + '</p>' +
          current + '<div class="tr-fx-foot"><button type="button" class="btn sm" data-fx-retry>再取得</button>' + TravelModel.link(source, "Frankfurter") + '</div>';
        return;
      }
      controls.innerHTML = '<div class="tr-fx-tabs" role="group" aria-label="表示期間">' + periods.map(period =>
        '<button type="button" data-fx-days="' + period + '" aria-pressed="' + (period === days) + '">' + period + '日</button>').join("") + '</div>';
      const cutoff = stamp(latest.date) - (days - 1) * dayMs;
      const rows = quoted.filter(point => stamp(point.date) >= cutoff);
      displayed = rows;
      const first = rows[0];
      const change = (latest.rate / first.rate - 1) * 100;
      const absolute = Math.abs(change).toLocaleString("ja-JP", {maximumFractionDigits: 2});
      const direction = change > 0 ? "円安" : "円高";
      const trend = rows.length === 1 ? "観測値は1件" : change === 0 ? "期間初から横ばい" :
        (change > 0 ? "↗ +" : "↘ −") + absolute + "% · " + direction;
      const used = adopted?.currency === currency && adopted?.rate === latest.rate && adopted?.date === latest.date;
      let adoptionLabel = used ? "このレートを使用中" : "このレートを旅費の見積に使う";
      if (!trip.id) adoptionLabel = "旅を作成すると見積に反映できます";
      else if (!used && typeof EDIT !== "undefined" && !EDIT) adoptionLabel = "編集モードで見積に反映できます";
      const canAdopt = !!trip.id && !used && (typeof EDIT === "undefined" || EDIT);
      const status = data.status === "stale" ? '<p class="tr-fx-notice">更新できなかったため、取得済みの履歴を表示しています。 <button type="button" data-fx-retry>再取得</button></p>' : "";
      body.innerHTML = status + '<div class="tr-fx-quote"><div><small>1 ' + esc(currency) + ' あたりの円</small><strong>' +
        number.format(latest.rate) + '<em>円</em></strong></div><span class="tr-fx-trend">' + trend + '</span></div>' +
        '<div class="tr-fx-asof">' + esc(latest.date) + ' の参照レート</div>' + chart(rows, body.clientWidth) +
        '<div class="tr-fx-foot"><small>' + esc(first.date) + ' 〜 ' + esc(latest.date) + ' ・ ' + rows.length + ' 観測日</small>' +
        TravelModel.link(source, "Frankfurter") + '</div>' +
        '<div class="tr-fx-estimate"><label>現地での支払額<span><input data-fx-amount type="number" inputmode="decimal" min="0" step="any" value="' + esc(amount) + '"><b>' + esc(currency) +
        '</b></span></label><div><small>日本円の目安</small><output data-fx-result></output></div></div>' +
        '<div class="tr-fx-adoption"><button class="btn sm" type="button" data-fx-adopt ' + (canAdopt ? '' : 'disabled') + '>' +
        adoptionLabel + '</button>' + (used ? '' : current) + '<span role="status" data-fx-error></span></div>' +
        '<details class="tr-fx-table"><summary>観測日ごとのレート</summary><div><table><thead><tr><th>観測日</th><th>1 ' + esc(currency) +
        ' あたりの円</th></tr></thead><tbody>' + rows.slice().reverse().map(point =>
          '<tr><td>' + esc(point.date) + '</td><td>' + number.format(point.rate) + '</td></tr>').join("") + '</tbody></table></div></details>' +
        '<small class="tr-fx-note">各機関の公表値をもとにした参考値です。両替やカードの手数料は別途かかります。' +
        (data.fetchedAt ? ' 取得日 ' + esc(data.fetchedAt.slice(0, 10)) + '（UTC）' : '') + '</small>';
      convert();
    }

    function inspect(plot, index) {
      const point = displayed[index];
      const position = plot.querySelector("polyline").points.getItem(index);
      const marker = plot.querySelector(".tr-fx-marker");
      const caption = point.date + "  " + number.format(point.rate) + " 円";
      plot.setAttribute("aria-valuenow", index + 1);
      plot.setAttribute("aria-valuetext", caption);
      marker.setAttribute("visibility", "visible");
      marker.setAttribute("transform", "translate(" + position.x + ",0)");
      marker.querySelector("circle").setAttribute("cy", position.y);
      marker.querySelector("text").textContent = caption;
      const labelWidth = Math.ceil(marker.querySelector("text").getComputedTextLength()) + 14;
      const labelX = Math.min(4, plot.viewBox.baseVal.width - position.x - labelWidth);
      const labelY = position.y < 32 ? position.y + 8 : position.y - 27;
      marker.querySelector("rect").setAttribute("width", labelWidth);
      marker.querySelector("g").setAttribute("transform", "translate(" + labelX + "," + labelY + ")");
    }

    function convert() {
      const result = body.querySelector("[data-fx-result]");
      if (!result) return;
      const latest = data.points[data.points.length - 1];
      const total = Number(amount) * latest.rate;
      result.textContent = amount !== "" && Number.isFinite(total) && total >= 0 ? yen.format(total) + " 円" : "—";
    }

    async function refresh() {
      try { data = await load(currency); }
      catch { data = {points: [], message: "為替サービスに接続できませんでした。"}; }
      if (section.isConnected) draw();
    }

    section.onclick = async event => {
      const button = event.target.closest("button");
      if (!button || button.disabled) return;
      if (button.hasAttribute("data-fx-days")) {
        days = Number(button.dataset.fxDays);
        lastView.days = days;
        draw();
        controls.querySelector('[aria-pressed="true"]').focus({preventScroll: true});
      } else if (button.hasAttribute("data-fx-retry")) {
        button.disabled = true;
        button.textContent = "取得中…";
        await refresh();
      } else if (button.hasAttribute("data-fx-adopt") && data?.points?.length) {
        button.disabled = true;
        const latest = data.points[data.points.length - 1];
        const fx = {currency, rate: latest.rate, date: latest.date, source};
        try {
          const result = await onRate(fx);
          if (result !== false) adopted = fx;
          if (section.isConnected) draw();
        } catch (error) {
          button.disabled = false;
          body.querySelector("[data-fx-error]").textContent = error.message || "保存できませんでした。";
        }
      }
    };
    section.oninput = event => {
      if (event.target.hasAttribute("data-fx-amount")) {
        amount = event.target.value;
        lastView.amount = amount;
        convert();
      }
    };
    section.onpointermove = event => {
      const plot = event.target.closest(".tr-fx-plot");
      if (!plot || !displayed.length) return;
      const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(plot.getScreenCTM().inverse());
      const positions = plot.querySelector("polyline").points;
      let index = 0;
      while (index + 1 < positions.length &&
             local.x > (positions.getItem(index).x + positions.getItem(index + 1).x) / 2) index++;
      inspect(plot, index);
    };
    section.onpointerout = event => {
      const plot = event.target.closest(".tr-fx-plot");
      if (plot && !plot.contains(event.relatedTarget) && document.activeElement !== plot)
        plot.querySelector(".tr-fx-marker").setAttribute("visibility", "hidden");
    };
    section.onfocusin = event => {
      if (event.target.matches(".tr-fx-plot")) inspect(event.target, Number(event.target.getAttribute("aria-valuenow")) - 1);
    };
    section.onfocusout = event => {
      if (event.target.matches(".tr-fx-plot")) event.target.querySelector(".tr-fx-marker").setAttribute("visibility", "hidden");
    };
    section.onkeydown = event => {
      if (!event.target.matches(".tr-fx-plot")) return;
      const current = Number(event.target.getAttribute("aria-valuenow")) - 1;
      const next = {ArrowLeft: current - 1, ArrowRight: current + 1, ArrowDown: current - 1, ArrowUp: current + 1,
                    Home: 0, End: displayed.length - 1}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      inspect(event.target, Math.max(0, Math.min(displayed.length - 1, next)));
    };
    refresh();
  }
  return {render, bind};
})();
