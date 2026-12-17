// Replay the same edits in the editor, the presentation and the .pptx.
// Each template keeps its own sequence per primitive, independent of slide order.
(function () {
  "use strict";
  const hex = v => typeof v === "string" && /^[0-9a-f]{6}$/i.test(v);
  function objects(target, s, T) {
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
      if (target.capture) target.capture({ type, value, o, key, source, extra });
      else if (type === "text") target.addText(value, o);
      else target.addShape(type, o);
    }
    return {
      set background(bg) { target.background = bg; },
      addText: (value, o) => emit("text", value, o),
      addShape: (type, o) => emit(type, null, o),
      addImage: o => target.addImage(o),
      addChart: (...args) => target.addChart(...args),
      // A PowerPoint data chart has no independent shapes. Draw it for context
      // without consuming keys belonging to other editable elements.
      staticChart: target.capture ? render => render({
        addText: (value, o) => target.capture({ type: "text", value, o }),
        addShape: (type, o) => target.capture({ type, o }),
      }) : null,
      added(behind) {
        for (const item of Array.isArray(canvas.added) ? canvas.added : []) {
          if (!item || !!item.behind !== behind || !["text", "rect", "ellipse", "rightArrow"].includes(item.type)) continue;
          const box = { x: 1, y: 1, w: 2, h: 1 };
          if (item.type === "text") emit("text", String(item.text ?? ""), T({ ...box, fontSize: 20 }), item);
          else emit(item.type, null, { ...box, fill: { color: "2463CA" }, line: { type: "none" } }, item);
        }
      },
    };
  }
  if (typeof module !== "undefined" && module.exports) module.exports = objects;
  else window.slideObjects = objects;
})();
