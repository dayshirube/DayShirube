/* DayShirube — パックや機能の使い始めを AI が手伝う
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * 入れただけでは会話を始めない。その画面を初めて開いたとき、画面の右下に「AI と始める／自分で始める」を出す（packStartCard）。 */
"use strict";

const packWelcomeStarting = new Set();
const packWelcomeConfirming = new Set();

function packWelcomeKey(p) {
  return JSON.stringify([p.id, p.welcome.installation]);
}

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
  const keys = screens.filter((s) => s.key).map((s) => tr("「{0}」は {1} キー", { 0: tr(s.title), 1: s.key.toUpperCase() }));
  if (!manual && keys.length) toast(tr("{0} を入れました。{1}で開けます", { 0: packDisplayName(p), 1: keys.join("・") }));
  if (!SERVED || (!manual && D.profile?.preferences?.pack_welcome === false)) return;
  if (!p.welcome) { // 更新前のサーバーが実行中の会話を待っている間
    toast(tr("サーバーの更新後、マイパックから初回案内を始められます"), "warn");
    return;
  }
  if (packWelcomeStarting.has(id) || p.welcome.session || p.welcome.state === "ready") return;
  const text = [
    tr("「{0}」パックを入れました。使い始めを手伝ってください。", { 0: packDisplayName(p) }),
    p.skills?.length ? tr("パックのスキル（{0}）とルールを読んでから進めてください。", { 0: p.skills.join(tr("・")) }) : "",
    screens.length ? tr("画面: {0}", { 0: screens.map((s) => tr("サイドバーの「{0}」", { 0: tr(s.title) }) + (s.key ? tr("（{0} キー）", { 0: s.key.toUpperCase() }) : "")).join(tr("・")) }) : "",
    tr("1. このパックでできることを3行で紹介する"),
    tr("2. 使い始めに要る準備（初期データ・設定）があれば、私に聞きながら一緒に整える。要らなければ、最初の1回の使い方を例で見せる"),
  ].filter(Boolean).join("\n");
  const welcome = {id, installation: p.welcome.installation};
  packWelcomeStarting.add(id);
  try {
    const result = await chatOpenNew({proj: "", welcome}, text, tr("パックの使い始め: {0}", {0: p.name}).slice(0, 60));
    if (!result?.job) throw Error(result?.error || tr("案内を開始できませんでした"));
  } catch (err) {
    toast(tr("「{0}」の案内を始められませんでした。{1}", {0: p.name, 1: err.message}), "warn");
  } finally {
    packWelcomeStarting.delete(id);
  }
}

function packWelcomeOpened(marker, sid) {
  const info = D.packs?.find(p => p.id === marker.id)?.welcome;
  if (info && info.installation === marker.installation) {
    info.session = sid;
    if (info.state !== "ready") info.state = "started";
    packStartCard();
  }
}

const PACK_WELCOME_STATES = {unknown: "準備状況が未確認", pending: "初回案内待ち", started: "案内の会話あり", ready: "準備済み"};
const PACK_WELCOME_NOTICE_STATES = ["pending", "started"];

function packWelcomeOutstanding(packs) {
  if (!SERVED || D.profile?.preferences?.pack_welcome === false) return [];
  // 旧版で既定で有効だったパックは、案内の記録がなければ通知しない。
  return packs.filter(p => p.enabled && PACK_WELCOME_NOTICE_STATES.includes(p.welcome?.state));
}

// 使い始めの案内はストアやサイドバーの数字で知らせない（前の版が付けた数字は消す）
function packWelcomeBadge() {
  $('#nav a[data-route="packs"] [data-pack-welcome-count]')?.remove();
}

function packWelcomeNotice() { return ""; }

// 開いている画面の、使い始めの案内がまだのパック。パック（セット）から入った機能は、そのパックの案内を出す
function packStartFor(r) {
  if (!SERVED || D.profile?.preferences?.pack_welcome === false) return null;
  const packs = D.packs || [];
  const owner = packs.find(p => p.enabled && !p.error && ((p.routes || []).includes(r) || (p.screens || []).some(s => s.route === r)));
  if (!owner) return null;
  const candidates = owner.kind === "feature" && !owner.direct
    ? (owner.included_by || []).map(id => packs.find(p => p.id === id)) : [owner];
  return candidates.find(p => p?.enabled && PACK_WELCOME_NOTICE_STATES.includes(p.welcome?.state)) || null;
}

function packStartCard() {
  const old = $("#pkStart");
  const p = packStartFor(route());
  if (!p || packWelcomeConfirming.has(packWelcomeKey(p))) { old?.remove(); return; }
  if (old?.dataset.pkStart === p.id && old.dataset.state === p.welcome.state) return;
  const started = p.welcome.state === "started" && p.welcome.session;
  const card = document.createElement("aside");
  card.id = "pkStart"; card.className = "pk-start"; card.dataset.pkStart = p.id; card.dataset.state = p.welcome.state;
  card.setAttribute("aria-label", tr("「{0}」の使い始め", { 0: packDisplayName(p) }));
  card.innerHTML = `${packIcon(p.id, p.icon)}
    <div class="pk-start-text"><b>${esc(tr(started ? "「{0}」の準備の会話があります" : "「{0}」を使い始めます", { 0: packDisplayName(p) }))}</b>
      <p>${esc(tr(started ? "続きは会話で。準備ができたら閉じてください。" : "AI ができることを紹介し、要る準備を一緒に整えます。"))}</p>
      <div class="pk-start-actions">
        <button type="button" class="pk-action pk-get primary" ${started ? "data-pk-welcome-open" : "data-pk-welcome-start"}="${esc(p.id)}">${I.chat}${tr(started ? "会話を開く" : "AI と始める")}</button>
        <button type="button" class="pk-action" data-pk-welcome-ready="${esc(p.id)}">${tr(started ? "準備できた" : "自分で始める")}</button>
      </div></div>
    <button type="button" class="icon-btn sm pk-start-close" data-pk-welcome-ready="${esc(p.id)}" aria-label="${esc(tr("閉じる"))}">${I.x}</button>`;
  if (old) old.replaceWith(card); else document.body.appendChild(card);
}
// 画面を描くたびに出し直す（extensions.js はこのファイルの後に読むので、読み終えてから登録する）
addEventListener("load", () => { (BRIDGE_EVENTS.render ||= []).push(() => packStartCard()); packStartCard(); });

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
  if (changed) packStartCard();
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
  const key = packWelcomeKey(p);
  if (packWelcomeConfirming.has(key)) return;
  packWelcomeConfirming.add(key);
  b.disabled = true;
  packStartCard();
  try {
    const res = await api("/api/packs", {action: "welcome-ready", id, installation: p.welcome.installation});
    if (packWelcomeRefresh(res.packs) && route() === "packs") render(false);
  } catch (err) {
    b.disabled = false;
    toast(tr("保存できませんでした: {error}", {error: err.message}), "err");
  } finally {
    packWelcomeConfirming.delete(key);
    packStartCard();
  }
});
