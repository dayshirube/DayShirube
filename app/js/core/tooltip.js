/* Bridge — アイコンや data-tip のツールチップ */
"use strict";

(() => {
  const tooltip = document.querySelector("#tooltip");
  const home = tooltip.parentElement;
  const popover = typeof tooltip.showPopover === "function";
  if (popover) tooltip.setAttribute("popover", "manual");
  let active = null;

  function targetFor(node) {
    if (!(node instanceof Element) || node.closest(".chat-pick.open")) return null;
    const explicit = node.closest('[data-tip]:not([data-tip=""])');
    // A command preview is redundant once its row is open.
    if (explicit) return explicit.matches("details[open] > [data-tip-code]") ? null : explicit;
    const control = node.closest('button, a[href], [role="button"]');
    if (!control) return null;
    const icon = control.matches(".icon-btn, .foot-btn, .chat-action-icon, .code-copy")
      || (control.querySelector("svg") && !control.textContent.trim());
    return icon ? control : null;
  }

  function messageFor(element, title) {
    if (element.dataset.tip) {
      const value = element.dataset.tip;
      const divider = value.indexOf("|");
      return divider === -1 ? [value, ""] : [value.slice(0, divider), value.slice(divider + 1)];
    }
    const label = element.getAttribute("aria-label") || "";
    if (!title || !label || title.startsWith(label)) return [title || label, ""];
    return [label, title];
  }

  function hide() {
    if (popover && tooltip.matches(":popover-open")) tooltip.hidePopover();
    tooltip.classList.remove("show");
    tooltip.setAttribute("aria-hidden", "true");
  }

  function clear() {
    if (!active) return;
    hide();
    const { element, title, temporaryLabel } = active;
    if (element.getAttribute("title") === "") {
      if (title === null) element.removeAttribute("title");
      else element.setAttribute("title", title);
    }
    if (temporaryLabel && element.getAttribute("aria-label") === temporaryLabel) element.removeAttribute("aria-label");
    active = null;
  }

  function show(element, pointer) {
    if (active?.element !== element) {
      clear();
      if (!element) return;
      const title = element.getAttribute("title");
      const [label] = messageFor(element, title);
      if (!label) return;
      const temporaryLabel = !element.hasAttribute("aria-label") && !element.hasAttribute("aria-labelledby")
        && !element.textContent.trim() ? label : "";
      if (temporaryLabel) element.setAttribute("aria-label", temporaryLabel);
      // 空の title は親要素から引き継がれるブラウザ標準の説明も抑える。
      if (element.closest("[title]")?.getAttribute("title")) element.setAttribute("title", "");
      active = { element, title, temporaryLabel };
      const layer = element.closest("dialog[open]") || home;
      if (tooltip.parentElement !== layer) layer.append(tooltip);
      if (popover) tooltip.showPopover();
      tooltip.removeAttribute("aria-hidden");
      tooltip.classList.toggle("code", element.hasAttribute("data-tip-code"));
      tooltip.classList.add("show");
    }
    if (!active || !tooltip.classList.contains("show")) return;
    if (element.title) {
      active.title = element.title;
      element.title = "";
    }
    const [label, description] = messageFor(element, active.title);
    if (!label) { clear(); return; }
    if (active.label !== label || active.description !== description) {
      const heading = document.createElement("b");
      heading.textContent = label;
      tooltip.replaceChildren(heading);
      if (description) tooltip.append(description);
      active.label = label;
      active.description = description;
    }
    const anchor = element.getBoundingClientRect();
    const gap = 8;
    const below = Math.max((pointer?.clientY ?? anchor.bottom) + 16, anchor.bottom + gap);
    const left = pointer ? pointer.clientX + 14 : anchor.left;
    const x = Math.max(gap, Math.min(left, innerWidth - tooltip.offsetWidth - gap));
    // data-tip-above: the page below is drawn by the Mac app on top of this screen, so a tooltip placed below would be hidden
    const above = !!element.closest("[data-tip-above]");
    const y = !above && below + tooltip.offsetHeight + gap <= innerHeight
      ? below : Math.max(gap, anchor.top - tooltip.offsetHeight - gap);
    tooltip.style.left = `${x}px`;
    tooltip.style.top = `${y}px`;
  }

  const followPointer = event => {
    if (event.pointerType !== "touch") show(targetFor(event.target), event);
  };
  document.addEventListener("pointerover", followPointer);
  document.addEventListener("pointermove", followPointer);
  document.addEventListener("pointerout", event => {
    if (active?.element.contains(event.target) && !active.element.contains(event.relatedTarget)) clear();
  });
  document.addEventListener("focusin", event => {
    const target = event.target;
    if (!target.matches?.(":focus-visible")) return;
    // A popover can restore focus while the browser is still closing it.
    requestAnimationFrame(() => {
      if (document.activeElement === target && target.matches(":focus-visible")) show(targetFor(target));
    });
  });
  document.addEventListener("focusout", event => { if (active?.element === event.target) clear(); });
  document.addEventListener("pointerdown", hide);
  document.addEventListener("keydown", event => { if (event.key === "Escape") hide(); }, true);
  document.addEventListener("close", event => { if (active && event.target.contains(active.element)) clear(); }, true);
  new MutationObserver(() => {
    if (active && !active.element.isConnected) clear();
  }).observe(home, { childList: true, subtree: true });
  addEventListener("scroll", hide, true);
  addEventListener("resize", hide);
  addEventListener("hashchange", clear);
})();
