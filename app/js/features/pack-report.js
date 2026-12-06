"use strict";

// 本人がこの端末で関連付けた資料を本体側の枠で開く。パックからはパスを指定できない。
async function packShowReport(_args, id, frame) {
  const root = frame.parentElement;
  if (!root || !D.root || root.querySelector("[data-pack-report]")) return false;
  const index = await fetch(docFileUrl(D.root + "/data/pack-reports/" + id + ".json"), {cache:"no-store"});
  if (!index.ok) return false;
  const records = await index.json();
  const report = records?.[frame.dataset.packRoute];
  const file = report?.file;
  if (typeof file !== "string" || !/\.html?$/i.test(file) ||
      file.includes("\\") || file.split("/").some(part => !part || part.startsWith("."))) return false;
  const url = docFileUrl(D.root + "/data/docs/" + file);
  const response = await fetch(url, {cache:"no-store"});
  if (!response.ok) return false;
  await response.body?.cancel();
  if (!frame.isConnected || root.querySelector("[data-pack-report]")) return false;
  const preview = document.createElement("iframe");
  preview.className = "pk-frame";
  preview.dataset.packReport = "";
  preview.title = report.title || tr("資料");
  preview.setAttribute("sandbox", "allow-scripts allow-popups allow-popups-to-escape-sandbox");
  preview.referrerPolicy = "no-referrer";
  preview.src = url;
  const controls = document.createElement("div");
  controls.className = "seg";
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", tr("表示"));
  for (const [pane, label] of [[preview, preview.title], [frame, report.screen_title || tr("パック")]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    const first = pane === preview;
    button.classList.toggle("on", first);
    button.setAttribute("aria-pressed", String(first));
    button.addEventListener("click", () => {
      preview.hidden = pane !== preview;
      frame.hidden = pane !== frame;
      for (const other of controls.children) {
        other.classList.toggle("on", other === button);
        other.setAttribute("aria-pressed", String(other === button));
      }
    });
    controls.append(button);
  }
  root.classList.add("pk-report-screen");
  frame.hidden = true;
  root.prepend(controls, preview);
  return true;
}

// OS 自動・本体で選んだライト／ダークのどちらでも、資料へ渡すのは配色名だけ。
function sendReportTheme(frame) {
  const mode = getComputedStyle(document.documentElement).colorScheme === "dark" ? "dark" : "light";
  frame.contentWindow?.postMessage({dayshirubeReportTheme:mode}, "*");
}
const reportFrameSelector = "iframe[data-pack-report], iframe.html-view";
document.addEventListener("load", event => {
  if (event.target.matches?.(reportFrameSelector)) sendReportTheme(event.target);
}, true);
function refreshReportThemes() {
  document.querySelectorAll(reportFrameSelector).forEach(sendReportTheme);
}
new MutationObserver(refreshReportThemes).observe(document.documentElement, {attributes:true, attributeFilter:["data-theme"]});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", refreshReportThemes);
