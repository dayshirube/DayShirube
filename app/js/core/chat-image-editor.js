/* Bridge — 送信前のチャット画像を、ブラウザ内で編集する（PC・スマホ共通） */
"use strict";

const CHAT_IMAGE_MAX_EDGE = 1568, CHAT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const chatImageBytes = (url) => Math.floor((url.length - url.indexOf(",") - 1) * 3 / 4);
const chatImageAttachment = (url) => ({ url, media_type: url.slice(5, url.indexOf(";")), data: url.slice(url.indexOf(",") + 1) });
const chatReadImage = (url) => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = reject;
  image.src = url;
});

function chatImagePreviewButtons() {
  const icons = typeof I === "undefined" ? IC : I;
  return `<button type="button" class="btn sm chat-image-preview-action" data-preview-edit aria-haspopup="dialog"><span aria-hidden="true">${icons.edit}</span>${esc(tr("編集"))}</button>
    <button type="button" class="btn sm chat-image-preview-action" data-preview-remove>${esc(tr("添付から外す"))}</button>`;
}

function chatBindImagePreview(overlay, closeButton, { attachment, getFocus, change }) {
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", tr("添付画像"));
  const focus = (target) => target?.focus({ preventScroll: true });
  const close = () => { overlay.remove(); focus(getFocus()); };
  overlay.querySelector("[data-preview-edit]").onclick = () => {
    close();
    chatEditImage(getFocus, attachment, change);
  };
  overlay.querySelector("[data-preview-remove]").onclick = () => {
    overlay.remove();
    focus(change(null) || getFocus());
  };
  overlay.addEventListener("click", () => {
    if (overlay.isConnected && !overlay.contains(document.activeElement)) focus(closeButton);
  });
  const first = overlay.querySelector("button");
  overlay.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Tab") {
      const from = event.shiftKey ? first : closeButton;
      if (event.target === from) {
        event.preventDefault();
        focus(event.shiftKey ? closeButton : first);
      }
    }
  });
  focus(closeButton);
  return close;
}

async function chatEditImage(getFocus, attachment, replace) {
  if (!attachment || document.querySelector(".chat-image-editor[open]")) return;
  const label = (text) => esc(tr(text));
  const icons = typeof I === "undefined" ? IC : I;
  const action = (icon, text, attrs) => `<button type="button" class="chat-image-action" ${attrs} aria-label="${label(text)}" title="${label(text)}"><span aria-hidden="true">${icons[icon]}</span></button>`;
  const dialog = document.createElement("dialog");
  dialog.className = "chat-image-editor";
  dialog.setAttribute("aria-labelledby", "chat-image-editor-title");
  dialog.innerHTML = `
    <header><h2 id="chat-image-editor-title">${label("添付画像を編集")}</h2></header>
    <div class="chat-image-tools">
      <div role="group" aria-label="${label("編集ツール")}">
        <button type="button" data-tool="mosaic" aria-pressed="true">${label("モザイク")}</button>
        <button type="button" data-tool="cover" aria-pressed="false">${label("黒塗り")}</button>
        <button type="button" data-tool="pen" aria-pressed="false">${label("ペン")}</button>
        <input type="color" value="#e5484d" aria-label="${label("ペンの色")}" title="${label("ペンの色")}" disabled>
      </div>
      ${action("undo", "元に戻す", "data-undo disabled")}
    </div>
    <div class="chat-image-stage">
      <div class="chat-image-sheet" hidden>
        <canvas aria-label="${label("編集中の画像")}"></canvas><div class="chat-image-selection" hidden></div>
      </div>
      <span data-status role="status">${label("読み込み中…")}</span>
    </div>
    <footer>
      <span>${/^image\/(gif|webp)$/.test(attachment.media_type) ? label("編集後は静止画になります") : ""}</span>
      <div>${action("x", "キャンセル", "data-close")}
        ${action("check", "添付に反映", "data-apply disabled")}</div>
    </footer>`;
  const find = (selector) => dialog.querySelector(selector);
  const undo = find("[data-undo]"), apply = find("[data-apply]"), status = find("[data-status]");
  let focusTarget;
  dialog.addEventListener("close", () => {
    dialog.remove();
    (focusTarget?.isConnected ? focusTarget : getFocus())?.focus({ preventScroll: true });
  }, { once: true });
  dialog.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (!undo.disabled) undo.click();
    }
  });
  find("[data-close]").onclick = () => dialog.close();
  const backdrop = (event) => {
    if (event.target !== dialog) return false;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener("pointerdown", (event) => { pressedOutside = backdrop(event); });
  dialog.addEventListener("click", (event) => {
    if (pressedOutside && backdrop(event)) dialog.close();
    pressedOutside = false;
  });
  document.body.append(dialog);
  dialog.showModal();

  let image;
  try { image = await chatReadImage(attachment.url); }
  catch { status.textContent = tr("画像を読み込めませんでした"); return; }
  if (!dialog.open) return;

  const stage = find(".chat-image-stage"), sheet = find(".chat-image-sheet");
  const canvas = find("canvas"), selection = find(".chat-image-selection"), color = find("input");
  const scale = Math.min(1, CHAT_IMAGE_MAX_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
  const base = document.createElement("canvas");
  canvas.width = base.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = base.height = Math.max(1, Math.round(image.naturalHeight * scale));
  base.getContext("2d").drawImage(image, 0, 0, base.width, base.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(base, 0, 0);

  const fit = () => {
    const ratio = Math.min((stage.clientWidth - 16) / canvas.width, (stage.clientHeight - 16) / canvas.height, 4);
    sheet.style.width = `${Math.max(1, canvas.width * ratio)}px`;
  };
  const resize = new ResizeObserver(fit);
  resize.observe(stage);
  dialog.addEventListener("close", () => resize.disconnect(), { once: true });
  fit();
  status.hidden = true;
  sheet.hidden = false;

  const edits = [];
  const tiles = document.createElement("canvas"), tileCtx = tiles.getContext("2d");
  let tool = "mosaic", stroke = null;
  const pen = (edit, from, to) => {
    ctx.strokeStyle = ctx.fillStyle = edit.color;
    ctx.lineWidth = edit.width;
    ctx.lineCap = "round";
    ctx.beginPath();
    if (!to) {
      ctx.arc(from.x, from.y, edit.width / 2, 0, 2 * Math.PI);
      ctx.fill();
      return;
    }
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  };
  const draw = (edit) => {
    if (edit.tool === "pen") {
      edit.points.forEach((p, i) => i ? pen(edit, edit.points[i - 1], p) : pen(edit, p));
      return;
    }
    const { x, y, w, h } = edit;
    if (edit.tool === "cover") {
      ctx.fillStyle = "#000";
      ctx.fillRect(x, y, w, h);
      return;
    }
    tiles.width = Math.ceil(w / 18);
    tiles.height = Math.ceil(h / 18);
    tileCtx.drawImage(canvas, x, y, w, h, 0, 0, tiles.width, tiles.height);
    ctx.clearRect(x, y, w, h);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tiles, 0, 0, tiles.width, tiles.height, x, y, w, h);
    ctx.imageSmoothingEnabled = true;
  };
  const redraw = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(base, 0, 0);
    edits.forEach(draw);
  };
  const sync = () => { undo.disabled = apply.disabled = !!stroke || !edits.length; };
  const tools = dialog.querySelectorAll("[data-tool]");
  tools.forEach((control) => control.onclick = () => {
    tool = control.dataset.tool;
    tools.forEach((item) => item.setAttribute("aria-pressed", String(item === control)));
    color.disabled = tool !== "pen";
  });
  undo.onclick = () => { edits.pop(); redraw(); sync(); };

  const pointAt = (event) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(canvas.width, (event.clientX - rect.left) * canvas.width / rect.width)),
      y: Math.max(0, Math.min(canvas.height, (event.clientY - rect.top) * canvas.height / rect.height)),
    };
  };
  const area = (from, to) => {
    const x = Math.floor(Math.min(from.x, to.x)), y = Math.floor(Math.min(from.y, to.y));
    return { x, y, w: Math.ceil(Math.max(from.x, to.x)) - x, h: Math.ceil(Math.max(from.y, to.y)) - y };
  };
  canvas.onpointerdown = (event) => {
    if (event.button !== 0 || stroke) return;
    canvas.setPointerCapture(event.pointerId);
    const start = pointAt(event);
    stroke = { id: event.pointerId, tool, color: color.value, start, points: [start], width: 4 * canvas.width / canvas.clientWidth };
    if (tool === "pen") pen(stroke, start);
    sync();
  };
  canvas.onpointermove = (event) => {
    if (stroke?.id !== event.pointerId) return;
    const point = pointAt(event);
    if (stroke.tool === "pen") {
      pen(stroke, stroke.points.at(-1), point);
      stroke.points.push(point);
      return;
    }
    const { x, y, w, h } = area(stroke.start, point);
    Object.assign(selection.style, {
      left: `${100 * x / canvas.width}%`, top: `${100 * y / canvas.height}%`,
      width: `${100 * w / canvas.width}%`, height: `${100 * h / canvas.height}%`,
    });
    selection.hidden = false;
  };
  canvas.onpointerup = (event) => {
    if (stroke?.id !== event.pointerId) return;
    const point = pointAt(event);
    if (stroke.tool === "pen") {
      pen(stroke, stroke.points.at(-1), point);
      stroke.points.push(point);
      edits.push(stroke);
    } else {
      const rect = area(stroke.start, point);
      if (Math.abs(point.x - stroke.start.x) >= 1 && Math.abs(point.y - stroke.start.y) >= 1) {
        const edit = { tool: stroke.tool, ...rect };
        edits.push(edit);
        draw(edit);
      }
    }
    stroke = null;
    selection.hidden = true;
    sync();
  };
  canvas.onlostpointercapture = () => {
    if (!stroke) return;
    stroke = null;
    selection.hidden = true;
    redraw();
    sync();
  };

  apply.onclick = () => {
    try {
      let url = canvas.toDataURL("image/png");
      if (chatImageBytes(url) > CHAT_IMAGE_MAX_BYTES) url = canvas.toDataURL("image/jpeg", 0.9);
      if (!url.startsWith("data:image/") || chatImageBytes(url) > CHAT_IMAGE_MAX_BYTES) throw new Error();
      const target = replace(chatImageAttachment(url));
      if (target === false) throw new Error();
      focusTarget = target;
      dialog.close();
    } catch {
      status.textContent = tr("編集した画像を反映できませんでした");
      status.hidden = false;
    }
  };
}
