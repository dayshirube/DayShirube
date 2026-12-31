/* DayShirube — チャットの生成 UI
 * AI が返事に次のコードブロックを書くと、chat-preview.js の「プレビュー ／ コード」の中で部品にする。
 *   型（JSON。見た目は本体とそろう）:
 *     ```compare  {"title": "…", "items": [{"name": "案A", "tag": "早い", "good": ["…"], "bad": ["…"], "note": "…", "pick": true, "send": "案Aで進めて"}]}
 *     ```timeline {"title": "…", "items": [{"when": "12/5", "title": "…", "note": "…", "state": "done|now|next"}]}
 *     ```stats    {"title": "…", "items": [{"label": "…", "value": "42", "unit": "件", "delta": "+3", "tone": "good|bad", "note": "…"}]}
 *     ```refs     {"title": "…", "items": [{"id": "1", "title": "…", "authors": "…", "year": "2024", "source": "誌名・サイト", "url": "https://…", "doi": "10.…", "note": "要点"}]}
 *     ```gallery  {"title": "…", "items": [{"src": "https://…/a.jpg", "alt": "…", "caption": "…", "source": "ページ名", "url": "https://…", "credit": "© …", "license": "CC BY 4.0"}]}
 *                 Each picture needs its source (url or source). One without it is not shown.
 *   自由（型に無い表現）:
 *     ```widget   HTML。DayShirube から切り離した枠（スクリプトだけ許す・外から読み込めない・フォームの送信と移動は止める）で動かす。
 *                 画面の色・書体を CSS の変数（--accent など）と基本の見た目として枠に渡し、高さは中身に合わせる。
 * 部品からの操作は「次の発言を返す」だけ（設計: ワークスペースの design/02_設計_部品から操作する生成UI.md）。
 *   - 比較のカードの「これにする」→ send の文（無ければ「〈name〉で進めて」）を送る。選択肢（chat-choices.js）と同じ扱い
 *   - 枠の中の DayShirube.draft(文) → 入力欄に下書きとして入れる（送信は本人）。押した直後だけ・1秒に1回・500字まで
 *   - 押せるのはいちばん新しい返事の部品だけ（styles.css の .answered・mobile.css の :has(~ 本人の発言)）。資料・書き出しには出さない
 * PC とスマホで違うところ（ボタンの形・入力欄への入れ方）は CW_HOST で差し替える（スマホは js/mobile/inline.js）。
 * 書き方は tools/parts/16_chat.py の CHAT_REPLY_FORMATS で AI に伝えている。 */
"use strict";

const CW_KINDS = { diagram: "構成図", compare: "比較", timeline: "流れ", stats: "数字", refs: "文献", gallery: "画像", widget: "画面" };
const CW_VARS = ["--page", "--surface", "--surface-2", "--ink", "--ink-2", "--ink-3", "--line", "--accent", "--accent-soft",
  "--good", "--warning", "--serious", "--critical", "--critical-soft", "--r-sm", "--r", "--r-lg", "--font", "--shadow-sm", "--shadow"];
const CW_DRAFT_MAX = 500;

// AI がバッククォート1つで部品を書いたとき（`compare … ` のように開いて閉じた）も部品にする。
// 行頭の `種類（compare・timeline・stats・map）で始まり、JSON の後に ` で閉じたものだけを ``` に直す。本物のコードの中は触らない
const CW_LOOSE = /^`(compare|timeline|stats|refs|gallery|map)[ \t]*\n?[ \t]*(\{[\s\S]*?\}|\[[\s\S]*?\])[ \t]*\n?[ \t]*`[ \t]*$/gm;
function cwLooseFence(text) {
  if (!text || !text.includes("`")) return text || "";
  return text.split(/(^```[^\n]*\n[\s\S]*?(?:^```[ \t]*$|(?![\s\S])))/m).map((part, i) => i % 2 ? part
    : part.replace(CW_LOOSE, (all, kind, json) => { try { JSON.parse(json); } catch { return all; } return "```" + kind + "\n" + json + "\n```"; })).join("");
}

// Share fence detection between the streaming source and both preview renderers.
function cwOpenFence(text) {
  let open = null, offset = 0;
  for (const line of String(text || "").split("\n")) {
    offset += line.length + 1;
    const [, mark, rest] = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line) || [];
    if (!mark) continue;
    if (!open) {
      if (mark[0] === "~" || !rest.includes("`")) open = { mark, offset, lang: rest.trim().split(/\s+/)[0].toLowerCase() };
    } else if (mark.startsWith(open.mark) && !rest.trim()) open = null;
  }
  return open;
}
function cwFenceOpen(text) { return !!cwOpenFence(text); }
// Mark the block being written, so that the finished ones can be drawn before the whole reply ends
function cwMarkWriting(root, text) {
  if (cwFenceOpen(text)) [...root.querySelectorAll("pre")].at(-1)?.setAttribute("data-writing", "");
}

// Recover an explicit end-of-reply choice list when the model omits the fence.
function chatPlainChoices(root) {
  const list = root.lastElementChild;
  if (!list?.matches("ul, ol") || list.children.length < 2 || list.children.length > 5) return;
  const prompt = list.previousElementSibling;
  const question = prompt?.textContent.trim() || "";
  if (!prompt?.matches("p, h1, h2, h3, h4, h5, h6") ||
      !/^(?:(?:次は)?どうしますか[？?]|ど(?:ちら|れ)を選びますか[？?]|what(?: would you like to do)? next\?|which (?:option )?would you like\?)$/i.test(question)) return;
  if (root.querySelector(".language-choices, .language-compare, .language-delegate, .cw-compare")) return;
  const items = [...list.children];
  if (items.some(item => !item.matches("li") || item.querySelector("a, button, code, img, input, ul, ol, pre, br, video, audio"))) return;
  const options = items.map(item => item.textContent.trim());
  if (options.some(option => !option || /[\r\n]/.test(option))) return;
  const pre = document.createElement("pre");
  const code = document.createElement("code");
  code.className = "language-choices";
  code.textContent = [question, ...options.map(option => "- " + option)].join("\n");
  pre.append(code);
  prompt.remove();
  list.replaceWith(pre);
}

// A background completion can produce a second reply with the same choices in a single turn.
const chatChoiceKeys = new Map();   // reply HTML → its choices: the whole conversation passes here for every few letters of a reply
function chatDistinctChoices(html, seen) {
  if (!seen || !/class="(?:chat|m)-choices"/.test(html)) return html;
  const known = chatChoiceKeys.get(html);
  if (known && new Set(known).size === known.length && !known.some(key => seen.has(key))) {
    known.forEach(key => seen.add(key));
    return html;
  }
  const template = document.createElement("template");
  template.innerHTML = html;
  let changed = false;
  const keys = [];
  for (const card of template.content.querySelectorAll(".chat-choices, .m-choices")) {
    const options = [...card.querySelectorAll("button.chat-choice, button.m-choice")].map(button => button.textContent);
    if (!options.length || card.closest("blockquote")) continue;
    const key = JSON.stringify([card.querySelector("p")?.textContent || "", options]);
    keys.push(key);
    if (seen.has(key)) {
      card.remove();
      changed = true;
    } else seen.add(key);
  }
  if (chatChoiceKeys.size >= 400) chatChoiceKeys.clear();
  chatChoiceKeys.set(html, keys);
  return changed ? template.innerHTML.trim() : html;
}

function cwParse(src) {
  let d;
  try { d = JSON.parse(src); } catch { throw new Error(tr("JSON を読めません")); }
  if (Array.isArray(d)) d = { items: d };
  const items = Array.isArray(d?.items) ? d.items.filter((x) => x && typeof x === "object") : [];
  if (!items.length) throw new Error(tr("items がありません"));
  return { title: String(d.title ?? ""), items };
}
const cwS = (v) => esc(String(v ?? ""));
const cwList = (a) => (Array.isArray(a) ? a : a ? [a] : []).map(String);
// 比較のカードから送る文
const cwSendText = (it) => String(it.send || "").trim() || tr("「{0}」で進めて", { 0: String(it.name ?? "") });

// act: 操作のボタンを出すか（チャットの返事だけ。資料・書き出しでは出さない）
function cwCompare({ items }, act) {
  return `<div class="cw-compare" style="--cw-n:${Math.min(items.length, 4)}">${items.map((it) => `
    <section class="cw-card${it.pick ? " pick" : ""}">
      <header><b>${cwS(it.name)}</b>${it.pick ? `<span class="cw-badge">${tr("おすすめ")}</span>` : ""}${it.tag ? `<span class="cw-tag">${cwS(it.tag)}</span>` : ""}</header>
      ${cwList(it.good).length ? `<ul class="cw-good">${cwList(it.good).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      ${cwList(it.bad).length ? `<ul class="cw-bad">${cwList(it.bad).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      ${it.note ? `<p class="sub">${cwS(it.note)}</p>` : ""}
      ${act ? `<div class="cw-act">${CW_HOST.pickButton(cwSendText(it))}</div>` : ""}
    </section>`).join("")}</div>`;
}
function cwTimeline({ items }) {
  const st = (s) => (["done", "now", "next"].includes(s) ? s : "next");
  return `<ol class="cw-timeline">${items.map((it) => `
    <li class="${st(it.state)}"><span class="cw-dot"></span><span class="cw-when">${cwS(it.when)}</span>
      <div><b>${cwS(it.title)}</b>${it.note ? `<div class="sub">${cwS(it.note)}</div>` : ""}</div></li>`).join("")}</ol>`;
}
function cwStats({ items }) {
  return `<div class="cw-stats">${items.map((it) => `
    <div class="cw-stat"><div class="cw-label">${cwS(it.label)}</div>
      <div class="cw-value">${cwS(it.value)}${it.unit ? `<small>${cwS(it.unit)}</small>` : ""}</div>
      ${it.delta ? `<div class="cw-delta ${it.tone === "bad" ? "bad" : it.tone === "good" ? "good" : ""}">${cwS(it.delta)}</div>` : ""}
      ${it.note ? `<div class="sub">${cwS(it.note)}</div>` : ""}</div>`).join("")}</div>`;
}

// Only web addresses open from a widget; anything else stays plain text.
const cwUrl = (u) => /^https?:\/\//i.test(String(u || "").trim()) ? String(u).trim() : "";
const cwHost = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
const cwOut = (url, text, cls = "") => url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer"${cls ? ` class="${cls}"` : ""}>${text}</a>` : text;

// Reference cards: numbered, so "[1]" in the reply can jump to its card (cwRefLinks).
function cwRefs({ items }) {
  return `<ol class="cw-refs">${items.map((it, k) => {
    const id = String(it.id ?? k + 1).replace(/^\[|\]$/g, "").trim() || String(k + 1);
    const url = cwUrl(it.url), doi = String(it.doi || "").replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").trim();
    const meta = [it.authors, it.year, it.source || (url ? cwHost(url) : "")].map((x) => String(x ?? "").trim()).filter(Boolean);
    return `<li class="cw-ref" data-cw-ref="${esc(id)}"><span class="cw-ref-n">${esc(id)}</span><div class="cw-ref-body">
      <b class="cw-ref-title">${cwOut(url, cwS(it.title || url || tr("（題名なし）")))}</b>
      ${meta.length ? `<div class="cw-ref-meta">${meta.map(esc).join(" · ")}</div>` : ""}
      ${it.note ? `<p class="cw-ref-note">${cwS(it.note)}</p>` : ""}
      ${doi ? `<div class="cw-ref-ids">${cwOut("https://doi.org/" + encodeURI(doi), "DOI " + esc(doi), "cw-ref-doi")}</div>` : ""}
    </div></li>`; }).join("")}</ol>`;
}
// Pictures with their source under each one. A picture without a source is not shown.
function cwGallery({ items }) {
  const imgSrc = (src) => typeof chatImageSrc === "function" ? chatImageSrc(String(src || ""), null) : cwUrl(src);
  return `<div class="cw-gallery">${items.map((it) => {
    const src = imgSrc(it.src), url = cwUrl(it.url), source = String(it.source || "").trim() || (url ? cwHost(url) : "");
    if (!src || !source) return `<div class="cw-fig cw-fig-missing">${typeof I === "object" ? I.alert : ""}<span>${src ? tr("出典がないため表示しません") : tr("画像を読めません")}</span>${it.alt || it.caption ? `<small>${cwS(it.alt || it.caption)}</small>` : ""}</div>`;
    const extra = [it.credit, it.license].map((x) => String(x ?? "").trim()).filter(Boolean);
    return `<figure class="cw-fig"><button type="button" class="chat-img-zoom cw-fig-img" data-img-zoom aria-label="${esc(tr("画像を拡大"))}"><img src="${esc(src)}" alt="${cwS(it.alt || it.caption)}" loading="lazy" referrerpolicy="no-referrer" data-fig-url="${esc(url || cwUrl(it.src))}"></button>
      <figcaption>${it.caption ? `<span>${cwS(it.caption)}</span>` : ""}<span class="cw-fig-src">${tr("出典：")}${cwOut(url, esc(source))}</span>${extra.length ? `<small>${extra.map(esc).join(" · ")}</small>` : ""}</figcaption></figure>`; }).join("")}</div>`;
}
// "[1]" in the same reply (outside code) becomes a button that jumps to that reference card.
function cwRefLinks(box, msg) {
  const md = msg?.querySelector(".chat-md"); if (!md) return;
  const ids = new Set([...box.querySelectorAll("[data-cw-ref]")].map((x) => x.dataset.cwRef));
  const walk = document.createTreeWalker(md, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.parentElement.closest("pre, code, a, button, .cpv") ? NodeFilter.FILTER_REJECT : /\[\d{1,3}\]/.test(n.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP });
  const nodes = []; while (walk.nextNode()) nodes.push(walk.currentNode);
  for (const node of nodes) {
    const parts = node.data.split(/(\[\d{1,3}\])/);
    if (!parts.some((p) => ids.has(p.slice(1, -1)) && /^\[\d+\]$/.test(p))) continue;
    const frag = document.createDocumentFragment();
    for (const p of parts) {
      const id = /^\[\d+\]$/.test(p) && p.slice(1, -1);
      if (id && ids.has(id)) { const b = document.createElement("button"); b.type = "button"; b.className = "cw-ref-jump"; b.dataset.cwJump = id; b.textContent = p; b.title = tr("文献 {0} へ", { 0: id }); frag.append(b); }
      else if (p) frag.append(p);
    }
    node.replaceWith(frag);
  }
}
document.addEventListener("click", (e) => {
  const b = e.target instanceof Element && e.target.closest("[data-cw-jump]"); if (!b) return;
  const card = b.closest(".chat-msg, .m-msg, .md-body")?.querySelector(`[data-cw-ref="${CSS.escape(b.dataset.cwJump)}"]`); if (!card) return;
  card.scrollIntoView({ block: "center", behavior: MOTION_REDUCE?.matches ? "auto" : "smooth" });
  card.classList.remove("flash"); void card.offsetWidth; card.classList.add("flash");
});

// プレビューの中身（chat-preview.js の cpvPreview から呼ぶ）。描くのは cwMount
function cwHtml(lang, src) {
  return `<div class="cw" data-cw="${esc(lang)}"><span class="sub">${lang === "widget" ? tr("返事が終わったら表示します") : tr("返信を作成中…")}</span></div>`;
}

// 型（compare・timeline・stats）を描く。チャットと資料（docs-widgets.js）で共通。act はチャットの返事のときだけ true
function cwFill(box, lang, src, errHint, act = false, draft = false) {
  if (lang === "diagram") {
    const diagram = document.createElement("ds-diagram");
    diagram.dataset.source = src;
    if (draft) diagram.dataset.draft = "";
    box.replaceChildren(diagram);
    return;
  }
  if (lang === "widget") { cwFrame(box, src); return; }
  try {
    const d = cwParse(src);
    const body = lang === "compare" ? cwCompare(d, act) : lang === "timeline" ? cwTimeline(d) : lang === "refs" ? cwRefs(d) : lang === "gallery" ? cwGallery(d) : cwStats(d);
    box.innerHTML = (d.title ? `<div class="cw-title">${esc(d.title)}</div>` : "") + body;
  } catch (e) {
    box.innerHTML = `<div class="cpv-err">${tr("{0}表示できませんでした（{1}）", { 0: typeof I === "object" ? I.alert : "", 1: esc(e.message) })}${errHint || ""}</div>`;
  }
}
// wait: the block is still being written. The choice buttons appear only once the whole reply has ended.
function cwMount(wrap, lang, src, wait) {
  const box = wrap.querySelector(".cw"); if (!box || (wait && !(lang === "diagram" && src.trim()))) return;
  cwFill(box, lang, src, tr("。「コード」で中身を見られます"), !!wrap.closest(".chat-msg.ai:not(.live)"), wait);
  cwMarkChosen(box, wrap.closest(".chat-msg"));
  if (lang === "refs") cwRefLinks(box, wrap.closest(".chat-msg"));
}
// この返事のあとの本人の発言（無ければ null）
function cwNextUser(msg, sel = ".chat-msg.user") {
  for (let n = msg?.nextElementSibling; n; n = n.nextElementSibling) if (n.matches?.(sel)) return n;
  return null;
}
// 選んで送ったカードに印を付ける（次の本人の発言が、そのカードの文と同じ）
function cwMarkChosen(box, msg) {
  const said = cwNextUser(msg)?.textContent.trim(); if (!said) return;
  for (const b of box.querySelectorAll(".cw-pick")) {
    if (b.dataset.chatChoice === said || b.dataset.hint === said) b.closest(".cw-card")?.classList.add("chosen");
  }
}

// 型の部品（compare・timeline・stats）を PNG にする（チャットの「画像コピー」）。白い背景・明るい配色。
// 部品の HTML と chat-widgets.css を SVG の foreignObject に入れて canvas に描く。「これにする」は外す。
// 色は今の画面の値（着せ替えのアクセントを残す）。暗い配色のときは styles.css の明るい値にアクセントだけ今の値
async function cwToPng(box, scale = 2) {
  const cs = getComputedStyle(document.documentElement);
  const dark = (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
  const cur = (v) => `${v}:${cs.getPropertyValue(v).trim()};`;
  const vars = dark ? (((await (await fetch("styles.css")).text()).match(/:root\s*\{([^}]*)\}/) || [])[1] || "") + cur("--accent") + cur("--accent-soft")
    : CW_VARS.map(cur).join("");
  const css = (await (await fetch("chat-widgets.css")).text()).split("/* 自由な画面 */")[0];
  const clone = box.cloneNode(true);
  clone.querySelectorAll(".cw-act").forEach((x) => x.remove());
  clone.querySelectorAll(".chosen").forEach((x) => x.classList.remove("chosen"));
  const pad = 16, w = Math.ceil(box.getBoundingClientRect().width) + pad * 2;
  const shot = document.createElement("div");
  shot.className = "cw-shot";
  shot.setAttribute("style", `${vars}color-scheme:light;box-sizing:border-box;width:${w}px;padding:${pad}px;background:#fff;color:var(--ink);font:14px/1.6 var(--font);`);
  const style = document.createElement("style");
  style.textContent = css.replace(/\/\*[\s\S]*?\*\//g, "") + ".cw-shot *{box-sizing:border-box}.cw-shot .sub{color:var(--ink-3);font-size:12px}";
  shot.append(style, clone);
  // 高さは画面の外に置いて測る（「これにする」を外した分だけ低くなる）
  const stage = document.createElement("div");
  stage.style.cssText = "position:fixed;left:-10000px;top:0;visibility:hidden";
  stage.appendChild(shot); document.body.appendChild(stage);
  const h = Math.ceil(shot.getBoundingClientRect().height);
  stage.remove();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(shot)}</foreignObject></svg>`;
  const img = new Image();
  await new Promise((ok, ng) => { img.onload = ok; img.onerror = () => ng(new Error(tr("画像の変換に失敗"))); img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg); });
  const cv = document.createElement("canvas"); cv.width = w * scale; cv.height = h * scale;
  const cx = cv.getContext("2d"); cx.fillStyle = "#fff"; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height);
  const blob = await new Promise((r) => cv.toBlob(r, "image/png")); if (!blob) throw new Error(tr("PNG を作れません"));
  return blob;
}

// ---- PC とスマホで違うところ（スマホは js/mobile/inline.js が差し替える） ----
const CW_HOST = {
  // 比較のカードのボタン。chat-choices.js と同じ data-chat-choice で送る（答えたあとは styles.css で押せなくなる）
  pickButton: (text) => `<button type="button" class="btn sm chat-choice cw-pick" data-chat-choice="${esc(text)}" title="${esc(text)}">${tr("これにする")}</button>`,
  // 枠からの下書きを、その返事の窓の入力欄に入れる
  async draft(frame, text) {
    const owner = () => frame.closest(".chat-msg.ai") || (typeof chatVisual !== "undefined" && chatVisual.sourceMessage(frame));
    const msg = owner(), pane = msg && msg.closest(".chat-main[data-pane]");
    if (!msg || !pane) { toast(tr("チャットの返事の中でだけ使えます"), "warn"); return; }
    if (cwNextUser(msg)) { toast(tr("いちばん新しい返事の中でだけ使えます"), "warn"); return; }
    const i = +pane.dataset.pane;
    await chatActivate(i);
    const ta = chatTa(i); if (!ta || CH.ap !== i) return;
    const original = ta.value, cur = original.trim();
    if (cur && cur !== text && !(await askOk(tr("入力欄の文を置き換えますか？") + "\n\n" + text))) return;
    if (CH.ap !== i || !frame.isConnected || owner() !== msg || cwNextUser(msg) || chatTa(i) !== ta || ta.value !== original) return;
    ta.value = text;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.focus();
    toast(tr("入力欄に入れました。確かめて送ってください"));
  },
};

// ---- 自由な画面（```widget）: 切り離した枠に、画面の色・書体を渡して動かす ----
// root: 枠に渡す :root の中身（変数と color-scheme）。省くと今の画面の値。渡すとき（docs-export.js）は明るい配色を渡す
function cwTheme(root) {
  if (root == null) {
    const cs = getComputedStyle(document.documentElement);
    const dark = (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
    root = CW_VARS.map((v) => `${v}:${cs.getPropertyValue(v).trim()};`).join("") + `color-scheme:${dark ? "dark" : "light"}`;
  }
  return `:root{${root}}
*{box-sizing:border-box}html,body{margin:0;background:transparent}
body{font:14px/1.6 var(--font);color:var(--ink);padding:2px}
h1,h2,h3{margin:0 0 8px;line-height:1.3}h1{font-size:20px}h2{font-size:18px}h3{font-size:16px}
p{margin:0 0 8px}.sub{color:var(--ink-3);font-size:12px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:var(--r);padding:14px}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.grid{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(160px,1fr))}
button,.btn{font:inherit;cursor:pointer;border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:var(--r-sm);padding:6px 12px}
button.primary,.btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
input,select,textarea{font:inherit;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:var(--r-sm);padding:6px 8px}
input[type=range]{accent-color:var(--accent);padding:0}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left}`;
}
// 枠の中身の HTML。外から読み込ませない（画像・書体は data: だけ）。フォームの送信も止める（枠に allow-forms を付けず、form-action も 'none'）。
// DayShirube の画面やデータには届かない（枠に allow-same-origin を付けない）。枠の中での移動は CSP では止められないので、cwFrame で移ったら枠を消す
// 枠の中には DayShirube.draft(文) だけを用意する（押した直後かどうかの印を一緒に送る。受け取る側で確かめる）
function cwDoc(src, root, controls = "") {
  const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";
  const api = `<script>window.DayShirube=Object.freeze({draft(t){parent.postMessage({cwDraft:String(t??"").slice(0,${CW_DRAFT_MAX}),act:!!(navigator.userActivation&&navigator.userActivation.isActive)},"*")}})<\/script>`;
  const fit = `<script>(()=>{const s=()=>parent.postMessage({cwH:Math.ceil(document.documentElement.getBoundingClientRect().height)},"*");
new ResizeObserver(s).observe(document.documentElement);addEventListener("load",s);s();})()<\/script>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">
<style>${cwTheme(root)}</style>${api}</head><body>${controls}${src}${fit}</body></html>`;
}
// Runs inside the sandbox. Retain ordinary calculation controls only. No text,
// credentials, hidden inputs, files, DOM fragments or executable state cross out.
function chatVisualControls() {
  const controls = () => Array.from(document.querySelectorAll("input,select")).filter(el =>
    ["range", "number", "checkbox", "radio", "color", "date", "month", "time", "select-one"].includes(el.type)).slice(0, 100);
  const field = el => ["checkbox", "radio"].includes(el.type) ? "checked" : el.type === "select-one" ? "selectedIndex" : "value";
  let restoring = false;
  function save(event) {
    if (restoring || !event.isTrusted || !controls().includes(event.target)) return;
    const data = controls().map(el => [el.type, el[field(el)]]);
    parent.postMessage({ cwFields: JSON.stringify(data) }, "*");
  }
  addEventListener("input", save, true);
  addEventListener("change", save, true);
  addEventListener("message", e => {
    if (e.source !== parent || typeof e.data?.cwRestore !== "string") return;
    let data;
    try { data = JSON.parse(e.data.cwRestore); } catch { return; }
    const list = controls();
    if (!Array.isArray(data) || list.length !== data.length) return;
    restoring = true;
    try {
      for (const [i, el] of list.entries()) {
        const pair = data[i], prop = field(el);
        if (!Array.isArray(pair) || pair[0] !== el.type || typeof pair[1] !== typeof el[prop] || el[prop] === pair[1]) continue;
        el[prop] = pair[1];
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    } finally { restoring = false; }
  });
}

function cwFrame(box, src) {
  const visual = typeof chpLoadVisual === "function" && box.closest(".chat-log .chat-msg.ai, .visual-body");
  const saved = visual && typeof chatVisual !== "undefined" && chatVisual.saved(box.querySelector("iframe.cw-frame") || box);
  const doc = cwDoc(src, undefined, visual ? `<script>(${chatVisualControls.toString()})()<\/script>` : "");
  const f = document.createElement("iframe");
  f.className = "cw-frame";
  f.setAttribute("sandbox", "allow-scripts");
  f.setAttribute("referrerpolicy", "no-referrer");
  f.title = tr("AI が作った画面");
  f.srcdoc = doc;
  CW_SRC.set(f, src);
  // 2回目の読み込み = 枠の中でほかのページへ移った（外へ文を持ち出せる道）。枠を消して知らせる
  let loads = 0;
  f.addEventListener("load", () => {
    if (++loads < 2) {
      const fields = visual && typeof chatVisual !== "undefined" && (chatVisual.saved(f) ?? saved);
      if (fields && f.isConnected) f.contentWindow.postMessage({ cwRestore: fields }, "*");
      return;
    }
    const n = document.createElement("div"); n.className = "cpv-err";
    n.textContent = tr("この画面がほかのページへ移ろうとしたので止めました");
    f.replaceWith(n);
  });
  box.replaceChildren(f);
}
// 明暗を切り替えたら、枠の中も色を合わせて描き直す（枠の外からは中に触れないので、作り直す）
const CW_SRC = new WeakMap();
function cwRetheme() {
  for (const f of document.querySelectorAll("iframe.cw-frame")) { const src = CW_SRC.get(f); if (src != null) cwFrame(f.parentElement, src); }
}
new MutationObserver(cwRetheme).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", cwRetheme);
// 枠からの知らせ: 高さ（cwH）と下書き（cwDraft）。届いた相手が本当にその枠かを確かめる
const CW_LAST_DRAFT = new WeakMap();
let CW_ASKING = false;   // 下書きの確認を出している間は、次を受け付けない
addEventListener("message", (e) => {
  const d = e.data; if (!d || typeof d !== "object") return;
  const fields = typeof chatVisual !== "undefined" && typeof d.cwFields === "string";
  if (!fields && typeof d.cwH !== "number" && typeof d.cwDraft !== "string") return;
  const f = [...document.querySelectorAll("iframe.cw-frame")].find((x) => x.contentWindow === e.source); if (!f) return;
  if (fields) { chatVisual.remember(f, d.cwFields); return; }
  if (typeof d.cwH === "number") { f.style.height = Math.max(60, Math.min(d.cwH + 4, 1600)) + "px"; return; }
  // 下書き: その枠の中で押した直後だけ・1秒に1回・500字まで・空は無視。
  // 押したかは枠の申告（偽れる）ではなく、この画面の側で確かめる。「押された」の印は画面全体で1つなので、
  // 枠が選ばれている（枠の中を押した）ことも見る（入力欄で打っている間に、ほかの枠から入れられないように）。
  // userActivation の無い古いブラウザだけ枠の申告を使う
  if (CW_ASKING || document.activeElement !== f) return;
  if (!(navigator.userActivation ? navigator.userActivation.isActive : d.act === true)) return;
  const now = Date.now(); if (now - (CW_LAST_DRAFT.get(f) || 0) < 1000) return;
  CW_LAST_DRAFT.set(f, now);
  const text = d.cwDraft.slice(0, CW_DRAFT_MAX).trim(); if (!text) return;
  CW_ASKING = true;
  Promise.resolve(CW_HOST.draft(f, text)).finally(() => { CW_ASKING = false; });
});
