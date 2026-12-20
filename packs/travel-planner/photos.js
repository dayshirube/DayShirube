/* 選んだ写真の画素だけを、小さなしおり用 JPEG に描き直す。 */
window.TravelPhotos = (() => {
  "use strict";
  const { esc } = DSUI;   // エスケープ・日付は部品（DSUI）から
  const fileTypes = "image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic,image/heif";
  const metadata = [
    ["alt", "写真の説明", "例　海辺の通りから見た夕日", 500],
    ["credit", "撮影者・クレジット", "例　撮影者名、作品名", 300],
    ["source", "出典URL", "https://…", 2048],
    ["licenseUrl", "利用条件のURL", "https://…", 2048]
  ];

  const isHeif = file => /^image\/hei[cf]/i.test(file.type || "") || /\.hei[cf]$/i.test(file.name || "");
  const base64 = file => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(Error(tr("写真を読み込めませんでした。")));
    reader.readAsDataURL(file);
  });
  async function resizeJPEG(file, sizes) {
    const type = file.type.toLowerCase();
    if (type && !fileTypes.split(",").includes(type)) {
      throw Error(tr("JPEG、PNG、WebPなどの写真を選んでください。"));
    }
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      try { await image.decode(); }
      catch {
        // Chrome などは HEIC を開けない。Mac では編集サーバーで JPEG に変換してから縮小する。
        if (!isHeif(file)) throw Error(tr("この写真を読み込めませんでした。JPEG、PNG、WebP形式で保存し直して選んでください。"));
        image.src = (await api("/api/travel-photo-convert", {data: await base64(file)})).image;
        try { await image.decode(); }
        catch { throw Error(tr("HEIC の写真を変換できませんでした。写真アプリで JPEG に書き出してから選んでください。")); }
      }
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) throw Error(tr("このブラウザで写真を変換できませんでした。"));
      const originalEdge = Math.max(image.naturalWidth, image.naturalHeight);
      // 細部の多い写真は画質を保てる大きさまで段階的に縮小する。
      return sizes.map(({maxEdge, maxLength}) => {
        let edge = Math.min(maxEdge, originalEdge);
        while (edge >= 1) {
          const scale = edge / originalEdge;
          canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
          ctx.fillStyle = "white";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          for (const quality of [0.84, 0.70]) {
            const jpeg = canvas.toDataURL("image/jpeg", quality);
            if (jpeg.startsWith("data:image/jpeg;base64,") && jpeg.length <= maxLength) return jpeg;
          }
          edge = Math.floor(edge * 0.74);
        }
        throw Error(tr("この写真を縮小できませんでした。"));
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function choose(trip, onAccept) {
    const current = trip.photo || null;
    const original = TravelModel.dest(trip.cover);
    let image = current?.image || "";
    const source = image || TravelModel.asset(original);
    const search = new URL("https://commons.wikimedia.org/wiki/Special:MediaSearch");
    search.searchParams.set("type", "image");
    search.searchParams.set("search", trip.destination || trip.title || tr("旅行"));
    const fields = '<div class="wide tr-photo-preview">' +
      '<img data-preview ' + (source ? 'src="' + esc(source) + '"' : 'hidden') +
      ' alt="' + esc(current?.alt || original?.alt || "") + '">' +
      '<span data-preview-empty' + (source ? ' hidden' : '') + '>' + TravelModel.icon("book") + tr("表紙のプレビュー")+'</span></div>' +
      '<div class="wide tr-photo-pick"><label><span>'+tr("表紙に使う写真")+'</span><input type="file" data-file accept="' +
      fileTypes + ',.heic,.heif"></label><a class="tr-link" href="' + esc(search.href) +
      '" target="_blank" rel="noopener noreferrer">'+tr("Wikimedia Commonsで画像を探す ↗")+'</a></div>' +
      '<span class="wide tr-photo-status" role="status" aria-live="polite"></span>' +
      metadata.map(([key, label, placeholder, limit]) => '<label><span>' + esc(tr(label)) + '</span><input type="' +
        (key === "source" || key === "licenseUrl" ? "url" : "text") + '" name="' + key + '" maxlength="' + limit +
        '" value="' + esc(current?.[key] || "") + '" placeholder="' + esc(tr(placeholder)) + '"></label>').join("");
    let loading = false;
    let failed = false;
    let latest = 0;
    const dialog = TravelForms.modal({
      title: tr("しおりの表紙写真"), fields, accept: tr("表紙に使う"),
      onSave: async values => {
        if (loading || failed || !image) throw Error(tr("表紙に使う写真を選んでください。"));
        const photo = { image };
        for (const [key] of metadata) photo[key] = values[key].trim();
        for (const key of ["source", "licenseUrl"]) {
          if (!photo[key]) continue;
          const url = new URL(photo[key]);
          if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
            throw Error(tr("出典と利用条件には http または https のページを指定してください。"));
          }
        }
        await onAccept(photo);
      },
      onRemove: current ? () => onAccept(null) : undefined
    });
    if (!dialog) return;
    const fileInput = dialog.querySelector("[data-file]");
    const preview = dialog.querySelector("[data-preview]");
    const status = dialog.querySelector("[role=status]");
    const error = dialog.querySelector("[role=alert]");
    const submit = dialog.querySelector('button[type="submit"]');
    const remove = dialog.querySelector("[data-remove]");
    if (remove) remove.textContent = original ? tr("見本の表紙に戻す") : tr("写真を外す");
    dialog.addEventListener("close", () => {
      latest++;
      image = "";
      preview.removeAttribute("src");
      fileInput.value = "";
    }, { once: true });
    submit.disabled = !image;
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files[0];
      if (!file) return;
      const request = ++latest;
      loading = true;
      failed = false;
      submit.disabled = true;
      error.textContent = "";
      status.textContent = tr("表紙用に縮小しています…");
      try {
        const [next] = await resizeJPEG(file, [{maxEdge: 1440, maxLength: 90000}]);
        if (request !== latest || !dialog.open) return;
        // 別の写真に元の撮影者・出典を引き継がない。
        if (image) {
          for (const [key] of metadata) dialog.querySelector('[name="' + key + '"]').value = "";
        }
        image = next;
        preview.src = image;
        preview.alt = dialog.querySelector('[name="alt"]').value || tr("選んだ表紙写真");
        preview.hidden = false;
        dialog.querySelector("[data-preview-empty]").hidden = true;
        status.textContent = tr("表紙のプレビューを更新しました。");
      } catch (ex) {
        if (request !== latest || !dialog.open) return;
        failed = true;
        error.textContent = ex.message;
        status.textContent = "";
      } finally {
        if (request === latest && dialog.open) {
          loading = false;
          submit.disabled = failed || !image;
        }
      }
    });
    dialog.querySelector('[name="alt"]').addEventListener("input", e => {
      preview.alt = e.target.value || tr("選んだ表紙写真");
    });
    return dialog;
  }
  return { choose, resizeJPEG, fileTypes };
})();
