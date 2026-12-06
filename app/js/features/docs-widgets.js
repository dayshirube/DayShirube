/* DayShirube — 資料の生成 UI と本文の札
 * 資料（Markdown）でも、チャットと同じ表示にする。
 *   - ```compare・```timeline・```stats → 部品（chat-widgets.js の cwFill）。```widget → 切り離した枠で動く画面
 *   - 注記（> [!WARNING] など）・タスクの番号・コードの書式のパス（chat-inline.js）
 * パスの相対は、資料の一覧に同じ末尾のファイルがあればそれを、無ければ資料のフォルダからたどる。
 * 渡すとき（HTML・PDF）は docExportBody（docs-export.js）が札を文字に戻し、部品の見た目（chat-widgets.css）を入れる。 */
"use strict";

function docWidgets(body, path) {
  for (const code of body.querySelectorAll("pre > code")) {
    const lang = ((code.className.match(/language-([\w-]+)/) || [])[1] || "").toLowerCase();
    if (!CW_KINDS[lang]) continue;
    const box = document.createElement("div");
    box.className = "cw md-cw";
    code.parentElement.replaceWith(box);
    cwFill(box, lang, code.textContent.replace(/\n$/, ""));
  }
  cinAlerts(body);
  cinPaths(body, "", (src) => docPathResolve(path, src));
  cinTasks(body);
}

function docPathResolve(path, src) {
  if (src.startsWith("/")) return src;
  const hit = (DOCS.list || []).find((d) => d.path.endsWith("/" + src));
  return hit ? hit.path : resolveRel(path, src);
}
