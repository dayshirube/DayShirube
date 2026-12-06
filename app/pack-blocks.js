/* DayShirube — 見せる部品（pack-blocks）。記事や章の中身を、写真・図・動く図解・スライド・立体・動画・クイズ・試算で見せる。
 * パックの枠の中の画面でも、本体の画面（学習ノートなど）でも使う。/pack-blocks.css と一緒に読む。ほかの部品には頼らない。
 *   PackBlocks.render(blocks, { base })   ブロックの並びを HTML にする（1つだけなら PackBlocks.one(block, { base }, 番号)）
 *   PackBlocks.mount(root, blocks, { base, widgets, quiz })   描いたあとの動きを付ける
 *   PackPlayer（動く図解・動画のプレーヤー）・Scene3D（立体の図）は、その中で使う
 * ブロックの種類と書き方は docs/packs.md の「見せる部品（pack-blocks）」。 */
"use strict";

/* ================= 立体の図（canvas に線と点で描く小さな3D。ドラッグで回せる） ================= */
/* Scene3D.mount(canvas, scene) で描く。scene = { camera: { yaw, pitch, dist, zoom }, spin, objects: [...] }
 * objects の kind:
 *   torus     { R, r, rings, around, color, alpha }           ドーナツの網
 *   tube      { R, r, color, alpha }                          ドーナツの芯を太く光らせる
 *   helix     { R, r, twist, turns, color, width, particles } ドーナツに巻きつく線と、その上を走る点
 *   coils     { n, R, r, color, width }                       ドーナツを囲む輪
 *   sphere    { r, lat, lon, color, alpha }                   球の網
 *   latCircle { r, lat, color, width }                        緯線
 *   geoPath   { r, pts: [[緯度, 経度]…], closed, color, width } 球の上の線
 *   geoPoint  { r, lat, lon, color, label }                   球の上の点
 *   line      { from, to, color, width }                      直線
 *   label     { at: [x, y, z], text, color }                  文字
 * color は accent・ink・muted・hot・good・warn か、CSS の色。 */
(() => {
  const TAU = Math.PI * 2, RAD = Math.PI / 180;
  const geo = (r, lat, lon) => [r * Math.cos(lat * RAD) * Math.cos(lon * RAD), r * Math.sin(lat * RAD), r * Math.cos(lat * RAD) * Math.sin(lon * RAD)];
  const torusPt = (R, r, phi, th) => [(R + r * Math.cos(th)) * Math.cos(phi), r * Math.sin(th), (R + r * Math.cos(th)) * Math.sin(phi)];
  const loop = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n));

  // 図の部品を、線（pts）・点（dot）・文字（label）・走る点（particle）にばらす
  function build(objects) {
    const lines = [], dots = [], labels = [], parts = [];
    for (const o of objects || []) {
      const c = o.color || "ink", w = o.width || 1, a = o.alpha ?? 1;
      if (o.kind === "torus") {
        for (let i = 0; i < (o.rings || 28); i++) lines.push({ pts: loop(20, (t) => torusPt(o.R, o.r, TAU * i / (o.rings || 28), TAU * t)), c, w, a });
        for (let j = 0; j < (o.around || 8); j++) lines.push({ pts: loop(72, (t) => torusPt(o.R, o.r, TAU * t, TAU * j / (o.around || 8))), c, w, a });
      } else if (o.kind === "tube") {
        lines.push({ pts: loop(72, (t) => torusPt(o.R, 0, TAU * t, 0)), c, w: 0, tube: o.r, a: o.alpha ?? .5 });
      } else if (o.kind === "helix") {
        const turns = o.turns || 3, n = Math.round(90 * turns);
        const pts = loop(n, (t) => torusPt(o.R, o.r, TAU * turns * t, TAU * turns * t * (o.twist || 1 / 3) + (o.phase || 0)));
        lines.push({ pts, c, w: w || 2, a });
        for (let k = 0; k < (o.particles || 0); k++) parts.push({ pts, t: k / o.particles, speed: o.speed || .05, c: o.dot || c });
      } else if (o.kind === "coils") {
        for (let i = 0; i < (o.n || 12); i++) lines.push({ pts: loop(28, (t) => torusPt(o.R, o.r, TAU * i / (o.n || 12), TAU * t)), c, w: w || 3, a });
      } else if (o.kind === "sphere") {
        for (let i = 1; i < (o.lat || 6); i++) lines.push({ pts: loop(72, (t) => geo(o.r, -90 + 180 * i / (o.lat || 6), 360 * t)), c, w, a });
        for (let j = 0; j < (o.lon || 12); j++) lines.push({ pts: loop(36, (t) => geo(o.r, -90 + 180 * t, 360 * j / (o.lon || 12))), c, w, a });
      } else if (o.kind === "latCircle") {
        lines.push({ pts: loop(96, (t) => geo(o.r, o.lat, 360 * t)), c, w: w || 2, a });
      } else if (o.kind === "geoPath") {
        const src = o.closed ? [...o.pts, o.pts[0]] : o.pts, pts = [];
        for (let i = 0; i < src.length - 1; i++) {   // 点の間を細かく補う（経度は近いほうへ回る）
          const [la1, lo1] = src[i], [la2, lo2] = src[i + 1], d = ((lo2 - lo1 + 540) % 360) - 180;
          for (let s = 0; s < 6; s++) pts.push(geo(o.r, la1 + (la2 - la1) * s / 6, lo1 + d * s / 6));
        }
        pts.push(geo(o.r, ...src[src.length - 1]));
        lines.push({ pts, c, w: w || 2, a });
      } else if (o.kind === "geoPoint") {
        dots.push({ p: geo(o.r, o.lat, o.lon), c, size: o.size || 4, text: o.label });
      } else if (o.kind === "line") {
        lines.push({ pts: [o.from, o.to], c, w, a });
      } else if (o.kind === "label") {
        labels.push({ p: o.at, text: o.text, c });
      }
    }
    return { lines, dots, labels, parts };
  }

  function mount(canvas, scene) {
    const ctx = canvas.getContext("2d"), cam = scene.camera || {};
    const { lines, dots, labels, parts } = build(scene.objects);
    let yaw = cam.yaw ?? .6, pitch = cam.pitch ?? -.45, drag = null, seen = false, raf = 0, last = 0, idle = 0;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const css = getComputedStyle(document.documentElement);
    const NAMED = { accent: "--accent", ink: "--ink", muted: "--ink-3", good: "--good", warn: "--warning", hot: "--pb-hot" };
    const color = (c) => (NAMED[c] ? css.getPropertyValue(NAMED[c]).trim() || "#888" : c);

    function draw() {
      const dpr = Math.min(devicePixelRatio || 1, 2), W = canvas.clientWidth, H = canvas.clientHeight;
      if (!W || !H) return;
      if (canvas.width !== Math.round(W * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      const dist = cam.dist || 5, unit = Math.min(W, H) * .36 * (cam.zoom || 1);
      const proj = ([x, y, z]) => {   // 縦軸まわり → 横軸まわりに回し、手前（z が大きい）ほど大きく写す
        const x1 = x * cy + z * sy, z1 = -x * sy + z * cy, y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp, k = dist / (dist - z2);
        return [W / 2 + x1 * unit * k, H / 2 - y2 * unit * k, z2, k];
      };
      const segs = [];
      for (const l of lines) {
        const q = l.pts.map(proj);
        for (let i = 0; i < q.length - 1; i++) segs.push([(q[i][2] + q[i + 1][2]) / 2, q[i], q[i + 1], l]);
      }
      segs.sort((a, b) => a[0] - b[0]);
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      for (const [z, p, q, l] of segs) {   // 奥の線は薄く
        ctx.globalAlpha = l.a * Math.max(.16, Math.min(1, .62 + z * .32));
        ctx.strokeStyle = color(l.c); ctx.lineWidth = l.tube ? l.tube * unit * 2 * p[3] : l.w;
        ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
      }
      for (const pt of parts) {
        const i = Math.floor(pt.t * (pt.pts.length - 1)), p = proj(pt.pts[i]);
        ctx.globalAlpha = Math.max(.3, Math.min(1, .7 + p[2] * .3)); ctx.fillStyle = color(pt.c);
        ctx.beginPath(); ctx.arc(p[0], p[1], 4 * p[3], 0, TAU); ctx.fill();
      }
      ctx.font = `600 12px ${css.getPropertyValue("--font") || "sans-serif"}`; ctx.textBaseline = "middle";
      for (const d of dots) {
        const p = proj(d.p), back = p[2] < -.05;
        ctx.globalAlpha = back ? .25 : 1; ctx.fillStyle = color(d.c);
        ctx.beginPath(); ctx.arc(p[0], p[1], d.size * p[3], 0, TAU); ctx.fill();
        if (d.text && !back) { ctx.fillStyle = color("ink"); ctx.fillText(d.text, p[0] + 9, p[1] - 1); }
      }
      for (const lb of labels) {
        const p = proj(lb.p);
        ctx.globalAlpha = p[2] < -.3 ? .35 : 1; ctx.fillStyle = color(lb.c); ctx.textAlign = "center";
        ctx.fillText(lb.text, p[0], p[1]); ctx.textAlign = "start";
      }
      ctx.globalAlpha = 1;
    }
    function tick(now) {
      raf = 0;
      const dt = Math.min(.05, (now - (last || now)) / 1000); last = now;
      if (!drag && now > idle) yaw += (scene.spin ?? .18) * dt;
      for (const pt of parts) pt.t = (pt.t + pt.speed * dt) % 1;
      draw();
      if (seen && !still) raf = requestAnimationFrame(tick);
    }
    const kick = () => { if (!raf) { last = 0; raf = requestAnimationFrame(tick); } };

    canvas.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); canvas.classList.add("grab"); });
    canvas.addEventListener("pointermove", (e) => {
      if (!drag) return;
      yaw += (e.clientX - drag.x) * .01; pitch = Math.max(-1.5, Math.min(1.5, pitch + (e.clientY - drag.y) * .01));
      drag = { x: e.clientX, y: e.clientY }; if (still || !seen) draw();
    });
    const up = () => { drag = null; idle = performance.now() + 2500; canvas.classList.remove("grab"); };
    canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("keydown", (e) => {   // 矢印キーでも回せる
      const k = { ArrowLeft: [-.15, 0], ArrowRight: [.15, 0], ArrowUp: [0, -.12], ArrowDown: [0, .12] }[e.key]; if (!k) return;
      e.preventDefault(); yaw += k[0]; pitch = Math.max(-1.5, Math.min(1.5, pitch + k[1])); idle = performance.now() + 2500; draw();
    });
    new IntersectionObserver(([en]) => { seen = en.isIntersecting; if (seen) kick(); }).observe(canvas);
    new ResizeObserver(draw).observe(canvas);
    draw();
    return { draw };
  }
  window.Scene3D = { mount };
})();

/* ================= プレーヤー（動く図解・動画。中央の再生ボタン・チャプターで区切った再生バー） ================= */
/* PackPlayer.attach(root, media) で付ける。root は .pb-player（中に .pb-player-stage と .pb-player-bar）。
 * media = { duration, time, paused, ended, rate, muted（動画だけ）, chapters: [{ start, title }], play(), pause(), seek(秒), step(±1)（図解だけ）, on(関数) }
 * キー: Space / K 再生・止める、← → 前後（図解は手順、動画は5秒）、M 消音、F 大きく表示、Esc 戻す。 */
(() => {
  const IC = {
    play: '<svg viewBox="0 0 24 24" class="f"><path d="M8 5.5v13l11-6.5z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" class="f"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>',
    replay: '<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 4v4.5h4.5"/></svg>',
    next: '<svg viewBox="0 0 24 24" class="f"><path d="M6 6v12l8.5-6zM16 6h2.5v12H16z"/></svg>',
    prev: '<svg viewBox="0 0 24 24" class="f"><path d="M18 6v12l-8.5-6zM5.5 6H8v12H5.5z"/></svg>',
    vol: '<svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z" class="f"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>',
    mute: '<svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z" class="f"/><path d="m16 9.5 5 5M21 9.5l-5 5"/></svg>',
    big: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
    small: '<svg viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
  };
  const RATES = [1, 1.5, 2, 0.75];
  const clock = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

  function attach(root, media) {
    const stage = root.querySelector(".pb-player-stage"), bar = root.querySelector(".pb-player-bar");
    const video = "muted" in media, chapters = media.chapters?.length ? media.chapters : [{ start: 0, title: "" }];
    stage.insertAdjacentHTML("beforeend", `<button type="button" class="pb-player-big" data-act="toggle" aria-label="再生">${IC.play}</button>${video ? '<span class="pb-player-len"></span>' : ""}`);
    bar.innerHTML = `<div class="pb-bar-track" role="slider" tabindex="-1" aria-label="再生位置" aria-valuemin="0">${chapters.map(() => '<span class="pb-bar-seg"><i></i></span>').join("")}<span class="pb-bar-knob"></span></div>
      <div class="pb-bar-row"><button type="button" data-act="toggle" aria-label="再生">${IC.play}</button>
        ${video ? `<button type="button" data-act="mute" aria-label="消音">${IC.vol}</button>` : `<button type="button" data-act="prev" aria-label="前の手順">${IC.prev}</button><button type="button" data-act="next" aria-label="次の手順">${IC.next}</button>`}
        <span class="pb-bar-time"></span><span class="pb-bar-chapter"></span><span class="pb-bar-space"></span>
        <button type="button" class="pb-bar-rate" data-act="rate" aria-label="速さ">1x</button>
        <button type="button" data-act="theater" aria-label="大きく表示">${IC.big}</button></div>`;
    const $ = (s) => root.querySelector(s), track = $(".pb-bar-track"), segs = [...root.querySelectorAll(".pb-bar-seg")];
    const toggles = [...root.querySelectorAll('[data-act="toggle"]')];
    let started = false, idleT = 0;

    function draw() {
      const d = media.duration || 0, t = started ? Math.min(media.time || 0, d) : 0, paused = media.paused, ended = started && media.ended;   // 再生する前は、バーを最初の位置で見せる
      root.classList.toggle("poster", !started); root.classList.toggle("playing", !paused);
      segs.forEach((seg, i) => {
        const a = chapters[i].start, b = chapters[i + 1]?.start ?? d;
        seg.style.flexGrow = Math.max(.001, b - a);
        seg.firstElementChild.style.width = `${b > a ? Math.max(0, Math.min(1, (t - a) / (b - a))) * 100 : 0}%`;
      });
      $(".pb-bar-knob").style.left = `${d ? t / d * 100 : 0}%`;
      track.setAttribute("aria-valuemax", Math.round(d)); track.setAttribute("aria-valuenow", Math.round(t)); track.setAttribute("aria-valuetext", `${clock(t)} / ${clock(d)}`);
      $(".pb-bar-time").textContent = `${clock(t)} / ${clock(d)}`;
      const ch = [...chapters].reverse().find((c) => t >= c.start - .001) || chapters[0];
      $(".pb-bar-chapter").textContent = ch.title ? `・${ch.title}` : "";
      const icon = ended ? IC.replay : paused ? IC.play : IC.pause, label = ended ? "もう一度" : paused ? "再生" : "止める";
      for (const b of toggles) { b.innerHTML = icon; b.setAttribute("aria-label", label); }
      if (video) { $('[data-act="mute"]').innerHTML = media.muted ? IC.mute : IC.vol; $(".pb-player-len").textContent = clock(d); }
      $(".pb-bar-rate").textContent = `${media.rate}x`;
    }
    const wake = () => { root.classList.remove("idle"); clearTimeout(idleT); idleT = setTimeout(() => { if (!media.paused) root.classList.add("idle"); }, 2400); };
    const toggle = () => { if (media.paused) { if (!started || media.ended) media.seek(0); started = true; media.play(); } else media.pause(); wake(); draw(); };
    const theater = (on) => {
      root.classList.toggle("theater", on); document.documentElement.classList.toggle("pb-theater-open", on);
      $('[data-act="theater"]').innerHTML = on ? IC.small : IC.big; $('[data-act="theater"]').setAttribute("aria-label", on ? "元の大きさに戻す" : "大きく表示");
    };
    const act = {
      toggle, theater: () => theater(!root.classList.contains("theater")),
      mute: () => { media.muted = !media.muted; }, prev: () => { started = true; media.step(-1); }, next: () => { started = true; media.step(1); },
      rate: () => { media.rate = RATES[(RATES.indexOf(media.rate) + 1) % RATES.length]; },
    };
    root.addEventListener("click", (e) => {
      const b = e.target.closest("[data-act]");
      if (b) { act[b.dataset.act](); return draw(); }
      if (e.target.closest(".pb-player-stage")) toggle();   // 画面を押しても再生・止める
    });
    // 再生バーを押す・引くと、その位置へ
    const seekAt = (e) => { const r = track.getBoundingClientRect(); started = true; media.seek(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (media.duration || 0)); draw(); };
    track.addEventListener("pointerdown", (e) => { track.setPointerCapture(e.pointerId); track.classList.add("drag"); seekAt(e); });
    track.addEventListener("pointermove", (e) => { if (track.classList.contains("drag")) seekAt(e); });
    const drop = () => track.classList.remove("drag");
    track.addEventListener("pointerup", drop); track.addEventListener("pointercancel", drop);
    root.addEventListener("keydown", (e) => {
      if (e.target.closest("button") && (e.key === " " || e.key === "Enter")) return;   // ボタンの上では、そのボタンの動き
      const k = e.key.toLowerCase();
      if (k === " " || k === "k") toggle();
      else if (k === "arrowright" || k === "arrowleft") { const n = k === "arrowright" ? 1 : -1; started = true; if (media.step) media.step(n); else media.seek(Math.max(0, Math.min(media.duration, media.time + n * 5))); }
      else if (k === "m" && video) media.muted = !media.muted;
      else if (k === "f") act.theater();
      else if (k === "escape" && root.classList.contains("theater")) theater(false);
      else return;
      e.preventDefault(); wake(); draw();
    });
    root.addEventListener("pointermove", wake);
    media.on(draw);
    draw();
    return { draw, start() { started = true; draw(); } };
  }

  // 動画（<video>）をプレーヤーの形にそろえる
  function ofVideo(v) {
    const subs = [];
    const m = {
      chapters: [], get duration() { return v.duration || 0; }, get time() { return v.currentTime; }, get paused() { return v.paused; }, get ended() { return v.ended; },
      get rate() { return v.playbackRate; }, set rate(r) { v.playbackRate = r; }, get muted() { return v.muted; }, set muted(x) { v.muted = x; },
      play: () => v.play().catch(() => {}), pause: () => v.pause(), seek: (t) => { v.currentTime = t; }, on: (fn) => subs.push(fn),
    };
    for (const ev of ["loadedmetadata", "durationchange", "timeupdate", "play", "pause", "ended", "volumechange", "ratechange", "seeked"]) v.addEventListener(ev, () => subs.forEach((fn) => fn()));
    return m;
  }

  // 動く図解（手順ごとに図を足していく）をプレーヤーの形にそろえる。show(番号) がその手順の図にする
  function ofSteps(titles, show, seconds = 2.6) {
    const subs = [], n = titles.length, total = n * seconds;
    let t = total, paused = true, rate = 1, raf = 0, last = 0;   // 始めは完成した図を見せておく
    const emit = () => { show(Math.min(n - 1, Math.floor(t / seconds + 1e-6))); subs.forEach((fn) => fn()); };
    const tick = (now) => {
      raf = 0; if (paused) return;
      t = Math.min(total, t + (now - (last || now)) / 1000 * rate); last = now;
      if (t >= total) paused = true; else raf = requestAnimationFrame(tick);
      emit();
    };
    const m = {
      chapters: titles.map((title, i) => ({ start: i * seconds, title })),
      get duration() { return total; }, get time() { return t; }, get paused() { return paused; }, get ended() { return paused && t >= total; },
      get rate() { return rate; }, set rate(r) { rate = r; },
      play() { if (!paused) return; if (t >= total) t = 0; paused = false; last = 0; raf = requestAnimationFrame(tick); emit(); },
      pause() { paused = true; cancelAnimationFrame(raf); raf = 0; emit(); },
      seek(x) { t = Math.max(0, Math.min(total, x)); emit(); },
      // 手順を1つ進める・戻す（止めて、その手順の終わりの図にする）
      step(d) { m.goto(Math.max(0, Math.min(n - 1, Math.min(n - 1, Math.floor(t / seconds + 1e-6)) + d))); },
      goto(i) { m.pause(); m.seek(i >= n - 1 ? total : (i + 1) * seconds - .001); },
      on: (fn) => subs.push(fn),
    };
    return m;
  }

  addEventListener("keydown", (e) => { if (e.key === "Escape") document.querySelector(".pb-player.theater [data-act='theater']")?.click(); });
  window.PackPlayer = { attach, ofVideo, ofSteps, clock };
})();

/* ================= ブロック（中身を1つずつ HTML にする） ================= */
(() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const I = { left: '<svg viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></svg>', right: '<svg viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"/></svg>' };
  // 文の中の **太字** と [文字](https://…) だけを通す
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => `<a href="#" data-ref="${u}">${t}</a>`);
  const md = (s) => String(s || "").split(/\n{2,}/).map((p) => `<p>${inline(p).replace(/\n/g, "<br>")}</p>`).join("");
  const credit = (c) => (c ? `<span class="pb-credit">${esc(c.kind || "写真")}: ${esc(c.author)}・${
    c.source ? `<a href="#" data-ref="${esc(c.source)}">${esc(c.license)}</a>` : esc(c.license)}${c.via ? `（${esc(c.via)}）` : ""}</span>` : "");
  const cap = (b) => (b.caption || b.credit ? `<figcaption>${b.caption ? `<span>${inline(b.caption)}</span>` : ""}${credit(b.credit)}</figcaption>` : "");
  const fig = (b, kind, inner, hint = "") => `<figure class="pb-fig" data-kind="${kind}">
    <div class="pb-fig-h"><span class="pb-kind">${kind}</span>${b.title ? `<b>${esc(b.title)}</b>` : ""}${hint ? `<small>${hint}</small>` : ""}${b.by === "ai" ? '<span class="pb-by">AI の解説</span>' : ""}</div>
    ${inner}${cap(b)}</figure>`;
  const CALLOUT = { me: "自分への関係", ai: "AI の見立て", src: "発表の要点", note: "メモ" };

  const R = {
    p: (b) => `<div class="pb-p">${md(b.text)}</div>`,
    h: (b) => `<h3 class="pb-h3">${esc(b.text)}</h3>`,
    image: (b, x) => `<figure class="pb-fig pb-image${b.wide ? " wide" : ""}"><img src="${x.base}${esc(b.src)}" alt="${esc(b.alt || b.caption || "")}" loading="lazy">${cap(b)}</figure>`,
    svg: (b) => fig(b, b.kind || "図", `<div class="pb-art">${b.svg}</div>`),
    kpis: (b) => `<div class="pb-kpis">${b.items.map((i) => `<div class="pb-kpi"><span>${esc(i.label)}</span><b>${esc(i.value)}</b>${i.note ? `<small>${esc(i.note)}</small>` : ""}</div>`).join("")}</div>`,
    table: (b) => `<div class="pb-table">${b.title ? `<div class="pb-sec">${esc(b.title)}</div>` : ""}<table><thead><tr>${b.head.map((h, i) => `<th${(b.num || []).includes(i) ? ' class="pb-num"' : ""}>${esc(h)}</th>`).join("")}</tr></thead>
      <tbody>${b.rows.map((r) => `<tr${r.on ? ' class="on"' : ""}>${(r.cells || r).map((c, i) => `<td${(b.num || []).includes(i) ? ' class="pb-num"' : ""}>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>${b.note ? `<p class="pb-note">${inline(b.note)}</p>` : ""}</div>`,
    timeline: (b) => `<ol class="pb-timeline">${b.items.map((i) => `<li class="${i.now ? "now" : ""}"><time>${esc(i.date)}</time><b>${esc(i.label)}</b>${i.text ? `<span>${inline(i.text)}</span>` : ""}</li>`).join("")}</ol>`,
    cards: (b) => `<div class="pb-cards">${b.items.map((i) => `<div class="pb-card">${i.mark ? `<span class="pb-card-m">${esc(i.mark)}</span>` : ""}${i.title ? `<b>${esc(i.title)}</b>` : ""}<span>${inline(i.text)}</span></div>`).join("")}</div>`,
    callout: (b) => `<div class="pb-callout ${esc(b.kind || "note")}"><b>${esc(b.title || CALLOUT[b.kind] || CALLOUT.note)}</b>${md(b.text)}</div>`,
    slides: (b, x) => fig(b, "スライド", `<div class="pb-slides" tabindex="0" role="group" aria-label="${esc(b.title || "スライド")}">
      <div class="pb-slide-stage">${b.slides.map((s, i) => `<section class="pb-slide${i ? "" : " on"}" aria-hidden="${i ? "true" : "false"}">
        <div class="pb-slide-pic">${s.svg ? `<div class="pb-art">${s.svg}</div>` : s.image ? `<img src="${x.base}${esc(s.image)}" alt="">` : ""}</div>
        <div class="pb-slide-text"><span class="pb-slide-no">${i + 1} / ${b.slides.length}</span><h4>${esc(s.title)}</h4>${md(s.text)}</div></section>`).join("")}</div>
      <div class="pb-slide-nav"><button type="button" class="pb-btn" data-go="-1" aria-label="前のスライド">${I.left}</button>
        <span class="pb-dots">${b.slides.map((_, i) => `<button type="button" data-to="${i}" class="${i ? "" : "on"}" aria-label="${i + 1}枚目"></button>`).join("")}</span>
        <button type="button" class="pb-btn" data-go="1" aria-label="次のスライド">${I.right}</button></div></div>`, "← → で送れます"),
    steps: (b, x, n) => fig(b, "動く図解", `<div class="pb-player pb-steps" tabindex="0" data-b="${n}" role="group" aria-label="${esc(b.title || "動く図解")}">
        <div class="pb-player-stage"><div class="pb-art">${b.svg}</div></div><div class="pb-player-bar"></div></div>
      <ol class="pb-chapters">${b.steps.map((s, i) => `<li><button type="button" data-step="${i}"><i>${i + 1}</i>${esc(s)}</button></li>`).join("")}</ol>`),
    scene3d: (b, x, n) => fig(b, "立体", `<canvas class="pb-3d" tabindex="0" data-b="${n}" style="height:${b.height || 340}px" role="img" aria-label="${esc(b.alt || b.title || "立体の図")}"></canvas>
      ${b.legend ? `<div class="pb-legend">${b.legend.map((l) => `<span><i style="background:${esc(l.color)}"></i>${esc(l.label)}</span>`).join("")}</div>` : ""}`, "ドラッグで回せます"),
    mermaid: (b, x, n) => fig(b, b.kind || "関係図", `<div class="pb-mermaid" data-b="${n}"><span class="pb-muted">図を描いています…</span></div>`),
    video: (b, x) => fig(b, "動画", b.src
      ? `<div class="pb-player video" tabindex="0" role="group" aria-label="${esc(b.title || "動画")}"><div class="pb-player-stage">
          <video class="pb-video" preload="metadata" playsinline src="${x.base}${esc(b.src)}"></video></div><div class="pb-player-bar"></div></div>`
      : `<button type="button" class="pb-video-link" data-ref="${esc(b.url)}"><span>▶</span>${esc(b.label || "動画を開く")}</button>`, b.meta ? esc(b.meta) : ""),
    quiz: (b, x, n) => `<div class="pb-quiz" data-b="${n}"><div class="pb-fig-h"><span class="pb-kind">${esc(b.kind || "1問だけ")}</span></div><p class="pb-quiz-q">${esc(b.q)}</p>
      <div class="pb-quiz-c">${b.choices.map((c, i) => `<button type="button" class="pb-choice" data-i="${i}">${esc(c)}</button>`).join("")}</div>
      <div class="pb-quiz-a" hidden>${md(b.explain)}</div></div>`,
    widget: (b, x, n) => fig(b, b.kind || "さわる", `<div class="pb-widget" data-b="${n}"></div>`),
    calc: (b, x, n) => fig(b, b.kind || "試算", `<div class="pb-widget pb-calc" data-b="${n}"></div>`),
  };

  // 試算（calc）の式: 四則・かっこ・min max round floor ceil abs だけ。文字列を関数にする（eval は使わない）
  const FN = { min: Math.min, max: Math.max, round: Math.round, floor: Math.floor, ceil: Math.ceil, abs: Math.abs };
  function compile(src) {
    const s = String(src ?? ""), toks = [], re = /\s*(?:(\d+(?:\.\d+)?)|([A-Za-z_]\w*)|([-+*\/(),]))/y;
    let at = 0, m, i = 0;
    while (at < s.length && (re.lastIndex = at, m = re.exec(s))) { toks.push(m[1] != null ? { n: Number(m[1]) } : m[2] ? { id: m[2] } : { op: m[3] }); at = re.lastIndex; }
    const bad = () => { throw Error("式を確かめてください"); };
    if (s.slice(at).trim() || !toks.length) bad();
    const eat = (op) => (toks[i]?.op === op ? (i++, true) : false);
    const expr = () => { let a = term(); for (;;) { const x = a; if (eat("+")) { const y = term(); a = (v) => x(v) + y(v); } else if (eat("-")) { const y = term(); a = (v) => x(v) - y(v); } else return a; } };
    const term = () => { let a = unary(); for (;;) { const x = a; if (eat("*")) { const y = unary(); a = (v) => x(v) * y(v); } else if (eat("/")) { const y = unary(); a = (v) => x(v) / y(v); } else return a; } };
    const unary = () => { if (eat("-")) { const x = unary(); return (v) => -x(v); } return atom(); };
    const atom = () => { const t = toks[i++]; if (!t) bad();
      if (t.n != null) return () => t.n;
      if (t.op === "(") { const a = expr(); if (!eat(")")) bad(); return a; }
      if (!t.id) bad();
      if (!eat("(")) return (v) => (t.id in v ? v[t.id] : bad());
      const f = FN[t.id], args = []; if (!f) bad();
      if (!eat(")")) { do args.push(expr()); while (eat(",")); if (!eat(")")) bad(); }
      return (v) => f(...args.map((a) => a(v))); };
    const f = expr(); if (i < toks.length) bad();
    return f;
  }

  // one: ブロックを1つだけ HTML にする（n は mount に渡す並びの中の番号）。render: 並びをまとめて
  const one = (b, x, n) => (b && R[b.type] ? R[b.type](b, x, n) : "");
  const render = (blocks, x) => (blocks || []).map((b, n) => one(b, x, n)).join("");

  // Mermaid は本体と同じもの（/vendor/mermaid.min.js）を、図があるときだけ読む
  let mermaidReady = null, mermaidSeq = 0;
  function loadMermaid() {
    mermaidReady ||= new Promise((ok, ng) => {
      const s = document.createElement("script"); s.src = "/vendor/mermaid.min.js"; s.onload = ok; s.onerror = ng; document.head.append(s);
    }).then(() => {
      const cs = getComputedStyle(document.documentElement), v = (k) => cs.getPropertyValue(k).trim();
      const probe = document.createElement("i"); probe.style.color = v("--surface") || "#fff"; document.body.append(probe);
      const rgb = getComputedStyle(probe).color.match(/\d+/g).map(Number); probe.remove();
      window.mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "base", fontFamily: v("--font"),
        themeVariables: { darkMode: rgb[0] + rgb[1] + rgb[2] < 380, fontSize: "14px", background: v("--surface"), primaryColor: v("--surface-2"), primaryTextColor: v("--ink"),
          primaryBorderColor: v("--ink-3"), lineColor: v("--ink-3"), secondaryColor: v("--surface"), tertiaryColor: v("--surface"), textColor: v("--ink"),
          clusterBkg: v("--surface"), clusterBorder: v("--line"), edgeLabelBackground: v("--surface"), noteBkgColor: v("--surface-2"), noteTextColor: v("--ink"),
          noteBorderColor: v("--line"), actorBkg: v("--surface-2"), actorBorder: v("--ink-3"), actorTextColor: v("--ink"), signalColor: v("--ink-2"), signalTextColor: v("--ink"),
          labelBoxBkgColor: v("--surface-2"), labelTextColor: v("--ink"), activationBkgColor: v("--accent-soft"), activationBorderColor: v("--accent") } });
      return window.mermaid;
    });
    return mermaidReady;
  }

  // 描いたあとの動き（スライド・動く図解・立体・Mermaid・クイズ・さわる部品）。x = { base, widgets, quiz: { get, set } }
  function mount(root, blocks, x) {
    for (const el of root.querySelectorAll(".pb-slides")) {
      const slides = [...el.querySelectorAll(".pb-slide")], dots = [...el.querySelectorAll(".pb-dots button")];
      let i = 0;
      const go = (n) => { i = (n + slides.length) % slides.length;
        slides.forEach((s, k) => { s.classList.toggle("on", k === i); s.setAttribute("aria-hidden", k === i ? "false" : "true"); });
        dots.forEach((d, k) => d.classList.toggle("on", k === i)); };
      el.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return;
        if (b.dataset.go) go(i + Number(b.dataset.go)); else if (b.dataset.to) go(Number(b.dataset.to)); });
      el.addEventListener("keydown", (e) => { if (e.key === "ArrowRight") { e.preventDefault(); go(i + 1); } else if (e.key === "ArrowLeft") { e.preventDefault(); go(i - 1); } });
    }
    for (const el of root.querySelectorAll(".pb-steps")) {   // 動く図解: 手順ごとに図を足していく。再生バーのチャプター＝手順
      const b = blocks[el.dataset.b], chips = [...el.closest(".pb-fig").querySelectorAll("[data-step]")], parts = [...el.querySelectorAll("[data-from], [data-at]")];
      const show = (i) => { chips.forEach((c, k) => c.classList.toggle("on", k === i));
        for (const p of parts) p.classList.toggle("show", p.dataset.at !== undefined ? Number(p.dataset.at) === i
          : i >= Number(p.dataset.from) && (p.dataset.until === undefined || i <= Number(p.dataset.until))); };
      const media = PackPlayer.ofSteps(b.steps, show, b.seconds), player = PackPlayer.attach(el, media);
      for (const c of chips) c.addEventListener("click", () => { media.goto(Number(c.dataset.step)); player.start(); });
      show(b.steps.length - 1);
    }
    for (const el of root.querySelectorAll(".pb-player.video")) {   // 動画: 始めは1秒あたりの絵を見せておく
      const v = el.querySelector("video");
      v.addEventListener("loadedmetadata", () => { if (!v.currentTime) v.currentTime = Math.min(1, v.duration / 4); }, { once: true });
      PackPlayer.attach(el, PackPlayer.ofVideo(v));
    }
    for (const el of root.querySelectorAll("canvas.pb-3d")) Scene3D.mount(el, blocks[el.dataset.b].scene);
    for (const el of root.querySelectorAll(".pb-mermaid")) {
      loadMermaid().then((m) => m.render(`pb-mmd-${++mermaidSeq}`, blocks[el.dataset.b].code)).then(({ svg }) => { el.innerHTML = svg; })
        .catch(() => { el.innerHTML = `<pre class="pb-mermaid-src">${esc(blocks[el.dataset.b].code)}</pre>`; });
    }
    for (const el of root.querySelectorAll(".pb-quiz")) {
      const b = blocks[el.dataset.b], open = (picked) => {
        for (const c of el.querySelectorAll(".pb-choice")) { const k = Number(c.dataset.i);
          c.classList.toggle("ok", k === b.answer); c.classList.toggle("ng", k === picked && k !== b.answer); c.disabled = true; }
        el.querySelector(".pb-quiz-a").hidden = false; };
      const n = Number(el.dataset.b), done = x.quiz?.get(n); if (done != null) open(done);   // 答えの控えは、ブロックの番号ごと
      el.addEventListener("click", (e) => { const c = e.target.closest(".pb-choice"); if (!c || c.disabled) return;
        open(Number(c.dataset.i)); x.quiz?.set(Number(c.dataset.i), Number(c.dataset.i) === b.answer, n); });
    }
    for (const el of root.querySelectorAll(".pb-calc")) {   // 試算: つまみ（inputs）を動かすと、式（outputs の expr）の結果が変わる
      const b = blocks[el.dataset.b], ins = b.inputs || [], v = Object.fromEntries(ins.map((i) => [i.id, Number(i.value ?? i.min ?? 0)]));
      let outs; try { outs = (b.outputs || []).map((o) => ({ ...o, f: compile(o.expr) })); outs.forEach((o) => o.f(v)); } catch { el.innerHTML = '<div class="pb-empty">式を確かめてください</div>'; continue; }
      el.innerHTML = `${ins.map((i) => `<label class="pb-ctl"><span>${esc(i.label)}</span><input type="range" class="pb-range" data-k="${esc(i.id)}" min="${Number(i.min ?? 0)}" max="${Number(i.max ?? 100)}" step="${Number(i.step ?? 1)}" value="${v[i.id]}"><output data-o="${esc(i.id)}"></output></label>`).join("")}
        <div class="pb-result">${outs.map((o, k) => `<div><span>${esc(o.label)}${o.note ? `（${esc(o.note)}）` : ""}</span><b class="${k ? "sub" : ""}" data-r="${k}"></b></div>`).join("")}</div>${b.note ? `<p class="pb-note">${inline(b.note)}</p>` : ""}`;
      const num = (x, o) => `${o.prefix || ""}${Number(x).toLocaleString("ja-JP", { maximumFractionDigits: o.digits ?? (Math.abs(x) < 10 ? 2 : 0) })}${o.unit || ""}`;
      const draw = () => { for (const i of ins) el.querySelector(`[data-o="${i.id}"]`).textContent = `${v[i.id].toLocaleString("ja-JP")}${i.unit || ""}`;
        outs.forEach((o, k) => { el.querySelector(`[data-r="${k}"]`).textContent = num(o.f(v), o); }); };
      el.addEventListener("input", (e) => { const k = e.target.dataset.k; if (k in v) { v[k] = Number(e.target.value); draw(); } });
      draw();
    }
    for (const el of root.querySelectorAll(".pb-widget:not(.pb-calc)")) {
      const b = blocks[el.dataset.b], fn = x.widgets?.[b.id];
      if (fn) fn(el, b); else el.innerHTML = '<div class="pb-empty">この部品は読み込めませんでした</div>';
    }
  }

  window.PackBlocks = { render, one, mount, md, inline, credit, compile };
})();
