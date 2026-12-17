// Non-destructive photo framing. The same normalized overflow is used for
// the browser preview, PowerPoint's source rectangle and clipboard output.
window.slideCrop = (() => {
  "use strict";
  const { t: tr, esc } = DSUI;
  const clamp = n => Math.max(0, Math.min(1, n));

  function position(img, o) {
    const { x, y, zoom } = o.crop || { x: .5, y: .5, zoom: 1 };
    Object.assign(img.style, {
      width: zoom * 100 + "%", height: zoom * 100 + "%",
      left: x * (1 - zoom) * 100 + "%", top: y * (1 - zoom) * 100 + "%",
      objectFit: !o.crop && o.fit === "contain" ? "contain" : "cover",
      objectPosition: x * 100 + "% " + y * 100 + "%",
    });
  }

  function open(source, o, apply, board) {
    const dlg = document.createElement("dialog");
    dlg.className = "sc-crop-dialog";
    const button = (id, label, style = "") => '<button type="button" class="ds-btn sm ' + style +
      '" data-crop="' + id + '">' + esc(tr(label)) + '</button>';
    dlg.setAttribute("aria-label", tr("トリミング"));
    dlg.innerHTML = '<div class="sc-tools"><strong>' + tr("トリミング") + '</strong><span class="ds-spacer"></span>' +
      button("reset", "写真全体") + button("cancel", "キャンセル") + button("apply", "適用", "primary") + '</div>' +
      '<div class="sc-crop-area"><div class="sc-crop-frame" tabindex="0" aria-label="' + tr("写真の位置") +
      '"><img draggable="false" class="sc-picture-content" alt=""></div></div>' +
      '<div class="sc-crop-tools">' + button("frame", "現在の枠") + button("square", "1:1") + button("wide", "16:9") +
      button("portrait", "4:5") + '<label>' + tr("拡大率") +
      '<input type="range" min="100" max="500" value="100"><output></output></label></div>' +
      '<div class="sc-hint">' + tr("ドラッグか矢印キーで位置を調整できます。元の写真は残ります。") + '</div>';
    const find = s => dlg.querySelector(s);
    const img = find("img"), frame = find(".sc-crop-frame"), slider = find("input");
    img.src = source.src;
    const original = source.naturalWidth / source.naturalHeight;
    const ratios = { frame: o.w / o.h, square: 1, wide: 16 / 9, portrait: 4 / 5, reset: original };
    const fresh = () => ({ zoom: 1, x: .5, y: .5 });
    let mode = !o.crop && o.fit === "contain" ? "reset" : "frame", drag;
    let crop = { ...(o.crop || fresh()) };

    function render() {
      frame.style.aspectRatio = String(ratios[mode]);
      frame.style.width = "min(100cqw, " + (ratios[mode] * 100) + "cqh)";
      position(img, { crop });
      slider.value = Math.round(100 * crop.zoom);
      find("output").textContent = slider.value + "%";
      for (const id of Object.keys(ratios)) {
        find('[data-crop="' + id + '"]').setAttribute("aria-pressed", String(id === mode));
      }
    }
    function move(from, dx, dy) {
      const w = frame.clientWidth, h = frame.clientHeight;
      const overflowX = Math.max(w, h * original) * crop.zoom - w;
      const overflowY = Math.max(h, w / original) * crop.zoom - h;
      if (overflowX > .01) crop.x = clamp(from.x - dx / overflowX);
      if (overflowY > .01) crop.y = clamp(from.y - dy / overflowY);
      render();
    }
    frame.onpointerdown = e => {
      if (drag || e.button !== 0) return;
      frame.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, from: { ...crop } };
    };
    frame.onpointermove = e => {
      if (drag?.id === e.pointerId) move(drag.from, e.clientX - drag.x, e.clientY - drag.y);
    };
    frame.onlostpointercapture = () => { drag = null; };
    frame.onkeydown = e => {
      const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (delta) { e.preventDefault(); move(crop, ...delta.map(n => n * (e.shiftKey ? 10 : 2))); }
    };
    slider.oninput = () => { crop.zoom = Number(slider.value) / 100; render(); };
    dlg.onclick = e => {
      const action = e.target.closest("[data-crop]")?.dataset.crop;
      if (action === "cancel") return dlg.close();
      if (action === "apply") {
        const ratio = ratios[mode];
        const w = Math.min(o.w, o.h * ratio), h = Math.min(o.h, o.w / ratio);
        if (!(mode === "reset" && !o.crop && o.fit === "contain" && crop.zoom === 1)) {
          apply({ x: o.x + (o.w - w) / 2, y: o.y + (o.h - h) / 2, w, h, crop });
        }
        dlg.close();
      } else if (Object.hasOwn(ratios, action)) {
        mode = action;
        if (mode === "reset") crop = fresh();
        render();
      }
    };
    dlg.onclose = () => { dlg.remove(); board.focus(); };
    document.body.append(dlg);
    dlg.showModal();
    render();
    frame.focus();
  }
  return { open, position };
})();
