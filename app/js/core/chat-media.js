/* Bridge — PC とスマホで共通のチャット画像リンクと動画 */
"use strict";

const CHAT_IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg)$/i;
const CHAT_VIDEO_FILE = /\.(mp4|webm|m4v|mov)$/i;

function chatFileUrl(src, localFile, extensions, api, query = "path=") {
  if (/^https?:\/\//i.test(src)) {
    try { return extensions.test(new URL(src).pathname) ? src : ""; } catch { return ""; }
  }
  const file = localFile(src);
  return file && extensions.test(file.path) ? `api/${api}?${query}${encodeURIComponent(file.path)}` : "";
}

function chatMediaLinks(root, localFile, complete) {
  const videoUrl = (src) => chatFileUrl(src, localFile, CHAT_VIDEO_FILE, "chat-video");
  const player = (src, label) => {
    const video = document.createElement("video");
    video.className = "chat-video";
    video.controls = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.src = src;
    if (label) video.setAttribute("aria-label", label);
    return video;
  };

  for (const video of root.querySelectorAll("video")) {
    const src = [video, ...video.querySelectorAll("source[src]")]
      .map((el) => videoUrl(el.getAttribute("src") || "")).find(Boolean);
    if (complete && src) video.replaceWith(player(src, video.getAttribute("aria-label")));
    else video.replaceWith(...video.querySelectorAll("a[href]"));
  }
  for (const a of root.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href");
    const label = a.textContent.trim();
    const img = !/^出典\s*[:：]/.test(label) && chatFileUrl(href, localFile, CHAT_IMAGE_FILE, "raw", "chat=1&path=");
    if (img) {
      a.href = img;
      a.dataset.chatImage = img;
      continue;
    }
    const src = complete && videoUrl(href);
    if (!src) continue;
    a.href = src;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.after(player(src, label));
  }
}

function chatLinkedImage(event) {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return null;
  const target = event.target.closest?.("[data-chat-image]");
  if (!target) return null;
  const link = target.closest("a[data-chat-image]");
  const img = target.matches("img") ? target : target.querySelector("img");
  const src = link?.href || img?.currentSrc || img?.src;
  return src ? { src, alt: img?.alt || target.textContent.trim() } : null;
}

// A recreated <img> is empty until its file arrives again (WebKit does not reuse the loaded copy), so the row
// collapses and the whole log jumps. Repaints therefore take the existing elements over, matched by their markup in order.
// Pictures still loading are kept too, so streamed text does not restart the download. Broken ones are retried.
const CHAT_LOG_IMAGES = ":is(.chat-log, #m-chat-log) img[src]";
function chatTakeImages(root, selector = "img[src]") {
  const taken = new Map();
  for (const img of root?.querySelectorAll(selector) || []) {
    if (img.complete && !img.naturalWidth) continue;
    const key = img.outerHTML;
    if (!taken.has(key)) taken.set(key, []);
    taken.get(key).push(img);
  }
  return taken;
}
function chatPutImages(root, taken, selector = "img[src]") {
  if (!taken.size) return;
  for (const img of root.querySelectorAll(selector)) {
    const kept = taken.get(img.outerHTML)?.shift();
    if (kept) img.replaceWith(kept);
  }
}
// Replace one row of the log without reloading its pictures. The row comes from a <template>, which is another
// document: moving a picture in there would make WebKit load it again, so the row joins this document first.
function chatReplaceRow(old, node) {
  const images = chatTakeImages(old);
  const tables = chatReveal.captureTables(old);
  // A late Mermaid render can replace a reply while a diagram is selected.
  const diagrams = new Map();
  const diagramKey = el => (el.hasAttribute("data-draft") ? "draft:" : "final:") + el.dataset.source;
  for (const el of old.querySelectorAll("ds-diagram[data-source]")) {
    const key = diagramKey(el);
    if (!diagrams.has(key)) diagrams.set(key, []);
    diagrams.get(key).push(el);
  }
  old.replaceWith(node);
  if (typeof cpvRestore === "function") cpvRestore(node);   // code previews (chat-preview.js; PC only)
  chatPutImages(node, images);
  chatReveal.restoreTables(old, node, tables);
  if (diagrams.size) {
    for (const el of node.querySelectorAll("ds-diagram[data-source]")) {
      const kept = diagrams.get(diagramKey(el))?.shift();
      if (kept) el.replaceWith(kept);
    }
  }
}

// 会話の描き直しで、再生中・シーク済みのプレーヤーを同じ会話の同じ動画に戻す。画像も読み込み済みの要素を引き継ぐ。
function chatPaintWithVideo(root, html) {
  const selector = "video.chat-video[src]";
  const key = (video) => {
    const session = video.closest("[data-chat-video-log]")?.dataset.chatVideoLog;
    return session ? JSON.stringify([session, video.src]) : "";
  };
  const previous = new Map();
  for (const video of root.querySelectorAll(selector)) {
    const id = key(video);
    if (!id) continue;
    if (!previous.has(id)) previous.set(id, []);
    previous.get(id).push({ video, playing: !video.paused });
  }
  const images = chatTakeImages(root, CHAT_LOG_IMAGES);
  root.innerHTML = html;
  if (typeof cpvRestore === "function") cpvRestore(root);
  chatPutImages(root, images, CHAT_LOG_IMAGES);
  if (!previous.size) return;
  for (const video of root.querySelectorAll(selector)) {
    const state = previous.get(key(video))?.shift();
    if (!state || (!state.playing && !state.video.currentTime)) continue;
    video.replaceWith(state.video);
    if (state.playing && state.video.paused) state.video.play().catch(() => {});
  }
}

document.addEventListener("error", (event) => {
  const video = event.target;
  if (!video.matches?.("video.chat-video:not([hidden])")) return;
  const notice = document.createElement("span");
  notice.className = "chat-video-error";
  notice.textContent = tr("動画を再生できませんでした");
  video.after(notice);
  video.hidden = true;
}, true);
