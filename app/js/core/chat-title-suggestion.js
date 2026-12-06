/* PC・スマホの会話名編集。提案は入力欄にだけ入れ、保存は本人が行う。 */
"use strict";

async function chatSuggestTitle(sid, field, button) {
  const before = field.value;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = tr("名前を考えています…");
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
    button.textContent = label;
  }
}
