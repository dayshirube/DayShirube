/* PC・スマホ共通。枠の送信元を特定し、有効なパックにだけ許可された窓口を渡す。 */
"use strict";

function listenPackBroker(selector, getPack, broker) {
  addEventListener("message", async (event) => {
    const message = event.data;
    if (!message || message.dayshirube !== 1 || typeof message.method !== "string") return;
    const frame = [...document.querySelectorAll(selector)].find(item => item.contentWindow === event.source);
    if (!frame) return;
    const reply = result => event.source.postMessage({ re: message.id, ...result }, "*");
    const pack = getPack(frame.dataset.packFrame);
    if (!pack?.enabled) return reply({ ok: false, error: "入っていないパックです" });
    const handler = Object.hasOwn(broker, message.method) ? broker[message.method] : null;
    if (!handler) return reply({ ok: false, error: `使えない窓口です: ${message.method}` });
    const [permission, run] = handler;
    if (permission && !pack.permissions?.includes(permission)) {
      return reply({ ok: false, error: `権限がありません（pack.yaml の permissions に ${permission} が要ります）` });
    }
    try { reply({ ok: true, value: await run(message.args, pack.id, frame) }); }
    catch (error) { reply({ ok: false, error: error.message }); }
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
      id, action: "set", group: args?.group, key: args?.key, value: args?.value ?? null, expected: args?.expected,
    })).value],
  };
}
