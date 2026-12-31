/* Bridge — チャットの画像・出典・引用 */
"use strict";

const chatRawImage = (path) => "/api/raw?chat=1&path=" + encodeURIComponent(path);

function chatLocalFile(src, cwd) {
  if (src.startsWith("//") || /^[\w+.-]+:/.test(src) || (!src.startsWith("/") && !cwd)) return null;
  try {
    const base = cwd?.split("/").map(encodeURIComponent).join("/") || "";
    const url = new URL(src, "file://" + base.replace(/\/$/, "") + "/");
    return url.protocol === "file:" && !url.host ? { path: decodeURIComponent(url.pathname), hash: url.hash } : null;
  } catch {
    return null;
  }
}

function chatImageSrc(src, cwd) {
  if (/^https?:\/\//i.test(src) || /^data:image\/(png|jpeg|gif|webp);base64,/i.test(src)) return src;
  const file = chatLocalFile(src, cwd);
  return file ? chatRawImage(file.path) : null;
}

// Every link to a file on this PC is handled here. Left as a plain link, it would replace the whole app with an error page.
function chatSourceLink(link, cwd) {
  const href = link.getAttribute("href");
  const cited = /^出典\s*[:：]/.test(link.textContent.trim());
  if (cited) link.classList.add("chat-source");
  if (/^(https?:\/\/|\/\/)/i.test(href)) {
    if (!cited) return;
    link.target = "_blank";
    link.rel = "noopener";
    if (chatWebUrl(href)) {
      const group = document.createElement("span");
      group.className = "chat-source-web";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "chat-source-open";
      button.setAttribute("aria-label", tr("{0}を右で開く", { 0: link.textContent.trim() }));
      button.textContent = tr("右で開く");
      link.replaceWith(group);
      group.append(link, button);
    }
    return;
  }
  // Pictures and videos already point to the app's own address (chatMediaLinks); "/#/…" is a screen of the app.
  if (!SERVED || !href || href.startsWith("#") || link.dataset.chatImage || link.target) return;
  const file = chatLocalFile(href, cwd);
  if (!file || file.path === "/") return;
  const path = file.path.replace(/:\d+$/, "");

  const button = document.createElement("button");
  button.type = "button";
  button.className = cited ? "chat-source" : "chat-source chat-link";
  if (CHAT_DOC_RE.test(path)) {
    button.dataset.doc = path;
    if (file.hash) button.dataset.hash = safeDecode(file.hash.slice(1));
    button.title = tr("資料を開く") + "\n" + path;
  } else {   // folders and formats the viewer cannot show
    button.dataset.copy = path;
    button.dataset.copyMsg = tr("パスをコピーしました");
    button.title = path + tr("（ここでは開けない形式。押すとパスをコピー）");
  }
  button.append(...link.childNodes);
  link.replaceWith(button);
}

function chatImageZoomButton(label) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "chat-img-zoom chat-inline-image";
  button.setAttribute("data-img-zoom", "");
  button.setAttribute("aria-label", label ? tr("{0}を拡大", { 0: label }) : tr("画像を拡大"));
  button.title = tr("画像を拡大");
  return button;
}

function chatReplyImages(root, cwd) {
  for (const img of root.querySelectorAll("img[src]")) {
    const src = chatImageSrc(img.getAttribute("src"), cwd);
    if (!src) {
      img.replaceWith(img.alt || tr("画像"));
      continue;
    }
    img.src = src;
    img.referrerPolicy = "no-referrer";
    img.loading = "lazy";
    if (img.closest("a")) {
      img.dataset.chatImage = "";
    } else if (!img.closest("button")) {
      const zoom = chatImageZoomButton(img.alt);
      const web = /^https?:\/\//i.test(src) && !img.closest(".cpv, .cw");
      const cite = web ? chatImageCredit(img) : null;
      img.replaceWith(zoom);
      zoom.append(img);
      if (web) chatImageFigure(zoom, img, src, cite);
    }
  }
  chatImageLines(root);
}

// A picture written right after a sentence starts on its own line. Inline, the last words of the sentence would sit
// beside it. Pictures written side by side stay so, and so does a picture with its name in a table cell.
function chatImageLines(root) {
  const beside = (from, step) => {
    for (let node = from[step]; node; node = node[step]) {
      if (node.nodeName === "BR" || node.querySelector?.("img")) return false;
      if (/[\p{L}\p{N}]/u.test(node.textContent)) return true;
    }
    return false;
  };
  for (const zoom of root.querySelectorAll("button.chat-inline-image")) {
    if (zoom.closest("td, th, .cpv, .cw")) continue;
    const box = zoom.closest(".chat-fig") || zoom;
    if (beside(box, "previousSibling")) box.before(document.createElement("br"));
    if (beside(box, "nextSibling")) box.after(document.createElement("br"));
  }
}

// A picture from the web always shows where it came from: the source the reply gave (a title, or an
// "出典：" link right after it), or at least the site that serves it. Spans, because a figure may sit inside a paragraph.
function chatImageCredit(img) {
  const title = (img.getAttribute("title") || "").trim();
  img.removeAttribute("title");
  let next = img.nextSibling;
  while (next && (next.nodeType === Node.TEXT_NODE && !next.data.trim() || next.nodeName === "BR")) next = next.nextSibling;
  if (next?.nodeName === "A" && /^出典\s*[:：]/.test(next.textContent.trim())) return { link: next };
  return title ? { text: title.replace(/^出典\s*[:：]\s*/, "") } : null;
}
function chatImageFigure(zoom, img, src, cite) {
  const fig = document.createElement("span");
  fig.className = "chat-fig";
  zoom.replaceWith(fig);
  fig.append(zoom);
  const cap = document.createElement("span");
  cap.className = "chat-fig-cap";
  const host = (() => { try { return new URL(src).hostname.replace(/^www\./, ""); } catch { return ""; } })();
  if (cite?.link) {
    cite.link.previousSibling?.nodeName === "BR" && cite.link.previousSibling.remove();
    cap.append(cite.link);
  } else {
    cap.append(cite?.text ? tr("出典：") + cite.text : tr("画像：{0}", { 0: host }));
    if (!cite?.text) cap.classList.add("auto");
  }
  img.dataset.figUrl = src;
  fig.append(cap);
}
// A web picture that cannot be loaded becomes a link to it instead of a broken image.
document.addEventListener("error", (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.closest(".chat-fig, .cw-fig")) return;
  const url = img.dataset.figUrl || img.src;
  const a = document.createElement("a");
  a.className = "chat-fig-broken"; a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
  a.textContent = tr("画像を読み込めませんでした（元のページを開く）");
  (img.closest(".chat-img-zoom") || img).replaceWith(a);
}, true);

// コミットの指示行は表示だけから除く。コード例と、サーバーが読む原文は残す。
function chatWithoutCommitMetadata(body) {
  if (!body.includes("自動コミット")) return body;
  let fence;
  return body.split(/\r?\n/).filter(line => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      return true;
    }
    if (marker && (marker[1][0] === "~" || !marker[2].includes("`"))) fence = marker[1];
    return !/^自動コミット:[ \t]*(?:\{|$)/.test(line) && line.trimEnd() !== "検証済み・自動コミット可";
  }).join("\n");
}

function chatReplyHtml(body, cwd, complete) {
  const template = document.createElement("template");
  const renderer = complete ? new marked.Renderer() : undefined;
  if (renderer) renderer.blockquote = function ({ text, tokens }) {
    return `<blockquote data-chat-quote-source="${esc(text)}">\n${this.parser.parse(tokens)}</blockquote>\n`;
  };
  const source = cwLooseFence(chatWithoutCommitMetadata(body));
  template.innerHTML = mdHtml(source, renderer && { renderer });
  if (!complete) cwMarkWriting(template.content, source);   // chat-widgets.js
  chatReplyImages(template.content, cwd);
  if (complete && typeof chatPictures !== "undefined") chatPictures.decorate(template.content);
  chatMediaLinks(template.content, (src) => chatLocalFile(src, cwd), complete);
  if (typeof chatChoicesDom === "function") chatChoicesDom(template.content, complete);   // 選択肢のボタン（chat-choices.js）
  if (typeof screenPoint !== "undefined") screenPoint.decorate(template.content, complete);   // places on the Today screen (screen-point.js)
  if (typeof chatGuide !== "undefined") chatGuide.dom(template.content, complete);   // guides that light up a place (chat-guide.js)
  if (typeof chatSecret !== "undefined") chatSecret.dom(template.content, complete);   // the field for a token (chat-secret.js)
  chatChecklists(template.content);
  chatReveal.tables(template.content);
  if (typeof chatDelegateDom === "function") chatDelegateDom(template.content, complete);   // AI からの依頼カード（chat-delegate-card.js）
  if (complete && typeof chatReview !== "undefined" && route() === "chat") chatReview.decorate(template.content);
  if (complete && typeof packForkProposalDom === "function") packForkProposalDom(template.content);
  if (typeof chatInlineDom === "function") chatInlineDom(template.content, cwd);   // タスクの番号・注記・パス（chat-inline.js）
  if (complete) {
    for (const quote of template.content.querySelectorAll("blockquote")) {
      let source = quote.dataset.chatQuoteSource;
      delete quote.dataset.chatQuoteSource;
      if (quote.parentElement?.closest("blockquote") || !quote.textContent.trim()) continue;
      // コード1つだけの引用は、コード欄のボタンで同じ内容をコピーできる。
      const quotedCode = quote.querySelector(":scope > pre:only-child > code");
      if (quotedCode && quote.textContent.trim() === quotedCode.textContent.trim()) continue;
      if (source == null) {   // HTML で書かれた引用には Markdown の原文がない。
        const copy = quote.cloneNode(true);
        copy.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
        source = copy.textContent.replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, "");
      }
      const wrap = document.createElement("div");
      wrap.className = "chat-quote";
      quote.replaceWith(wrap);
      wrap.append(quote);
      wrap.insertAdjacentHTML("beforeend", `<button type="button" class="cpv-btn chat-quote-copy" data-copy="${esc(source)}" data-copy-msg="${tr("引用をコピーしました")}" aria-label="${tr("引用をコピー")}">${I.copy}</button>`);
    }
  }
  if (typeof chatAppLinks === "function") chatAppLinks(template.content, cwd);   // 書類の「アプリで開く」（chat-open-app.js）
  if (complete && typeof chatPickLinks === "function") chatPickLinks(template.content, cwd);   // show in Finder / copy the file (chat-file-pick.js)
  template.content.querySelectorAll("a[href]").forEach((link) => chatSourceLink(link, cwd));
  return template.innerHTML;
}

function chatToolImagesHtml(paths) {
  return `<div class="chat-msg ai"><div class="chat-tool-images">${paths.map((path, i) => {
    const label = tr("画像 {0}", { 0: i + 1 });
    const button = chatImageZoomButton(label);
    button.innerHTML = `<img src="${esc(chatRawImage(path))}" alt="${label}" loading="lazy">`;
    return button.outerHTML;
  }).join("")}</div></div>`;
}

document.addEventListener("error", (event) => {
  const img = event.target;
  if (!(img instanceof HTMLImageElement) || !img.closest(".chat-md, .chat-tool-images")) return;
  const src = img.getAttribute("src");
  if (src?.startsWith("/api/raw?chat=1&")) {
    const path = new URL(img.src).searchParams.get("path");
    const prefix = `${D.root}/.bridge/`;
    const name = path?.startsWith(prefix) ? path.slice(prefix.length) : "";
    // サーバーの自動再起動を待っている間は、以前の画像 API で保存済みの控えを読む。
    if (/^[^./][^/]*\.(png|jpe?g|gif|webp)$/i.test(name)) {
      img.src = chatRawImage(`${D.root}/data/chat_logs/images/${name}`);
      return;
    }
  }
  const notice = document.createElement("span");
  notice.className = "sub";
  notice.textContent = img.alt ? tr("画像を読み込めませんでした（{0}）", { 0: img.alt }) : tr("画像を読み込めませんでした");
  (img.closest(".chat-img-zoom") || img).replaceWith(notice);
}, true);
