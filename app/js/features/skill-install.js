/* AI エージェント › スキルを入れる — GitHub などで公開されているスキルを探して取り込む（tools/skill_import.py・/api/skills） */
"use strict";

const SKI = { src: "", scan: null, busy: false, err: "", installed: [], recommended: [], to: "user", picked: new Set() };

const skiScopeLabel = (s) => s === "user" ? tr("ユーザー共通") : s === "workspace" ? tr("ワークスペース") : cwdShort(s);
function skiTargets() {
  const seen = new Set();
  const fs = (D.folders || []).filter((f) => f.path && f.role !== "資料" && f.path !== D.root && !seen.has(f.path) && seen.add(f.path));
  return [["user", tr("ユーザー共通（どのフォルダの AI からも）")], ["workspace", tr("ワークスペースだけ")],
    ...fs.map((f) => [f.path, tr("作業フォルダ: {0}", { 0: cwdShort(f.path) })])];
}

function skiHtml() {
  const s = SKI.scan;
  const rec = SKI.recommended.map((r) => `<button type="button" class="ski-rec" data-ski-src="${esc(r.src)}"><b>${esc(r.label)}</b><small>${esc(r.src)} — ${esc(r.note)}</small></button>`).join("");
  const card = (k) => {
    const block = k.installed ? tr("入っています（{0}）", { 0: skiScopeLabel(k.installed) }) : k.core ? tr("本体のスキルと同じ名前") : "";
    const sc = k.scripts.length ? `<details class="ski-scripts"><summary>${I.alert}${tr("スクリプト {0}個（中身を見る）", { 0: k.scripts.length })}</summary>
      ${k.scripts.map((x) => `<div class="sub">${esc(x.file)}（${x.lines}${tr("行")}）</div><pre>${esc(x.head)}${x.head.length >= 3000 ? "\n…" : ""}</pre>`).join("")}</details>` : "";
    return `<label class="ski-skill ${SKI.picked.has(k.path) ? "on" : ""} ${block ? "off" : ""}">
      <input type="checkbox" data-ski-pick="${esc(k.path)}" ${SKI.picked.has(k.path) ? "checked" : ""} ${block ? "disabled" : ""}>
      <span><b>${esc(k.name)}</b>${block ? ` <small class="sub">${esc(block)}</small>` : ""}<small>${esc(k.description)}</small>${sc}</span></label>`;
  };
  const result = !s ? "" : `<div class="d-sec"><h4>${esc(s.url)}${s.commit ? " @" + esc(s.commit.slice(0, 7)) : ""}${s.license ? "・" + esc(s.license) : ""}</h4>
      <div class="ski-list">${s.skills.map(card).join("") || `<div class="ds-empty-line">${tr("スキルが見つかりませんでした")}</div>`}</div>
      <div class="ski-go"><label>${tr("置き場所")}<select data-ski-to>${skiTargets().map(([v, l]) => `<option value="${esc(v)}" ${v === SKI.to ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
      <button class="btn primary" data-ski-install ${SKI.picked.size && !SKI.busy ? "" : "disabled"}>${I.plus}${tr("{0}個を入れる", { 0: SKI.picked.size })}</button></div>
      <p class="sub">${tr("入れたあと、新しく開いた会話から /名前 で使えます。スクリプト入りのものは、中身を見てから入れてください。")}</p></div>`;
  const mine = SKI.installed.length ? `<div class="d-sec"><h4>${tr("取り込んだスキル")}</h4><ul class="ski-mine">${SKI.installed.map((x) => `<li>
      <span><b>${esc(x.name)}</b> <small class="sub">${esc(skiScopeLabel(x.scope))}・${esc((x.url || "").replace("https://github.com/", ""))}${x.path ? "/" + esc(x.path) : ""}${x.commit ? " @" + esc(x.commit.slice(0, 7)) : ""}</small></span>
      <span><button class="btn sm" data-ski-update="${esc(x.name)}" ${SKI.busy ? "disabled" : ""}>${I.refresh}${tr("取り直す")}</button>
      <button class="btn sm" data-ski-remove="${esc(x.name)}" ${SKI.busy ? "disabled" : ""}>${I.trash}${tr("外す")}</button></span></li>`).join("")}</ul></div>` : "";
  return `<div class="task-top"><span class="task-id">${tr("AI エージェント")}</span></div><h2 class="d-title">${tr("スキルを入れる")}</h2>
    <form class="ski-form" data-ski-form><input name="src" value="${esc(SKI.src)}" placeholder="${esc(tr("GitHub の URL か owner/repo（例: obra/superpowers）"))}" autocomplete="off" spellcheck="false">
      <button class="btn" ${SKI.busy ? "disabled" : ""}>${SKI.busy ? tr("取得中…") : tr("探す")}</button></form>
    ${SKI.err ? `<div class="cl-warn">${I.alert}<span>${esc(SKI.err)}</span></div>` : ""}
    ${s ? "" : `<div class="d-sec"><h4>${tr("おすすめ")}</h4><div class="ski-recs">${rec}</div></div>`}
    ${result}${mine}`;
}

const skiPaint = () => { if (drawer.querySelector("[data-ski-form]")) openDrawer(skiHtml(), true); };

async function openSkillInstall() {
  SKI.scan = null; SKI.err = ""; SKI.picked.clear();
  openDrawer(skiHtml(), false, { center: true });
  try { Object.assign(SKI, await api("/api/skills")); } catch (ex) { SKI.err = ex.message; }
  skiPaint();
}

async function skiSearch(src) {
  SKI.src = src.trim(); if (!SKI.src) return;
  SKI.busy = true; SKI.err = ""; SKI.scan = null; SKI.picked.clear(); skiPaint();
  try {
    const r = await api("/api/skills?src=" + encodeURIComponent(SKI.src));
    SKI.scan = r;
    const free = r.skills.filter((k) => !k.installed && !k.core);
    if (free.length === 1) SKI.picked.add(free[0].path);
  } catch (ex) { SKI.err = ex.message; }
  SKI.busy = false; skiPaint();
}

async function skiAction(body, ok) {
  SKI.busy = true; SKI.err = ""; skiPaint();
  try {
    const r = await api("/api/skills", body);
    SKI.installed = r.installed;
    const bad = r.done.filter((x) => x.startsWith("×"));
    toast(bad.length ? bad.join(" ") : ok, bad.length ? "err" : undefined);
    if (body.action === "add" && SKI.scan) { SKI.picked.clear(); await skiSearch(SKI.src); }
    if (typeof loadToolbox === "function") loadToolbox(true);
  } catch (ex) { SKI.err = ex.message; }
  SKI.busy = false; skiPaint();
}

document.addEventListener("submit", (e) => {
  const f = e.target.closest("[data-ski-form]"); if (!f) return;
  e.preventDefault(); skiSearch(f.elements.src.value);
});
document.addEventListener("change", (e) => {
  const pick = e.target.closest("[data-ski-pick]");
  if (pick) { pick.checked ? SKI.picked.add(pick.dataset.skiPick) : SKI.picked.delete(pick.dataset.skiPick); return skiPaint(); }
  const to = e.target.closest("[data-ski-to]"); if (to) SKI.to = to.value;
});
document.addEventListener("click", async (e) => {
  if (e.target.closest("[data-skill-install]")) return openSkillInstall();
  const rec = e.target.closest("[data-ski-src]"); if (rec) return skiSearch(rec.dataset.skiSrc);
  if (e.target.closest("[data-ski-install]")) {
    const n = SKI.picked.size;
    return skiAction({ action: "add", src: SKI.src, paths: [...SKI.picked], to: SKI.to }, tr("{0}個を入れました。新しい会話から使えます", { 0: n }));
  }
  const up = e.target.closest("[data-ski-update]"); if (up) return skiAction({ action: "update", name: up.dataset.skiUpdate }, tr("取り直しました"));
  const rm = e.target.closest("[data-ski-remove]");
  if (rm && await askOk(tr("{0} を外しますか？", { 0: rm.dataset.skiRemove }), { ok: tr("外す"), danger: true })) return skiAction({ action: "remove", name: rm.dataset.skiRemove }, tr("外しました"));
});
