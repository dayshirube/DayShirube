/* Bridge — ランチャーのホーム（いま・セット・すべて）
 * 素の JS（ビルド不要）。launcher.js の後に読み込む。サーバーは tools/launcher_home.py（使った回数・自動で並べるアプリ・Mac の起動とアイコン）。
 * この PC に無いアプリ（LAUNCH.missing）は出さない（launcher.js で除く）。 */
"use strict";

const launchUse = (key) => LAUNCH.usage?.[key] || { n: 0, last: "" };
// 会議に使うアプリ（Teams・Zoom など）。名前で探し、無ければチャットのアイコンのもの
const meetApp = (all) => all.find((x) => /teams|zoom|meet|webex/i.test(`${x.title} ${x.hint || ""}`)) || all.find((x) => x.icon === "chat");
// いまのタスク: 今か次の枠のタスク → 進行中で最近触ったもの
function launchNowTask(S) {
  const live = (t) => t && !["done", "dropped"].includes(t.status);
  if (live(S?.cur?.task)) return S.cur.task;
  if (live(S?.next?.task) && S.next.s - S.now <= 30) return S.next.task;
  return TASKS.filter((t) => t.status === "doing" && isActive(t)).sort((a, b) => (b.touchedD || 0) - (a.touchedD || 0))[0] || null;
}
// 段の見出し
const launchTier = (label, right = "", cls = "") => `<div class="lh-head ${cls}"><h2>${label}</h2>${right}</div>`;

// いま: 会議・いまのタスクの道具・さっき使ったもの（最大4枚）
function launchNowTier(all, VI) {
  let S = null; try { S = typeof nowState === "function" && isWork(TODAY) ? nowState() : null; } catch { S = null; }
  const cards = [];
  const mt = S && [S.cur, S.next].find((b) => b && b.kind === "meeting" && (b === S.cur || b.s - S.now <= 30));
  const app = mt && meetApp(all);
  if (mt && app) {
    const when = mt === S.cur ? tr("開催中・あと{0}", { 0: uiMinutes(mt.e - S.now) }) : tr("{0} から・あと{1}", { 0: hmStr(mt.s), 1: uiMinutes(mt.s - S.now) });
    cards.push(`<div class="lh-card lh-meet"><div class="lh-why">${I.cal}<span><b>${esc(mt.title.replace(/^🗓\s*/u, ""))}</b><small>${when}</small></span></div>${launchTile(app, VI)}</div>`);
  }
  const t = launchNowTask(S);
  if (t) {
    const p = t.project;
    const its = all.filter((x) => (x.projects || []).includes(p.id)).slice(0, 3);
    const lks = (p.links || []).map((l, idx) => [l, idx]).slice(0, Math.max(0, 4 - its.length));
    const tiles = its.map((x) => launchTile(x, VI)).join("") + lks.map(([l, idx]) => linkTile(p, l, idx)).join("");
    if (tiles) cards.push(`<section class="lh-card lh-task"><div class="lh-why">${I.target}<span><b><button class="task-id" data-task="${esc(t.id)}">${esc(t.id)}</button>${esc(t.title)}</b><small>${S?.cur?.task === t ? tr("いまの枠のタスク") : tr("進行中のタスク")}</small></span>${launchAllBtn(launchable(tiles))}</div><div class="lh-mini">${tiles}</div></section>`);
  }
  // さっき使ったもの（会議・タスクで出したもの以外。12時間以内）
  const shown = new Set([app?.id]);
  const recent = all.filter((x) => !shown.has(x.id) && launchUse(x.id).last && Date.now() - new Date(launchUse(x.id).last) < 12 * 3600e3)
    .sort((a, b) => launchUse(b.id).last.localeCompare(launchUse(a.id).last)).slice(0, cards.length ? 4 - cards.length * 2 : 3);
  if (recent.length) cards.push(`<div class="lh-card"><div class="lh-why">${I.clock}<span><b>${tr("さっき使った")}</b><small>${esc(agoText(launchUse(recent[0].id).last))}</small></span></div><div class="lh-mini">${recent.map((x) => launchTile(x, VI)).join("")}</div></div>`);
  const msg = !S ? tr("今日は勤務日ではありません") : S.next ? tr("次の枠は {0}", { 0: hmStr(S.next.s) }) : tr("この後の枠はありません");
  return `<section class="lh-tier lh-now reveal" style="--i:0">${launchTier(tr("いま"), `<span class="sub">${esc(msg)}</span>`)}
    <div class="lh-now-grid" data-n="${cards.length}">${cards.join("") || `<div class="ds-empty-line">${tr("会議の直前や、作業中のタスクがあるときに、使う道具がここに出ます")}</div>`}</div></section>`;
}

// セット: launcher.yaml の sets（name・items・hours）。無ければ、2件以上あるグループ
function launchSets(all, L) {
  const byId = Object.fromEntries(all.map((x) => [x.id, x]));
  const sets = (L.sets || []).length ? L.sets.map((s) => ({ name: s.name, hours: s.hours, items: (s.items || []).map((id) => byId[id]).filter(Boolean) }))
    : (L.groups || []).map((g) => ({ name: g.name, items: (g.items || []).filter((x) => !x.auto).map((x) => byId[x.id]).filter(Boolean) }));   // 自動で並べたアプリはセットにしない
  const n = new Date(), now = n.getHours() * 60 + n.getMinutes();
  const inHours = (h) => { const m = String(h || "").match(/^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/); return !!m && hm(m[1]) <= now && now < hm(m[2]); };
  return sets.filter((s) => s.items.length >= 2).map((s) => ({ ...s, now: inHours(s.hours) })).sort((a, b) => b.now - a.now);
}
function launchSetTier(all, L) {
  LAUNCH.sets = launchSets(all, L);
  if (!LAUNCH.sets.length) return "";
  const icons = (s) => s.items.slice(0, 5).map((x) => { const img = (LAUNCH.icons || D.launcher_icons || {})[x.id]; return `<span class="lh-set-ic">${img ? `<img src="icons/${esc(img)}" alt="">` : I[x.icon] || I.link}</span>`; }).join("");
  return `<section class="lh-tier reveal" style="--i:1">${launchTier(tr("セット"), `<span class="sub">${tr("押すと、まとめて開きます")}</span>`)}
    <div class="lh-sets">${LAUNCH.sets.map((s, i) => `<button class="lh-set ${s.now ? "on" : ""}" data-launch-set="${i}" ${SERVED ? "" : "disabled"} title="${esc(s.items.map((x) => x.title).join("・"))}">
      <span class="lh-set-ics">${icons(s)}</span><span class="lh-set-t"><b>${I.play || ""}${esc(s.name)}</b><small>${s.now ? tr("いまの時間 · ") : ""}${tr("{0}件", { 0: s.items.length })}</small></span></button>`).join("")}</div></section>`;
}
async function launchSet(btn) {
  const s = LAUNCH.sets?.[+btn.dataset.launchSet]; if (!s || btn.disabled) return;
  btn.disabled = true; const ng = [];
  for (const x of s.items) {
    if (LAUNCH.missing?.has(x.id)) continue;
    try { await api("/api/launch", { id: x.id }); } catch (e) { ng.push(`${x.title}（${e.message}）`); }
    await new Promise((r) => setTimeout(r, 400));
  }
  btn.disabled = false; LAUNCH.data = null; loadLauncher();   // 使った回数を読み直す
  ng.length ? toast(tr("開けなかったもの: {0}", { 0: ng.join("、") }), "err") : toast(tr("「{0}」を開きました", { 0: s.name }));
}

// すべて: よく使う順。この PC に入っている仕事のアプリは自動で並ぶ（×で隠せる）
function launchAllTier(all, VI, q) {
  const order = new Map(all.map((x, i) => [x.id, i]));
  const items = all.filter((x) => !q || `${x.title} ${x.hint || ""} ${x._g}`.toLowerCase().includes(q))
    .sort((a, b) => launchUse(b.id).n - launchUse(a.id).n || order.get(a.id) - order.get(b.id));
  const ver = SERVED ? `<button class="btn sm" data-ver-refresh ${LAUNCH.verBusy ? "disabled" : ""} title="${tr("アプリのバージョンを今すぐ取り直す")}">${I.refresh}${LAUNCH.verBusy ? tr("取得中…") : tr("版を確認")}${LAUNCH.ver?.fetched_at ? `<small class="ver-age">${esc(agoText(LAUNCH.ver.fetched_at))}</small>` : ""}</button>` : "";
  const hid = (LAUNCH.auto || []).filter((x) => x.hidden);
  const notes = [
    hid.length ? `<span class="lh-note">${tr("出さないアプリ")}: ${hid.map((x) => `<button class="lh-unhide" data-launch-unhide="${esc(x.id)}" title="${tr("ランチャーに戻す")}">${esc(x.title)} ${I.plus}</button>`).join("")}</span>` : "",
  ].filter(Boolean).join("");
  return `<section class="lh-tier reveal" style="--i:2">${launchTier(tr("すべて"), `<span class="sub">${tr("よく使う順 · {0} で絞り込み", { 0: "<kbd>/</kbd>" })}</span>${ver}`)}
    <div class="lh-all">${items.map((x) => launchTile(x, VI)).join("")}</div>${items.length ? "" : q ? `<div class="ds-empty-line">${tr("該当なし")}</div>` : DSUI.empty({ body: tr("この PC で開けるアプリが見つかりません。編集モードの「追加」から登録できます") })}
    ${notes ? `<div class="lh-notes">${notes}</div>` : ""}</section>`;
}
async function hideAutoLaunch(id, hide) {
  try { await api("/api/launcher", { action: hide ? "hide_auto" : "show_auto", id }); LAUNCH.auto = (LAUNCH.auto || []).map((x) => x.id === id ? { ...x, hidden: hide } : x); render(false); }
  catch (e) { toast(tr("変更できませんでした: {error}", { error: e.message }), "err"); }
}

function launchHome(all, VI, L, q) {
  const here = all.filter((x) => !LAUNCH.missing?.has(x.id));
  if (q) return `<div class="lh">${launchAllTier(here, VI, q)}</div>`;
  return `<div class="lh">${launchNowTier(here, VI)}${launchSetTier(here, L)}${launchAllTier(here, VI, "")}</div>`;
}
