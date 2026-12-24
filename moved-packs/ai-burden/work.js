// The work tab: kinds of work, which AI got them, and AIs compared on the same mix of work. Numbers come from work.py.
const LabWork = (() => {
  const { esc, date } = DSUI, V = BurdenView, L = LabStats;
  const KINDS = { make: "作る・直す", research: "調べる・答える", think: "考える・相談", office: "事務・文書" };
  const ROLES = { new: "新しい依頼", next: "続き", answer: "質問への答え", fix: "直し", reject: "取りやめ", stopped: "中断のあと" };
  const BY = { person: "本人が選んだ", default: "既定のまま", auto: "おまかせ", limit: "上限で切り替え" };
  const says = (t) => (t.role ? `${ROLES[t.role]}${t.role === "new" ? `・${KINDS[t.kind] || "種類は不明"}` : ""}` : t.judged ? "判定は不明" : "");
  // The text of a message is not kept, so the title leads to the chat itself.
  const open = (t) => (t.chat ? `<button type="button" class="ab-open" data-chat="${esc(t.chat)}" title="会話を開く">${esc(t.title)}</button>` : esc(t.title));
  const pct = (a, b) => Math.round((a / b) * 100);

  function draw(S) {
    const w = S.stats.spans[S.span].work;
    if (!w?.n) return `${DSUI.empty({ title: "仕事の種類の記録はこれからです", body: "新しくチャットを送ると、依頼ごとに種類と AI の選び方を記録します" })}${confirm(S)}`;
    return `${even(w)}${share(w)}${kinds(w)}${confirm(S)}`;
  }

  function even(w) {
    const e = w.even, name = (m) => V.model(m.agent, m.model);
    if (e.state !== "ok") return `<div class="ds-card"><h2 class="ds-h">同じ種類の仕事でそろえた比較</h2><p>${e.state === "few" ? `種類の分かる会話が${L.MIN_CHATS}件以上のモデルが、2つ必要です（いま多い順に ${e.chats.join("件・") || 0}件）` : `同じ種類の仕事を頼んだ会話が、モデルごとに${L.MIN_CHATS}件以上必要です`}</p></div>`;
    const [a, b] = e.models, top = Math.max(...e.models.map((m) => m.high)) * 1.04;
    return `<div class="ds-card"><h2 class="ds-h">${e.clear ? `仕事の種類をそろえると、${name(a)} が ${V.time(e.diff)} 軽い` : `仕事の種類をそろえても、${name(a)} と ${name(b)} の差は、まだ分からない`}</h2>
      <p>1件の依頼にかかった負担です。直しの分も入ります。差の95%の範囲は ${V.signed(e.low)}〜${V.signed(e.high)}</p>
      <div class="ab-rows">${e.models.map((m) => `<div class="ab-row ab-model" ${V.point(m.model || m.agent, `そろえた後 ${V.time(m.mean)}`, `そろえる前 ${V.time(m.plain)}`)}><div class="ab-name">${name(m)}<small>依頼 ${m.n}件・そろえる前 ${V.time(m.plain)}</small></div>${V.range(m, top)}</div>`).join("")}</div>
      <p class="ab-note">比べた種類は ${e.kinds.map((k) => KINDS[k]).join("、")}（種類の分かる依頼の${Math.round(e.covered * 100)}%）。種類が同じでも、難しさの差は残ります</p></div>`;
  }

  // Rows are kinds or depths, columns AIs, cells the share of requests that went there.
  function table(rows, models) {
    return rows.filter((r) => r.n).map((r) => `<tr><th>${r.name}<small>${r.n}件</small></th>${models.map(([agent, model]) => { const n = r.models.find((m) => m[0] === agent && m[1] === model)?.[2] || 0;
      return `<td class="${n ? "heat" : "off"}" style="--p:${Math.round(8 + (n / r.n) * 47)}%" ${V.point(model || agent, r.name, `${r.n}件のうち ${n}件`)}>${pct(n, r.n)}%</td>`; }).join("")}</tr>`).join("");
  }
  function share(w) {
    const total = new Map();
    for (const r of w.by_kind) for (const [a, m, n] of r.models) total.set(`${a}/${m}`, [a, m, (total.get(`${a}/${m}`)?.[2] || 0) + n]);
    const models = [...total.values()].sort((a, b) => b[2] - a[2]).slice(0, 5), by = Object.entries(w.by), all = by.reduce((n, x) => n + x[1], 0);
    return `<div class="ds-card"><h2 class="ds-h">どの仕事に、どの AI を選んだか</h2>
      ${models.length ? `<div class="ab-scroll"><table class="ab-map ab-share"><thead><tr><th></th>${models.map(([a, m]) => `<th>${esc(V.short(m) || a)}</th>`).join("")}</tr></thead><tbody>${table(w.by_kind, models)}</tbody>
        ${w.by_depth.some((r) => r.n) ? `<tbody class="gap"><tr><th colspan="${models.length + 1}">依頼の難しさ</th></tr>${table(w.by_depth, models)}</tbody>` : ""}</table></div>` : "<p>種類の分かる依頼は、まだありません</p>"}
      <p>${by.map(([k, n]) => `${BY[k] || esc(k)} ${pct(n, all)}%`).join("・")}</p>
      <p class="ab-note">この割合を、AI を選んだ確率の目安にします。0%や100%に近い行は、別の AI ならどうだったかを推定できません</p></div>`;
  }

  function kinds(w) {
    const list = w.kinds.filter((k) => k.n), top = Math.max(1, ...list.map((k) => k.burden));
    if (!list.length) return "";
    return `<div class="ds-card"><h2 class="ds-h">種類ごとの1件の負担</h2><div class="ab-rows">${list.map((k) => V.row(k.name, `依頼 ${k.n}件・直し ${k.fixes}回`, (k.burden / top) * 100, V.time(k.burden), `使えた ${k.pass}・取りやめ ${k.fail}・不明 ${k.open}`)).join("")}</div>
      <p class="ab-note">次へ進んだら「使えた」と数えます。「〜だといいかも」のような要望も直しに入ります。${w.unknown ? `種類の分からない依頼が、ほかに${w.unknown}件あります` : ""}</p></div>`;
  }

  // The judge is an AI, so the person looks at twenty of its answers before the numbers are trusted.
  function confirm(S) {
    const c = S.stats.checked, waiting = S.stats.turns.filter((t) => t.judged && t.role && (t.role !== "new" || t.kind) && !S.labels[t.job]).slice(0, c?.pass ? 3 : 5);
    if (!c || (!c.n && !waiting.length)) return "";
    return `<div class="ds-card"><h2 class="ds-h">自動の判定は合っているか</h2>
      <p>${c.n < c.need ? `${c.n}/${c.need}件を確かめました${c.n ? `（一致 ${c.good}件）` : ""}。${c.need}件のうち18件が合うまで、種類別の数字は参考です。題名を押すと会話が開きます` : c.pass ? `${c.n}件のうち${c.good}件が一致。合格です` : `${c.n}件のうち${c.good}件が一致。合格に届かないため、種類別の数字は参考です`}</p>
      ${waiting.length ? `<div class="ab-turns">${waiting.map((t) => { const at = new Date(t.at * 1000);
        return `<div class="ab-turn"><div class="ab-name">${open(t)}<small>${esc(date.mdw(date.iso(at)))} ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}</small></div><div><b>${says(t)}</b></div>
          <div class="ab-pair"><button type="button" class="ds-btn sm" data-right="${esc(t.job)}">合っている</button>${DSUI.iconButton("edit", "直す", { data: { label: t.job } })}</div></div>`; }).join("")}</div>` : ""}</div>`;
  }

  // Shows an answer at once. The totals follow at the next summary.
  function apply(S) {
    const c = S.stats.checked;
    for (const t of S.stats.turns) {
      const fixed = S.labels[t.job];
      if (!fixed) continue;
      if (!t.fixed && t.judged && t.role && (t.role !== "new" || t.kind)) {
        c.n++;
        if (t.role === fixed.role && (t.role !== "new" || t.kind === fixed.kind)) c.good++;
        c.pass = c.n >= c.need && c.good / c.n >= 0.9;
      }
      Object.assign(t, fixed, { fixed: true });
    }
  }

  async function edit(S, job, save) {
    const t = S.stats.turns.find((x) => x.job === job), old = S.labels[job] || t;
    if (!t) return;
    await DSUI.dialog({ title: "判定を直す", ok: "保存", fields: [
      { name: "role", label: "この送信は", type: "select", value: old.role || "new", options: Object.entries(ROLES).map(([value, label]) => ({ value, label })) },
      { name: "kind", label: "仕事の種類", type: "select", value: old.kind || "make", options: Object.entries(KINDS).map(([value, label]) => ({ value, label })), hint: "「新しい依頼」のときだけ使います" }],
      onSave: (v) => save("labels", (all) => { all[job] = { role: v.role, kind: v.role === "new" ? v.kind : null }; }, {}) });
  }
  return { draw, edit, says, open, apply };
})();
