/* AI エージェント › スキルを育てる（tools/skill_grow.py・新しいスキルの案は tools/skill_seed.py） */
"use strict";

const SKILL_GROW = { rows: [], auto: [], busy: "", error: "", request: 0 };

function skillGrowScope(scope) {
  const labels = { user: "ユーザー共通", workspace: "ワークスペース", core: "本体", "core-global": "本体（ユーザー共通）" };
  if (scope.startsWith("pack:")) return `${tr("パック")}: ${scope.slice(5)}`;
  return Object.hasOwn(labels, scope) ? tr(labels[scope]) : cwdShort(scope);
}

function skillGrowDiff(text) {
  return (text || "").split("\n").slice(2).map(line => {
    const kind = line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "";
    return kind ? `<span class="sg-${kind}">${esc(line)}</span>` : esc(line);
  }).join("\n");
}

// 自動で採用した小さな直し（新しい順）。手順書がその後変わっていなければ元に戻せる
function skillGrowAutoHtml() {
  const { auto, busy } = SKILL_GROW;
  if (!auto.length) return "";
  return `<section class="d-sec"><h3>${tr("自動で採用した直し")}</h3>${auto.map(a => `
    <details data-sg-auto="${esc(a.id)}"><summary>${esc(a.skill)} <small class="sub">${esc(skillGrowScope(a.scope))} · ${esc((a.at || "").slice(0, 10))}${a.reverted ? " · " + tr("戻し済み") : ""}</small> ${esc(a.summary)}</summary>
      <pre class="sg-diff">${skillGrowDiff(a.diff)}</pre>
      ${a.reverted ? "" : `<div class="memo-actions"><button type="button" class="btn sm" data-sg-revert="${esc(a.id)}" ${busy ? "disabled" : ""}>${tr("元に戻す")}</button></div>`}
    </details>`).join("")}</section>`;
}

// 新しいスキルの案: 合うスキルが無かった依頼から作った手順書の下書き。採用すると置き場所に追加する
function skillSeedHtml(row) {
  const s = row.seed, busy = SKILL_GROW.busy;
  return `<section class="d-sec" data-sg-seed="${esc(s.id)}">
    <h3>${esc(row.name)} <small class="sub">${tr("新しいスキルの案")} · ${esc(skillGrowScope(row.scope))}</small></h3>
    <p class="sg-summary">${esc(s.summary)}</p>
    ${s.examples?.length ? `<p class="sub">${tr("もとにした依頼")}</p><ul>${s.examples.map(q => `<li>${esc(q)}</li>`).join("")}</ul>` : ""}
    <details><summary>${tr("SKILL.md の下書き")}</summary><pre class="sg-diff">${esc(s.skill)}</pre></details>
    <div class="memo-actions">
      <button type="button" class="btn sm" data-sg-seed-action="seed_dismiss" ${busy ? "disabled" : ""}>${tr("見送る")}</button>
      <button type="button" class="btn sm primary" data-sg-seed-action="seed_adopt" ${busy ? "disabled" : ""}>${tr("スキルにする")}</button>
    </div>
  </section>`;
}

function skillGrowHtml() {
  const { busy, error } = SKILL_GROW;
  const seeds = SKILL_GROW.rows.filter(row => row.seed).map(skillSeedHtml).join("");
  const rows = SKILL_GROW.rows.filter(row => !row.seed);
  const controls = (row, p) => `<div class="memo-actions">
    <button type="button" class="btn sm" data-sg-action="grow" ${busy || !row.available || !row.notes.length ? "disabled" : ""}>${tr(p ? "改善案を作り直す" : "改善案を作る")}</button>
    ${p ? `<button type="button" class="btn sm" data-sg-action="dismiss" ${busy ? "disabled" : ""}>${tr("見送る")}</button>` : ""}
    ${p?.diff && !p.stale ? `<button type="button" class="btn sm primary" data-sg-action="adopt" ${busy || !row.available ? "disabled" : ""}>${tr("採用する")}</button>` : ""}
  </div>`;
  const cards = rows.map(row => {
    const p = row.proposal;
    const diff = skillGrowDiff(p?.diff);
    return `<section class="d-sec" data-sg-name="${esc(row.name)}" data-sg-scope="${esc(row.scope)}" data-sg-id="${esc(p?.id || "")}">
      <h3>${esc(row.name)} <small class="sub">${esc(skillGrowScope(row.scope))}</small></h3>
      ${row.available ? "" : `<p class="sub">${tr("手順書を開けません。置き場所を確認してください")}</p>`}
      <ul>${row.notes.map(note => `<li>${esc(note.text)}</li>`).join("")}</ul>
      ${p ? `<p class="sg-summary">${esc(p.summary)}</p>` : ""}
      ${diff ? `<details open><summary>${tr("SKILL.md の差分")}</summary><pre class="sg-diff">${diff}</pre></details>` : ""}
      ${p?.stale ? `<p class="sub">${tr("手順書が変わったため、改善案を作り直してください。")}</p>` : p?.diff && row.copied ? `<p class="sub">${tr("採用すると自分用のコピーに反映します。")}</p>` : ""}
      ${controls(row, p)}
    </section>`;
  }).join("");
  return `<div data-sg-panel aria-busy="${!!busy}"><h2 class="d-title">${tr("スキルを育てる")}</h2>
    <a class="btn sm" href="#/ai-history?view=skills">${tr("スキルの変更履歴と復元")}</a>
    <p class="sub">${tr("改善案を作ると、手順書と記録した気づきを Claude Code に送ります。")}</p>
    ${busy ? `<p role="status">${tr(busy)}</p>` : ""}
    ${error ? `<div class="cl-warn" role="alert">${I.alert}<span>${esc(error)}</span><button class="btn sm" data-skill-grow>${tr("再試行")}</button></div>` : ""}
    ${skillHealthPanel()}
    ${seeds}${cards}${skillGrowAutoHtml()}
    ${seeds || cards || SKILL_GROW.auto.length || busy || error ? "" : `<div class="ds-empty-line">${tr("スキルの手順書を開き、「気づきを記録」から追加できます。")}</div>`}
  </div>`;
}

function paintSkillGrow() {
  if (drawer.querySelector("[data-sg-panel]") && drawer.classList.contains("open")) openDrawer(skillGrowHtml(), true);
}

async function openSkillGrow() {
  const request = ++SKILL_GROW.request;
  Object.assign(SKILL_GROW, { rows: [], auto: [], health: null, busy: "読み込み中…", error: "" });
  openDrawer(skillGrowHtml(), false, { center: true });
  try {
    const { skills, auto } = await api("/api/skill-grow");
    if (request === SKILL_GROW.request) Object.assign(SKILL_GROW, { rows: skills, auto: auto || [] });
  } catch (ex) {
    if (request === SKILL_GROW.request) SKILL_GROW.error = ex.message;
  } finally {
    if (request === SKILL_GROW.request) {
      SKILL_GROW.busy = "";
      paintSkillGrow();
    }
  }
}

document.addEventListener("click", async e => {
  if (e.target.closest("[data-skill-grow]")) return openSkillGrow();
  const note = e.target.closest("[data-sg-note]");
  if (note) {
    const text = await ask({ title: note.dataset.sgName, label: tr("使って気づいたこと"), ok: tr("気づきを記録"),
      required: true, maxLength: 600 });
    if (!text) return;
    try {
      const r = await api("/api/skill-grow", { action: "note", path: note.dataset.sgNote, text });
      toast(tr(r.duplicate ? "同じ気づきがすでにあります" : "気づきを記録しました"));
      await openSkillGrow();
    } catch (ex) { toast(ex.message, "err"); }
    return;
  }
  const revert = e.target.closest("[data-sg-revert]");
  const seed = e.target.closest("[data-sg-seed-action]");
  const btn = revert || seed || e.target.closest("[data-sg-action]");
  if (!btn || SKILL_GROW.busy) return;
  const row = revert ? { sgId: revert.dataset.sgRevert } : seed ? { sgId: seed.closest("[data-sg-seed]").dataset.sgSeed } : btn.closest("[data-sg-scope]").dataset;
  const action = revert ? "revert" : seed ? seed.dataset.sgSeedAction : btn.dataset.sgAction;
  const request = SKILL_GROW.request;
  SKILL_GROW.error = "";
  SKILL_GROW.busy = action === "grow" ? "改善案を作成中…" : "保存中…";
  paintSkillGrow();
  try {
    const r = await api("/api/skill-grow", { action, name: row.sgName, scope: row.sgScope, id: row.sgId });
    if (request !== SKILL_GROW.request) return;
    Object.assign(SKILL_GROW, { rows: r.skills, auto: r.auto || [] });
    if (action === "revert") {
      toast(tr("元に戻しました"));
      loadToolbox(true);
    } else if (action === "adopt") {
      toast(tr("改善案を採用しました"));
      loadToolbox(true);
    } else if (action === "dismiss") {
      toast(tr("改善案を見送りました"));
    } else if (action === "seed_adopt") {
      toast(tr("スキルを追加しました"));
      loadToolbox(true);
    } else if (action === "seed_dismiss") {
      toast(tr("スキルの案を見送りました"));
    }
  } catch (ex) {
    if (request === SKILL_GROW.request) SKILL_GROW.error = ex.message;
  } finally {
    if (request === SKILL_GROW.request) {
      SKILL_GROW.busy = "";
      paintSkillGrow();
    }
  }
});
