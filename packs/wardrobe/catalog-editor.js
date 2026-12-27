/* アイテムの購入記録と写真を同じカードで見返し、必要なところだけ直す。 */
window.WardrobeCatalogEditor = (() => {
  "use strict";
  const ui = () => window.WardrobeCatalog;
  const html = value => ui().html(value);
  const icon = (name, size) => ui().icon(name, size);
  const colors = [
    ["アイボリー","#e8e4d8"], ["ベージュ","#c9b397"], ["オリーブ","#7f886b"], ["ネイビー","#384456"],
    ["チャコール","#484644"], ["ブラウン","#8d6654"], ["ブルー","#739ab5"], ["ローズ","#b27c80"]
  ];
  let active;
  function button(action, label, kind = "", symbol = "") {
    return `<button type="button" class="wdc-button ${kind}" data-wde-action="${action}">${symbol ? icon(symbol, 16) : ""}${label}</button>`;
  }
  function row(label, value) {
    return `<div><dt>${label}</dt><dd>${value || '<span class="wdc-unset">未登録</span>'}</dd></div>`;
  }
  function detailContent(ctx, item) {
    const tag = item.status === "wishlist" ? "購入候補" : "持っている服";
    const shape = ui().styles[item.category]?.[item.shape];
    return `<div class="wdc-detail-grid"><div class="wdc-detail-photo">${ui().picture(item)}</div><div class="wdc-detail-text">
      <p class="wdc-detail-class"><i style="--swatch:${ui().safeColor(item.color)}"></i>${html(ui().categories[item.category])}<span>／</span>${tag}</p>
      <h3>${html(item.name)}</h3>
      <dl class="wdc-description">${row("ブランド・メーカー", html(item.brand))}${row(item.status === "wishlist" ? "取扱店" : "購入店", html(item.store))}
      ${item.status === "owned" || item.purchasedOn ? row("購入日", html(item.purchasedOn?.replace(/-/g, "."))) : ""}
      ${shape ? row("形", html(shape)) : ""}</dl>${item.note ? `<p class="wdc-detail-note">${html(item.note)}</p>` : ""}
      </div></div>`;
  }
  function options(values, selected) {
    return Object.entries(values).map(([value,label]) => `<option value="${html(value)}"${value === selected ? " selected" : ""}>${html(label)}</option>`).join("");
  }
  function shapeOptions(category, shape) {
    return options({"":"名前から選ぶ", ...ui().styles[category]}, shape || "");
  }
  function field(label, name, value, attrs = "") {
    return `<label class="wdc-field"><span>${label}</span><input name="${name}" value="${html(value)}" ${attrs}></label>`;
  }
  function editorContent(item) {
    const selected = ui().safeColor(item.color);
    const hasShapes = Object.keys(ui().styles[item.category] || {}).length > 0;
    return `<div class="wdc-edit-grid"><div class="wdc-image-field">
      <div class="wdc-edit-photo" data-wde-preview></div>
      <div class="wdc-upload-controls"><label class="wdc-button wdc-upload">${icon("photo",16)}<span data-wde-upload-label>写真を選ぶ</span><input type="file" name="photoFile" accept="image/jpeg,image/png,image/webp,image/avif,image/gif,image/heic,image/heif" aria-label="服の写真"></label>
      ${DSUI.iconButton("trash", "写真を外す", {data:{wdeAction:"clear-photo"}})}</div>
      <p class="wdc-help">服が中央に写った写真を選ぶと、試着に使う色を拾えます。</p>
      <div class="wdc-back" data-wde-back><span class="wdc-back-thumb"></span><label class="wdc-button wdc-upload">${icon("photo",16)}<span>背面の写真</span><input type="file" name="backFile" accept="image/jpeg,image/png,image/webp,image/avif,image/gif,image/heic,image/heif" aria-label="服の背面の写真"></label>
      ${DSUI.iconButton("trash", "背面の写真を外す", {data:{wdeAction:"clear-back"}})}</div>
      </div><div class="wdc-edit-fields">
      <fieldset class="wdc-status"><legend>登録先</legend>
        ${[["owned","クローゼット"],["wishlist","購入候補"]].map(([value,label]) => `<label><input type="radio" name="status" value="${value}"${value === item.status ? " checked" : ""}><span>${label}</span></label>`).join("")}</fieldset>
      ${field("服の名前", "name", item.name, 'required maxlength="120" placeholder="例　コットンシャツ" autocomplete="off"')}
      <div class="wdc-field-pair"><label class="wdc-field"><span>種類</span><select name="category">${options(ui().categories, item.category)}</select></label>
      <label class="wdc-field wdc-shape"${hasShapes ? "" : " hidden"}><span>試着する形</span><select name="shape">${shapeOptions(item.category, item.shape)}</select></label></div>
      <fieldset class="wdc-colors"><legend>服の色</legend><div>${colors.map(([name,color]) =>
        `<button type="button" class="wdc-color-chip" style="--swatch:${color}" data-wde-color="${color}" aria-label="${name}" aria-pressed="${color === selected}" title="${name}"></button>`).join("")}
        <label class="wdc-custom-color"><input type="color" name="color" value="${selected}" aria-label="別の色を選ぶ"><span>色を選ぶ</span></label></div></fieldset>
      ${field("ブランド・メーカー", "brand", item.brand, 'maxlength="120" autocomplete="off"')}
      <div class="wdc-field-pair">${field('<span data-wde-store-label>購入店</span>', "store", item.store, 'maxlength="200" autocomplete="off"')}${field("購入日", "purchasedOn", item.purchasedOn, 'type="date"')}</div>
      <label class="wdc-field"><span>メモ</span><textarea name="note" maxlength="3000" rows="2" placeholder="素材、サイズ、合わせたい服など">${html(item.note)}</textarea></label>
      </div></div>`;
  }

  // 周囲と区別しやすい中央の画素をまとめ、一番多い色を初期値にする。入力後も色は選び直せる。
  async function sampleColor(source) {
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const context = canvas.getContext("2d", {willReadFrequently:true});
    if (!context) return "";
    context.drawImage(image, 0, 0, 32, 32);
    const data = context.getImageData(0, 0, 32, 32).data;
    const rgb = (x,y) => {const i = (y * 32 + x) * 4; return [data[i], data[i + 1], data[i + 2]];};
    const corners = [[1,1], [30,1], [1,30], [30,30]].map(([x,y]) => rgb(x,y));
    const buckets = new Map();
    for (let y = 7; y < 25; y++) for (let x = 9; x < 23; x++) {
      const pixel = rgb(x,y);
      const background = corners.filter(corner => pixel.reduce((sum, channel, i) => sum + Math.abs(channel - corner[i]), 0) < 48).length >= 2;
      const weight = background ? 1 : 5;
      const key = pixel.map(channel => channel >> 5).join("-");
      const bucket = buckets.get(key) || {score:0, sum:[0,0,0]};
      pixel.forEach((channel,i) => { bucket.sum[i] += channel * weight; });
      bucket.score += weight;
      buckets.set(key, bucket);
    }
    const winner = [...buckets.values()].sort((a,b) => b.score - a.score)[0];
    return "#" + winner.sum.map(channel => Math.round(channel / winner.score).toString(16).padStart(2,"0")).join("");
  }

  function open(ctx, initialMode, initialItem) {
    if (active) return;
    if (initialMode !== "detail" && ctx.editable === false) { ctx.notify("右上のペンで編集をオンにすると、服を登録できます。"); return; }
    const opener = document.activeElement;
    const dialog = document.createElement("dialog");
    dialog.className = "wdc-dialog";
    dialog.setAttribute("aria-labelledby", "wdc-dialog-title");
    active = {ctx, dialog};
    const ownItem = initialMode === "detail" && !ctx.demo;
    let mode = initialMode, item = {...initialItem}, photoData, backPhotoData, importing = false;
    let saving = false, processing = false, photoRequest = 0, manualColor = false;
    let didClose = false, readingField = "";
    function report(message) {
      const el = dialog.querySelector("[data-wde-error]");
      if (el) el.textContent = message || "";
    }
    function updateColor() {
      const color = dialog.querySelector("[name=color]")?.value;
      dialog.querySelectorAll("[data-wde-color]").forEach(el => el.setAttribute("aria-pressed", String(el.dataset.wdeColor === color)));
    }
    function updateStatus() {
      const wish = dialog.querySelector("[name=status]:checked")?.value === "wishlist";
      const label = dialog.querySelector("[data-wde-store-label]");
      if (label) label.textContent = wish ? "取扱店" : "購入店";
      const purchased = dialog.querySelector("[name=purchasedOn]")?.closest("label");
      if (purchased) purchased.hidden = wish && !item.purchasedOn;
    }
    // Used by "Finish as a photo" for the view from behind.
    function updateBack() {
      const box = dialog.querySelector("[data-wde-back]");
      if (!box) return;
      const source = backPhotoData === undefined ? WardrobeData.src(item.backPhoto) : backPhotoData;
      box.hidden = ["shoes","accessory"].includes(dialog.querySelector("[name=category]").value);
      box.querySelector(".wdc-back-thumb").innerHTML = source ? `<img src="${html(source)}" alt="服の背面">` : "";
      box.querySelector("[data-wde-action=clear-back]").hidden = !source;
    }
    function updatePreview() {
      const el = dialog.querySelector("[data-wde-preview]");
      if (!el) return;
      const field = name => dialog.querySelector(`[name="${name}"]`)?.value;
      const preview = {...item, category:field("category"), color:field("color")};
      const node = ui().pictureNode(preview);
      el.replaceChildren(node);
      const original = photoData === undefined && (item.photo || importing);
      if (photoData) {
        const img = new Image();
        img.src = photoData;
        img.alt = "選んだ服の写真";
        node.replaceChildren(img);
      } else if (original) ui().hydrate(node, item, ctx);
      dialog.querySelector("[data-wde-upload-label]").textContent = original || photoData ? "写真を変更" : "写真を選ぶ";
      dialog.querySelector("[data-wde-action=clear-photo]").hidden = !original && !photoData;
    }
    function render(next) {
      mode = next;
      const edit = ["add","edit","purchase","copy"].includes(mode);
      const title = {detail:"アイテム詳細", add:"服を登録", edit:"服を編集", purchase:"購入を記録", copy:"見本を自分の服に追加", remove:"服を削除"}[mode];
      let content, actions;
      if (mode === "detail") {
        content = detailContent(ctx, item);
        const writable = ctx.editable !== false;
        actions = `${writable && ownItem ? button("edit", "編集", "", "edit") : ""}${writable && ctx.demo ? button("copy", "自分の服に追加", "", "plus") : ""}
          ${writable && ownItem && item.status === "wishlist" ? button("purchase", "購入した", "", "bag") : ""}
          ${button("try", "試着する", "wdc-primary", "hanger")}`;
      } else if (mode === "remove") {
        const count = (ctx.state.looks || []).filter(look => (look.itemIds || []).includes(item.id)).length;
        content = `<div class="wdc-delete-body"><p>「${html(item.name)}」を削除しますか？</p>${count ? `<small>保存した ${count} 件のコーデからもこの服を外します。服が残らないコーデは削除されます。</small>` : ""}</div>`;
        actions = button("edit","戻る") + button("delete","削除する","wdc-danger","trash");
      } else {
        content = editorContent(item);
        actions = `${ownItem ? button("remove","削除","wdc-remove","trash") : ""}<span class="wdc-fill"></span>
          ${button("cancel","キャンセル") }<button type="submit" class="wdc-button wdc-primary" data-wde-save>${icon("check",16)}${ownItem ? "変更を保存" : "登録する"}</button>`;
      }
      dialog.innerHTML = `<form class="wdc-sheet"><header><h2 id="wdc-dialog-title" tabindex="-1">${title}</h2><button type="button" class="wdc-close" data-wde-action="close" aria-label="閉じる">${icon("close",19)}</button></header>
        <div class="wdc-sheet-body">${content}</div><p class="wdc-error" role="alert" data-wde-error></p><footer>${actions}</footer></form>`;
      if (edit) {updatePreview(); updateBack(); updateStatus();}
      if (mode === "detail") ui().hydrate(dialog.querySelector("[data-wdc-photo]"), item, ctx);
      if (dialog.open) focus();
    }
    function focus() {
      const target = ["add","edit","purchase","copy"].includes(mode) ? dialog.querySelector("[name=name]") : dialog.querySelector("#wdc-dialog-title");
      target?.focus({preventScroll:true});
    }
    function busy(value) {
      saving = value;
      dialog.setAttribute("aria-busy", String(value));
      dialog.querySelectorAll("button,input,textarea,select").forEach(el => { el.disabled = value; });
    }
    async function write(command, nextTab, message) {
      if (saving || processing || didClose) return;
      busy(true); report("");
      try {
        if (importing && command.action === "item.save" && photoData === undefined) {
          const url = ctx.image(initialItem);
          if (url) {
            const response = await loadingWait(fetch(url));
            if (!response.ok) throw new Error("見本の写真を読み込めません。写真を変更して登録できます。");
            command.photoData = await WardrobeData.prepareImage(await response.blob());
          }
        }
        await ctx.save(command);
      } catch (error) {
        if (!didClose) {busy(false); report(error.message || "保存できませんでした。");}
        return;
      }
      if (didClose) return;
      const status = nextTab === "wishlist" ? "wishlist" : "owned";
      ui().reset(status);
      dialog.close();
      await ctx.changed(nextTab);
      ctx.notify(message);
    }
    function saveForm() {
      const form = dialog.querySelector("form");
      if (!form.reportValidity()) return;
      const values = new FormData(form);
      const data = Object.fromEntries(["name","category","shape","status","color","brand","store","purchasedOn","note"].map(name => [name, String(values.get(name) || "").trim()]));
      if (!data.name) {report("服の名前を入力してください。"); form.elements.name.focus(); return;}
      const command = {action:"item.save", ...data};
      if (ownItem) command.id = item.id;
      if (photoData !== undefined) command.photoData = photoData;
      if (backPhotoData !== undefined) command.backPhotoData = backPhotoData;
      const tab = data.status === "wishlist" ? "wishlist" : "closet";
      write(command, tab, mode === "purchase" ? "購入を記録しました" : ownItem ? "服の記録を更新しました" : "服を登録しました");
    }
    dialog.onsubmit = event => { event.preventDefault(); if (dialog.querySelector("[data-wde-save]")) saveForm(); };
    dialog.onclick = event => {
      if (saving) return;
      const btn = event.target.closest("button");
      if (!btn) return;
      if (btn.hasAttribute("data-wde-color")) {
        manualColor = true;
        dialog.querySelector("[name=color]").value = btn.dataset.wdeColor;
        updateColor(); updatePreview(); return;
      }
      const action = btn.dataset.wdeAction;
      if (action === "close") dialog.close();
      if (action === "try") {dialog.close(); ctx.tryOn(initialItem);}
      if (action === "edit" || action === "purchase" || action === "copy") {
        item = {...initialItem}; photoData = backPhotoData = undefined; manualColor = false; importing = action === "copy";
        if (action === "purchase") item.status = "owned";
        // 見本の購入日と店は、本人の購入履歴に引き継がない。
        if (importing) { item.purchasedOn = ""; item.store = ""; }
        render(action);
      }
      if (action === "cancel") {
        photoRequest++; processing = false;
        if (initialMode === "detail") {item = {...initialItem}; importing = false; render("detail");}
        else dialog.close();
      }
      if (action === "remove") {photoRequest++; processing = false; render("remove");}
      if (action === "delete") write({action:"item.remove", id:item.id}, item.status === "wishlist" ? "wishlist" : "closet", "服を削除しました");
      if (action === "clear-back") {backPhotoData = ""; dialog.querySelector("[name=backFile]").value = ""; report(""); updateBack();}
      if (action === "clear-photo") {
        photoRequest++; processing = false; photoData = ""; report("");
        dialog.querySelector("[name=photoFile]").value = "";
        dialog.querySelector("[data-wde-save]").disabled = false;
        updatePreview();
      }
    };
    dialog.oninput = event => {
      report("");
      if (event.target.name === "color") {manualColor = true; updateColor(); updatePreview();}
    };
    dialog.onchange = async event => {
      const input = event.target;
      if (input.name === "status") {updateStatus(); return;}
      if (input.name === "category") {
        const shape = dialog.querySelector("[name=shape]");
        shape.innerHTML = shapeOptions(input.value, "");
        shape.closest("label").hidden = !Object.keys(ui().styles[input.value] || {}).length;
        updatePreview(); updateBack(); return;
      }
      if (!["photoFile","backFile"].includes(input.name) || !input.files[0]) return;
      if (processing && input.name !== readingField) {input.value = ""; report("前の写真を読み取っています。終わってから選んでください。"); return;}
      readingField = input.name;
      const request = ++photoRequest;
      const saveBtn = dialog.querySelector("[data-wde-save]");
      processing = true; saveBtn.disabled = true; report("");
      try {
        const source = await WardrobeData.prepareImage(input.files[0]);
        if (input.name === "backFile") {
          if (request === photoRequest && !didClose) {backPhotoData = source; updateBack();}
          return;
        }
        const color = await sampleColor(source).catch(() => "");
        if (request !== photoRequest || didClose) return;
        photoData = source;
        if (!manualColor && color) {dialog.querySelector("[name=color]").value = color; updateColor();}
        updatePreview();
      } catch (error) {
        if (request === photoRequest && !didClose) report(error.message || "写真を読み込めませんでした。");
      } finally {
        if (request === photoRequest) {processing = false; saveBtn.disabled = false;}
      }
    };
    dialog.oncancel = event => { if (saving) event.preventDefault(); };
    const hash = location.hash;
    const leave = () => { if (location.hash !== hash && dialog.open) dialog.close(); };
    window.addEventListener("hashchange", leave);
    dialog.onclose = () => {
      didClose = true; photoRequest++;
      window.removeEventListener("hashchange", leave); dialog.remove();
      if (active?.dialog === dialog) active = null;
      if (opener?.isConnected && location.hash === hash) opener.focus({preventScroll:true});
    };
    document.body.append(dialog);
    render(initialMode); dialog.showModal(); focus();
  }
  function close(ctx) { if (active?.ctx === ctx && active.dialog.open) active.dialog.close(); }
  return {open, close};
})();
