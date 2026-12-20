/* Release notes: one short article per version, read inside Settings → About (#/settings?tab=about&notes=<version>).
 * The articles ship with the app (app/releases/index.json and app/releases/<language>/<version>.md), so they work offline.
 * A version that is not installed yet is read from its GitHub release text, which the updater passes along. */
"use strict";

const RELEASES = { list: null, loading: null, text: {}, busy: {} };
const RELEASE_SEEN = "release-seen";
const RELEASE_PAGE = "https://github.com/dayshirube/DayShirube/releases";
const RELEASE_CHANGES = (version) => `https://github.com/dayshirube/DayShirube/blob/v${encodeURIComponent(version)}/CHANGELOG.md`;
const RELEASE_LIST_SHOWN = 5;   // longer lists fold the rest away; a single leftover line stays in view
const releaseLang = () => (!uiLanguage || uiLanguage === "ja" ? "ja" : "en");   // articles come in these two
const releaseNewer = (a, b) => {
  const [x, y] = [a, b].map((v) => String(v || "").split(".").map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};
const releaseHref = (version) => "#/settings?tab=about&notes=" + encodeURIComponent(version);
const releaseOpen = () => (route() === "settings" && setTab() === "about" ? new URLSearchParams(location.hash.split("?")[1] || "").get("notes") : null);

// One request, shared by everyone who asks while it is on its way
function releaseList() {
  if (RELEASES.list || !SERVED) return Promise.resolve(RELEASES.list);
  return RELEASES.loading ||= (async () => {
    let list = [];
    try { const r = await fetch("releases/index.json"); if (r.ok) list = await r.json(); } catch {}
    RELEASES.list = list;
    if (route() === "settings" && setTab() === "about") render(false);
    return list;
  })();
}

async function releaseText(version) {
  const key = `${releaseLang()}/${version}`;
  if (Object.hasOwn(RELEASES.text, key) || RELEASES.busy[key]) return;
  RELEASES.busy[key] = true;
  try { const r = await fetch(`releases/${key}.md`); RELEASES.text[key] = r.ok ? await r.text() : null; }
  catch { RELEASES.text[key] = null; }
  RELEASES.busy[key] = false;
  if (releaseOpen()) render(false);
}

// GitHub release text: English first, then "## 日本語". The download and checksum paragraph is of no use inside the app.
function releaseFromGitHub(body) {
  const [en, ja] = String(body || "").replace(/\r/g, "").split(/^##\s*日本語\s*$/m);
  return (releaseLang() === "ja" && ja ? ja : en).split(/\n{2,}/).filter((p) => !p.includes("SHA256SUMS")).join("\n\n").trim();
}

// The version the updater found, when it is newer than the one on screen
function releasePending() {
  const up = typeof APPUP !== "undefined" ? APPUP.data : null;
  return up?.version && releaseNewer(up.version, D.bridge?.version) ? { version: up.version, body: releaseFromGitHub(up.notes), pending: true } : null;
}

function releaseAll() {
  const next = releasePending(), lang = releaseLang();
  const own = (RELEASES.list || []).map((x) => ({ version: x.version, date: x.date, ...(x[lang] || x.en) }));
  return next ? [next, ...own.filter((x) => x.version !== next.version)] : own;
}

const releaseDate = (d) => new Date(d + "T00:00:00").toLocaleDateString(uiLocale(), { year: "numeric", month: "long", day: "numeric" });

// The row in Settings → About
function releaseRow() {
  if (!SERVED) return "";
  releaseList();
  const x = releaseAll()[0];
  return `<a class="set-agent set-about-link rel-row" href="${releaseHref(x?.version || D.bridge?.version || "")}" data-release-open>
    ${I.spark}<span>${esc(tr("リリースノート"))}${x ? `<small>${esc(x.pending ? tr("{0} の変更点を、更新の前に読めます", { 0: x.version }) : x.title)}</small>` : ""}</span>${I.arrow}</a>`;
}

// Articles are written as plain lists, so the same text also works as the GitHub release text.
function releaseFold(html, version) {
  const box = document.createElement("template");
  box.innerHTML = html;
  for (const list of [...box.content.children].filter((el) => el.matches("ul"))) {
    const rest = [...list.children].slice(RELEASE_LIST_SHOWN);
    if (rest.length < 2) continue;
    const more = document.createElement("details"), label = document.createElement("summary"), tail = document.createElement("ul");
    more.className = "rel-fold";
    more.dataset.detailKey = `release:${version}:` + box.content.querySelectorAll(".rel-fold").length;
    label.textContent = tr("ほか {0} 件", { 0: rest.length });
    tail.append(...rest);
    more.append(label, tail);
    list.after(more);
  }
  return box.innerHTML;
}

function releaseArticle(x) {
  const key = `${releaseLang()}/${x.version}`;
  let md = x.body;
  if (!x.pending) {
    if (!Object.hasOwn(RELEASES.text, key)) { releaseText(x.version); return `<p class="sub">${tr("読み込んでいます…")}</p>`; }
    md = RELEASES.text[key];
  }
  if (!md) return `<p class="sub">${tr("この版の記事を読み込めませんでした")}</p>`;
  // Pictures come from the guide. Text from GitHub gets none: the page must not call other servers.
  return releaseFold(DOMPurify.sanitize(marked.parse(md.replaceAll("](../../guide/", "](guide/"), { gfm: true, breaks: false }),
    { FORBID_TAGS: ["style", "form", "input", "button", "iframe", ...(x.pending ? ["img", "video", "audio", "picture", "svg"] : [])], FORBID_ATTR: ["style"] }), x.version);
}

function releaseNotesView(want) {
  releaseList();
  const back = `<a class="rel-back" href="#/settings?tab=about" data-release-open>${I.arrow}${esc(tr("アプリ情報"))}</a>`;
  const all = releaseAll();
  if (!RELEASES.list) return `<div class="rel" data-releases>${back}<p class="sub">${tr("読み込んでいます…")}</p></div>`;
  const x = all.find((v) => v.version === want) || all[0];
  if (!x) return `<div class="rel" data-releases>${back}<p class="sub">${tr("この版の記事を読み込めませんでした")}</p></div>`;
  const i = all.indexOf(x), older = all[i + 1], installed = D.bridge?.version;
  const tag = (v) => v.pending ? `<em class="rel-tag new">${esc(tr("更新できます"))}</em>` : v.version === installed ? `<em class="rel-tag">${esc(tr("使用中"))}</em>` : "";
  const rail = all.map((v) => `<a href="${releaseHref(v.version)}" data-release-open class="${v === x ? "on" : ""}"${v === x ? ' aria-current="page"' : ""}>
      <b>${esc(v.version)}</b>${tag(v)}${v.date ? `<small>${esc(releaseDate(v.date))}</small>` : ""}</a>`).join("");
  return `<div class="rel" data-releases>${back}
    <div class="rel-cols">
      <article class="panel rel-article" data-release="${esc(x.version)}">
        <header class="rel-hero">
          <span class="rel-aurora" aria-hidden="true"></span>
          <p class="rel-meta"><b>${esc(x.version)}</b>${x.date ? `<time datetime="${esc(x.date)}">${esc(releaseDate(x.date))}</time>` : ""}${tag(x)}</p>
          <h1>${esc(x.title || tr("DayShirube {0} の変更点", { 0: x.version }))}</h1>
          ${x.summary ? `<p class="rel-lead">${esc(x.summary)}</p>` : ""}
          ${x.pending && APPUP.data.phase === "available" ? `<button type="button" class="btn primary" data-app-update-install>${I.refresh}${esc(tr("{0} に更新する", { 0: x.version }))}</button>` : ""}
        </header>
        <div class="md-body rel-body">${releaseArticle(x)}</div>
        <a class="rel-all" href="${RELEASE_CHANGES(x.version)}" target="_blank" rel="noopener noreferrer">${esc(tr("すべての変更を GitHub で見る"))}${I.arrow}</a>
        ${older ? `<a class="rel-next" href="${releaseHref(older.version)}" data-release-open><span><small>${esc(tr("前の版"))}　${esc(older.version)}</small><b>${esc(older.title)}</b></span>${I.arrow}</a>` : ""}
      </article>
      <nav class="rel-rail" aria-label="${esc(tr("版の一覧"))}">${rail}
        <a class="rel-more" href="${RELEASE_PAGE}" target="_blank" rel="noopener noreferrer">${esc(tr("それより前の版"))}${I.arrow}</a></nav>
    </div></div>`;
}

// Moving between articles repaints only the page, like the settings tabs; Back returns to the previous one.
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("a[data-release-open]");
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  if (route() !== "settings") { location.hash = a.getAttribute("href"); return; }
  if (a.getAttribute("href") !== location.hash) history.pushState(history.state, "", a.getAttribute("href"));
  render(false); window.scrollTo(0, 0);
});

// Once after an update, say what is new. A browser seen for the first time only remembers the version.
// Another notice on screen comes first; the news then waits for the next start.
async function releaseWelcome() {
  const now = D.bridge?.version, remember = () => { try { localStorage.setItem(RELEASE_SEEN, now); } catch {} };
  if (!now) return;
  let seen = null;
  try { seen = localStorage.getItem(RELEASE_SEEN); } catch { return; }
  if (!seen || !releaseNewer(now, seen) || releaseOpen()) return remember();
  await releaseList();
  const x = releaseAll().find((v) => v.version === now);
  if (x && SRVUP.el) return;
  if (x) appUpdateNews(x);
  if (x || RELEASES.list?.length) remember();
}
if (SERVED && !document.documentElement.hasAttribute("data-column-frame") && ["localhost", "127.0.0.1"].includes(location.hostname)) {
  document.addEventListener("DOMContentLoaded", () => setTimeout(releaseWelcome, 1200));   // by then every script of the page has run
}
