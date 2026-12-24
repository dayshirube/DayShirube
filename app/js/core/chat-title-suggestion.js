/* PC・スマホの会話名編集。提案は入力欄にだけ入れ、保存は本人が行う。 */
"use strict";

async function chatSuggestTitle(sid, field, button) {
  const before = field.value;
  const html = button.innerHTML, label = button.getAttribute("aria-label");   // the phone shows an icon only
  button.disabled = true;
  if (label === null) button.textContent = tr("名前を考えています…");
  else { button.innerHTML = '<i class="m-spin" aria-hidden="true"></i>'; button.setAttribute("aria-label", tr("名前を考えています…")); }
  try {
    const result = await api("/api/chat", { action: "suggest-title", session: sid });
    if (!field.isConnected || field.value !== before) return;
    if (!result.title) throw new Error(tr("名前の候補を作れませんでした"));
    field.value = result.title;
    field.focus();
    field.select();
  } catch (error) {
    if (button.isConnected) toast(error.message);
  } finally {
    button.disabled = false;
    button.innerHTML = html;
    if (label !== null) button.setAttribute("aria-label", label);
  }
}
