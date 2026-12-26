/* Sidebar tab groups. Original links stay in place for shortcuts, packs and split-screen selectors. */
"use strict";

const navFolders = () => D.ui?.nav_folders || [];
const navFolderName = (folder) => folder.name || tr("タブグループ");
const navFolderLinks = () => $$("#nav > a[data-route]");
const navFolderLabel = (link) => $("span", link)?.textContent.trim() || link.dataset.route;
const navFolderIcon = (link) => $("svg", link)?.outerHTML || "";
let navFolderSaving = false;

function navFoldersApply(links) {
  const nav = $("#nav");
  const byRoute = new Map(links.map((a) => [a.dataset.route, a]));
  const buttons = new Map($$("[data-nav-folder]", nav).map((button) => [button.dataset.navFolder, button]));
  const grouped = new Set(navFolders().flatMap((folder) => folder.routes));
  links.forEach((link) => {
    delete link.dataset.navFolderMember;
    link.draggable = SERVED && link.dataset.route !== "chat" && !grouped.has(link.dataset.route);
  });
  for (const folder of navFolders()) {
    const key = folder.routes[0];
    const shown = folder.routes.map((r) => byRoute.get(r)).filter((a) => a && !a.hidden);
    if (shown.length < 2) continue;
    let button = buttons.get(key);
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.dataset.navFolder = key;
      button.setAttribute("aria-haspopup", "dialog");
    }
    buttons.delete(key);
    const name = navFolderName(folder);
    button.dataset.tip = name;
    const html = `${I.folder}<span class="nav-folder-label">${esc(name)}</span><span class="nav-folder-count">${shown.length}</span>`;
    if (button._folderHtml !== html) { button.innerHTML = html; button._folderHtml = html; }
    shown.forEach((link) => { link.dataset.navFolderMember = key; });
    if (button.nextElementSibling !== shown[0]) shown[0].before(button);
  }
  buttons.forEach((button) => button.remove());
  navSectionsApply(nav);
}

// Keep real links available to shortcut assignment and the horizontal bar.
// Only the desktop layout with visible section controls hides folded rows.
const navSectionHeads = new WeakMap();
const navFoldKey = "bridge.navFolded";
const navFolded = new Set();
try {
  const saved = JSON.parse(localStorage.getItem(navFoldKey));
  if (Array.isArray(saved)) saved.forEach((key) => navFolded.add(key));
} catch { /* Storage is optional. */ }

function navSectionKey(head) {
  return head.dataset.group || "title:" + (uiShellSource.get(head)?.text || head.textContent);
}

function navSectionFold(head, fold) {
  const key = navSectionKey(head);
  if (fold) navFolded.add(key);
  else navFolded.delete(key);
  try { localStorage.setItem(navFoldKey, JSON.stringify([...navFolded])); } catch { /* Keep this session's choice. */ }
  navSectionsApply(navFolderNav);
  moveIndicator();
}

function navSectionsApply(nav) {
  const available = 'a[data-route]:not([hidden], [data-nav-folder-member], [data-route="chat"])';
  const canGroup = SERVED && nav.querySelectorAll(available).length >= 2;
  for (const head of $$(".nav-group", nav)) {
    const fold = navFolded.has(navSectionKey(head));
    let visible = false, eligible = false;
    for (let row = head.nextElementSibling; row && !row.matches(".nav-group"); row = row.nextElementSibling) {
      if (!row.matches("a[data-route], [data-nav-folder]")) continue;
      navSectionHeads.set(row, head);
      row.classList.toggle("nav-folded", fold);
      if (row.matches(available)) eligible = true;
      if (!row.hidden && !row.hasAttribute("data-nav-folder-member")) visible = true;
    }
    head.hidden = !visible;
    // The language switch replaces the heading text. Rebuild only when necessary
    // so a refresh keeps keyboard focus and the original text used by extensions.
    if (!head.querySelector(".nav-section-toggle")) {
      const title = head.textContent;
      head.innerHTML = `<button type="button" class="nav-section-toggle">${I.chevronDown}<span>${esc(title)}</span></button><button type="button" class="nav-section-add">${I.plus}</button>`;
    }
    const toggle = head.querySelector(".nav-section-toggle");
    toggle.setAttribute("aria-expanded", String(!fold));
    const add = head.querySelector(".nav-section-add");
    add.hidden = !canGroup || !eligible;
    add.dataset.tip = tr("タブグループを作る");
    add.setAttribute("aria-label", add.dataset.tip + " · " + head.textContent);
  }
}

function navFolderRow(link) {
  const key = link?.dataset.navFolderMember;
  return key ? $(`#nav > [data-nav-folder="${CSS.escape(key)}"]`) : link;
}

function navSectionRow(row) {
  return row?.classList.contains("nav-folded") && !row.offsetHeight ? navSectionHeads.get(row) : row;
}

async function navFolderSave(next, previous) {
  if (navFolderSaving) return false;
  navFolderSaving = true;
  try {
    const ui = await api("/api/ui", { nav_folders: next, nav_folders_previous: previous });
    D.ui = { ...D.ui, nav_folders: ui.nav_folders };
    applyNav();
    return true;
  } catch (error) {
    toast(tr("保存できませんでした: {error}", { error: error.message }), "err");
    return false;
  } finally {
    navFolderSaving = false;
  }
}

function navFolderDialog(kind, title, content) {
  const dialog = document.createElement("dialog");
  dialog.className = `ask nav-folder-${kind}`;
  dialog.setAttribute("aria-labelledby", `nav-folder-${kind}-title`);
  dialog.innerHTML = `<form method="dialog"><header class="ask-head">
    <h3 id="nav-folder-${kind}-title">${esc(title)}</h3>
    ${closeBtn("", { cls: "" })}
    </header>${content}</form>`;
  document.body.append(dialog);
  $(".ask-head button", dialog).addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());
  return dialog;
}

function navFolderOpen(button) {
  if ($(".nav-folder-picker[open]")) return;
  const key = button.dataset.navFolder;
  const folder = navFolders().find((item) => item.routes[0] === key);
  if (!folder) return;
  const current = NAV_ALIAS[route()] || route();
  const links = new Map(navFolderLinks().map((a) => [a.dataset.route, a]));
  const items = folder.routes.map((r) => links.get(r)).filter((a) => a && !a.hidden);
  const dialog = navFolderDialog("picker", navFolderName(folder), `
    <div class="nav-folder-items">${items.map((link) => {
      const r = link.dataset.route, shortcut = $(".nav-key", link)?.textContent;
      return `<a href="${esc(link.getAttribute("href"))}"${r === current ? ' aria-current="page"' : ""}>
        ${navFolderIcon(link)}<span>${esc(navFolderLabel(link))}</span>${shortcut ? `<kbd>${esc(shortcut)}</kbd>` : ""}
      </a>`;
    }).join("")}</div>
    ${SERVED ? `<button type="button" class="btn sm nav-folder-edit" data-nav-folder-edit>${esc(tr("グループを編集"))}</button>` : ""}`);
  $(".nav-folder-items a", dialog)?.setAttribute("autofocus", "");
  dialog.addEventListener("click", (event) => {
    if (event.target.closest("[data-nav-folder-edit]")) {
      dialog.close();
      navFolderEdit(key);
    } else if (event.target.closest(".nav-folder-items a") && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      dialog.close();
    }
  });
  const place = () => {
    const rect = button.getBoundingClientRect(), { innerWidth: width, innerHeight: height } = window;
    const narrow = width <= 860;
    const x = narrow ? rect.left : $(".sidebar").getBoundingClientRect().right + 8;
    const y = narrow ? $(".sidebar").getBoundingClientRect().top - dialog.offsetHeight - 8 : rect.top;
    dialog.style.left = `${Math.max(12, Math.min(x, width - dialog.offsetWidth - 12))}px`;
    dialog.style.top = `${Math.max(12, Math.min(y, height - dialog.offsetHeight - 12))}px`;
  };
  showDismissibleDialog(dialog);
  place();
  addEventListener("resize", place);
  dialog.addEventListener("close", () => removeEventListener("resize", place));
}

function navFolderSettings(slot) {
  if (!SERVED) return;
  const folders = navFolders();
  slot.innerHTML = `<div class="nav-folder-settings">
    <button type="button" class="btn sm" data-nav-folder-settings-key="">${I.plus}${esc(tr("タブグループを作る"))}</button>
    ${folders.map((folder) => `<button type="button" class="btn sm" data-nav-folder-settings-key="${esc(folder.routes[0])}">${esc(navFolderName(folder))}</button>`).join("")}
    </div>`;
  slot.onclick = (event) => {
    const button = event.target.closest("[data-nav-folder-settings-key]");
    if (button) navFolderEdit(button.dataset.navFolderSettingsKey, slot);
  };
}

function navFolderEdit(key, settings, section) {
  if ($(".nav-folder-editor[open]")) return;
  const previous = navFolders();
  const existing = previous.find((folder) => folder.routes[0] === key);
  const members = existing?.routes || [];
  const unavailable = new Set(["chat", ...previous.filter((folder) => folder !== existing).flatMap((folder) => folder.routes)]);
  const links = new Map(navFolderLinks().map((a) => [a.dataset.route, a]));
  const choices = [...new Set([...members, ...links.keys()])].filter((r) => members.includes(r) ||
    (!unavailable.has(r) && !links.get(r).hidden));
  const inSection = (r) => navSectionHeads.get(links.get(r)) === section;
  if (section) choices.sort((a, b) => Number(inSection(b)) - Number(inSection(a)));
  let lastHead;
  const editor = navFolderDialog("editor", tr(existing ? "グループを編集" : "タブグループを作る"), `
    <label>${esc(tr("グループ名"))}<input name="folderName" maxlength="48" value="${esc(existing?.name || "")}"
      placeholder="${esc(tr("タブグループ"))}"></label>
    <p class="ask-hint" id="nav-folder-selection-hint">${esc(tr("まとめるタブを2つ以上選んでください。"))}</p>
    <div class="ne-list" role="group" aria-labelledby="nav-folder-selection-hint">${choices.map((r) => {
      const link = links.get(r);
      const head = section && navSectionHeads.get(link);
      const label = head && head !== lastHead ? `<h4>${esc(head.textContent)}</h4>` : "";
      lastHead = head;
      return `${label}<label class="ne-row"><input type="checkbox" name="member" value="${esc(r)}"${members.includes(r) ? " checked" : ""}>
        <span class="ne-ic" aria-hidden="true">${link ? navFolderIcon(link) : ""}</span>
        <span class="ne-name">${esc(link ? navFolderLabel(link) : r)}</span></label>`;
    }).join("")}</div>
    <div class="ask-actions">
      ${existing ? `<button type="button" class="btn" data-nav-folder-remove>${esc(tr("グループを解除"))}</button>` : ""}
      <button type="submit" class="btn primary" value="save">${esc(tr("保存"))}</button>
    </div>`);
  const form = $("form", editor), save = $('button[value="save"]', form), remove = $("[data-nav-folder-remove]", form);
  const selected = () => $$('input[name="member"]:checked', form).map((input) => input.value);
  const sync = () => { save.disabled = selected().length < 2; };
  sync();
  form.addEventListener("change", sync);
  const commit = async (value) => {
    if (navFolderSaving) return;
    const next = previous.filter((folder) => folder !== existing);
    if (value) next.splice(existing ? previous.indexOf(existing) : next.length, 0, value);
    const controls = $$("input, button", form);
    controls.forEach((el) => { el.disabled = true; });
    if (await navFolderSave(next, previous)) {
      editor.close();
      if (settings) {
        navFolderSettings(settings);
        const newKey = value?.routes[0] || "";
        $(`[data-nav-folder-settings-key="${CSS.escape(newKey)}"]`, settings)?.focus({ preventScroll: true });
      } else {
        const r = value?.routes[0] || key;
        const link = $(`#nav a[data-route="${CSS.escape(r)}"]`);
        const head = navSectionHeads.get(link);
        if (section && head && navFolded.has(navSectionKey(head))) navSectionFold(head, false);
        navFolderRow(link)?.focus({ preventScroll: !section });
      }
    } else {
      controls.forEach((el) => { el.disabled = false; });
      sync();
    }
  };
  form.addEventListener("submit", (event) => {
    if (event.submitter?.value !== "save") return;
    event.preventDefault();
    const routes = selected();
    if (routes.length >= 2) commit({ name: form.elements.folderName.value.trim(), routes });
  });
  remove?.addEventListener("click", () => commit(null));
  editor.addEventListener("cancel", (event) => { if (navFolderSaving) event.preventDefault(); });
  showDismissibleDialog(editor);
}

const navFolderNav = $("#nav");
let navFolderDrag = null, navFolderDrop = null;

function navFolderHighlight(target) {
  if (target === navFolderDrop) return;
  navFolderDrop?.classList.remove("nav-folder-drop");
  navFolderDrop = target;
  navFolderDrop?.classList.add("nav-folder-drop");
}

function navFolderDropTarget(event) {
  if (!navFolderDrag || navFolderSaving) return null;
  const target = event.target.closest("#nav > :is(a[data-route]:not([data-route='chat'], [hidden], [data-nav-folder-member]), [data-nav-folder])");
  return target !== navFolderDrag ? target : null;
}

navFolderNav.addEventListener("click", (event) => {
  const head = event.target.closest(".nav-group button")?.parentElement;
  if (head) {
    if (event.target.closest(".nav-section-add")) navFolderEdit("", null, head);
    else navSectionFold(head, !navFolded.has(navSectionKey(head)));
    return;
  }
  const button = event.target.closest("[data-nav-folder]");
  if (button) navFolderOpen(button);
});
navFolderNav.addEventListener("dragstart", (event) => {
  const link = event.target.closest("#nav > a[draggable='true']");
  if (!link || !event.dataTransfer) return;
  if (navFolderSaving) { event.preventDefault(); return; }
  navFolderDrag = link;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", navFolderLabel(link));
});
navFolderNav.addEventListener("dragover", (event) => {
  const target = navFolderDropTarget(event);
  navFolderHighlight(target);
  if (!target) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
});
navFolderNav.addEventListener("dragleave", (event) => {
  if (!navFolderDrop?.contains(event.relatedTarget)) navFolderHighlight(null);
});
navFolderNav.addEventListener("dragend", () => {
  navFolderHighlight(null);
  navFolderDrag = null;
});
navFolderNav.addEventListener("drop", (event) => {
  const target = navFolderDropTarget(event);
  if (!target) return;
  event.preventDefault();
  const source = navFolderDrag.dataset.route;
  navFolderDrag = null;
  navFolderHighlight(null);
  const previous = navFolders();
  const folder = previous.find((item) => item.routes[0] === target.dataset.navFolder || item.routes.includes(target.dataset.route));
  if (previous.some((item) => item.routes.includes(source))) return;
  const next = folder
    ? previous.map((item) => item === folder ? { ...item, routes: [...item.routes, source] } : item)
    : [...previous, { name: "", routes: [target.dataset.route, source] }];
  navFolderSave(next, previous);
});
