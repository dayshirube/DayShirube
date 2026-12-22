// Tell the server whether this screen is in front, so a chat reply is not announced twice
// (in-app toast + OS notification). tools/notify_presence.py
(() => {
  if (typeof SERVED === "undefined" || !SERVED) return;
  // "used" tells a person at the PC from a screen left open, so replies can go to the phone (tools/phone_waiting.py)
  let touched = Date.now();
  for (const name of ["pointerdown", "pointermove", "keydown", "wheel"]) {
    window.addEventListener(name, () => { touched = Date.now(); }, { passive: true, capture: true });
  }
  const send = (active) => {
    const body = JSON.stringify({ active, used: active && Date.now() - touched < 60000 });
    fetch("/api/notify/presence", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json", "X-Focus": "1" }, body }).catch(() => {});
  };
  const front = () => document.visibilityState === "visible" && document.hasFocus();
  const update = () => send(front());
  window.addEventListener("focus", update);
  window.addEventListener("blur", () => send(false));
  document.addEventListener("visibilitychange", update);
  setInterval(() => { if (front()) send(true); }, 30000);
  update();
})();
