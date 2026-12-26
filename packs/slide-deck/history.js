// Earlier versions of a page: kept when a change is stored, listed and brought back after the editor was closed.
// One record per deck in the group "history"; skills/slide-deck/page_history.py writes the same form for the AI's changes.
window.slideHistory = (() => {
  "use strict";
  const { t: tr, esc } = DSUI;
  const GROUP = "history", PER_PAGE = 20, MAX_BYTES = 200 * 1024;
  const SKIPPED = ["id", "comments", "appendixFor"], SPOKEN = ["notes", "question"];   // not contents / contents that are not drawn
  const call = async (action, args) => (await api("/api/pack-store", { id: "slide-deck", action, group: GROUP, ...args })).value;

  const contents = page => Object.fromEntries(Object.entries(page).filter(([k]) => !SKIPPED.includes(k)));
  const ordered = (k, v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1)) : v;
  const blank = (k, v) => v == null || v === "" || (k === "canvas" && !v.added?.length && !Object.keys(v.edits || {}).length);
  // The same text for pages that look and read the same (refs only say where the numbers come from).
  const key = page => JSON.stringify(Object.fromEntries(Object.entries(contents(page)).filter(([k, v]) => k !== "refs" && !blank(k, v))), ordered);
  const same = (a, b, field) => key({ [field]: a[field] }) === key({ [field]: b[field] });

  const load = deck => call("get", { key: deck }).catch(() => null);

  function trim(record) {
    const pages = record.pages, size = () => new Blob([JSON.stringify(record, null, 1)]).size;
    for (const id of Object.keys(pages)) pages[id] = pages[id].slice(-PER_PAGE);
    while (Object.keys(pages).length && size() > MAX_BYTES) {
      const oldest = Object.keys(pages).reduce((a, b) => (pages[b][0]?.at || "") < (pages[a][0]?.at || "") ? b : a);
      pages[oldest].shift();
      if (!pages[oldest].length) delete pages[oldest];
    }
    return record;
  }

  // Add the page as it was. One at a time, and once more from the start when the AI wrote meanwhile.
  let last = Promise.resolve();
  const keep = (...args) => { const run = last.then(() => add(...args)); last = run.catch(() => {}); return run; };
  async function add(deck, page, by, picture) {
    const entry = { at: new Date().toISOString(), by, ...(picture && { picture }), page: contents(page) };
    for (let attempt = 0; ; attempt++) {
      const base = await call("get", { key: deck });
      const next = { v: 1, pages: structuredClone(base?.pages || {}) }, versions = next.pages[page.id] ||= [];
      if (versions.length && key(versions.at(-1).page) === key(page)) return base;
      versions.push(entry);
      trim(next);
      try { await call("set", { key: deck, value: next, expected: base }); return next; }
      catch (err) { if (attempt === 2) throw err; }
    }
  }

  // Newest first, each content once, without those that equal the page as it is now.
  function versions(record, page) {
    const seen = new Set([key(page)]);
    return (record?.pages?.[page.id] || []).slice().reverse().filter(v => v.page && !seen.has(key(v.page)) && seen.add(key(v.page)));
  }

  // Write the contents of a version into the page. Returns whether the slide itself changed.
  function apply(page, version) {
    let drawn = false;
    for (const k of new Set([...Object.keys(contents(page)), ...Object.keys(version)])) {
      if (SKIPPED.includes(k)) continue;
      if (!same(page, version, k) && !SPOKEN.includes(k)) drawn = true;
      if (Object.hasOwn(version, k)) page[k] = structuredClone(version[k]); else delete page[k];
    }
    return drawn;
  }

  const PARTS = [["見出し", ["message", "title"]], ["中身", ["kind", "body", "takeaway", "source", "note", "credit"]], ["配置・書式", ["canvas"]], ["話す内容", ["notes"]]];
  const BY = { ai: "AI が直す前", edit: "編集する前", restore: "戻す前" };
  function open(list, page, face, fallback, choose) {
    const title = tr("編集前に戻す"), names = new Intl.ListFormat(DSUI.locale(), { type: "conjunction" });
    const el = slideWorkbench.overlay("sld-library sld-history", title, `
      <div class="ds-bar"><strong>${title}</strong><span class="ds-spacer"></span>
        ${DSUI.closeButton({ data: { close: "" } })}</div>
      <small class="ds-muted">${tr("戻したあとも、いまの内容はここから選べます。")}</small>
      <div class="sld-shelf">${list.map((v, i) => {
        const at = new Date(v.at), parts = PARTS.filter(([, fields]) => fields.some(k => !same(page, v.page, k))).map(([label]) => tr(label));
        return `<article class="sld-version"><span class="sld-frame">${face(v)}</span>
          <b>${esc(DSUI.date.mdw(at))} ${esc(at.toTimeString().slice(0, 5))} · ${tr(BY[v.by] || BY.edit)}</b>
          ${parts.length ? `<small class="ds-muted">${esc(tr("いまと違う所: {0}", { 0: names.format(parts) }))}</small>` : ""}
          ${!same(page, v.page, "notes") ? `<span class="sld-purpose">${tr("話す内容")}: ${esc(v.page.notes || tr("（原稿なし）"))}</span>` : ""}
          <button type="button" class="ds-btn sm" data-version="${i}">${tr("この内容に戻す")}</button></article>`;
      }).join("")}</div>`);
    el.querySelectorAll(".sld-version").forEach((card, i) => {
      const img = card.querySelector(".sld-img");
      if (img) img.onerror = () => { img.outerHTML = fallback(list[i]); };
      card.querySelector("[data-version]").onclick = () => { el.close(); choose(list[i]); };
    });
    el.showModal();
    el.querySelector("[data-version]").focus();
  }

  return { load, keep, versions, apply, open };
})();
