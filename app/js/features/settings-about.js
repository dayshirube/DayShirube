/* PC の設定: インストール済みの版と、公開情報・問い合わせの入口。 */
"use strict";

function settingsAbout() {
  const version = D.bridge?.version;
  const site = uiLanguage === "en" ? "https://dayshirube.com/" : "https://dayshirube.com/ja/";
  const links = [
    ["公式サイト", "globe", site],
    ["プライバシーポリシー", "note", site + "privacy"],
    ["利用規約", "file", site + "terms"],
    ["お問い合わせ", "chat", SERVED ? "#/settings?tab=support" : site + "privacy#p10"],
  ];
  return `<section class="panel reveal" data-set-about>
    <div class="panel-head"><h2>${I.spark}DayShirube</h2>
      ${version ? `<span class="badge">${esc(tr("バージョン {0}", { 0: version }))}</span>` : ""}</div>
    ${links.map(([label, icon, url]) => {
      const attrs = url.startsWith("#") ? 'data-set-tab="support"' : 'target="_blank" rel="noopener noreferrer"';
      return `<a class="set-agent set-about-link" href="${url}" ${attrs}>
        ${I[icon]}<span>${esc(tr(label))}</span>${I.arrow}</a>`;
    }).join("")}
  </section>`;
}
