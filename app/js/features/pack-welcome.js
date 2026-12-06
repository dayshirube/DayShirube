/* DayShirube — パックを入れた直後に、AI がそのパックの使い始めを手伝う
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * 画面を持つパックは入れると読み直すので、どのパックかを sessionStorage に残し、読み直した後に始める。 */
"use strict";

const PACK_WELCOME_KEY = "pack-welcome";
const packWelcomeStarting = new Set();

// 入れたパックの画面と、振られたキー（applyNav の後に読む）
function packWelcomeScreens(p) {
  const keyOf = Object.fromEntries(NAV_KEY_LIST.map(([k, r]) => [r, k]));
  const routes = [...(p.routes || []), ...(p.screens || []).map((s) => s.route)];
  return [...new Set(routes)].map((r) => ({ route: r, title: $(`#nav a[data-route="${r}"] span`)?.textContent || r, key: keyOf[r] || "" }))
    .filter((s) => $(`#nav a[data-route="${s.route}"]`));
}

async function packWelcome(id, manual = false) {
  const p = (D.packs || []).find((x) => x.id === id && x.enabled); if (!p) return;
  const screens = packWelcomeScreens(p);
  const keys = screens.filter((s) => s.key).map((s) => `「${s.title}」は ${s.key.toUpperCase()} キー`);
  if (!manual && keys.length) toast(tr("{0} を入れました。{1}で開けます", { 0: p.name, 1: keys.join("・") }));
  if (!SERVED || (!manual && D.profile?.preferences?.pack_welcome === false)) return;
  if (!p.welcome) { // 更新前のサーバーが実行中の会話を待っている間
    toast(tr("サーバーの更新後、マイパックから初回案内を始められます"), "warn");
    return;
  }
  if (packWelcomeStarting.has(id) || p.welcome.session || p.welcome.state === "ready") return;
  const text = [
    `「${p.name}」パックを入れました。使い始めを手伝ってください。`,
    p.skills?.length ? `パックのスキル（${p.skills.join("・")}）とルールを読んでから進めてください。` : "",
    screens.length ? `画面: ${screens.map((s) => `サイドバーの「${s.title}」${s.key ? `（${s.key.toUpperCase()} キー）` : ""}`).join("・")}` : "",
    "1. このパックでできることを3行で紹介する",
    "2. 使い始めに要る準備（初期データ・設定）があれば、私に聞きながら一緒に整える。要らなければ、最初の1回の使い方を例で見せる",
  ].filter(Boolean).join("\n");
  const welcome = {id, installation: p.welcome.installation};
  packWelcomeStarting.add(id);
  try {
    const result = await chatOpenNew({proj: "", welcome}, text, tr("パックの使い始め: {0}", {0: p.name}).slice(0, 60));
    if (!result?.job) throw Error(result?.error || tr("案内を開始できませんでした"));
  } catch (err) {
    toast(tr("「{0}」の初回案内を保留しました。{1}", {0: p.name, 1: err.message}), "warn",
      {label: tr("マイパック"), run: () => { location.hash = PACK_MANAGE_URL; }});
  } finally {
    packWelcomeStarting.delete(id);
  }
}

function packWelcomeOpened(marker, sid) {
  const info = D.packs?.find(p => p.id === marker.id)?.welcome;
  if (info && info.installation === marker.installation) {
    info.session = sid;
    if (info.state !== "ready") info.state = "started";
    packWelcomeBadge();
  }
}

const PACK_WELCOME_STATES = {unknown: "準備状況が未確認", pending: "初回案内待ち", started: "案内の会話あり", ready: "準備済み"};
const PACK_WELCOME_NOTICE_STATES = ["pending", "started"];

function packWelcomeOutstanding(packs) {
  if (!SERVED || D.profile?.preferences?.pack_welcome === false) return [];
  // 旧版で既定で有効だったパックは、案内の記録がなければ通知しない。
  return packs.filter(p => p.enabled && PACK_WELCOME_NOTICE_STATES.includes(p.welcome?.state));
}

function packWelcomeBadge() {
  const link = $('#nav a[data-route="packs"]');
  if (!link) return;
  const n = packWelcomeOutstanding(D.packs || []).length;
  let badge = link.querySelector("[data-pack-welcome-count]");
  if (!n) { badge?.remove(); return; }
  if (!badge) {
    badge = document.createElement("b");
    badge.setAttribute("data-pack-welcome-count", "");
    badge.className = "nav-run pk-welcome-count";
    link.appendChild(badge);
  }
  badge.textContent = n;
  badge.title = tr("準備を確認するパック {0}件", {0: n});
  badge.setAttribute("aria-label", badge.title);
}

function packWelcomeNotice(packs, manage) {
  const outstanding = packWelcomeOutstanding(packs);
  const counts = PACK_WELCOME_NOTICE_STATES.map(state => {
    const n = outstanding.filter(p => p.welcome.state === state).length;
    return n ? tr("{0} {1}件", {0: tr(PACK_WELCOME_STATES[state]), 1: n}) : "";
  }).filter(Boolean);
  if (!counts.length) return "";
  const link = manage ? "" : ` <a href="${PACK_MANAGE_URL}">${tr("マイパックで確認")}</a>`;
  return `<p class="pk-welcome-notice" role="status">${esc(counts.join(" · "))}${link}</p>`;
}

// 別のタブで案内を開始・確認した結果を、画面に戻ったときのデータ取得で受け取る。
function packWelcomeRefresh(incoming) {
  let changed = false;
  for (const p of D.packs || []) {
    const info = p.welcome;
    if (!info) continue;
    const next = incoming?.find(x => x.id === p.id)?.welcome;
    if (!next || info.installation !== next.installation) continue;
    if ((next.session && next.session !== info.session) || (next.state === "ready" && info.state !== "ready")) {
      p.welcome = {...next, state: info.state === "ready" ? "ready" : next.state};
      changed = true;
    }
  }
  if (changed) packWelcomeBadge();
  return changed;
}

function packWelcomeActions(p) {
  const info = p.welcome;
  if (!SERVED || !info) return {};
  const button = (attr, label, icon, style = "") => `<button type="button" class="pk-action${style}" ${attr}="${esc(p.id)}">${icon}${tr(label)}</button>`;
  const open = info.session ? button("data-pk-welcome-open", "案内の会話を開く", I.chat, info.state === "ready" ? "" : " primary") : "";
  if (info.state === "ready") return { guide: open };
  return {
    guide: open || button("data-pk-welcome-start", "案内を始める", I.chat, " primary"),
    ready: button("data-pk-welcome-ready", "準備済みにする", I.check),
  };
}

document.addEventListener("click", async e => {
  const b = e.target.closest?.("[data-pk-welcome-start],[data-pk-welcome-open],[data-pk-welcome-ready]");
  if (!b) return;
  const id = b.dataset.pkWelcomeStart || b.dataset.pkWelcomeOpen || b.dataset.pkWelcomeReady;
  const p = D.packs?.find(p => p.id === id);
  if (!p?.welcome) return;
  if (b.closest("#drawer")) closeDrawer();
  if (b.hasAttribute("data-pk-welcome-start")) return packWelcome(id, true);
  if (b.hasAttribute("data-pk-welcome-open")) return openChatSession(p.welcome.session, true);
  b.disabled = true;
  try {
    const res = await api("/api/packs", {action: "welcome-ready", id, installation: p.welcome.installation});
    D.packs = res.packs;
    packWelcomeBadge();
    render(false);
  } catch (err) {
    b.disabled = false;
    toast(tr("保存できませんでした: {error}", {error: err.message}), "err");
  }
});

// 自動で開くきっかけだけをタブに持つ。案内待ちはワークスペースに残る。
const packWelcomeKey = () => PACK_WELCOME_KEY + ":" + D.root;
function packWelcomeQueue(id) {
  try {
    const key = packWelcomeKey();
    const ids = JSON.parse(sessionStorage.getItem(key) || "[]");
    sessionStorage.setItem(key, JSON.stringify([...new Set([...ids, id])]));
  } catch {}
}

addEventListener("load", async () => {
  let ids = [];
  try {
    const key = packWelcomeKey();
    ids = JSON.parse(sessionStorage.getItem(key) || "[]");
    sessionStorage.removeItem(key);
    const legacy = sessionStorage.getItem(PACK_WELCOME_KEY);
    if (legacy) { ids.push(legacy); sessionStorage.removeItem(PACK_WELCOME_KEY); }
  } catch {}
  for (const id of new Set(ids)) await packWelcome(id);
});
