/* ほかの読者の感想を探す入口と、新聞・雑誌に載った書評（版元ドットコムの情報。本を探して登録したときに保存）。 */
window.ReadingReception = (() => {
  "use strict";
  // 本体の内部ではなく部品（DSUI）の約束を使う（docs/packs.md の「部品（pack-ui）」）
  const {t: tr, esc} = DSUI;
  const t = (key, values) => esc(tr(key, values));
  function link(url, label) {
    return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}<span aria-hidden="true">↗</span></a>`;
  }
  function press(book) {
    const reviews = book.pressReviews || [];
    if (!reviews.length) return "";
    return `<div class="rl-reception-press"><p>${t("新聞・雑誌の書評")}<small>${t("出典 openBD（版元ドットコム）")}</small></p>
      <ul>${reviews.map(r => {
        const label = esc([r.source, r.reviewer].filter(Boolean).join("　"));
        return `<li>${r.link ? link(r.link, label) : `<span>${label}</span>`}${r.date ? `<time datetime="${esc(r.date)}">${esc(r.date.replaceAll("-", "/"))}</time>` : ""}</li>`;
      }).join("")}</ul></div>`;
  }
  function section(book) {
    const keyword = book.isbn || book.title;
    const bookmeter = link("https://bookmeter.com/search?" + new URLSearchParams({keyword}), t("読書メーターで探す"));
    const booklog = link("https://booklog.jp/search?" + new URLSearchParams({keyword, service_id:"1"}), t("ブクログで探す"));
    return `<section class="rl-ed-section rl-reception">
      <h4>${t("ほかの読者の感想")}</h4>
      <div class="rl-reception-links">${bookmeter}${booklog}</div>${press(book)}</section>`;
  }
  return {section, bind() {}};
})();
