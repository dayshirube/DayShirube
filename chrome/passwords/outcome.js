"use strict";

// Injected only after Dev accepts a rotation fill. The page supplies a hint,
// never permission to write. No page text or field contents leave this world.
function watchChange(ticket, origin, token, landed) {
  if (window !== top || location.origin !== origin || location.protocol !== "https:" || document.hidden) return false;
  const record = globalThis.dsChangeFields;
  if (landed ? globalThis.dsOutcomePage === ticket : record?.ticket !== ticket) return false;
  globalThis.dsStopOutcome?.();
  globalThis.dsOutcomePage = ticket;
  const events = new AbortController();
  const listen = (type, fn) => addEventListener(type, fn, {capture:true, signal:events.signal});
  const send = (action, inlineOnly = false) => chrome.runtime.sendMessage({action, ticket, token, inlineOnly}).catch(() => {});
  // Only strip known controls and sign-in instructions before matching a full statement.
  const success = [
    /^(?:新しい)?パスワード(?:の?(?:変更|更新|再設定)(?:(?:が|は)?(?:正常に)?完了(?:しました|いたしました)?|に成功しました)|(?:を|が|は)(?:正常に)?(?:変更|更新|再設定)(?:しました|されました|いたしました))$/,
    /^(?:your |the )?password (?:(?:has been |was |is now )?(?:successfully )?(?:changed|updated)(?: successfully)?|(?:has been |was |successfully )reset(?: successfully)?|reset successfully|(?:change|update|reset) (?:successful|complete|completed))$/i,
    /^(?:you(?:'ve| have) (?:successfully )?(?:changed|updated|reset) your password|successfully (?:changed|updated|reset) (?:your )?password)$/i,
    /^(?:您的?)?(?:密码|密碼)(?:已(?:成功)?(?:更改|修改|更新|變更|重設|重置)|(?:更改|修改|更新|變更|重設|重置)成功)$/,
    /^비밀번호(?:가 |를 | )(?:성공적으로 |정상적으로 )?(?:변경|수정)(?:되었습니다|했습니다|이 완료되었습니다)$/,
    /^(?:mật khẩu(?: của bạn)? đã được (?:thay đổi|cập nhật)(?: thành công)?|(?:đổi|thay đổi|cập nhật) mật khẩu thành công)$/i,
    /^(?:(?:tu |la )?contraseña (?:se ha |ha sido )?(?:cambiado|actualizado|cambiada|actualizada)|se ha (?:cambiado|actualizado) (?:tu |la )?contraseña)(?: correctamente| con éxito)?$/i,
    /^(?:sua |a sua )?senha (?:foi )?(?:alterada|atualizada|redefinida)(?: com sucesso)?$/i,
    /^(?:ihr |dein |das )?passwort (?:wurde )?(?:erfolgreich )?(?:geändert|aktualisiert|zurückgesetzt)$/i,
    /^(?:votre |le )?mot de passe (?:a (?:bien )?été )?(?:modifié|mis à jour|réinitialisé)(?: avec succès)?$/i,
  ];
  const failure = /失敗|エラー|できません|正しくありません|一致しません|failed|error|incorrect|invalid|unable|could not|not (?:changed|updated|reset)|mismatch|失败|錯誤|错误|실패|오류|thất bại|không thể|falha|erro\b|fehler|erreur|échec/i;
  function matches(text) {
    const message = text.normalize("NFKC").replace(/’/g,"'")
      .replace(/^(?:success|成功)(?:[!:。]\s*|\s+)/i, "")
      .replace(/^×\s*/, "")
      .replace(/(?:\s+|(?<=[。.!]))(?:×|閉じる|Close|OK|Dismiss)$/i, "")
      .replace(/(?:[。.!]\s*|\s+)(?:新しいパスワードで(?:再度)?ログインしてください|please (?:sign|log) in (?:again|with your new password))[。.!]?$/i, "")
      .replace(/[。.!]$/, "").trim();
    return success.some(pattern => pattern.test(message));
  }
  const banners = [
    '[role="status"]','[role="alert"]','[role="alertdialog"]','[role="dialog"]','dialog[open]',
    '[aria-live="polite"]','[aria-live="assertive"]','[role="heading"]','h1','h2','h3','h4',
    '.success','.alert','.alert-success','.alert-danger','.error','.notice','.flash','.toast',
    '.toast-body','.snackbar','.MuiSnackbarContent-message','.MuiAlert-message','[data-sonner-toast]',
    '[data-state="error"]','[data-status="error"]','[data-state="success"]','[data-status="success"]','[data-testid="toast"]',
  ].join(",");
  function signals(baseline = false) {
    let ok = false;
    const nodes = document.querySelectorAll(banners);
    // An incomplete scan could miss a conflicting error in a second notice.
    if (nodes.length > 100) return "ambiguous";
    for (const node of nodes) {
      if (!node.getClientRects().length || node.closest('[hidden],[inert],[aria-hidden=true]') ||
          !node.checkVisibility({checkOpacity:true, checkVisibilityCSS:true})) continue;
      const text = node.innerText?.trim().replace(/\s+/g, " ");
      if (!text || text.length > 240) continue;
      if (!baseline && (failure.test(text) || node.matches('.alert-danger,.error,[data-state="error"],[data-status="error"]'))) return "error";
      if (matches(text)) ok = true;
    }
    return ok ? "success" : "";
  }

  let deadline, scheduled, submitted = false, settle;
  const observer = new MutationObserver(schedule);
  function stop(found = false) {
    if (events.signal.aborted) return;
    events.abort();
    observer.disconnect();
    clearTimeout(deadline);
    clearTimeout(scheduled);
    delete globalThis.dsStopOutcome;
    if (landed) settle(found);
    else if (submitted) send(found ? "dsDetected" : "dsStopped");
  }
  globalThis.dsStopOutcome = () => stop();
  function schedule() {
    if (scheduled) return;
    scheduled = setTimeout(() => {
      scheduled = null;
      if (document.hidden || location.origin !== origin) return stop();
      const result = signals();
      if (result) stop(result === "success");
    }, 100);
  }
  function observe() {
    clearTimeout(deadline);
    deadline = setTimeout(() => stop(), 15000);
    observer.observe(document.documentElement, {childList:true, subtree:true, characterData:true,
      attributes:true, attributeFilter:["class","style","hidden","aria-hidden","role","aria-live","data-state","data-status","open"]});
    schedule();
  }
  listen("pagehide", () => {
    submitted = false; // The worker can follow one same-origin navigation.
    stop();
  });
  if (landed) return new Promise(resolve => { settle = resolve; observe(); });

  delete globalThis.dsChangeFields;
  const {form, fields} = record;
  const sameOrigin = action => {
    try { return new URL(action).origin === origin; }
    catch { return false; }
  };
  let gesture = -Infinity;
  deadline = setTimeout(() => stop(), 90000);
  for (const type of ["input", "change"]) listen(type, e => {
    if (fields.includes(e.target)) stop();
  });
  function begin(inlineOnly, intercepted = null) {
    if (submitted || document.hidden || fields.some(field => !field.isConnected || field.form !== form) ||
        signals(true)) return stop();
    submitted = true;
    function start() {
      if (events.signal.aborted) return;
      if (intercepted && !intercepted.defaultPrevented) return stop();
      send("dsSubmitted", inlineOnly);
      observe();
    }
    // The site's submit handler runs after our capture listener. Take the
    // baseline now and only arm a methodless form if the site cancels navigation.
    if (intercepted) setTimeout(start, 0);
    else start();
  }
  // A JavaScript button has no verifiable submission URL. Only follow an
  // explicitly labelled action in this group, and only in the current document.
  const changeButton = /^(?:パスワード(?:を|の)?(?:変更|更新|再設定)(?:する)?|(?:change|update|reset|save) (?:my |new )?password|(?:更改|修改|更新|變更)(?:密码|密碼)|비밀번호 변경|(?:thay đổi|đổi) mật khẩu|(?:cambiar|actualizar) contraseña|alterar senha|passwort ändern|modifier le mot de passe)$/i;
  const group = 'form,fieldset,section,dialog,[role="form"],[role="dialog"]';
  listen("click", e => {
    if (!e.isTrusted) return;
    const button = e.target.closest?.('button,input[type="submit"],input[type="image"],input[type="button"],[role="button"]');
    gesture = -Infinity;
    if (!button || button.matches('input[type="password"],:disabled,[aria-disabled="true"]')) return;
    if (form && button.form === form && ["submit","image"].includes(button.type)) {
      gesture = performance.now();
      return;
    }
    if (submitted || button.closest("a[href]") || button.hasAttribute("formaction") ||
        button.hasAttribute("formmethod") || (button.form ?? button.closest("form")) !== form) return;
    const scope = form || fields[0].closest(group);
    if (!scope || (!form && (button.closest(group) !== scope || fields.some(field => field.closest(group) !== scope)))) return;
    if (form && ((form.hasAttribute("method") && form.method !== "post") || !sameOrigin(form.action))) return;
    const label = button.innerText?.trim() || button.getAttribute("aria-label") ||
      (button.type === "button" ? button.getAttribute("value") : "");
    if (label && changeButton.test(label.replace(/\s+/g, " "))) begin(true);
  });
  listen("keydown", e => {
    if (form && e.isTrusted && e.key === "Enter" && e.target.form === form) gesture = performance.now();
  });
  listen("submit", e => {
    if (!form || e.target !== form || !e.isTrusted) return;
    const button = e.submitter;
    const action = button?.hasAttribute("formaction") ? button.formAction : form.action;
    const method = button?.hasAttribute("formmethod") ? button.formMethod : form.method;
    if (performance.now() - gesture > 1500 || !sameOrigin(action)) return stop();
    if (method === "post") begin(false);
    else if (!form.hasAttribute("method") && !button?.hasAttribute("formmethod")) begin(true, e);
    else stop();
  });
  return true;
}

// The worker only needs transient state during the 15 seconds after submission.
let submittedChange;
async function reportChange(change) {
  if (submittedChange !== change || Date.now() >= change.expires) return;
  submittedChange = null;
  const {tabId, origin, token} = change;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.active || !tab.url || new URL(tab.url).origin !== origin) return;
  const result = await chrome.runtime.sendNativeMessage(nativeHost, {mode:"changed", origin, receipt:token}).catch(() => null);
  if (result?.status === "detected") await mark(tabId, "detected");
}
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!["dsSubmitted","dsDetected","dsStopped"].includes(msg?.action) ||
      sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.documentId ||
      !sender.tab?.active || !sender.origin?.startsWith("https://") || !/^[A-Za-z0-9+/]{24}$/.test(msg.token)) return;
  const {ticket, token} = msg, {documentId, origin} = sender, tabId = sender.tab.id;
  if (msg.action === "dsSubmitted") {
    const next = submittedChange = {inlineOnly:msg.inlineOnly, ticket, token, documentId, origin, tabId, windowId:sender.tab.windowId, expires:Date.now()+15000};
    setTimeout(() => { if (submittedChange === next) submittedChange = null; }, 15000);
    return;
  }
  const c = submittedChange;
  if (c && c.ticket === ticket && c.token === token && c.documentId === documentId && c.origin === origin && c.tabId === tabId) {
    if (msg.action === "dsStopped") submittedChange = null;
    else reportChange(c);
  }
});
chrome.tabs.onActivated.addListener(({tabId, windowId}) => {
  if (submittedChange?.windowId === windowId && submittedChange.tabId !== tabId) submittedChange = null;
});
chrome.tabs.onRemoved.addListener(id => { if (submittedChange?.tabId === id) submittedChange = null; });
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  const c = submittedChange;
  if (c?.tabId !== tabId) return;
  if (!tab.active || !tab.url || new URL(tab.url).origin !== c.origin || Date.now() >= c.expires) {
    submittedChange = null;
    return;
  }
  if (c.inlineOnly) {
    if (info.status === "loading") submittedChange = null;
    return;
  }
  if (info.status === "loading") {
    if (c.loading) submittedChange = null;
    c.loading = true;
  } else if (info.status === "complete" && c.loading && !c.started) {
    c.started = true;
    chrome.scripting.executeScript({target:{tabId}, func:watchChange, args:[c.ticket, c.origin, c.token, true]})
      .then(([r]) => { if (r?.result === true && r.documentId !== c.documentId) return reportChange(c); })
      .catch(() => {});
  }
});
