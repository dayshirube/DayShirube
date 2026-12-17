// Interchange with other applications. Keep editable objects in memory only.
// Never load a URL or reconstruct a slide object supplied by clipboard HTML.
window.slideClipboard = (() => {
  "use strict";
  const { t: tr, esc } = DSUI;
  const raster = /^image\/(png|jpeg|webp|gif|bmp)$/i;
  let local;

  function canvas(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.ceil(w));
    c.height = Math.max(1, Math.ceil(h));
    return c;
  }

  // Measure lines on the slide so wrapped runs keep their actual baselines.
  function drawText(ctx, el) {
    const origin = el.getBoundingClientRect(), range = document.createRange();
    for (const run of el.querySelectorAll(".sc-run")) {
      const text = run.firstChild;
      if (!text?.length) continue;
      const css = getComputedStyle(run);
      ctx.font = css.fontWeight + " " + css.fontSize + " " + css.fontFamily;
      ctx.fillStyle = css.color;
      ctx.textBaseline = "middle";
      let start = 0;
      while (start < text.length) {
        let end = text.data.indexOf("\n", start);
        if (end < 0) end = text.length;
        if (end === start) { start++; continue; }
        range.setStart(text, start);
        range.setEnd(text, end);
        const first = range.getBoundingClientRect();
        let low = start + 1, high = end;
        while (low < high) {
          const mid = Math.ceil((low + high) / 2);
          range.setEnd(text, mid);
          if (range.getClientRects().length > 1) high = mid - 1;
          else low = mid;
        }
        range.setEnd(text, low);
        const rect = low === end ? first : range.getBoundingClientRect();
        const bullet = !start && run.classList.contains("sc-bullet") ? "•  " : "";
        ctx.fillText(bullet + text.data.slice(start, low), rect.left - origin.left - ctx.measureText(bullet).width,
          rect.top - origin.top + rect.height / 2);
        start = low;
      }
    }
  }

  function drawShape(ctx, node, w, h) {
    const { type, el, o } = node;
    ctx.beginPath();
    if (type === "text") return drawText(ctx, el);
    if (type === "picture") {
      const img = el.querySelector("img");
      if (!img.naturalWidth) throw new Error("Picture not loaded");
      const f = window.slideObjects.frame({ ...o, w, h }, img.naturalWidth, img.naturalHeight);
      ctx.rect(0, 0, w, h);
      ctx.clip();
      return ctx.drawImage(img, f.x, f.y, f.w, f.h);
    }
    if (type === "line") {
      const css = getComputedStyle(el.firstChild);
      ctx.moveTo(0, o.flipV ? h : 0);
      ctx.lineTo(w, o.flipV ? 0 : h);
      ctx.strokeStyle = css.backgroundColor;
      ctx.lineWidth = parseFloat(css.height);
      return ctx.stroke();
    }
    const css = getComputedStyle(el.firstChild);
    if (type === "ellipse") ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, 2 * Math.PI);
    else if (css.clipPath.startsWith("polygon(")) {
      const pairs = css.clipPath.slice(8, -1).split(",");
      for (const pair of pairs) {
        const [x, y] = pair.trim().split(/\s+/).map(parseFloat);
        ctx.lineTo(x * w / 100, y * h / 100);
      }
      ctx.closePath();
    } else if (type === "roundRect" && ctx.roundRect) ctx.roundRect(0, 0, w, h, parseFloat(css.borderRadius));
    else ctx.rect(0, 0, w, h);
    ctx.globalAlpha = Number(css.opacity);
    ctx.fillStyle = css.backgroundColor;
    ctx.fill();
    if (parseFloat(css.borderTopWidth)) {
      ctx.strokeStyle = css.borderTopColor;
      ctx.lineWidth = parseFloat(css.borderTopWidth);
      ctx.stroke();
    }
  }

  function render(nodes) {
    // A single pasted picture should round-trip at its original resolution.
    if (nodes.length === 1 && nodes[0].type === "picture" && !nodes[0].o.crop && nodes[0].extra?.image?.startsWith("media/clipboard/")) {
      const img = nodes[0].el.querySelector("img");
      if (!img.naturalWidth) throw new Error("Picture not loaded");
      const c = canvas(img.naturalWidth, img.naturalHeight);
      c.getContext("2d").drawImage(img, 0, 0);
      return c;
    }
    const boxes = nodes.map(n => n.el.getBoundingClientRect());
    const x = Math.min(...boxes.map(b => b.left)), y = Math.min(...boxes.map(b => b.top));
    const w = Math.max(...boxes.map(b => b.right)) - x, h = Math.max(...boxes.map(b => b.bottom)) - y;
    const scale = Math.min(2556 / Math.max(w, h, 1), 1920 / nodes[0].el.parentElement.clientWidth);
    const c = canvas(w * scale + 4, h * scale + 4), ctx = c.getContext("2d");
    ctx.translate(2, 2);
    ctx.scale(scale, scale);
    nodes.forEach((node, i) => {
      const b = boxes[i];
      ctx.save();
      ctx.translate(b.left - x, b.top - y);
      drawShape(ctx, node, b.width, b.height);
      ctx.restore();
    });
    return c;
  }

  async function copy(nodes, drafts) {
    const items = nodes.map(window.slideObjects.copy);
    const text = items.filter(i => i.type === "text").map(i => i.text).join("\n");
    const id = "ds-slide-" + Math.random().toString(36).slice(2);
    const images = new Map(items.filter(i => drafts.has(i.image)).map(i => [i.image, drafts.get(i.image)]));
    const entry = { items, images, id, text, step: 0 };
    local = entry;
    const payload = {};
    if (text) payload["text/plain"] = new Blob([text], { type: "text/plain" });
    if (nodes.every(n => n.type === "text")) {
      const html = '<span id="' + id + '">' + esc(text).replace(/\n/g, "<br>") + "</span>";
      payload["text/html"] = new Blob([html], { type: "text/html" });
      if (!window.ClipboardItem || !navigator.clipboard?.write) return navigator.clipboard.writeText(text);
    } else {
      const c = render(nodes);
      entry.png = c.toDataURL();
      payload["image/png"] = new Promise((resolve, reject) =>
        c.toBlob(blob => blob ? resolve(blob) : reject(new Error("Cannot encode PNG"))));
    }
    await navigator.clipboard.write([new ClipboardItem(payload)]);
  }

  // Capture DataTransfer synchronously; browsers clear it when the event returns.
  function fromEvent(data) {
    return { image: [...data.files].find(f => raster.test(f.type)),
      text: data.getData("text/plain"), html: data.getData("text/html") };
  }
  async function read() {
    if (!navigator.clipboard?.read) return { text: await navigator.clipboard.readText() };
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find(t => raster.test(t));
      if (type) return { image: await item.getType(type) };
      if (item.types.includes("text/plain")) return {
        text: await (await item.getType("text/plain")).text(),
        html: item.types.includes("text/html") ? await (await item.getType("text/html")).text() : "",
      };
    }
    return {};
  }

  async function decode(file) {
    if (file.size > 32 * 1024 * 1024) throw new Error(tr("画像が大きすぎます。小さくしてから貼り付けてください。"));
    const url = URL.createObjectURL(file), img = new Image();
    try {
      img.src = url;
      await img.decode();
      const scale = Math.min(1, 2560 / Math.max(img.naturalWidth, img.naturalHeight),
        Math.sqrt(2100000 / (img.naturalWidth * img.naturalHeight)));
      const c = canvas(Math.round(img.naturalWidth * scale), Math.round(img.naturalHeight * scale));
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      return c;
    } finally { URL.revokeObjectURL(url); }
  }

  async function insert(data, drafts, paste, ink) {
    const text = (data.text || "").replace(/\r\n?/g, "\n").replace(/\u0000/g, "");
    const c = data.image && await decode(data.image);
    const png = c?.toDataURL();
    // A browser may re-encode a PNG. Compare normalized pixels, never just its dimensions.
    const same = png ? local?.png === png : text === local?.text && data.html?.includes(local.id);
    if (local && (data.internal || same)) {
      for (const [key, value] of local.images) drafts.set(key, value);
      paste(local.items, ++local.step);
      return;
    }
    if (c) {
      if (png.length > 12 * 1024 * 1024) throw new Error(tr("画像が大きすぎます。小さくしてから貼り付けてください。"));
      const image = "draft-" + Math.random().toString(36).slice(2);
      const ratio = Math.min(1 / 96, 10 / c.width, 5.8 / c.height);
      const w = c.width * ratio, h = c.height * ratio;
      drafts.set(image, png);
      paste([{ type: "picture", image, x: (13.333 - w) / 2, y: (7.5 - h) / 2, w, h }], 0);
    } else if (text.trim()) {
      if (text.length > 3000) throw new Error(tr("文字は一度に3,000文字まで貼り付けられます。"));
      const lines = text.split("\n"), longest = Math.max(...lines.map(l => l.length));
      const w = Math.min(11, Math.max(3, longest * .31 + .4));
      const count = lines.reduce((n, l) => n + Math.max(1, Math.ceil(l.length * .31 / w)), 0);
      const h = Math.min(6, count * .4 + .2);
      paste([{ type: "text", text, color: ink, fontSize: 22, x: (13.333 - w) / 2, y: (7.5 - h) / 2, w, h }], 0);
    } else throw new Error(tr("貼り付けられる文字や画像がありません。"));
  }

  async function savePictures(slide, drafts) {
    const result = structuredClone(slide), files = new Map();
    for (const o of result.canvas?.added || []) {
      if (o.type !== "picture" || !drafts.has(o.image)) continue;
      if (!files.has(o.image)) {
        const { image } = await api("/api/slide-deck/clipboard", { png: drafts.get(o.image).split(",")[1] });
        files.set(o.image, image);
      }
      o.image = files.get(o.image);
    }
    return result;
  }
  return { copy, fromEvent, read, insert, savePictures, hasLocal: () => !!local };
})();
