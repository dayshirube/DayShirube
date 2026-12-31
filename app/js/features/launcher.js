/* Bridge — ランチャー
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= ランチャー（data/launcher.yaml ＋ 自分用 data/launcher.private.yaml） =================
// 自分用の項目は画面の編集モードで作る。Claude には読ませない（.claude/settings.json で除外）ため、サーバーからだけ取得する
const LAUNCH = { data: null, loading: false, ver: null, verBusy: false, icons: null };
const agoText = (iso) => { if (!iso) return ""; const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 1 ? tr("たった今") : m < 60 ? tr("{0}分前", { 0: m }) : m < 1440 ? tr("{0}時間前", { 0: Math.round(m / 60) }) : tr("{0}日前", { 0: Math.round(m / 1440) }); };
// バージョン: 前回の結果を表示し、1日以上たっていたら裏で取り直す（「今すぐ更新」で手動も可）
async function loadVersions(force = false) {
  if (!SERVED || LAUNCH.verBusy) return;
  LAUNCH.verBusy = true; if (force) render(false);
  try {
    let v = (await apiGet("/api/versions")).versions || {};
    const stale = !v.fetched_at || (Date.now() - new Date(v.fetched_at).getTime()) / 3600000 >= (v.ttl_h || 24);
    LAUNCH.ver = v; if (stale || force) { if (!force) render(false); const r = await api("/api/versions", {}); v = r.versions; LAUNCH.ver = v; if (r.icons) LAUNCH.icons = r.icons; if (force) toast(tr("バージョンを更新しました")); }
  } catch (e) { LAUNCH.ver = LAUNCH.ver || {}; if (force) toast(tr("バージョンを取得できませんでした: {error}", { error: e.message }), "err"); }
  LAUNCH.verBusy = false; if (route() === "launcher") render(false);
}
const launchVersionRefresh = () => DSUI.refresh(tr("アプリのバージョンを今すぐ取り直す") + (LAUNCH.ver?.fetched_at ? ` · ${agoText(LAUNCH.ver.fetched_at)}` : ""), { data: { verRefresh: "" }, busy: LAUNCH.verBusy });
async function loadLauncher() {
  if (LAUNCH.loading || LAUNCH.data || !SERVED) return;
  LAUNCH.loading = true;
  try { const r = await apiGet("/api/launcher"); LAUNCH.data = r.launcher; LAUNCH.icons = r.icons || null; LAUNCH.missing = new Set(r.missing || []); LAUNCH.usage = r.usage || {}; LAUNCH.auto = r.auto || []; } catch { LAUNCH.data = D.launcher || {}; }
  LAUNCH.loading = false; if (route() === "launcher") render(false);
}
const LAUNCH_ICONS = { globe: "地球", chat: "チャット", mail: "メール", ticket: "チケット", note: "ノート", code: "コード", book: "本", folder: "フォルダ", file: "ファイル", sheet: "表", link: "リンク" };
const verLine = (v) => !v ? "" : v.version ? `<small class="ver" title="${esc(tr("取得 {0}{1}{2}", { 0: v.checked_at || "", 1: v.prev ? tr("／前回 {0}（{1}に更新）", { 0: v.prev, 1: agoText(v.changed_at) }) : "", 2: v.error ? tr("／今回は取得できず、前回の値") : "" }))}"><span class="ver-n">v${esc(v.version)}</span>${v.prev ? `<i class="ver-up" title="${esc(v.prev + " から更新")}">${tr("更新")}</i>` : ""}</small>` : v.error ? `<small class="ver off" title="${esc(v.error)}">${tr("版: 取得できず")}</small>` : "";
LAUNCH.mode = localStorage.getItem("focus-launch-mode2") || "home";   // home＝いま・セット・すべて（launcher-home.js）
// An app or site without its own icon: its first letter on a color picked from the name, so tiles do not all look the same.
function launchMono(title) {
  const name = String(title || "?").trim(), ch = [...name][0] || "?";
  let h = 0; for (const c of name) h = (h * 31 + c.codePointAt(0)) % 360;
  return `<b class="launch-mono" style="--h:${h}">${esc(ch.toUpperCase())}</b>`;
}
// ボタン1つ（ランチャーの項目）
function launchTile(x, VI) {
  const generic = !x.icon || ["globe", "link", "chat"].includes(x.icon);   // a chosen, specific icon still wins
  const ico = ["app", "url"].includes(x.kind) && generic ? launchMono(x.title) : I[x.icon] || I[x.kind === "url" ? "globe" : "link"] || "";
  // 本物のアイコン（tasks.py icons で app/icons/ に取得）。無い・読めないときは記号のアイコン
  const img = (LAUNCH.icons || D.launcher_icons || {})[x.id];
  const icHtml = img ? `<span class="launch-ic has-img"><img src="icons/${esc(img)}" alt="" loading="lazy" onerror="this.parentNode.classList.remove('has-img');this.replaceWith(document.createRange().createContextualFragment(this.dataset.fb))" data-fb="${esc(ico)}"></span>` : `<span class="launch-ic">${ico}</span>`;
  const miss = LAUNCH.missing?.has(x.id);   // 登録したアプリが、この PC のスタートメニューに無い
  const missTip = /Mac/.test(navigator.platform) ? tr("この Mac のアプリケーションに「{0}」が見つかりません。アプリを入れるか、Web 版の URL を足してください", { 0: x.title }) : tr("AppID {0} がスタートメニューにありません。アプリが入っていないか、別の名前で入っています。{1}", { 0: x.target, 1: x.private ? tr("編集でアプリを選び直すか、Web 版の URL にしてください") : tr("Claude に「ランチャーの {0} を直して」と頼むか、自分用に Web 版の URL を足してください", { 0: x.title }) });
  const inner = `${icHtml}<span class="launch-t"><b>${esc(x.title)}${x.private ? `<span class="launch-lock" title="${tr("自分用（Claude には読ませない）")}">${tr("自分用")}</span>` : ""}</b>${miss ? `<small class="launch-miss" title="${esc(missTip)}">${tr("この PC に見つかりません")}</small>` : x.hint ? `<small>${esc(x.hint)}</small>` : ""}${verLine(VI[x.id])}</span>`;
  const main = SERVED ? `<button class="launch ${miss ? "missing" : ""}" data-launch="${esc(x.id)}" data-title="${esc(x.title)}" title="${esc(x.kind === "url" ? x.target : x.hint || x.title)}">${inner}</button>`
    : x.kind === "url" ? `<a class="launch" href="${esc(x.target)}" target="_blank" rel="noopener">${inner}</a>` : `<span class="launch off" title="${tr("アプリの起動は serve 経由（http://localhost:8765）で使えます")}">${inner}</span>`;
  const tools = x.auto ? `<span class="launch-tools">${closeBtn(`data-launch-hide="${esc(x.id)}"`, { label: "ランチャーに出さない" })}</span>` : EDIT && x.private ? `<span class="launch-tools">${iconBtn(I.edit, tr("編集"), `data-launch-edit="${esc(x.id)}"`)}${iconBtn(I.trash, tr("削除"), `data-launch-del="${esc(x.id)}"`)}</span>` : "";
  return `<div class="launch-wrap">${main}${tools}</div>`;
}
// ボタン1つ（大枠の links。作業フォルダ・資料・Teams・OneNote など）
function linkTile(p, l, idx) {
  const [ic, kind] = l.work_folder ? ["folder", tr("フォルダ")] : linkType(l.url);
  const isMd = !l.work_folder && isMdUrl(l.url);
  const folderAttr = l.work_folder ? ` data-work-folder="${esc(l.work_folder)}"` : "";
  const inner = `<span class="launch-ic">${I[ic] || I.link}</span><span class="launch-t"><b>${esc(l.title || kind)}</b><small>${esc(isMd ? tr("Markdown（アプリ内）") : kind)}</small></span>`;
  if (isMd) return `<div class="launch-wrap"><button class="launch" data-doc="${esc(linuxPath(l.url))}" title="${tr("アプリ内で開く")}">${inner}</button></div>`;
  if (SERVED) return `<div class="launch-wrap"><button class="launch" data-launch-link="${esc(p.id)}" data-idx="${idx}"${folderAttr} data-title="${esc(l.title || kind)}" title="${esc(l.url)}">${inner}</button></div>`;
  return /^https?:/.test(l.url) ? `<div class="launch-wrap"><a class="launch" href="${esc(l.url)}" target="_blank" rel="noopener">${inner}</a></div>` : `<div class="launch-wrap"><span class="launch off" title="${tr("serve 経由で使えます")}">${inner}</span></div>`;
}
// 「まとめて開く」: パネルの中の起動ボタンを、少し間をあけて順に押す（アプリ内で開く Markdown・この PC に無いアプリは除く）
const launchAllBtn = (n) => SERVED && n >= 2 ? `<button class="btn sm launch-all" data-launch-all title="${tr("このまとまりの {0} 件を全部開く", { 0: n })}">${tr("{0}まとめて開く", { 0: I.play || "" })}</button>` : "";
function launchRequest(button) {
  const { launchLink, idx, workFolder, launch } = button.dataset;
  return launchLink ? { project: launchLink, link: Number(idx), folder: workFolder } : { id: launch };
}
async function launchAll(btn) {
  const sec = btn.closest("section"); if (!sec || btn.disabled) return;
  const bs = [...sec.querySelectorAll(".launch[data-launch], .launch[data-launch-link]")].filter((b) => !b.classList.contains("missing"));
  if (!bs.length) return; btn.disabled = true; const ng = [];
  for (const b of bs) {
    b.classList.add("busy");
    try { await api("/api/launch", launchRequest(b)); }
    catch (e) { ng.push(`${b.dataset.title}（${e.message}）`); }
    b.classList.remove("busy"); await new Promise((r) => setTimeout(r, 400));   // 一度に開くと Windows 側で取りこぼすことがある
  }
  btn.disabled = false;
  ng.length ? toast(tr("{0}/{1} 件を起動。開けなかったもの: {2}", { 0: bs.length - ng.length, 1: bs.length, 2: ng.join("、") }), "err") : toast(tr("{0} 件を起動しました", { 0: bs.length }));
}
const launchable = (tiles) => (tiles.match(/data-launch(-link)?="/g) || []).length;
function viewLauncher() {
  if (SERVED) { loadLauncher(); if (!LAUNCH.ver && !LAUNCH.verBusy) loadVersions(); }
  const VI = LAUNCH.ver?.items || {};
  const L = (SERVED && LAUNCH.data) || D.launcher || {};
  const autoShown = (LAUNCH.auto || []).filter((x) => !x.hidden);
  // この PC に無いアプリは出さない
  const here = (g) => ({ ...g, items: (g.items || []).filter((x) => !LAUNCH.missing?.has(x.id)) });
  const groups = [...(L.groups || []).map(here), ...(autoShown.length ? [{ name: tr("この PC のアプリ"), items: autoShown }] : [])]; const q = state.q.toLowerCase().trim();
  const all = groups.flatMap((g) => (g.items || []).map((x) => ({ ...x, _g: g.name })));
  const match = (t, extra = "") => !q || (t + " " + extra).toLowerCase().includes(q);
  let body = "";
  if (LAUNCH.mode === "home") body = (q ? "" : launcherActions.home()) + launchHome(all, VI, { ...L, groups }, q);
  else if (LAUNCH.mode === "project") {
    const common = all.filter((x) => (x.common || !(x.projects || []).length) && match(x.title, (x.hint || "") + x._g));
    const sec = (head, tiles, i, style = "") => tiles ? `<section class="panel reveal" style="--i:${i};${style}"><div class="panel-head">${head}${launchAllBtn(launchable(tiles))}</div><div class="launch-grid">${tiles}</div></section>` : "";
    const projCards = PROJECTS.filter((p) => p.status !== "done" && (!state.proj.size || state.proj.has(p.id))).map((p, i) => {
      const its = all.filter((x) => (x.projects || []).includes(p.id) && match(x.title, (x.hint || "") + x._g));
      const lks = (p.links || []).map((l, idx) => [l, idx]).filter(([l]) => match(l.title || "", l.url));
      const tiles = its.map((x) => launchTile(x, VI)).join("") + lks.map(([l, idx]) => linkTile(p, l, idx)).join("");
      return sec(`<h3 style="margin:0;display:flex;align-items:center;gap:8px"><span class="dot" style="background:${p.color}"></span>${esc(p.name)}<small class="sub">${tr("{0}件", { 0: its.length + lks.length })}</small></h3>`, tiles, i + 1);
    }).filter(Boolean);
    // 共通は一番上に全幅の横並び。その下にプロジェクトを3列（短い列へ順に入れる）
    const n = docsCols(), cols = Array.from({ length: n }, () => ({ h: 0, html: "" }));
    for (const c of projCards) { const w = 3 + (c.match(/class="launch-wrap"/g) || []).length; const t = cols.reduce((a, b) => (b.h < a.h ? b : a)); t.html += c; t.h += w; }
    body = (sec(`<h3 style="margin:0">${tr("共通")} <small class="sub">${tr("どのプロジェクトにも属さない")}</small></h3>`, common.map((x) => launchTile(x, VI)).join(""), 0, "").replace('class="panel reveal"', 'class="panel launch-common reveal"')) + `<div class="docs-cols launch-pcols" data-n="${n}">${cols.map((c) => `<div class="docs-col">${c.html}</div>`).join("")}</div>`;
  } else {
    body = groups.map((g, gi) => { const items = (g.items || []).filter((x) => match(x.title, (x.hint || "") + g.name)); if (!items.length) return "";
      const tiles = items.map((x) => launchTile(x, VI)).join("");
      return `<section class="panel reveal" style="--i:${gi}"><div class="panel-head"><h3 style="margin:0">${esc(g.name)}</h3>${launchAllBtn(launchable(tiles))}</div><div class="launch-grid">${tiles}</div></section>`; }).join("");
  }
  return `<div class="page-head reveal"><div><div class="eyebrow">LAUNCHER</div><h1>${tr("ランチャー")}</h1><div class="sub">${tr("押すと Chrome や各アプリが開きます。{0}{1}", { 0: LAUNCH.mode === "project" ? tr("プロジェクト別: いまのタスクに必要なものがまとまっています。") : "", 1: EDIT ? tr("「自分用」は Claude に読ませない設定で保存されます") : tr("自分用の項目を作るときは、右上のペンで編集モードをオンに") })}</div></div>
    <div class="head-actions">${segBar("data-launch-mode", [["home", tr("ホーム")], ["kind", tr("種類別")], ["project", tr("プロジェクト別")]], LAUNCH.mode, { label: tr("表示") })}
    ${SERVED && LAUNCH.mode !== "home" ? launchVersionRefresh() : ""}${EDIT ? `<button class="btn primary" data-launch-add>${tr("{0}追加", { 0: I.plus })}</button>` : ""}</div></div>
  ${SERVED ? "" : `<div class="readonly-note reveal">${I.alert}<span>${tr("アプリの起動は")} <code>python3 tools/tasks.py serve</code> ${tr("経由（http://localhost:8765）で使えます。Web サイトはそのまま開けます。")}</span></div>`}
  <div class="${LAUNCH.mode === "project" ? "launch-stack" : LAUNCH.mode === "home" ? "" : "launch-cols"}">${body || `<div class="ds-empty-line">${tr("該当なし")}</div>`}</div>`;
}
async function doLaunch(btn) {
  if (btn.classList.contains("busy")) return; btn.classList.add("busy");
  try { const r = await api("/api/launch", launchRequest(btn)); toast(tr("{0} を起動しました", { 0: r.launched || btn.dataset.title }));
    const k = btn.dataset.launchLink ? `link:${btn.dataset.launchLink}:${btn.dataset.idx}` : btn.dataset.launch; LAUNCH.usage = { ...LAUNCH.usage, [k]: { n: launchUse(k).n + 1, last: new Date().toISOString() } }; }
  catch (e) { toast(tr("起動できませんでした: {error}", { error: e.message }), "err"); }
  setTimeout(() => btn.classList.remove("busy"), 800);
}
function launchDlg(item, group) {
  const MAC = /Mac/.test(navigator.platform), LINUX = /Linux/.test(navigator.platform);   // WSL is used from a browser on Windows
  const groups = [...new Set(((LAUNCH.data || D.launcher || {}).groups || []).map((g) => g.name))];
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog"); dlg.className = "ask wide";
    dlg.innerHTML = `<form method="dialog">
      <h3>${tr("ランチャー: {0}", { 0: item ? tr("自分用の項目を編集") : tr("自分用の項目を追加") })}</h3>
      <label>${tr("名前")}<input name="title" value="${esc(item?.title || "")}" required placeholder="${tr("例: 社内ポータル")}"></label>
      <label>${tr("種類")}<select name="kind"><option value="url">${tr("Web サイト（Chrome で開く）")}</option><option value="open">${MAC || LINUX ? tr("フォルダ・ファイル（既定のアプリで開く）") : tr("フォルダ・ファイル（Windows の既定のアプリで開く）")}</option><option value="app">${MAC ? tr("Mac のアプリ") : LINUX ? tr("Linux のアプリ") : tr("Windows のアプリ（AppID）")}</option></select></label>
      <div id="ldAppRow" class="ld-app-row"><label>${MAC || LINUX ? tr("アプリケーションから探す") : tr("スタートメニューから探す")}<input name="appq" placeholder="${tr("アプリの名前（例: Teams・Outlook・電卓）")}" autocomplete="off"></label><div class="ld-apps" id="ldApps" role="listbox"></div></div>
      <label><span id="ldTargetLabel">URL</span><input name="target" value="${esc(item?.target || "")}" required placeholder="https://..."></label>
      <label>${tr("グループ")}<input name="group" list="ldGroups" value="${esc(group || "")}" placeholder="${tr("例: 業務ツール（新しい名前なら新しいグループ）")}"></label><datalist id="ldGroups">${groups.map((g) => `<option value="${esc(g)}">`).join("")}</datalist>
      <label>${tr("アイコン")}<select name="icon">${Object.entries(LAUNCH_ICONS).map(([k, v]) => `<option value="${k}">${tr(v)}</option>`).join("")}</select></label>
      <label>${tr("メモ（ボタンの小さい文字、任意）")}<input name="hint" value="${esc(item?.hint || "")}"></label>
      <fieldset class="ld-projects"><legend>${tr("使うプロジェクト（任意。選ばなければ「共通」）")}</legend>${PROJECTS.map((p) => `<label class="ld-chk"><input type="checkbox" name="prj" value="${esc(p.id)}" ${(item?.projects || []).includes(p.id) ? "checked" : ""}> ${esc(p.short || p.name)}</label>`).join("")}</fieldset>
      <label id="ldProfileRow">${tr("Chrome のプロファイル名（任意）")}<input name="profile" value="${esc(item?.profile || "")}" placeholder="${tr("例: Default / Profile 1")}"></label>
      <p class="ask-hint">${tr("自分用の項目は")} <code>data/launcher.private.yaml</code> ${tr("に保存され、Claude には読ませない・Git のバックアップにも入れない設定です。")}</p>
      ${askActions(tr("保存"), { left: `<button type="button" class="btn" data-ld-try title="${tr("保存する前に、今の内容で開けるか試す")}">${tr("試しに開く")}</button>` })}
    </form>`;
    document.body.appendChild(dlg);
    const f = $("form", dlg); f.kind.value = item?.kind || "url"; f.icon.value = item?.icon || (f.kind.value === "url" ? "globe" : "link");
    // 種類に合う入力だけを出す。アイコンは、自分で選び直していなければ種類に合わせる
    const KIND_ICON = { url: "globe", open: "folder", app: "link" };
    let iconTouched = !!item?.icon; f.icon.addEventListener("change", () => { iconTouched = true; });
    // スタートメニューのアプリを探す（名前で選ぶと AppID が入る）
    let appT = 0, appSeq = 0;
    const appSearch = () => { clearTimeout(appT); appT = setTimeout(async () => {
      const box = $("#ldApps", dlg), seq = ++appSeq; box.innerHTML = `<small class="muted">${tr("探しています…")}</small>`;
      try { const r = await apiGet("/api/launcher/apps?q=" + encodeURIComponent(f.appq.value.trim())); if (seq !== appSeq) return;
        box.innerHTML = r.error ? `<small class="muted">${esc(r.error)}</small>` : r.apps.length ? r.apps.map((a) => `<button type="button" class="ld-app ${a.appid === f.target.value ? "on" : ""}" data-appid="${esc(a.appid)}" data-name="${esc(a.name)}" title="${esc(a.appid)}">${esc(a.name)}</button>`).join("") : `<small class="muted">${tr("見つかりません。別の名前で探すか、Web 版なら種類を「Web サイト」に")}</small>`;
      } catch (e) { box.innerHTML = `<small class="muted">${esc(e.message)}</small>`; } }, 200); };
    const sync = () => { const k = f.kind.value; $("#ldTargetLabel", dlg).textContent = k === "url" ? "URL" : k === "open" ? (MAC ? tr("パス（例: /Users/you/projects）") : tr("パス（Linux 形式。例: /home/you/projects）")) : MAC || LINUX ? tr("アプリ（上の検索で選ぶと入ります）") : tr("AppID（上の検索で選ぶと入ります）"); f.target.placeholder = k === "url" ? "https://..." : k === "open" ? (MAC ? "/Users/you/..." : "/home/you/...") : MAC ? "/Applications/Visual Studio Code.app" : LINUX ? "org.gnome.Calculator.desktop" : "Microsoft.VisualStudioCode"; $("#ldProfileRow", dlg).hidden = k !== "url"; $("#ldAppRow", dlg).hidden = k !== "app"; if (!iconTouched) f.icon.value = KIND_ICON[k] || "link"; if (k === "app") appSearch(); };
    f.appq.addEventListener("input", appSearch);
    $("#ldApps", dlg).addEventListener("click", (e) => { const b = e.target.closest("[data-appid]"); if (!b) return;
      f.target.value = b.dataset.appid; if (!f.title.value.trim()) f.title.value = b.dataset.name;
      $$(".ld-app", dlg).forEach((x) => x.classList.toggle("on", x === b)); });
    $("[data-ld-try]", dlg).addEventListener("click", async () => {
      if (!f.target.value.trim()) { toast(tr("開く先を入れてください"), "warn"); return; }
      try { await api("/api/launcher", { action: "try", kind: f.kind.value, target: f.target.value.trim(), profile: f.profile.value.trim() }); toast(tr("開きました。よければ保存してください")); }
      catch (e) { toast(tr("開けませんでした: {error}", { error: e.message }), "err"); } });
    f.kind.addEventListener("change", sync); sync();
    dlg.addEventListener("close", () => { const v = dlg.returnValue === "ok" ? { group: f.group.value.trim(), item: { title: f.title.value.trim(), kind: f.kind.value, target: f.target.value.trim(), icon: f.icon.value, hint: f.hint.value.trim(), profile: f.profile.value.trim(), projects: [...dlg.querySelectorAll("input[name=prj]:checked")].map((c) => c.value) } } : null; dlg.remove(); resolve(v); });
    dlg.showModal(); f.title.focus();
  });
}
const launchItemOf = (id) => { for (const g of (LAUNCH.data?.groups || [])) for (const x of g.items || []) if (x.id === id) return [x, g.name]; return [null, ""]; };
async function saveLaunch(v, origId) {
  try { const r = await api("/api/launcher", { action: "save", group: v.group, item: v.item, orig_id: origId || undefined }); LAUNCH.data = r.launcher; toast(tr("ランチャーに保存しました")); render(false); }
  catch (e) { toast(tr("保存できませんでした: {error}", { error: e.message }), "err"); }
}
async function addLaunch(force = false) { if (!EDIT && !force) return; await loadLauncher(); const v = await launchDlg(null, ""); if (v) await saveLaunch(v); return !!v; }   // force: はじめにから（編集モードでなくても）
async function editLaunch(id) { const [x, g] = launchItemOf(id); if (!x) return; const v = await launchDlg(x, g); if (v) saveLaunch(v, id); }
async function delLaunch(id) {
  const [x] = launchItemOf(id); if (!x || !await askOk(tr("「{0}」を削除しますか？（自分用の項目）", { 0: x.title }))) return;
  try { const r = await api("/api/launcher", { action: "delete", id }); LAUNCH.data = r.launcher; toast(tr("削除しました")); render(false); } catch (e) { toast(tr("削除できませんでした: {error}", { error: e.message }), "err"); }
}
