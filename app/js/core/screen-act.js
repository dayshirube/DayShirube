/* Operating a screen for the chat AI: read it as numbered lines, press, type. Needs js/core/guide-runner.js.
 * The same file runs in two places, like the guide:
 *   the app's screen beside the chat … window.screenAct.run(op) (called by app/js/features/chat-screen-act.js)
 *   a pack frame (sandboxed, other origin) … the app posts { dayshirube: 1, act: { id, ...op } }, the frame answers actResult
 * Presses are synthetic (isTrusted false, no user activation): screens that need the person's own press refuse them. */
"use strict";
(() => {
  if (window.screenAct || !window.guideRunner) return;
  const G = window.guideRunner;
  const INFRAME = window.parent !== window && location.pathname.includes("/pack-frame/");
  // A pack's tab component may focus its new selection even on a synthetic click.
  if (INFRAME && location.search === "?inspect=1") document.documentElement.inert = true;
  const MAX_LINES = 260, MAX_CHARS = 9000, MAX_ROWS = 80;
  const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const cut = (s, n = 160) => { s = norm(s); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const visible = (el) => G.shown(el) && (el.checkVisibility ? el.checkVisibility({ visibilityProperty: true }) : true);
  let refs = [];

  const PRESS = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="option"], summary, [data-act], .ds-tab-groups [data-group]';
  const FIELD = "input, select, textarea";
  const TEXT = 'p, li, dt, dd, figcaption, caption, [role="alert"], [role="status"], .ds-h, .sub, small';

  function fieldName(el) {
    const own = el.labels?.[0] || el.closest("label");
    const text = own ? norm([...own.childNodes].filter((n) => n.nodeType === 3 || !n.matches?.(FIELD)).map((n) => n.textContent).join(" ")) : "";
    return cut(text || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.name || el.id || el.type, 60);
  }
  function fieldValue(el) {
    if (el.type === "password") return el.value ? "（入力済み・非表示）" : "";
    if (el.type === "checkbox" || el.type === "radio") return el.checked ? "オン" : "オフ";
    if (el.tagName === "SELECT") return `${cut(el.selectedOptions[0]?.textContent, 60)}（候補: ${[...el.options].slice(0, 12).map((o) => cut(o.textContent, 30)).join(" / ")}）`;
    return cut(el.value, 200);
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
        if (!visible(child)) continue;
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

  /** A short light on the place the AI is about to press or fill, so the person sees what happens. */
  function flash(el) {
    const r = el.getBoundingClientRect(), color = G.accent();
    const ring = document.createElement("div");
    ring.dataset.guideUi = "1";
    ring.setAttribute("aria-hidden", "true");
    Object.assign(ring.style, { position: "fixed", left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px`,
      border: `2px solid ${color}`, borderRadius: "8px", pointerEvents: "none", zIndex: 2147483000, boxShadow: `0 0 0 4px ${color}33` });
    const tag = document.createElement("span");
    tag.textContent = "AI";
    Object.assign(tag.style, { position: "absolute", top: "-10px", right: "-6px", background: color, color: "#fff", font: "600 10px/16px system-ui, sans-serif",
      padding: "0 5px", borderRadius: "8px" });
    ring.append(tag);
    document.body.append(ring);
    setTimeout(() => ring.remove(), 900);
  }
  async function bring(el) {
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight) { el.scrollIntoView({ block: "center" }); await wait(120); }
    flash(el);
    await wait(380);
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
    } else if (el.type === "file" || el.type === "password") {
      throw Error("この欄は本人が入力します");
    } else {
      const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    }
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

  async function runHere(op) {
    try {
      if (op.op === "look") return { screen: outline() };
      if (INFRAME && op.op === "inspect-tab") return selectTab(op.label);
      if (!(await settled())) return { error: "本人の操作の直後なので、押さずに止めました。少し待ってからもう一度試してください" };
      let el = op.target && target(op.target);
      for (let end = Date.now() + 2500; !el && Date.now() < end; await wait(150)) el = target(op.target);
      if (!el) return { error: "その場所が画面に見つかりません。look で番号を確かめてください", screen: outline() };
      const before = outline();
      await bring(el);
      if (op.op === "click") {
        if (el.disabled) return { error: "このボタンは今は押せません", screen: outline() };
        el.click();
      } else if (op.op === "fill") {
        const field = el.matches(FIELD) ? el : el.querySelector(FIELD) || el.labels?.[0]?.control;
        if (!field) return { error: "そこは入力欄ではありません", screen: outline() };
        field.focus({ preventScroll: true });
        setValue(field, op.value ?? "");
      } else return { error: "知らない操作です" };
      await wait(450);
      const after = outline();
      // Nothing changed: the screen may keep this press for the person
      return op.op === "click" && after === before
        ? { error: "押しても画面が変わりませんでした。本人の操作だけを受け付けるボタンかもしれません。本人に押してもらってください", screen: after }
        : { screen: after };
    } catch (error) {
      return { error: error.message || String(error), screen: outline() };
    }
  }

  // ---------- Handing over to a pack frame ----------
  const waiting = new Map(), handled = new Set();
  function viewFrame() {
    const view = document.getElementById("view");
    return view && [...view.querySelectorAll("iframe[data-pack-frame]")].find((f) => f.getClientRects().length) || null;
  }
  async function run(op) {
    const frame = !INFRAME && viewFrame();
    if (!frame) return runHere(op);
    // The pack's broker lives in this window and reads its activation: it must be over here too
    if (op.op !== "look" && !(await settled())) return { error: "本人の操作の直後なので、押さずに止めました。少し待ってからもう一度試してください" };
    return sendToFrame(frame, op);
  }

  function sendToFrame(frame, op, timeout = 12000) {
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
