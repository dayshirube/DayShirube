/* 端末に保存した現地情報を、詳細画面と持ち歩くしおりで共有する。 */
window.TravelPlaces = (() => {
  "use strict";
  const { esc } = DSUI;   // エスケープ・日付は部品（DSUI）から
  const M = TravelModel;
  function hoursLabel(kind) {
    if (kind === "move") return tr("運行時間");
    if (kind === "stay") return tr("チェックイン・アウト");
    return kind === "food" ? tr("営業時間") : tr("利用時間");
  }
  const booking = item => item.booking || item.bookingRef || item.cancelBy
    ? [[[M.word("予約"), [M.bookings[item.booking || ""], item.bookingRef].filter(Boolean).join("　")]],
      item.cancelBy ? [[tr("無料キャンセル"), M.text.until(item.cancelBy)]] : []].flat() : [];
  const fields = item => [
    [item.kind === "move" ? tr("乗降場所") : tr("住所"), item.address],
    [hoursLabel(item.kind), item.hours],
    [item.kind === "move" ? tr("運休日") : tr("休業日"), item.closed],
    ...booking(item)
  ];
  function mapLink(trip, item) {
    if (M.placed(item)) return cmapGmap({ lat: item.lat, lng: item.lon });
    const query = [item.name, item.address || item.place, trip.destination].filter(Boolean).join(" ");
    return query ? "https://www.google.com/maps/search/?" + new URLSearchParams({ api: "1", query }) : "";
  }
  function references(item) {
    return [M.link(item.hoursUrl, tr("現地情報の出典")),
      item.url !== item.hoursUrl ? M.link(item.url, tr("参照先を開く")) : ""].filter(Boolean);
  }
  function paper(item, trip) {
    const rows = fields(item).filter(([, value]) => value);
    const info = rows.map(([label, value]) => '<div><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>').join("");
    return (info ? '<dl class="place-info">'+info+'</dl>' : "") +
      '<small class="place-source">'+[M.link(mapLink(trip,item), M.placed(item) ? tr("地図") : tr("地図で検索")), ...references(item),
        item.hoursChecked ? tr("現地情報の確認 {0}", {0: esc(item.hoursChecked)}) : ""].filter(Boolean).join("　")+'</small>';
  }
  function open(trip, item, trigger, onEdit) {
    if (!item || document.querySelector(".tr-dialog[open]")) return;
    const dialog = document.createElement("dialog");
    dialog.className = "tr-dialog tr-place-dialog";
    dialog.setAttribute("aria-labelledby", "tr-place-title");
    const positioned = M.placed(item);
    const day = item.day ? M.text.day(item.day) : tr("候補");
    const details = fields(item).map(([label, value]) => '<div><dt>'+esc(label)+'</dt><dd'+(value?"":' class="tr-place-missing"')+'>'+esc(value || M.word("未登録"))+'</dd></div>').join("");
    const links = [M.link(mapLink(trip,item), positioned ? tr("地図アプリで開く") : tr("地図で検索")), ...references(item)].filter(Boolean).join("");
    const amount = item.amount === null || item.amount === undefined ? tr("費用未入力") : M.money(item.amount,item.priceCurrency || trip.currency);
    dialog.innerHTML = '<header><span class="tr-place-type">'+M.icon(item.kind)+esc([M.kinds[item.kind], item.place].filter(Boolean).join("　/　"))+'</span><button type="button" aria-label="'+tr("閉じる")+'" data-close>×</button></header>'+
      '<h2 id="tr-place-title">'+esc(item.name)+'</h2><p class="tr-place-when">'+esc([day,item.time,item.mode,amount].filter(Boolean).join("　·　"))+'</p>'+
      (item.note?'<p class="tr-place-note">'+esc(item.note)+'</p>':"")+'<dl class="tr-place-facts">'+details+'</dl>'+
      (item.hoursChecked?'<p class="tr-place-checked">'+tr("現地情報の確認 {0}", {0: esc(item.hoursChecked)})+'</p>':"")+
      '<nav class="tr-place-links" aria-label="'+tr("地図と出典")+'">'+links+'</nav>'+
      (positioned?'<details class="tr-place-map"><summary>'+M.icon("map")+tr("周辺地図を表示")+'</summary><div class="cmap-box">'+DSUI.loading("area", tr("地図を読み込み中…"))+'</div></details>':"")+
      (onEdit?'<footer><button type="button" class="tr-btn tr-primary" data-edit>'+M.icon("edit")+tr("この場所を編集")+'</button></footer>':"");
    document.body.append(dialog);
    const box = dialog.querySelector(".cmap-box");
    if (box) {
      const disclosure = box.parentElement;
      function offline() {
        if (!box.isConnected) return;
        box.cmap?.remove();
        box.cmap = null;
        const hint = document.createElement("p");
        hint.className = "tr-place-offline";
        hint.setAttribute("role", "status");
        hint.innerHTML = M.icon("pin")+'<strong>'+tr("背景地図を読み込めませんでした")+'</strong><span>'+tr("緯度 {0}　経度 {1}", {0: esc(item.lat), 1: esc(item.lon)})+'</span>';
        box.replaceWith(hint);
      }
      box.addEventListener("error", event => {
        if (!event.target.matches?.("img.leaflet-tile")) return;
        queueMicrotask(() => {
          const tiles = [...box.querySelectorAll("img.leaflet-tile")];
          if (tiles.length && tiles.every(tile => tile.complete && !tile.naturalWidth)) offline();
        });
      }, true);
      box.dataset.cmapSrc = JSON.stringify({ points:[{name:item.name,lat:item.lat,lng:item.lon}] });
      disclosure.addEventListener("toggle", async () => {
        if (!disclosure.open || !box.isConnected) return;
        if (!box.dataset.cmapDone) {
          try { await cmapDraw(box); } catch { offline(); }
          if (!box.cmap) offline();
        }
        else box.cmap?.invalidateSize();
      });
    }
    dialog.addEventListener("close", () => {
      box?.cmap?.remove();
      const editing = dialog.returnValue === "edit";
      dialog.remove();
      if (trigger?.isConnected) trigger.focus({preventScroll:true});
      if (editing && onEdit) onEdit(item);
    }, {once:true});
    dialog.querySelector("[data-close]").onclick = () => dialog.close();
    if (onEdit) dialog.querySelector("[data-edit]").onclick = () => dialog.close("edit");
    dialog.showModal();
    return dialog;
  }
  return { open, paper, mapLink };
})();
