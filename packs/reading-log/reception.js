/* Links to look for what other readers say about a book. */
window.ReadingReception = (() => {
  "use strict";
  // 本体の内部ではなく部品（DSUI）の約束を使う（docs/packs.md の「部品（pack-ui）」）
  const {t: tr, esc} = DSUI;
  const t = (key, values) => esc(tr(key, values));
  function link(url, label) {
    return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}<span aria-hidden="true">↗</span></a>`;
  }
  function section(book) {
    const keyword = book.isbn || book.title;
    const bookmeter = link("https://bookmeter.com/search?" + new URLSearchParams({keyword}), t("読書メーターで探す"));
    const booklog = link("https://booklog.jp/search?" + new URLSearchParams({keyword, service_id:"1"}), t("ブクログで探す"));
    return `<section class="rl-ed-section rl-reception">
      <h4>${t("ほかの読者の感想")}</h4>
      <div class="rl-reception-links">${bookmeter}${booklog}</div></section>`;
  }
  return {section, bind() {}};
})();
