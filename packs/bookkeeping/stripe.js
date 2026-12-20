// Asks the stripe-sales extension (in the app window) for one month's saved totals.
// Resolves null when no extension answers, so the screen simply shows nothing.
window.BKStripe = (() => {
  const cache = new Map();
  function month(m, refresh=false) {
    if (refresh) cache.delete(m);
    if (cache.has(m)) return cache.get(m);
    const p = new Promise((resolve) => {
      const { port1, port2 } = new MessageChannel();
      const done = (v) => { clearTimeout(timer); port1.close(); resolve(v); };
      const timer = setTimeout(() => done(null), 100000);
      port1.onmessage = (e) => done(e.data || null);
      parent.postMessage({ type: "bookkeeping.stripe.month.v1", month: m, refresh }, "*", [port2]);
    }).then((v) => { if (cache.get(m) === p && (!v || v.state !== "ok")) cache.delete(m); return v; });
    cache.set(m, p);
    return p;
  }
  return { month, forget: (m) => cache.delete(m) };
})();
