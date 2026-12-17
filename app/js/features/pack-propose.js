/* DayShirube — propose your pack to everyone (the official catalog on GitHub, reviewed as a pull request).
 * Entry: the "…" menu of your own pack on the Create tab (packProposeAction). Server: /api/pack-catalog
 * action propose-check / propose (tools/pack_propose.py). Nothing is sent until the author presses "申請する". */
"use strict";

// Own packs that can go to the catalog: made in this workspace, not received from a catalog, not a code fork
function packProposeAction(p) {
  if (!SERVED || p.official || p.error || p.source_catalog || p.source || p.based_on?.mode === "code" || packRemixPrivate(p)) return "";
  return `<button type="button" class="pk-action" data-pk-propose="${esc(p.id)}">${I.globe}${tr("みんなに公開を申請")}</button>`;
}

function packProposeGithub(gh) {
  if (gh.login) return `<p class="pk-propose-gh ok">${I.check}<span>${tr("GitHub: @{0} で申請します", { 0: esc(gh.login) })}</span></p>`;
  const cmd = "gh auth login --web";
  const install = gh.gh ? "" : `<a class="btn sm" href="https://cli.github.com/" target="_blank" rel="noopener">${tr("GitHub CLI を入れる")}</a>`;
  return `<div class="pk-propose-gh">${I.alert}<span>${tr(gh.gh ? "GitHub にログインしてから、もう一度開いてください。ターミナルで次を実行します。" : "GitHub CLI（gh）を入れ、ターミナルで次を実行してログインしてから、もう一度開いてください。")}</span>
    ${install}<code>${esc(cmd)}</code><button type="button" class="btn sm" data-copy="${esc(cmd)}">${I.copy}${tr("コピー")}</button></div>`;
}

function packProposeSize(n) {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`;
}

// The files that will be sent, grouped by folder, with what the reviewer should look at marked on each file
function packProposeFiles(c) {
  const sizes = c.sizes || {};
  const ai = new Set(c.ai_files);
  const flagged = new Set(c.findings.map((f) => f.path).concat(c.unchecked));
  const icon = (f) => /\.(png|jpe?g|gif|webp|svg)$/i.test(f) ? I.image : /\.(md|txt)$/i.test(f) ? I.file
    : /\.(ya?ml|json|csv)$/i.test(f) ? I.sheet : /\.(html|js|css)$/i.test(f) ? I.code : I.file;
  const tags = (f) => (ai.has(f) ? `<span class="pk-pf-tag ai">${tr("AI への指示")}</span>` : "")
    + (flagged.has(f) ? `<span class="pk-pf-tag warn">${tr("要確認")}</span>` : "");
  const file = (f, name, nested) => `<li class="pk-pf-file${nested ? " nested" : ""}">${icon(f)}<span class="pk-pf-name" title="${esc(f)}">${esc(name)}</span>${tags(f)}<span class="pk-pf-size">${sizes[f] != null ? packProposeSize(sizes[f]) : ""}</span></li>`;
  const groups = new Map();
  for (const f of c.files) {
    const i = f.lastIndexOf("/");
    const dir = i < 0 ? "" : f.slice(0, i);
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push(f);
  }
  const rows = [...groups.keys()].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b))).map((dir) => {
    const files = groups.get(dir).map((f) => file(f, dir ? f.slice(dir.length + 1) : f, !!dir)).join("");
    return dir ? `<li class="pk-pf-dir">${I.folder}<span>${esc(dir)}/</span></li>${files}` : files;
  }).join("");
  const total = Object.values(sizes).reduce((a, b) => a + b, 0);
  const excluded = c.excluded.length ? `<details class="pk-pf-excluded"><summary>${tr("送らないもの {0}件（手元だけのデータ・隠しファイル）", { 0: c.excluded.length })}</summary>
    <p>${c.excluded.map((x) => `<code>${esc(x)}</code>`).join(" ")}</p></details>` : "";
  return `<section class="pk-pf"><header><b>${tr("送るファイル")}</b><span>${tr("{0}件", { 0: c.files.length })} · ${packProposeSize(total)}</span></header>
    <ul class="pk-pf-list">${rows || `<li class="pk-pf-file">${esc(tr("なし"))}</li>`}</ul>${excluded}</section>`;
}

// Images that will be sent, shown in the dialog. A press enlarges one in place (the dialog is in the top layer,
// so an overlay outside it would be hidden behind).
function packProposeImages(c) {
  const images = Object.entries(c.previews || {});
  if (!images.length) return "";
  return `<section class="pk-pi"><header><b>${tr("画像の中身（{0}枚）", { 0: images.length })}</b><span>${tr("押すと大きく表示")}</span></header>
    <div class="pk-pi-grid">${images.map(([f, url]) => `<button type="button" class="pk-pi-item" data-pk-propose-image aria-expanded="false" title="${esc(f)}">
      <img src="${esc(url)}" alt="${esc(f)}"><span>${esc(f.slice(f.lastIndexOf("/") + 1))}</span></button>`).join("")}</div></section>`;
}

// Whether others may publish remixes: the author decides before the first proposal (pack.yaml sharing)
function packProposeSharing(c) {
  if (!c.id || (c.kind || "pack") !== "pack") return "";
  const option = (value, icon, label, note) => `<label class="pk-propose-share"><input type="radio" name="sharing" value="${value}" data-pk-propose-sharing ${c.sharing === value ? "checked" : ""}>
    ${icon}<span><b>${esc(tr(label))}</b><small>${esc(tr(note))}</small></span></label>`;
  return `<fieldset class="pk-propose-sharing"><legend>${tr("ほかの人の改造")}</legend>
    ${option("open", I.globe, "改造して公開してよい（おすすめ）", "あなたの名前を残したまま、改善した版を公開できます")}
    ${option("personal", I.shield, "自分用の改造まで", "改造した版の公開やファイル渡しはできません")}
    ${c.sharing ? "" : `<p class="sub">${tr("どちらかを選ぶと申請できます")}</p>`}</fieldset>`;
}

function packProposeHtml(c) {
  const row = (label, value) => `<tr><th>${esc(tr(label))}</th><td>${value}</td></tr>`;
  const list = (xs) => xs.length ? xs.map((x) => `<code>${esc(x)}</code>`).join(" ") : esc(tr("なし"));
  const last = c.last ? `<p class="pk-propose-last">${I.check}<span>${tr("申請済み（v{0}・#{1}）", { 0: esc(c.last.version), 1: c.last.number })}</span>
    <a class="btn sm" href="${esc(c.last.url)}" target="_blank" rel="noopener">${tr("GitHub で見る")}</a></p>` : "";
  const blocks = c.problems.length ? `<div class="pk-propose-block"><b>${tr("このままでは申請できません")}</b>
    <ul>${c.problems.map((x) => `<li>${esc(x)}</li>`).join("")}</ul><button type="button" class="btn sm" data-pk-propose-fix>${I.spark}${tr("AI に直してもらう")}</button></div>` : "";
  const notes = [...c.findings.map((f) => `${f.path}${f.line ? ":" + f.line : ""} ${f.why}`), ...c.unchecked.filter((x) => !c.previews?.[x]).map((x) => tr("自動で点検できなかったファイル: {0}", { 0: x }))];
  const findings = notes.length ? `<details class="pk-propose-notes" open><summary>${tr("確かめてほしいところ（{0}件）", { 0: notes.length })}</summary>
    <ul>${notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></details>` : "";
  const ready = c.github.login && !c.problems.length && (c.sharing || (c.kind || "pack") !== "pack");
  return `<form method="dialog" class="pk-propose">
    <header class="ask-head"><h3>${tr("「{0}」をみんなに公開", { 0: esc(c.name) })}</h3></header>
    <p class="ask-hint">${tr("DayShirube の公式の置き場に申請（プルリクエスト）を出します。審査のあと「みんなのパック」に載ります。申請の中身は GitHub で誰でも見られます。")}</p>
    ${packProposeGithub(c.github)}${last}${blocks}
    ${packProposeSharing(c)}
    <table class="pk-propose-table">
      ${c.based_on?.mode === "remix" ? row("改造の元", esc(packBasedOnText(c.based_on))) : ""}${row("版", esc(c.version))}${row("権限", list(c.permissions.map((x) => tr(PACK_PERM[x] || x))))}${row("通信先", list(c.network))}
    </table>
    ${c.id ? packProposeFiles(c) : ""}
    ${packProposeImages(c)}
    ${findings}
    <label class="pk-propose-ok"><input type="checkbox" data-pk-propose-ok ${ready ? "" : "disabled"}>${tr("中身を確かめました（人名・秘密の値・他人の著作物が入っていない）")}</label>
    ${askActions(tr("申請する"), { icon: I.send, attrs: `type="button" data-pk-propose-send disabled`, cancel: tr("閉じる") })}
  </form>`;
}

async function packProposeOpen(id, button) {
  if (button) button.disabled = true;
  let c;
  try { c = await api("/api/pack-catalog", { action: "propose-check", id }); }
  catch (ex) { toast(tr("確かめられませんでした: {error}", { error: ex.message }), "err"); return; }
  finally { if (button) button.disabled = false; }
  const dialog = document.createElement("dialog");
  dialog.className = "ask pk-propose-dialog";
  dialog.dataset.proposePack = id;   // not data-pack: that marks the on/off switches (packs.js)
  dialog.dataset.candidate = c.id;
  dialog.innerHTML = packProposeHtml(c);
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
}

async function packProposeSend(dialog) {
  const send = dialog.querySelector("[data-pk-propose-send]");
  send.disabled = true; send.classList.add("busy");
  send.lastChild.textContent = tr("申請しています…");
  try {
    const { proposal } = await api("/api/pack-catalog", { action: "propose", id: dialog.dataset.proposePack, candidate: dialog.dataset.candidate });
    dialog.querySelector("form").innerHTML = `<header class="ask-head"><h3>${tr(proposal.reused ? "申請は届いています" : "申請しました")}</h3></header>
      <p class="ask-hint">${tr("審査が終わると「みんなのパック」に載ります。やりとりは GitHub の申請のページに届きます。")}</p>
      <p class="pk-propose-last">${I.check}<span>${tr("v{0}・#{1}", { 0: esc(proposal.version), 1: proposal.number })}</span>
        <a class="btn sm primary" href="${esc(proposal.url)}" target="_blank" rel="noopener">${tr("GitHub で見る")}</a></p>
      ${askActions(null, { cancel: tr("閉じる") })}`;
  } catch (ex) {
    send.disabled = false; send.classList.remove("busy");
    send.lastChild.textContent = tr("申請する");
    toast(tr("申請できませんでした: {error}", { error: ex.message }), "err");
  }
}

document.addEventListener("click", (e) => {
  const el = e.target instanceof Element ? e.target : null;
  const open = el?.closest("[data-pk-propose]");
  if (open) { e.preventDefault(); packProposeOpen(open.dataset.pkPropose, open); return; }
  const dialog = el?.closest(".pk-propose-dialog");
  if (!dialog) return;
  const image = el.closest("[data-pk-propose-image]");
  if (image) {
    image.setAttribute("aria-expanded", String(image.classList.toggle("open")));
    image.scrollIntoView({ block: "nearest" });
    return;
  }
  if (el.closest("[data-pk-propose-send]")) { packProposeSend(dialog); return; }
  if (el.closest("[data-pk-propose-fix]")) {
    const items = [...dialog.querySelectorAll(".pk-propose-block li")].map((li) => "- " + li.textContent);
    dialog.close();
    chatOpenDraft(tr("パック「{0}」（packs/{0}）をみんなに公開したいので、次を直してください。", { 0: dialog.dataset.proposePack }) + "\n" + items.join("\n") + "\n");
  }
});
// The choice is written to pack.yaml, so the files to send are prepared again
document.addEventListener("change", async (e) => {
  const choice = e.target.closest?.("[data-pk-propose-sharing]"); if (!choice) return;
  const dialog = choice.closest(".pk-propose-dialog"), id = dialog.dataset.proposePack;
  dialog.querySelectorAll("input, [data-pk-propose-send]").forEach((x) => { x.disabled = true; });
  try {
    D.packs = (await api("/api/pack-sharing", { id, sharing: choice.value })).packs;
    const c = await api("/api/pack-catalog", { action: "propose-check", id });
    dialog.dataset.candidate = c.id;
    dialog.innerHTML = packProposeHtml(c);
    dialog.querySelector(`[data-pk-propose-sharing][value="${choice.value}"]`)?.focus();
  } catch (ex) {
    dialog.close();
    toast(tr("保存できませんでした: {error}", { error: ex.message }), "err");
  }
});
document.addEventListener("change", (e) => {
  const ok = e.target.closest?.("[data-pk-propose-ok]"); if (!ok) return;
  ok.closest(".pk-propose-dialog").querySelector("[data-pk-propose-send]").disabled = !ok.checked;
});
