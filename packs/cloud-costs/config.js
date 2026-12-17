"use strict";
// Everything specific to one person's cloud lives in data/pack-store/cloud-costs.json ("envs").
// The screens read it only through this module.
const CloudConfig = (() => {
  const ID = /^[a-z][a-z0-9-]{0,23}$/;
  const NODE = /^[a-z]{1,16}$/;
  const KINDS = { keys: "storageaccounts", bak: "storageaccounts", db: "flexibleservers", kv: "vaults", job: "jobs" };
  const SYMBOLS = ["screen", "phone", "api", "job", "db", "key", "ai", "monitor"];
  const IMPACT = {
    screen: "この画面を使う操作を確認します。", phone: "この端末からの操作やログインを確認します。",
    api: "この処理を呼び出す画面や機能に影響する可能性があります。",
    job: "定期処理の遅れや欠落を確認します。通常の応答とは別の処理です。",
    db: "データの読み書きに影響する可能性があります。既存データの消失は未確認です。",
    key: "新規ログインや鍵の取得を伴う処理を確認します。取得済みの情報を使う処理は継続できる場合があります。",
    ai: "AI の回答を使う操作に限った候補です。",
    monitor: "検知や通知が遅れる可能性があります。監視先の機能停止は推定に含めません。"
  };
  let data = null, envs = [];
  function set(value) {
    data = value;
    envs = (Array.isArray(value?.envs) ? value.envs : []).filter((e, i, all) =>
      ID.test(e?.id || "") && all.findIndex((x) => x?.id === e.id) === i);
  }
  const shared = (e) => e.kind === "shared" || e.id === "shared";
  const env = (id) => envs.find((e) => e.id === id) || null;
  const scopes = () => envs.filter((e) => !shared(e)).map((e) => e.id);
  const label = (id) => env(id)?.label || (id === "shared" ? "共通" : id || "");
  // Cost columns: every environment, then one shared column for the other resource groups.
  const costKeys = () => [...scopes(), "shared"].map((key, i, all) => ({
    key, label: key === "shared" ? label(envs.find(shared)?.id || "shared") : label(key),
    cls: key === "shared" ? "env-shared" : "env-" + Math.min(i, 4)
  }));
  const appOf = (name) => envs.flatMap((e) => e.apps || []).find((a) => a?.name === name) || null;
  const title = (name) => appOf(name)?.title || name || "アプリ";
  const group = (id) => String(env(id)?.rg || "").toLowerCase();
  const groups = () => scopes().map(group).filter(Boolean);
  const focus = (nodes) => (nodes.find((n) => n.app && n.lane === 1) || nodes.find((n) => n.app) || nodes[0])?.id;

  function declared(e, hasDb) {
    const list = (Array.isArray(e.nodes) ? e.nodes : []).filter((n) => NODE.test(n?.id || "") && n.name).map((n) => ({
      id: n.id, lane: [0, 1, 2].includes(n.lane) ? n.lane : 1, name: n.name,
      symbol: SYMBOLS.includes(n.symbol) ? n.symbol : "api", role: n.role || "", impact: n.impact || "",
      links: Array.isArray(n.links) ? n.links : [], service: n.service || "", app: n.app || "",
      kind: n.kind || KINDS[n.id] || "", match: n.match || "", skip: n.skip || ""
    }));
    if (list.length && hasDb && !list.some((n) => n.kind === "flexibleservers"))
      list.push({ id: "db", lane: 2, name: "データベース", symbol: "db", role: "環境内で観測した DB。接続先のアプリは未確認です。",
        impact: "", links: [], service: "Azure Database for PostgreSQL", app: "", kind: "flexibleservers", match: "", skip: "" });
    return list;
  }
  // Resource kinds from the latest reading, so the map works before anyone saves an inventory.
  const seen = new Map();
  const observe = (scope, rows) => { if (Array.isArray(rows)) seen.set(scope, rows.map((r) => String(r?.kind || "").toLowerCase())); };
  // Until someone describes the connections, show the parts we know and draw no unverified lines between them.
  function inferred(e, hasDb) {
    const out = [], add = (id, lane, name, symbol, role, rest = {}) =>
      out.push({ id, lane, name, symbol, role, impact: "", links: [], service: "", app: "", kind: KINDS[id] || "", match: "", skip: "", ...rest });
    const letters = "abcdefghijklmnopqrstuvwxyz";
    const apps = (e.apps || []).filter((a) => a?.name);
    add("user", 0, "利用者", "screen", "アプリを使う人。", { links: apps.map((_, i) => "app" + letters[i]).slice(0, 26) });
    apps.slice(0, 26).forEach((a, i) => add("app" + letters[i], 1, a.title || a.name, "api", a.role || "配信中のアプリ。", { app: a.name, service: "Container Apps" }));
    if (e.job) add("job", 1, e.job_title || "定期ジョブ", "job", "決まった時刻に動く処理。", { service: "Container Apps" });
    const prefix = group(e.id) + "/";
    const items = (data?.inventory?.current?.items || []).filter((x) => typeof x === "string" && x.toLowerCase().startsWith(prefix)).map((x) => x.toLowerCase());
    const has = (kind) => items.some((x) => x.includes("/" + kind + "/")) || (seen.get(e.id) || []).some((x) => x.endsWith("/" + kind));
    if (hasDb || has("flexibleservers")) add("db", 2, "データベース", "db", "データを保存する。", { service: "Azure Database for PostgreSQL" });
    if (has("storageaccounts")) add("keys", 2, "ストレージ", "db", "ファイルなどを保存する。", { service: "Storage" });
    if (has("vaults")) add("kv", 2, "Key Vault", "key", "秘密の値を管理する。", { service: "Key Vault" });
    add("monitor", 2, "監視・ログ", "monitor", "ログを集め、監視ルールで異常を検知する。", { service: "Monitor" });
    return out;
  }
  function layout(scope, hasDb = false) {
    const e = env(scope);
    if (!e) return [];
    const list = declared(e, hasDb), nodes = list.length ? list : inferred(e, hasDb), ids = new Set(nodes.map((n) => n.id));
    for (const n of nodes) n.links = n.links.filter((id) => ids.has(id) && id !== n.id);
    return nodes;
  }
  const described = (scope) => !!env(scope)?.nodes?.length;
  const impact = (node) => node?.impact || IMPACT[node?.symbol] || "";
  return { set, observe, env, envs: () => envs, scopes, label, costKeys, title, appOf, group, groups, layout, described, impact, focus, ID };
})();

// One door to the PC side (host.js). The sample answers the same questions locally.
const CloudLink = (() => {
  let local = null;
  function request(type, args = {}, timeout = 65000) {
    if (local) return Promise.resolve(local(type, args)).then((r) => r || { state: "failed" });
    return new Promise((resolve) => {
      const { port1, port2 } = new MessageChannel();
      const end = (r) => { clearTimeout(timer); port1.close(); resolve(r || { state: "failed" }); };
      const timer = setTimeout(() => end(null), timeout);
      port1.onmessage = (event) => end(event.data);
      parent.postMessage({ type, ...args }, "*", [port2]);
    });
  }
  return { request, sample: (answer) => { local = answer; }, isSample: () => !!local };
})();
