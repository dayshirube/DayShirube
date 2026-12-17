// Screen tools shared by the outline and the single-slide view.
window.slideWorkbench = (() => {
  "use strict";
  const { t: tr, esc, icon } = DSUI;

  function overlay(cls, title, html) {
    const el = document.createElement("dialog");
    el.className = cls;
    el.setAttribute("aria-label", title);
    el.innerHTML = html;
    document.body.append(el);
    el.addEventListener("close", () => {
      window.removeEventListener("hashchange", leave);
      el.remove();
    });
    const leave = () => el.close();
    window.addEventListener("hashchange", leave);
    el.querySelector("[data-close]").onclick = leave;
    return el;
  }

  function library(items, current, read, choose, cover) {
    const title = tr("資料を探す");
    const hint = tr("タイトル・相手・目的・見出しで検索");
    const el = overlay("sld-library", title, `
      <div class="ds-bar"><strong>${title}</strong><span class="ds-spacer"></span>
        <button class="ds-btn sm" data-close>${tr("閉じる")}</button></div>
      <input class="ds-input" type="search" placeholder="${hint}" aria-label="${hint}" autofocus>
      <small class="ds-muted" role="status"></small><div class="sld-shelf"></div>`);
    el.showModal();
    const input = el.querySelector("input");
    const norm = text => text.normalize("NFKC").toLocaleLowerCase();
    const shelf = el.querySelector(".sld-shelf");
    const cards = items.map(({ value, name, note, updated }) => {
      const button = document.createElement("button");
      button.className = "sld-tile";
      if (value === current) button.setAttribute("aria-current", "true");
      const when = updated ? tr("更新 {0}", { 0: new Date(updated).toLocaleDateString(DSUI.locale()) }) : "";
      button.innerHTML = `<span class="sld-frame"><span class="sld-placeholder">${esc(name)}</span></span>
        <b>${esc(name)}</b><small class="ds-muted">${esc([note, when].filter(Boolean).join(" · "))}</small>`;
      button.onclick = () => { el.close(); choose(value); };
      shelf.append(button);
      return { button, value, text: norm(name) };
    });
    let pending = cards.length;
    const filter = () => {
      const words = norm(input.value.trim()).split(/\s+/);
      let count = 0;
      for (const card of cards) {
        card.button.hidden = !words.every(w => card.text.includes(w));
        if (!card.button.hidden) count++;
      }
      el.querySelector("[role=status]").textContent = pending ? tr("資料を読み込み中…")
        : count ? tr("{0}件・更新が新しい順", { 0: count }) : tr("一致する資料がありません");
    };
    input.oninput = filter;
    input.onkeydown = e => {
      if (!pending && !e.isComposing && e.key === "Enter") shelf.querySelector("button:not([hidden])")?.click();
    };
    filter();
    // Show titles immediately. Load only a few records at a time while the library is open.
    const queue = cards.slice();
    async function load() {
      while (el.open && queue.length) {
        const card = queue.shift();
        try {
          const d = (await read(card.value))?.deck;
          if (!d || !el.open) continue;
          const ss = d.slides || [];
          card.text += norm(["", d.audience, d.goal, ...ss.map(s => [s.title, s.message].join(" "))].join(" "));
          if (d.goal || d.audience) {
            const purpose = document.createElement("span");
            purpose.className = "sld-purpose";
            purpose.textContent = [d.audience, d.goal].filter(Boolean).join(" · ");
            card.button.querySelector("small.ds-muted").before(purpose);
          }
          if (ss.length) {
            const frame = card.button.querySelector(".sld-frame");
            const markup = cover(ss[0], d);
            const placeholder = frame.firstElementChild;
            frame.insertAdjacentHTML("beforeend", markup);
            const pic = frame.querySelector("img.sld-img");
            if (pic) pic.onerror = () => pic.replaceWith(placeholder);
            placeholder.remove();
          }
        } catch { /* The title remains available if a record cannot be previewed. */ }
        finally { pending--; filter(); }
      }
    }
    for (let i = 0; i < 3; i++) load();
  }

  // Local fonts with the role of an Office font that this computer lacks (the same order as thumbs.py).
  const GOTHIC = [["Meiryo UI", "Meiryo UI Bold"], ["Hiragino Sans W3", "Hiragino Sans W6"], ["HiraginoSans-W3", "HiraginoSans-W6"],
    ["Yu Gothic UI", "Yu Gothic UI Bold"], ["Yu Gothic", "Yu Gothic Bold"], ["Noto Sans CJK JP", "Noto Sans CJK JP Bold"],
    ["Noto Sans JP", "Noto Sans JP Bold"], ["IPAPGothic", "IPAPGothic"], ["Arial", "Arial Bold"]];

  // Draw the exported .pptx itself over the stored picture. The pictures are 1280 px wide and blur on a full screen;
  // drawn text and shapes stay sharp at any size. Whatever cannot be drawn leaves the picture as it is.
  function sharpSlides({ file, count }) {
    const fonts = new Map(), pages = new Map();
    let viewer, closed = false, failed = false;
    const opened = (async () => {
      const [buffer, { PptxViewer, RECOMMENDED_ZIP_LIMITS }] = await Promise.all([
        officeBuffer(file), import("/vendor/pptx-renderer.browser.es.js")]);
      if (closed) return;
      const work = document.createElement("div");
      work.style.width = "1280px";
      viewer = await PptxViewer.open(buffer, work, { zipLimits: RECOMMENDED_ZIP_LIMITS, externalMedia: "block", pdfjs: false,
        renderMode: "slide", onNodeError: () => { failed = true; } });
      if (closed || viewer.slideCount !== count) { viewer.destroy(); viewer = null; }
    })().catch(() => { viewer = null; });

    async function addFonts(root) {
      const names = new Set([...root.querySelectorAll("[style*=font-family]")].map(x => x.style.fontFamily.split(",")[0].trim().replace(/^["']|["']$/g, "")));
      let waited = false;
      await Promise.all([...names].filter(name => name && !/["\\]/.test(name)).map(name => {
        const known = fonts.get(name);
        if (known?.ready) return;
        waited = true;
        if (known) return known.loading;
        const faces = [["400", 0], ["700", 1]].map(([weight, col]) => new FontFace(name,
          [...new Set([col ? name + " Bold" : name, ...GOTHIC.map(pair => pair[col])])].map(x => `local("${x}")`).join(", "), { weight }));
        const font = { faces, ready: false };
        fonts.set(name, font);
        return font.loading = Promise.all(faces.map(face => face.load().then(() => { if (!closed) document.fonts.add(face); }, () => {})))
          .then(() => { font.ready = true; });
      }));
      return waited;
    }

    async function draw(page, number) {
      await opened;
      if (!viewer || !page.host.isConnected) return false;
      // The app's CSS must not reach the slide: its rules stop at the shadow root, inherited ones (line height) here.
      const root = document.createElement("div");
      root.style.cssText = "all: initial; display: block; visibility: inherit";
      page.host.attachShadow({ mode: "open" }).append(root);
      const render = () => {
        failed = false;
        page.handle = viewer.renderSlideToContainer(number, root);
        return !!page.handle && !failed;
      };
      if (!render()) return false;
      const refit = await addFonts(root);
      if (!page.host.isConnected) return false;
      if (refit) {   // text is fitted while drawing, so draw again with the right font
        page.handle.dispose();
        root.replaceChildren();
        if (!render()) return false;
      }
      const slide = page.handle.element;
      slide.style.transformOrigin = "top left";
      page.fit = new ResizeObserver(() => { slide.style.transform = `scale(${page.host.clientWidth / viewer.slideWidth})`; });
      page.fit.observe(page.host);
      root.querySelectorAll("script, iframe, object, embed").forEach(x => x.remove());
      await page.handle.ready;
      await Promise.all([...root.querySelectorAll("img")].map(img => img.decode()));
      return !closed;
    }

    const drop = number => {
      const page = pages.get(number);
      pages.delete(number);
      page.fit?.disconnect();
      page.handle?.dispose();
      page.host.remove();
    };
    function add(frame, number) {
      if (pages.has(number)) return pages.get(number);
      const host = document.createElement("div");
      host.className = "sld-sharp";
      frame.append(host);
      const page = { host };
      pages.set(number, page);
      page.drawn = draw(page, number).catch(() => false);
      return page;
    }
    return {
      // Show one slide of the file (null: keep the drawn preview), then get its neighbours ready.
      async show(frame, number, near) {
        for (const [key, page] of pages) {
          page.host.classList.remove("on");
          if (key !== number && !near.includes(key)) drop(key);
        }
        this.current = number;
        if (number != null && await add(frame, number).drawn && this.current === number) pages.get(number)?.host.classList.add("on");
        for (const key of near) {
          if (closed || this.current !== number) return;
          if (key != null) await add(frame, key).drawn;
        }
      },
      close() {
        closed = true;
        for (const key of [...pages.keys()]) drop(key);
        for (const face of [...fonts.values()].flatMap(font => font.faces)) document.fonts.delete(face);
        viewer?.destroy();
      },
    };
  }

  // source: { file, count, at(slide) } of the exported .pptx; at() is the slide's place in it, or null.
  async function show(ss, index, face, fallback, source) {
    const el = overlay("sld-show", tr("スライドショー"), `
      <div class="sld-frame" tabindex="-1"><div class="sld-face"></div></div>
      <div class="sld-controls">
        <button aria-label="${tr("前のスライド")}" data-prev>${icon.left}</button>
        <span aria-live="polite"></span>
        <button aria-label="${tr("次のスライド")}" data-next>${icon.right}</button>
        <button data-close>${tr("終了")}</button>
      </div>`);
    const frame = el.querySelector(".sld-frame"), still = frame.firstElementChild;
    const sharp = source && sharpSlides(source);
    const prev = el.querySelector("[data-prev]"), next = el.querySelector("[data-next]");
    const go = i => {
      index = Math.min(ss.length - 1, Math.max(0, i));
      still.innerHTML = face(ss[index]);
      sharp?.show(frame, source.at(ss[index]), [index + 1, index - 1].map(n => ss[n] ? source.at(ss[n]) : null));
      const img = still.querySelector(".sld-img");
      if (img) img.onerror = () => { img.outerHTML = fallback(ss[index]); };
      el.querySelector("[aria-live]").textContent = (index + 1) + " / " + ss.length;
      prev.disabled = !index;
      next.disabled = index === ss.length - 1;
    };
    prev.onclick = () => go(index - 1);
    next.onclick = frame.onclick = () => go(index + 1);
    el.onkeydown = e => {
      const target = { ArrowLeft: index - 1, PageUp: index - 1, ArrowRight: index + 1,
        PageDown: index + 1, " ": index + 1, Home: 0, End: ss.length - 1 }[e.key];
      if (typeof target === "number" && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault(); e.stopPropagation(); go(target);
      }
    };
    let timer;
    const reveal = () => {
      el.classList.remove("idle");
      clearTimeout(timer);
      timer = setTimeout(() => el.classList.add("idle"), 2600);
    };
    el.onpointermove = el.onpointerdown = el.onfocusin = reveal;
    el.addEventListener("keydown", reveal);
    el.addEventListener("close", () => { clearTimeout(timer); sharp?.close(); });
    go(index);
    // A sandboxed pack or a window without fullscreen support still fills its viewport.
    if (document.fullscreenEnabled && !document.fullscreenElement) {
      const root = document.documentElement;
      const changed = () => { if (!document.fullscreenElement) el.close(); };
      document.addEventListener("fullscreenchange", changed);
      el.addEventListener("close", () => {
        document.removeEventListener("fullscreenchange", changed);
        if (document.fullscreenElement === root) document.exitFullscreen().catch(() => {});
      });
      // Enter fullscreen first, or the browser puts the editor above the modal.
      await root.requestFullscreen().catch(() => {});
    }
    el.showModal();
    frame.focus();
  }

  // Expose copy and data cells only. Keep formatting, media, identifiers and formulas intact.
  function editor(slide) {
    const labels = { subtitle: "副題", presenter: "発表者", date: "日付", text: "本文", by: "引用元", caption: "画像の説明文",
      contact: "連絡先", head: "見出し", label: "項目名", value: "値", name: "名前", title: "題", note: "注記",
      items: "項目", steps: "手順", rows: "データ行", categories: "分類", values: "値", series: "系列", panels: "図",
      left: "左列", right: "右列", quadrants: "領域", periods: "期間", root: "中心", branches: "枝", unit: "単位" };
    const cells = [];
    function visit(value, path, label) {
      if (Array.isArray(value)) {
        value.forEach((v, i) => visit(v, [...path, i], label + " " + (i + 1)));
      } else if (value && typeof value === "object") {
        for (const [k, v] of Object.entries(value)) {
          if (k === "body") visit(v, [...path, k], label);
          else if (Object.hasOwn(labels, k)) visit(v, [...path, k], [label, tr(labels[k])].filter(Boolean).join(" · "));
        }
      } else if (typeof value === "string" || typeof value === "number") {
        const numeric = typeof value === "number";
        const field = { name: "cell" + cells.length, label, value,
          type: numeric ? "number" : value.length > 36 || value.includes("\n") ? "textarea" : "text", required: numeric, rows: 2 };
        cells.push({ field, path });
      }
    }
    visit(slide.body, [], "");
    const fields = cells.length ? [{ group: tr("スライドの中身"), open: cells.length <= 8, fields: cells.map(c => c.field) }] : [];
    return { fields, apply(target, values) {
      for (const { path, field } of cells) {
        if (values[field.name] === field.value) continue;
        const obj = path.slice(0, -1).reduce((x, k) => x[k], target.body);
        obj[path.at(-1)] = values[field.name];
      }
    } };
  }

  return { overlay, library, show, editor };
})();
