/* DayShirube — moving samples and folding for the user guide (#/guide, guide.js).
 * A ```scene block in app/guide/<ja|en>/<chapter>.md is JSON: {"title": "…", "steps": [step, …]}.
 *   Chat step:  {"label", "text", "go", "chat": [["me", "…"], ["ai", "…"], ["card", ["row", …]]]}
 *   Photo step: {"label", "text", "go", "shot": "images/today.png", "at": [x, y, w, h]}
 *   Phone step: a photo step with "phone": true; a tall photo scrolls inside a phone frame
 * "at" is the part to look at, in percent of the photo; photos must be 1280x800 (the stage has that shape), phones any height.
 * Text stays in the Markdown, so a scene is corrected and translated together with its chapter. */
"use strict";

const GUIDE_SCENES = { at: {}, done: {}, open: {}, stop: null };   // survives repaints: step shown, finished, opened sections
const GUIDE_STEP_MS = { chat: 6500, shot: 5000 };
const guideMoves = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;

function guideSceneParse(text) {
  try {
    const s = JSON.parse(text);
    const ok = Array.isArray(s.steps) && s.steps.length && s.steps.every((x) => x.label && x.text
      && (Array.isArray(x.chat) || (/^images\/[\w-]+\.png$/.test(x.shot) && x.at?.length === 4 && x.at.every(Number.isFinite))));
    return ok ? s : null;
  } catch { return null; }
}

// Camera for a photo step: zoom so the part is easy to read, without leaving the photo.
function guideCamera([x, y, w, h]) {
  const zoom = Math.max(1, Math.min(2.1, 62 / w, 62 / h));
  const edge = (c) => Math.max(100 - 100 * zoom, Math.min(0, 50 - c * zoom));
  return { zoom, left: edge(x + w / 2), top: edge(y + h / 2) };
}

function guideSceneHtml(scene, id) {
  const now = Math.min(GUIDE_SCENES.at[id] || 0, scene.steps.length - 1);
  const shots = [...new Set(scene.steps.filter((s) => s.shot).map((s) => s.shot))];
  const phone = (src) => scene.steps.some((s) => s.shot === src && s.phone);
  const bubble = ([who, what], k) => who === "card"
    ? `<ul class="gs-card" style="--k:${k}">${what.map((row, j) => `<li style="--j:${j}">${esc(row)}</li>`).join("")}</ul>`
    : `<p class="gs-say ${who === "me" ? "me" : "ai"}" style="--k:${k}">${esc(what)}</p>`;
  return `<section class="guide-scene" data-guide-scene="${esc(id)}" data-now="${now}" aria-label="${esc(scene.title || "")}">
    <div class="gs-steps" role="tablist" aria-label="${esc(scene.title || "")}">${scene.steps.map((s, i) =>
      `<button type="button" role="tab" data-gs-step="${i}" data-gs-go="${esc(/^#\/[\w/?=&-]+$/.test(s.go || "") ? s.go : "")}" data-gs-kind="${s.chat ? "chat" : "shot"}"${s.shot ? ` data-gs-shot="${esc(s.shot)}" data-gs-at="${s.at.join(",")}"` : ""} aria-selected="${i === now}" tabindex="${i === now ? 0 : -1}"><b>${esc(s.label)}</b><span>${esc(s.text)}</span><i class="gs-bar"></i></button>`).join("")}</div>
    <div class="gs-view"><div class="gs-stage" aria-hidden="true">${shots.map((src) =>
      `<div class="gs-shot${phone(src) ? " phone" : ""}" data-gs-photo="${esc(src)}"><div class="gs-cam"><img src="${guideDir()}${esc(src)}" alt="" draggable="false"><i class="gs-ring"></i></div></div>`).join("")}${scene.steps.map((s, i) =>
      s.chat ? `<div class="gs-chat" data-gs-chat="${i}">${s.chat.map(bubble).join("")}</div>` : "").join("")}</div>
    <div class="gs-foot"><button type="button" class="btn sm" data-gs-play></button><a class="btn sm" data-gs-open>${tr("この画面を開く")}</a></div></div>
  </section>`;
}

// Long chapters show one line per section; the rest opens on demand. Writers keep plain Markdown.
function guideFold(root, chapter) {
  const details = (cls, key, summary, nodes, open) => {
    const d = document.createElement("details");
    d.className = cls; d.dataset.guideFold = `${chapter}:${key}`;
    d.open = GUIDE_SCENES.open[d.dataset.guideFold] ?? open;
    const s = document.createElement("summary"); s.append(...summary);
    const box = document.createElement("div"); box.className = "guide-fold-body"; box.append(...nodes);
    d.append(s, box);
    return d;
  };
  const label = (text) => { const b = document.createElement("span"); b.textContent = text; return [b]; };

  // Fine print under a numbered step, and notes in a row
  root.querySelectorAll("ol > li > ul").forEach((ul, i) => {
    const mark = document.createComment(""); ul.before(mark);
    mark.replaceWith(details("guide-more", `step${i}`, label(tr("くわしく")), [ul], false));
  });
  root.querySelectorAll(":scope > blockquote").forEach((q, i) => {
    if (q.closest(".guide-more")) return;
    const run = [q];
    while (run.at(-1).nextElementSibling?.tagName === "BLOCKQUOTE") run.push(run.at(-1).nextElementSibling);
    if (run.length < 2) return;
    const mark = document.createComment(""); q.before(mark);
    mark.replaceWith(details("guide-more", `note${i}`, label(tr("補足（{0}件）", { 0: run.length })), run, false));
  });

  // Photos in a row become a strip to swipe through
  const photo = (p) => p?.tagName === "P" && p.children.length === 1 && p.firstElementChild.tagName === "IMG" && !p.textContent.trim();
  [...root.children].filter(photo).forEach((p) => {
    if (p.parentElement !== root || !photo(p.nextElementSibling)) return;
    const strip = document.createElement("div"); strip.className = "guide-strip"; strip.tabIndex = 0;
    p.before(strip);
    for (let n = p; photo(n); n = strip.nextElementSibling) strip.append(n);
  });

  // Sections: h2, or the questions (h3) in the help chapter
  const tag = chapter === "help" ? "H3" : "H2";
  const heads = [...root.children].filter((x) => x.tagName === tag);
  if (chapter === "start" || heads.length < 4) return;
  for (const h of heads) {
    const nodes = [];
    for (let n = h.nextElementSibling; n && !/^H[12]$/.test(n.tagName) && n.tagName !== tag; n = n.nextElementSibling) nodes.push(n);
    const mark = document.createComment(""); h.before(mark);
    const title = h.textContent, summary = [h];
    const lead = nodes.find((n) => n.tagName === "P" && !n.querySelector("img"))?.textContent.match(/^.*?。|^.+?[.!?](?=\s|$)|^.+/)?.[0];
    if (lead && tag === "H2") { const p = document.createElement("span"); p.className = "guide-lead"; p.textContent = lead; summary.push(p); }
    mark.replaceWith(details("guide-sec", title, summary, nodes, false));
  }
  const all = document.createElement("button");
  all.type = "button"; all.className = "btn sm guide-all"; all.dataset.guideAll = ""; all.textContent = tr("すべて開く");
  root.querySelector(".guide-sec").before(all);
}

// Sanitized chapter HTML → the same chapter with scenes and folds
function guideShape(html, chapter) {
  const inert = document.createElement("template");   // nothing loads until the chapter is painted
  inert.innerHTML = `<div>${html}</div>`;
  const t = inert.content.firstElementChild;
  t.querySelectorAll("pre > code.language-scene").forEach((code, i) => {
    const scene = guideSceneParse(code.textContent);
    if (scene) code.parentElement.outerHTML = guideSceneHtml(scene, `${chapter}:${i}`);
    else { console.error("[guide] broken scene block", chapter, i); code.parentElement.remove(); }
  });
  guideFold(t, chapter);
  return t.innerHTML;
}

function guideFoldsAfter(el) {
  const folds = [...el.querySelectorAll("[data-guide-fold]")], secs = folds.filter((d) => d.matches(".guide-sec"));
  const all = el.querySelector("[data-guide-all]");
  const name = () => { if (all) all.textContent = secs.every((d) => d.open) ? tr("すべて閉じる") : tr("すべて開く"); };
  folds.forEach((d) => d.addEventListener("toggle", () => { GUIDE_SCENES.open[d.dataset.guideFold] = d.open; name(); }));
  all?.addEventListener("click", () => { const open = !secs.every((d) => d.open); secs.forEach((d) => { d.open = open; }); });
  name();
}

// Plays each step once, then rests on the last one. Choosing a step stops auto-advance.
function guideScenesAfter(el) {
  GUIDE_SCENES.stop?.();
  const stops = [];
  el.querySelectorAll("[data-guide-scene]").forEach((box) => stops.push(guideSceneRun(box)));
  GUIDE_SCENES.stop = () => stops.forEach((f) => f());
}

function guideSceneRun(box) {
  const id = box.dataset.guideScene, tabs = [...box.querySelectorAll("[data-gs-step]")];
  const play = box.querySelector("[data-gs-play]"), open = box.querySelector("[data-gs-open]");
  let now = Number(box.dataset.now), bar = null, zoomTimer = 0, seen = false, hover = false;
  let auto = guideMoves() && !GUIDE_SCENES.done[id];

  const aim = (photo, at) => {
    const c = photo.querySelector(".gs-cam"), r = photo.querySelector(".gs-ring");
    if (photo.matches(".phone")) {
      const img = c.querySelector("img");
      if (!img.complete) { img.addEventListener("load", () => { if (photo.classList.contains("on")) aim(photo, at); }, { once: true }); return; }
      // Scroll so the part sits in the middle; a percentage of the photo stays right when the window is resized.
      const tall = c.offsetHeight, room = photo.offsetHeight, top = c.offsetTop;
      const y = Math.max(Math.min(0, room - top * 2 - tall), Math.min(0, room / 2 - top - tall * (at[1] + at[3] / 2) / 100));
      c.style.transform = `translateY(${tall ? 100 * y / tall : 0}%)`;
    } else {
      const cam = guideCamera(at);
      c.style.transform = `translate(${cam.left}%, ${cam.top}%) scale(${cam.zoom})`;
    }
    Object.assign(r.style, { left: `${at[0]}%`, top: `${at[1]}%`, width: `${at[2]}%`, height: `${at[3]}%` });
    photo.classList.add("aimed");
  };
  const sync = () => {
    const run = !document.hidden && (auto ? seen && !hover : box.classList.contains("seen"));
    if (bar && bar.playState !== "finished") { if (run) bar.play(); else bar.pause(); }
    play.innerHTML = auto ? `${I.pause}${tr("一時停止")}` : `${I.play}${tr(GUIDE_SCENES.done[id] === "end" ? "もう一度見る" : "続きを見る")}`;
    play.hidden = !guideMoves();
  };
  const show = (i, selected = false) => {
    const tab = tabs[i], photo = tab.dataset.gsShot && box.querySelector(`[data-gs-photo="${tab.dataset.gsShot}"]`);
    const same = photo?.classList.contains("on");
    now = i; GUIDE_SCENES.at[id] = i; box.dataset.now = i;
    tabs.forEach((t, k) => { t.setAttribute("aria-selected", k === i); t.tabIndex = k === i ? 0 : -1; t.classList.toggle("past", k < i); });
    box.querySelectorAll("[data-gs-chat]").forEach((c) => c.classList.toggle("on", c.dataset.gsChat === String(i)));
    box.querySelectorAll("[data-gs-photo]").forEach((p) => {
      p.classList.toggle("on", p === photo);
      if (p !== photo || !same) { p.classList.remove("aimed"); p.querySelector(".gs-cam").style.transform = ""; }
    });
    clearTimeout(zoomTimer);
    if (photo) {
      const at = tab.dataset.gsAt.split(",").map(Number);
      // A new photo is shown whole first; the camera then moves in. Steps on the same photo just pan.
      if (same || !guideMoves()) aim(photo, at); else zoomTimer = setTimeout(() => aim(photo, at), 900);
    }
    open.hidden = !tab.dataset.gsGo;
    if (tab.dataset.gsGo) open.setAttribute("href", tab.dataset.gsGo);
    bar?.cancel(); bar = null;
    if (auto || (selected && guideMoves())) {
      bar = tab.querySelector(".gs-bar").animate({ transform: ["scaleX(0)", "scaleX(1)"] }, { duration: GUIDE_STEP_MS[tab.dataset.gsKind], fill: "forwards" });
      if (auto) bar.onfinish = () => {
        if (!box.isConnected) return;
        if (now + 1 < tabs.length) show(now + 1); else halt("end");
      };
    }
    sync();
  };
  const halt = (why) => { auto = false; GUIDE_SCENES.done[id] = why; bar?.cancel(); bar = null; sync(); };

  tabs.forEach((t, i) => {
    t.addEventListener("click", () => { halt("chosen"); show(i, true); });
    t.addEventListener("keydown", (e) => {
      const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (!d) return;
      e.preventDefault(); e.stopPropagation();
      const k = (i + d + tabs.length) % tabs.length;
      halt("chosen"); show(k, true); tabs[k].focus();
    });
  });
  play.addEventListener("click", () => {
    if (auto) { halt("chosen"); return; }
    const from = GUIDE_SCENES.done[id] === "end" ? 0 : now;
    auto = true; hover = false; delete GUIDE_SCENES.done[id]; show(from);
  });
  const view = box.querySelector(".gs-stage");
  view.addEventListener("pointerenter", () => { hover = true; sync(); });
  view.addEventListener("pointerleave", () => { hover = false; sync(); });
  const watch = new IntersectionObserver(([e]) => { seen = e.isIntersecting; box.classList.toggle("seen", seen || box.classList.contains("seen")); sync(); }, { threshold: 0.4 });
  watch.observe(box.querySelector(".gs-stage"));
  document.addEventListener("visibilitychange", sync);
  show(now);
  return () => { watch.disconnect(); clearTimeout(zoomTimer); if (bar) { bar.onfinish = null; bar.cancel(); } document.removeEventListener("visibilitychange", sync); };
}
