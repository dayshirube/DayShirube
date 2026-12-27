/* Operating a screen for the chat AI: read it as numbered lines, press, type, and show the person what was typed
 * before their own press. Needs js/core/guide-runner.js and js/core/act-show.js.
 * The same file runs in two places, like the guide:
 *   the app's screen beside the chat … window.screenAct.run(op) (called by app/js/features/chat-screen-act.js)
 *   a pack frame (sandboxed, other origin) … the app posts { dayshirube: 1, act: { id, ...op } }, the frame answers actResult
 * Presses are synthetic (isTrusted false, no user activation): screens that need the person's own press refuse them. */
"use strict";
(() => {
  if (window.screenAct || !window.guideRunner || !window.actShow) return;
  const G = window.guideRunner, SHOW = window.actShow;
  const INFRAME = window.parent !== window && location.pathname.includes("/pack-frame/");
  // A pack's tab component may focus its new selection even on a synthetic click.
  if (INFRAME && location.search === "?inspect=1") document.documentElement.inert = true;
  const MAX_LINES = 260, MAX_CHARS = 9000, MAX_ROWS = 80;
  const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const cut = (s, n = 160) => { s = norm(s); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // Offscreen drawers retain their layout boxes while closed.
  const visible = (el) => G.shown(el) && !el.closest('[role="dialog"][aria-hidden="true"], [aria-modal="true"][aria-hidden="true"]')
    && (el.checkVisibility ? el.checkVisibility({ visibilityProperty: true }) : true);
  let refs = [];
  const filled = new Map();   // field -> { name, from }: its value before the AI first typed there

  const PRESS = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="option"], summary, [data-act], .ds-tab-groups [data-group]';
  const FIELD = "input, select, textarea";
  const TEXT = 'p, li, dt, dd, figcaption, caption, [role="alert"], [role="status"], .ds-h, .sub, small';

  // A pack's dialog hides the select and shows its own button (dialogPicks in pack-ui.js): the select holds the value
  const pickOf = (el) => (el.matches(".ds-pick-btn") && el.closest(".ds-field")?.querySelector("select[hidden]")) || null;
  const faceOf = (field) => (field.hidden && field.closest(".ds-field")?.querySelector(".ds-pick-btn")) || field;
  function fieldOf(el) {
    if (el.matches(FIELD)) return el;
    const inner = pickOf(el) || el.querySelector(FIELD) || (el.tagName === "LABEL" && el.control);
    return inner && (inner.matches(FIELD) ? inner : pickOf(inner)) || null;
  }
  function fieldName(el) {
    const own = el.labels?.[0] || el.closest("label") || el.closest(".ds-field")?.querySelector("label");
    const text = own ? norm([...own.childNodes].filter((n) => n.nodeType === 3 || !n.matches?.(FIELD)).map((n) => n.textContent).join(" ")) : "";
    return cut(text || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.name || el.id || el.type, 60);
  }
  const secret = (el) => el.type === "password" || el.hasAttribute("data-private");   // a token stays hidden also while the person shows it
  function fieldValue(el) {
    if (secret(el)) return el.value ? "（入力済み・非表示）" : "";
    if (el.type === "checkbox" || el.type === "radio") return el.checked ? "オン" : "オフ";
    if (el.tagName === "SELECT") return `${cut(el.selectedOptions[0]?.textContent, 60)}（候補: ${[...el.options].slice(0, 12).map((o) => cut(o.textContent, 30)).join(" / ")}）`;
    return cut(el.value, 200);
  }
  /** The value alone, as the person reads it. */
  function valueText(el) {
    if (secret(el)) return "";
    if (el.tagName === "SELECT") return norm(el.selectedOptions[0]?.textContent);
    return el.type === "checkbox" || el.type === "radio" ? fieldValue(el) : norm(el.value);
  }
  const on = (el) => el.getAttribute("aria-selected") === "true" || el.getAttribute("aria-pressed") === "true" || el.getAttribute("aria-current") || el.classList.contains("on");

  /** The visible screen (or the open dialog) as numbered lines. Numbers stay valid until the next read. */
  function outline() {
    refs = [];
    const lines = [], dialogs = [...document.querySelectorAll('.ds-modal [role="dialog"], [aria-modal="true"], dialog[open]')].filter(visible);
    const root = dialogs.at(-1) || document.body;
    if (dialogs.length) lines.push("（ダイアログが開いています。中だけを示します）");
    let rows = 0, chars = 0;
    const add = (line) => { if (lines.length < MAX_LINES && chars < MAX_CHARS) { lines.push(line); chars += line.length + 1; } };
    const ref = (el) => { refs.push(el); return refs.length; };
    const walk = (el) => {
      for (const child of el.children) {
        if (child.closest("[data-guide-ui]") || ["SCRIPT", "STYLE", "TEMPLATE", "SVG", "svg"].includes(child.tagName)) continue;
        if (!visible(child)) {
          // Boxless layout wrappers can still contain visible controls.
          if (child.childElementCount && getComputedStyle(child).display === "contents") walk(child);
          continue;
        }
        if (/^H[1-4]$/.test(child.tagName) || child.getAttribute("role") === "heading") { add(`## ${cut(child.textContent, 120)}`); continue; }
        if (child.tagName === "TR") {
          if (++rows > MAX_ROWS) { if (rows === MAX_ROWS + 1) add("（行が多いので、ここまで）"); continue; }
          const cells = [...child.children].map((c) => cut(c.textContent, 60)).filter(Boolean).join(" | ");
          if (!cells) continue;
          const pressable = child.matches("[data-act], [onclick], [tabindex]") || getComputedStyle(child).cursor === "pointer";
          add(pressable ? `[${ref(child)}] 行: ${cells}` : `行: ${cells}`);
          for (const inner of child.querySelectorAll(`${PRESS}, ${FIELD}`)) if (visible(inner)) add(inner.matches(FIELD) ? `  [${ref(inner)}] 欄 ${fieldName(inner)}: ${fieldValue(inner)}` : `  [${ref(inner)}] ボタン ${cut(inner.textContent || inner.getAttribute("aria-label"), 50)}`);
          continue;
        }
        if (child.matches(FIELD)) { if (child.type !== "hidden") add(`[${ref(child)}] 欄 ${fieldName(child)}: ${fieldValue(child)}`); continue; }
        const picked = pickOf(child);
        if (picked) { add(`[${ref(child)}] 欄 ${fieldName(picked)}: ${fieldValue(picked)}`); continue; }
        if (child.matches(PRESS)) {
          const name = cut(child.textContent || child.getAttribute("aria-label") || child.title, 80);
          if (name) add(`[${ref(child)}] ${child.matches('[role="tab"], .ds-tab-groups [data-group]') ? "タブ" : "ボタン"} ${name}${on(child) ? "（選択中）" : ""}${child.disabled ? "（押せない）" : ""}`);
          continue;
        }
        if (child.matches(TEXT) && !child.querySelector(`${PRESS}, ${FIELD}, table`)) { const t = cut(child.textContent, 200); if (t) add(t); continue; }
        if (!child.children.length) { const t = cut(child.textContent, 200); if (t) add(t); continue; }
        walk(child);
      }
    };
    walk(root);
    return lines.join("\n");
  }

  function target(t) {
    if (t && Number.isInteger(t.ref)) {
      const el = refs[t.ref - 1];
      return el && G.shown(el) ? el : null;
    }
    return G.find(t);
  }

  async function bring(el) {
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight) { el.scrollIntoView({ block: "center" }); await wait(120); }
    await SHOW.point(el);
  }

  function write(el, value) {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
  }
  function setValue(el, value) {
    if (el.tagName === "SELECT") {
      const want = norm(value), option = [...el.options].find((o) => o.value === value || norm(o.textContent) === want) || [...el.options].find((o) => norm(o.textContent).includes(want));
      if (!option) throw Error(`「${cut(value, 40)}」は選べません`);
      el.value = option.value;
    } else if (el.type === "checkbox" || el.type === "radio") {
      const want = /^(true|on|1|オン|はい|yes)$/i.test(norm(value));
      if (el.checked !== want) el.click();
      return;
    } else if (el.type === "file" || secret(el)) {
      throw Error("この欄は本人が入力します");
    } else write(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  /** Right after the person presses something, the browser counts the next press as theirs for a few seconds
   * (transient user activation). Screens that keep a press for the person check exactly that, so wait it out. */
  async function settled() {
    for (let end = Date.now() + 6500; navigator.userActivation?.isActive && Date.now() < end;) await wait(200);
    return !navigator.userActivation?.isActive;
  }

  // Inspection accepts labels only. Ignore counters and secondary status text.
  function selectTab(label) {
    const selector = '[role="tab"], .ds-tab-groups button[data-group], nav.bk-ret-steps > button[data-act="ret-step"]';
    const matches = [...document.querySelectorAll(selector)].filter(el => {
      if (!visible(el) || el.disabled || el.closest("a, form")) return false;
      const copy = el.cloneNode(true);
      copy.querySelectorAll("small, .bk-memo, svg").forEach(n => n.remove());
      return norm(copy.textContent) === norm(label);
    });
    if (matches.length !== 1) return { error: `「${label}」に一致するタブを1つに絞れませんでした`, screen: outline() };
    const tab = matches[0];
    if (!on(tab)) tab.click();
    return {};
  }

  /** Lights what the AI typed, then stops at the button for the person. Only values read from the screen are listed. */
  function review(op) {
    const button = target(op.target);
    if (!button?.matches(PRESS)) return { error: "本人に押してもらうボタンが見つかりません。look で番号を確かめてください", screen: outline() };
    if (button.disabled) return { error: "このボタンは今は押せません", screen: outline() };
    const box = button.closest('dialog, [role="dialog"], form') || document.body;
    const changes = [...filled].filter(([el, was]) => el.isConnected && box.contains(el) && G.shown(faceOf(el)) && valueText(el) !== was.from)
      .map(([el, was]) => ({ face: faceOf(el), name: was.name, from: was.from, now: () => valueText(el) }));
    if (!changes.length) return { error: "この画面に、fill で変えた欄がありません", screen: outline() };
    SHOW.review(button, changes, cut(op.say, 200), op.labels && typeof op.labels === "object" ? op.labels : {});
    const list = changes.map((c) => `- ${c.name}: ${cut(c.from) || "（空）"} → ${cut(c.now()) || "（空）"}`).join("\n");
    return { screen: `変えた欄を本人に見せています。［${cut(button.textContent, 40)}］は本人が押します（まだ押されていません）。\n${list}` };
  }

  async function runHere(op) {
    try {
      if (op.op === "look") return { screen: outline() };
      if (op.op === "review") return review(op);
      if (INFRAME && op.op === "inspect-tab") return selectTab(op.label);
      if (!(await settled())) return { error: "本人の操作の直後なので、押さずに止めました。少し待ってからもう一度試してください" };
      let el = op.target && target(op.target);
      for (let end = Date.now() + 2500; !el && Date.now() < end; await wait(150)) el = target(op.target);
      if (!el) return { error: "その場所が画面に見つかりません。look で番号を確かめてください", screen: outline() };
      if (G.touring()) G.stop();   // the values are about to change: what was shown is out of date
      const before = outline();
      const field = op.op === "fill" ? fieldOf(el) : null;
      await bring(field ? faceOf(field) : el);
      if (op.op === "click") {
        if (el.disabled) return { error: "このボタンは今は押せません", screen: outline() };
        window.screenAuthor?.ai(op.job);   // not loaded in a pack frame, which cannot save tasks
        el.click();
      } else if (op.op === "fill") {
        if (!field) return { error: "そこは入力欄ではありません", screen: outline() };
        if (field.disabled || field.readOnly) return { error: "この欄は今は変えられません", screen: outline() };
        for (const old of filled.keys()) if (!old.isConnected) filled.delete(old);
        const from = valueText(field), value = String(op.value ?? "");
        // No focus: the person may be typing in the chat, and Enter in this field could save the form
        window.screenAuthor?.ai(op.job);
        await SHOW.type(field, value, (part) => write(field, part));
        window.screenAuthor?.ai(op.job);
        setValue(field, value);
        if (!filled.has(field)) filled.set(field, { name: fieldName(field).replace(/\s*\*$/, ""), from });
      } else return { error: "知らない操作です" };
      await wait(450);
      let after = outline();
      // A press that saves first shows its result only after the answer, which takes longer on a busy PC
      for (let end = Date.now() + 4000; op.op === "click" && after === before && Date.now() < end;) { await wait(150); after = outline(); }
      // Nothing changed: the screen may keep this press for the person
      return op.op === "click" && after === before
        ? { error: "押しても画面が変わりませんでした。本人の操作だけを受け付けるボタンかもしれません。本人に押してもらってください", screen: after }
        : { screen: after };
    } catch (error) {
      return { error: error.message || String(error), screen: outline() };
    }
  }

  // ---------- Handing over to a pack frame ----------
  const waiting = new Map(), handled = new Set(), kept = new WeakMap(), ACTING_MS = 15000;
  function viewFrame() {
    const view = document.getElementById("view");
    return view && [...view.querySelectorAll("iframe[data-pack-frame]")].find((f) => f.getClientRects().length) || null;
  }
  async function run(op) {
    const frame = !INFRAME && viewFrame();
    if (!frame) return runHere(op);
    // The pack's broker lives in this window and reads its activation: it must be over here too
    if (!["look", "review"].includes(op.op) && !(await settled())) return { error: "本人の操作の直後なので、押さずに止めました。少し待ってからもう一度試してください" };
    const { job, ...own } = op;   // the pack has no use for the conversation
    return sendToFrame(frame, own);
  }

  /** Keeps the pack's frame while the AI works in it, from one operation to the next. New data that came meanwhile is drawn after. */
  function keep(frame) {
    frame.setAttribute("data-acting", "");
    clearTimeout(kept.get(frame));
    kept.set(frame, setTimeout(() => {
      frame.removeAttribute("data-acting");
      const view = frame.isConnected && frame.closest("#view");
      if (!view || !view.dataset.packStale || frame.hasAttribute("data-hold")) return;
      delete view.dataset.packStale;
      render(false);
    }, ACTING_MS));
  }

  function sendToFrame(frame, op, timeout = 12000) {
    if (!frame.hasAttribute("data-pack-inspect")) keep(frame);
    const id = Math.random().toString(36).slice(2);
    return new Promise((resolve) => {
      // The pack may still be loading: ask again until it answers (it runs each id once)
      const send = () => frame.contentWindow?.postMessage({ dayshirube: 1, act: { ...op, id } }, "*");
      const again = setInterval(send, 400);
      const timer = setTimeout(() => { clearInterval(again); waiting.delete(id); resolve({ error: "パックの画面が応答しません（読み込み中か、古い版のパックです）" }); }, timeout);
      waiting.set(id, { frame, resolve: (value) => { clearInterval(again); clearTimeout(timer); resolve(value); } });
      send();
    });
  }

  if (INFRAME) {
    // The app keeps this frame while a dialog is open in it (packFrameHeld in js/core/pack-frame.js)
    let held = false;
    const report = () => {
      const now = !!document.querySelector(".ds-modal, dialog[open]");
      if (now !== held) parent.postMessage({ dayshirube: 1, hold: held = now }, "*");
    };
    new MutationObserver(report).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["open"] });
    addEventListener("message", async (e) => {
      if (e.source !== parent || e.data?.dayshirube !== 1 || !e.data.act || typeof e.data.act !== "object") return;
      const { id, ...op } = e.data.act;
      if (handled.has(id)) return;
      // The broker can be idle between reads while DSUI.loading still occupies the view.
      // Leave the id unclaimed: sendToFrame retries it until the existing inspection deadline.
      // Fading .skel-ghost nodes are already done.
      if (location.search === "?inspect=1" && (op.op === "look" || op.op === "inspect-tab") &&
          [...document.querySelectorAll(".skel[data-skel], .loading-screen, .ds-loading")].some(visible)) return;
      handled.add(id);
      const result = await runHere(op);
      parent.postMessage({ dayshirube: 1, actResult: { id, error: result.error ? String(result.error) : undefined, screen: String(result.screen || "") } }, "*");
    });
  } else {
    addEventListener("message", (e) => {
      const r = e.data?.dayshirube === 1 && e.data.actResult;
      const w = r && waiting.get(r.id);
      if (!w || w.frame.contentWindow !== e.source) return;
      waiting.delete(r.id);
      w.resolve({ error: r.error ? String(r.error).slice(0, 500) : undefined, screen: String(r.screen || "").slice(0, 12000) });
    });
  }

  async function inspect(frame, tabs) {
    if (!frame.hasAttribute("data-pack-inspect")) throw Error("Expected an inspection frame");
    const deadline = Date.now() + 18000;
    for (const label of [...tabs, null]) {
      // Wait through chains of asynchronous store reads, including those started on a tab change.
      do {
        await wait(200);
        if (!frame.isConnected || Date.now() >= deadline) return { error: "画面を読み込めませんでした" };
        if (frame.dataset.inspectBlocked) return { error: "読み取り以外の操作を求めたため、このパックを停止しました" };
      } while (!frame.dataset.inspectLoaded || Number(frame.dataset.pending));
      const result = await sendToFrame(frame, label ? { op: "inspect-tab", label } : { op: "look" }, deadline - Date.now());
      if (result.error || !label) return result;
    }
  }

  window.screenAct = Object.freeze({ run, outline, inspect });
})();
