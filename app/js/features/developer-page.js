/* DayShirube — 開発者ページ。パックの作者名を押すと、その人のプロフィールと置き場に出ているパックを開く。
 * 中身は置き場（catalog.json）の developers と、パックの author_id（tools/pack_catalog.py・docs/packs.md の「開発者ページ」）。
 * author_id の無い古い置き場は、作者名が同じパックをまとめる。設定の開発者プロフィールから自分のページも見られる。
 * ワークスペースの packs/ にある同じ作者のパック（置き場に無いもの）は「手元のパック」として下に並べる（この PC だけに見える）。 */
"use strict";

const developerMatch = (p, id, name) => id ? p.author_id === id : (!p.author_id && name && p.author === name);

function developerPacks(id, name) {
  return (PACK_CAT.data?.packs || []).filter((p) => developerMatch(p, id, name));
}

function developerLocalPacks(id, name, published) {
  const ids = new Set(published.map((p) => p.id));
  return (D.packs || []).filter((p) => !p.official && !ids.has(p.id) && developerMatch(p, id, name));
}

function developerInfo(id, name) {
  const dev = id && (PACK_CAT.data?.developers || []).find((d) => d.id === id);
  if (dev) return dev;
  const first = developerPacks(id, name)[0] || developerLocalPacks(id, name, [])[0];
  const me = developerSelf(id, name || first?.author);
  if (me) return { id, name: me.author || name, icon: me.author_icon || "", bio: me.bio || "", links: me.links || [] };
  return { id, name: name || first?.author || id, icon: first?.author_icon || "", bio: "", links: [] };
}

// 自分のプロフィール（D.developer_profile）と同じ作者なら、それを返す（256px のアイコン・ひとこと・リンクを使う）
function developerSelf(id, name) {
  const me = D.developer_profile;
  if (!me) return null;
  return (id ? me.id === id : (name && me.author === name)) ? me : null;
}

const developerLinkLabel = (url) => url.replace(/^https:\/\/(www\.)?/, "").replace(/\/$/, "");

function developerPageHtml(dev, items, local, self) {
  const links = (dev.links || []).filter((u) => /^https:\/\//.test(u))
    .map((u) => `<a class="pk-action" href="${esc(u)}" data-read-page target="_blank" rel="noopener">${I.link}${esc(developerLinkLabel(u))}</a>`).join("");
  // ページの中のカードには作者を出さない（同じ人なので）
  const cards = items.map((item) => packCard({
    item: { ...item, hideDeveloper: true }, icon: item.id, kind: "catalog",
    meta: [item.version && "v" + item.version, item.catalog].filter(Boolean).map(esc).join(" · "),
  }));
  const localCards = local.map((item) => packCard({ item: { ...item, hideDeveloper: true }, icon: item.id, meta: item.version ? esc("v" + item.version) : "" }));
  const empty = `<p class="sub">${tr(self ? "置き場に出しているパックはまだありません。" : "置き場に出ているパックはありません。")}</p>`;
  return `<div class="task-top"><span class="task-id">${tr("開発者")}</span></div>
    <div class="dev-page">
      <header class="dev-head">${developerAvatar(dev.name, dev.icon)}
        <div><h2 class="d-title">${esc(dev.name || tr("開発者"))}</h2>${dev.id ? `<p class="sub" dir="ltr">@${esc(dev.id)}</p>` : ""}</div>
      </header>
      ${dev.bio ? `<p class="dev-bio">${esc(dev.bio)}</p>` : ""}
      ${links ? `<div class="dev-links">${links}</div>` : ""}
      ${packSection("公開しているパック", cards, { empty })}
      ${localCards.length ? packSection("手元のパック", localCards, { lead: "この PC の packs/ にあるパックです。置き場に出すまでほかの人には見えません。" }) : ""}
    </div>`;
}

// self: 設定から自分のページを見るときのプロフィール（置き場に載る前でも、手元の内容で見せる）
async function openDeveloperPage(id, name, from, self = null) {
  if (SERVED && !PACK_CAT.loaded) await packCatalogLoad(false);
  const dev = self ? { id: self.id, name: self.author || self.id, icon: self.author_icon, bio: self.bio, links: self.links } : developerInfo(id, name);
  const who = [dev.id || id, self ? self.author : name];
  const items = developerPacks(...who);
  openDrawer(developerPageHtml(dev, items, developerLocalPacks(...who, items), !!self), false, { center: true, from });
}

document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-pk-dev]"); if (!b) return;
  e.preventDefault();
  openDeveloperPage(b.dataset.pkDev, b.dataset.pkDevName, b);
});
