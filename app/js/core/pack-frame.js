/* Shared by PC and mobile. Identifies the sending frame and gives only enabled packs the broker calls they are allowed. */
"use strict";

// A sandboxed frame can always navigate itself, and CSP cannot stop it. The page that loads next keeps the same
// contentWindow, so without this check it could use the broker with the pack's permissions. The server puts a
// beforeunload notice at the top of every pack page (tools/packs.py FRAME_GUARD); it reaches us before any message
// from the next page. A second load event is the fallback. Pack pages are single documents, so either one stops the frame.
const packFramesLeft = new WeakSet();
// Even a tab or startup script can request a write. Enforce this outside the sandbox.
const packReadMethods = new Set(["ui.style", "store.get", "store.list", "tasks.list", "projects.list"]);
function packFrameStop(frame) {
  if (packFramesLeft.has(frame)) return;
  packFramesLeft.add(frame);
  if (frame.hasAttribute("data-pack-inspect")) return frame.remove();
  const note = document.createElement("div");
  note.className = "pk-frame-stopped";
  note.setAttribute("role", "alert");
  note.textContent = typeof tr === "function"
    ? tr("このパックが画面の外のページへ移ろうとしたので止めました。開き直すと元に戻ります。")
    : "このパックが画面の外のページへ移ろうとしたので止めました。開き直すと元に戻ります。";
  frame.replaceWith(note);
}

/** True while a dialog is open inside a pack on this screen, the chat AI is working in it (js/core/screen-act.js sets both),
 * or a guide lights up places in it (js/core/guide-runner.js).
 * Redrawing would rebuild the frame and lose what was typed there, or what the AI filled in and the person is about to confirm. */
const packFrameHeld = (view) => !!view?.querySelector("iframe[data-pack-frame]:is([data-hold], [data-acting], [data-guiding])");

function listenPackBroker(selector, getPack, broker) {
  addEventListener("load", (event) => {
    const frame = event.target;
    if (!(frame instanceof HTMLIFrameElement) || !frame.matches(selector)) return;
    frame.dataset.packLoads = String((+frame.dataset.packLoads || 0) + 1);
    if (+frame.dataset.packLoads > 1) packFrameStop(frame);
  }, true);
  addEventListener("message", async (event) => {
    const message = event.data;
    if (!message || message.dayshirube !== 1) return;
    const frame = [...document.querySelectorAll(selector)].find(item => item.contentWindow === event.source);
    if (!frame || packFramesLeft.has(frame)) return;
    if (message.left === 1) return packFrameStop(frame);
    if (typeof message.hold === "boolean") return void frame.toggleAttribute("data-hold", message.hold);
    if (typeof message.method !== "string") return;
    const reply = result => event.source.postMessage({ re: message.id, ...result }, "*");
    const pack = getPack(frame.dataset.packFrame);
    if (!pack?.enabled) return reply({ ok: false, error: "入っていないパックです" });
    const inspecting = frame.hasAttribute("data-pack-inspect");
    if (inspecting && (!packReadMethods.has(message.method) || pack.permissions?.includes("network"))) {
      frame.dataset.inspectBlocked = "1";
      return reply({ ok: false, error: "バックグラウンドでは読み取りだけができます" });
    }
    const handler = Object.hasOwn(broker, message.method) ? broker[message.method] : null;
    if (!handler) return reply({ ok: false, error: `使えない窓口です: ${message.method}` });
    const [permission, run] = handler;
    if (permission && !pack.permissions?.includes(permission)) {
      return reply({ ok: false, error: `権限がありません（pack.yaml の permissions に ${permission} が要ります）` });
    }
    if (inspecting) frame.dataset.pending = String(Number(frame.dataset.pending || 0) + 1);
    try { reply({ ok: true, value: await run(message.args, pack.id, frame) }); }
    catch (error) { reply({ ok: false, error: error.message }); }
    finally { if (inspecting) frame.dataset.pending = String(Number(frame.dataset.pending) - 1); }
  });
}

function packFrameStyle() {
  const style = getComputedStyle(document.documentElement);
  const keys = ["--ink", "--ink-2", "--ink-3", "--surface", "--surface-2", "--page", "--accent", "--accent-soft", "--line", "--ring",
    "--good", "--critical", "--critical-soft", "--warning", "--shadow-sm", "--shadow-lg", "--font", "--r-sm", "--r", "--r-lg", "--fs"];
  return Object.fromEntries(keys.map(key => [key, style.getPropertyValue(key).trim()]));
}

// 見た目（明るさ・着せ替え・差し色・文字の大きさ）が変わったら、開いている枠の中のパックへ色を送り直す（pack-ui.js の DSUI.theme が受け取る）
function packFramePushStyle() {
  const frames = document.querySelectorAll("iframe[data-pack-frame]");
  if (!frames.length) return;
  const style = packFrameStyle();
  frames.forEach(frame => frame.contentWindow?.postMessage({ dayshirube: 1, style }, "*"));
}

function packStoreBroker(path = "/api/pack-store") {
  return {
    "store.list": ["records", async (args, id) => {
      const result = await api(path, { id, action: "list", group: args?.group });
      if (!result.records) throw Error("本体の自動更新が終わってから画面を再読み込みしてください。");
      return result.records;
    }],
    "store.get": [null, async (args, id) => (await api(path, { id, action: "get", group: args?.group, key: args?.key })).value],
    "store.set": [null, async (args, id) => (await api(path, {
      ...(id === "bookkeeping" && [undefined, null, "journal", "seal"].includes(args?.group) ? {reviewed: navigator.userActivation?.isActive === true} : {}),
      id, action: "set", group: args?.group, key: args?.key, value: args?.value ?? null, expected: args?.expected,
    })).value],
  };
}
