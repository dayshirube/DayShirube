"use strict";
// Runs in the isolated world. Never return the document, URL, input values or link text.
// Construct a reading URL instead of triggering arbitrary page submit/click handlers.
function readingStep(origin, action, expected, apply, deadline) {
  if (top !== window || document.hidden || location.protocol !== "https:" || location.origin !== origin ||
      Date.now() >= deadline || location.username || location.password ||
      /(^|[.])(accounts|login|auth|remotedesktop|pay|checkout)[.]/i.test(location.hostname) ||
      document.querySelector('input[type=password],input[autocomplete="one-time-code"],iframe[allow*="payment"]')) return false;
  const sensitive = /(?:log[-_ ]?(in|out)|sign[-_ ]?(in|out|up)|auth|password|session|credential|delete|remove|confirm|order|checkout|purchase|buy|submit|payment|download|connect|unsubscribe|reset|logout|token|redirect|ログイン|ログアウト|認証|登録|削除|接続|送信|購入|注文|決済|支払|保存|解除|ダウンロード|確定|同意|許可)/i;
  if ([...new URLSearchParams(location.search).keys()].some(key => sensitive.test(key)) ||
      sensitive.test(decodeURIComponent(location.pathname + location.hash)) || (action.kind !== "search" && sensitive.test(action.text))) return false;
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === "visible" &&
    getComputedStyle(el).opacity !== "0" && getComputedStyle(el).pointerEvents !== "none" &&
    !el.closest('[hidden],[inert],[aria-hidden=true],[aria-disabled=true],dialog,[role=dialog]');
  // The guide highlights controls but never activates them.
  // The caller never serializes the DOM element or sends it to the app.
  if (action.kind === "guide") {
    const search = /^(検索欄|search box)$/i.test(action.text);
    const selector = search ? 'input[type=search],form[role=search] input[type=text],input[name=q]' :
      'a[href],details > summary,[role=tab]';
    const matches = [...document.querySelectorAll(selector)].filter(el => visible(el) && !el.disabled &&
      (search ? /^(search|text)$/.test(el.type) && !el.readOnly : el.innerText.trim().replace(/\s+/g," ") === action.text));
    if (matches.length !== 1) return false;
    const target = matches[0];
    if (target.closest('[contenteditable=true]') || target.hasAttribute("onclick") ||
        target.hasAttribute("download") || target.hasAttribute("ping") || target.hasAttribute("formaction") ||
        (!search && target.closest("form"))) return false;
    if (target.tagName === "A") {
      const u = new URL(target.href);
      if (u.origin !== origin || u.username || u.password || u.search || sensitive.test(decodeURIComponent(u.pathname+u.hash))) return false;
    }
    return {target,href:target.href,search};
  }
  let url, target;
  if (action.kind === "search") {
    const fields = [...document.querySelectorAll('input[type=search],form[role=search] input[name],input[name=q]')]
      .filter(el => visible(el) && !el.disabled && !el.readOnly && /^(search|text)$/.test(el.type));
    if (fields.length !== 1) return false;
    const field = fields[0], form = field.form;
    if (!form || field.value || form.method !== "get" || !/^(q|query|s|search|keyword|search_query|search_query_string)$/i.test(field.name) ||
        (form.target && form.target !== "_self")) return false;
    url = new URL(form.action);
    if (!/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:search|results|find|wiki\/Special:Search)\/?$/i.test(url.pathname) &&
        !(url.pathname === "/" && field.name === "s")) return false;
    url.search = ""; url.hash = "";
    url.searchParams.set(field.name, action.text);
    target = field;
  } else {
    const candidates = [...document.querySelectorAll('a[href],details:not([open]) > summary')]
      .filter(el => visible(el) && el.innerText.trim().replace(/\s+/g, " ") === action.text);
    if (candidates.length !== 1) return false;
    target = candidates[0];
    if (target.hasAttribute("onclick") || target.closest("form") || target.hasAttribute("download") ||
        target.hasAttribute("ping") || target.getAttribute("role") === "button") return false;
    if (target.tagName === "A") {
      if (target.target && target.target !== "_self") return false;
      url = new URL(target.href);
      const path = decodeURIComponent(url.pathname);
      // Accept documentation, article and listing routes, never arbitrary action URLs.
      if (sensitive.test(path) || /[%\\;:]/.test(path) ||
          !/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:docs?|help|guide|articles?|blog|wiki|news|support|search|results|category|page|topics?|learn)(?:\/|$)/i.test(path) ||
          /\.(?!html?$|aspx$)[a-z0-9]{2,6}$/i.test(path) ||
          [...url.searchParams].some(([k,v]) => !/^(page|p|lang|hl|sort|category|filter|platform|tab|start|q|query|search|s)$/.test(k) ||
            (/^(q|query|search|s)$/.test(k) && (!action.query || v !== action.query)) ||
            !/^[\p{L}\p{N} _.-]{1,70}$/u.test(v) || sensitive.test(v))) return false;
    }
  }
  if (url && (url.origin !== origin || url.username || url.password || url.hash || url.href === location.href)) return false;
  if (!apply) {
    globalThis.dsReading = {target, from:location.href, to:url?.href, expected};
    return url ? url.href : "expand";
  }
  const check = globalThis.dsReading;
  delete globalThis.dsReading;
  if (!check || check.expected !== expected || check.target !== target || check.from !== location.href || check.to !== url?.href) return false;
  if (url) location.assign(url.href);
  else target.parentElement.open = true;
  return true;
}
