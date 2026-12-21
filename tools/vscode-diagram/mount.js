// The preview may insert its initial Markdown after DOMContentLoaded.
// Preserve VS Code's line marker on both old and new preview markup.
const selector = "pre > code.language-diagram";
function renderDiagram(code) {
  const pre = code.parentElement;
  if (!pre?.isConnected) return;
  const diagram = document.createElement("ds-diagram");
  diagram.dataset.source = code.textContent.replace(/\n$/, "");
  const line = code.dataset.line ?? pre.dataset.line;
  if (line !== undefined) {
    diagram.classList.add("code-line");
    diagram.dataset.line = line;
  }
  pre.replaceWith(diagram);
}
function scan(root) {
  if (root.matches(selector)) renderDiagram(root);
  else root.querySelectorAll(selector).forEach(renderDiagram);
}
new MutationObserver((records) => {
  for (const record of records) for (const node of record.addedNodes) {
    if (node instanceof HTMLElement && !node.closest("ds-diagram")) scan(node);
  }
}).observe(document.documentElement, { childList: true, subtree: true });
scan(document.documentElement);
