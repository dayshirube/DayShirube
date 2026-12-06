/* 狭い幅（サイドバーが下のタブになる 860px 以下）では、検索欄の案内を「検索」だけにする（長い案内が途中で切れないように）。
 * 言語の切り替え（i18n.js の setUiLanguage）で案内が書き戻されたときも、合わせ直す。 */
(() => {
  const input = document.getElementById("search");
  if (!input) return;
  const narrow = matchMedia("(max-width: 860px)");
  const want = () => narrow.matches ? tr("検索") : tr("検索（Enter で会話・メモ・資料も）");
  const fit = () => { const text = want(); if (input.placeholder !== text) input.placeholder = text; };
  narrow.addEventListener("change", fit);
  new MutationObserver(fit).observe(input, { attributes: true, attributeFilter: ["placeholder"] });
  fit();
})();
