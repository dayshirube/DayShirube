// Tell the server whether this screen is in front, so a chat reply is not announced twice
// (in-app toast + OS notification). tools/notify_presence.py
(() => {
  if (typeof SERVED === "undefined" || !SERVED) return;
  const send = (active) => {
    const body = JSON.stringify({ active });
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
