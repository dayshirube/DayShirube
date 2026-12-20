/* PC settings: the installed version, licenses, and the public pages (opened inside the app). */
"use strict";

function settingsAbout() {
  const notes = releaseOpen();
  if (notes !== null && SERVED) return releaseNotesView(notes);
  const version = D.bridge?.version;
  const site = uiLanguage === "en" ? "https://dayshirube.com/" : "https://dayshirube.com/ja/";
  const links = [
    ["公式サイト", "globe", site],
    ["プライバシーポリシー", "note", site + "privacy"],
    ["利用規約", "file", site + "terms"],
  ];
  // Opened as a plain file, the support tab cannot run, so keep the contact section of the policy reachable.
  if (!SERVED) links.push(["お問い合わせ", "chat", site + "privacy#p10"]);
  return `<section class="panel reveal" data-set-about>
    <div class="panel-head"><h2>${I.spark}DayShirube</h2>
      <span class="set-agent-act">${SERVED ? appUpdateButton() : ""}${version ? `<span class="badge">${esc(tr("バージョン {0}", { 0: version }))}</span>` : ""}</span></div>
    ${releaseRow()}
    ${links.map(([label, icon, url]) => `<a class="set-agent set-about-link" href="${url}" target="_blank" rel="noopener noreferrer" data-about-page>
        ${I[icon]}<span>${esc(tr(label))}</span>${I.arrow}</a>`).join("")}
    <a class="set-agent set-about-link" href="#/start">${I.target}<span>${esc(tr("はじめに（初回の設定）"))}</span>${I.arrow}</a>
    ${SERVED ? `<button type="button" class="set-agent set-about-link" data-about-licenses>
        ${I.book}<span>${esc(tr("ライセンス"))}</span>${I.arrow}</button>` : ""}
    ${SERVED ? appRestoreRow() : ""}
  </section>`;
}

// Show the public pages over the settings; a modified click still goes to the browser.
document.addEventListener("click", (e) => {
  const el = e.target instanceof Element && e.target; if (!el || !SERVED) return;
  if (el.closest("[data-about-licenses]")) { openLicenses(); return; }
  const a = el.closest("a[data-about-page]");
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  chatOpenWeb(new URL(a.href), a.querySelector("span").textContent, a);
});
