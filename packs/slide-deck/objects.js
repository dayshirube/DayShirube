// Replay the same edits in the editor, the presentation and the .pptx.
// Each template keeps its own sequence per primitive, independent of slide order.
(function () {
  "use strict";
  const hex = v => typeof v === "string" && /^[0-9a-f]{6}$/i.test(v);
  // Only copy drawing properties. Never retain live bindings, links or paths.
  function textStyle(o = {}) {
    const style = {};
    for (const k of ["fontSize", "paraSpaceAfter", "charSpacing"]) if (Number.isFinite(o[k])) style[k] = o[k];
    for (const k of ["bold", "italic", "breakLine"]) if (typeof o[k] === "boolean") style[k] = o[k];
    if (hex(o.color)) style.color = o.color;
    if (["left", "right", "center"].includes(o.align)) style.align = o.align;
    if (["top", "bottom", "middle"].includes(o.valign)) style.valign = o.valign;
    if (o.bullet) style.bullet = Number.isFinite(o.bullet.indent) ? { indent: o.bullet.indent } : true;
    return style;
  }
  const runs = list => list.map(r => ({ text: String(r?.text ?? ""), options: textStyle(r?.options) }));
  function shapeStyle(o) {
    const fill = { color: hex(o.fill?.color) ? o.fill.color : "2463CA" };
    if (o.fill?.type === "none") fill.type = "none";
    if (Number.isFinite(o.fill?.transparency)) fill.transparency = o.fill.transparency;
    const line = hex(o.line?.color) ? { color: o.line.color } : { type: "none" };
    if (o.line?.type === "none") line.type = "none";
    if (Number.isFinite(o.line?.width)) line.width = o.line.width;
    if (o.line?.dashType === "dash") line.dashType = "dash";
    if (o.line?.endArrowType === "triangle") line.endArrowType = "triangle";
    const style = { fill, line, flipV: !!o.flipV };
    if (Array.isArray(o.points)) style.points = o.points.flatMap(p => p?.close ? [{ close: true }] :
      Number.isFinite(p?.x) && Number.isFinite(p?.y) ? [{ x: p.x, y: p.y }] : []);
    return style;
  }
  objects.copy = ({ type, o, value, group }) => {
    const { x, y, w, h } = o;
    const item = { type, x, y, w, h, group };
    if (type === "picture") {
      item.image = value;
      item.fit = o.fit;
      if (o.crop) item.crop = { ...o.crop };
    }
    else if (type === "text") {
      item.style = textStyle(o);
      if (Array.isArray(value)) {
        item.runs = runs(value);
        item.text = item.runs.map(r => r.text + (r.options.breakLine ? "\n" : "")).join("").trimEnd();
      } else item.text = String(value ?? "");
    } else {
      item.style = shapeStyle(o);
      item.style.w = w;
      item.style.h = h;
    }
    return item;
  };
  // Normalized position in the overflow, just like CSS object-position.
  function cropOf(crop) {
    if (!crop || ![crop.x, crop.y, crop.zoom].every(Number.isFinite)) return null;
    return { x: Math.min(1, Math.max(0, crop.x)), y: Math.min(1, Math.max(0, crop.y)),
      zoom: Math.max(1, Math.min(5, crop.zoom)) };
  }
  objects.frame = (o, width, height) => {
    const { zoom, x, y } = o.crop || { zoom: 1, x: .5, y: .5 };
    const contain = !o.crop && o.fit === "contain";
    const scale = (contain ? Math.min : Math.max)(o.w / width, o.h / height) * zoom;
    const w = width * scale, h = height * scale;
    return { w, h, x: (o.w - w) * x, y: (o.h - h) * y, contain };
  };
  function objects(target, s, T, media) {
    const canvas = s.canvas?.kind === s.kind ? s.canvas : {};
    const counters = new Map();
    function emit(type, value, base, extra) {
      const n = (counters.get(type) || 0) + 1;
      if (!extra) counters.set(type, n);
      const key = extra ? "extra-" + extra.id : type + "-" + n;
      const delta = extra || canvas.edits?.[key] || {};
      const o = { ...base };
      const source = o.sourceKey;
      delete o.sourceKey;
      for (const k of ["x", "y", "w", "h"]) {
        const limit = k === "x" || k === "w" ? 13.333 : 7.5;
        if (Number.isFinite(delta[k]) && delta[k] >= 0 && delta[k] <= limit) o[k] = delta[k];
      }
      if (o.points && base.w && base.h) o.points = base.points.map(p => p.close ? p :
        { ...p, x: p.x * o.w / base.w, y: p.y * o.h / base.h });
      if (type === "text") {
        if (hex(delta.color)) o.color = delta.color;
        if (Number.isFinite(delta.fontSize) && delta.fontSize >= 6 && delta.fontSize <= 144) o.fontSize = delta.fontSize;
        if (typeof delta.bold === "boolean") o.bold = delta.bold;
        if (Array.isArray(value)) value = value.map(run => {
          const options = { ...run.options };
          for (const k of ["color", "fontSize", "bold"]) if (Object.hasOwn(delta, k)) options[k] = o[k];
          return { ...run, options };
        });
      } else if (hex(delta.color)) {
        if (type !== "line") o.fill = { ...o.fill, color: delta.color };
        if (o.line?.color === base.fill?.color || type === "line") o.line = { ...o.line, color: delta.color };
      }
      const group = typeof delta.group === "string" && /^[a-z0-9]{1,32}$/.test(delta.group) ? delta.group : undefined;
      if (group && !target.capture) o.objectName = "DSGroup_" + group;
      if (type === "picture") o.crop = cropOf(delta.crop);
      if (target.capture) target.capture({ type, value, o, key, source, extra, group });
      else if (type === "picture") {
        const m = media.image(value);
        if (!m) throw new Error("Missing slide picture");
        const f = objects.frame(o, m.w, m.h);
        const image = { path: m.file, altText: extra ? "Pasted picture" : "Photo",
          x: o.x, y: o.y, w: f.w, h: f.h };
        if (o.objectName) image.objectName = o.objectName;
        if (f.contain) { image.x += f.x; image.y += f.y; }
        else if (o.crop) image.sizing = { type: "crop", w: o.w, h: o.h, x: -f.x, y: -f.y };
        else image.sizing = { type: "cover", w: o.w, h: o.h };
        target.addImage(image);
      } else if (type === "text") target.addText(value, o);
      else target.addShape(type, o);
    }
    return {
      set background(bg) { target.background = bg; },
      addText: (value, o) => emit("text", value, o),
      addShape: (type, o) => emit(type, null, o),
      addImage: o => target.addImage(o),
      photo: (path, box) => emit("picture", path, box),
      photoFrame: o => {
        // A template hairline must not intercept clicks or stay behind after a move.
        const edit = canvas.edits?.["picture-" + counters.get("picture")];
        if (!target.capture && !edit) emit("rect", null, o);
        else counters.set("rect", (counters.get("rect") || 0) + 1);
      },
      addChart: (...args) => target.addChart(...args),
      // A PowerPoint data chart has no independent shapes. Draw it for context
      // without consuming keys belonging to other editable elements.
      staticChart: target.capture ? render => render({
        addText: (value, o) => target.capture({ type: "text", value, o }),
        addShape: (type, o) => target.capture({ type, o }),
      }) : null,
      added(behind) {
        for (const item of Array.isArray(canvas.added) ? canvas.added : []) {
          if (!item || !!item.behind !== behind) continue;
          const box = { x: 1, y: 1, w: 2, h: 1 };
          if (item.type === "picture") {
            const file = item.image;
            if (typeof file === "string" && ((file.startsWith("media/") &&
                file.split("/").every(part => part && part !== "." && part !== ".." && !/[\\:]/.test(part))) ||
                (target.capture && /^draft-[a-z0-9]+$/.test(file)))) {
              emit("picture", file, { ...box, fit: item.fit === "contain" ? "contain" : "cover" }, item);
            }
          } else if (item.type === "text") {
            const value = Array.isArray(item.runs) && item.runs.length ? runs(item.runs) : String(item.text ?? "");
            emit("text", value, T({ ...box, fontSize: 20, ...textStyle(item.style) }), item);
          } else if (["rect", "ellipse", "rightArrow", "line", "diamond", "chevron", "roundRect", "custGeom"].includes(item.type)) {
            const style = shapeStyle(item.style || {});
            if (item.type === "custGeom" && !style.points?.length) continue;
            if (style.points && item.style.w > 0 && item.style.h > 0) {
              box.w = item.style.w;
              box.h = item.style.h;
            }
            emit(item.type, null, { ...box, ...style }, item);
          }
        }
      },
    };
  }
  if (typeof module !== "undefined" && module.exports) module.exports = objects;
  else window.slideObjects = objects;
})();
