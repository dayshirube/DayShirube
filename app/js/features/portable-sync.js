/* Settings > Account > skills, AI rules and day plans: everything that differs between the person's PCs in one dialog.
 * They see what would change, choose, and approve all of it with one press. What changed after it was shown is not applied.
 * Server: tools/portable_sync.py (/api/task-sync, portable-review and portable-apply). */
"use strict";

const PS_WHY = {
  busy: "表示したあとに内容が変わったため、反映していません。もう一度確かめてください。",
  unreadable: "文章ではないファイルか、対応していない形があります",
  hidden_file: "隠しファイルがあります（ほかから取り込んだスキルなど）",
  secret: "パスワードやトークンらしい文字があります",
  too_large: "大きすぎます",
  already_here: "同じ名前のスキルが、ほかの場所にあります",
  missing: "この PC にも Cloud にもありません",
  write: "ファイルを書き込めませんでした",
  unknown_kind: "この接続先では、まだ使えません",
};
const PS_STATE = {
  arrived: "この PC にはまだありません", receive: "ほかの PC で変わりました", removed: "この PC では消しました", both: "この PC と Cloud で内容が違います",
  send: "この PC で変わりました", new: "まだ預けていません", same: "そろっています", past: "過ぎた日の計画",
};
const PS_CAUTION = { fewer: "守ることが減ります", program: "プログラムを含む", hidden: "見えない文字", command: "コマンド・URL", words: "権限・送信・削除の言葉" };
const PS_GROUPS = [["届いたもの", ["receive", "arrived", "removed"]], ["どちらを残すか選ぶもの", ["both"]], ["送れるもの", ["send", "new"]]];
const PS_FIRST = { receive: "receive", arrived: "receive", send: "send" };      // only what is clear is chosen from the start
const psWhy = (code) => PS_WHY[code] ? tr(PS_WHY[code]) : tsWhy(code);

function psName(key) {
  const [, base, skill] = /^(skills(?:-user)?)\/(.+)$/.exec(key) || [];
  if (skill) return [skill, tr(base === "skills" ? "スキル" : "スキル（すべてのフォルダ）")];
  if (key === "CLAUDE.md") return [tr("ワークスペースのルール"), tr("AIの約束")];
  if (key === "data/harness.yaml") return [tr("必ず守ること"), tr("AIの約束")];
  const day = /(\d{4})-(\d\d)-(\d\d)\.md$/.exec(key);
  return day ? [uiDayTitle(new Date(+day[1], day[2] - 1, +day[3])), tr("計画")] : [key || tr("名前を表示できないもの"), ""];
}

const psChanges = (pages) => pages.map(({ file, lines }) => `${file ? `<b class="ptb-file" dir="ltr">${esc(file)}</b>` : ""}
  <div class="ptb-lines" dir="auto" tabindex="0" role="region" aria-label="${esc(file || tr("内容"))}">${lines.map(([sign, text]) =>
    `<span class="${sign === "+" ? "add" : sign === "-" ? "del" : sign ? "gap" : ""}"><i>${esc(sign)}</i>${esc(text) || " "}</span>`).join("")}</div>`).join("");

function psRow(item, at) {
  const [name, kind] = psName(item.key), oneSided = ["arrived", "removed", "new"].includes(item.state), arriving = !["send", "new"].includes(item.state);
  const title = `<span class="ptb-name"><b>${esc(name)}</b><small>${esc([kind, tr(PS_STATE[item.state])].filter(Boolean).join(" · "))}</small></span>`;
  const drop = item.shared ? iconBtn(I.trash, tr("「{0}」を Cloud から消す", { 0: name }), `data-ptb-stop="${at}"`) : "";
  return `<li class="ptb-row"><div class="ptb-line">${oneSided
      ? `<label><input type="checkbox" data-ptb-check="${at}" ${item.do ? "checked" : ""}>${title}</label>` : title}${drop}</div>
    ${item.cautions.length ? `<p class="ptb-cautions">${item.cautions.map((c) => `<span class="badge">${tr(PS_CAUTION[c])}</span>`).join("")}</p>` : ""}
    <details ${arriving ? "open" : ""}><summary>${tr(oneSided ? "内容を見る" : "変更を見る")}</summary>${psChanges(item.changes)}</details>
    ${oneSided ? "" : segBar(`data-ptb-at="${at}" data-ptb-do`, [["receive", esc(tr("Cloud の内容を使う"))], ["send", esc(tr("この PC の内容を残す"))], ["", esc(tr("あとで決める"))]], item.do, { label: name })}</li>`;
}

const psQuietRow = (item, at) => `<li class="ptb-row"><div class="ptb-line"><span class="ptb-name"><b>${esc(psName(item.key)[0])}</b>
  <small>${esc([psName(item.key)[1], item.state === "blocked" ? psWhy(item.why) : tr(PS_STATE[item.state])].filter(Boolean).join(" · "))}</small></span>
  ${item.shared && item.key ? iconBtn(I.trash, tr("「{0}」を Cloud から消す", { 0: psName(item.key)[0] }), `data-ptb-stop="${at}"`) : ""}</div></li>`;

function psBody(items) {
  const rows = items.map((item, at) => ({ item, at }));
  const group = ([title, states]) => {
    const mine = rows.filter(({ item }) => states.includes(item.state)).sort((a, b) => !a.item.cautions.length - !b.item.cautions.length || states.indexOf(a.item.state) - states.indexOf(b.item.state));
    if (!mine.length) return "";
    const several = mine.filter(({ item }) => item.state === "new").length > 1;
    return `<section class="ptb-group"><header><h4>${tr(title)}</h4>${several ? `<button type="button" class="btn sm" data-ptb-all>${tr("すべて選ぶ")}</button>` : ""}</header>
      ${states.includes("send") ? `<p class="sub">${tr("送る内容は、運営者が技術的には読める形で DayShirube Cloud に預かります。ほかの人の名前が入っていないかも確かめてください。")}</p>` : ""}
      <ul>${mine.map(({ item, at }) => psRow(item, at)).join("")}</ul></section>`;
  };
  const quiet = (title, states) => {
    const mine = rows.filter(({ item }) => states.includes(item.state));
    return mine.length ? `<details class="ptb-quiet"><summary>${tr(title, { count: mine.length })}</summary><ul>${mine.map(({ item, at }) => psQuietRow(item, at)).join("")}</ul></details>` : "";
  };
  const open = PS_GROUPS.map(group).join("");
  return `${open || `<p class="sub">${tr(items.length ? "受け取るものも、送るものもありません" : "そろえるものはまだありません")}</p>`}
    ${quiet("そろえられないもの {count} 件", ["blocked"])}${quiet("そろっているもの {count} 件", ["same", "past"])}`;
}

function portableSync() {
  const dialog = document.createElement("dialog");
  dialog.className = "ask ptb-dialog";
  dialog.setAttribute("aria-labelledby", "ptb-title");
  dialog.innerHTML = `<form method="dialog"><header class="ask-head"><h3 id="ptb-title">${tr("スキル・AIの約束・時間割をそろえる")}</h3>${closeBtn("data-ptb-close", { cls: "", escKey: true })}</header>
    <div class="ptb-body"></div><p class="ts-error" role="alert" hidden></p>
    ${askActions(tr("反映する"), { cancel: tr("閉じる"), attrs: "disabled" })}</form>`;
  document.body.append(dialog);
  const body = $(".ptb-body", dialog), problem = $("[role=alert]", dialog), go = $("button[value=ok]", dialog);
  let items = [], busy = false;
  const say = (text) => { problem.textContent = text; problem.hidden = !text; };
  const count = (what) => items.filter((x) => x.do === what).length;
  const button = () => {
    const take = count("receive"), give = count("send");
    go.disabled = busy || !(take + give);
    go.textContent = take && give ? tr("{0} 件を承認して受け取り、{1} 件を送る", { 0: take, 1: give })
      : take ? tr("{count} 件を承認して受け取る", { count: take }) : give ? tr("{count} 件を送る", { count: give }) : tr("反映する");
  };
  const look = async () => {
    const before = new Map(items.map((x) => [x.key + x.state + x.code, x.do]));     // what they chose stays while it is still the same thing
    busy = true;
    items = [];
    body.innerHTML = loadingShape("lines");
    button();
    try {
      items = (await api("/api/task-sync", { action: "portable-review" })).items.map((x) => ({ ...x, do: before.get(x.key + x.state + x.code) ?? PS_FIRST[x.state] ?? "" }));
      body.innerHTML = psBody(items);
    } catch (e) {
      body.innerHTML = "";
      say(e.code ? psWhy(e.code) : e.message);
    }
    busy = false;
    button();
  };
  const press = async (chosen) => {
    busy = true;
    say("");
    button();
    body.inert = true;
    go.textContent = tr("反映しています…");
    let failed = "";
    try {
      const done = await api("/api/task-sync", { action: "portable-apply", items: chosen.map((x) => ({ key: x.key, do: x.do, code: x.code })) });
      failed = done.results.filter((r) => !r.ok).map((r) => `${psName(r.key)[0]}: ${psWhy(r.why)}`).join("\n");
      if (done.data) apply(done.data, false);
    } catch (e) {
      failed = e.code ? psWhy(e.code) : e.message;
    }
    body.inert = false;
    tsLoad(true);
    if (!failed) toast(tr("反映しました"), "ok");
    if (!dialog.open) return failed && toast(failed, "err");
    if (!failed && chosen[0].do !== "stop") return dialog.close();
    await look();
    if (failed) say(failed);
  };
  dialog.addEventListener("change", (event) => {
    const at = event.target.dataset.ptbCheck;
    if (at === undefined) return;
    items[at].do = event.target.checked ? (items[at].state === "new" ? "send" : "receive") : "";
    button();
  });
  dialog.addEventListener("click", async (event) => {
    if (event.target.closest("[data-ptb-close]")) return dialog.close();
    if (busy) return;
    const side = event.target.closest("[data-ptb-do]"), stop = event.target.closest("[data-ptb-stop]");
    if (side) {
      items[side.dataset.ptbAt].do = side.dataset.ptbDo;
      segSelect(side.parentElement, "data-ptb-do", side.dataset.ptbDo);
      button();
    } else if (event.target.closest("[data-ptb-all]")) {
      dialog.querySelectorAll("[data-ptb-check]").forEach((box) => { if (items[box.dataset.ptbCheck].state === "new" && !box.checked) box.click(); });
    } else if (stop) {
      const item = items[stop.dataset.ptbStop];
      if (await askOk(tr("「{0}」を Cloud から消しますか？\nそれぞれの PC にあるものは残ります。", { 0: psName(item.key)[0] }), { ok: tr("消す"), danger: true }) && dialog.open && !busy) press([{ ...item, do: "stop" }]);
    }
  });
  dialog.addEventListener("submit", (event) => {
    if (event.submitter?.value !== "ok") return;
    event.preventDefault();
    if (!busy) press(items.filter((x) => x.do));
  });
  dialog.addEventListener("close", (event) => { if (event.target === dialog) dialog.remove(); });
  showDismissibleDialog(dialog);
  look();
}

document.addEventListener("click", (event) => { if (event.target.closest("[data-portable]")) portableSync(); });
