/* チャットと同じ街の地図を使い、旅程・日別地図の描き直しでは表示範囲とピンを保つ。 */
window.TravelMaps = (() => {
  "use strict";
  const { esc } = DSUI;   // エスケープ・日付は部品（DSUI）から
  const M = TravelModel;
  let active = null;

  const location = item => [item.lat, item.lon];
  function directions(a, b, trip) {
    if (M.placed(a) && M.placed(b)) return cmapRoute({path:[location(a),location(b)]});
    const endpoint = item => M.placed(item) ? location(item).join(",") : [item.name,item.address||item.place,trip.destination].filter(Boolean).join(" ");
    return "https://www.google.com/maps/dir/?" + new URLSearchParams({api:"1",origin:endpoint(a),destination:endpoint(b)});
  }
  function render(trip, day, compact) {
    const items = M.dayItems(trip, day);
    if (!items.length) return compact ? "" : DSUI.empty({ body: tr("この日にはまだ予定がありません。"), icon: false });
    const located = items.filter(M.placed);
    let pin = 0;
    const stops = items.map((item,index) => {
      const placed = M.placed(item);
      if (placed) pin++;
      return '<li class="tr-geo-stop"><div class="tr-geo-stop-head"><span class="tr-geo-number'+(placed?'':' unlocated')+'">'+
        (placed ? pin : M.icon("pin"))+'</span><div><small>'+esc([item.time,M.kinds[item.kind]].filter(Boolean).join(tr(" ・ ")))+'</small>'+
        (placed ? '<button class="tr-geo-focus" type="button" data-geo-pin="'+(pin-1)+'">'+esc(item.name)+'</button>' : '<strong>'+esc(item.name)+'</strong>')+
        '</div></div><div class="tr-geo-links">'+M.link(TravelPlaces.mapLink(trip,item),placed?tr("Google マップ"):tr("場所を検索"))+
        (index ? M.link(directions(items[index-1],item,trip),tr("前の予定からの道順")) : '')+'</div></li>';
    }).join("");
    return '<div class="tr-geo'+(compact?' tr-geo-compact':' tr-geo-full')+'"><div class="tr-geo-main">'+
      (located.length ? '<div data-tr-geo-mount></div>' : '<p class="tr-geo-nopins">'+M.icon("pin")+tr("座標が登録された場所はありません。訪問先の名前から地図を検索できます。")+'</p>')+
      '</div><section class="tr-geo-places">'+(compact?'':'<h3>'+tr("立ち寄る場所")+'</h3>')+'<ol class="tr-geo-stops">'+stops+'</ol></section></div>';
  }
  function dataFor(items) {
    const points = items.filter(M.placed).map(item=>({name:item.name,lat:item.lat,lng:item.lon,time:item.time,day:item.day,
      note:[M.kinds[item.kind],item.mode,item.address||item.place].filter(Boolean).join(tr(" ・ "))}));
    const lines = [];
    for (let n=1;n<items.length;n++) {
      const a = items[n-1], b = items[n];
      if (!M.placed(a) || !M.placed(b) || Math.abs(a.lon-b.lon)>180) continue;
      lines.push({path:[location(a),location(b)],label:a.name+" → "+b.name,day:b.day,color:"#327254"});
    }
    return JSON.stringify({points,lines});
  }
  function stopMap(state) {
    clearTimeout(state.timer);
    const previous = state.box;
    state.box = null;
    state.markers = [];
    previous?.cmap?.remove();
  }
  function release() {
    if (active) stopMap(active);
    active = null;
  }
  function drawDiagram(state, message = "") {
    stopMap(state);
    state.frame.innerHTML = '<div class="tr-geo-diagram">'+TravelBook.routeDiagram(state.items)+'</div>';
    state.note.textContent = message || tr("保存した座標を訪問順に結んだ略図です。");
    setMode(state,"diagram");
  }
  function setMode(state, mode) {
    state.mode = mode;
    state.widget.querySelectorAll("[data-geo-mode]").forEach(button=>
      button.setAttribute("aria-pressed",String(button.dataset.geoMode===mode)));
    state.widget.querySelector("[data-geo-fit]").hidden = mode!=="tiles" || !state.markers.length;
    const shell=state.widget.closest(".tr-geo");
    shell?.querySelectorAll("[data-geo-pin]").forEach(button=>{button.disabled = mode !== "tiles" || !state.markers.length;});
  }
  async function drawStreet(state) {
    stopMap(state);
    state.frame.innerHTML = '<div class="cmap-box tr-geo-box" aria-label="'+tr("街の地図")+'">'+DSUI.loading("area", tr("街の地図を読み込み中…"))+'</div>';
    const box = state.frame.firstElementChild;
    state.box = box;
    box.dataset.cmapSrc = state.source;
    state.note.textContent = tr("地点間の線は訪問順です。実際の経路は各予定の道順で確認できます。");
    setMode(state,"tiles");
    const fallback = () => {
      if (active===state && state.box===box) drawDiagram(state,tr("街の地図を読み込めなかったため、保存した座標の略図を表示しています。"));
    };
    const loadedTile = () => [...box.querySelectorAll("img.leaflet-tile")].some(img=>img.complete && img.naturalWidth>0);
    const deadline = () => {
      clearTimeout(state.timer);
      state.timer = setTimeout(()=>{if (!loadedTile()) fallback();},12000);
    };
    deadline();
    try {
      await cmapDraw(box);
      if (active!==state || state.box!==box) return;
      if (!box.cmap) { fallback(); return; }
      box.cmap.eachLayer(layer=>{
        if (layer instanceof L.Marker) state.markers.push(layer);
        if (!(layer instanceof L.TileLayer)) return;
        layer.on("loading",deadline);
        layer.on("load",()=>{
          if (state.box!==box) return;
          clearTimeout(state.timer);
          if (!loadedTile()) queueMicrotask(fallback);
          else if ([...box.querySelectorAll("img.leaflet-tile")].some(img=>img.complete && !img.naturalWidth))
            state.note.textContent = tr("背景地図の一部を読み込めませんでした。保存した地点は番号ピンで表示しています。");
        });
        const tiles = [...box.querySelectorAll("img.leaflet-tile")];
        if (tiles.length && tiles.every(img=>img.complete) && !loadedTile()) queueMicrotask(fallback);
      });
      setMode(state,"tiles");
    } catch { fallback(); }
  }
  function bind(root, trip, day) {
    const shell = root.querySelector(".tr-geo");
    const mount = shell?.querySelector("[data-tr-geo-mount]");
    if (!mount || !trip) {release(); return;}
    const items = M.dayItems(trip,day), source = dataFor(items);
    const key = (trip.id||trip.cover||"")+"/"+day;
    if (active?.key === key && active.source === source) {
      // render(false) は #view の中身を作り直す。ピン・ポップアップも含めて元の地図を戻す。
      mount.replaceChildren(active.widget);
      active.box?.cmap?.invalidateSize({pan:false});
      setMode(active,active.mode);
    } else {
      release();
      const widget = document.createElement("div");
      widget.className = "tr-geo-widget";
      widget.innerHTML = '<div class="tr-geo-tools"><div class="tr-geo-switch" role="group" aria-label="'+tr("地図の表示")+'">'+
        '<button type="button" data-geo-mode="tiles">'+tr("街の地図")+'</button><button type="button" data-geo-mode="diagram">'+tr("訪問順の略図")+'</button></div>'+
        '<button type="button" class="tr-geo-fit" data-geo-fit hidden>'+tr("全地点を表示")+'</button></div>'+
        '<div class="tr-geo-frame"></div><p class="tr-geo-note" role="status"></p>';
      mount.replaceChildren(widget);
      const state = {key,source,items,widget,frame:widget.querySelector(".tr-geo-frame"),note:widget.querySelector(".tr-geo-note"),markers:[]};
      active = state;
      widget.onclick = event=>{
        if (event.target.closest("[data-geo-fit]") && state.box?.cmap) {
          const locations = state.markers.map(marker=>marker.getLatLng());
          if (locations.length===1) state.box.cmap.setView(locations[0],14);
          else if (locations.length) state.box.cmap.fitBounds(locations,{padding:[28,28],maxZoom:16});
          return;
        }
        const mode = event.target.closest("[data-geo-mode]")?.dataset.geoMode;
        if (!mode || mode===state.mode) return;
        if (mode==="tiles") drawStreet(state);
        else drawDiagram(state);
      };
      drawStreet(state);
    }
    const state = active;
    shell.onclick = event=>{
      const button = event.target.closest("[data-geo-pin]");
      if (!button || !state.box?.cmap) return;
      const marker = state.markers[Number(button.dataset.geoPin)];
      if (!marker) return;
      state.box.cmap.panTo(marker.getLatLng(),{animate:false});
      marker.openPopup();
      state.box.focus({preventScroll:true});
    };
  }
  window.addEventListener("hashchange",()=>{if (route()!=="travel-planner") release();});
  return {render,bind};
})();
