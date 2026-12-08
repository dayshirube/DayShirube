/* DayShirube — 今の画面について、チャットに下書きを作る。 */
"use strict";

// 今の画面を持つパック（入れて使っているもの）
function packAiOf(r) {
  return (D.packs || []).find((p) => p.enabled && [...(p.routes || []), ...(p.screens || []).map((s) => s.route)].includes(r)) || null;
}

function screenAiTitle(r) {
  if (r === "settings") return tr("設定");
  if (r === "start") return tr("はじめに");
  const group = NAV_ALIAS[r];
  const sub = NAV_SUBS[group]?.find(([name]) => name === r)?.[1];
  const label = $(`#nav a[data-route="${group || r}"] span`)?.textContent.trim();
  return (label && sub && label !== tr(sub) ? `${label} · ${tr(sub)}` : label || (sub && tr(sub)))
    || $("#view h1")?.textContent.trim() || r;
}

function packAiDraft(p, screen) {
  return [tr("「{0}」パックについて（画面: {1}）。", { 0: p.name, 1: screen }),
    p.skills?.length ? tr("パックのスキル（{0}）とルールを見てから答えてください。", { 0: p.skills.join("・") }) : ""].filter(Boolean).join("\n") + "\n";
}

function screenAiOpen() {
  const r = $("#view").dataset.route;
  if (!r || r === "chat") return;
  const p = packAiOf(r), screen = screenAiTitle(r);
  chatOpenDraft(p ? packAiDraft(p, screen) : tr("「{0}」の画面について。", { 0: screen }) + "\n");
}

// ワークスペースの新しい会話に下書きを置く。元の会話の本文・添付はその会話に残す。
async function chatOpenDraft(draft, { images = [], open = true, valid = () => true, proj = "", task = null, title } = {}) {
  if (!SERVED) { toast(tr("チャットは serve 経由（http://localhost:8765）で使えます"), "err"); return false; }
  if (!await chatPanelCanSwitch() || !valid()) return false;
  if (images.length && !chatAgent(chatNewAgentId()).images) throw Error(tr("チャットで画像を送れるAIを選んでください"));
  const busy = p => chatRuns().some(r => r.msgs === p.msgs) || !!chatSess(p.cur)?.running;
  let i = CH.panes.findIndex(p => !p.cur && !p.msgs.length && !p.draft && !p.imgs.length && !p.files.length && !busy(p));
  if (i < 0 && CH.panes.length < CHAT_MAX_PANES) i = CH.panes.length;
  // 窓が埋まっていても、終了した会話は下書きを保存してから入れ替えられる。
  const canReplace = p => p.cur && !busy(p);
  if (i < 0) i = canReplace(CH.panes[CH.ap]) ? CH.ap : CH.panes.findIndex(canReplace);
  if (i < 0) {
    toast(tr("チャットの窓を1つ空けてから、もう一度お試しください"), "warn");
    return false;
  }
  if (CH.panes[i]) chatStash(CH.panes[i]);
  const pane = chatPane({ proj: proj || "", task: task || null, title, agent: CH.agent, draft, imgs: images, draftSlot: "screen:" + aiRequestId() });
  CH.panes[i] = pane;
  CH.ap = i;
  chatStash(pane);
  chatSavePanes();
  if (open) await chatShowDraft(pane);
  return pane;
}

async function chatShowDraft(pane) {
  if (!CH.panes.includes(pane) || pane.cur) return;
  await chatActivate(CH.panes.indexOf(pane));
  if (CH.panes[CH.ap] !== pane) return;
  if (route() === "chat") render(false);
  else location.hash = "#/chat";
  await new Promise(resolve => requestAnimationFrame(resolve));
  const ta = chatTa(CH.panes.indexOf(pane));
  if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); chatGrow(ta); }
}

function screenAiPaint() {
  const b = $("#packAiBtn"); if (!b) return;
  const r = $("#view").dataset.route;
  b.hidden = !SERVED || !r || r === "chat";
  if (!b.hidden) {
    const label = tr("「{0}」について AI と話す", { 0: packAiOf(r)?.name || screenAiTitle(r) });
    b.title = label;
    b.setAttribute("aria-label", label);
  }
}

(() => {
  const b = document.createElement("button");
  b.type = "button"; b.id = "packAiBtn"; b.className = "pack-ai-fab"; b.hidden = true;
  b.innerHTML = I.spark;
  b.addEventListener("click", screenAiOpen);
  $("#view").after(b);
  Bridge.on("render", screenAiPaint);
})();
