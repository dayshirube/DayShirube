"use strict";
// A made-up shop with two environments. It answers the same questions as the PC side and is never saved.
const CloudSample = (() => {
  const HOUR = 3600000, MIN = 60000;
  const iso = (t) => new Date(t).toISOString().replace(/\.\d+Z$/, "Z");
  const day = (t) => new Date(t + 9 * HOUR).toISOString().slice(0, 10);
  const wave = (i, k = 1) => 0.6 + 0.4 * Math.sin((i + k) / 3.8) + 0.12 * Math.sin(i * 2.3 + k);
  const APPS = { prod: ["shop-web", "shop-api"], staging: ["shop-stg-api"] };
  const env = (id, label, rg, apps, extra = {}) => ({ id, label, rg, subscription: "00000000-0000-0000-0000-000000000000", apps, job: rg.replace("-rg", "-backup"), job_title: "バックアップ", job_max_hours: 26, slow_ms: 1500, workspace: rg.replace("-rg", "-log"), ...extra });
  const nodes = (web, api) => [
    ...(web ? [] : [{ id: "phone", lane: 0, name: "試験用スマホ", symbol: "phone", role: "公開前の動きを確かめる。", links: ["api"] }]),
    ...(web ? [{ id: "web", lane: 0, name: "ショップ画面", symbol: "screen", role: "商品を表示し、注文を受ける。", links: ["api"], service: "Container Apps", app: web }] : []),
    { id: "api", lane: 1, name: "注文 API", symbol: "api", role: "在庫の確認と注文の受付をする。", links: ["db", "keys", "kv", "monitor"], service: "Container Apps", app: api },
    { id: "job", lane: 1, name: "バックアップ", symbol: "job", role: "毎晩、注文データを控える。", links: ["db", "keys"], service: "Container Apps" },
    { id: "db", lane: 2, name: "注文データベース", symbol: "db", role: "注文と在庫を保存する。", service: "Azure Database for PostgreSQL" },
    { id: "keys", lane: 2, name: "画像ストレージ", symbol: "db", role: "商品の写真と控えを保存する。", service: "Storage" },
    { id: "kv", lane: 2, name: "Key Vault", symbol: "key", role: "決済などの秘密の値を管理する。", service: "Key Vault" },
    { id: "monitor", lane: 2, name: "監視・ログ", symbol: "monitor", role: "ログを集め、異常を知らせる。", service: "Monitor" }];
  const SERVICES = [["Container Apps", 92], ["Azure Database for PostgreSQL", 61], ["Monitor", 18], ["Storage", 9], ["Key Vault", 1.4]];
  function monthOf(ym, through, level = 1) {
    const n = Number(through.slice(8)), daily = [], totals = new Map();
    for (let i = 0; i < n; i++) {
      const row = { date: `${ym}-${String(i + 1).padStart(2, "0")}` };
      for (const [key, scale] of [["prod", 1], ["staging", 0.32], ["shared", 0.06]]) {
        let sum = 0;
        for (const [service, base] of SERVICES) {
          const yen = Math.round(base * scale * level * (0.9 + 0.2 * wave(i, scale * 9)) * 100) / 100;
          sum += yen;
          totals.set(key + "|" + service, (totals.get(key + "|" + service) || 0) + yen);
        }
        row[key] = Math.round(sum * 100) / 100;
      }
      daily.push(row);
    }
    return { through, daily, services: [...totals].map(([k, yen]) => ({ env: k.split("|")[0], service: k.split("|")[1], yen: Math.round(yen * 100) / 100 })) };
  }
  function data() {
    const now = Date.now(), end = day(now - 24 * HOUR), ym = end.slice(0, 7);
    const before = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5) - 1, 0)).toISOString().slice(0, 10);
    const month = monthOf(ym, end), dates = month.daily.map((d) => d.date);
    return { v: 1, updated: day(now), fx: 150, budget_month: 12000,
      envs: [env("prod", "本番", "shop-prod-rg", [{ name: "shop-web", title: "ショップ画面", repo: "example/shop" }, { name: "shop-api", title: "注文 API", repo: "example/shop" }], { insights: "shop-insights", probe_url: "https://shop.example.com/healthz", nodes: nodes("shop-web", "shop-api") }),
        env("staging", "検証", "shop-stg-rg", [{ name: "shop-stg-api", title: "検証 API", repo: "example/shop" }], { nodes: nodes("", "shop-stg-api") }),
        { id: "shared", label: "共通", kind: "shared", rgs: ["shop-common-rg"] }],
      months: { [before.slice(0, 7)]: monthOf(before.slice(0, 7), before, 0.92), [ym]: { ...month,
        ai: { through: end, rows: dates.flatMap((date, i) => [{ date, env: "prod", kind: "paid", op: "support", calls: 18 + i % 7, usd: 0.21 }, { date, env: "staging", kind: "test", op: "search", calls: 5, usd: 0.03 }]) },
        usage: { through: end, now: { orders_day: 320 }, rows: dates.flatMap((date, i) => [{ date, env: "prod", orders: 280 + (i * 37) % 90 }, { date, env: "staging", orders: 12 }]) } } },
      ai_labels: { ops: { support: "問い合わせの返信案", search: "商品の検索" }, kinds: { paid: "本番利用", test: "試験" } },
      usage_metrics: [{ key: "orders", label: "注文", unit: "件" }, { key: "orders", label: "1日の注文", unit: "件", how: "max" }],
      fixed: [{ id: "domain", name: "ドメイン", vendor: "Example Registrar", cycle: "year", amount: 2400, currency: "JPY", status: "active", note: "" }, { id: "mail", name: "メール配信", vendor: "Example Mail", cycle: "month", amount: 9, currency: "USD", status: "active", note: "", verify: true }],
      scenarios: [{ id: "night", title: "検証環境を夜間に止める", delta_yen_month: -780, effect: "使わない時間の稼働を減らす", risk: "朝の最初の応答が遅くなる", status: "idea" }, { id: "replica", title: "注文 API を常時2台にする", delta_yen_month: 2900, effect: "1台が止まっても受け付けられる", risk: "費用が増える", status: "later" }],
      triggers: [{ id: "orders", metric: "orders_day", value: 500, unit: "件/日", title: "注文 API の増強", action: "1日の注文が500件を超えたら2台構成を検討する。", status: "watch" }],
      decisions: [{ id: "db", date: before, title: "DB は最小構成で始める", decision: "最小の構成で始め、負荷を見て上げる。", why: "今の注文数では余裕があるため。", revisit: "CPU が70%を超える日が続いたとき", status: "active" }],
      sources: [{ label: "Azure の実額", note: "Cost Management（税前）" }], alerts: { budget_ratio: 0.8, spike_ratio: 2 } };
  }
  const SHA = "3f2a9c1e7b6d4085a1c2e3f4051627384950a6b7", OLD = "8c7b6a5948372615f4e3d2c1b0a9f8e7d6c5b4a3";
  function inventory(scope, now) {
    const p = scope === "prod" ? "shop" : "shop-stg", rows = [...APPS[scope].map((a) => ["Microsoft.App/containerApps", a]), ["Microsoft.App/jobs", (scope === "prod" ? "shop-prod" : "shop-stg") + "-backup"], ["Microsoft.App/managedEnvironments", p + "-env"], ["Microsoft.DBforPostgreSQL/flexibleServers", p + "-db"], ["Microsoft.Storage/storageAccounts", p.replace("-", "") + "files"], ["Microsoft.KeyVault/vaults", p + "-kv"], ["Microsoft.OperationalInsights/workspaces", p + "-log"], ["Microsoft.Insights/metricAlerts", p + "-5xx"], ["Microsoft.Insights/metricAlerts", p + "-cpu"]];
    return rows.map(([kind, name], i) => ({ name, kind, region: "japaneast", state: "Succeeded", changed: iso(now - (i + 2) * 31 * HOUR) }));
  }
  const bad = (scope, app, i) => scope === "prod" && app === "shop-api" && i >= 15 && i <= 17 ? [9, 31, 14][i - 15] : 0;
  const minute = () => Math.floor(Date.now() / MIN) * MIN;
  function operations(scope) {
    const now = minute(), at = iso(now), s = {}, part = (value, extra = {}) => ({ value, at, ...extra });
    const list = inventory(scope, now), key = (r) => (r.kind + "/" + r.name).toLowerCase();
    s.inventory = part(list, { since: iso(now - 40 * HOUR), changes: [{ name: list[1].name, kind: list[1].kind, action: "変更", at: iso(now - 9.2 * HOUR) }] });
    s.health = part(Object.fromEntries(list.filter((r) => /containerapps|flexibleservers|storageaccounts|vaults/i.test(r.kind)).map((r) => [key(r), "Available"])));
    s.job = part({ name: scope === "prod" ? "shop-prod-backup" : "shop-stg-backup", success: iso(now - 7 * HOUR), recent: [7, 31, 55].map((h) => ({ status: "Succeeded", start: iso(now - h * HOUR - 4 * MIN), end: iso(now - h * HOUR) })) });
    const series = (base, amp, k, spike = 0) => Array.from({ length: 24 }, (_, i) => { const avg = Math.round((base + amp * wave(i, k) + (spike && i >= 15 && i <= 17 ? spike : 0)) * 10) / 10; return { avg, peak: Math.round(avg * 1.25 * 10) / 10, minutes: 60 }; });
    APPS[scope].forEach((app, k) => {
      const hourly = Array.from({ length: 24 }, (_, i) => ({ requests: Math.round((scope === "prod" ? 900 : 60) * wave(i, k + 1)) + 20, errors: bad(scope, app, i) }));
      const perMinute = Array.from({ length: 15 }, (_, i) => Math.round((scope === "prod" ? 15 : 2) * wave(i, k + 2)) + 1);
      const rev = (n) => `${app}--v${n}`, created = iso(now - 9.2 * HOUR);
      s["app:" + app] = part({ state: "Running", latest: rev(42), ready: rev(42), active: [{ name: rev(42), weight: 100, health: "Healthy", running: "Running", created, sha: SHA, digest: null }], previous: [{ name: rev(41), created: iso(now - 80 * HOUR) }] });
      s["requests:" + app] = part({ "2xx": perMinute.reduce((a, b) => a + b, 0) }, { hourly, perMinute });
      s["load:" + app] = part({ ResponseTime: 142 + 60 * k, CpuPercentage: 21 + 8 * k, MemoryPercentage: 47, last: at, responsePeak: { ms: 388 + 210 * k, at: iso(now - 6 * MIN), minutes: 15 }, hourly: { ResponseTime: series(120, 60, k, k ? 1300 : 0), CpuPercentage: series(14, 16, k, k ? 48 : 0), MemoryPercentage: series(40, 9, k) } });
      s["release:" + app] = part({ repo: "example/shop", runs: [{ id: 1042, sha: SHA, state: "success", at: iso(now - 9.1 * HOUR), steps: ["テスト", "イメージを作成", "配備", "応答を確認"].map((name) => ({ name, status: "success" })) }, { id: 1041, sha: OLD, state: "success", at: iso(now - 80 * HOUR) }] });
    });
    s["dep:" + (scope === "prod" ? "shop-db" : "shop-stg-db")] = part({ cpu_percent: { at, value: 24 }, storage_percent: { at, value: 38.4 }, memory_percent: { at, value: 52 }, active_connections: { at, value: 17 }, hourly: { cpu_percent: series(16, 12, 2, scope === "prod" ? 52 : 0), memory_percent: series(44, 8, 1), active_connections: series(11, 9, 3, scope === "prod" ? 41 : 0) } });
    for (const r of list.filter((x) => /metricalerts/i.test(x.kind))) s["alert:" + key(r)] = part({ state: "Healthy", minutes: 5 });
    const app = APPS[scope].at(-1), seen = Object.fromEntries(APPS[scope].map((a) => [a, at]));
    s.probes = part({ covered: seen, truncated: false, events: scope === "prod" ? [{ app, revision: app + "--v42", at: iso(now - 7.4 * HOUR), probe: "readiness", code: "503", level: "action", reason: "repeated" }, { app, revision: app + "--v42", at: iso(now - 7.41 * HOUR), probe: "readiness", code: "503", level: "action", reason: "repeated" }] : [] });
    if (scope === "prod") {
      s.probe = part({ status: 200, revision: "shop-web--v42" });
      const hours = Array.from({ length: 24 }, (_, i) => ({ minutes: 60, percent: i === 16 ? 93.3 : 100 }));
      s.availability = part({ day: { percent: 99.72, minutes: 1440, recovered: 1, pending: false, mttr: 4 }, hours, at, percent: 100 });
      s.monthly = part({ minutes: 24000, percent: 99.94 });
      const d = new Date(now + 9 * HOUR), months = {};
      for (let i = 1; i <= 12; i++) months[new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)).toISOString().slice(0, 7)] = { checked: now / 1000, percent: i === 4 ? 99.81 : 99.95 + (i % 4) / 100, minutes: 43000, final: true };
      s.uptime = part(months);
    }
    return { state: "ready", scope, apps: APPS[scope], sections: s, time: now / 1000 };
  }
  function errors(scope) {
    const end = minute(), start = end - 24 * HOUR, apps = {};
    for (const app of APPS[scope]) {
      const hours = Array.from({ length: 24 }, (_, i) => bad(scope, app, i)), sum = hours.reduce((a, b) => a + b, 0);
      apps[app] = { total: scope === "prod" ? 15840 : 1180, errors: sum, http503: sum, hours, truncated: false,
        events: hours.flatMap((n, i) => n ? [{ at: iso(start + i * HOUR + 22 * MIN), code: "503", count: n, revision: app + "--v42" }] : []).reverse() };
    }
    const prod = scope === "prod";
    return { state: "ready", scope, start: iso(start), end: iso(end), apps,
      samples: prod ? [["timeout", 5012], ["database", 4870]].map(([reason, duration], i) => ({ at: iso(start + 16 * HOUR + i * 7 * MIN), app: "shop-api", status: "503", duration, operation: "create_order", handler: "Orders.create", reason, site: "unknown" })) : [],
      starts: [{ at: iso(end - 9.2 * HOUR), app: APPS[scope].at(-1), ms: 6400 }],
      ingress: prod ? { state: "ready", first: iso(start), last: iso(end), total: 31680, failures: 54, events: [{ at: iso(start + 16 * HOUR), app: "shop-api", code: "503", count: 31, kind: "timeout", revision: "shop-api--v42", maxMs: 5020 }] } : { state: "empty" } };
  }
  function resources({ scope, month, annual }) {
    const now = Date.now(), end = day(now - 24 * HOUR), rg = { prod: "shop-prod-rg", staging: "shop-stg-rg", shared: "shop-common-rg" }[scope];
    if (month > end.slice(0, 7)) return { state: "pending" };
    const last = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).toISOString().slice(0, 10), through = last < end ? last : end, n = Number(through.slice(8));
    const price = { containerapps: 46, flexibleservers: 61, storageaccounts: 9, vaults: 1.4, workspaces: 14, metricalerts: 2 }, amounts = {}, daily = {};
    for (const r of scope === "shared" ? [] : inventory(scope, now)) {
      const base = price[r.kind.split("/").pop().toLowerCase()];
      if (!base) continue;
      const key = (rg + "/" + r.kind + "/" + r.name).toLowerCase();
      daily[key] = Array.from({ length: n }, (_, i) => Math.round(base * (scope === "prod" ? 1 : 0.32) * (0.9 + 0.2 * wave(i, base)) * 100) / 100);
      amounts[key] = daily[key].reduce((a, b) => a + b, 0);
    }
    if (!annual) return { state: "ready", scope, month, through, amounts, daily, unknown: 0 };
    const months = {};
    for (let i = 0; i < 12; i++) months[new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1 - i, 1)).toISOString().slice(0, 7)] = Object.fromEntries(Object.entries(amounts).map(([k, v]) => [k, v * (i ? 30 / n : 1) * (1 - i * 0.03)]));
    return { state: "ready", scope, month, through, months };
  }
  function report(scope) {
    if (scope !== "prod") return undefined;
    return { label: "本番 ／ 注文 API", state: "ready", at: Date.now() - 2 * HOUR, text: DSUI.t("結論\n注文 API の 503 は、DB の応答待ちが長くなった時間に集中しています。\n原因候補\n候補部品：db｜同じ時間に DB の接続数と CPU が上昇｜長い問い合わせと接続数の上限を確認\n候補部品：api｜503 と時間切れが同じ1時間に増加｜注文の受付だけを再試験") };
  }
  function answer(type, args) {
    if (type === "cloud.operations.v1") return operations(args.scope);
    if (type === "cloud.errors.v1") return errors(args.scope);
    if (type === "cloud.resource.costs.v1") return resources(args);
    if (type === "cloud.log-report.v1") return args.text ? { state: "cancel" } : { report: report(args.scope) };
    return { state: "failed" };
  }
  return { data, answer };
})();
