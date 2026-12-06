/* 写真は端末上で縮小・再描画してから保存する。位置情報など原本のメタデータは送らない。 */
(() => {
  "use strict";
  function src(key) {
    return typeof key === "string" && /^[a-f0-9]{64}$/.test(key)
      ? "/api/pack-image/wardrobe?id=" + key : "";
  }
  async function prepareImage(file) {
    if (!(file instanceof Blob) || !file.size || file.size > 35 * 1024 * 1024)
      throw new Error("写真は35 MB以内の画像を選んでください");
    const type = file.type.toLowerCase();
    if (type && !/^image\/(jpeg|png|webp|avif|gif|heic|heif)$/.test(type))
      throw new Error("JPEG・PNG・WebPなどの写真を選んでください");
    const url = URL.createObjectURL(file);
    try {
      const photo = new Image();
      photo.src = url;
      try { await photo.decode(); }
      catch { throw new Error("写真を開けません。JPEGかPNGに変換して選び直してください"); }
      const scale = Math.min(1, 1440 / Math.max(photo.naturalWidth, photo.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(photo.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(photo.naturalHeight * scale));
      const ctx = canvas.getContext("2d", {alpha:false});
      if (!ctx) throw new Error("写真の縮小に失敗しました");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", 0.87);
    } finally { URL.revokeObjectURL(url); }
  }
  window.WardrobeData = {
    load: () => api("/api/wardrobe"),
    save: (revision, change) => api("/api/wardrobe", {...change, revision}),
    src, prepareImage
  };
})();
